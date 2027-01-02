/**
 * TeamLink.Enterprise <-> Job Portal, server to server (portal side).
 *
 * Lives OUTSIDE the portal folder on purpose: the portal (../job_portal-main)
 * is the customer's application and is kept byte-for-byte as supplied. The
 * host (./host.mjs) puts this router in front of the portal app at start-up.
 * It reads and writes the portal's database through the portal's OWN modules
 * (api/src/db.js withUser, shapes.js, storage.js), so row-level security and
 * the portal's triggers still apply exactly as they do for its own routes.
 *
 * TeamLink.Enterprise is the ATS the recruiters work in. Its requirements are
 * the jobs this portal advertises, and the applications made here are
 * pipeline rows over there. Two directions, each with its own shared secret:
 *
 *   TeamLink -> portal   JOB_PORTAL_SYNC_TOKEN, header `x-teamlink-token`
 *     PUT  /api/integrations/teamlink/jobs/:requirementId   upsert one job
 *     POST /api/integrations/teamlink/jobs/sync             upsert many, close the rest
 *     GET  /api/integrations/teamlink/applications          catch-up pull
 *     GET  /api/integrations/teamlink/applications/:id/resume   the resume file
 *     POST /api/integrations/teamlink/applications/stages   ATS status back
 *
 *   portal -> TeamLink   JOB_PORTAL_PUSH_SECRET, header `x-job-portal-secret`
 *     POST {TEAMLINK_API_URL}/api/public/job-portal/applications
 *     sent within seconds of an application: the router sees every successful
 *     POST /api/applications* the portal answers and pushes the new
 *     application(s) on TeamLink jobs; a 15 s sweep catches anything missed.
 *     TeamLink's ingest is idempotent, so a second delivery changes nothing.
 *
 * A TeamLink job is an ordinary row in `jobs`, keyed `tl_<requirement id>`,
 * owned by the agency's own company (TEAMLINK_COMPANY_ID, default `tmlink`,
 * "TeamLink Consultants"); the client is never named on the public board.
 * With no token configured every route answers 503.
 *
 * (Adapted from the api/src/integrations/teamlink.js that the previous
 * portal copy carried - kept in backups/job-portal-before-v2-*.)
 */
import { UPLOADS } from './reimport-skipped.mjs';
import { analyticsRoute } from './teamlink-analytics.mjs';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { join, dirname } from 'node:path';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withRcsLogin } from './rcs-login.mjs';
import { isIP } from 'node:net';
import { createRequire } from 'node:module';

const SYSTEM = { userId: '', role: 'admin' };
const PREFIX = 'tl_';

const syncToken = () => process.env.JOB_PORTAL_SYNC_TOKEN || '';
const pushSecret = () => process.env.JOB_PORTAL_PUSH_SECRET || '';
const teamlinkApi = () => String(process.env.TEAMLINK_API_URL || 'http://127.0.0.1:4010').replace(/\/+$/, '');
const companyId = () => process.env.TEAMLINK_COMPANY_ID || 'tmlink';
// Job alerts to the portal's own candidates when an ATS job opens. OFF unless
// asked for: TeamLink keeps candidate e-mails switched off by default.
const jobAlertsOn = () => /^(1|true|yes|on)$/i.test(String(process.env.TEAMLINK_JOB_ALERTS || ''));

export const jobIdFor = (requirementId) => PREFIX + String(requirementId);
export const requirementIdOf = (jobId) =>
  (String(jobId || '').startsWith(PREFIX) ? String(jobId).slice(PREFIX.length) : null);

const log = (...a) => console.log(new Date().toISOString(), '[teamlink]', ...a);

/*
 * FORGOT PASSWORD FOR A CANDIDATE WHO HAS NO LOGIN YET (founder 2026-11-10: "forgot password click chestey mails povadam ledhu").
 * The portal's own POST /api/auth/forgot mails a reset link only to an ACCOUNT (users.email). A candidate who is in the portal's
 * candidates list without an account - a Naukri / Shine mail import whose login mail never left, or one never invited - got nothing,
 * while the screen still said "we've sent a link". Now such a candidate is handed to the portal's OWN inviteCandidate instead: it makes
 * the account and mails the login (email + temporary password, changed at the first sign-in), the candidate portal link and any open
 * AI interview. Somebody with an account still gets the portal's normal reset link (handled = false: the portal's route runs).
 * The answer on screen is the portal's own, the same for every address, so nobody learns who is registered. At most once in 15 minutes
 * per address, and never for do-not-contact.
 */
export const FORGOT_ANSWER = { ok: true, message: "If an account exists for this email, we've sent a password reset link." };
const FORGOT_GAP_MS = 15 * 60 * 1000;
// NO ACCOUNT AT ALL (founder 2026-12-31: "forgot mail petinappudu mails povali, link ochi aa link lo kotha password"): there is no
// password to reset, so the mail carries the link to Register, where they set one. At most once in 15 minutes per address, and
// FORGOT_REGISTER_PER_HOUR in all, so the form cannot be used to fill strangers' inboxes.
const FORGOT_REGISTER_PER_HOUR = 30;
const registerSent = new WeakMap(); // per seen-map: when the register mails of the last hour left
export function registerMail(origin) {
  const link = `${String(origin || '').replace(/\/$/, '')}/#/register/candidate`;
  return {
    subject: 'Set your TeamLink password',
    text: ['Hi,', '', 'We received a password request for this email address on TeamLink. There is no account for it yet.',
      'Open this link to register and choose your password:', '', link, '',
      "If you didn't request this, ignore this email."].join('\n'),
    html: ['<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;font-size:15px;color:#1f2933">', '<p>Hi,</p>',
      '<p>We received a password request for this email address on TeamLink. There is no account for it yet.</p>',
      `<p style="margin:26px 0"><a href="${link}" style="background:#2a4bc0;color:#ffffff;text-decoration:none;padding:12px 22px;`,
      'border-radius:8px;display:inline-block;font-weight:600">Register and set password</a></p>',
      '<p style="color:#52606d">If you didn&#39;t request this, ignore this email.</p>', '</div>'].join(''),
  };
}

export async function forgotWithoutLogin(emailRaw, { withUser, loadInvite, seen, sendRegister = null, now = Date.now() }) {
  const email = String(emailRaw || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { handled: false, why: 'not an email' };
  const found = await withUser(SYSTEM, async (c) => {
    const u = (await c.query('select role, status, must_change_password, last_login_at from users where lower(email) = $1 limit 1', [email])).rows[0];
    if (u) return { account: { role: u.role, status: u.status, neverSignedIn: !u.last_login_at, mustChangePassword: !!u.must_change_password } };
    const cand = (await c.query(
      `select id, name, email, phone, user_id, do_not_contact from candidates where lower(email) = $1 order by created_at asc limit 1`,
      [email])).rows[0] || null;
    return { cand };
  });
  if (found.account) return { handled: false, why: 'has an account', account: found.account };
  const k = found.cand;
  if (!k) {
    if (!sendRegister) return { handled: false, why: 'not a candidate' };
    const before = seen.get(email);
    if (before && now - before < FORGOT_GAP_MS) return { handled: true, result: 'recent' };
    const hour = (registerSent.get(seen) || []).filter((t) => now - t < 60 * 60 * 1000);
    if (hour.length >= FORGOT_REGISTER_PER_HOUR) return { handled: true, result: 'register-limit' };
    registerSent.set(seen, [...hour, now]);
    seen.set(email, now);
    if (seen.size > 5000) seen.delete(seen.keys().next().value);
    const out = await sendRegister(email);
    const ok = !out || !out.status || out.status === 'sent' || out.status === 'delivered';
    log(`forgot password: no account -> register link ${ok ? 'mailed' : 'NOT mailed'}`);
    return { handled: true, result: ok ? 'register-link' : 'not-sent', reason: ok ? null : String(out.error || out.status).slice(0, 200) };
  }
  if (k.user_id) return { handled: false, why: 'has a login under another address' };
  if (k.do_not_contact) return { handled: true, result: 'do-not-contact' };
  const last = seen.get(email);
  if (last && now - last < FORGOT_GAP_MS) return { handled: true, result: 'recent' };
  seen.set(email, now);
  if (seen.size > 5000) seen.delete(seen.keys().next().value);
  const { inviteCandidate } = await loadInvite();
  const name = String(k.name || '').trim() || email.split('@')[0];
  const sent = await inviteCandidate({ id: k.id, name, email, phone: k.phone || null }, { invitedBy: 'Forgot password' });
  const result = sent.invited ? 'invited' : (sent.reason === 'already invited' ? 'already' : 'not-sent');
  log(`forgot password: candidate ${k.id} had no login -> ${result}${sent.reason ? ` (${sent.reason})` : ''}`);
  // the account exists now: go on to the portal's own route, which mails the link to choose a new password
  if (sent.accountCreated) return { handled: false, why: 'login made, reset link', result, delivery: sent.delivery || null };
  return { handled: true, result, reason: sent.reason || null, delivery: sent.delivery || null };
}

/*
 * WHAT HAPPENED TO EACH FORGOT-PASSWORD REQUEST (founder 2026-11-10: "raledhu mail"). The portal's own route says the same thing on
 * screen whatever happens and writes a failure only to its server log, so nobody could see why a reset mail did not arrive. The last
 * 30 requests are kept in memory: when, the address half hidden, which path (account -> portal reset, candidate without a login ->
 * invite, ...), the account's role / status, and the mail result (the portal's own "[auth] reset mail ..." line, or the invite's
 * per-channel delivery). Never a password, token, link or hash. Read by TeamLink's Administrators (GET .../forgot-log).
 */
const forgotLog = [];
export const maskEmail = (e) => { const [u, d] = String(e || '').trim().toLowerCase().split('@'); return d ? `${u.slice(0, 2)}***@${d}` : '(not an email)'; };
let forgotCurrent = null;
let authTap = false;
function tapAuthErrors() {
  if (authTap) return;
  authTap = true;
  const orig = console.error;
  console.error = (...a) => {
    try {
      const t = String(a[0] || '');
      if (forgotCurrent && /^\[auth\] (reset mail|could not start a password reset)/.test(t)) {
        forgotCurrent.portalError = a.map((x) => String(x)).join(' ').slice(0, 300);
      }
    } catch { /* the tap never breaks logging */ }
    return orig.apply(console, a);
  };
}
// Kept in a file too (var/teamlink-forgot-log.json), so a portal restart - several a day while TeamLink deploys - does not empty it.
let forgotFile = '';
function loadForgotLog(root) {
  forgotFile = root ? join(root, 'var', 'teamlink-forgot-log.json') : '';
  if (!forgotFile) return;
  try { const saved = JSON.parse(readFileSync(forgotFile, 'utf8')); if (Array.isArray(saved)) forgotLog.splice(0, forgotLog.length, ...saved.slice(0, 30)); } catch { /* none yet */ }
}
function saveForgotLog() {
  if (!forgotFile) return;
  try { mkdirSync(dirname(forgotFile), { recursive: true }); writeFileSync(`${forgotFile}.tmp`, JSON.stringify(forgotLog)); renameSync(`${forgotFile}.tmp`, forgotFile); } catch { /* the log never breaks a reset */ }
}
function logForgot(entry) {
  forgotLog.unshift(entry);
  if (forgotLog.length > 30) forgotLog.length = 30;
  return entry;
}
export const forgotLogEntries = () => forgotLog.slice();

/* The portal's own modules, imported LAZILY: api/src/config.js reads the
   environment once at import, and dev-server.mjs sets it (DATABASE_URL for
   the embedded database, AUTH_SECRET, PUBLIC_ORIGIN ...) only after it has
   started. By the time a request arrives, it has. */
let ROOT = '';
let mods = null;
async function portal() {
  if (mods) return mods;
  const at = (p) => import(pathToFileURL(join(ROOT, 'api', 'src', p)).href);
  const [db, errors, shapes, storage] = await Promise.all([at('db.js'), at('errors.js'), at('shapes.js'), at('storage.js')]);
  let alerts = null;
  try { alerts = await at('notify/job-alerts.js'); } catch { alerts = null; }
  mods = { withUser: db.withUser, getPool: db.getPool, ApiError: errors.ApiError, toCandidate: shapes.toCandidate, getStorage: storage.getStorage, alerts };
  try { installLoginText((await at('notify/providers.js')).providers); } catch (err) { log('login text: not installed:', err && err.message); }
  return mods;
}

/*
 * THE LOGIN GOES TO THE NUMBER WHEN THERE IS NO EMAIL (founder 2026-11-10: "candidate nii import chesinappuudu valla kii emails lekapothey
 * valla numbers kii mesage vellalii login credientials and teamlink link"). The portal already makes the account of a candidate with no
 * email from the mobile number (login = the 10 digits) and sends the invitation by SMS and WhatsApp too - but its SMS said only "you have
 * been added, sign in: <link>" with NO login and NO password, and its WhatsApp called the number "Login Email". So somebody who has only a
 * phone could never get in. Here, without touching the portal's code, a message that carries a NEW password (an invitation, or new
 * credentials sent again) is rewritten on its way out: the SMS says the login, the temporary password and the TeamLink link
 * (<site>/jobs/#/login/candidate); the WhatsApp labels a number login "Login (mobile number)". Every other message passes unchanged.
 * The password is only put in the message, never logged or stored here.
 */
const isPhoneLogin = (v) => /^\d{10}$/.test(String(v || ''));
export function loginMessage(channel, args) {
  const v = args && args.vars;
  if (!v || Array.isArray(v) || !v.temporary_password || !v.login_email || typeof (args && args.text) !== 'string') return args;
  if (channel === 'sms') {
    const first = String(v.candidate_name || v.to_name || '').trim().split(/\s+/)[0] || '';
    const who = isPhoneLogin(v.login_email) ? 'Login (your mobile number)' : 'Login';
    const text = `TeamLink: Hi ${first || 'there'}, your ${v.company_name || 'TeamLink'} candidate login. `
      + `${who}: ${v.login_email} Password: ${v.temporary_password} Sign in: ${v.portal_link || ''} `
      + '(choose a new password at first sign-in)';
    return { ...args, text: text.replace(/\s+/g, ' ').trim().slice(0, 320) };
  }
  if (channel === 'whatsapp' && isPhoneLogin(v.login_email)) {
    return { ...args, text: args.text.split(`Login Email: ${v.login_email}`).join(`Login (mobile number): ${v.login_email}`) };
  }
  return args;
}
/*
 * ADD CANDIDATE WITHOUT AN EMAIL (founder 2026-11-10: "add candidates loo email compulsory anii unadhii adhii remove cehyuu", screenshot of the
 * portal's quick-add dialog). The portal's POST /api/candidates insists on an email (its createSchema), though its own database, duplicate
 * check and invitation all work with a phone alone. So, without touching the portal's code: a quick add with a phone and NO email is given a
 * one-off stand-in address for the portal's checks, saved with no login sent, then the stand-in is removed (email = null) and the portal's
 * own inviteCandidate makes the login from the mobile number and sends it by SMS / WhatsApp with the TeamLink link (loginMessage above).
 * The answer the dialog gets is the portal's own, with email null and the real delivery result.
 */
export const isPhoneOnlyAdd = (b) => !!b && typeof b === 'object' && !Array.isArray(b)
  && !String(b.email == null ? '' : b.email).trim() && String(b.phone == null ? '' : b.phone).replace(/\D/g, '').length >= 7;
export const standInEmail = () => `nomail-${randomBytes(8).toString('hex')}@phone.invalid`;
/** Removes the stand-in from anything the portal answers (an error message, a duplicate list). */
export const withoutStandIn = (body, standIn) => {
  if (!standIn || body == null) return body;
  try { return JSON.parse(JSON.stringify(body).split(standIn).join('')); } catch { return body; }
};

/*
 * THE LOGIN ALSO GOES BY RCS (founder 2026-11-10): right after the SMS of a message that carries a NEW password, the same login is handed
 * to TeamLink's RCS sender (embed/rcs-login.mjs -> backend/src/utils/rcsCandidateLogin.js). Each send function is wrapped once (marked);
 * (2026-11-23) the SMS relay to TeamLink no longer replaces smsProvider.send: the portal's own send hands the message on (host-integrations.js),
 * so this one wrapper keeps the login text and the RCS on whichever way the SMS leaves.
 */
const rcsOpts = () => ({ api: teamlinkApi(), secret: pushSecret() });
export function installLoginText(providers) {
  if (!providers) return false;
  let wrapped = false;
  for (const ch of ['sms', 'whatsapp']) {
    const o = providers[ch];
    if (!o || typeof o.send !== 'function' || o.send.__teamlinkLoginText) continue; // eslint-disable-line no-continue
    const send = o.send;
    const fn = ch === 'sms'
      ? async function sendWithLogin(args, ...rest) {
        // THE APPROVED DLT LOGIN TEMPLATE (login ID + the candidate's own password setup link), through TeamLink's SMS Push; when TeamLink is not ready for it
        // (template not saved yet) or cannot be reached, the SMS goes as before (embed/login-sms.mjs)
        try {
          const L = await import(pathToFileURL(join(import.meta.dirname, 'login-sms.mjs')).href);
          if (L.isLoginSms(args)) {
            const at = (p) => import(pathToFileURL(join(ROOT, 'api', 'src', p)).href);
            const [db, auth, cfgMod] = await Promise.all([at('db.js'), at('auth.js'), at('config.js')]);
            const done = await L.sendLoginSetupSms(args, {
              api: teamlinkApi(), secret: pushSecret(),
              makeLink: (login) => L.makeSetupLink(login, { withUser: db.withUser, newSessionToken: auth.newSessionToken, origin: cfgMod.config.publicOrigin }),
            });
            if (done.handled) {
              /* this SMS did not pass through the portal's provider, so it is written in the ledger here (0175) */
              await ledger().then((led) => led.recordExternal({ channel: 'sms', type: 'login', to: args.to, vars: args.vars, provider: done.result.provider,
                ref: done.result.ref, ackId: done.result.ackId || null, ok: done.result.status === 'sent', reportable: true })).catch(() => {});
              return withRcsLogin(loginMessage(ch, args), done.result, rcsOpts());
            }
          }
        } catch (err) { log('login sms: skipped:', String((err && err.message) || err).slice(0, 120)); }
        const a = loginMessage(ch, args);
        let result;
        try { result = await send.call(this, a, ...rest); } catch (err) { result = { status: 'failed', provider: 'sms', error: String((err && err.message) || err).slice(0, 300) }; }
        return withRcsLogin(a, result, rcsOpts());
      }
      : function sendWithLogin(args, ...rest) { return send.call(this, loginMessage(ch, args), ...rest); };
    Object.defineProperty(fn, '__teamlinkLoginText', { value: true });
    o.send = fn;
    wrapped = true;
  }
  if (!providers.__teamlinkLoginText) Object.defineProperty(providers, '__teamlinkLoginText', { value: true });
  return wrapped;
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function sameSecret(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

/* ------------------------------------------------------------------ *
 * jobs
 * ------------------------------------------------------------------ */

const str = (v, max = 200) => (v == null || v === '' ? null : String(v).trim().slice(0, max) || null);
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/))
  .map((s) => String(s).trim()).filter(Boolean).slice(0, 60).map((s) => s.slice(0, 200));

function cleanJob(body) {
  const b = body || {};
  const title = str(b.title, 160);
  if (!title || title.length < 2) throw new HttpError(400, 'VALIDATION_FAILED', 'A job title is required.');
  const status = b.status === 'open' ? 'open' : 'closed';
  const openings = Math.max(1, Math.min(9999, parseInt(b.openings, 10) || 1));
  return {
    title,
    location: str(b.location, 120),
    mode: str(b.mode, 40),
    exp_label: str(b.exp, 40),
    pay_label: str(b.pay, 60),
    employment_type: str(b.type, 40),
    hiring_type: str(b.hiringType, 40),
    openings,
    department: str(b.department, 80),
    education: str(b.education, 120),
    skills: list(b.skills),
    description: b.desc == null ? null : String(b.desc).slice(0, 20000),
    responsibilities: list(b.responsibilities),
    requirements: list(b.requirements),
    status,
    // Urgent Hiring follows the ATS priority (founder 2026-12-30); the portal shows it for 30 days from the last sync
    ...(typeof b.urgent === 'boolean' ? { urgent: b.urgent, urgent_until: b.urgent ? new Date(Date.now() + 30 * 86400000).toISOString() : null } : {}),
  };
}

async function ensureCompany(c) {
  await c.query(
    `insert into companies (id, name) values ($1, 'TeamLink Consultants') on conflict (id) do nothing`,
    [companyId()]);
}

/** Insert or update one TeamLink job. Returns { id, status, opened }. */
async function upsertJob(c, requirementId, body) {
  const id = jobIdFor(requirementId);
  const j = cleanJob(body);
  const before = await c.query(`select status from jobs where id=$1`, [id]);
  const was = before.rows[0] ? before.rows[0].status : null;

  // A closed requirement that never reached the portal has nothing to close - unless it is an IMPORT STUB: a requirement that is not on the public portal but
  // that a recruiter must be able to pick when importing a list (founder 2026-11-13: "show all requirements to the recruiters"). Stubs are created closed,
  // so nobody sees them on the portal.
  if (!was && j.status !== 'open' && !(body && body.importStub === true)) return { id, status: null, opened: false, skipped: true };

  const cols = Object.keys(j);
  const vals = cols.map((k) => j[k]);
  if (!was) {
    await ensureCompany(c);
    await c.query(
      `insert into jobs (id, company_id, source, posting_kind, easy_apply, published_at, ${cols.join(',')})
       values ($1, $2, 'teamlink', 'job', true, now(), ${cols.map((_, i) => `$${i + 3}`).join(',')})`,
      [id, companyId(), ...vals]);
  } else {
    await c.query(
      `update jobs set ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')},
              paused = false, archived = false,
              published_at = case when $${cols.length + 2}='open' and published_at is null then now()
                                  else published_at end
        where id=$1`,
      [id, ...vals, j.status]);
  }
  return { id, status: j.status, opened: j.status === 'open' && was !== 'open', skipped: false };
}

function kickAlerts(jobId) {
  if (!jobAlertsOn() || !mods || !mods.alerts || !mods.alerts.runJobAlertsInBackground) return;
  try { mods.alerts.runJobAlertsInBackground(jobId); } catch (err) { log('job alerts not started:', err.message); }
}

/* ------------------------------------------------------------------ *
 * where an applicant came from (ATS-100 B6, 2026-10-06)
 *
 * The portal records ONE source per application (its own ?src= / ?ref= /
 * utm_source capture, kept in the browser). TeamLink also wants the rest
 * of a campaign link - utm_medium, utm_campaign, utm_content - and the
 * referral code (?ref=<code>). Without touching the portal: when a page is
 * opened with any of those in its address, this host sets a small
 * session cookie (tl_attr, HttpOnly, the tab's visit only), and when the
 * portal accepts POST /api/applications it remembers that cookie against
 * the new application id. shapeApplication() sends it as `attribution`.
 * Remembered in run/attribution.json so a restart does not lose it.
 * ------------------------------------------------------------------ */
const ATTR_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref', 'src'];
const ATTR_COOKIE = 'tl_attr';
const ATTR_FILE = join(process.env.JP_PIDFILE ? dirname(process.env.JP_PIDFILE) : join(import.meta.dirname, '..', 'run'), 'attribution.json');
const ATTR_MAX = 5000;
// "Send the portal login to every candidate who arrives" (founder 2026-11-02). The portal's own mail import sends the login message
// only when INTAKE_NOTIFY_CANDIDATES=true (api/src/intake/process.js reads it on every import). TeamLink's switch writes it here, and
// this file keeps it over a restart, so the portal behaves the same before TeamLink's next call after a restart.
const AUTO_FILE = join(process.env.JP_PIDFILE ? dirname(process.env.JP_PIDFILE) : join(import.meta.dirname, '..', 'run'), 'candidate-login-auto.json');
function loadAutoLogins() {
  try {
    const v = JSON.parse(readFileSync(AUTO_FILE, 'utf8'));
    if (v && typeof v.on === 'boolean') process.env.INTAKE_NOTIFY_CANDIDATES = v.on ? 'true' : 'false';
  } catch { /* never set: the portal's own default stays */ }
}
function saveAutoLogins(on) {
  process.env.INTAKE_NOTIFY_CANDIDATES = on ? 'true' : 'false';
  try { mkdirSync(dirname(AUTO_FILE), { recursive: true }); writeFileSync(AUTO_FILE, JSON.stringify({ on, at: new Date().toISOString() })); } catch { /* the env var is already set for this run */ }
}
let attrMap = null;
function attrStore() {
  if (attrMap) return attrMap;
  attrMap = new Map();
  try { Object.entries(JSON.parse(readFileSync(ATTR_FILE, 'utf8'))).forEach(([k, v]) => attrMap.set(k, v)); } catch { /* none yet */ }
  return attrMap;
}
function attrSave() {
  try {
    const m = attrStore();
    while (m.size > ATTR_MAX) m.delete(m.keys().next().value);
    mkdirSync(dirname(ATTR_FILE), { recursive: true });
    const tmp = `${ATTR_FILE}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(m)));
    renameSync(tmp, ATTR_FILE);
  } catch (err) { log('attribution not saved:', err.message); }
}
const attrClean = (v) => String(v == null ? '' : v).replace(/[^\p{L}\p{N} ._+\-/:&]/gu, '').trim().slice(0, 100);
/** The attribution keys in a query object, cleaned; null when there are none. */
export function attributionFromQuery(q) {
  const out = {};
  ATTR_KEYS.forEach((k) => { const v = attrClean(q && q[k]); if (v) out[k] = v; });
  return Object.keys(out).length ? out : null;
}
export function attributionFromCookie(header) {
  const m = new RegExp(`(?:^|;\\s*)${ATTR_COOKIE}=([^;]+)`).exec(String(header || ''));
  if (!m) return null;
  try { return attributionFromQuery(JSON.parse(Buffer.from(decodeURIComponent(m[1]), 'base64url').toString('utf8'))); } catch { return null; }
}
export function rememberAttribution(applicationId, attr) {
  if (!applicationId || !attr) return;
  attrStore().set(String(applicationId), { ...attr, at: new Date().toISOString() });
  attrSave();
}
const attributionOf = (applicationId) => attrStore().get(String(applicationId)) || null;

/** Middleware: set the cookie on arrival; remember it when an application is made. */
export function attributionMiddleware(req, res, next) {
  try {
    if (req.method === 'GET' && req.query) {
      const a = attributionFromQuery(req.query);
      if (a) {
        const prefix = String(req.get('x-forwarded-prefix') || '').replace(/[^/a-z0-9_-]/gi, '') || '/';
        const val = encodeURIComponent(Buffer.from(JSON.stringify(a)).toString('base64url'));
        res.append('Set-Cookie', `${ATTR_COOKIE}=${val}; Path=${prefix}; HttpOnly; SameSite=Lax`);
      }
    } else if (req.method === 'POST' && /^\/api\/applications\/?$/.test(req.path)) {
      const a = attributionFromCookie(req.get('cookie'));
      if (a) {
        const json = res.json.bind(res);
        res.json = (body) => {
          try {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              const id = body && body.application && body.application.id;
              if (id) rememberAttribution(id, a);
            }
          } catch { /* never in the way of the answer */ }
          return json(body);
        };
      }
    }
  } catch (err) { log('attribution middleware:', err.message); }
  next();
}

/* ------------------------------------------------------------------ *
 * applications, shaped for TeamLink
 * ------------------------------------------------------------------ */

const APPLICATION_SQL = `
  select a.*, j.title as job_title
    from applications a
    join jobs j on j.id = a.job_id
   where a.job_id like 'tl\\_%'
     and coalesce(a.import_method, '') <> 'ats_joined'`; // 'ats_joined' = a Joined mark TeamLink itself wrote (below): never handed back to it

async function shapeApplication(c, row) {
  const { toCandidate } = await portal();
  const cand = (await c.query(`select * from candidates where id=$1`, [row.candidate_id])).rows[0];
  if (!cand) return null;
  const k = toCandidate(cand);
  const hasResume = !!(row.resume_path || cand.resume_storage_path);
  // ATS-100 B5: the applicant's own consent answers on the portal (0109
  // candidate_consent_current). In a savepoint: an older portal database
  // without the view must not abort the caller's transaction.
  let consent = null;
  try {
    await c.query('savepoint tl_consent');
    consent = (await c.query(
      `select kind, status, version, created_at from candidate_consent_current where candidate_id=$1`, [row.candidate_id])).rows
      .map((x) => ({ kind: x.kind, status: x.status, version: x.version, at: x.created_at ? new Date(x.created_at).toISOString() : null }));
    await c.query('release savepoint tl_consent');
  } catch {
    try { await c.query('rollback to savepoint tl_consent'); } catch { /* no transaction */ }
    consent = null;
  }
  // The portal's own AI interview for this application (0005 ai_interviews, 0015 ai_interview_due_at), so TeamLink
  // knows who still has to take it (AI reminder calls) and who already did. Same savepoint rule as consent.
  let aiInterview = null;
  try {
    await c.query('savepoint tl_ai');
    const iv = (await c.query(
      `select status, overall_percentage, completed_at, started_at from ai_interviews
        where application_id=$1 order by (status='completed') desc, coalesce(completed_at, started_at, created_at) desc limit 1`, [row.id])).rows[0];
    const due = row.ai_interview_due_at ? new Date(row.ai_interview_due_at).toISOString() : null;
    aiInterview = (iv || due) ? {
      status: iv ? iv.status : 'not_started',
      score: iv && iv.status === 'completed' && iv.overall_percentage != null ? Math.round(Number(iv.overall_percentage)) : null,
      completedAt: iv && iv.status === 'completed' && iv.completed_at ? new Date(iv.completed_at).toISOString() : null,
      dueAt: due,
    } : null;
    await c.query('release savepoint tl_ai');
  } catch {
    try { await c.query('rollback to savepoint tl_ai'); } catch { /* no transaction */ }
    aiInterview = null;
  }
  return {
    event: 'application.created',
    requirementId: requirementIdOf(row.job_id),
    consent,
    attribution: attributionOf(row.id),
    application: {
      id: row.id,
      reference: row.reference || null,
      jobId: row.job_id,
      jobTitle: row.job_title || null,
      stage: row.stage,
      source: row.source || null,
      matchScore: row.match_score == null ? null : Number(row.match_score),
      appliedAt: row.applied_at ? new Date(row.applied_at).toISOString() : null,
      aiInterview,
      // Fetched by TeamLink from GET .../applications/:id/resume (token).
      resume: hasResume ? { fileName: k.resumeFile || cand.resume_file || 'resume', path: `/api/integrations/teamlink/applications/${encodeURIComponent(row.id)}/resume` } : null,
    },
    candidate: {
      id: k.id,
      name: k.name,
      email: k.email || null,
      phone: k.phone || null,
      location: k.location || null,
      title: k.title || null,
      currentCompany: k.currentCompany || null,
      expYears: k.expYears == null ? null : k.expYears,
      skills: k.skills || [],
      education: k.education || null,
      noticePeriod: k.noticePeriod || null,
      currentSalary: k.ctc || null,
      expectedCtc: k.expectedCtc == null ? null : k.expectedCtc,
      preferredLocation: k.preferredLocation || null,
      resumeFile: k.resumeFile || null,
    },
  };
}

/**
 * Send one application to TeamLink. Never throws: an ATS being down must
 * not fail a candidate's application; the sweep and TeamLink's own pull
 * pick up anything that did not get through.
 */
async function pushOne(row) {
  const { withUser } = await portal();
  const payload = await withUser(SYSTEM, (c) => shapeApplication(c, row));
  if (!payload) return { status: 'skipped' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(`${teamlinkApi()}/api/public/job-portal/applications`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-job-portal-secret': pushSecret() },
      body: JSON.stringify(payload),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      log(`application ${row.id} refused by TeamLink: ${res.status} ${text.slice(0, 200)}`);
      return { status: 'failed', code: res.status };
    }
    return { status: 'delivered' };
  } catch (err) {
    log(`application ${row.id} not pushed: ${err.name === 'AbortError' ? 'TeamLink did not answer in time' : err.message}`);
    return { status: 'failed', detail: err.message };
  } finally {
    clearTimeout(timer);
  }
}

// Delivered ids (this process). After a restart the last WINDOW is re-sent;
// TeamLink answers "duplicate" for those and writes nothing.
const delivered = new Set();
const WINDOW_MIN = 30;
let pushing = null;
let again = false;
async function pushRecent() {
  if (!pushSecret()) return;
  if (pushing) { again = true; return; }
  pushing = (async () => {
    try {
      const { withUser } = await portal();
      const rows = await withUser(SYSTEM, (c) => c.query(
        `${APPLICATION_SQL} and a.applied_at >= now() - interval '${WINDOW_MIN} minutes' order by a.applied_at`)).then((r) => r.rows);
      for (const row of rows) {
        if (delivered.has(row.id)) continue;
        // eslint-disable-next-line no-await-in-loop
        const out = await pushOne(row);
        if (out.status === 'delivered' || out.status === 'skipped') delivered.add(row.id);
      }
      if (delivered.size > 5000) [...delivered].slice(0, 2500).forEach((id) => delivered.delete(id));
    } catch (err) {
      log('push sweep failed:', err.message);
    }
  })();
  await pushing;
  pushing = null;
  if (again) { again = false; setTimeout(pushRecent, 200); }
}

/* ------------------------------------------------------------------ *
 * the router
 * ------------------------------------------------------------------ */

/*
 * TEAMLINK'S INTEGRATIONS, ASKED FOR BY THE PORTAL (2026-11-23; backend routes/jobPortalBridge.js GET /api/public/job-portal/integrations,
 * utils/portalIntegrations.js valuesForPortal). Only over this machine's loopback (TEAMLINK_API_URL must be 127.0.0.1 / localhost) with the
 * bridge secret; the answer goes straight into the portal's memory (api/src/notify/host-integrations.js) and is never logged or stored.
 */
const hostApi = () => import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'host-integrations.js')).href);
export function loopbackUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(x.hostname);
  } catch { return false; }
}
export async function pullTeamlinkIntegrations({ api = teamlinkApi(), secret = pushSecret(), fetchFn = fetch } = {}) {
  if (!secret) throw new Error('JOB_PORTAL_PUSH_SECRET is not set');
  if (!loopbackUrl(api)) throw new Error('TEAMLINK_API_URL is not this machine; TeamLink Integrations are only read over 127.0.0.1');
  const res = await fetchFn(`${api}/api/public/job-portal/integrations`, { headers: { 'x-job-portal-secret': secret }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`TeamLink answered ${res.status}`);
  return res.json();
}
/* one portal SMS, sent by TeamLink's SMS channel (its DLT templates, opt-out list and "proven" rule): backend POST /api/public/job-portal/sms */
export async function relaySmsToTeamlink({ to, text, purpose }) {
  if (!to) return { status: 'skipped_no_address', provider: 'teamlink-sms', error: 'no phone number' };
  try {
    const res2 = await fetch(`${teamlinkApi()}/api/public/job-portal/sms`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-job-portal-secret': pushSecret() },
      body: JSON.stringify({ to, text, purpose: purpose || null }), signal: AbortSignal.timeout(20000),
    });
    const out = await res2.json().catch(() => ({}));
    if (out && out.ok) return { status: 'sent', provider: 'teamlink-sms', ref: out.providerRef || null, ...(out.ackId ? { ackId: out.ackId } : {}) };
    if (out && out.notConfigured) return { status: 'not_configured', provider: 'teamlink-sms', error: String(out.error || 'TeamLink SMS is not ready').slice(0, 300) };
    return { status: 'failed', provider: 'teamlink-sms', error: String((out && out.error) || `HTTP ${res2.status}`).slice(0, 300), ...(out && out.unknown ? { unknown: true } : {}) };
  } catch (e) { return { status: 'failed', provider: 'teamlink-sms', error: String((e && e.message) || e).slice(0, 300) }; }
}
/* what TeamLink knows about the SMS it sent for the portal (0175): backend GET /api/public/job-portal/sms-status */
export async function fetchTeamlinkSmsStatus(refs, { api = teamlinkApi(), secret = pushSecret(), fetchFn = fetch } = {}) {
  const res = await fetchFn(`${api}/api/public/job-portal/sms-status?refs=${encodeURIComponent(refs.slice(0, 100).join(','))}`,
    { headers: { 'x-job-portal-secret': secret }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`TeamLink answered ${res.status}`);
  return (await res.json()).statuses || {};
}
/* the portal's delivery ledger (api/src/notify/ledger.js); a portal without it simply records nothing here */
const ledger = () => import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'ledger.js')).href);
function startSmsStatusPoll() {
  if (/^(1|true)$/i.test(String(process.env.DISABLE_BACKGROUND_WORK || ''))) return;
  const timer = setInterval(() => {
    ledger().then((L) => L.pollSmsStatus(fetchTeamlinkSmsStatus)).catch((err) => log('sms delivery status:', String((err && err.message) || err).slice(0, 120)));
  }, 5 * 60 * 1000);
  if (timer.unref) timer.unref();
}
/* People who said "Interested" in TeamLink's WhatsApp chat are Interested in the Talent Pool too. Only somebody with no
   answer yet is changed: a recruiter's own "Not Interested" (or a later stage) is never overwritten. */
export async function syncChatInterested({ api = teamlinkApi(), secret = pushSecret(), fetchFn = fetch, withUser } = {}) {
  if (!secret) return 0;
  const res = await fetchFn(`${api}/api/public/job-portal/interested`, { headers: { 'x-job-portal-secret': secret }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`TeamLink answered ${res.status}`);
  const people = (await res.json()).people || [];
  const phones = people.map((p) => p.phone).filter((p) => String(p || '').length === 10);
  const emails = people.map((p) => p.email).filter(Boolean);
  if (!phones.length && !emails.length) return 0;
  const run = withUser || (await portal()).withUser;
  return run(SYSTEM, async (c) => (await c.query(
    `update candidates set pool_status = 'interested'
      where coalesce(pool_status, 'sourced') in ('sourced', 'registered')
        and (right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = any($1) or lower(coalesce(email, '')) = any($2))
      returning id`, [phones, emails])).rows.length);
}
function startInterestSync() {
  if (/^(1|true)$/i.test(String(process.env.DISABLE_BACKGROUND_WORK || ''))) return;
  const run = () => syncChatInterested().then((n) => { if (n) log(`chat interest: ${n} marked Interested`); })
    .catch((err) => log('chat interest:', String((err && err.message) || err).slice(0, 120)));
  const first = setTimeout(run, 60 * 1000);
  const timer = setInterval(run, 5 * 60 * 1000);
  if (first.unref) first.unref();
  if (timer.unref) timer.unref();
}
/* the rows earlier imports left out, taken in once (reimport-skipped.mjs): a few minutes after start, when the portal is up */
function startSkippedReimport() {
  if (/^(1|true)$/i.test(String(process.env.DISABLE_BACKGROUND_WORK || ''))) return;
  const run = async () => {
    const at = (p) => import(pathToFileURL(join(ROOT, 'api', 'src', p)).href);
    const sheet = await at('routes/spreadsheet.js');
    const route = sheet.default().stack.find((l) => l.route && l.route.path === '/candidates/import' && l.route.methods.post);
    const { withUser } = await portal();
    const { reimportSkipped, settleSkipped } = await import('./reimport-skipped.mjs');
    const t = await reimportSkipped({ withUser, system: SYSTEM, handler: route.route.stack.at(-1).handle, helpers: sheet, log });
    const s = await settleSkipped({ withUser, system: SYSTEM, handler: route.route.stack.at(-1).handle, helpers: sheet, log });
    log(`skipped rows check: ${s.there} already in the portal, ${s.added} added now, ${s.noContact} with no number or email, ${s.failed} file(s) failed`);
    if (t.named) log(`names taken from the email: ${t.named}`);
    if (t.files || t.failed) log(`skipped rows again: ${t.files} file(s), ${t.rows} row(s): ${t.added} added, ${t.already} already there, ${t.noContact} with no number or email, ${t.failed} failed`);
  };
  const first = setTimeout(() => run().catch((err) => log('skipped rows again:', String((err && err.message) || err).slice(0, 160))), 3 * 60 * 1000);
  if (first.unref) first.unref();
}
/* a filter date from the screen: YYYY-MM-DD or nothing */
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
/* the India day of a timestamp is between $n and $n+1 ('' = no limit) */
const inDates = (col, n) => `($${n} = '' or (${col} at time zone 'Asia/Kolkata')::date >= nullif($${n}, '')::date)
      and ($${n + 1} = '' or (${col} at time zone 'Asia/Kolkata')::date <= nullif($${n + 1}, '')::date)`;
/* $1 = the signed-in recruiter ('' for the Admin), $2 = one person of those, or ''. At most 500 rows; total is the full count. */
export function teamDetailSql(kind) {
  const who = `with who as (
      select r.* from recruiters r
       where ($2 = '' or r.id = $2)
         and ($1 = '' or r.id = $1
          or exists (select 1 from recruiters l
                      where l.id = $1 and (l.is_team_lead or exists (select 1 from recruiters x where lower(x.tl_email) = lower(l.email)))
                        and case when coalesce(l.department,'') <> '' then r.department = l.department else lower(r.tl_email) = lower(l.email) end)))`;
  const when = (col) => `to_char(${col} at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')`;
  const person = `c.name as "Name", c.phone as "Phone", c.email as "Email", c.location as "Location"`;
  const from = {
    files: `select i.filename as "File", w.name as "Imported by", ${when('i.created_at')} as "When", i.total_rows as "Rows", i.created_count as "New",
              i.merged_count as "Duplicates", i.skipped_count as "Skipped", count(*) over() as total
         from ${UPLOADS} i join who w on w.id = i.recruiter_id where ${inDates('i.created_at', 3)} order by i.created_at desc`,
    new: `select ${person}, i.filename as "File", w.name as "Imported by", ${when('i.created_at')} as "When", count(*) over() as total
         from candidate_imports i join who w on w.id = i.recruiter_id join candidates c on c.import_id = i.id where ${inDates('i.created_at', 3)} order by i.created_at desc, c.name`,
    already: `select ${person}, i.filename as "File", w.name as "Imported by", ${when('i.created_at')} as "When", count(*) over() as total
         from candidate_imports i join who w on w.id = i.recruiter_id join candidate_merge_logs g on g.import_id = i.id
         join candidates c on c.id = g.candidate_id where ${inDates('i.created_at', 3)} order by i.created_at desc, c.name`,
    skipped: `select x->>'reason' as "Why it was skipped", (select string_agg(v, ' | ') from jsonb_array_elements_text(
                case when jsonb_typeof(x->'raw') = 'array' then x->'raw' else '[]'::jsonb end) v where v <> '') as "What the row had",
              x->>'line' as "Row no", i.filename as "File", w.name as "Imported by", count(*) over() as total
         from candidate_imports i join who w on w.id = i.recruiter_id,
              jsonb_array_elements(case when jsonb_typeof(i.skipped_rows) = 'array' then i.skipped_rows else '[]'::jsonb end) x
        where ${inDates('i.created_at', 3)} and coalesce(x->>'in', '') = '' order by (x->>'reason' like 'not a candidate%'), i.created_at desc`,
    shine: mail('shine'), naukri: mail('naukri'),
    /* APPLIED IN THIS PORTAL (founder 2026-12-29): the candidate applied themselves here (they have a sign-in; not an import, job mail or
       WhatsApp). A job with no recruiter is shown to the Admin and team leads, so nobody who applied is missed. */
    applied: `select c.name as "Name", c.phone as "Phone", c.email as "Email", c.location as "Location", j.title as "Job",
              ${when('a.applied_at')} as "Applied on", 'This portal' as "Applied in",
              case iv.status when 'completed' then 'Completed' when 'in_progress' then 'Started, not finished' when 'abandoned' then 'Not finished' else 'Not taken yet' end as "AI interview",
              round(iv.overall_percentage) as "Score", case when a.resume_path is not null or c.resume_storage_path is not null then 'Yes' else 'No' end as "Resume",
              a.stage::text as "Stage", rec.name as "Recruiter", count(*) over() as total,
              count(*) filter (where iv.status = 'completed') over() as interviewed
         from applications a join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
         left join recruiters rec on rec.id = coalesce(a.recruiter_id, j.recruiter_id)
         left join lateral (select i.status, i.overall_percentage from ai_interviews i where i.application_id = a.id
                             order by (i.status = 'completed') desc, i.created_at desc limit 1) iv on true
        where a.import_method is null and coalesce(a.source, '') not in ('Bulk Import', 'rediscovery', 'teamlink', 'whatsapp') and c.user_id is not null
          and (coalesce(a.recruiter_id, j.recruiter_id) in (select id from who)
               or (coalesce(a.recruiter_id, j.recruiter_id) is null and $2 = '' and ($1 = '' or exists (select 1 from who where id <> $1))))
          and ${inDates('a.applied_at', 3)}
        order by a.applied_at desc`,
    sent: `select ${person}, w.name as "Sent by", count(*) over() as total
         from applications a join who w on w.id = a.recruiter_id join candidates c on c.id = a.candidate_id
        where a.ats_pushed_via = 'send_to_ats' and ${inDates('a.ats_pushed_at', 3)} order by c.name`,
    /* the skipped rows of one person's files as they were read (cells), to import them again */
    cells: `select i.id as "importId", i.filename as "file", x->'raw' as "cells", count(*) over() as total
         from candidate_imports i join who w on w.id = i.recruiter_id,
              jsonb_array_elements(case when jsonb_typeof(i.skipped_rows) = 'array' then i.skipped_rows else '[]'::jsonb end) x
        where ${inDates('i.created_at', 3)} and w.id = $1 and jsonb_typeof(x->'raw') = 'array' and coalesce(x->>'reason', '') not like 'skipped%' order by i.created_at desc`,
  }[kind];
  function mail(source) {
    return `select ${person}, w.name as "Mailbox of", count(*) over() as total
         from (select distinct b.recruiter_id, m.candidate_id from email_messages m join email_mailboxes b on b.id = m.mailbox_id
                where m.candidate_id is not null and m.from_address ilike '%${source}%' and ${inDates('m.received_at', 3)}) s
         join who w on w.id = s.recruiter_id join candidates c on c.id = s.candidate_id order by c.name`;
  }
  /* every list takes the same four values; the ones a list does not use are still named so Postgres can type them */
  return from ? `${who}, args as (select $1::text, $2::text, $3::text, $4::text) ${from} limit ${kind === 'cells' ? 5000 : 500}` : '';
}
let integrationsRegistered = false;
function registerTeamlinkIntegrations() {
  if (integrationsRegistered) return;
  integrationsRegistered = true;
  startSmsStatusPoll();
  startInterestSync();
  startSkippedReimport();
  hostApi().then((H) => {
    H.useHostIntegrations({ load: () => pullTeamlinkIntegrations(), sendSms: relaySmsToTeamlink });
    log('integrations: the portal uses TeamLink Administration > Integrations for the channels it has not connected itself');
    // TeamLink may still be starting: ask now, and again a little later
    H.refreshHostIntegrations({ force: true }).catch(() => {});
    const again = setTimeout(() => { H.refreshHostIntegrations({ force: true }).catch(() => {}); }, 20000);
    if (again.unref) again.unref();
  }).catch((err) => log('integrations: not registered:', String((err && err.message) || err).slice(0, 160)));
}

export function teamlinkFrontRouter({ root, express }) {
  ROOT = root;
  registerTeamlinkIntegrations();
  const r = express.Router();
  const json = express.json({ limit: '5mb' });
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ATS-100 B6: utm_* / ?ref= remembered for the application (see above).
  r.use(attributionMiddleware);

  // An application the portal has just accepted goes to TeamLink at once.
  r.use((req, res, next) => {
    if (req.method === 'POST' && /^\/api\/applications(\/|$)/.test(req.path)) {
      res.on('finish', () => { if (res.statusCode >= 200 && res.statusCode < 300) setTimeout(pushRecent, 150); });
    }
    next();
  });

  // Forgot password: a candidate with no login yet gets their login made and mailed (forgotWithoutLogin above); anyone else falls
  // through to the portal's own reset (the parsed body stays on req for it). A failure here never blocks the portal's route.
  const forgotSeen = new Map();
  tapAuthErrors();
  loadForgotLog(ROOT);
  r.post('/api/auth/forgot', json, (req, res, next) => {
    const entry = logForgot({ at: new Date().toISOString(), email: maskEmail(req.body && req.body.email) });
    res.on('finish', () => { entry.httpStatus = res.statusCode; saveForgotLog(); setTimeout(() => { if (forgotCurrent === entry) forgotCurrent = null; }, 3000); });
    forgotWithoutLogin(req.body && req.body.email, {
      withUser: async (...a) => (await portal()).withUser(...a),
      loadInvite: () => import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'invite.js')).href),
      seen: forgotSeen,
      sendRegister: async (to) => {
        const at = (p) => import(pathToFileURL(join(ROOT, 'api', 'src', p)).href);
        const [{ emailProvider }, { config }] = await Promise.all([at('notify/providers.js'), at('config.js')]);
        return emailProvider.send({ to, ...registerMail(config.publicOrigin) });
      },
    }).then((out) => {
      Object.assign(entry, { path: out.handled ? `invite: ${out.result}` : out.why, account: out.account || null, reason: out.reason || null,
        delivery: out.delivery || null });
      if (out.handled) return res.json(FORGOT_ANSWER);
      if (out.why === 'has an account') entry.path = 'portal reset link';
      forgotCurrent = entry;
      return next();
    }).catch((err) => {
      entry.path = 'check failed, portal reset tried';
      entry.reason = String((err && err.message) || err).slice(0, 200);
      log('forgot password check failed:', entry.reason);
      forgotCurrent = entry;
      next();
    });
  });

  // Add Candidate with a phone and no email (isPhoneOnlyAdd above). Anything else goes to the portal's route exactly as it came.
  r.post('/api/candidates', json, (req, res, next) => {
    if (!isPhoneOnlyAdd(req.body)) return next();
    const standIn = standInEmail();
    const wantLogin = req.body.sendCredentials !== false;
    const phone = String(req.body.phone);
    req.body.email = standIn;
    req.body.sendCredentials = false; // no login to the stand-in: it is sent below, to the number
    const send = res.json.bind(res);
    res.json = (body) => {
      res.json = send;
      const cand = body && body.candidate;
      if (res.statusCode >= 300 || !cand || !cand.id) return send(withoutStandIn(body, standIn));
      (async () => {
        const { withUser } = await portal();
        await withUser(SYSTEM, (c) => c.query('update candidates set email = null where id = $1 and lower(email) = $2', [cand.id, standIn]));
        const out = { ...body, candidate: { ...cand, email: null } };
        const credentials = { attempted: false, sent: false, accountCreated: false, delivery: {} };
        if (wantLogin) {
          credentials.attempted = true;
          const { inviteCandidate } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'invite.js')).href);
          const sending = inviteCandidate({ id: cand.id, name: cand.name || cand.fullName || [req.body.firstName, req.body.lastName].filter(Boolean).join(' '),
            email: null, phone: cand.phone || phone }, { invitedBy: (req.session && req.session.userId) || 'recruiter' });
          sending.catch((err) => log('add without email: the login failed after the reply:', err && err.message));
          let timer = null;
          const late = Symbol('still sending');
          const done = await Promise.race([sending, new Promise((ok) => { timer = setTimeout(() => ok(late), Number(process.env.INVITE_WAIT_MS || 4000)); })]);
          clearTimeout(timer);
          if (done === late) Object.assign(credentials, { queued: true, reason: 'still sending' });
          else Object.assign(credentials, { sent: !!done.invited, accountCreated: !!done.accountCreated, delivery: done.delivery || {}, ...(done.reason ? { reason: done.reason } : {}) });
        }
        out.credentials = credentials;
        return out;
      })().then((out) => send(out), (err) => {
        log('add without email: after the save:', err && err.message);
        send(withoutStandIn({ ...body, candidate: { ...cand, email: null },
          credentials: { attempted: true, sent: false, delivery: {}, reason: 'the login could not be sent - use Resend credentials' } }, standIn));
      });
      return res;
    };
    return next();
  });

  /*
   * ADD CANDIDATE: the email is optional in the quick-add dialog (embed/quick-add-addon.js, added to the portal's pages by the TeamLink proxy).
   */
  /*
   * THE BULK "Start AI Calls" BUTTON: Kavya places the calls (embed/kavya-campaign.mjs). The portal's own dialer is switched off
   * (OUTBOUND_CALLS_ENABLED stays off); this route answers the page's POST /api/ai-calling/campaign in the portal's own shape.
   */
  /*
   * TEMPLATES & CAMPAIGNS: the Omni-Channel WhatsApp templates / campaigns appear in the portal's own lists (embed/omni-mirror.mjs), and
   * the portal's WhatsApp templates are read by TeamLink's Omni-Channel hub through GET /api/integrations/teamlink/comm-templates below.
   */
  const mirrorDeps = async () => {
    const { withUser } = await portal();
    const { resolveSession } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    return {
      resolveSession, api: teamlinkApi(), secret: pushSecret(),
      emailOf: async (session) => ((await withUser(SYSTEM, (c) => c.query('select email from users where id = $1', [session.userId]))).rows[0] || {}).email,
    };
  };
  // the import wizards' job list: every department near the top, the department in each label (embed/import-jobs.mjs)
  r.get('/api/candidates/import/jobs', wrap(async (req, res, next) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'import-jobs.mjs')).href);
    const { withUser } = await portal();
    const { resolveSession } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const { cookieOf } = await import(pathToFileURL(join(import.meta.dirname, 'kavya-campaign.mjs')).href);
    return M.importJobsForDepartment({ resolveSession, withUser, cookieOf, cookieName: process.env.SESSION_COOKIE || 'tl_session' })(req, res, (err) => (err ? next(err) : M.importJobsMiddleware()(req, res, next)));
  }));
  // the Talent Pool / Find Candidates list says who imported each candidate (embed/import-stats.mjs)
  r.get('/api/candidates', wrap(async (req, res, next) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'import-stats.mjs')).href);
    const { withUser } = await portal();
    return M.tagImportedBy(withUser, SYSTEM)(req, res, next);
  }));
  for (const kind of ['templates', 'campaigns']) {
    r.get(`/api/comm/${kind}`, wrap(async (req, res, next) => {
      const M = await import(pathToFileURL(join(import.meta.dirname, 'omni-mirror.mjs')).href);
      return M.omniMirror(kind, await mirrorDeps())(req, res, next);
    }));
  }
  r.get('/tl-addon/omni-panel.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'omni-panel-addon.js'));
  });
  // SEND TO ATS REACHES THE ATS AT ONCE: after a send is answered, TeamLink looks immediately (embed/ats-now.mjs); its one-minute look stays
  r.use(['/api/ats/send-to-pipeline', '/api/ats/send-applications'], wrap(async (req, res, next) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'ats-now.mjs')).href);
    return M.atsNow({ api: teamlinkApi(), secret: pushSecret() })(req, res, next);
  }));
  // SEND TO ATS for a requirement not published on the portal goes to the ATS itself (embed/send-to-ats-stub.mjs); published jobs are the portal's own route
  r.post('/api/ats/send-to-pipeline', json, wrap(async (req, res, next) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'send-to-ats-stub.mjs')).href);
    const { withUser } = await portal();
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.csrfProtection(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    return M.sendToAtsForStubs({ withUser, guard, api: teamlinkApi(), secret: pushSecret() })(req, res, next);
  }));
  // RECRUITER HOME NUMBERS (founder 2026-12-21: total / new candidates / applications must count everyone who came in - Naukri / Shine mail,
  // file imports, the ATS, registrations - not only people who applied to this recruiter's posts). Signed-in recruiters and admins.
  // One answer for the whole portal, kept 60 s (the counts walk every candidate once; the portal has one database connection).
  const homeCache = new Map(); // by who asked: a recruiter's own numbers differ from the next one's
  /* ADMIN: of the candidates who were given a login (imports, mail, a recruiter adding them), who has signed in and who chose their own password */
  r.get('/api/teamlink/login-stats', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const { withUser } = await portal();
    const sent = `with sent as (
        select candidate_id as id from candidate_invites where status = 'sent'
        union select candidate_id from applications where import_login_notified_at is not null),
      who as (
        select c.name, c.phone, c.email, u.last_login_at, (u.last_login_at is not null and not u.must_change_password) as changed
          from sent s join candidates c on c.id = s.id join users u on u.id = c.user_id and u.role = 'candidate')`;
    const out = await withUser(SYSTEM, async (c) => ({
      counts: (await c.query(`${sent} select count(*)::int as sent, count(last_login_at)::int as "loggedIn", count(*) filter (where changed)::int as changed from who`)).rows[0],
      people: (await c.query(`${sent} select name, phone, email, changed, to_char(last_login_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') as at
          from who where last_login_at is not null order by last_login_at desc limit 1000`)).rows,
    }));
    res.set('Cache-Control', 'no-store').json(out);
  }));

  r.get('/api/teamlink/home-counts', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const me = req.session && req.session.role === 'recruiter' ? String(req.session.profileId || '') : '';
    const hit = homeCache.get(me);
    if (hit && Date.now() - hit.at < 60000) return res.json(hit.out);
    const { withUser } = await portal();
    // "Mine" (founder 2026-12-21: everything related to THIS recruiter): the candidates they own, the ones their imports and their Naukri / Shine mailbox brought
    // in (a merged duplicate too - its import_id is theirs), and everybody who applied through them or to a job of theirs. An Admin has no "mine": the whole portal.
    const row = await withUser(SYSTEM, async (c) => (await c.query(
      `with base as (
         select x.id, x.created_at, x.user_id, x.source_details, x.pool_department, u.created_at as user_created,
                (x.owner_recruiter_id = $1 or x.import_id in (select i.id from candidate_imports i where i.recruiter_id = $1)) as own,
                exists (select 1 from applications a left join jobs j on j.id = a.job_id
                         where a.candidate_id = x.id and (a.recruiter_id = $1 or j.recruiter_id = $1)) as applied
           from candidates x left join users u on u.id = x.user_id
          where (select not pool_is_limited($1)) or x.id in (select pool_visible_ids($1)))
       select count(*)::int as total,
              (select bde_is_limited($1)) as bde,
              count(*) filter (where pool_department = 'Education')::int as d_education,
              count(*) filter (where pool_department = 'Medical')::int as d_medical,
              count(*) filter (where pool_department = 'Manufacturing')::int as d_manufacturing,
              count(*) filter (where user_id is not null)::int as registered,
              count(*) filter (where user_id is null and candidate_is_imported(id))::int as imported,
              count(*) filter (where created_at >= now() - interval '7 days' or user_created >= now() - interval '7 days')::int as new7,
              count(*) filter (where user_created >= now() - interval '7 days')::int as new7_registered,
              count(*) filter (where created_at >= now() - interval '7 days' and user_created is null and coalesce(source_details,'') not in ('TeamLink ATS','Chatbot') and candidate_is_imported(id))::int as new7_imported,
              count(*) filter (where created_at >= now() - interval '7 days' and user_created is null and source_details in ('TeamLink ATS','Chatbot'))::int as new7_ats,
              count(*) filter (where source_details = 'Chatbot')::int as chat_total,
              count(*) filter (where source_details = 'Chatbot' and created_at >= now() - interval '7 days')::int as chat_new7,
              count(*) filter (where $1 <> '' and (own or applied))::int as mine_total,
              count(*) filter (where $1 <> '' and own)::int as mine_imported,
              count(*) filter (where $1 <> '' and applied)::int as mine_applied,
              count(*) filter (where $1 <> '' and (own or applied) and (created_at >= now() - interval '7 days' or user_created >= now() - interval '7 days'))::int as mine_new7
         from base`, [me])).rows[0]);
    // the latest people to arrive: registered themselves, chatbot, imported or from the ATS
    const recent = await withUser(SYSTEM, async (c) => (await c.query(
      `select x.name, coalesce(x.location,'') as location, greatest(x.created_at, coalesce(u.created_at, x.created_at)) as at,
              case when x.user_id is not null then 'Registered' when x.source_details = 'Chatbot' then 'Chatbot'
                   when x.source_details = 'TeamLink ATS' then 'ATS' when x.import_id is not null then 'File import' else coalesce(x.source,'Added') end as how
         from candidates x left join users u on u.id = x.user_id
        where (select not pool_is_limited($1)) or x.id in (select pool_visible_ids($1))
        order by 3 desc limit 10`, [me])).rows);
    const out = {
      recent, chatbot: { total: row.chat_total, new7: row.chat_new7 },
      total: row.total, registered: row.registered, imported: row.imported,
      new7: row.new7, new7Registered: row.new7_registered, new7Imported: row.new7_imported, new7Ats: row.new7_ats,
      new7Other: Math.max(0, row.new7 - row.new7_registered - row.new7_imported - row.new7_ats),
      // a BDE's figures are their team's only (0173): no "mine" split, the departments instead
      mine: me && !row.bde ? { total: row.mine_total, imported: row.mine_imported, applied: row.mine_applied, new7: row.mine_new7 } : null,
      bde: !!row.bde,
      // the department split is a BDE's and the Admin's only (founder 2026-12-23)
      departments: !me || row.bde ? { Education: row.d_education, Medical: row.d_medical, Manufacturing: row.d_manufacturing } : null,
    };
    homeCache.set(me, { at: Date.now(), out });
    return res.json(out);
  }));
  // WHO CAME IN TODAY AND YESTERDAY, ON THE ADMIN DASHBOARD (founder 2026-12-29: "eroju and ninna job portal lo antha mandi join ayyaru ... adhi
  // dashboard lo kanipinchali"). India time. Without ?kind= the counts; with ?kind=&day= the people behind one number.
  r.get('/api/teamlink/day-joins', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const day = (col) => `(${col} at time zone 'Asia/Kolkata')::date`;
    const is = (col, ago) => `${day(col)} = (now() at time zone 'Asia/Kolkata')::date - ${ago}`;
    const since = `((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp at time zone 'Asia/Kolkata'`;
    const web = `coalesce(c.source_details,'') like 'Applied on tmlink.in%'`;
    const KINDS = {
      registered: { from: 'candidates c join users u on u.id = c.user_id', at: 'u.created_at', where: 'true' },
      applied: { from: 'applications a join candidates c on c.id = a.candidate_id left join jobs j on j.id = a.job_id', at: 'a.applied_at', where: 'a.import_method is null', extra: `coalesce(j.title,'')` },
      website: { from: 'candidates c', at: 'c.created_at', where: `c.user_id is null and ${web}` },
      imported: { from: 'candidates c', at: 'c.created_at', where: `c.user_id is null and not (${web}) and candidate_is_imported(c.id)` },
      total: { from: 'candidates c', at: 'c.created_at', where: 'true' },
    };
    const { withUser } = await portal();
    const k = KINDS[String(req.query.kind || '')];
    if (k) {
      const ago = req.query.day === 'yesterday' ? 1 : 0;
      const rows = (await withUser(SYSTEM, (c) => c.query(
        `select c.name, coalesce(c.phone,'') as phone, ${k.extra || `coalesce(c.source,'')`} as how, to_char(${k.at} at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM') as at
           from ${k.from} where ${k.at} >= ${since} and ${is(k.at, ago)} and ${k.where} order by ${k.at} desc limit 500`))).rows;
      return res.json({ rows });
    }
    const out = { today: {}, yesterday: {} };
    for (const [name, q] of Object.entries(KINDS)) {
      // eslint-disable-next-line no-await-in-loop
      const n = (await withUser(SYSTEM, (c) => c.query(
        `select count(*) filter (where ${is(q.at, 0)})::int as today, count(*) filter (where ${is(q.at, 1)})::int as yesterday
           from ${q.from} where ${q.at} >= ${since} and ${q.where}`))).rows[0];
      out.today[name] = n.today;
      out.yesterday[name] = n.yesterday;
    }
    return res.json(out);
  }));

  // WHO IMPORTED HOW MUCH, FOR THE PERSON ASKING (founder 2026-12-22:"tls ki emo aa recruiter antha data import chesaru ... position tho
  // patu ... shine mail nunchi enni import ayyayi"). An Admin: everyone; a team lead: their team (a BDE lead: the BDE department); a
  // recruiter: themself. Files / rows / new / already-there (merged) / skipped from the import records; Shine and Naukri from their mailbox.
  /* who said Interested to MY promotions (a team lead: their department's recruiters'; the Admin: everybody's) */
  r.get('/api/teamlink/promo-interested', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const me = req.session.role === 'recruiter' ? String(req.session.profileId || '') : '';
    let query = 'all=1';
    if (me) {
      const { withUser } = await portal();
      const team = await withUser(SYSTEM, async (c) => (await c.query(
        `select lower(r.email) as email from recruiters r
          where r.id = $1
             or exists (select 1 from recruiters l
                         where l.id = $1 and (l.is_team_lead or exists (select 1 from recruiters x where lower(x.tl_email) = lower(l.email)))
                           and case when coalesce(l.department,'') <> '' then r.department = l.department else lower(r.tl_email) = lower(l.email) end)`,
        [me])).rows);
      query = `emails=${encodeURIComponent(team.map((x) => x.email).filter(Boolean).join(','))}`;
    }
    if (!pushSecret()) return res.json({ total: 0, people: [] });
    try {
      const out = await fetch(`${teamlinkApi()}/api/public/job-portal/promo-interested?${query}`, {
        headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(10000),
      });
      if (!out.ok) return res.status(502).json({ error: 'TeamLink did not answer' });
      return res.json(await out.json());
    } catch { return res.status(502).json({ error: 'TeamLink did not answer' }); }
  }));

  r.get('/api/teamlink/team-imports', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const me = req.session.role === 'recruiter' ? String(req.session.profileId || '') : '';
    const { withUser } = await portal();
    // who is working here today (HRMS, TeamLink answers) - for the Admin's table and a team lead's
    let present = null;
    if (pushSecret()) {
      try {
        const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/present-staff`, {
          headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(6000),
        });
        if (out.ok) { const list = (await out.json()).emails; if (Array.isArray(list) && list.length) present = list.map((e) => String(e).toLowerCase()); }
      } catch { /* the table still shows */ }
    }
    let rows = await withUser(SYSTEM, async (c) => (await c.query(
      `with who as (
         /* WHO SEES WHOSE (founder 2026-12-28, replaces 12-26): only the Admin sees everyone; a team lead their own team; a recruiter
            only their own imports and job mail. "open" = that same set. */
         select r.*, ($1 = '' or r.id = $1
             or exists (select 1 from recruiters l
                         where l.id = $1 and (l.is_team_lead or exists (select 1 from recruiters x where lower(x.tl_email) = lower(l.email)))
                           and case when coalesce(l.department,'') <> '' then r.department = l.department else lower(r.tl_email) = lower(l.email) end)) as open
           from recruiters r
          where ($1 = '' and ($4::text[] is null or lower(r.email) = any($4::text[])))
             or ($1 <> '' and (coalesce(r.department,'') = 'BDE')
                  = exists (select 1 from recruiters m where m.id = $1 and coalesce(m.department,'') = 'BDE'))),
       files as (
         select recruiter_id, count(*)::int as files, coalesce(sum(total_rows),0)::int as rows_read, coalesce(sum(created_count),0)::int as created,
                coalesce(sum(merged_count),0)::int as merged, coalesce(sum(skipped_count),0)::int as skipped, max(created_at) as last_import
           from ${UPLOADS} u where ${inDates('created_at', 2)} group by recruiter_id),
       mail as (
         select b.recruiter_id,
                count(distinct m.candidate_id) filter (where m.from_address ilike '%shine%')::int as shine,
                count(distinct m.candidate_id) filter (where m.from_address ilike '%naukri%')::int as naukri
           from email_messages m join email_mailboxes b on b.id = m.mailbox_id
          where m.candidate_id is not null and ${inDates('m.received_at', 2)} group by b.recruiter_id),
       why as (
         select recruiter_id, jsonb_object_agg(reason, n) as reasons from (
           select i.recruiter_id, coalesce(x->>'reason', 'no reason kept') as reason, count(*)::int as n
             from candidate_imports i,
                  jsonb_array_elements(case when jsonb_typeof(i.skipped_rows) = 'array' then i.skipped_rows else '[]'::jsonb end) x
            where ${inDates('i.created_at', 2)} group by 1, 2) z group by recruiter_id),
       sent as (
         select recruiter_id, count(distinct candidate_id)::int as n from applications
          where ats_pushed_via = 'send_to_ats' and ${inDates('ats_pushed_at', 2)} group by recruiter_id)
       select w.id, w.name, w.email, w.position_code, w.department, w.employee_id, coalesce(st.n,0) as sent,
              coalesce(f.files,0) as files, coalesce(f.rows_read,0) as rows_read, coalesce(f.created,0) as created,
              coalesce(f.merged,0) as merged, coalesce(f.skipped,0) as skipped, f.last_import,
              coalesce(mm.shine,0) as shine, coalesce(mm.naukri,0) as naukri, y.reasons, w.open
         from who w left join files f on f.recruiter_id = w.id left join mail mm on mm.recruiter_id = w.id left join sent st on st.recruiter_id = w.id left join why y on y.recruiter_id = w.id
        where case when $1 <> '' then w.open else $4::text[] is not null or f.files > 0 or mm.shine > 0 or mm.naukri > 0 end
        order by coalesce(f.rows_read,0) + coalesce(mm.shine,0) + coalesce(mm.naukri,0) desc, w.name`, [me, day(req.query.from), day(req.query.to), null])).rows);
    /* PEOPLE WHO HAVE LEFT are listed only when they have something to show in the chosen dates (imports, job mail, sent to the ATS),
       under their own name - so the totals never change; one with nothing is left out (founder 2026-12-28, "present employees only;
       past ones only if they imported"). Without HRMS's answer the table shows everyone, as before. */
    if (present) {
      rows = rows.filter((x) => x.id === me || present.includes(String(x.email || '').toLowerCase())
        || ['files', 'shine', 'naukri', 'sent'].some((k) => Number(x[k]) > 0));
    }
    // joined this month: TeamLink's own figures (only it knows who joined), cut to the people in this table
    let joined = null;
    if (pushSecret()) {
      try {
        const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/joined-month`, {
          headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(6000),
        });
        if (out.ok) joined = await out.json();
      } catch { /* the table still shows; Joined reads as a dash */ }
    }
    const mineOf = (x) => ((joined && joined.people) || []).filter((p) => (p.emails || []).includes(String(x.email || '').toLowerCase())
      || (!(p.emails || []).length && String(p.recruiter || '').trim().toLowerCase() === String(x.name || '').trim().toLowerCase()));
    // names of people (who joined, and what a skipped row had) only for the rows this login may open
    const theirs = rows.filter((x) => x.open).flatMap((x) => mineOf(x));
    // the recruiter's own imports, as people: how many in their files, and what today's files brought
    let mine = null;
    if (me) {
      mine = await withUser(SYSTEM, async (c) => (await c.query(
        `with f as (select (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date as today,
                           created_count, merged_count from ${UPLOADS} u where recruiter_id = $1)
         select (select count(*)::int from my_imported_ids($1)) as people,
                coalesce(sum(created_count) filter (where today), 0)::int as "todayNew",
                coalesce(sum(merged_count) filter (where today), 0)::int as "todayAlready"
           from f`, [me])).rows[0]);
    }
    const total = (await withUser(SYSTEM, async (c) => (await c.query('select count(*)::int as n from candidates')).rows[0])).n;
    const own = await withUser(SYSTEM, async (c) => (await c.query(teamDetailSql('applied'), [me, '', day(req.query.from), day(req.query.to)])).rows[0]);
    const departments = (await withUser(SYSTEM, async (c) => (await c.query('select department, people from department_totals($1)', [me])).rows));
    return res.json({
      total,
      departments,
      applied: { total: own ? Number(own.total) : 0, interviewed: own ? Number(own.interviewed) : 0 },
      mine,
      present: !!present,
      joined: joined ? { label: joined.label, people: theirs.map((p) => ({ candidate: p.candidate, job: p.job, client: p.client, joiningDate: p.joiningDate, recruiter: p.recruiter })) } : null,
      people: rows.map((x) => ({
        sent: x.sent, joined: joined && !x.other ? mineOf(x).length : null, open: x.open, other: !!x.other,
        id: x.id, name: x.name, email: String(x.email || '').toLowerCase(), reasons: (x.open && x.reasons) || {}, position: x.position_code || x.employee_id || '', department: x.department || '', files: x.files, rows: x.rows_read,
        created: x.created, merged: x.merged, skipped: x.skipped, shine: x.shine, naukri: x.naukri, lastImport: x.last_import,
      })),
    });
  }));
  /* what is behind a number on the Recruiters' data tiles: the same people as the tile counts (me, or my team when I lead) */
  r.get('/api/teamlink/team-imports/detail', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const me = req.session.role === 'recruiter' ? String(req.session.profileId || '') : '';
    const sql = teamDetailSql(String(req.query.kind || ''));
    const range = [day(req.query.from), day(req.query.to)];
    if (!sql) return res.status(400).json({ error: 'Unknown list' });
    const { withUser } = await portal();
    const rows = await withUser(SYSTEM, async (c) => (await c.query(sql, [me, String(req.query.person || ''), ...range])).rows);
    return res.json({ total: rows.length ? Number(rows[0].total) : 0, rows: rows.map(({ total, interviewed, ...x }) => x) });
  }));

  // JOINED THIS MONTH on the admin Recruiters page: TeamLink's own figures (backend utils/portalJoined.js). Portal admins only.
  // THE TL DASHBOARD (2026-12-22): ./teamlink-analytics.mjs
  analyticsRoute({ r, wrap, root: ROOT, portal, system: SYSTEM, teamlinkApi, pushSecret });

  // THE CANDIDATE'S WHATSAPP CHAT (2026-12-22): what the Omni-channel assistant and the ATS said with this candidate, read-only. Shown to
  // the candidate's own recruiter (owns them, imported them, or holds an application of theirs), that recruiter's team lead, and an Admin.
  // TeamLink holds the chat (utils/portalChat.js); it is asked by phone number only after the check here has passed.
  r.get('/api/teamlink/candidate-chat', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const me = req.session.role === 'recruiter' ? String(req.session.profileId || '') : '';
    if (req.session.role === 'recruiter' && !me) return res.status(403).json({ error: { message: 'This chat is not available to this login.' } });
    const { withUser } = await portal();
    const row = await withUser(SYSTEM, async (c) => (await c.query(
      `with who as (
         select r.id from recruiters r
          where r.id = $2
             or exists (select 1 from recruiters l
                         where l.id = $2 and (l.is_team_lead or exists (select 1 from recruiters x where lower(x.tl_email) = lower(l.email)))
                           and case when coalesce(l.department,'') <> '' then r.department = l.department else lower(r.tl_email) = lower(l.email) end))
       select c.name, c.phone, c.alt_phone,
              ($2 = ''
                or c.owner_recruiter_id in (select id from who)
                or c.import_id in (select i.id from candidate_imports i where i.recruiter_id in (select id from who))
                or exists (select 1 from candidate_merge_logs m join candidate_imports i on i.id = m.import_id
                            where m.candidate_id = c.id and i.recruiter_id in (select id from who))
                or exists (select 1 from applications a where a.candidate_id = c.id and a.recruiter_id in (select id from who))
                -- whoever may open the profile may open the chat (founder 2026-12-29: the department shares its candidates)
                or c.id in (select pool_visible_ids($2))) as allowed
         from candidates c where c.id = $1`, [String(req.query.id || '').slice(0, 64), me])).rows[0]);
    if (!row) return res.status(404).json({ error: { message: 'Candidate not found.' } });
    if (!row.allowed) return res.status(403).json({ error: { message: 'This candidate is not in your list, so the chat is not shown.' } });
    const phones = [row.phone, row.alt_phone].filter(Boolean).join(',');
    if (!phones) return res.json({ name: row.name, messages: [], note: 'No phone number on file.' });
    if (!pushSecret()) return res.status(503).json({ error: { message: 'The chat cannot be read just now.' } });
    try {
      const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/candidate-chat?phones=${encodeURIComponent(phones)}`, {
        headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(20000),
      });
      if (!out.ok) throw new Error(`status ${out.status}`);
      const chat = await out.json();
      return res.json({ name: row.name, messages: chat.messages || [], note: chat.note || '' });
    } catch {
      return res.status(502).json({ error: { message: 'The chat cannot be read just now. Please try again.' } });
    }
  }));

  r.get('/api/teamlink/joined-month', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    if (!pushSecret()) return res.status(503).json({ error: 'TeamLink connection is not set up' });
    const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/joined-month`, {
      headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(60000),
    });
    if (!out.ok) return res.status(502).json({ error: 'TeamLink did not answer' });
    return res.json(await out.json());
  }));
  // ROWS AN IMPORT DID NOT SAVE (2026-12-19): who uploaded which file, which row, the first cells of it and why it was left out. Portal admins only.
  //   GET /api/teamlink/import-skipped            -> { total, rows: [...] }      GET /api/teamlink/import-skipped?format=csv -> a CSV to download
  r.get('/api/teamlink/import-skipped', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(ROOT, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const { withUser } = await portal();
    const files = await withUser(SYSTEM, async (c) => (await c.query(
      `select i.id, i.filename, i.created_at, i.skipped_count, i.skipped_rows, coalesce(r.name, u.name, '') as by_whom
         from candidate_imports i left join recruiters r on r.id = i.recruiter_id left join users u on u.id = i.imported_by
        where i.skipped_rows is not null and jsonb_array_length(i.skipped_rows) > 0 order by i.created_at desc limit 200`)).rows);
    const rows = [];
    for (const f of files) for (const x of (f.skipped_rows || [])) rows.push({ file: f.filename, by: f.by_whom, on: f.created_at, line: x.line, name: x.name || '', reason: x.reason || '', cells: (x.raw || []).join(' | ') });
    if (String(req.query.format || '') === 'csv') {
      const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', 'attachment; filename="import-skipped-rows.csv"');
      return res.send(['file,uploaded by,uploaded on,line,name,reason,first cells'].concat(rows.map((x) => [x.file, x.by, x.on, x.line, x.name, x.reason, x.cells].map(q).join(','))).join('\n'));
    }
    return res.json({ total: rows.length, rows: rows.slice(0, 2000) });
  }));
  r.get('/tl-addon/app-selection.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'app-selection-addon.js'));
  });
  r.get('/tl-addon/kavya-bulk.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'kavya-bulk-addon.js'));
  });
  r.post(['/api/ai-calling/campaign', '/api/ai-calling/call'], json, wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const K = await import(pathToFileURL(join(import.meta.dirname, 'kavya-campaign.mjs')).href);
    const { withUser } = await portal();
    const { resolveSession } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const out = await K.placeCampaign(req, { resolveSession, withUser, api: teamlinkApi(), secret: pushSecret() });
    res.status(out.status).json(out.body.error ? { ...out.body, error: { code: out.body.code || 'ERROR', message: out.body.error } , message: out.body.error } : out.body);
  }));

  r.get('/tl-addon/quick-add.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'quick-add-addon.js'));
  });

  r.use('/api/integrations/teamlink', (req, res, next) => {
    if (!syncToken()) return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'JOB_PORTAL_SYNC_TOKEN is not set on the job portal.' } });
    if (!sameSecret(req.get('x-teamlink-token'), syncToken())) {
      return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid integration token.' } });
    }
    res.set('Cache-Control', 'no-store');
    return next();
  }, json);

  /*
   * FORGOT PASSWORD THAT REALLY SENDS THE MAIL (founder 2026-11-10: "forgot password kii kuda alaney mail send ayela cheyali" - ten
   * presses, no mail, while TeamLink's own test mail reached Gmail). The portal's POST /api/auth/forgot gave up the moment its one
   * database connection was busy ("[auth] could not start a password reset: timeout exceeded when trying to connect") and logged
   * nothing when a mail did go, so nobody could tell. Same route, answered here first, the portal's own code unchanged:
   *   - the same screen, the same answer for every address (no hint whether an account exists), 5 requests per address per hour;
   *   - the link is made by the portal's OWN startPasswordReset (its table, its expiry, its one-use rule), tried 3 times when busy;
   *   - the mail is the portal's own text, sent by the portal's mail account; if that fails, by TeamLink's email account (the one
   *     whose test mail arrives), through the bridge (backend routes/jobPortalBridge.js POST /email);
   *   - every outcome is written to the portal log (address masked, never the link), so check-portal-login-on-vps.ps1 shows it.
   */
  const forgotHits = new Map();
  const forgotLimited = (key, max) => {
    const now = Date.now(); const list = (forgotHits.get(key) || []).filter((t) => now - t < 3_600_000);
    list.push(now); forgotHits.set(key, list);
    if (forgotHits.size > 5000) forgotHits.delete(forgotHits.keys().next().value);
    return list.length > max;
  };
  const maskMail = (e) => { const [u, d] = String(e).split('@'); return `${u.slice(0, 3)}***@${d || ''}`; };
  const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
  r.post('/api/auth/forgot', json, wrap(async (req, res) => {
    const SAME = { ok: true, message: "If an account exists for this email, we've sent a password reset link." };
    const email = String((req.body && req.body.email) || '').trim();
    if (email.length < 3 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Please enter a valid email address.' } });
    }
    const ipRaw = String(req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim().replace(/^::ffff:/, '');
    const ip = isIP(ipRaw) ? ipRaw : null;
    if (forgotLimited(`em:${email.toLowerCase()}`, 5) || forgotLimited(`ip:${ip || 'unknown'}`, 30)) {
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many reset requests. Please wait an hour and try again.' } });
    }
    const auth = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    let issued = null; let lastErr = null;
    for (let i = 0; i < 3; i += 1) {
      try { issued = await auth.startPasswordReset({ email, ip }); lastErr = null; break; } catch (e) { lastErr = e; await pause(1500 * (i + 1)); } // eslint-disable-line no-await-in-loop
    }
    if (lastErr) { log(`forgot password: reset mail NOT sent to ${maskMail(email)} - the link could not be made after 3 tries: ${lastErr.message}`); return res.json(SAME); }
    if (!issued) { log(`forgot password: no reset mail - no active portal account for ${maskMail(email)}`); return res.json(SAME); }

    const { config } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'config.js')).href);
    const base = String(config.publicOrigin || '').replace(/\/$/, '');
    const link = `${base}/reset-password?token=${encodeURIComponent(issued.token)}`;
    const greeting = issued.name ? `Hi ${issued.name},` : 'Hi,';
    const safe = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const subject = 'Reset your TeamLink password';
    const text = [greeting, '', 'We received a request to reset the password on your TeamLink account.', 'Open this link to choose a new one:', '', link, '',
      `This link can be used once and expires in ${issued.minutes} minutes.`, '', "If you didn't request this, ignore this email - your password has", 'not been changed.'].join('\n');
    const html = ['<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;font-size:15px;color:#1f2933">', `<p>${safe(greeting)}</p>`,
      '<p>We received a request to reset the password on your TeamLink account.</p>',
      `<p style="margin:26px 0"><a href="${safe(link)}" style="background:#2a4bc0;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block;font-weight:600">Reset password</a></p>`,
      `<p style="color:#52606d">This link can be used once and expires in ${issued.minutes} minutes.</p>`,
      '<p style="color:#52606d">If you didn&#39;t request this, ignore this email &mdash; your password has not been changed.</p>', '</div>'].join('');

    let how = null; let why = '';
    try {
      const { emailProvider } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'providers.js')).href);
      /* 'never' queued: when the portal cannot send it, TeamLink's account does, below */
      const sent = await emailProvider.send({ to: issued.email, subject, text, html, purpose: 'password_reset', defer: 'never' });
      if (sent && (sent.status === 'sent' || sent.status === 'delivered')) how = 'the portal mail account';
      else why = `portal mail: ${(sent && (sent.error || sent.status)) || 'no answer'}`;
    } catch (e) { why = `portal mail: ${e.message}`; }
    if (!how) {
      try {
        const r2 = await fetch(`${teamlinkApi()}/api/public/job-portal/email`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-job-portal-secret': pushSecret() },
          body: JSON.stringify({ to: issued.email, subject, text, html }), signal: AbortSignal.timeout(30000),
        });
        const o = await r2.json().catch(() => ({}));
        await ledger().then((led) => led.recordExternal({ channel: 'email', type: 'password_reset', to: issued.email, provider: 'teamlink-email',
          ref: o.providerRef || null, ok: !!o.ok, error: o.ok ? null : o.error })).catch(() => {});
        if (o && o.ok) how = 'TeamLink\'s email account'; else why += `; TeamLink email: ${String((o && o.error) || `HTTP ${r2.status}`).slice(0, 200)}`;
      } catch (e) { why += `; TeamLink email: ${e.message}`; }
    }
    log(how ? `forgot password: reset mail sent to ${maskMail(issued.email)} through ${how}` : `forgot password: reset mail NOT sent to ${maskMail(issued.email)} - ${why}`);
    return res.json(SAME);
  }));

  /*
   * WHY A CANDIDATE'S SIGN-IN SAYS "INCORRECT EMAIL OR PASSWORD" (founder 2026-11-10; backend/scripts/portal-login-check.js,
   * check-portal-login-on-vps.ps1). Asked through the running portal, not with a second database connection: the live portal's own
   * database takes one connection only ("Connection terminated unexpectedly"). READ ONLY, as the portal administrator (the row rules
   * let it read accounts and login messages); never a password, hash or token.
   *   POST /api/integrations/teamlink/login-check  { find }  ->  { users: [...], candidates: [{ ..., invites: [...] }] }
   */
  //   GET /api/integrations/teamlink/forgot-log  ->  { entries: [...newest first], email: { configured, host, from } }   (see forgotLog above)
  /* did the portal's mails and SMS go? the same counts the portal's Admin sees (job_portal-main/api/src/notify/mail-report.js), addresses masked */
  r.get('/api/integrations/teamlink/mail-report', wrap(async (_req, res) => {
    await portal();
    const M = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'mail-report.js')).href);
    res.json(await M.mailReport());
  }));

  r.get('/api/integrations/teamlink/forgot-log', wrap(async (_req, res) => {
    res.json({ entries: forgotLogEntries(), email: await emailInfo().catch(() => null) });
  }));

  /*
   * SUSPENDED AI INTERVIEWS, READ ONLY (founder 2026-11-11: "ai interview click chestey back velthundi, interview suspended ani vastundi").
   *   GET /api/integrations/teamlink/interview-suspensions -> { interviews: [...recent suspended / warned...], audit: [...their latest events...] }
   */
  r.get('/api/integrations/teamlink/interview-suspensions', wrap(async (_req, res) => {
    const { withUser } = await portal();
    const out = await withUser(SYSTEM, async (c) => {
      const interviews = (await c.query(`select id, application_id, candidate_id, attempt_number, status, integrity_status, integrity_strikes,
          suspension_code, suspension_message, suspension_question_no, detection_count, started_at, suspended_at, retake_available_at, retake_blocked
          from ai_interviews where suspended_at > now() - interval '3 days' or integrity_strikes > 0 and started_at > now() - interval '3 days'
          order by coalesce(suspended_at, started_at) desc limit 15`)).rows;
      const ids = interviews.map((i) => i.id);
      const audit = ids.length ? (await c.query(`select interview_id, action, detail, actor_role, at from ai_interview_audit
          where interview_id = any($1::text[]) order by at desc limit 40`, [ids])).rows : [];
      // what the recogniser actually delivered for the newest interviews (length and the first words only), to see whether speech is captured
      const recent = (await c.query(`select interview_id, seq, part, answered, length(coalesce(transcript,'')) as chars, left(coalesce(transcript,''), 70) as starts, submitted_at
          from ai_interview_answer_parts where interview_id in (select id from ai_interviews order by created_at desc limit 3)
          order by submitted_at desc nulls last limit 30`)).rows;
      return { interviews, audit, recent };
    });
    res.json(out);
  }));

  /* READ ONLY: what a candidate's profile holds after a resume was matched (founder 2026-11-13: "srikanth reddy ni chudu"). Names only the profile columns a resume fills.
     GET /api/integrations/teamlink/candidate-resume-check?name=<part of the name> -> { candidates: [...up to 5] } */
  r.get('/api/integrations/teamlink/candidate-resume-check', wrap(async (req, res) => {
    const q = String(req.query.name || '').trim().slice(0, 60);
    if (q.length < 3) return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'name (3+ letters) is required' } });
    const { withUser } = await portal();
    const rows = await withUser(SYSTEM, async (c) => (await c.query(
      `select id, name, exp, exp_years, relevant_exp_years, skills, title, current_company, education, location, notice_period, summary,
              resume_file, resume_uploaded_at, resume_parsed_at, resume_parser, resume_chars, resume_fields_detected, resume_parse_confidence, resume_parse_error,
              (select count(*) from candidate_experience e where e.candidate_id = c.id) as employment_rows,
              (select count(*) from candidate_education d where d.candidate_id = c.id) as education_rows,
              (case when $2 then left(resume_text, 6000) end) as text
         from candidates c where name ilike $1 order by resume_uploaded_at desc nulls last limit 5`, [`%${q}%`, req.query.text === "1"])).rows);
    res.json({ candidates: rows });
  }));

  /* READ ONLY: how many TeamLink jobs the portal holds (by status) - what the import's role picker can offer.  GET /api/integrations/teamlink/import-jobs-check */
  r.get('/api/integrations/teamlink/import-jobs-check', wrap(async (_req, res) => {
    const { withUser } = await portal();
    const out = await withUser(SYSTEM, async (c) => {
      const byStatus = (await c.query(`select status, count(*)::int as n from jobs where id like 'tl\\_%' group by 1 order by 2 desc`)).rows;
      const stubs = (await c.query(`select count(*)::int as n from jobs where id like 'tl\\_%' and status='closed' and published_at is not null`)).rows[0];
      const sample = (await c.query(`select id, title, status from jobs where id like 'tl\\_%' order by (status='open') desc, published_at desc nulls last limit 5`)).rows;
      return { byStatus, closedWithDate: stubs && stubs.n, sample };
    });
    res.json(out);
  }));

  /* One more attempt for ONE suspended interview, on the founder's word (2026-11-11: "Yes, grant retake"): the same control a recruiter has
     (interview_retake_control 'extra_attempt'), audited as retake.extra_attempt.  POST { interviewId, reason } */
  r.post('/api/integrations/teamlink/interview-retake', wrap(async (req, res) => {
    const id = String((req.body && req.body.interviewId) || '');
    const reason = String((req.body && req.body.reason) || '').slice(0, 200);
    if (!/^aiv_[a-z0-9]+$/i.test(id) || reason.length < 3) return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'interviewId and reason are required' } });
    const { withUser } = await portal();
    const row = await withUser(SYSTEM, async (c) => (await c.query(`select id, status, retake_available_at, retake_blocked from interview_retake_control($1, 'extra_attempt', $2, null)`, [id, reason])).rows[0]);
    res.json({ ok: true, interview: row });
  }));

  /*
   * JUNK CANDIDATES FROM IMPORTS (founder 2026-11-10: names showing as 7.56947364E9 after a bulk import; backend/scripts/portal-junk-candidates.js).
   * READ ONLY, asked through the running portal (its database takes one connection). A candidate whose NAME is only digits / dots / "e+" (a phone
   * or an Excel date read as a name) or has fewer than two letters. Counts and examples only; nothing is changed.
   *   GET /api/integrations/teamlink/junk-candidates  ->  { total, junk, byImport: [...], examples: [...] }
   */
  r.get('/api/integrations/teamlink/junk-candidates', wrap(async (_req, res) => {
    const { withUser } = await portal();
    const JUNK = `(coalesce(name,'') ~ '^[0-9.,eE+ -]*$' or length(regexp_replace(coalesce(name,''), '[^A-Za-z\u00C0-\uFFFF]', '', 'g')) < 2)`;
    const out = await withUser(SYSTEM, async (c) => {
      const total = Number((await c.query('select count(*) as n from candidates')).rows[0].n);
      const junk = Number((await c.query(`select count(*) as n from candidates where ${JUNK}`)).rows[0].n);
      const byImport = (await c.query(`select coalesce(import_id,'(not from an import)') as import_id, count(*) as n, min(created_at) as first_at
          from candidates where ${JUNK} group by 1 order by n desc limit 15`)).rows;
      const examples = (await c.query(`select id, name, email, phone, import_id, created_at, user_id is not null as has_login
          from candidates where ${JUNK} order by created_at desc limit 25`)).rows;
      return { total, junk, byImport, examples };
    });
    res.json(out);
  }));

  /*
   * CLEAN-UP OF THE JUNK CANDIDATES (founder 2026-11-10: "start cheyyi"). Strict on purpose, nothing else is touched:
   *   a candidate whose NAME has no letter at all (only digits, dots, "e+", punctuation: "7.56947364E9", "....") - a name written in ANY
   *   alphabet, fancy fonts included, is never matched - AND whose portal account has never signed in.
   *   GET  /api/integrations/teamlink/junk-candidates/dump              -> { rows: [full candidate + login rows] }   (read only: the backup)
   *   POST /api/integrations/teamlink/junk-candidates/delete { ids, expect } -> { deleted }   deletes the account (the candidate and its
   *        dependants go with it, ON DELETE CASCADE) of exactly those ids that STILL match, in one transaction; `expect` must equal the
   *        number of ids or nothing is done.
   */
  const JUNK_STRICT = `(coalesce(c.name,'') ~ '^[0-9.,eE+ -]*$' or coalesce(c.name,'') ~ '^[\\x01-\\x40\\x5B-\\x60\\x7B-\\x7F]*$')`;
  r.get('/api/integrations/teamlink/junk-candidates/dump', wrap(async (_req, res) => {
    const { withUser } = await portal();
    const rows = await withUser(SYSTEM, async (c) => (await c.query(`select to_jsonb(c) as candidate, to_jsonb(u) - 'password_hash' as login
        from candidates c left join users u on u.id = c.user_id
        where ${JUNK_STRICT} and (u.id is null or u.last_login_at is null) order by c.created_at`)).rows);
    res.json({ count: rows.length, rows });
  }));
  r.post('/api/integrations/teamlink/junk-candidates/delete', wrap(async (req, res) => {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : [];
    if (!ids.length || ids.length > 200 || Number(req.body.expect) !== ids.length) {
      return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'ids (1-200) and expect (the same number) are required' } });
    }
    // The portal's own role may not delete from `users` ("permission denied for table users"), so this one clean-up uses the pool's own
    // database login, like the reset-link read below: ONE transaction, the same strict junk rule re-checked inside it, everything rolled back
    // if the count differs or any row is left. Never reached by a browser: the TeamLink router in front of the portal guards this path.
    const { getPool } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'db.js')).href);
    const c = await getPool().connect();
    let out;
    try {
      await c.query('begin');
      const ok = (await c.query(`select c.id, c.user_id from candidates c left join users u on u.id = c.user_id
          where c.id = any($1::text[]) and ${JUNK_STRICT} and (u.id is null or u.last_login_at is null) for update of c`, [ids])).rows;
      if (ok.length !== ids.length) throw Object.assign(new Error(`only ${ok.length} of ${ids.length} still match the junk rule - nothing deleted`), { status: 409 });
      const userIds = ok.map((x) => x.user_id).filter(Boolean);
      await c.query('delete from candidates where id = any($1::text[])', [ids]);
      if (userIds.length) await c.query('delete from users where id = any($1::uuid[])', [userIds]);
      const left = Number((await c.query('select count(*) as n from candidates where id = any($1::text[])', [ids])).rows[0].n);
      if (left) throw new Error(`${left} rows are still there after the delete - rolled back`);
      await c.query('commit');
      out = { deleted: ids.length };
    } catch (e) {
      try { await c.query('rollback'); } catch { /* the connection is going away */ }
      throw e;
    } finally { c.release(); }
    res.json(out);
  }));

  r.post('/api/integrations/teamlink/login-check', wrap(async (req, res) => {
    const find = String((req.body && req.body.find) || '').trim().toLowerCase().replace(/[%_]/g, '');
    if (find.length < 4) return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'find needs at least 4 letters' } });
    const like = `%${find}%`;
    const digits = find.replace(/\D/g, '');
    const { withUser } = await portal();
    const out = await withUser(SYSTEM, async (c) => {
      const users = (await c.query(`select id, email, role, status, created_at, last_login_at, updated_at, must_change_password
          from users where lower(email) like $1 order by created_at limit 20`, [like])).rows;
      const cands = (await c.query(`select c.id, c.name, c.email, c.phone, c.user_id, c.created_at, u.email as login_email, u.status as login_status
          from candidates c left join users u on u.id = c.user_id
          where lower(coalesce(c.email,'')) like $1 or lower(c.name) like $1
             ${digits.length >= 6 ? "or regexp_replace(coalesce(c.phone,''), '\\D', '', 'g') like $2" : ''}
          order by c.created_at limit 20`, digits.length >= 6 ? [like, `%${digits}%`] : [like])).rows;
      for (const k of cands) {
        // eslint-disable-next-line no-await-in-loop
        k.invites = (await c.query(`select channel, status, to_address, provider, error, created_at from candidate_invites
            where candidate_id = $1 order by created_at desc limit 6`, [k.id]).catch(() => ({ rows: [] }))).rows;
      }
      return { users, candidates: cands };
    });
    // where the portal's mails go (Forgot password, logins): TeamLink's SMTP account, set in memory after each portal start
    out.email = await emailInfo().catch(() => null);
    // does the mail server accept the portal's login? (nodemailer verify: connects and signs in, sends nothing)
    try {
      const P = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'providers.js')).href);
      out.smtpCheck = await P.verifySmtp();
    } catch (e) { out.smtpCheck = { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
    // the reset links made for these accounts (when, used or not; never the token). The row rule hides password_resets from every role,
    // so this one read uses the pool's own connection without dropping to the app role - read only, inside a read-only transaction.
    if (out.users.length) {
      try {
        const { getPool } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'db.js')).href);
        const c = await getPool().connect();
        try {
          await c.query('begin read only');
          // a database login that obeys the row rules would read nothing here and look like "no request": say "unknown" instead
          const free = (await c.query('select rolsuper or rolbypassrls as free from pg_roles where rolname = current_user')).rows[0];
          if (!free || !free.free) throw new Error('this database login cannot see reset links (row rules apply to it)');
          const rows = (await c.query(`select user_id, created_at, expires_at, used_at from password_resets
              where user_id = any($1::uuid[]) order by created_at desc limit 20`, [out.users.map((u) => u.id)])).rows;
          out.users.forEach((u) => { u.resets = rows.filter((x) => x.user_id === u.id).map(({ created_at, expires_at, used_at }) => ({ created_at, expires_at, used_at })); });
        } finally {
          // the portal has ONE connection: it must go back closed, never inside this read-only transaction
          let clean = true;
          try { await c.query('rollback'); } catch { clean = false; }
          c.release(clean ? undefined : true);
        }
      } catch (e) { out.resetsError = String((e && e.message) || e).slice(0, 200); }
    }
    return res.json(out);
  }));

  loadAutoLogins();
  // GET / POST .../candidates/auto  { on }  -> { on }: whether imported Naukri / Shine candidates are sent their login by the portal itself
  r.get('/api/integrations/teamlink/candidates/auto', (_req, res) => res.json({ on: /^true$/i.test(String(process.env.INTAKE_NOTIFY_CANDIDATES || '')) }));
  r.post('/api/integrations/teamlink/candidates/auto', (req, res) => {
    if (!req.body || typeof req.body.on !== 'boolean') return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'on must be true or false' } });
    saveAutoLogins(req.body.on);
    return res.json({ on: req.body.on });
  });
  /*
   * THE PORTAL SENDS WHATSAPP FROM TEAMLINK'S OWN NUMBER (founder 2026-11-02: "job portal loo kudaa ee social media accounts and whtsapp anii
   * same undalii ... intergrate avalii job portal loo ki automatic gaa"). The portal's primary WhatsApp number is read from its config on
   * every send (whatsapp/numbers.js credentialsFor), so TeamLink hands it the number it already sends from (its default WhatsApp number,
   * Administration -> Integrations -> WhatsApp) and the portal's messages (candidate logins, interview invitations) leave from the
   * same number. Nothing is stored by the portal: it lives in memory, TeamLink sends it again after every portal start and whenever the
   * number changes (backend/src/utils/portalIntegrations.js). The token is never sent back.
   *   POST .../whatsapp/primary { accessToken, phoneNumberId, businessId }  ->  { configured, phoneNumberId (last 4) }
   *   GET  .../whatsapp/primary                                             ->  { configured, phoneNumberId (last 4), pid }
   */
  const waInfo = async () => {
    const cfg = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'config.js')).href)).config;
    const id = String(cfg.whatsappPhoneId || '');
    return { configured: !!(cfg.whatsappApiKey && id), phoneNumberId: id ? `…${id.slice(-4)}` : null, pid: process.pid };
  };
  r.get('/api/integrations/teamlink/whatsapp/primary', wrap(async (_req, res) => res.json(await waInfo())));
  r.post('/api/integrations/teamlink/whatsapp/primary', wrap(async (req, res) => {
    const b = req.body || {};
    const token = String(b.accessToken || '').trim();
    const phoneId = String(b.phoneNumberId || '').trim();
    if (!token || !/^\d{5,24}$/.test(phoneId)) return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'accessToken and a numeric phoneNumberId are required' } });
    /* (2026-11-23) into the TeamLink layer of the channel overlay, so a WhatsApp channel the portal administrator connected still wins */
    const H = await hostApi();
    H.setHostValues('whatsapp', { ...(H.hostValues().whatsapp || {}), accessToken: token, phoneNumberId: phoneId, businessId: b.businessId ? String(b.businessId).trim() : '' });
    log('whatsapp: TeamLink\'s number handed over (used while the portal\'s own WhatsApp channel is not connected)');
    return res.json(await waInfo());
  }));

  /*
   * THE PORTAL SENDS EMAIL AND SMS THROUGH TEAMLINK'S OWN CHANNELS (founder 2026-11-02: "job portal kii anii integrations connect cheyuu").
   *   EMAIL  TeamLink's Email (SMTP) account (Administration -> Integrations -> Email) becomes the portal's SMTP: same server, same From.
   *          The portal reads config.smtp* on every send, so the values are set in memory and the cached connection is dropped.
   *   SMS    The portal speaks MSG91 / Fast2SMS / Twilio, TeamLink uses the SMS Push Platform (web.smsgw.in), which the portal cannot
   *          talk to. So the portal's SMS provider hands every message to TeamLink (POST {TEAMLINK_API_URL}/api/public/job-portal/sms with the
   *          existing bridge secret), which sends it through its own SMS channel with its own DLT templates and "proven" rule.
   * Nothing is written to the portal's database or disk. TeamLink sends these again after every portal start (backend/src/utils/
   * portalIntegrations.js). No password is ever returned.
   *   POST .../email/config { host, port, secure, encryption, user, pass, fromAddress, fromName }  ->  { configured, host, from }
   *   GET  .../email/config                                                                         ->  { configured, host, from, pid }
   *   POST .../sms/relay { on }   GET .../sms/relay                                                 ->  { relay, pid }
   */
  const emailInfo = async () => {
    const cfg = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'config.js')).href)).config;
    return { configured: !!(cfg.emailFrom && cfg.smtpHost && cfg.smtpUser && cfg.smtpPass), host: cfg.smtpHost || null, from: cfg.emailFrom || null, pid: process.pid };
  };
  r.get('/api/integrations/teamlink/email/config', wrap(async (_req, res) => res.json(await emailInfo())));
  r.post('/api/integrations/teamlink/email/config', wrap(async (req, res) => {
    const b = req.body || {};
    const host = String(b.host || '').trim();
    const fromAddress = String(b.fromAddress || '').trim();
    const port = Number(b.port);
    if (!host || !fromAddress || !Number.isInteger(port) || port < 1 || port > 65535) return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'host, fromAddress and a port are required' } });
    /* (2026-11-23) into the TeamLink layer of the channel overlay, so an Email channel the portal administrator connected still wins */
    const enc = String(b.encryption || '').toUpperCase();
    (await hostApi()).setHostValues('email', {
      host, port, encryption: enc === 'STARTTLS' ? 'STARTTLS' : enc === 'NONE' ? 'None' : (b.secure === false && !enc ? 'STARTTLS' : 'SSL'),
      user: String(b.user || '').trim(), pass: String(b.pass || ''), fromAddress, fromName: String(b.fromName || '').trim(),
    });
    log('email: TeamLink\'s SMTP account handed over (used while the portal\'s own Email channel is not connected)');
    return res.json(await emailInfo());
  }));

  /* (2026-11-23) the relay is now part of the channel overlay (api/src/notify/host-integrations.js): the portal's SMS sender hands a message
     to TeamLink only while the portal's own SMS channel is not connected. This door stays for the older TeamLink tick. */
  const relayInfo = async () => {
    const H = await hostApi();
    return { relay: !!(H.hostValues().sms && H.hostValues().sms.relay), inUse: H.hostSmsActive(), pid: process.pid };
  };
  r.get('/api/integrations/teamlink/sms/relay', wrap(async (_req, res) => res.json(await relayInfo())));
  r.post('/api/integrations/teamlink/sms/relay', wrap(async (req, res) => {
    if (!req.body || typeof req.body.on !== 'boolean') return res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'on must be true or false' } });
    (await hostApi()).setHostValues('sms', { relay: req.body.on });
    return res.json(await relayInfo());
  }));

  /*
   * TEAMLINK ADMINISTRATION > INTEGRATIONS FOR THE PORTAL'S CHANNELS (2026-11-23). The portal ASKS TeamLink (this machine only, the bridge
   * secret) for its Email / WhatsApp / SMS / AI values - at start, when it sends (at most once a minute), every minute, and when TeamLink
   * nudges it here. A channel the portal administrator connected in the portal's own Integrations always wins. Answers say which
   * channels are in use, never a value.
   *   GET  .../integrations/refresh   ->  { pid, registered, inUse: { email, sms, whatsapp, ai }, own: { email, sms, whatsapp }, error }
   *   POST .../integrations/refresh   ->  the same, after asking TeamLink again
   */
  const bridgeState = async () => {
    const H = await hostApi();
    const inUse = Object.fromEntries(['email', 'sms', 'whatsapp', 'ai'].map((k) => [k, H.channelInUse(k)]));
    const own = Object.fromEntries(['email', 'sms', 'whatsapp'].map((k) => [k, H.ownChannelConnected(k)]));
    return { pid: process.pid, registered: H.hostRegistered(), inUse, own, error: H.hostLastError() };
  };
  r.get('/api/integrations/teamlink/integrations/refresh', wrap(async (_req, res) => res.json(await bridgeState())));
  r.post('/api/integrations/teamlink/integrations/refresh', wrap(async (_req, res) => {
    await (await hostApi()).refreshHostIntegrations({ force: true });
    return res.json(await bridgeState());
  }));

  r.get('/api/integrations/teamlink/ping', (_req, res) => res.json({ ok: true, host: 'teamlink-embed', pid: process.pid }));

  /*
   * THE AI INTERVIEW ADD-ON (founder 2026-10-30: "score candidate kii kuda kanipinchaliii thanuu akkada m mistake chestunaroo
   * vallakii teluvalli and ekkada ee changes chesukondii anii kuda ai suuggest chyaliii inetrview complete ayinakaa").
   *   GET /tl-addon/interview.js            the browser add-on (embed/interview-addon.js), added to the portal's pages by the TeamLink
   *                                         proxy (backend/src/utils/jobPortalEmbed.js): steadier live capture, a background-voice
   *                                         check while the candidate answers, and the score + coaching screen at the end.
   *   GET /api/tl-interview/:id/coach       the candidate's OWN completed interview (their portal session; the database's row
   *                                         rules decide what they may read): the score, and per question what was missing and
   *                                         what to change - written by the portal's AI model when it has one (AI_API_KEY), by
   *                                         plain rules otherwise. Cached per interview (job-portal-app/run/coach-cache.json).
   * The portal's own code is not changed.
   */
  r.get('/tl-addon/interview.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'interview-addon.js'));
  });
  /*
   * THE APPLY LINK FROM WHATSAPP (founder 2026-11-09): /tl-addon/apply-link.js (embed/apply-link-addon.js). A job link with tl_apply=1 sends a visitor
   * without a login to registration first ("You're applying for <job>"), and the portal's own apply flow sends the application after they register.
   */
  /*
   * IMPORT RESUMES THAT ALSO ADD THE NEW PEOPLE (founder 2026-11-10, embed/resume-import.mjs + embed/resume-import-addon.js): a resume of
   * somebody new makes the candidate, attaches it and sends a login with the TeamLink link; files are read a few at a time. The portal's
   * own session, CSRF and role checks guard it; the portal's own modules do the work.
   */
  r.get('/tl-addon/resume-import.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'resume-import-addon.js'));
  });
  r.post('/api/tl-resumes/import', (req, res, next) => {
    import(pathToFileURL(join(import.meta.dirname, 'resume-import.mjs')).href)
      .then((m) => m.handler(ROOT))
      .then((h) => h(req, res, next), next);
  });
  r.get('/tl-addon/apply-link.js', (_req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(import.meta.dirname, 'apply-link-addon.js'));
  });
  r.get('/api/tl-interview/:id/coach', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const coach = await import(pathToFileURL(join(import.meta.dirname, 'interview-coach.mjs')).href);
    const { withUser } = await portal();
    const out = await coach.coachFor({ root: ROOT, req, withUser, interviewId: String(req.params.id) });
    res.status(out.status || 200).json(out.body);
  }));

  /*
   * THE INTERVIEW IN THE CANDIDATE'S LANGUAGE (founder 2026-11-05, embed/interview-language.mjs, add-on section 5): the questions in Telugu / Hindi,
   * an answer put into English for the portal's scoring, which language was spoken and the question in that language's voice (the AI calling
   * engines on TeamLink, routes/jobPortalBridge.js). Only the candidate, only their own interview; the portal's questions and scores are not changed.
   */
  const language = () => import(pathToFileURL(join(import.meta.dirname, 'interview-language.mjs')).href);
  const voiceApi = () => ({ url: teamlinkApi(), secret: pushSecret() });
  const ownOnly = (fn) => wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const L = await language();
    const { withUser } = await portal();
    const refused = await L.ownInterview({ root: ROOT, req, withUser, interviewId: String(req.params.id) });
    if (refused) return res.status(refused.status).json(refused.body);
    const lang = L.LANGS[String((req.body || {}).lang)] ? String(req.body.lang) : 'en';
    return res.json(await fn(L, req.body || {}, lang));
  });
  r.post('/api/tl-interview/:id/translate', json, ownOnly(async (L, b, lang) => {
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 40).map((t) => String(t).slice(0, 600));
    if (lang === 'en') return { items: texts.map((text) => ({ text, done: true })) };
    return { items: await Promise.all(texts.map((t) => L.translateQuestion(ROOT, t, lang))) };
  }));
  r.post('/api/tl-interview/:id/to-english', json, ownOnly(async (L, b, lang) => L.answerToEnglish(ROOT, String(b.text || ''), lang)));
  r.post('/api/tl-interview/:id/hear', json, ownOnly(async (L, b, lang) => {
    const pcm = Buffer.from(String(b.pcm || ''), 'base64');
    if (pcm.length < 16000 || pcm.length > 700000) return { ready: true, lang, changed: false };
    return L.hear(voiceApi(), pcm, lang);
  }));
  r.post('/api/tl-interview/:id/say', json, ownOnly(async (L, b, lang) => L.say(voiceApi(), String(b.text || ''), lang)));
  r.get('/api/tl-interview/audio/:key', wrap(async (req, res) => {
    const wav = (await language()).soundOf(String(req.params.key));
    if (!wav) return res.status(404).end();
    res.set('Content-Type', 'audio/wav');
    res.set('Cache-Control', 'private, max-age=600');
    return res.send(wav);
  }));

  /*
   * EVERY HRMS RECRUITER / TL IS A PORTAL RECRUITER (founder 2026-10-29: "ahh positions lo new ga add ina employee
   * kanipinchadamledhu"). TeamLink sends its active Recruiters / TLs / STLs (backend/src/utils/jobPortalRecruiters.js);
   * one without a portal login of the same email gets one through the portal's own staff_recruiter_create (0035, the
   * same as Recruiters -> Add), so they appear in the portal, its mailbox list and sign in from TeamLink (HRMS SSO).
   * An existing one gets the department / employee id of its HRMS seat (HRMS decides); nothing else of it changes.
   * The password is random and never shown: they never type it. Nothing that exists is changed or removed.
   *   POST /api/integrations/teamlink/recruiters/ensure  { people: [{ name, email, employeeId, mobile, department,
   *        designation }], dryRun }  ->  { results: [{ email, result: exists | created | would-create | updated | would-update | clash, ... }] }
   */
  r.post('/api/integrations/teamlink/recruiters/ensure', wrap(async (req, res) => {
    const people = Array.isArray(req.body && req.body.people) ? req.body.people.slice(0, 1000) : [];
    const dryRun = !(req.body && req.body.dryRun === false);
    const { withUser, getPool } = await portal();
    const { hashPassword } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const { randomBytes } = await import('node:crypto');
    const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
    const results = [];
    for (const p of people) {
      const email = txt(p && p.email, 160);
      const name = txt(p && p.name, 120);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length < 2) { results.push({ email, result: 'skipped', reason: 'no name or email' }); continue; } // eslint-disable-line no-continue
      // An old BDE-kind login on this address (the portal has no BDE screens) is set aside by renaming - not deleted - so the recruiter login can be made.
      // app_api cannot write users (0027): the owner connection, and before withUser takes the pool's only connection.
      if (p && p.replaceBde === true && !dryRun) {
        // eslint-disable-next-line no-await-in-loop
        const own = await getPool().connect();
        try {
          const aside = email.toLowerCase().replace(/^([^@]*)@/, '$1+old-bde@');
          await own.query('begin'); // eslint-disable-line no-await-in-loop
          const moved = await own.query(`update users u set email = $2 where lower(u.email) = lower($1) and u.role = 'bde'
                                          and not exists (select 1 from recruiters r where r.user_id = u.id)`, [email, aside]); // eslint-disable-line no-await-in-loop
          if (moved.rowCount) await own.query('update bde_users set email = $2 where lower(email) = lower($1)', [email, aside]); // eslint-disable-line no-await-in-loop
          await own.query('commit'); // eslint-disable-line no-await-in-loop
        } catch { await own.query('rollback').catch(() => {}); /* eslint-disable-line no-await-in-loop */ } finally { own.release(); }
      }
      // one person's problem never stops the rest of the list
      // eslint-disable-next-line no-await-in-loop
      const out = await withUser(SYSTEM, async (c) => {
        const u = (await c.query(`select u.role, u.status, r.id as recruiter_id, r.department, r.employee_id from users u
                                     left join recruiters r on r.user_id = u.id where lower(u.email) = lower($1) limit 1`, [email])).rows[0];
        if (u && u.recruiter_id) {
          // HRMS decides the department and employee id (the seat's): the mailbox list and its department check read them
          const dept = txt(p.department, 80);
          let code = txt(p.employeeId, 40);
          if (code && (await c.query('select 1 from recruiters where employee_id = $2 and id <> $1 limit 1', [u.recruiter_id, code])).rowCount) code = null;
          const seat = txt(p.position, 80);
          if (seat && !dryRun) await c.query('update recruiters set position_code = $2, updated_at = now() where id = $1 and position_code is distinct from $2', [u.recruiter_id, seat]);
          const lead = txt(p.tlEmail, 160);
          if (lead && !dryRun) await c.query('update recruiters set tl_email = $2, updated_at = now() where id = $1 and tl_email is distinct from $2', [u.recruiter_id, lead.toLowerCase()]);
          // a BDE team lead (0173: sees their team's candidates) is marked in the portal
          if (p.teamLead === true && dept === 'BDE' && !dryRun) await c.query('update recruiters set is_team_lead = true, updated_at = now() where id = $1 and not is_team_lead', [u.recruiter_id]);
          const change = (dept && dept !== (u.department || '')) || (code && code !== (u.employee_id || ''));
          if (!change) return { email, result: 'exists', id: u.recruiter_id, active: u.status === 'active' };
          if (dryRun) return { email, result: 'would-update', id: u.recruiter_id, from: u.department || null, to: dept || u.department || null };
          await c.query(`update recruiters set department = coalesce($2, department), employee_id = coalesce($3, employee_id), updated_at = now()
                          where id = $1`, [u.recruiter_id, dept, code]);
          return { email, result: 'updated', id: u.recruiter_id, from: u.department || null, to: dept || u.department || null, active: u.status === 'active' };
        }
        // An old BDE-kind login (the portal has no BDE screens): set aside by renaming, then the recruiter login is made (TeamLink BDEs, replaceBde)
        const oldBde = u && u.role === 'bde' && p.replaceBde === true && dryRun;
        if (u && !oldBde) return { email, result: 'clash', reason: `this email already signs in to the portal as ${u.role}` };
        if (dryRun) return { email, result: oldBde ? 'would-replace-bde' : 'would-create' };
        const co = (await c.query('select id from companies where id = $1', [companyId()])).rows[0];
        // an employee id another recruiter holds does not stop the login: it is made without one
        let newCode = txt(p.employeeId, 40);
        if (newCode && (await c.query('select 1 from recruiters where employee_id = $1 limit 1', [newCode])).rowCount) newCode = null;
        const made = (await c.query('select staff_recruiter_create($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as out', [
          name, email.toLowerCase(), await hashPassword(randomBytes(24).toString('base64url')), txt(p.designation, 120) || 'Recruiter',
          co ? co.id : null, newCode, txt(p.mobile, 32), txt(p.department, 80), null, null, 'active'])).rows[0].out;
        return { email, result: 'created', id: made && made.id, active: true };
      }).catch((e) => ({ email, result: 'failed', reason: String((e && e.message) || e).slice(0, 160) }));
      results.push(out);
    }
    const created = results.filter((x) => x.result === 'created').length;
    if (created) log(`recruiters: ${created} portal login(s) made for TeamLink Recruiters / TLs`);
    res.json({ dryRun, results });
  }));

  /*
   * PAST EMPLOYEES HAVE NO JOB PORTAL (founder 2026-12-21: "past employees ki job portal undakudadhu").
   *   POST /api/integrations/teamlink/recruiters/close  { emails: [...], dryRun }  ->  { dryRun, closed: [email], already: n, missing: n }
   * A recruiter login of someone who left is set to 'suspended' (never deleted: their imports, candidates and history stay) and their
   * open sessions end. Only recruiter-role logins are touched; admins, candidates and everyone not listed are left alone. A person who
   * comes back is reopened by an administrator in the portal (Recruiters -> Activate).
   */
  r.post('/api/integrations/teamlink/recruiters/close', wrap(async (req, res) => {
    const emails = [...new Set((Array.isArray(req.body && req.body.emails) ? req.body.emails : []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => e.includes('@')))].slice(0, 2000);
    const dryRun = !(req.body && req.body.dryRun === false);
    const { getPool } = await portal();
    const own = await getPool().connect(); // app_api cannot write users (0027): the owner connection
    try {
      const found = (await own.query(`select id, lower(email) as email, status from users where role = 'recruiter' and lower(email) = any($1::text[])`, [emails])).rows;
      const open = found.filter((u) => u.status === 'active');
      if (!dryRun && open.length) {
        await own.query('begin');
        await own.query(`update users set status = 'suspended', updated_at = now() where id = any($1::uuid[])`, [open.map((u) => u.id)]);
        await own.query('delete from sessions where user_id = any($1::uuid[])', [open.map((u) => u.id)]);
        await own.query(`update portal_sessions set logout_at = now() where logout_at is null and user_id = any($1::uuid[])`, [open.map((u) => u.id)]);
        await own.query('commit');
        log(`recruiters: ${open.length} portal login(s) closed (people who left)`);
      }
      res.json({ dryRun, closed: open.map((u) => u.email), already: found.length - open.length, missing: emails.length - found.length });
    } catch (e) { await own.query('rollback').catch(() => {}); throw e; } finally { own.release(); }
  }));

  /*
   * CANDIDATE LOGINS FOR TEAMLINK'S OWN CANDIDATES (founder 2026-11-02: "candidate nii add chesina ledhaa import chesina ledhaa ...
   * login credentials vellaliii"). A candidate typed or imported in the ATS (or brought in from Naukri / Shine there) is not in the
   * portal's database, so the portal's own invitation never reached them. TeamLink sends who they are; this finds the portal
   * candidate by email / phone (or makes the row, the way the portal's own import does) and hands them to the portal's OWN
   * inviteCandidate (api/src/notify/invite.js) - the same routine the portal uses for a recruiter-added candidate: it makes the
   * candidate account, sends a temporary password by email / SMS / WhatsApp (must be changed at the first sign-in), is never
   * run twice for one person, skips do-not-contact, and says "sent" only when a provider really accepted the message. The
   * password is returned to nobody. A candidate login only ever reaches the candidate pages (the portal's role rules).
   *   POST /api/integrations/teamlink/candidates/invite  { people: [{ ref, name, email, phone }], dryRun }
   *        ->  { dryRun, counts, results: [{ ref, result: would-invite | invited | not-sent | already | has-login | do-not-contact | no-contact | skipped, ... }] }
   * dryRun is the DEFAULT: nothing is made or sent unless the caller says dryRun:false.
   */
  r.post('/api/integrations/teamlink/candidates/invite', wrap(async (req, res) => {
    const people = Array.isArray(req.body && req.body.people) ? req.body.people.slice(0, 500) : [];
    const dryRun = !(req.body && req.body.dryRun === false);
    const { withUser } = await portal();
    const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
    let inviteCandidate = null;
    let resendCredentials = null;
    let newId = null;
    if (!dryRun) {
      const inv = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'invite.js')).href);
      inviteCandidate = inv.inviteCandidate;
      resendCredentials = inv.resendCredentials;
      newId = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'ai', 'interview-lifecycle.js')).href)).newId;
    }
    const results = [];
    for (const p of people) {
      const ref = txt(p && p.ref, 80);
      const name = txt(p && p.name, 120);
      const emailRaw = txt(p && p.email, 160);
      const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw.toLowerCase() : null;
      const digits = String((p && p.phone) || '').replace(/\D/g, '').slice(-10);
      const phone = digits.length === 10 ? digits : null;
      if (!name || name.length < 2) { results.push({ ref, result: 'skipped', reason: 'no name' }); continue; }
      if (!email && !phone) { results.push({ ref, result: 'no-contact', reason: 'no email address or mobile number' }); continue; }
      try {
        // eslint-disable-next-line no-await-in-loop
        const out = await withUser(SYSTEM, async (c) => {
          const found = (await c.query(
            `select c.id, c.name, c.email, c.phone, c.user_id, c.do_not_contact, candidate_invited(c.id) as invited,
                    exists (select 1 from candidate_invites i where i.candidate_id = c.id and i.status = 'sent') as was_sent,
                    (u.role = 'candidate' and coalesce(u.must_change_password, false)) as never_signed_in,
                    exists (select 1 from applications a where a.candidate_id = c.id and a.import_method = 'recruiter_email') as mail_import
               from candidates c left join users u on u.id = c.user_id
              where ($1::text is not null and lower(c.email) = $1) or ($2::text is not null and right(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g'), 10) = $2)
              order by c.created_at asc limit 1`, [email, phone])).rows[0];
          if (found && found.do_not_contact) return { ref, result: 'do-not-contact' };
          // ONE person, asked for on purpose (resend:true, a single entry): a fresh login for somebody who already has an account - the portal's
          // own "resend credentials" (the new password is written only after the message was sent). Never part of a list run.
          if (found && found.user_id && p && p.resend === true && people.length === 1) {
            return dryRun ? { ref, result: 'would-resend', candidateId: found.id } : { ref, result: 'resend', candidateId: found.id };
          }
          // the portal does not write to one person twice in a day (0024): a message that really left = 'already'; one tried and failed in the last 24 h = 'retry-later'
          if (found && found.invited) return { ref, result: found.was_sent ? 'already' : 'retry-later', candidateId: found.id };
          // an account exists but nobody ever signed in to it and no message ever left (an earlier send failed): send it again - the portal's
          // resend writes the new password only AFTER it was sent, so nobody is locked out. A Naukri / Shine mail import is the portal's own list.
          if (found && found.user_id && !(found.never_signed_in && !found.mail_import)) return { ref, result: 'has-login', candidateId: found.id };
          if (found && found.user_id) {
            if (dryRun) return { ref, result: 'would-invite', candidateId: found.id };
            return { ref, result: 'resend', candidateId: found.id };
          }
          if (dryRun) return { ref, result: 'would-invite', candidateId: found ? found.id : null };
          let id = found && found.id;
          if (!id) {
            id = newId('cand');
            await c.query('insert into candidates (id, name, email, phone) values ($1,$2,$3,$4)', [id, name, email, phone]);
          }
          return { ref, result: 'make', candidateId: id };
        });
        if (out.result === 'resend') {
          // eslint-disable-next-line no-await-in-loop
          const again = await resendCredentials({ id: out.candidateId, name, email, phone }, { invitedBy: 'TeamLink' });
          results.push({ ref, candidateId: out.candidateId, result: again.sent ? 'invited' : 'not-sent', delivery: again.delivery, reason: again.reason || undefined });
          continue;
        }
        if (out.result !== 'make') { results.push(out); continue; }
        // eslint-disable-next-line no-await-in-loop
        const sent = await inviteCandidate({ id: out.candidateId, name, email, phone }, { invitedBy: 'TeamLink' });
        results.push({ ref, candidateId: out.candidateId, result: sent.invited ? 'invited' : (sent.reason === 'already invited' ? 'already' : sent.reason === 'do not contact' ? 'do-not-contact' : 'not-sent'),
          accountCreated: !!sent.accountCreated, delivery: sent.delivery, reason: sent.reason || undefined });
      } catch (err) {
        results.push({ ref, result: 'not-sent', reason: String(err && err.message || err).slice(0, 200) });
      }
    }
    const counts = {};
    for (const x of results) counts[x.result] = (counts[x.result] || 0) + 1;
    if (!dryRun && counts.invited) log(`candidates: ${counts.invited} portal login(s) sent to TeamLink candidates`);
    res.json({ dryRun, counts, results });
  }));

  /*
   * A RESUME SENT ON WHATSAPP (founder 2026-12-23: register them, read the resume into their profile, attach it). The portal's own Import Resumes does
   * the reading; no login is sent here (TeamLink calls /candidates/invite). A candidate who already has a resume keeps it unless replace is true.
   *   POST /api/integrations/teamlink/candidates/resume  { phone, name, filename, base64, replace }  -> { result: created | attached | kept | refused | unmatched, candidateId }
   */
  r.post('/api/integrations/teamlink/candidates/resume', express.json({ limit: '15mb' }), wrap(async (req, res) => {
    const b = req.body || {};
    const buffer = Buffer.from(String(b.base64 || ''), 'base64');
    if (!buffer.length) return res.status(400).json({ error: 'No file.' });
    const phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
    const M = await import(pathToFileURL(join(import.meta.dirname, 'resume-import.mjs')).href);
    const out = await M.fromWhatsApp(ROOT, { buffer, originalname: String(b.filename || 'resume.pdf').slice(0, 160) }, { phone: phone.length === 10 ? phone : '', name: String(b.name || '').slice(0, 120), keepExisting: b.replace !== true });
    const d = out.detail;
    const hit = d.created[0] || d.matched[0];
    const result = d.created[0] ? 'created' : d.matched[0] ? (d.matched[0].kept ? 'kept' : 'attached') : d.unmatched[0] ? 'unmatched' : 'refused';
    return res.json({ result, candidateId: hit ? hit.candidateId : null, reason: (d.refused[0] || d.unmatched[0] || {}).reason || null });
  }));

  /*
   * A RESUME HELD IN THE TEAMLINK ATS (founder 2026-12-29: "aa resumes kuda ikkadaki ravali"). Only attaches the file to somebody the portal
   * already has (same e-mail, else the last 10 digits of the phone) and only when they have none: nobody is created, mailed or messaged, and
   * a resume on file is never replaced. Safe to repeat.
   *   POST /api/integrations/teamlink/candidates/resume-from-ats { phone, email, filename, base64, text } -> { result: attached | kept | unmatched | refused }
   */
  r.post('/api/integrations/teamlink/candidates/resume-from-ats', express.json({ limit: '15mb' }), wrap(async (req, res) => {
    const b = req.body || {};
    const buffer = Buffer.from(String(b.base64 || ''), 'base64');
    if (!buffer.length) return res.status(400).json({ error: 'No file.' });
    const phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
    const email = String(b.email || '').trim().toLowerCase();
    const { withUser } = await portal();
    const found = await withUser(SYSTEM, async (c) => (await c.query(
      `select id, coalesce(resume_storage_path,'') <> '' as has from candidates
        where ($1 <> '' and lower(email) = $1) or ($2 <> '' and right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) = $2)
        order by (lower(email) = $1) desc nulls last limit 1`, [email, phone.length === 10 ? phone : ''])).rows[0]);
    if (!found) return res.json({ result: 'unmatched' });
    if (found.has) return res.json({ result: 'kept', candidateId: found.id });
    const { storeResume } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'storage.js')).href);
    let stored;
    try { stored = await storeResume({ candidateId: found.id, buffer, originalName: String(b.filename || 'resume.pdf').slice(0, 160) }); }
    catch (err) { return res.json({ result: 'refused', candidateId: found.id, reason: String(err && err.message).slice(0, 200) }); }
    await withUser(SYSTEM, (c) => c.query(
      `update candidates set resume_file = $1, resume_storage_path = $2, resume_mime = $3, resume_size = $4, resume_uploaded_at = now(),
              resume_text = coalesce(nullif($5, ''), resume_text) where id = $6 and coalesce(resume_storage_path,'') = ''`,
      [stored.displayName, stored.path, stored.mime, stored.size, String(b.text || '').slice(0, 200000), found.id]));
    return res.json({ result: 'attached', candidateId: found.id });
  }));

  /*
   * APPLY A CANDIDATE TO A TEAMLINK JOB (founder 2026-12-23: interested on WhatsApp = applied, and the job's recruiter gets an e-mail).
   *   POST /api/integrations/teamlink/candidates/apply  { candidateId, requirementId } -> { result: applied | already | no-job | no-candidate, mailed }
   */
  r.post('/api/integrations/teamlink/candidates/apply', wrap(async (req, res) => {
    const candidateId = String((req.body && req.body.candidateId) || '').slice(0, 80);
    const jobId = jobIdFor(String((req.body && req.body.requirementId) || '').slice(0, 80));
    const { withUser } = await portal();
    const newId = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'ai', 'interview-lifecycle.js')).href)).newId;
    const out = await withUser(SYSTEM, async (c) => {
      const cand = (await c.query('select id, name, email, phone, do_not_contact from candidates where id=$1', [candidateId])).rows[0];
      if (!cand || cand.do_not_contact) return { result: 'no-candidate' };
      const job = (await c.query("select id, title, recruiter_id from jobs where id=$1 and status='open'", [jobId])).rows[0];
      if (!job) return { result: 'no-job' };
      const had = (await c.query('select id from applications where candidate_id=$1 and job_id=$2', [candidateId, jobId])).rows[0];
      if (had) return { result: 'already', applicationId: had.id };
      const id = newId('app');
      const ins = (await c.query(
        "insert into applications (id, job_id, candidate_id, stage, source, posting_type) values ($1,$2,$3,'applied','whatsapp','job') returning recruiter_id", [id, jobId, candidateId])).rows[0];
      await c.query("select notify_create($1,$2,'candidate','APPLICATION_SUBMITTED',$3,$4,$5,$6,$7,null,$8)",
        [newId('ntf'), candidateId, 'You applied for ' + job.title, 'Your application for ' + job.title + ' has been submitted.', jobId, id, candidateId, JSON.stringify({ jobTitle: job.title })]);
      const owner = (ins && ins.recruiter_id) || job.recruiter_id;
      let recruiter = null;
      if (owner) {
        await c.query("select notify_create($1,$2,'recruiter','APPLICATION_RECEIVED',$3,$4,$5,$6,$7,$2,$8)",
          [newId('ntf'), owner, cand.name + ' applied for ' + job.title, cand.name + ' applied for ' + job.title + '. Came from: WhatsApp.', jobId, id, candidateId, JSON.stringify({ jobTitle: job.title, candidateName: cand.name })]);
        recruiter = (await c.query('select name, email from recruiters where id=$1', [owner])).rows[0] || null;
      }
      return { result: 'applied', applicationId: id, recruiter, cand, title: job.title };
    });
    let mailed = false;
    if (out.result === 'applied' && out.recruiter && out.recruiter.email) {
      const { providers } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'notify', 'providers.js')).href);
      const subject = out.cand.name + ' applied for ' + out.title;
      const text = 'A candidate applied for the job role ' + out.title + ' (from WhatsApp).\n\nName: ' + out.cand.name + '\nMobile: ' + (out.cand.phone || '-') + '\nEmail: ' + (out.cand.email || '-') + '\n\nPlease open the Job Portal to see the application.';
      try {
        const sent = await providers.email.send({ to: out.recruiter.email, subject, text, html: '<p>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') + '</p>', vars: { to_name: out.recruiter.name || 'Recruiter', subject, message: text, notice_kind: 'application_received' } });
        mailed = !!sent && (sent.status === 'sent' || sent.status === 'delivered');
      } catch (err) { log('apply: recruiter e-mail failed:', err && err.message); }
    }
    res.json({ result: out.result, applicationId: out.applicationId || null, mailed });
  }));

  /*
   * EVERY TEAMLINK ADMIN / SUPER ADMIN IS A PORTAL ADMIN (founder 2026-10-30: "admin kiii job portal access denied anii
   * ostundhii"). The HRMS sign-in (api/src/routes/hrms-sso.js) opens the portal account with the SAME EMAIL and never
   * makes one; the portal has no screen that adds an administrator (only its seed, api/src/scripts/seed-auth.js). So
   * TeamLink sends its active Admins / Super Admins (backend/src/utils/jobPortalRecruiters.js ensureAdmins) and one
   * without a portal login gets one here, the way seed-auth.js makes it: a users row (role admin, a random password
   * nobody types - they come in from TeamLink) and its admins profile. Written on the owner connection because app_api
   * cannot write users (0027). An email that already signs in as something else (a recruiter, a candidate) is left
   * alone and reported as a clash; nothing that exists is changed or removed.
   *   POST /api/integrations/teamlink/admins/ensure  { people: [{ name, email }], dryRun }
   *        ->  { results: [{ email, result: exists | created | would-create | clash | skipped, ... }] }
   */
  r.post('/api/integrations/teamlink/admins/ensure', wrap(async (req, res) => {
    const people = Array.isArray(req.body && req.body.people) ? req.body.people.slice(0, 200) : [];
    const dryRun = !(req.body && req.body.dryRun === false);
    const { getPool } = await portal();
    const { hashPassword } = await import(pathToFileURL(join(ROOT, 'api', 'src', 'auth.js')).href);
    const { randomBytes } = await import('node:crypto');
    const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
    const results = [];
    for (const p of people) {
      const email = txt(p && p.email, 160);
      const name = txt(p && p.name, 120);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length < 2) { results.push({ email, result: 'skipped', reason: 'no name or email' }); continue; } // eslint-disable-line no-continue
      // eslint-disable-next-line no-await-in-loop
      const c = await getPool().connect();
      try {
        // eslint-disable-next-line no-await-in-loop
        await c.query('begin');
        // eslint-disable-next-line no-await-in-loop
        const u = (await c.query(`select u.id, u.role, u.status, a.id as admin_id from users u left join admins a on a.user_id = u.id
                                    where lower(u.email) = lower($1) limit 1`, [email])).rows[0];
        let out;
        if (u && u.role === 'admin') {
          if (!u.admin_id && !dryRun) {
            // eslint-disable-next-line no-await-in-loop
            await c.query(`insert into admins (id, user_id, name, email, title) values ($1, $2, $3, $4, 'Administrator')`,
              [`tl_a_${randomBytes(6).toString('hex')}`, u.id, name, email.toLowerCase()]);
          }
          out = { email, result: 'exists', active: u.status === 'active' };
        } else if (u) {
          out = { email, result: 'clash', reason: `this email already signs in to the portal as ${u.role}` };
        } else if (dryRun) {
          out = { email, result: 'would-create' };
        } else {
          // eslint-disable-next-line no-await-in-loop
          const hash = await hashPassword(randomBytes(24).toString('base64url'));
          // eslint-disable-next-line no-await-in-loop
          const id = (await c.query(`insert into users (email, password_hash, role, status) values ($1, $2, 'admin', 'active') returning id`,
            [email.toLowerCase(), hash])).rows[0].id;
          const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
          // eslint-disable-next-line no-await-in-loop
          await c.query(`insert into admins (id, user_id, name, email, title, initials) values ($1, $2, $3, $4, 'Administrator', $5)`,
            [`tl_a_${randomBytes(6).toString('hex')}`, id, name, email.toLowerCase(), initials || null]);
          out = { email, result: 'created', active: true };
        }
        // eslint-disable-next-line no-await-in-loop
        await c.query('commit');
        results.push(out);
      } catch (err) {
        await c.query('rollback').catch(() => {}); // eslint-disable-line no-await-in-loop
        results.push({ email, result: 'failed', reason: err.message });
      } finally {
        c.release();
      }
    }
    const created = results.filter((x) => x.result === 'created').length;
    if (created) log(`admins: ${created} portal admin login(s) made for TeamLink Admins`);
    res.json({ dryRun, results });
  }));

  /*
   * NAUKRI & SHINE MAILBOXES, managed from TeamLink Administration -> Integrations (2026-10-29, founder).
   *
   * The mailbox engine stays the portal's own (api/src/routes/source-mailboxes.js, 0135): the real IMAP login
   * before anything is saved, the sealed app password that is never sent back, sync / reconnect / disconnect /
   * reassign / logs. Its router is mounted here unchanged under .../mailboxes, run as the portal administrator
   * (SYSTEM): TeamLink checked the person's own permission before calling. Two things are added on this side:
   *   GET  .../mailboxes/recruiters   the portal recruiters with department, employee id and an active login
   *   POST .../mailboxes/intake/source-connections   refused (422, before any login) for a recruiter whose
   *        login is not active, or who is not in the department chosen on the screen
   */
  const MAILBOXES = '/api/integrations/teamlink/mailboxes';
  let mailboxRouter = null;
  const mailboxes = async () => {
    if (!mailboxRouter) mailboxRouter = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'routes', 'source-mailboxes.js')).href)).default();
    return mailboxRouter;
  };
  const RECRUITERS_SQL = `select r.id, r.name, r.email, r.employee_id, r.department, r.designation, coalesce(u.status, 'active') as login_status
                            from recruiters r left join users u on u.id = r.user_id`;
  r.get(`${MAILBOXES}/recruiters`, wrap(async (_req, res) => {
    const { withUser } = await portal();
    const rows = await withUser(SYSTEM, async (c) => (await c.query(`${RECRUITERS_SQL} order by r.name`)).rows);
    res.json({
      recruiters: rows.map((x) => ({
        id: x.id, name: x.name, email: x.email, employeeId: x.employee_id || undefined, department: x.department || undefined,
        designation: x.designation || undefined, active: x.login_status === 'active',
      })),
      departments: [...new Set(rows.map((x) => String(x.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    });
  }));
  r.post(`${MAILBOXES}/intake/source-connections`, wrap(async (req, _res, next) => {
    const b = req.body || {};
    if (!b.recruiterId) return next();                 // the portal's own validation answers that one
    const { withUser } = await portal();
    const rec = await withUser(SYSTEM, async (c) => (await c.query(`${RECRUITERS_SQL} where r.id = $1`, [String(b.recruiterId)])).rows[0]);
    if (!rec) return next();
    const refuse = (message) => Object.assign(new HttpError(422, 'VALIDATION_FAILED', message), { details: { recruiterId: message } });
    if (rec.login_status !== 'active') throw refuse(`${rec.name}'s login is not active, so a mailbox cannot be connected to them.`);
    const dept = String(b.department || '').trim();
    if (dept && String(rec.department || '').trim().toLowerCase() !== dept.toLowerCase()) throw refuse(`${rec.name} is not in the ${dept} department.`);
    return next();
  }));
  /*
   * NAUKRI WEBMAIL (2026-11-02): Test Connection (nothing saved) for any IMAP settings, and the company mailboxes on STARTTLS, which
   * the portal's IMAP client (SSL only) cannot open - read by ./webmail-mailbox.mjs with the portal's own processing and tables.
   *   POST .../mailboxes/webmail/test            { host, port, security, username?, address, password } -> { ok, message }
   *   GET  .../mailboxes/webmail/starttls        { ids } the STARTTLS mailboxes
   *   POST .../mailboxes/webmail/connect         { source, recruiterId, address, username?, password, host, port, takeOver? } (STARTTLS)
   *   POST .../mailboxes/webmail/:id/reconnect   { password?, username? }     POST .../mailboxes/webmail/:id/sync
   * A webmail mailbox on SSL/TLS is the portal's own "Other (IMAP)" connection (.../intake/source-connections).
   */
  let webmail = null;
  const wm = async () => {
    if (!webmail) {
      const { webmailEngine } = await import(pathToFileURL(join(import.meta.dirname, 'webmail-mailbox.mjs')).href);
      webmail = webmailEngine({ root: ROOT, withUser: (await portal()).withUser });
    }
    return webmail;
  };
  const wmSend = (fn) => async (req, res) => {
    try { res.json(await fn(await wm(), req)); } catch (err) {
      if (err && err.status && err.code) return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
      console.error('[webmail]', String((err && err.message) || err));
      return res.status(500).json({ error: { code: 'WEBMAIL_FAILED', message: 'The webmail request failed on the server.' } });
    }
    return undefined;
  };
  r.post(`${MAILBOXES}/webmail/test`, wmSend((w, req) => {
    const b = req.body || {};
    const user = String(b.username || '').trim() || String(b.address || '').trim();
    if (!String(b.host || '').trim() || !user || !b.password) {
      throw new HttpError(422, 'VALIDATION_FAILED', 'Enter the IMAP server, the username (or email address) and the password.');
    }
    return w.testLogin({ host: String(b.host).trim(), port: b.port, security: b.security === 'starttls' ? 'starttls' : 'ssl', user, password: String(b.password) });
  }));
  r.get(`${MAILBOXES}/webmail/starttls`, wmSend(async (w) => ({ ids: await w.starttlsIds() })));
  r.post(`${MAILBOXES}/webmail/connect`, wmSend((w, req) => w.connect(req.body || {})));
  r.post(`${MAILBOXES}/webmail/:id/reconnect`, wmSend((w, req) => w.reconnect(req.params.id, req.body || {})));
  r.post(`${MAILBOXES}/webmail/:id/sync`, wmSend((w, req) => w.sync(req.params.id)));
  // the STARTTLS mailboxes are read every INTAKE_SYNC_MS like the portal's own (not when DISABLE_BACKGROUND_WORK=true)
  setTimeout(() => { wm().then((w) => w.startTimer()).catch((err) => console.error('[webmail] timer not started:', String(err && err.message))); }, 5000).unref?.();

  r.use(MAILBOXES, (req, res, next) => {
    req.session = { ...SYSTEM, profileId: null };
    mailboxes().then((mr) => mr(req, res, next), next);
  });

  /*
   * The rest of the portal's Administration -> Integrations module, managed from TeamLink the same way (2026-10-29):
   *   .../job-sites   routes/job-publishing.js        /admin/integrations...         Naukri / Shine / Indeed by API or feed
   *   .../channels    routes/integration-channels.js  /admin/integration-channels... the portal's Email (SMTP), SMS, WhatsApp
   *   .../screening   routes/screening.js             /screening/settings            AI Settings: the screening questions
   * Each is the portal's own router, unchanged, run as the portal administrator. TeamLink's backend calls only the
   * administrator endpoints of each (backend/src/routes/portalAdmin.js).
   */
  for (const [name, file] of [['job-sites', 'job-publishing.js'], ['channels', 'integration-channels.js'], ['screening', 'screening.js']]) {
    let made = null;
    const router = async () => {
      if (!made) made = (await import(pathToFileURL(join(ROOT, 'api', 'src', 'routes', file)).href)).default();
      return made;
    };
    r.use(`/api/integrations/teamlink/${name}`, (req, res, next) => {
      req.session = { ...SYSTEM, profileId: null };
      router().then((pr) => pr(req, res, next), next);
    });
  }

  // behind the x-teamlink-token guard above
  r.get('/api/integrations/teamlink/comm-templates', wrap(async (_req, res) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'omni-mirror.mjs')).href);
    const { withUser } = await portal();
    res.json({ templates: await M.portalWhatsAppTemplates(withUser, SYSTEM) });
  }));

  // TeamLink gives its approved WhatsApp templates (Omni-Channel / Message templates) to the portal's Send WhatsApp Message (backend/src/utils/portalOmniMirror.js)
  r.put('/api/integrations/teamlink/comm-templates', json, wrap(async (req, res) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'omni-mirror.mjs')).href);
    const { withUser } = await portal();
    res.json(await M.receiveWhatsAppTemplates(withUser, SYSTEM, (req.body || {}).templates, (req.body || {}).remove));
  }));
  // WHO IMPORTED WHAT: one row per recruiter, for the admin page in TeamLink (backend/src/routes/portalAdmin.js GET /imports)
  r.get('/api/integrations/teamlink/import-summary', wrap(async (_req, res) => {
    const M = await import(pathToFileURL(join(import.meta.dirname, 'import-stats.mjs')).href);
    const { withUser } = await portal();
    res.json(await M.importSummary(withUser, SYSTEM));
  }));
  /*
   * A RECRUITER'S LOGIN EMAIL CORRECTED to the one TeamLink uses (2026-11-28: the portal said "no Job Portal account for your email address" because it held a
   * differently spelled one). Behind the x-teamlink-token guard above. The portal's OWN function does it (staff_recruiter_email_change, 0118): the same
   * account, password, candidates and jobs; refused when another account has the new address; audited; the old sessions end. dryRun unless false.
   *   POST /api/integrations/teamlink/recruiters/email { from, to, dryRun } -> { ok, recruiterId, name, changed }
   */
  r.post('/api/integrations/teamlink/recruiters/email', json, wrap(async (req, res) => {
    const b = req.body || {};
    const from = String(b.from || '').trim().toLowerCase();
    const to = String(b.to || '').trim().toLowerCase();
    const ok = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254;
    if (!ok(from) || !ok(to)) return res.status(422).json({ ok: false, error: 'from and to must be email addresses' });
    const { withUser } = await portal();
    const rows = await withUser(SYSTEM, async (c) => (await c.query('select id, name from recruiters where lower(email) = $1', [from])).rows);
    if (rows.length !== 1) return res.status(404).json({ ok: false, error: rows.length ? 'more than one recruiter has that address' : 'no recruiter has that address' });
    if (b.dryRun !== false) return res.json({ ok: true, dryRun: true, recruiterId: rows[0].id, name: rows[0].name });
    const out = await withUser(SYSTEM, async (c) => (await c.query('select staff_recruiter_email_change($1, $2) as r', [rows[0].id, to])).rows[0].r);
    return res.json({ ok: true, recruiterId: rows[0].id, name: rows[0].name, changed: !(out && out.changed === false), result: out });
  }));

  r.put('/api/integrations/teamlink/jobs/:requirementId', wrap(async (req, res) => {
    const { withUser } = await portal();
    const out = await withUser(SYSTEM, (c) => upsertJob(c, req.params.requirementId, req.body));
    if (out.opened) kickAlerts(out.id);
    res.json({ job: out });
  }));

  /**
   * The full picture from TeamLink: every job it lists is upserted, and with
   * `closeOthers` every other open TeamLink job is closed - so a requirement
   * unpublished or closed while this portal was down is still taken off the
   * board on the next sync. `pruneMissing` + `knownIds` removes a tl_* job
   * whose requirement was DELETED in TeamLink, but only if nobody applied.
   */
  r.post('/api/integrations/teamlink/jobs/sync', wrap(async (req, res) => {
    const { withUser } = await portal();
    const jobs = Array.isArray(req.body?.jobs) ? req.body.jobs : [];
    const closeOthers = req.body?.closeOthers === true;
    const out = await withUser(SYSTEM, async (c) => {
      const results = [];
      for (const j of jobs) {
        if (!j || !j.requirementId) continue;
        await c.query('savepoint upsert_job');
        try {
          results.push({ requirementId: j.requirementId, ...(await upsertJob(c, j.requirementId, j)) });
          await c.query('release savepoint upsert_job');
        } catch (err) {
          await c.query('rollback to savepoint upsert_job');
          results.push({ requirementId: j.requirementId, error: err.message });
        }
      }
      let closed = [];
      if (closeOthers) {
        const keep = results.filter((x) => x.status === 'open').map((x) => x.id);
        closed = (await c.query(
          `update jobs set status='closed'
            where id like 'tl\\_%' and status='open' and not (id = any($1::text[]))
          returning id`, [keep])).rows.map((x) => x.id);
      }
      const pruned = [];
      const known = Array.isArray(req.body?.knownIds) ? req.body.knownIds.map((x) => jobIdFor(x)) : [];
      if (req.body?.pruneMissing === true && known.length) {
        const orphans = (await c.query(
          `select j.id from jobs j
            where j.id like 'tl\\_%' and not (j.id = any($1::text[]))
              and not exists (select 1 from applications a where a.job_id = j.id)`, [known])).rows.map((x) => x.id);
        for (const id of orphans) {
          await c.query('savepoint prune_job');
          try {
            await c.query(`delete from jobs where id=$1`, [id]);
            await c.query('release savepoint prune_job');
            pruned.push(id);
          } catch {
            await c.query('rollback to savepoint prune_job');
          }
        }
      }
      return { results, closed, pruned };
    });
    out.results.filter((x) => x.opened).forEach((x) => kickAlerts(x.id));
    res.json(out);
  }));

  /**
   * Status back from TeamLink, already in this portal's stage ids, so the
   * applicant sees their progress here. Only TeamLink jobs (tl_*), only valid
   * stages; an application already at that stage is left alone. No
   * notification is raised from here: the ATS owns candidate messaging.
   */
  // PEOPLE WHO APPLIED ON THE COMPANY WEBSITE, tmlink.in (founder 2026-12-29: "website lo apply chesina vallu portal lo kanipinchali, applied for this
  // positions ani"): { people: [{ name, email, phone, positions: [..], lastApplied }], dryRun }. Somebody the portal has (e-mail, else the last 10
  // digits of the phone) keeps everything they had and gets the applied-for line; anybody else is added with source 'TeamLink Website', no login,
  // nothing mailed or messaged. Safe to repeat.
  r.post('/api/integrations/teamlink/candidates/website-applicants', wrap(async (req, res) => {
    const { withUser } = await portal();
    const { randomBytes } = await import('node:crypto');
    const dryRun = req.body?.dryRun === true;
    const people = (Array.isArray(req.body?.people) ? req.body.people : []).slice(0, 200);
    const out = { received: people.length, added: 0, updated: 0, skipped: 0 };
    await withUser(SYSTEM, async (c) => {
      for (const x of people) {
        const name = String((x && x.name) || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const email = String((x && x.email) || '').trim().toLowerCase().slice(0, 160);
        const phone = String((x && x.phone) || '').replace(/\D/g, '').slice(-10);
        const positions = [...new Set((Array.isArray(x && x.positions) ? x.positions : []).map((p) => String(p || '').trim()).filter(Boolean))].slice(0, 12);
        const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
        const ph = phone.length === 10 ? phone : '';
        if (name.length < 2 || !positions.length || (!mail && !ph)) { out.skipped += 1; continue; }
        const line = `Applied on tmlink.in for: ${positions.join(', ')}${x.lastApplied ? ` (last ${String(x.lastApplied).slice(0, 20)})` : ''}`;
        // eslint-disable-next-line no-await-in-loop
        const found = (await c.query(
          `select id, source, source_details from candidates
            where ($1 <> '' and lower(email) = $1) or ($2 <> '' and right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) = $2)
            order by (lower(email) = $1) desc nulls last limit 1`, [mail, ph])).rows[0];
        if (found) {
          out.updated += 1;
          // Whatever was written there before (a referrer's name) stays; an earlier applied-for line is replaced.
          const kept = String(found.source_details || '').split(' | ').filter((s) => s && !s.startsWith('Applied on tmlink.in') && s !== 'TeamLink ATS' && s !== 'Chatbot');
          // eslint-disable-next-line no-await-in-loop
          if (!dryRun) await c.query('update candidates set source_details = $2 where id = $1', [found.id, [line, ...kept].join(' | ').slice(0, 300)]);
          continue;
        }
        out.added += 1;
        // eslint-disable-next-line no-await-in-loop
        if (!dryRun) await c.query(
          `insert into candidates (id, name, email, phone, source, source_details)
           values ($1,$2,$3,$4, candidate_source_canonical('TeamLink Website'), $5)`,
          [`cand_${randomBytes(8).toString('hex')}`, name, mail || null, ph || null, line.slice(0, 300)]);
      }
    });
    res.json({ dryRun, ...out });
  }));

  // ATS CANDIDATES INTO THE PORTAL'S DATABASE (founder 2026-12-19:"ATS lo unna vallu andaru job portal lo kanipinchali, duplicates remove chesi import cheyyi"):
  // TeamLink sends { people: [{ name, email, phone, location, title, company, expYears, skills, education }], dryRun } in small batches.
  // Somebody the portal already has (the same last 10 digits of the phone, or the same e-mail) is left alone and counted; everybody else is added
  // as a plain candidate (source 'TeamLink ATS', no owner, NO login, nothing is mailed or messaged). Safe to repeat: a second run adds nobody.
  r.post('/api/integrations/teamlink/candidates/add-from-ats', wrap(async (req, res) => {
    const { withUser } = await portal();
    const { randomBytes } = await import('node:crypto');
    const dryRun = req.body?.dryRun === true;
    const people = (Array.isArray(req.body?.people) ? req.body.people : []).slice(0, 200);
    const clean = (v, max) => { const t = String(v == null ? '' : v).trim(); return t ? t.slice(0, max) : null; };
    const out = { received: people.length, added: 0, alreadyThere: 0, repeatedInBatch: 0, noContact: 0, noName: 0 };
    const items = [];
    for (const x of people) {
      const name = clean(x && x.name, 120);
      const emailRaw = clean(x && x.email, 160);
      const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw.toLowerCase() : null;
      const d = String((x && x.phone) || '').replace(/\D/g, '').slice(-10);
      const phone = d.length === 10 ? d : null;
      if (!name || name.length < 2) { out.noName += 1; continue; }
      if (!email && !phone) { out.noContact += 1; continue; }
      const yrs = Number(x && x.expYears);
      const skills = String((x && x.skills) || '').split(',').map((k) => k.trim()).filter(Boolean).slice(0, 40);
      items.push({ name, email, phone, location: clean(x && x.location, 120), title: clean(x && x.title, 120), company: clean(x && x.company, 120),
        expYears: Number.isFinite(yrs) && yrs >= 0 && yrs < 60 ? yrs : null, skills, education: clean(x && x.education, 200),
        via: x && x.channel === 'chatbot' ? 'Chatbot' : 'TeamLink ATS' });
    }
    if (items.length) {
      await withUser(SYSTEM, async (c) => {
        const phones = [...new Set(items.map((i) => i.phone).filter(Boolean))];
        const mails = [...new Set(items.map((i) => i.email).filter(Boolean))];
        const have = (await c.query(
          `select lower(email) as email, right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) as ph from candidates
            where right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) = any($1) or lower(email) = any($2)`, [phones, mails])).rows;
        const seenPh = new Set(have.map((h) => h.ph).filter(Boolean));
        const seenMail = new Set(have.map((h) => h.email).filter(Boolean));
        // THE CANDIDATE NUMBER (TL-CAN-000123) comes from a counter. If that counter is behind the highest number already given out, every new
        // candidate fails with a duplicate: bring it up to the highest first (only moves forward, once).
        if (!dryRun) {
          const hi = Number((await c.query(`select coalesce(max(substring(candidate_code from 9)::int), 0) as m from candidates where candidate_code ~ '^TL-CAN-[0-9]+$'`)).rows[0].m) || 0;
          let at = Number((await c.query(`select split_part(next_candidate_code(), '-', 3)::int as n`)).rows[0].n) || 0;
          out.counter = { was: at, highest: hi };
          for (let k = 0; at <= hi && k < 60000; k += 1) {
            // eslint-disable-next-line no-await-in-loop
            at = Number((await c.query(`select split_part(next_candidate_code(), '-', 3)::int as n`)).rows[0].n) || at + 1;
          }
        }
        for (const i of items) {
          if ((i.phone && seenPh.has(i.phone)) || (i.email && seenMail.has(i.email))) { out.alreadyThere += 1; continue; }
          if (i.phone) seenPh.add(i.phone);
          if (i.email) seenMail.add(i.email);
          if (dryRun) { out.added += 1; continue; }
          const id = `cand_${randomBytes(8).toString('hex')}`;
          // eslint-disable-next-line no-await-in-loop
          await c.query(
            `insert into candidates (id, name, email, phone, location, title, current_company, exp_years, skills, education, source, source_details)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10, candidate_source_canonical('TeamLink ATS'), $11)`,
            [id, i.name, i.email, i.phone, i.location, i.title, i.company, i.expYears, i.skills, i.education, i.via]);
          out.added += 1;
        }
      });
    }
    res.json({ dryRun, ...out });
  }));

  // JOINED IN THE ATS, SHOWN AS JOINED IN THE PORTAL (2026-12-19, "ATS lo joined ayithe portal lo joined ani chupinchali"): TeamLink sends every
  // ATS joining as { requirementId, phone, email, joinedOn }. The portal candidate is found by the last 10 digits of the phone, else the e-mail;
  // their application on that requirement's job is set to Joined, or made (import_method 'ats_joined', hidden from TeamLink's pull) when there is none.
  // Nobody is created, mailed or notified; one that is Joined already is left alone.
  r.post('/api/integrations/teamlink/candidates/joined', wrap(async (req, res) => {
    const { withUser } = await portal();
    const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 500);
    const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
    const out = { received: items.length, marked: 0, created: 0, already: 0, noCandidate: 0, noJob: 0 };
    await withUser(SYSTEM, async (c) => {
      const phones = [...new Set(items.map((x) => digits(x && x.phone)).filter((d) => d.length === 10))];
      const mails = [...new Set(items.map((x) => String((x && x.email) || '').trim().toLowerCase()).filter(Boolean))];
      const cands = (await c.query(
        `select id, lower(email) as email, right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) as ph from candidates
          where right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) = any($1) or lower(email) = any($2)`, [phones, mails])).rows;
      const byPhone = new Map(); const byMail = new Map();
      cands.forEach((x) => { if (x.ph && !byPhone.has(x.ph)) byPhone.set(x.ph, x.id); if (x.email && !byMail.has(x.email)) byMail.set(x.email, x.id); });
      for (const it of items) {
        const cid = byPhone.get(digits(it && it.phone)) || byMail.get(String((it && it.email) || '').trim().toLowerCase());
        if (!cid) { out.noCandidate += 1; continue; }
        const jobId = `tl_${str(it.requirementId, 60)}`;
        const job = (await c.query('select id, recruiter_id from jobs where id = $1', [jobId])).rows[0];
        if (!job) { out.noJob += 1; continue; }
        const cur = (await c.query('select id, stage from applications where candidate_id = $1 and job_id = $2', [cid, jobId])).rows[0];
        if (cur) {
          if (cur.stage === 'joined') { out.already += 1; continue; }
          await c.query(`select set_config('app.stage_note', $1, true)`, ['TeamLink ATS: Joined']);
          await c.query(`update applications set stage = 'joined' where id = $1`, [cur.id]);
          out.marked += 1;
        } else {
          const when = /^\d{4}-\d{2}-\d{2}/.test(String(it.joinedOn || '')) ? String(it.joinedOn).slice(0, 10) : null;
          await c.query(`select set_config('app.stage_note', $1, true)`, ['TeamLink ATS: Joined']);
          await c.query(
            `insert into applications (id, job_id, candidate_id, recruiter_id, stage, source, posting_type, applied_at, applied_on, import_method)
             values ($1, $2, $3, $4, 'joined', 'teamlink', 'job', coalesce($5::date, current_date)::timestamptz, coalesce($5::date, current_date), 'ats_joined')`,
            [`app_atsj_${cid}_${str(it.requirementId, 60)}`.slice(0, 120), jobId, cid, job.recruiter_id || null, when]);
          out.created += 1;
        }
      }
    });
    res.json(out);
  }));
  r.post('/api/integrations/teamlink/applications/stages', wrap(async (req, res) => {
    const { withUser } = await portal();
    const updates = Array.isArray(req.body?.updates) ? req.body.updates.slice(0, 5000) : [];
    const results = await withUser(SYSTEM, async (c) => {
      const valid = new Set((await c.query(`select id from stages`)).rows.map((x) => x.id));
      const out = [];
      for (const u of updates) {
        const id = str(u && u.id, 64);
        const stage = str(u && u.stage, 40);
        if (!id || !stage) { out.push({ id, error: 'id and stage are required' }); continue; }
        if (!valid.has(stage)) { out.push({ id, error: `"${stage}" is not a portal stage` }); continue; }
        // a TeamLink job's application, or a Naukri / Shine mail response TeamLink filed in its ATS (utils/mailImports.js)
        const cur = await c.query(`select stage from applications where id=$1 and (job_id like 'tl\\_%' or import_method = 'recruiter_email')`, [id]);
        if (!cur.rowCount) { out.push({ id, error: 'no such TeamLink application on the portal' }); continue; }
        // "Pushed to ATS" (0145): TeamLink's 65% rule moved it (backend/src/utils/autoSendToAts.js); the first push stands
        if (u.pushed && ['auto_screening', 'auto_ai_interview', 'send_to_ats'].includes(u.pushed.via)) {
          await c.query('savepoint tl_pushed');
          try {
            await c.query(`update applications set ats_pushed_at = coalesce(ats_pushed_at, now()), ats_pushed_via = coalesce(ats_pushed_via, $2),
                                 ats_pushed_score = coalesce(ats_pushed_score, $3) where id = $1`, [id, u.pushed.via, Number.isFinite(Number(u.pushed.score)) ? Number(u.pushed.score) : null]);
            await c.query('release savepoint tl_pushed');
          } catch { await c.query('rollback to savepoint tl_pushed').catch(() => {}); /* an older portal without 0145 */ }
        }
        if (cur.rows[0].stage === stage) { out.push({ id, changed: false, stage }); continue; }
        await c.query(`select set_config('app.stage_note', $1, true)`, [str(u.note, 500) || 'Updated from TeamLink']);
        await c.query(`update applications set stage=$1 where id=$2`, [stage, id]);
        out.push({ id, changed: true, from: cur.rows[0].stage, stage });
      }
      return out;
    });
    res.json({ results });
  }));

  r.get('/api/integrations/teamlink/applications', wrap(async (req, res) => {
    const { withUser } = await portal();
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    const limit = Math.min(parseInt(req.query.limit, 10) || 500, 2000);
    const rows = await withUser(SYSTEM, async (c) => {
      const params = [];
      let sql = APPLICATION_SQL;
      if (since && !Number.isNaN(since.getTime())) {
        params.push(since.toISOString());
        sql += ` and a.applied_at >= $${params.length}`;
      }
      // ?shortlistedSince= : moved to Shortlisted since then (the recruiter's Send to ATS, or any move to that stage), whenever they
      // applied - TeamLink asks every minute and brings them into its ATS at Verify (founder 2026-12-01: "akkada recruiters send to ats
      // click chesthey ikkadiki raavali")
      const shortSince = req.query.shortlistedSince ? new Date(String(req.query.shortlistedSince)) : null;
      if (shortSince && !Number.isNaN(shortSince.getTime())) {
        params.push(shortSince.toISOString());
        sql += ` and a.stage = 'shortlisted' and exists (select 1 from application_stage_history h where h.application_id = a.id and h.to_stage = 'shortlisted' and h.created_at >= $${params.length})`;
      }
      // ?before= : older than this (TeamLink pages back past the newest 2000 - the one-time move of earlier shortlists, 2026-12-01)
      const before = req.query.before ? new Date(String(req.query.before)) : null;
      if (before && !Number.isNaN(before.getTime())) {
        params.push(before.toISOString());
        sql += ` and a.applied_at < $${params.length}`;
      }
      // ?aiSince= : only the applications whose AI interview started / finished since then, whenever they applied
      // (TeamLink asks every 2 minutes, so a finished interview shows in the ATS at once - founder 2026-11-03)
      const aiSince = req.query.aiSince ? new Date(String(req.query.aiSince)) : null;
      if (aiSince && !Number.isNaN(aiSince.getTime())) {
        params.push(aiSince.toISOString());
        sql += ` and exists (select 1 from ai_interviews i where i.application_id = a.id and coalesce(i.completed_at, i.started_at, i.created_at) >= $${params.length})`;
      }
      params.push(limit);
      sql += ` order by a.applied_at desc limit $${params.length}`;
      const found = (await c.query(sql, params)).rows;
      const shaped = [];
      for (const row of found) {
        const s = await shapeApplication(c, row);
        if (s) shaped.push(s);
      }
      return shaped;
    });
    res.json({ applications: rows });
  }));

  /*
   * NAUKRI / SHINE MAIL IMPORTS -> THE ATS (founder 2026-10-30: "shine nad nauki responses oche mail sync ani click chesakkaa
   * read anii no of candiates chpistunaii kaniii applications loo kanipiyadam ledhuu"). The mailbox import puts each response on
   * a portal job matched by the mail's title - usually a job of its own ("Urgent | Hiring For ..."), not a TeamLink requirement
   * (tl_*), so the pull above never carried them. These are listed here with the job title and the mailbox recruiter's email;
   * TeamLink matches the title to a requirement and owns the matching (backend/src/utils/mailImports.js).
   */
  r.get('/api/integrations/teamlink/mail-applications', wrap(async (req, res) => {
    const { withUser } = await portal();
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    const limit = Math.min(parseInt(req.query.limit, 10) || 1000, 5000);
    const rows = await withUser(SYSTEM, async (c) => {
      const params = [];
      let sql = `select a.*, j.title as job_title, rec.email as recruiter_email, rec.name as recruiter_name
                   from applications a join jobs j on j.id = a.job_id left join recruiters rec on rec.id = a.recruiter_id
                  where a.job_id not like 'tl\\_%' and (a.import_method = 'recruiter_email'
                      or (a.import_method is null and coalesce(a.source, '') not in ('Bulk Import', 'rediscovery', 'teamlink')
                          and exists (select 1 from candidates c where c.id = a.candidate_id and c.user_id is not null)))`;
      // the second kind = the candidate applied themselves (they have a sign-in) to a portal job that is not a TeamLink requirement; imports stay out.
      // Without this no recruiter ever saw them (founder 2026-12-28).
      if (since && !Number.isNaN(since.getTime())) { params.push(since.toISOString()); sql += ` and a.applied_at >= $${params.length}`; }
      params.push(limit);
      sql += ` order by a.applied_at desc limit $${params.length}`;
      const shaped = [];
      for (const row of (await c.query(sql, params)).rows) {
        const s = await shapeApplication(c, row);
        if (!s) continue; // eslint-disable-line no-continue
        s.event = row.import_method === 'recruiter_email' ? 'application.mail' : 'application.self';
        s.application.recruiterEmail = row.recruiter_email || null;
        s.application.recruiterName = row.recruiter_name || null;
        if (s.application.resume) s.application.resume.path = `/api/integrations/teamlink/mail-applications/${encodeURIComponent(row.id)}/resume`;
        shaped.push(s);
      }
      return shaped;
    });
    res.json({ applications: rows });
  }));
  r.get('/api/integrations/teamlink/mail-applications/:id/resume', wrap(async (req, res) => {
    const { withUser, getStorage } = await portal();
    const row = await withUser(SYSTEM, async (c) => (await c.query(
      `select a.resume_path, c.resume_storage_path, c.resume_file, c.resume_mime
         from applications a join candidates c on c.id = a.candidate_id
        where a.id=$1 and a.import_method = 'recruiter_email'`, [req.params.id])).rows[0]);
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such mail-imported application.' } });
    return sendResumeRow(res, row, getStorage);
  }));

  /** The resume a TeamLink application was made with (or the candidate's current one). */
  r.get('/api/integrations/teamlink/applications/:id/resume', wrap(async (req, res) => {
    const { withUser, getStorage } = await portal();
    const row = await withUser(SYSTEM, async (c) => (await c.query(
      `select a.resume_path, c.resume_storage_path, c.resume_file, c.resume_mime
         from applications a join candidates c on c.id = a.candidate_id
        where a.id=$1 and a.job_id like 'tl\\_%'`, [req.params.id])).rows[0]);
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such TeamLink application.' } });
    return sendResumeRow(res, row, getStorage);
  }));

  // The resume file of an application row (a TeamLink one, or a Naukri / Shine mail import) - the same answer for both routes.
  async function sendResumeRow(res, row, getStorage) {
    const key = row.resume_path || row.resume_storage_path;
    if (!key) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No resume on this application.' } });
    const buf = await getStorage().get(key);
    const name = String(row.resume_file || key.split('/').pop() || 'resume').replace(/["\r\n]/g, '');
    res.setHeader('content-type', row.resume_mime || 'application/octet-stream');
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.setHeader('x-file-name', encodeURIComponent(name));
    return res.end(buf);
  }

  // Errors from these routes only (anything else falls through to the portal).
  // eslint-disable-next-line no-unused-vars
  r.use('/api/integrations/teamlink', (err, _req, res, _next) => {
    const status = err.status || (err.statusCode) || 500;
    if (status >= 500) log('route error:', err.message);
    res.status(status).json({ error: {
      code: err.code || 'INTERNAL',
      message: status >= 500 ? 'The job portal could not do that.' : err.message,
      details: status < 500 && err.details ? err.details : undefined, // the field a mailbox form error belongs to
    } });
  });

  // The sweep: anything the instant push missed (TeamLink was restarting, ...).
  const t = setInterval(pushRecent, 15_000);
  t.unref();
  setTimeout(pushRecent, 5000).unref();
  log(`TeamLink sync ready (ATS at ${teamlinkApi()}, token ${syncToken() ? 'set' : 'NOT set'}, push secret ${pushSecret() ? 'set' : 'NOT set'})`);
  return r;
}

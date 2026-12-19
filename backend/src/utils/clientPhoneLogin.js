// ---------------------------------------------------------------------------
// SIGN-IN WITH A CODE FOR THE DIGITAL MARKETING CLIENT (the "Social posts" login, owner 2026-12-19). A login with its email and password signs in as always. Without one, the client types the
// MOBILE NUMBER OR THE EMAIL, a 6-digit code comes (SMS then WhatsApp for a number, email for an email), types it, and is in; a login that has never had its own password is then asked to set one.
// A number or an email TeamLink does not know gets a short sign-up (name, business and the other of mobile / email) that WAITS for an Admin: nothing is created until TeamLink approves.
//
//   WHO CAN SIGN IN THIS WAY  only a login of an AI Marketing-only company (Client.marketingOnly): by the company contact number (Client.contactPhone, or the contact number on its client plan), or by the
//                             login's own email. Staff, ATS clients and candidates never match. A login with two-step sign-in ON, a locked, switched-off or inactive one is refused here
//                             (it signs in with its email and password). A company with several logins is opened by the number as its own login (the one on the company contact email, else the oldest).
//   THE CODE                  6 digits, kept only as a keyed hash (HMAC with JWT_SECRET), valid 10 minutes, used once, 5 wrong tries kill it. A number: the app's one SMS door (utils/messaging.js), SMS
//                             first (its OWN DLT template, Integrations > SMS Gateway > "Client sign-in code", never the employee phone code's), then WhatsApp. An email: the app's one email door.
//                             A number never falls back to email and an email never falls back to SMS: it would tell a stranger which numbers are clients.
//   ABUSE (SMS pumping)       India numbers only; one code a minute and 5 an hour for a number / an email; 10 an hour for a network address (also buckets in the route); 300 SMS codes and 500 email
//                             codes a day for the whole app; at most 30 new sign-up requests a day. Every send and every refusal is audited (masked, never the code).
//   NO LEAKS                  the answer to "send code" is the same for a known and an unknown number / email.
//   SET A PASSWORD            right after a code sign-in (15 minutes, once) the login may choose a password without the old one: the code proved who they are, like a reset link (routes/auth.js
//                             POST /phone/password). That is also how a client whose invite link ran out gets in.
// Tables (raw, created on first use like the other OmniMk tables): MkClientCode, MkClientSignup.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../db');
const S = require('../outreach/store');
const core = require('./messagingCore');
const { logAudit } = require('./audit');

const CODE_TTL_MIN = 10;
const RESEND_S = 60;
const MAX_SENDS_KEY_HOUR = 5;
const MAX_SENDS_IP_HOUR = 10;
const MAX_SENDS_DAY = { mobile: 300, email: 500 };
const MAX_ATTEMPTS = 5;
const MAX_SIGNUPS_DAY = 30;
const TICKET_MIN = 30;
const PASSWORD_WINDOW_MIN = 15;
const HOUR = 3600e3;
const DAY = 86400e3;

const hooks = { now: null, send: null }; // tests only: a clock, and a stand-in for the SMS / WhatsApp / email door
const nowMs = () => (hooks.now ? hooks.now() : Date.now());

const DDL = [
  'CREATE TABLE IF NOT EXISTS "MkClientCode" ("id" TEXT NOT NULL PRIMARY KEY, "who" TEXT NOT NULL, "kind" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "createdAt" DATETIME NOT NULL, "expiresAt" DATETIME NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "usedAt" DATETIME, "via" TEXT, "ipKey" TEXT, "userId" TEXT, "pwSetAt" DATETIME)',
  'CREATE INDEX IF NOT EXISTS "MkClientCode_who" ON "MkClientCode"("who", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MkClientCode_ip" ON "MkClientCode"("ipKey", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MkClientCode_user" ON "MkClientCode"("userId", "usedAt")',
  'CREATE TABLE IF NOT EXISTS "MkClientSignup" ("id" TEXT NOT NULL PRIMARY KEY, "mobile" TEXT, "email" TEXT NOT NULL, "verifiedBy" TEXT NOT NULL, "name" TEXT NOT NULL, "business" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'Pending\', "createdAt" DATETIME NOT NULL, "updatedAt" DATETIME NOT NULL, "decidedAt" DATETIME, "decidedById" TEXT, "decidedByName" TEXT, "note" TEXT, "clientId" TEXT, "userId" TEXT)',
  'CREATE INDEX IF NOT EXISTS "MkClientSignup_status" ON "MkClientSignup"("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MkClientSignup_mobile" ON "MkClientSignup"("mobile")',
  'CREATE INDEX IF NOT EXISTS "MkClientSignup_email" ON "MkClientSignup"("email")',
];
let okAt = 0;
async function ensure() {
  if (okAt && nowMs() - okAt < 600000) return true;
  for (const sql of DDL) await S.run(sql); // eslint-disable-line no-await-in-loop
  okAt = nowMs();
  return true;
}

const secret = () => {
  const s = process.env.JWT_SECRET;
  // 500 with words, never 503: the screens' save-retry resends a POST that got a 503, and a resend would be another code
  if (!s) { const e = new Error('Sign-in is not set up on this server.'); e.status = 500; throw e; }
  return s;
};
const fail = (status, error, extra) => Object.assign(new Error(error), { status, extra: extra || null });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// the 10-digit Indian mobile, or null
function normalise(raw) {
  const m = core.normalizeMobile(raw);
  return m && m.ok && m.cc === '91' ? m.national : null;
}
const normEmail = (raw) => { const e = String(raw == null ? '' : raw).trim().toLowerCase(); return e.length <= 160 && EMAIL_RE.test(e) && core.validEmail(e) ? e : null; };
// what was typed in the one box: { kind: 'mobile', key } | { kind: 'email', key } | null
function parseWho(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return null;
  if (t.includes('@')) { const e = normEmail(t); return e ? { kind: 'email', key: e } : null; }
  const m = normalise(t);
  return m ? { kind: 'mobile', key: m } : null;
}
const maskMobile = (mobile) => `${String(mobile).slice(0, 2)}••••••${String(mobile).slice(-2)}`;
const maskWho = (who) => (who.kind === 'email' ? (core.maskEmail(who.key) || 'your email') : maskMobile(who.key));
const ipKeyOf = (ip) => crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 24);
const hashOf = (key, id, code) => crypto.createHmac('sha256', secret()).update(`${key}|${id}|${code}`).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// ---- who is this? ------------------------------------------------------------------------------------------------------------------------------------------------
// -> { kind: 'login', user, client } | { kind: 'none' } | { kind: 'many' } | { kind: 'refused', why }
// The AI Marketing-only companies this number belongs to: the company record's contact number, OR the contact number written on a client plan of the same company name (Client plans > Edit),
// because a company made before this sign-in existed has its number only on the plan.
async function companiesOf(mobile) {
  const all = await prisma.client.findMany({ where: { marketingOnly: true }, select: { id: true, name: true, contactPhone: true, contactEmail: true } });
  const ids = new Set(all.filter((c) => c.contactPhone && normalise(c.contactPhone) === mobile).map((c) => c.id));
  try {
    await require('../marketing/clientServices').ensure(); // eslint-disable-line global-require
    const plans = await S.q('SELECT clientName, contactPhone FROM "OmniMkClientPlan" WHERE contactPhone IS NOT NULL AND contactPhone != \'\'');
    const names = new Set(plans.filter((p) => normalise(p.contactPhone) === mobile).map((p) => String(p.clientName || '').trim().toLowerCase()).filter(Boolean));
    all.forEach((c) => { if (names.has(String(c.name || '').trim().toLowerCase())) ids.add(c.id); });
  } catch (e) { console.error('[client-code] plan numbers:', e.message); } // eslint-disable-line no-console
  return all.filter((c) => ids.has(c.id));
}

// the checks every code sign-in must pass, whatever it was found by
async function openable(userId, client) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.status !== 'Active') return { kind: 'refused', why: 'This login is switched off. Please ask TeamLink.' };
  const { isLocked } = require('./passwordPolicy'); // eslint-disable-line global-require
  if (isLocked(user)) return { kind: 'refused', why: 'This login is locked for a while after wrong passwords. Please try again later, or ask TeamLink.' };
  const MFA = require('./mfa'); // eslint-disable-line global-require
  if (await MFA.isOn(user.id)) return { kind: 'refused', why: 'This login uses a two-step code. Please sign in with your email and password.' };
  return { kind: 'login', user, client };
}

async function findByMobile(mobile) {
  const hit = await companiesOf(mobile);
  if (!hit.length) return { kind: 'none' };
  if (hit.length > 1) return { kind: 'many' };
  const client = hit[0];
  const L = require('./portalLogins'); // eslint-disable-line global-require
  const logins = (await L.clientLogins(client.id)).filter((u) => !L.isOff(u));
  if (!logins.length) return { kind: 'none' };
  const want = String(client.contactEmail || '').trim().toLowerCase();
  const sorted = [...logins].sort((a, b) => (want && String(b.email).toLowerCase() === want ? 1 : 0) - (want && String(a.email).toLowerCase() === want ? 1 : 0)
    || new Date(a.createdAt) - new Date(b.createdAt));
  return openable(sorted[0].id, client);
}

// by the login's own email: only a login of an AI Marketing-only company; two such logins on one email are never guessed between
async function findByEmail(email) {
  const rows = await prisma.$queryRaw`SELECT id, clientId FROM User WHERE lower(trim(email)) = ${email}`;
  const withClient = rows.filter((r) => r.clientId);
  if (!withClient.length) return { kind: 'none' };
  const clients = await prisma.client.findMany({ where: { marketingOnly: true, id: { in: withClient.map((r) => r.clientId) } }, select: { id: true, name: true, contactPhone: true, contactEmail: true } });
  const mine = withClient.filter((r) => clients.some((c) => c.id === r.clientId));
  if (!mine.length) return { kind: 'none' };
  if (mine.length > 1) return { kind: 'many' };
  const L = require('./portalLogins'); // eslint-disable-line global-require
  const u = await prisma.user.findUnique({ where: { id: mine[0].id }, select: { id: true, status: true } });
  if (!u || L.isOff(u)) return { kind: 'none' };
  return openable(u.id, clients.find((c) => c.id === mine[0].clientId));
}

const findLogin = (who) => (who.kind === 'email' ? findByEmail(who.key) : findByMobile(who.key));

async function numberTaken(mobile, exceptClientId) {
  return (await companiesOf(mobile)).find((c) => c.id !== exceptClientId) || null;
}

// ---- the code --------------------------------------------------------------------------------------------------------------------------------------------------
async function countSince(col, val, since) {
  const [r] = await S.q(`SELECT COUNT(*) AS n FROM "MkClientCode" WHERE ${col} = ? AND createdAt >= ?`, val, since);
  return S.num(r && r.n);
}

async function deliver(who, code) {
  const text = `${code} is your TeamLink sign-in code. It is valid for ${CODE_TTL_MIN} minutes. Do not share it.`;
  if (hooks.send) return hooks.send({ who, kind: who.kind, mobile: who.kind === 'mobile' ? who.key : null, email: who.kind === 'email' ? who.key : null, code, text });
  const messaging = require('./messaging'); // eslint-disable-line global-require
  const tried = [];
  if (who.kind === 'email') {
    const r = await messaging.send('Email', {
      to: who.key,
      subject: 'Your TeamLink sign-in code',
      text: ['Hello,', '', text, '', 'If you did not ask for this code, you can ignore this email.', '', '— TeamLink Consultants'].join('\n'),
      fromName: '',
      meta: { purpose: 'client-code-sign-in' },
    });
    tried.push(`Email: ${r.outcome}`);
    return r.ok ? { ok: true, via: 'Email', tried } : { ok: false, tried };
  }
  const gw = require('./smsGateway'); // eslint-disable-line global-require
  const cfg = await gw.smsConfig().catch(() => null);
  const smsText = cfg ? gw.otpText(cfg, code, CODE_TTL_MIN, text, 'clientOtpText') : text;
  const sms = await messaging.send('SMS', {
    to: who.key, kind: 'otp', text: smsText, vars: [code, CODE_TTL_MIN],
    templateId: (cfg && cfg.templates && cfg.templates.clientOtp) || undefined,
    meta: { purpose: 'client-code-sign-in' },
  });
  tried.push(`SMS: ${sms.outcome}`);
  if (sms.ok) return { ok: true, via: 'SMS', tried };
  const wa = await messaging.send('WhatsApp', { to: who.key, kind: 'otp', text, vars: [code], meta: { purpose: 'client-code-sign-in' } });
  tried.push(`WhatsApp: ${wa.outcome}`);
  if (wa.ok) return { ok: true, via: 'WhatsApp', tried };
  return { ok: false, tried };
}

// Send a code to this number / email. Never says whether it belongs to a client.
async function sendCode({ who, ip }) {
  await ensure();
  const now = nowMs();
  const ipKey = ipKeyOf(ip);
  const [today] = await S.q('SELECT COUNT(*) AS n FROM "MkClientCode" WHERE kind = ? AND createdAt >= ?', who.kind, now - DAY);
  if (S.num(today && today.n) >= MAX_SENDS_DAY[who.kind]) {
    await logAudit({ action: 'Client code sign-in: daily limit reached', entity: 'Auth', toValue: maskWho(who), reason: 'No more codes today' });
    throw fail(500, 'Codes are paused for today. Please sign in with your email and password, or try again tomorrow.');
  }
  const [last] = await S.q('SELECT createdAt FROM "MkClientCode" WHERE who = ? ORDER BY createdAt DESC LIMIT 1', who.key);
  if (last && now - S.ms(last.createdAt) < RESEND_S * 1000) {
    const wait = Math.ceil((RESEND_S * 1000 - (now - S.ms(last.createdAt))) / 1000);
    throw fail(429, `Please wait ${wait} seconds before asking for another code.`, { retryAfter: wait });
  }
  if (await countSince('who', who.key, now - HOUR) >= MAX_SENDS_KEY_HOUR) throw fail(429, `Too many codes for this ${who.kind === 'email' ? 'email' : 'number'}. Please try again in an hour.`);
  if (await countSince('ipKey', ipKey, now - HOUR) >= MAX_SENDS_IP_HOUR) throw fail(429, 'Too many codes from your network. Please try again in an hour.');

  const id = S.newId('cc');
  const code = String(crypto.randomInt(100000, 1000000));
  await S.run('UPDATE "MkClientCode" SET usedAt = ? WHERE who = ? AND usedAt IS NULL', now, who.key); // an older code stops working
  await S.run('INSERT INTO "MkClientCode" (id, who, kind, codeHash, createdAt, expiresAt, attempts, usedAt, via, ipKey, userId, pwSetAt) VALUES (?,?,?,?,?,?,0,NULL,NULL,?,NULL,NULL)',
    id, who.key, who.kind, hashOf(who.key, id, code), now, now + CODE_TTL_MIN * 60000, ipKey);
  const out = await deliver(who, code);
  if (!out.ok) {
    await S.run('UPDATE "MkClientCode" SET usedAt = ? WHERE id = ?', nowMs(), id);
    await logAudit({ action: 'Client code sign-in: code could not be sent', entity: 'Auth', toValue: maskWho(who), reason: `${(out.tried || []).join(' | ')} · IP ${ip}`.slice(0, 500) });
    throw fail(500, 'We could not send a code right now. Please sign in with your email and password, or ask TeamLink.');
  }
  await S.run('UPDATE "MkClientCode" SET via = ? WHERE id = ?', out.via, id);
  await logAudit({ action: 'Client code sign-in: code sent', entity: 'Auth', toValue: maskWho(who), reason: `${out.via} · IP ${ip}` });
  return { sentVia: out.via, masked: maskWho(who), kind: who.kind, ttlMinutes: CODE_TTL_MIN, resendInSeconds: RESEND_S };
}

// Check the code. Throws a plain refusal; on success the code is used up and its row id is returned.
async function checkCode({ who, code, ip }) {
  await ensure();
  const now = nowMs();
  const typed = String(code || '').replace(/\D/g, '');
  const [row] = await S.q('SELECT * FROM "MkClientCode" WHERE who = ? AND usedAt IS NULL ORDER BY createdAt DESC LIMIT 1', who.key);
  if (!row || S.ms(row.expiresAt) < now) throw fail(400, 'That code has run out. Please ask for a new one.', { expired: true });
  if (S.num(row.attempts) >= MAX_ATTEMPTS) throw fail(423, 'Too many wrong tries. Please ask for a new code.', { locked: true });
  if (typed.length !== 6 || !sameHash(row.codeHash, hashOf(who.key, row.id, typed))) {
    const attempts = S.num(row.attempts) + 1;
    await S.run('UPDATE "MkClientCode" SET attempts = ? WHERE id = ?', attempts, row.id);
    const left = Math.max(0, MAX_ATTEMPTS - attempts);
    await logAudit({ action: 'Client code sign-in: wrong code', entity: 'Auth', toValue: maskWho(who), reason: `${left} tries left · IP ${ip}` });
    throw fail(left ? 400 : 423, left ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Please ask for a new code.', { attemptsLeft: left, locked: !left });
  }
  const used = await S.run('UPDATE "MkClientCode" SET usedAt = ? WHERE id = ? AND usedAt IS NULL', now, row.id); // a code works once, even with two quick taps
  if (!S.num(used)) throw fail(400, 'That code has already been used. Please ask for a new one.');
  return row.id;
}

// ---- choosing a password right after a code sign-in -------------------------------------------------------------------------------------------------------
const markSignedIn = (codeId, userId) => S.run('UPDATE "MkClientCode" SET userId = ? WHERE id = ?', userId, codeId);
// true while this login came in by a code in the last 15 minutes and has not chosen a password on it yet
async function mayChoosePassword(userId) {
  await ensure();
  const [r] = await S.q('SELECT id FROM "MkClientCode" WHERE userId = ? AND pwSetAt IS NULL AND usedAt >= ? ORDER BY usedAt DESC LIMIT 1', userId, nowMs() - PASSWORD_WINDOW_MIN * 60000);
  return r ? r.id : null;
}
const passwordDone = (codeId) => S.run('UPDATE "MkClientCode" SET pwSetAt = ? WHERE id = ?', nowMs(), codeId);

// ---- the ticket that lets a verified, unknown number / email fill the sign-up --------------------------------------------------------------------------------
const makeTicket = (who) => jwt.sign({ purpose: 'client-signup', kind: who.kind, key: who.key }, secret(), { expiresIn: `${TICKET_MIN}m` });
function readTicket(ticket) {
  try {
    const c = jwt.verify(String(ticket || ''), secret());
    if (c.purpose !== 'client-signup') throw new Error('bad');
    const who = c.kind === 'email' ? (normEmail(c.key) && { kind: 'email', key: c.key }) : (normalise(c.key) && { kind: 'mobile', key: c.key });
    if (!who) throw new Error('bad');
    return who;
  } catch (e) {
    if (e && e.status) throw e;
    throw fail(401, 'This step has run out. Please start again.', { expired: true });
  }
}

// ---- the sign-up request (waits for an Admin) ---------------------------------------------------------------------------------------------------------------
const shapeSignup = (r) => ({
  id: r.id, mobile: r.mobile || '', name: r.name, business: r.business, email: r.email, verifiedBy: r.verifiedBy, status: r.status, note: r.note || '',
  createdAt: S.iso(r.createdAt), decidedAt: S.iso(r.decidedAt), decidedBy: r.decidedByName || null,
});

async function signupOf(who) {
  await ensure();
  const [r] = await S.q(`SELECT * FROM "MkClientSignup" WHERE ${who.kind === 'email' ? 'email' : 'mobile'} = ? ORDER BY createdAt DESC LIMIT 1`, who.key);
  return r || null;
}

async function tellTeam(title, message) { // a bell to the active Admins, the same people the client app plan bells go to
  try {
    const to = await require('../marketing/planReminders').recipients({}); // eslint-disable-line global-require
    if (to.length) await require('./notify').notifyUsers(to, { title, message, open: '/omni-channel-native/aimarketing/mkservices' }); // eslint-disable-line global-require
  } catch (e) { console.error('[client-code] team bell:', e.message); } // eslint-disable-line no-console
}

// The verified one (number or email) comes from the ticket; the form gives the other: the email when a number was verified, the mobile number (optional) when an email was.
async function submitSignup({ ticket, name, business, email, mobile, ip }) {
  const who = readTicket(ticket);
  await ensure();
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  const b = String(business || '').trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 80) throw fail(400, 'Enter your name.');
  if (b.length < 2 || b.length > 120) throw fail(400, 'Enter your business name.');
  let mob = null; let mail;
  if (who.kind === 'mobile') {
    mob = who.key;
    mail = normEmail(email);
    if (!mail) throw fail(400, 'Enter a valid email address.');
  } else {
    mail = who.key;
    if (String(mobile || '').trim()) { mob = normalise(mobile); if (!mob) throw fail(400, 'Enter a valid 10-digit mobile number.'); }
  }
  const [taken] = await prisma.$queryRaw`SELECT id FROM User WHERE lower(trim(email)) = ${mail} LIMIT 1`;
  if (taken) throw fail(409, 'This email already has a TeamLink login. Please sign in with that email.');
  if (mob) {
    const already = await findByMobile(mob);
    if (already.kind === 'login' || already.kind === 'many') throw fail(409, 'This number already has a login. Please sign in.');
  }
  const now = nowMs();
  const prev = await signupOf(who);
  if (prev && prev.status === 'Pending') {
    await S.run('UPDATE "MkClientSignup" SET name = ?, business = ?, email = ?, mobile = ?, updatedAt = ? WHERE id = ?', n, b, mail, mob, now, prev.id);
    return { waiting: true, masked: maskWho(who), kind: who.kind };
  }
  const [c] = await S.q('SELECT COUNT(*) AS n FROM "MkClientSignup" WHERE createdAt >= ?', now - DAY);
  if (S.num(c && c.n) >= MAX_SIGNUPS_DAY) throw fail(429, 'Too many sign-ups today. Please try again tomorrow, or call TeamLink.');
  const id = S.newId('cs');
  await S.run('INSERT INTO "MkClientSignup" (id, mobile, email, verifiedBy, name, business, status, createdAt, updatedAt) VALUES (?,?,?,?,?,?,\'Pending\',?,?)', id, mob, mail, who.kind, n, b, now, now);
  await logAudit({ action: 'Client code sign-up asked', entity: 'MkClientSignup', entityId: id, toValue: `${b} · ${maskWho(who)}`, reason: `IP ${ip}` });
  await tellTeam('New client sign-up', `${n} from ${b} signed up with ${who.kind === 'email' ? `the email ${mail}` : `the mobile number ${mob}`}. Open Client logins to approve or decline.`);
  return { waiting: true, masked: maskWho(who), kind: who.kind };
}

// what a verified number / email with no login is told
async function stateOfUnknown(who) {
  const r = await signupOf(who);
  const masked = maskWho(who);
  if (!r) return { state: 'new', ticket: makeTicket(who), masked, kind: who.kind };
  if (r.status === 'Pending') return { state: 'waiting', masked, kind: who.kind };
  if (r.status === 'Declined') return { state: 'declined', masked, kind: who.kind, message: `TeamLink could not open a login for this ${who.kind === 'email' ? 'email' : 'number'}. Please call TeamLink.` };
  // Approved but no login found (the login was switched off or the contact changed): ask TeamLink, do not create another request
  return { state: 'waiting', masked, kind: who.kind };
}

// ---- the Admin's side ---------------------------------------------------------------------------------------------------------------------------------------
async function listSignups() {
  await ensure();
  const rows = await S.q('SELECT * FROM "MkClientSignup" ORDER BY CASE status WHEN \'Pending\' THEN 0 ELSE 1 END, createdAt DESC LIMIT 60');
  return { pending: rows.filter((r) => r.status === 'Pending').map(shapeSignup), recent: rows.filter((r) => r.status !== 'Pending').slice(0, 15).map(shapeSignup) };
}
async function getSignup(id) {
  await ensure();
  const [r] = await S.q('SELECT * FROM "MkClientSignup" WHERE id = ?', String(id || ''));
  return r || null;
}
async function decide(id, status, by, extra = {}) {
  const now = nowMs();
  const n = await S.run('UPDATE "MkClientSignup" SET status = ?, decidedAt = ?, updatedAt = ?, decidedById = ?, decidedByName = ?, note = ?, clientId = ?, userId = ? WHERE id = ? AND status = \'Pending\'',
    status, now, now, by.id, by.name || '', extra.note || null, extra.clientId || null, extra.userId || null, id);
  return S.num(n) > 0;
}

module.exports = {
  CODE_TTL_MIN, RESEND_S, MAX_SENDS_KEY_HOUR, MAX_SENDS_IP_HOUR, MAX_SENDS_DAY, MAX_ATTEMPTS, MAX_SIGNUPS_DAY, PASSWORD_WINDOW_MIN,
  hooks, ensure, normalise, normEmail, parseWho, maskWho, maskMobile, findLogin, numberTaken, sendCode, checkCode, markSignedIn, mayChoosePassword, passwordDone,
  makeTicket, readTicket, submitSignup, stateOfUnknown, signupOf, listSignups, getSignup, decide, shapeSignup, fail,
};

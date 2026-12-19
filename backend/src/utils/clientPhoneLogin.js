// ---------------------------------------------------------------------------
// MOBILE SIGN-IN FOR THE DIGITAL MARKETING CLIENT (the "Social posts" login, owner 2026-12-19). The client types the mobile number, a 6-digit code comes by SMS (or WhatsApp),
// types it, and is in. A number TeamLink does not know gets a short sign-up (name, business, email) that WAITS for an Admin: nothing is created until TeamLink approves.
//
//   WHO CAN SIGN IN THIS WAY  only a login of an AI Marketing-only company (Client.marketingOnly) whose company contact number (Client.contactPhone) is this number. Staff, ATS clients
//                             and candidates never match, so nobody else can use it. The company's own login is the one whose email is the company contact email (else the oldest).
//                             A login with two-step sign-in ON, a locked, switched-off or inactive one is refused here: it signs in with its email and password.
//   THE CODE                  6 digits, kept only as a keyed hash (HMAC with JWT_SECRET), valid 10 minutes, used once, 5 wrong tries kill it. Delivered through the app's one SMS door
//                             (utils/messaging.js): SMS first (its OWN DLT template, Integrations > SMS Gateway > "Client sign-in code", never the employee phone code's), then WhatsApp.
//                             No email fallback: it would tell a stranger which numbers are clients.
//   ABUSE (SMS pumping)       India numbers only; one code a minute and 5 an hour for a number; 10 an hour for a network address (also a bucket in the route); 300 codes a day for the
//                             whole app; at most 30 new sign-up requests a day. Every send and every refusal is audited (masked number, never the code).
//   NO LEAKS                  the answer to "send code" is the same for a known and an unknown number.
// Tables (raw, created on first use like the other OmniMk tables): MkPhoneCode, MkPhoneSignup.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../db');
const S = require('../outreach/store');
const core = require('./messagingCore');
const { logAudit } = require('./audit');

const CODE_TTL_MIN = 10;
const RESEND_S = 60;
const MAX_SENDS_NUMBER_HOUR = 5;
const MAX_SENDS_IP_HOUR = 10;
const MAX_SENDS_DAY = 300;
const MAX_ATTEMPTS = 5;
const MAX_SIGNUPS_DAY = 30;
const TICKET_MIN = 30;
const HOUR = 3600e3;
const DAY = 86400e3;

const hooks = { now: null, send: null }; // tests only: a clock, and a stand-in for the SMS / WhatsApp door
const nowMs = () => (hooks.now ? hooks.now() : Date.now());

const DDL = [
  'CREATE TABLE IF NOT EXISTS "MkPhoneCode" ("id" TEXT NOT NULL PRIMARY KEY, "mobile" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "createdAt" DATETIME NOT NULL, "expiresAt" DATETIME NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "usedAt" DATETIME, "via" TEXT, "ipKey" TEXT)',
  'CREATE INDEX IF NOT EXISTS "MkPhoneCode_mobile" ON "MkPhoneCode"("mobile", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MkPhoneCode_ip" ON "MkPhoneCode"("ipKey", "createdAt")',
  'CREATE TABLE IF NOT EXISTS "MkPhoneSignup" ("id" TEXT NOT NULL PRIMARY KEY, "mobile" TEXT NOT NULL, "name" TEXT NOT NULL, "business" TEXT NOT NULL, "email" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT \'Pending\', "createdAt" DATETIME NOT NULL, "updatedAt" DATETIME NOT NULL, "decidedAt" DATETIME, "decidedById" TEXT, "decidedByName" TEXT, "note" TEXT, "clientId" TEXT, "userId" TEXT)',
  'CREATE INDEX IF NOT EXISTS "MkPhoneSignup_status" ON "MkPhoneSignup"("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "MkPhoneSignup_mobile" ON "MkPhoneSignup"("mobile")',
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

// the 10-digit Indian mobile, or null
function normalise(raw) {
  const m = core.normalizeMobile(raw);
  return m && m.ok && m.cc === '91' ? m.national : null;
}
const mask = (mobile) => `${String(mobile).slice(0, 2)}••••••${String(mobile).slice(-2)}`;
const ipKeyOf = (ip) => crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 24);
const hashOf = (mobile, id, code) => crypto.createHmac('sha256', secret()).update(`${mobile}|${id}|${code}`).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// ---- who is this number? -----------------------------------------------------------------------------------------------------------------------------------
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
  } catch (e) { console.error('[client-phone] plan numbers:', e.message); } // eslint-disable-line no-console
  return all.filter((c) => ids.has(c.id));
}

async function findLogin(mobile) {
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
  const user = await prisma.user.findUnique({ where: { id: sorted[0].id } });
  if (!user || user.status !== 'Active') return { kind: 'refused', why: 'This login is switched off. Please ask TeamLink.' };
  const { isLocked } = require('./passwordPolicy'); // eslint-disable-line global-require
  if (isLocked(user)) return { kind: 'refused', why: 'This login is locked for a while after wrong passwords. Please try again later, or ask TeamLink.' };
  const MFA = require('./mfa'); // eslint-disable-line global-require
  if (await MFA.isOn(user.id)) return { kind: 'refused', why: 'This login uses a two-step code. Please sign in with your email and password.' };
  return { kind: 'login', user, client };
}

async function numberTaken(mobile, exceptClientId) {
  return (await companiesOf(mobile)).find((c) => c.id !== exceptClientId) || null;
}

// ---- the code --------------------------------------------------------------------------------------------------------------------------------------------------
async function countSince(col, val, since) {
  const [r] = await S.q(`SELECT COUNT(*) AS n FROM "MkPhoneCode" WHERE ${col} = ? AND createdAt >= ?`, val, since);
  return S.num(r && r.n);
}

async function deliver(mobile, code) {
  const text = `${code} is your TeamLink sign-in code. It is valid for ${CODE_TTL_MIN} minutes. Do not share it.`;
  if (hooks.send) return hooks.send({ mobile, code, text });
  const messaging = require('./messaging'); // eslint-disable-line global-require
  const gw = require('./smsGateway'); // eslint-disable-line global-require
  const cfg = await gw.smsConfig().catch(() => null);
  const smsText = cfg ? gw.otpText(cfg, code, CODE_TTL_MIN, text, 'clientOtpText') : text;
  const tried = [];
  const sms = await messaging.send('SMS', {
    to: mobile, kind: 'otp', text: smsText, vars: [code, CODE_TTL_MIN],
    templateId: (cfg && cfg.templates && cfg.templates.clientOtp) || undefined,
    meta: { purpose: 'client-mobile-sign-in' },
  });
  tried.push(`SMS: ${sms.outcome}`);
  if (sms.ok) return { ok: true, via: 'SMS', tried };
  const wa = await messaging.send('WhatsApp', { to: mobile, kind: 'otp', text, vars: [code], meta: { purpose: 'client-mobile-sign-in' } });
  tried.push(`WhatsApp: ${wa.outcome}`);
  if (wa.ok) return { ok: true, via: 'WhatsApp', tried };
  return { ok: false, tried };
}

// Send a code to this number. Never says whether the number is a client.
async function sendCode({ mobile, ip }) {
  await ensure();
  const now = nowMs();
  const ipKey = ipKeyOf(ip);
  const [today] = await S.q('SELECT COUNT(*) AS n FROM "MkPhoneCode" WHERE createdAt >= ?', now - DAY);
  if (S.num(today && today.n) >= MAX_SENDS_DAY) {
    await logAudit({ action: 'Client mobile sign-in: daily limit reached', entity: 'Auth', toValue: mask(mobile), reason: 'No more codes today' });
    throw fail(500, 'Codes are paused for today. Please sign in with your email and password, or try again tomorrow.');
  }
  const [last] = await S.q('SELECT createdAt FROM "MkPhoneCode" WHERE mobile = ? ORDER BY createdAt DESC LIMIT 1', mobile);
  if (last && now - S.ms(last.createdAt) < RESEND_S * 1000) {
    const wait = Math.ceil((RESEND_S * 1000 - (now - S.ms(last.createdAt))) / 1000);
    throw fail(429, `Please wait ${wait} seconds before asking for another code.`, { retryAfter: wait });
  }
  if (await countSince('mobile', mobile, now - HOUR) >= MAX_SENDS_NUMBER_HOUR) throw fail(429, 'Too many codes for this number. Please try again in an hour.');
  if (await countSince('ipKey', ipKey, now - HOUR) >= MAX_SENDS_IP_HOUR) throw fail(429, 'Too many codes from your network. Please try again in an hour.');

  const id = S.newId('pc');
  const code = String(crypto.randomInt(100000, 1000000));
  await S.run('UPDATE "MkPhoneCode" SET usedAt = ? WHERE mobile = ? AND usedAt IS NULL', now, mobile); // an older code stops working
  await S.run('INSERT INTO "MkPhoneCode" (id, mobile, codeHash, createdAt, expiresAt, attempts, usedAt, via, ipKey) VALUES (?,?,?,?,?,0,NULL,NULL,?)',
    id, mobile, hashOf(mobile, id, code), now, now + CODE_TTL_MIN * 60000, ipKey);
  const out = await deliver(mobile, code);
  if (!out.ok) {
    await S.run('UPDATE "MkPhoneCode" SET usedAt = ? WHERE id = ?', nowMs(), id);
    await logAudit({ action: 'Client mobile sign-in: code could not be sent', entity: 'Auth', toValue: mask(mobile), reason: `${(out.tried || []).join(' | ')} · IP ${ip}`.slice(0, 500) });
    throw fail(500, 'We could not send a code right now. Please sign in with your email and password, or ask TeamLink.');
  }
  await S.run('UPDATE "MkPhoneCode" SET via = ? WHERE id = ?', out.via, id);
  await logAudit({ action: 'Client mobile sign-in: code sent', entity: 'Auth', toValue: mask(mobile), reason: `${out.via} · IP ${ip}` });
  return { sentVia: out.via, masked: mask(mobile), ttlMinutes: CODE_TTL_MIN, resendInSeconds: RESEND_S };
}

// Check the code. Throws a plain refusal; on success the code is used up.
async function checkCode({ mobile, code, ip }) {
  await ensure();
  const now = nowMs();
  const typed = String(code || '').replace(/\D/g, '');
  const [row] = await S.q('SELECT * FROM "MkPhoneCode" WHERE mobile = ? AND usedAt IS NULL ORDER BY createdAt DESC LIMIT 1', mobile);
  if (!row || S.ms(row.expiresAt) < now) throw fail(400, 'That code has run out. Please ask for a new one.', { expired: true });
  if (S.num(row.attempts) >= MAX_ATTEMPTS) throw fail(423, 'Too many wrong tries. Please ask for a new code.', { locked: true });
  if (typed.length !== 6 || !sameHash(row.codeHash, hashOf(mobile, row.id, typed))) {
    const attempts = S.num(row.attempts) + 1;
    await S.run('UPDATE "MkPhoneCode" SET attempts = ? WHERE id = ?', attempts, row.id);
    const left = Math.max(0, MAX_ATTEMPTS - attempts);
    await logAudit({ action: 'Client mobile sign-in: wrong code', entity: 'Auth', toValue: mask(mobile), reason: `${left} tries left · IP ${ip}` });
    throw fail(left ? 400 : 423, left ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Please ask for a new code.', { attemptsLeft: left, locked: !left });
  }
  const used = await S.run('UPDATE "MkPhoneCode" SET usedAt = ? WHERE id = ? AND usedAt IS NULL', now, row.id); // a code works once, even with two quick taps
  if (!S.num(used)) throw fail(400, 'That code has already been used. Please ask for a new one.');
  return true;
}

// ---- the ticket that lets a verified, unknown number fill the sign-up -----------------------------------------------------------------------------------------
const makeTicket = (mobile) => jwt.sign({ purpose: 'client-signup', mobile }, secret(), { expiresIn: `${TICKET_MIN}m` });
function readTicket(ticket) {
  try {
    const c = jwt.verify(String(ticket || ''), secret());
    if (c.purpose !== 'client-signup' || !normalise(c.mobile)) throw new Error('bad');
    return c.mobile;
  } catch (e) {
    if (e && e.status) throw e;
    throw fail(401, 'This step has run out. Please start again with your mobile number.', { expired: true });
  }
}

// ---- the sign-up request (waits for an Admin) ---------------------------------------------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const shapeSignup = (r) => ({
  id: r.id, mobile: r.mobile, name: r.name, business: r.business, email: r.email, status: r.status, note: r.note || '',
  createdAt: S.iso(r.createdAt), decidedAt: S.iso(r.decidedAt), decidedBy: r.decidedByName || null,
});

async function signupOf(mobile) {
  await ensure();
  const [r] = await S.q('SELECT * FROM "MkPhoneSignup" WHERE mobile = ? ORDER BY createdAt DESC LIMIT 1', mobile);
  return r || null;
}

async function tellTeam(title, message) { // a bell to the active Admins, the same people the client app plan bells go to
  try {
    const to = await require('../marketing/planReminders').recipients({}); // eslint-disable-line global-require
    if (to.length) await require('./notify').notifyUsers(to, { title, message, open: '/omni-channel-native/aimarketing/mkservices' }); // eslint-disable-line global-require
  } catch (e) { console.error('[client-phone] team bell:', e.message); } // eslint-disable-line no-console
}

async function submitSignup({ ticket, name, business, email, ip }) {
  const mobile = readTicket(ticket);
  await ensure();
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  const b = String(business || '').trim().replace(/\s+/g, ' ');
  const e = String(email || '').trim().toLowerCase();
  if (n.length < 2 || n.length > 80) throw fail(400, 'Enter your name.');
  if (b.length < 2 || b.length > 120) throw fail(400, 'Enter your business name.');
  if (!EMAIL_RE.test(e) || e.length > 160) throw fail(400, 'Enter a valid email address.');
  const [taken] = await prisma.$queryRaw`SELECT id FROM User WHERE lower(trim(email)) = ${e} LIMIT 1`;
  if (taken) throw fail(409, 'This email already has a TeamLink login. Please sign in with that email.');
  const already = await findLogin(mobile);
  if (already.kind === 'login' || already.kind === 'many') throw fail(409, 'This number already has a login. Please sign in.');
  const now = nowMs();
  const prev = await signupOf(mobile);
  if (prev && prev.status === 'Pending') {
    await S.run('UPDATE "MkPhoneSignup" SET name = ?, business = ?, email = ?, updatedAt = ? WHERE id = ?', n, b, e, now, prev.id);
    return { waiting: true, masked: mask(mobile) };
  }
  const [c] = await S.q('SELECT COUNT(*) AS n FROM "MkPhoneSignup" WHERE createdAt >= ?', now - DAY);
  if (S.num(c && c.n) >= MAX_SIGNUPS_DAY) throw fail(429, 'Too many sign-ups today. Please try again tomorrow, or call TeamLink.');
  const id = S.newId('ps');
  await S.run('INSERT INTO "MkPhoneSignup" (id, mobile, name, business, email, status, createdAt, updatedAt) VALUES (?,?,?,?,?,\'Pending\',?,?)', id, mobile, n, b, e, now, now);
  await logAudit({ action: 'Client mobile sign-up asked', entity: 'MkPhoneSignup', entityId: id, toValue: `${b} · ${mask(mobile)}`, reason: `IP ${ip}` });
  await tellTeam('New client sign-up', `${n} from ${b} signed up with the mobile number ${mobile}. Open Client logins to approve or decline.`);
  return { waiting: true, masked: mask(mobile) };
}

// what a verified number with no login is told
async function stateOfUnknown(mobile) {
  const r = await signupOf(mobile);
  if (!r) return { state: 'new', ticket: makeTicket(mobile), masked: mask(mobile) };
  if (r.status === 'Pending') return { state: 'waiting', masked: mask(mobile) };
  if (r.status === 'Declined') return { state: 'declined', masked: mask(mobile), message: 'TeamLink could not open a login for this number. Please call TeamLink.' };
  // Approved but no login found (the login was switched off or the number changed): ask TeamLink, do not create another request
  return { state: 'waiting', masked: mask(mobile) };
}

// ---- the Admin's side ---------------------------------------------------------------------------------------------------------------------------------------
async function listSignups() {
  await ensure();
  const rows = await S.q('SELECT * FROM "MkPhoneSignup" ORDER BY CASE status WHEN \'Pending\' THEN 0 ELSE 1 END, createdAt DESC LIMIT 60');
  return { pending: rows.filter((r) => r.status === 'Pending').map(shapeSignup), recent: rows.filter((r) => r.status !== 'Pending').slice(0, 15).map(shapeSignup) };
}
async function getSignup(id) {
  await ensure();
  const [r] = await S.q('SELECT * FROM "MkPhoneSignup" WHERE id = ?', String(id || ''));
  return r || null;
}
async function decide(id, status, by, extra = {}) {
  const now = nowMs();
  const n = await S.run('UPDATE "MkPhoneSignup" SET status = ?, decidedAt = ?, updatedAt = ?, decidedById = ?, decidedByName = ?, note = ?, clientId = ?, userId = ? WHERE id = ? AND status = \'Pending\'',
    status, now, now, by.id, by.name || '', extra.note || null, extra.clientId || null, extra.userId || null, id);
  return S.num(n) > 0;
}

module.exports = {
  CODE_TTL_MIN, RESEND_S, MAX_SENDS_NUMBER_HOUR, MAX_SENDS_IP_HOUR, MAX_SENDS_DAY, MAX_ATTEMPTS, MAX_SIGNUPS_DAY,
  hooks, ensure, normalise, mask, findLogin, numberTaken, sendCode, checkCode, makeTicket, readTicket, submitSignup, stateOfUnknown, signupOf,
  listSignups, getSignup, decide, shapeSignup, fail,
};

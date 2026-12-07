// ---------------------------------------------------------------------------
// SMTP — the real one.
//
// Configuration comes from Administration → Integrations, channel `email`,
// through utils/integrationStore.js. The password is decrypted here and used
// here; it is never returned to a caller and never logged.
//
// SENDER IDENTITY — the user's requirement
// "A candidate message must go out from the employee's own email address,
//  taken from the employee record."
//
// CandidateMessage already carries that address (senderEmail, resolved by
// utils/candidateComms.js senderIdentity()). What SMTP will not do is let an
// authenticated mailbox claim an arbitrary envelope sender: the MAIL FROM has
// to be the account we authenticated as, or the provider rejects the message
// and the receiver's SPF check fails. So:
//
//   envelope.from  = the configured "From address" (the authenticated mailbox)
//   header From    = "Employee Name" <employee@domain>   ← what the candidate sees
//   Reply-To       = the employee's address              ← where replies land
//   Sender         = the configured From address         ← honest about who sent it
//
// That is the standard "send on behalf of" shape. It only reaches the inbox
// when the employee's DOMAIN authorises this SMTP host: SPF must include it,
// DKIM must sign for that domain and DMARC must be satisfiable. Where it is
// not — an employee on gmail.com sent through a company relay — DMARC
// alignment fails and the mail is spam-foldered or bounced. The README says
// so, and useEmployeeFrom below is the switch that falls back to the
// configured address in the header too.
// ---------------------------------------------------------------------------

const nodemailer = require('nodemailer');
const prisma = require('../db');
const { readConfig } = require('./integrationStore');
const { ENV_VAR } = require('./secrets');

const CHANNEL = 'email';

function truthy(v) { return String(v || '').trim() !== ''; }

// Parse the five (now seven) configured fields into something nodemailer takes.
function shapeConfig(values) {
  const host = String(values['SMTP host'] || '').trim();
  const portRaw = String(values.Port || '').trim();
  const port = Number(portRaw) || 587;
  const encryption = String(values['Encryption (SSL / STARTTLS / None)'] || '').trim().toUpperCase();
  // Explicit if configured; otherwise the port decides, which is what every
  // provider's own instructions assume (465 = implicit TLS, 587 = STARTTLS).
  let secure;
  if (encryption === 'SSL' || encryption === 'TLS') secure = true;
  else if (encryption === 'STARTTLS' || encryption === 'NONE') secure = false;
  else secure = port === 465;
  return {
    host,
    port,
    secure,
    allowInsecure: encryption === 'NONE',
    user: String(values.Username || '').trim(),
    pass: String(values['Password / app key'] || ''),
    fromAddress: String(values['From address'] || '').trim(),
    fromName: String(values['Default from name'] || '').trim(),
  };
}

// The one place that decides "is email switched on". Everything — the worker,
// the test button, the candidate Communications tab — reads this.
async function emailConfig() {
  const cfg = await readConfig(CHANNEL);
  const values = shapeConfig(cfg.values || {});
  const problems = [];
  if (!cfg.row) problems.push('The Email (SMTP) channel has never been configured.');
  else {
    if (!truthy(values.host)) problems.push('No SMTP host.');
    if (!truthy(values.fromAddress)) problems.push('No From address.');
    if (cfg.missingKey) {
      problems.push(`A password is stored but this server cannot decrypt it — ${ENV_VAR} is missing or has changed.`);
    }
  }
  // Disconnect really disconnects: a channel that is switched off, or that an
  // administrator disconnected, stops sending, and the waiting rows go back to
  // "recorded, not transmitted".
  if (cfg.row && !cfg.row.enabled) problems.push('The channel is switched off.');
  else if (cfg.row && !cfg.connected) problems.push('The channel is disconnected — reconnect it in Administration → Integrations.');
  return {
    ...values,
    row: cfg.row,
    state: cfg.state,
    // "Configured" means we could actually open a connection and address a
    // message. Credentials are optional: an internal relay may take none.
    configured: problems.length === 0,
    problems,
    reason: problems.join(' '),
  };
}

let cached = null; // { key, transport }

function transportKey(cfg) {
  // Deliberately excludes the password itself — it is keyed by its length so
  // a password change still rebuilds the transport without holding a copy.
  return [cfg.host, cfg.port, cfg.secure, cfg.user, String(cfg.pass || '').length, cfg.fromAddress].join('|');
}

function buildTransport(cfg) {
  // TEST SANDBOX: a fake transport that never opens a socket (utils/sandbox.js).
  if (require('./sandbox').isSandbox()) return require('./sandbox').fakeMailTransport();
  const key = transportKey(cfg);
  if (cached && cached.key === key) return cached.transport;
  if (cached && cached.transport) { try { cached.transport.close(); } catch { /* ignore */ } }
  const options = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    // A catch-all / internal relay commonly presents a self-signed cert. The
    // "None" encryption setting is the explicit opt-in for that; otherwise
    // certificate verification stays on.
    tls: cfg.allowInsecure ? { rejectUnauthorized: false } : undefined,
    // 45 s (2026-12-01): the mail server (mail.tmlink.in) takes about 16 s to answer a new connection, so the old 15 s gave up on
    // every mail just before it answered (ETIMEDOUT - Connection timeout: login invites, interview mails, announcements).
    connectionTimeout: 45000,
    greetingTimeout: 45000,
    socketTimeout: 60000,
  };
  if (cfg.user || cfg.pass) options.auth = { user: cfg.user, pass: cfg.pass };
  const transport = nodemailer.createTransport(options);
  cached = { key, transport };
  return transport;
}

// Drop the cached transport — called when Integrations saves new credentials.
function resetTransport() {
  if (cached && cached.transport) { try { cached.transport.close(); } catch { /* ignore */ } }
  cached = null;
}

// Whether a provider failure is worth another attempt. SMTP 4xx is by
// definition temporary; a socket/DNS/timeout failure is too. 5xx is the
// provider saying no, and so is an authentication failure.
const TRANSIENT_CODES = new Set(['ETIMEDOUT', 'ECONNECTION', 'ECONNRESET', 'ECONNREFUSED', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'EAI_AGAIN', 'ETLS']);
function isTransient(err) {
  if (!err) return false;
  if (err.responseCode && Number(err.responseCode) >= 500) return false;
  if (err.responseCode && Number(err.responseCode) >= 400) return true;
  if (err.code === 'EAUTH') return false;
  if (err.code === 'EENVELOPE') return false;
  if (err.code && TRANSIENT_CODES.has(err.code)) return true;
  // Unknown shape — one more try is cheaper than losing the message.
  return true;
}

// The provider's own words, trimmed to something a screen can hold. Never
// includes credentials: nodemailer's error text carries the SMTP dialogue,
// which does not echo the password.
function providerError(err) {
  if (!err) return 'Unknown error';
  const bits = [];
  if (err.code) bits.push(String(err.code));
  if (err.responseCode) bits.push(String(err.responseCode));
  const text = String(err.response || err.message || '').trim().replace(/\s+/g, ' ');
  return `${bits.length ? `${bits.join(' ')} — ` : ''}${text}`.slice(0, 500);
}

// --- Envelope --------------------------------------------------------------
// See the header comment. `senderEmail`/`senderName` come off the message row.
// `fromName` overrides the configured "Default from name" for ONE message.
// Passing '' asks for the bare address with no display name at all, which is
// what an account mail wants: it comes from the company mailbox, not from a
// person, and a display name there is just something else to get wrong.
function addressesFor(cfg, { senderEmail, senderName }, { useEmployeeFrom = true, fromName } = {}) {
  const name = fromName === undefined ? cfg.fromName : fromName;
  const service = name ? { name, address: cfg.fromAddress } : cfg.fromAddress;
  if (!useEmployeeFrom || !senderEmail) {
    return { from: service, sender: undefined, replyTo: senderEmail || undefined, envelopeFrom: cfg.fromAddress };
  }
  return {
    from: senderName ? { name: senderName, address: senderEmail } : senderEmail,
    sender: cfg.fromAddress,
    replyTo: senderEmail,
    envelopeFrom: cfg.fromAddress,
  };
}

// --- Sending ---------------------------------------------------------------
function isReservedTestAddress(to) {
  const domain = String(to || '').trim().toLowerCase().split('@').pop().replace(/[>\s]+$/, '');
  if (!domain) return false;
  if (/\.(test|example|invalid|localhost)$/.test(domain) || ['test', 'example', 'invalid', 'localhost'].includes(domain)) return true;
  return /(^|\.)example\.(com|net|org)$/.test(domain);
}

// Returns { ok, providerRef, error, transient }. Throws nothing: the worker
// and the test button both want the failure as data.
// html / attachments (optional): a report mail with tables and an Excel file (utils/eodReport.js);
// `text` stays the plain-text fallback every mail carries.
// THE MAIL SERVER'S HOURLY LIMIT (founder 2026-11-30: "illantivi raakunda chudu" - hundreds of "max emails per hour exceeded,
// message discarded" notices in the HR mailbox). The hosting allows 100 mails an hour for the whole domain; above it the server takes
// the mail, throws it away and sends a failure notice to the sender's mailbox. TeamLink keeps its own count (MAIL_HOURLY_CAP, default
// 80: the rest is for people's own mail) and never hands the server a mail over it: a bulk mail (announcements) waits for the next
// free minute; a notice that has a bell is kept for a later hour (utils/hrmsNotify.js); any other mail is reported as not sent, so it
// shows as such and nothing bounces.
// THE COUNT SURVIVES A RESTART (founder 2026-12-05): it was kept in memory only, so each of the day's many updates started it again from
// nothing and the app went well past the server's limit. It is saved in the Integration table, row 'mail-hour'.
// A quarter of the allowance is kept for mail that cannot wait (sign-in, leave decisions, new tasks): a mail marked `canWait`
// (reminders, and the alert-to-email run) is refused earlier, and whoever sends it keeps it for later.
const HOUR_MS = 3600000;
const sentAt = [];
const hourlyCap = () => Math.max(1, Number(process.env.MAIL_HOURLY_CAP) || 80);
const usedThisHour = () => { const cut = Date.now() - HOUR_MS; while (sentAt.length && sentAt[0] < cut) sentAt.shift(); return sentAt.length; };
const limitFor = (canWait) => hourlyCap() - (canWait ? Math.floor(hourlyCap() / 4) : 0);
const HOUR_STORE = 'mail-hour';
// (in the test sandbox every run starts from nothing, unless the test is about this: TEST_MAIL_HOUR=1)
const keepsHour = () => !require('./sandbox').isSandbox() || process.env.TEST_MAIL_HOUR === '1'; // eslint-disable-line global-require
let hourRead = null; // read once, before the first mail of this process
function readHour() {
  if (!hourRead) {
    hourRead = (async () => {
      if (!keepsHour()) return;
      const row = await prisma.integration.findUnique({ where: { id: HOUR_STORE } });
      const cut = Date.now() - HOUR_MS;
      sentAt.push(...(JSON.parse((row && row.values) || '{}').sentAt || []).map(Number).filter((t) => t > cut));
      sentAt.sort((a, b) => a - b);
    })().catch((e) => console.error('[mail] the hourly count could not be read:', e.message));
  }
  return hourRead;
}
let hourSaved = Promise.resolve();
function saveHour() {
  if (!keepsHour()) return;
  hourSaved = hourSaved.then(() => {
    const values = JSON.stringify({ sentAt });
    return prisma.integration.upsert({ where: { id: HOUR_STORE }, update: { values }, create: { id: HOUR_STORE, enabled: true, state: 'Internal', values } });
  }).catch((e) => console.error('[mail] the hourly count could not be saved:', e.message));
}
async function hourlySlot(wait, canWait) {
  await readHour();
  for (;;) {
    if (usedThisHour() < limitFor(canWait)) { sentAt.push(Date.now()); saveHour(); return true; }
    if (!wait) return false;
    const freeIn = Math.max(5000, sentAt[0] + HOUR_MS - Date.now() + 1000);
    await new Promise((r) => { setTimeout(r, Math.min(freeIn, 60000)); }); // eslint-disable-line no-await-in-loop
  }
}

async function sendMail({
  to, cc, subject, text, html, attachments, senderEmail, senderName, useEmployeeFrom = true, fromName, headers, waitForSlot = false, canWait = false,
}) {
  // copies: a list (or one address); the envelope carries them too, or the relay would never deliver them
  const ccList = (Array.isArray(cc) ? cc : (cc ? [cc] : [])).map((a) => String(a || '').trim()).filter(Boolean);
  const cfg = await emailConfig();
  if (!cfg.configured) return { ok: false, notConfigured: true, error: cfg.reason, transient: false };
  if (!to || !String(to).trim()) {
    return { ok: false, error: 'No recipient address on this record.', transient: false };
  }
  // RESERVED TEST DOMAINS ARE NEVER HANDED TO THE PROVIDER (RFC 2606 / 6761:
  // *.test, *.example, *.invalid, *.localhost, example.com/.net/.org). Test
  // data (ZZTEST candidates, seed rows) uses them, and a stage move kicks the
  // worker within a second — without this those rows reached the real relay.
  // (A sandbox test that CAPTURES mail - TEST_MAIL_CAPTURE, utils/sandbox.js - may use them: the fake transport never opens a socket.)
  const sandboxCapture = require('./sandbox').isSandbox() && !!process.env.TEST_MAIL_CAPTURE; // eslint-disable-line global-require
  if (isReservedTestAddress(to) && !sandboxCapture) {
    return { ok: false, error: `Reserved test domain (${String(to).trim()}) — never transmitted.`, transient: false };
  }
  // ONE PERSON, SEVERAL LOGINS ON ONE EMAIL (utils/shareDedupe.js): the same message to such an address is sent once, not once per login.
  const SD = require('./shareDedupe'); // eslint-disable-line global-require
  let dupKey = null;
  try {
    const d = await SD.checkEmail({ to, subject, text, html });
    if (d.skip) return { ok: true, deduped: true, providerRef: null, response: 'Not sent again: the same message already went to this address a moment ago (several logins share it).' };
    dupKey = d.key;
  } catch { /* the check never blocks a message */ }
  const addr = addressesFor(cfg, { senderEmail, senderName }, { useEmployeeFrom, fromName });
  if (!(await hourlySlot(waitForSlot, canWait))) {
    SD.release(dupKey);
    // HELD, NOT LOST (audit 2026-12-07: 1,816 notification mails and 26 interview mails to candidates were marked failed and never sent):
    // the hourly limit is a temporary refusal, so every queue that retries a temporary failure (candidate messages, notifications,
    // campaigns) sends it again once the hour frees up; interview invites have their own re-send (utils/interviewMeet.js).
    return { ok: false, error: `Waiting: the mail server allows ${hourlyCap()} TeamLink mails an hour and that many went in the last hour. It is sent again automatically.`, transient: true, hourlyLimit: true };
  }
  try {
    const info = await buildTransport(cfg).sendMail({
      from: addr.from,
      sender: addr.sender,
      replyTo: addr.replyTo,
      to: String(to).trim(),
      ...(ccList.length ? { cc: ccList } : {}),
      subject: subject || '(no subject)',
      text: text || '',
      ...(html ? { html } : {}),
      ...(attachments && attachments.length ? { attachments } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}), // Omni-Channel: List-Unsubscribe etc.
      envelope: { from: addr.envelopeFrom, to: ccList.length ? [String(to).trim(), ...ccList] : String(to).trim() },
    });
    // A message the provider did not accept for THIS recipient is not sent,
    // whatever else the response says.
    const accepted = (info.accepted || []).map((a) => (typeof a === 'string' ? a : a.address));
    if (!accepted.length) {
      SD.release(dupKey);
      return { ok: false, error: `The provider did not accept ${to}. ${(info.response || '').trim()}`.trim(), transient: false };
    }
    return { ok: true, providerRef: info.messageId || (info.response || '').trim() || null, response: (info.response || '').trim() };
  } catch (err) {
    SD.release(dupKey);
    return { ok: false, error: providerError(err), transient: isTransient(err) };
  }
}

// "Send test email" — proves the configuration end to end and reports the
// provider's real error when it fails.
async function verifyAndSendTest({ to, senderEmail, senderName, by }) {
  const cfg = await emailConfig();
  if (!cfg.configured) return { ok: false, notConfigured: true, error: cfg.reason };
  try {
    await buildTransport(cfg).verify();
  } catch (err) {
    return { ok: false, stage: 'connect', error: providerError(err) };
  }
  const sent = await sendMail({
    to,
    subject: 'TeamLink — SMTP test message',
    text: [
      'This is a test message from TeamLink Administration → Integrations.',
      '',
      `Triggered by: ${by || 'a TeamLink administrator'}`,
      `SMTP host: ${cfg.host}:${cfg.port} (${cfg.secure ? 'SSL/TLS' : 'STARTTLS or plain'})`,
      `Envelope sender: ${cfg.fromAddress}`,
      senderEmail ? `Header From: ${senderEmail}` : 'Header From: the configured From address',
      '',
      'If you received this, outbound email works and candidate messages will be transmitted.',
    ].join('\n'),
    senderEmail,
    senderName,
  });
  return sent.ok
    ? { ok: true, stage: 'send', providerRef: sent.providerRef, response: sent.response }
    : { ok: false, stage: 'send', error: sent.error };
}

module.exports = {
  CHANNEL,
  emailConfig,
  sendMail,
  isReservedTestAddress,
  verifyAndSendTest,
  resetTransport,
  isTransient,
  providerError,
};

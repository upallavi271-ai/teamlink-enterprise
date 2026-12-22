// ---------------------------------------------------------------------------
// THE EMPLOYEE ACCEPTS THEIR LETTER WITH A ONE-TIME CODE (2026-12-22, founder: "free option tho start cheyyi").
//
// The employee is signed in, reads the letter, presses "Accept with OTP", and a six-digit code goes to THEIR mobile (SMS) - or to their email
// when no SMS can be sent. Typing the code back accepts the letter. The letter then carries, where the employee signs:
//   "Accepted electronically by <name> on <date and time IST>, confirmed with a one-time code sent to <masked number / email>. Ref ..."
//
// WHAT THIS IS - AND IS NOT. It is a plain electronic acceptance with an audit trail (who, when, how the code was sent). It is NOT an
// Aadhaar eSign and it never says "Aadhaar" or "verified by UIDAI": the name printed is the name on the employee's HR record. The paid
// Aadhaar eSign of utils/employeeEsign.js stays as it is (offer letter) and is where Aadhaar-name signing would come from.
//
// Letters: the appointment letter and the appraisal letter (the two pay letters the employee reads in My Profile).
//
// STORAGE (no table): AppSetting rows
//   letter-accept-otp:<employeeId>:<kind>   { hash, expiresAt, attempts, fp, via, sentAt }   - the code is HASHED, expiring, attempt-counted
//   letter-accepted:<employeeId>:<kind>     { name, at, via, fp, ref, ip }                    - the acceptance
// fp = a fingerprint of the letter's wording and figures. An acceptance counts only for the letter it was given to: when HR changes the
// letter (new salary, another designation) the fingerprint differs, the old acceptance is not printed, and the employee accepts again.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
const { maskMobile, maskEmail, validEmail } = require('./messagingCore');

const KINDS = ['appointment', 'appraisal'];
const TITLES = { appointment: 'Appointment Letter', appraisal: 'Appraisal Letter' };
const OTP_MAX_ATTEMPTS = 5;
const RESEND_WAIT_S = 45;

const otpKey = (employeeId, kind) => `letter-accept-otp:${employeeId}:${kind}`;
const doneKey = (employeeId, kind) => `letter-accepted:${employeeId}:${kind}`;

async function readJson(key) {
  const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}
async function writeJson(key, obj, user) {
  const value = JSON.stringify(obj);
  const who = user ? { updatedById: user.id, updatedByName: user.name || null } : {};
  await prisma.appSetting.upsert({ where: { key }, create: { key, value, ...who }, update: { value, ...who } });
}
const dropKey = (key) => prisma.appSetting.delete({ where: { key } }).catch(() => null);

const hashOtp = (employeeId, kind, otp) => crypto.createHash('sha256').update(`${employeeId}:${kind}:${String(otp)}`).digest('hex');
const newOtp = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

// What makes this letter THIS letter: its wording, tables and annexure. Not the date, not the stamp, not the acceptance itself.
function fingerprint(model) {
  const pick = { kind: model.kind, subject: model.subject, salutation: model.salutation, to: model.to, paras: model.paras, annexure: model.annexure || null, accept: model.accept };
  return crypto.createHash('sha256').update(JSON.stringify(pick)).digest('hex');
}

// the acceptance for this exact letter, or null
async function acceptedFor(employeeId, kind, fp) {
  if (!KINDS.includes(kind)) return null;
  const rec = await readJson(doneKey(employeeId, kind));
  return rec && rec.fp === fp ? rec : null;
}

// "22 December 2026, 2:35 pm IST"
function whenText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s*(AM|PM)$/i, (m, ap) => ` ${ap.toLowerCase()}`);
  return `${day}, ${time} IST`;
}

// The small print under the employee's signature: when, how the code went, and the reference.
// via is stored as "SMS to ••••••6015" or "email s••••••@tmlink.in"; the letter says it in plain words.
function viaWords(via) {
  const sms = /^SMS to .*?(\d{4})$/.exec(String(via || ''));
  if (sms) return `SMS to the mobile ending ${sms[1]}`;
  return String(via || '').replace(/•+/g, '***');
}
function linesFor(rec) {
  return [
    `Accepted electronically on ${whenText(rec.at)}`,
    `One-time code sent by ${viaWords(rec.via)}`,
    `Ref ${rec.ref}`,
  ];
}

// The letter as the employee would read it now: { model } | { error }
async function freshModel(employee, kind, { ownFacts } = {}) {
  const HL = require('./hrLetters'); // eslint-disable-line global-require
  const made = await HL.pdfFor(employee.id, kind, {}, ownFacts);
  if (made.error) return { error: made.error };
  return { model: made.model, made };
}

// Which facts the employee's own copy is made from: the appointment letter is about the day of joining (hrLetters.ownAppointment), always.
// Once the accepted copy is filed the letter must still be the SAME letter, so this never switches to HR's current facts (a later raise
// would change the figures, the fingerprint would differ and the acceptance would read "changed").
async function factsFor(employee, kind) {
  if (kind !== 'appointment') return undefined;
  const own = await require('./hrLetters').ownAppointment(employee.id); // eslint-disable-line global-require
  return own.why ? undefined : own.facts;
}

// For the screen: what the employee can accept and where each one stands. available = { appointment: bool, appraisal: bool }
async function statusFor(employee, available) {
  const letters = [];
  for (const kind of KINDS) {
    if (!available[kind]) continue; // eslint-disable-line no-continue
    const rec = await readJson(doneKey(employee.id, kind)); // eslint-disable-line no-await-in-loop
    let state = 'open';
    let current = null;
    if (rec) {
      const m = await freshModel(employee, kind, { ownFacts: await factsFor(employee, kind) }); // eslint-disable-line no-await-in-loop
      if (m.model && fingerprint(m.model) === rec.fp) { state = 'accepted'; current = rec; } else if (m.model) state = 'changed';
    }
    letters.push({ kind, title: TITLES[kind], state, at: current ? current.at : null, via: current ? current.via : null, ref: current ? current.ref : null });
  }
  return { letters };
}

// How the code will go: SMS to the employee's own mobile when one can be sent, else email.
async function channelFor(employee, empVerify) {
  const phone = empVerify.mobileShape(employee.phone);
  if (phone.ok) {
    const sms = await empVerify.smsChannel();
    if (sms.deliverable) return { how: 'SMS', mobile: phone.digits, label: `SMS to ${maskMobile(phone.digits)}` };
  }
  const to = [employee.email, employee.personalEmail].map((x) => String(x || '').trim()).find((x) => x && validEmail(x));
  if (to) return { how: 'EMAIL', to, label: `email ${maskEmail(to)}` };
  return null;
}

// -> { sentTo, ttlMinutes } | { status, error }
async function start({ employee, kind, user }) {
  if (!KINDS.includes(kind)) return { status: 404, error: 'Unknown letter.' };
  const empVerify = require('./employeeVerification'); // eslint-disable-line global-require
  const prev = await readJson(otpKey(employee.id, kind));
  if (prev && prev.sentAt) {
    const wait = RESEND_WAIT_S - Math.floor((Date.now() - new Date(prev.sentAt).getTime()) / 1000);
    if (wait > 0) return { status: 429, error: `A code was sent a moment ago. Wait ${wait} seconds before asking for another.` };
  }
  const m = await freshModel(employee, kind, { ownFacts: await factsFor(employee, kind) });
  if (m.error) return { status: 409, error: `This letter cannot be accepted online yet: ${m.error}` };
  const way = await channelFor(employee, empVerify);
  if (!way) return { status: 409, error: 'There is no mobile number or email address on your record to send the code to. Please ask HR to add one.' };

  const otp = newOtp();
  const ttl = empVerify.OTP_TTL_MINUTES;
  const ref = `L${Date.now().toString(36).toUpperCase()}`;
  let sent;
  if (way.how === 'SMS') {
    sent = await empVerify.sendCode({ employee, otp, mobile: way.mobile, ttlMinutes: ttl, ref, kind: 'MOBILE' });
  } else {
    const co = (m.model.company && m.model.company.name) || 'TeamLink';
    const out = await require('./mailer').sendMail({ // eslint-disable-line global-require
      to: way.to,
      subject: `Your code to accept your ${TITLES[kind]} - ${co}`,
      text: [`Dear ${String(employee.name || '').split(' ')[0] || 'there'},`, '', `${otp} is your code to accept your ${TITLES[kind]}. It is valid for ${ttl} minutes. Do not share it.`, '', 'If you did not ask for this, ignore this email.', '', `HR, ${co}`].join('\n'),
      useEmployeeFrom: false, fromName: 'TeamLink HR',
    });
    sent = { ok: !!(out && out.ok), error: out && out.error };
  }
  if (!sent.ok) {
    await logAudit({ userId: user.id, action: `${TITLES[kind]} acceptance code not sent`, entity: 'Employee', entityId: employee.id, reason: `${ref} ${way.how}: ${String(sent.error || '').slice(0, 300)}` });
    return { status: 502, error: `The code could not be sent: ${sent.error || 'the provider did not accept it'}` };
  }
  await writeJson(otpKey(employee.id, kind), { hash: hashOtp(employee.id, kind, otp), expiresAt: new Date(Date.now() + ttl * 60000).toISOString(), attempts: 0, fp: fingerprint(m.model), via: way.label, sentAt: new Date().toISOString() }, user);
  await logAudit({ userId: user.id, action: `${TITLES[kind]} acceptance code sent`, entity: 'Employee', entityId: employee.id, toValue: `${ref} ${way.label}` });
  return { sentTo: way.label, ttlMinutes: ttl };
}

// -> { accepted: record } | { status, error }
async function confirm({ employee, kind, code, user, ip }) {
  if (!KINDS.includes(kind)) return { status: 404, error: 'Unknown letter.' };
  const rec = await readJson(otpKey(employee.id, kind));
  if (!rec) return { status: 400, error: 'Ask for a code first.' };
  if (new Date(rec.expiresAt).getTime() < Date.now()) return { status: 400, error: 'That code has expired. Ask for a new one.' };
  if ((rec.attempts || 0) >= OTP_MAX_ATTEMPTS) return { status: 400, error: 'Too many wrong tries. Ask for a new code.' };
  const given = String(code || '').replace(/\D/g, '');
  if (hashOtp(employee.id, kind, given) !== rec.hash) {
    const attempts = (rec.attempts || 0) + 1;
    await writeJson(otpKey(employee.id, kind), { ...rec, attempts }, user);
    const left = Math.max(0, OTP_MAX_ATTEMPTS - attempts);
    return { status: 400, error: `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` };
  }
  // the letter must still be the one the code was sent for
  const m = await freshModel(employee, kind, { ownFacts: await factsFor(employee, kind) });
  if (m.error) return { status: 409, error: m.error };
  if (fingerprint(m.model) !== rec.fp) {
    await dropKey(otpKey(employee.id, kind));
    return { status: 409, error: 'Your letter was changed while you were reading it. Please read it again and ask for a new code.' };
  }
  const at = new Date().toISOString();
  const ref = `ACC-${crypto.createHash('sha256').update(`${employee.id}:${kind}:${at}`).digest('hex').slice(0, 8).toUpperCase()}`;
  const accepted = { name: employee.name, at, via: rec.via, fp: rec.fp, ref, ip: ip || null };
  await writeJson(doneKey(employee.id, kind), accepted, user);
  await dropKey(otpKey(employee.id, kind));
  // the copy kept in the documents now carries the acceptance
  const filed = await require('./hrLetters').fileFor(employee.id, kind, user, { ownFacts: await factsFor(employee, kind) }); // eslint-disable-line global-require
  if (filed.error) {
    await dropKey(doneKey(employee.id, kind));
    return { status: 409, error: `The letter could not be filed: ${filed.error}` };
  }
  await logAudit({ userId: user.id, action: `${TITLES[kind]} accepted by the employee with a one-time code`, entity: 'Employee', entityId: employee.id, toValue: `${employee.name} (${employee.employeeCode}) · ${ref} · ${rec.via}` });
  return { accepted };
}

module.exports = { KINDS, TITLES, fingerprint, acceptedFor, linesFor, whenText, statusFor, start, confirm };

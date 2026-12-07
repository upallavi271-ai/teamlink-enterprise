// ---------------------------------------------------------------------------
// THE EMPLOYEE PROVES THEIR OWN MOBILE AND AADHAAR.
//
// HR creates the account with an email and a password. Everything else about
// the person is entered by the person, and verification belongs on that side
// of the line — HR typing somebody's Aadhaar number and ticking "verified"
// verifies nothing at all.
//
// Two things can be proved, and they are NOT the same kind of thing:
//
//   MOBILE    a six-digit code to the number. The proof is that the code came
//             back, so the code has to reach the PHONE. Sending it to their
//             email would prove they can read their email, which we already
//             knew. Without an SMS gateway this cannot be done, and this
//             module says so rather than proving something else and calling
//             it a mobile.
//
//   AADHAAR   only UIDAI, through a licensed provider, can verify an Aadhaar
//             number, and NOTHING HERE CALLS ONE (eMudhra is connected for
//             SIGNING documents, utils/emudhra.js — not for this check). What
//             happens here: the number is CHECKED offline (12 digits, never
//             leading 0 or 1, Verhoeff checksum), TeamLink's own SMS code goes
//             to the employee's phone, and the last four digits are kept. It is
//             recorded as exactly that, never as "verified" (2026-12-05: a saved
//             eSign token used to be enough to write "Verified through eMudhra"
//             although nothing had been sent to eMudhra).
//
// THE FULL AADHAAR NUMBER IS NEVER STORED. Section 29 of the Aadhaar Act and
// the UIDAI circulars forbid an unauthenticated entity retaining it. It is
// validated, used, and dropped inside one function call. Employee.verifyLast4
// exists so the confirm step has something to write without the number itself
// having to survive the round trip.
//
// THE OTP IS HASHED, expiring and attempt-counted — the same shape as
// utils/agreementSigning.js and utils/employeeAdmin.js. A plaintext OTP column
// would make the database a way to pass verification.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const prisma = require('../db');
const { maskMobile } = require('./messagingCore');

// 2026-10-28: aadhaarShape / esignProvider / maskMobile used to come from
// utils/agreementSigning.js. That module stopped exporting them, so "Send the
// code" crashed ("maskMobile is not a function" -> "Something went wrong").
// The Verhoeff check lives here now — this is its only user.
const D_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
function verhoeff(num) {
  let c = 0;
  String(num).split('').reverse().forEach((ch, i) => { c = D_TABLE[c][P_TABLE[i % 8][Number(ch)]]; });
  return c === 0;
}
// Twelve digits, never starting 0 or 1, Verhoeff checksum.
function aadhaarShape(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.length !== 12) return { ok: false, error: 'An Aadhaar number is 12 digits.' };
  if (/^[01]/.test(d)) return { ok: false, error: 'An Aadhaar number does not begin with 0 or 1.' };
  if (!verhoeff(d)) return { ok: false, error: 'That Aadhaar number fails its checksum — please re-enter it.' };
  return { ok: true, last4: d.slice(-4) };
}
// What the Aadhaar box shows as filled: the last four digits on record. An old record that still holds a full number in the
// retired column (the pre-October form) is shown the same way — its last four only, never the number.
function aadhaarOnFile(employee) {
  if (employee.aadhaarLast4) return employee.aadhaarLast4;
  const digits = String(employee.aadhaarNumber || '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

const AADHAAR_CHECK_NOTE = 'Checked only — the number has a valid 12-digit Aadhaar format and your mobile was confirmed by a '
  + 'one-time code from TeamLink. This is NOT a UIDAI (Aadhaar) verification: no Aadhaar verification provider is connected.';

// 5 minutes (founder 2026-12-05): the approved DLT OTP text says "valid for 5 minutes", so the code must expire when it says.
const OTP_TTL_MINUTES = 5;
const OTP_MAX_ATTEMPTS = 5;
// EMERGENCY (founder 2026-12-05): the emergency contact's number, proved by a code sent to THAT number. It records only the proof -
// the number itself reaches the record the usual way (the profile form and HR's review).
const KINDS = ['MOBILE', 'AADHAAR', 'EMERGENCY'];

function hashOtp(otp, salt) {
  return crypto.createHash('sha256').update(`${salt}:${String(otp)}`).digest('hex');
}
function newOtp() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

// An Indian mobile: ten digits, first one 6-9. A leading 0 or +91 is accepted
// and stripped, because people type both.
function mobileShape(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length !== 10) return { ok: false, error: 'A mobile number is 10 digits.' };
  if (!/^[6-9]/.test(d)) return { ok: false, error: 'An Indian mobile number starts with 6, 7, 8 or 9.' };
  return { ok: true, digits: d };
}

// ---------------------------------------------------------------------------
// CAN WE ACTUALLY SEND AN SMS? (fixed 2026-10-28)
//
// The answer comes from the SAME place every other SMS in the app uses
// (channels/index.js: the SMS providers in order — the paid gateway of
// Administration → Integrations → SMS Gateway, or an Android phone), so a
// gateway that sends the Test SMS is the gateway the OTP goes through.
// Before, this read two labels the SMS form never saves ("Provider",
// "API key"), so it said "No SMS gateway is configured" even when SMS Push
// Platform was connected — and nothing here ever sent.
//
// configured  = an SMS provider is ready;  deliverable = an OTP can go on it
// (MSG91 and SMS Push Platform deliver only a DLT-approved OTP template).
// ---------------------------------------------------------------------------
const GATEWAY_SCREEN = 'Administration → Integrations → SMS Gateway';
async function smsChannel() {
  try {
    const channels = require('../channels'); // eslint-disable-line global-require
    const st = await channels.status('SMS');
    if (!st.configured) {
      return {
        configured: false, provider: null, deliverable: false,
        reason: `No SMS gateway is ready to send — ${String(st.reason || 'not set up').replace(/[.s]+$/, '')}. Set it up under ${GATEWAY_SCREEN}.`,
      };
    }
    const provider = st.providerLabel || st.via || null;
    if (st.provider === 'sms.gateway') {
      const g = await require('./smsGateway').smsConfig(); // eslint-disable-line global-require
      if (['SMSGW', 'MSG91'].includes(g.provider) && !g.templates.otp) {
        const field = g.provider === 'SMSGW' ? '"SMS Push Platform: DLT Template ID — OTP"' : '"DLT template ID — OTP"';
        return {
          configured: true, provider, deliverable: false, missing: 'otpTemplate',
          reason: `${g.providerLabel} is connected, but its OTP DLT Template ID is empty, and Indian operators deliver only an approved template. Add it under ${GATEWAY_SCREEN} (${field}).`,
        };
      }
    }
    return { configured: true, provider, deliverable: true, reason: null };
  } catch {
    return { configured: false, provider: null, deliverable: false, reason: 'The SMS channel could not be read.' };
  }
}

// ---------------------------------------------------------------------------
// DELIVER THE CODE through the app's one SMS door (utils/messaging.js, the
// same send as the agreement-signing OTP). Accepted by the provider is the
// only success: a refusal, a missing setting or an unreadable answer comes
// back as { ok: false, error } in the provider's own words.
// ref = a correlation id for the server log and the screen; the code, the
// number and every credential stay out of the log.
// ---------------------------------------------------------------------------
async function sendCode({ employee, otp, mobile, ttlMinutes, ref, kind }) {
  const sms = require('./smsGateway'); // eslint-disable-line global-require
  const messaging = require('./messaging'); // eslint-disable-line global-require
  const cfg = await sms.smsConfig().catch(() => null);
  const fallback = `${otp} is your TeamLink verification code. It is valid for ${ttlMinutes} minutes. Do not share it.`;
  const text = sms.otpText(cfg, otp, ttlMinutes, fallback);
  const r = await messaging.send('SMS', {
    to: mobile, kind: 'otp', text, vars: [otp, ttlMinutes],
    templateId: (cfg && cfg.templates && cfg.templates.otp) || undefined, // this code is the one the OTP DLT template was registered for
    meta: { audience: 'employee', personId: employee.id, personName: employee.name, purpose: kind === 'EMERGENCY' ? 'Emergency contact verification OTP' : 'Mobile verification OTP', module: 'HRMS', masked: true }, // no sender: an OTP never spends a person's message credits
  });
  console.info(`[verify-otp ${ref}] provider=${r.provider || '-'} outcome=${r.outcome}${r.providerRef ? ` providerRef=${r.providerRef}` : ''}${r.errorCode ? ` code=${r.errorCode}` : ''}${r.ok ? '' : ` error="${String(r.error || '').slice(0, 200)}"`}`);
  return r;
}

// THE EXACT NUMBER THAT WAS PROVED (2026-12-02). The masked copy on the record keeps only the last four digits, so it cannot
// tell a changed number from the proved one. A hash of the full ten digits can, and stores nothing readable.
function mobileHash(employeeId, digits) {
  return crypto.createHash('sha256').update(`${employeeId}:mobile:${digits}`).digest('hex');
}
// Is THIS number (typed in the form, or on file) the one that was proved? Numbers proved before the hash existed
// fall back to the masked copy (last four digits) — the best that record can say.
function mobileVerifiedFor(employee, rawPhone) {
  if (!employee || !employee.mobileVerifiedAt) return false;
  const shape = mobileShape(rawPhone);
  if (!shape.ok) return false;
  if (employee.mobileVerifiedHash) return employee.mobileVerifiedHash === mobileHash(employee.id, shape.digits);
  return !!employee.mobileVerified && maskMobile(shape.digits) === employee.mobileVerified;
}

function emergencyHash(employeeId, digits) {
  return crypto.createHash('sha256').update(`${employeeId}:emergency:${digits}`).digest('hex');
}
// Is THIS number (typed in the form, or on file) the emergency number that was proved? Change one digit and it is not.
function emergencyVerifiedFor(employee, rawPhone) {
  if (!employee || !employee.emergencyVerifiedAt || !employee.emergencyVerifiedHash) return false;
  const shape = mobileShape(rawPhone);
  return shape.ok && employee.emergencyVerifiedHash === emergencyHash(employee.id, shape.digits);
}
// An emergency contact is somebody else: the employee's own number does not count.
function isOwnNumber(employee, rawPhone) {
  const a = mobileShape(rawPhone);
  const b = mobileShape(employee && employee.phone);
  return a.ok && b.ok && a.digits === b.digits;
}
const OWN_NUMBER = 'This is your own number. An emergency contact needs somebody else’s number.';

// THE AADHAAR CHECK AS HR AND THE SUPER ADMIN SEE IT (founder 2026-12-07: "super admin ki and hr ki kanipinchadamledhu ... verified kadha ani
// teliyadam ledhu"). Worked out from the record; no number and no secret in it.
//   verified   marked verified (aadhaarVerifiedAt): nothing in TeamLink sets this any more, so the mark is from an older version
//   checked    the employee's OTP check: a valid 12-digit format + a code to their phone (AADHAAR_CHECK_NOTE); at = when, from the audit
//   unchecked  last four digits on file, no check done for them (HR typed them, or they came before the check)
//   none       nothing on file
// waiting: a code for the Aadhaar box is out right now.
function aadhaarCheckOf(employee, { checkedAt = null, now = new Date() } = {}) {
  const last4 = aadhaarOnFile(employee);
  let state = 'none';
  if (last4 && employee.aadhaarVerifiedAt) state = 'verified';
  else if (last4 && employee.aadhaarVerifyNote) state = 'checked';
  else if (last4) state = 'unchecked';
  const waiting = employee.verifyKind === 'AADHAAR' && !!employee.verifyOtpExpiresAt && new Date(employee.verifyOtpExpiresAt) > now;
  return { state, at: state === 'verified' ? employee.aadhaarVerifiedAt : (state === 'checked' ? checkedAt : null), waiting };
}
// the audit line a finished OTP check writes (routes/employees.js /me/verify/confirm)
const AADHAAR_CHECKED_ACTION = 'AADHAAR verified (offline check only)';

// What the screen needs to render the panel. No secrets in it.
function verificationState(employee) {
  const pending = !!(employee.verifyKind && employee.verifyOtpExpiresAt
    && employee.verifyOtpExpiresAt > new Date());
  return {
    mobile: {
      verified: !!employee.mobileVerifiedAt,
      // verified AND still the number on file — a changed number is not verified until it is proved again
      currentVerified: mobileVerifiedFor(employee, employee.phone),
      number: employee.mobileVerified || null,
      at: employee.mobileVerifiedAt || null,
    },
    emergency: {
      currentVerified: emergencyVerifiedFor(employee, employee.emergencyContactPhone),
      at: employee.emergencyVerifiedAt || null,
    },
    aadhaar: {
      verified: !!employee.aadhaarVerifiedAt,
      last4: aadhaarOnFile(employee),
      at: employee.aadhaarVerifiedAt || null,
      reference: employee.aadhaarVerifyRef || null,
      note: employee.aadhaarVerifyNote || null,
    },
    pending: pending
      ? {
        kind: employee.verifyKind,
        sentTo: maskMobile(employee.verifyTarget),
        expiresAt: employee.verifyOtpExpiresAt,
        attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - (employee.verifyOtpAttempts || 0)),
      }
      : null,
  };
}

// ---------------------------------------------------------------------------
// START. Returns the OTP to the CALLER so the route can deliver it over
// whichever channel is real. This module never sends, and never returns the
// code to the browser.
// ---------------------------------------------------------------------------
async function startVerification(employee, { kind, mobile, aadhaar }) {
  if (!KINDS.includes(kind)) return { error: 'Choose mobile, emergency contact or Aadhaar verification.' };

  let last4 = null;
  if (kind === 'AADHAAR') {
    const shape = aadhaarShape(aadhaar);
    if (!shape.ok) return { error: shape.error };
    last4 = shape.last4;
    // The number itself goes no further than this function: nothing below
    // writes it, and it is not returned.
  }

  // Every path needs a phone: the code is TeamLink's own SMS to it. (It is not
  // the OTP UIDAI would send to the Aadhaar-linked number.)
  const shape = mobileShape(mobile || (kind === 'EMERGENCY' ? employee.emergencyContactPhone : employee.phone));
  if (!shape.ok) return { error: shape.error };
  if (kind === 'EMERGENCY' && isOwnNumber(employee, shape.digits)) return { error: OWN_NUMBER };

  const otp = newOtp();
  await prisma.employee.update({
    where: { id: employee.id },
    data: {
      verifyKind: kind,
      verifyTarget: shape.digits,
      verifyLast4: last4,
      verifyOtpHash: hashOtp(otp, employee.id),
      verifyOtpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60000),
      verifyOtpAttempts: 0,
    },
  });

  const sms = await smsChannel();
  return {
    otp, // for the route to deliver — never for the browser
    kind,
    mobile: shape.digits,
    masked: maskMobile(shape.digits),
    ttlMinutes: OTP_TTL_MINUTES,
    sms,
  };
}

// ---------------------------------------------------------------------------
// CONFIRM.
// ---------------------------------------------------------------------------
async function confirmVerification(employee, { otp }) {
  if (!employee.verifyKind || !employee.verifyOtpHash) {
    return { error: 'Start the verification first — there is no code outstanding.' };
  }
  if (!employee.verifyOtpExpiresAt || employee.verifyOtpExpiresAt < new Date()) {
    return { error: 'That code has expired. Send a new one.' };
  }
  if ((employee.verifyOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    return { error: 'Too many attempts. Send a new code.' };
  }

  const given = String(otp || '').replace(/\D/g, '');
  if (hashOtp(given, employee.id) !== employee.verifyOtpHash) {
    const attempts = (employee.verifyOtpAttempts || 0) + 1;
    await prisma.employee.update({
      where: { id: employee.id },
      data: { verifyOtpAttempts: attempts },
    });
    const left = Math.max(0, OTP_MAX_ATTEMPTS - attempts);
    return { error: `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` };
  }

  // Correct. What gets RECORDED depends on what was actually proved.
  const clear = {
    verifyKind: null,
    verifyTarget: null,
    verifyLast4: null,
    verifyOtpHash: null,
    verifyOtpExpiresAt: null,
    verifyOtpAttempts: 0,
  };

  if (employee.verifyKind === 'EMERGENCY') {
    const updated = await prisma.employee.update({
      where: { id: employee.id },
      // only the proof is written: the number, the name and the relation go through the profile form as before
      data: { ...clear, emergencyVerifiedAt: new Date(), emergencyVerifiedHash: emergencyHash(employee.id, employee.verifyTarget) },
    });
    return { employee: updated, kind: 'EMERGENCY', verified: true, note: null };
  }

  if (employee.verifyKind === 'MOBILE') {
    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: {
        ...clear,
        mobileVerified: maskMobile(employee.verifyTarget),
        mobileVerifiedAt: new Date(),
        mobileVerifiedHash: mobileHash(employee.id, employee.verifyTarget),
        // The proved number becomes the number on file. Verifying one and
        // storing another would make the tick meaningless.
        phone: employee.verifyTarget,
      },
    });
    return { employee: updated, kind: 'MOBILE', verified: true, note: null };
  }

  // AADHAAR. AN UNVERIFIED IDENTITY IS NEVER RECORDED AS VERIFIED. What
  // actually happened is a checksum test plus a mobile OTP — so that is what is
  // written down. A record already marked verified for the same last four
  // digits is left as it is; a different number never inherits that mark.
  const sameAsVerified = !!employee.aadhaarVerifiedAt && employee.aadhaarLast4 === employee.verifyLast4;

  const updated = await prisma.employee.update({
    where: { id: employee.id },
    data: {
      ...clear,
      aadhaarLast4: employee.verifyLast4,
      ...(sameAsVerified ? {} : { aadhaarVerifiedAt: null, aadhaarVerifyRef: null, aadhaarVerifyNote: AADHAAR_CHECK_NOTE }),
      // The mobile WAS genuinely proved on the way through, so record that.
      mobileVerified: maskMobile(employee.verifyTarget),
      mobileVerifiedAt: new Date(),
      mobileVerifiedHash: mobileHash(employee.id, employee.verifyTarget),
      phone: employee.verifyTarget,
    },
  });
  return {
    employee: updated, kind: 'AADHAAR', verified: sameAsVerified, note: updated.aadhaarVerifyNote,
  };
}

// Seconds before another code may be sent (one a minute), 0 = now.
const OTP_RESEND_COOLDOWN_S = 60;
function resendWait(employee) {
  if (!employee.verifyOtpExpiresAt || !employee.verifyOtpHash) return 0;
  const issued = new Date(employee.verifyOtpExpiresAt).getTime() - OTP_TTL_MINUTES * 60000;
  return Math.max(0, Math.ceil((issued + OTP_RESEND_COOLDOWN_S * 1000 - Date.now()) / 1000));
}

// A code that did not leave is not outstanding.
async function clearPending(employeeId) {
  await prisma.employee.update({
    where: { id: employeeId },
    data: { verifyKind: null, verifyTarget: null, verifyLast4: null, verifyOtpHash: null, verifyOtpExpiresAt: null, verifyOtpAttempts: 0 },
  });
}

module.exports = {
  sendCode,
  resendWait,
  clearPending,
  OTP_RESEND_COOLDOWN_S,
  aadhaarShape,
  aadhaarOnFile,
  aadhaarCheckOf,
  AADHAAR_CHECKED_ACTION,
  OTP_TTL_MINUTES,
  OTP_MAX_ATTEMPTS,
  KINDS,
  mobileShape,
  mobileHash,
  mobileVerifiedFor,
  emergencyVerifiedFor,
  isOwnNumber,
  OWN_NUMBER,
  smsChannel,
  verificationState,
  startVerification,
  confirmVerification,
};

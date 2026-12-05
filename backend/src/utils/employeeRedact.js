// ---------------------------------------------------------------------------
// EMPLOYEE FIELD VISIBILITY (security fix 2026-10-13) - THE one place.
//
// Who sees the sensitive columns of an Employee row:
//
//   FULL     Super Admin, Admin, HR desk (HRMS role HR = SET.HR_DESK), and the
//            employee looking at their OWN record.
//   PAYROLL  Accountant: bank, PAN, UAN / PF / ESI and CTC in full; the personal
//            fields (DOB, address, emergency contact) hidden, Aadhaar masked.
//   MASKED   TL (own team), STL, Manager, Assistant Manager and every other
//            login that may open the employee list: ID numbers show the last
//            four characters only (XXXX1234), DOB shows day + month, address
//            shows the city only, emergency contact and CTC / salary are hidden.
//   HIDDEN   everyone else (Recruiter, BDE, BDE TL, ...): all of it removed.
//
// redactDeep() walks any JSON that is about to leave the server, finds the
// objects that look like an Employee row, and applies the level. routes/
// employees.js installs it on the whole router (res.json wrapper), and the
// file exports (list export, per-record sheet) use redactRow() / levelFor()
// directly, so the web screen, the CSV / XLSX / PDF files and the AI assistant
// can never disagree.
// ---------------------------------------------------------------------------
const FULL = 'FULL';
const PAYROLL = 'PAYROLL';
const MASKED = 'MASKED';
const HIDDEN = 'HIDDEN';

const FULL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR'];
const MASK_ROLES = ['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'];

const BANK_KEYS = ['bankAccountNumber', 'ifscCode'];
const ID_KEYS = ['panNumber', 'uanNumber', 'pfNumber', 'esiNumber'];
const AADHAAR_KEYS = ['aadhaarNumber', 'aadhaarLast4'];
const ADDRESS_KEYS = ['address', 'addressLine1', 'addressLine2', 'district', 'postalCode', 'state',
  // the PERMANENT address (2026-12-02) is kept from everyone the current one is kept from
  'permAddressLine1', 'permAddressLine2', 'permCity', 'permDistrict', 'permState', 'permCountry', 'permPostalCode'];
const EMERGENCY_KEYS = ['emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelation'];
const SALARY_KEYS = ['salaryStructure', 'salaryVersions', 'ctc', 'annualCtc', 'monthlyCtc', 'grossSalary', 'monthlyGross', 'currentCtc', 'netSalary'];
const SECRET_KEYS = ['biometricPin', 'verifyOtpHash', 'verifyTarget', 'verifyLast4', 'aadhaarVerifyRef', 'mobileVerifiedHash', 'emergencyVerifiedHash'];
// field names (audit / pending-change rows) whose from / to values must be masked.
const SENSITIVE_FIELD_NAMES = new Set([...BANK_KEYS, ...ID_KEYS, ...AADHAAR_KEYS, ...ADDRESS_KEYS, ...EMERGENCY_KEYS, 'dateOfBirth', 'bankName', 'ctc', 'salary']);

const rolesOf = (user) => {
  if (!user) return [];
  let hr = []; let ac = [];
  try {
    const { rolesFor } = require('./permissions'); // eslint-disable-line global-require
    hr = rolesFor(user, 'hrms') || [];
    ac = rolesFor(user, 'accounts') || [];
  } catch { /* fall back to the stored names */ }
  return [...new Set([user.role, user.hrmsRole, user.accountsRole, ...hr, ...ac].filter(Boolean))];
};

// Level for the person asking. `viewer` is req.user (resolved identity).
function levelFor(viewer) {
  if (!viewer) return HIDDEN;
  const roles = rolesOf(viewer);
  const hrms = (() => { try { return require('./permissions').rolesFor(viewer, 'hrms') || []; } catch { return []; } })(); // eslint-disable-line global-require
  // SA / Admin hold FULL through any product; HR only through the HRMS role.
  if (['SUPER_ADMIN', 'ADMIN'].some((r) => roles.includes(r) && (r === viewer.role || hrms.includes(r)))) return FULL;
  if (hrms.includes('HR') || viewer.hrmsRole === 'HR') return FULL;
  if (roles.includes('ACCOUNTANT')) return PAYROLL;
  if (roles.some((r) => MASK_ROLES.includes(r)) || (viewer.caps && viewer.caps.hrmsManage)) return MASKED;
  return HIDDEN;
}

const lastN = (v, n = 4) => {
  const s = String(v == null ? '' : v).replace(/\s+/g, '');
  if (!s) return v;
  return `XXXX${s.slice(-n)}`;
};

function dayMonth(v) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getUTCDate()).padStart(2, '0')} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}`;
}

// Redact ONE employee-like object in place-copy. Returns a new object.
function redactRow(row, level, { own = false } = {}) {
  if (!row || typeof row !== 'object' || own || level === FULL) return row;
  const out = { ...row };
  const has = (k) => Object.prototype.hasOwnProperty.call(out, k);
  const payroll = level === PAYROLL;
  const masked = level === MASKED;
  const hidden = level === HIDDEN;
  const cut = (keys) => keys.forEach((k) => { if (has(k)) out[k] = null; });
  const mask = (keys) => keys.forEach((k) => { if (has(k) && out[k]) out[k] = lastN(out[k]); });

  SECRET_KEYS.forEach((k) => { if (has(k)) delete out[k]; });
  if (hidden) { cut([...BANK_KEYS, ...ID_KEYS, ...AADHAAR_KEYS, ...ADDRESS_KEYS, ...EMERGENCY_KEYS, 'bankName', 'dateOfBirth', 'addressType']); SALARY_KEYS.forEach((k) => { if (has(k)) delete out[k]; }); }
  if (masked) {
    mask([...BANK_KEYS, ...ID_KEYS, ...AADHAAR_KEYS]);
    cut([...ADDRESS_KEYS, ...EMERGENCY_KEYS, 'addressType']);
    if (has('dateOfBirth')) { out.dateOfBirthDayMonth = dayMonth(out.dateOfBirth); out.dateOfBirth = null; }
    SALARY_KEYS.forEach((k) => { if (has(k)) delete out[k]; });
  }
  if (payroll) {
    mask(AADHAAR_KEYS);
    cut([...ADDRESS_KEYS, ...EMERGENCY_KEYS, 'dateOfBirth', 'addressType']);
  }
  out.fieldAccess = hidden ? 'hidden' : (payroll ? 'payroll' : 'masked');
  return out;
}

const looksLikeEmployee = (o) => o && typeof o === 'object' && !Array.isArray(o) && (
  'employeeCode' in o
  && ['bankAccountNumber', 'ifscCode', 'panNumber', 'uanNumber', 'pfNumber', 'esiNumber', 'dateOfBirth', 'aadhaarLast4', 'aadhaarNumber', 'emergencyContactName', 'address', 'addressLine1', 'salaryStructure', 'biometricPin'].some((k) => k in o)
);

const isOwn = (o, viewer) => !!(viewer && (
  (o.userId && o.userId === viewer.id) || (o.user && o.user.id === viewer.id) || (viewer.employeeId && o.id === viewer.employeeId)
));

// audit / pending-change rows {field, from, to} or {field, fromValue, toValue}
function redactChangeRow(o, level) {
  if (level === FULL || !o || typeof o.field !== 'string' || !SENSITIVE_FIELD_NAMES.has(o.field)) return o;
  const out = { ...o };
  const f = (v) => (v == null || v === '' ? v : (level === MASKED && /number|ifsc|pan|uan|pf|esi|aadhaar/i.test(o.field) ? lastN(v) : '(hidden)'));
  ['from', 'to', 'fromValue', 'toValue', 'oldValue', 'newValue'].forEach((k) => { if (k in out) out[k] = f(out[k]); });
  return out;
}

// Walk any JSON-able value and redact employee-like objects. Cycles are not expected (JSON).
// `ownCtx`: inside the viewer's OWN employee record - its change rows (what they submitted: pendingChanges, sentBack) are
// theirs too and stay readable (founder 2026-10-30: after Submit an employee saw "(hidden)" for their own phone, bank,
// address ... and could not tell what they had filled)
function redactDeep(value, viewer, level = levelFor(viewer), depth = 0, ownCtx = false) {
  if (level === FULL || value == null || typeof value !== 'object' || depth > 12) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, viewer, level, depth + 1, ownCtx));
  let obj = value;
  let own = ownCtx;
  if (looksLikeEmployee(obj)) { own = isOwn(obj, viewer); obj = redactRow(obj, level, { own }); } else if (typeof obj.field === 'string' && !ownCtx) obj = redactChangeRow(obj, level);
  const out = {};
  Object.keys(obj).forEach((k) => { out[k] = redactDeep(obj[k], viewer, level, depth + 1, own); });
  return out;
}

// Express middleware: every JSON answer of this router is redacted for the caller.
function redactMiddleware(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    try {
      const viewer = req.user;
      if (viewer) body = redactDeep(body, viewer);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[employeeRedact] failed, answering with nothing sensitive:', e && e.message);
      body = { error: 'Could not prepare this record.' };
    }
    return json(body);
  };
  next();
}

// ---------------------------------------------------------------------------
// BANK AND ID NUMBERS IN EVERY ANSWER (2026-12-05).
//
// Many lists - attendance, punches, corrections, leave, resignations, help desk, projects, the Employee Services records ... - carry the
// person's whole record beside each row. The hiding above is switched on for the employee screens only, so a Team Lead, STL or Manager
// received their people's full account and ID numbers in those lists.
//
// numbersGuard (index.js, every /api answer) closes that. It touches ONLY the bank and ID numbers (and the same numbers inside a change
// that is waiting for HR) on ANOTHER person's record, by the same levels as above; names, addresses, dates of birth and every other field
// of those lists stay as they were. Own record and Super Admin / Admin / HR: untouched. A route that is added tomorrow is covered too.
// ---------------------------------------------------------------------------
const NUMBER_KEYS = [...BANK_KEYS, ...ID_KEYS, ...AADHAAR_KEYS];
const CHECK_KEYS = ['verifyOtpHash', 'verifyTarget', 'verifyLast4', 'aadhaarVerifyRef']; // what an OTP check in progress holds
const GUARDED = [...NUMBER_KEYS, ...CHECK_KEYS, 'bankName', 'pendingChanges'];

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const carriesNumbers = (o) => has(o, 'employeeCode') && GUARDED.some((k) => has(o, k));

// What happens to one field at this level: 'keep' | 'last4' | 'hide'
function ruleFor(field, level) {
  if (level === PAYROLL) return AADHAAR_KEYS.includes(field) ? 'last4' : 'keep'; // the payroll desk pays into these accounts
  if (level === MASKED) return NUMBER_KEYS.includes(field) ? 'last4' : 'keep';
  return NUMBER_KEYS.includes(field) || field === 'bankName' ? 'hide' : 'keep';
}

// A waiting change ([{field, from, to}], or the same as the JSON text stored on the record)
function guardWaiting(value, level) {
  let list = value;
  if (typeof value === 'string') { try { list = JSON.parse(value); } catch { return '[]'; } }
  if (!Array.isArray(list)) return value;
  let changed = false;
  const out = list.map((c) => {
    const rule = c && typeof c.field === 'string' ? ruleFor(c.field, level) : 'keep';
    if (rule === 'keep') return c;
    const f = (v) => (v == null || v === '' ? v : (rule === 'last4' ? lastN(v) : '(hidden)'));
    const next = { ...c, from: f(c.from), to: f(c.to) };
    if (next.from !== c.from || next.to !== c.to) changed = true;
    return next;
  });
  if (!changed) return value;
  return typeof value === 'string' ? JSON.stringify(out) : out;
}

function guardRow(row, level) {
  let out = row;
  const set = (k, v) => { if (out === row) out = { ...row }; out[k] = v; };
  CHECK_KEYS.forEach((k) => { if (has(row, k) && row[k] != null) set(k, null); });
  [...NUMBER_KEYS, 'bankName'].forEach((k) => {
    if (!has(row, k) || !row[k]) return;
    const rule = ruleFor(k, level);
    if (rule === 'hide') set(k, null);
    else if (rule === 'last4' && lastN(row[k]) !== row[k]) set(k, lastN(row[k]));
  });
  if (row.pendingChanges) { const next = guardWaiting(row.pendingChanges, level); if (next !== row.pendingChanges) set('pendingChanges', next); }
  return out;
}

// Copies only what it changes, so a long list costs one walk and no second copy of itself.
function guardNumbers(value, viewer, level = levelFor(viewer), depth = 0) {
  if (level === FULL || value == null || typeof value !== 'object' || depth > 20) return value;
  if (Array.isArray(value)) {
    let out = value;
    for (let i = 0; i < value.length; i += 1) {
      const v = value[i];
      if (v === null || typeof v !== 'object') continue; // eslint-disable-line no-continue
      const next = guardNumbers(v, viewer, level, depth + 1);
      if (next !== v) { if (out === value) out = value.slice(); out[i] = next; }
    }
    return out;
  }
  if (typeof value.toJSON === 'function' || Buffer.isBuffer(value)) return value; // dates, decimals
  let out = carriesNumbers(value) && !isOwn(value, viewer) ? guardRow(value, level) : value;
  for (const k in out) { // eslint-disable-line guard-for-in, no-restricted-syntax -- plain answer objects; this runs on every list
    const v = out[k];
    if (v === null || typeof v !== 'object') continue; // eslint-disable-line no-continue
    const next = guardNumbers(v, viewer, level, depth + 1);
    if (next !== v) { if (out === value) out = { ...value }; out[k] = next; }
  }
  return out;
}

// Mounted before every router, so it is the LAST to see an answer; req.user is read when the answer is sent (sign-in has run by then).
function numbersGuard(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    let safe = body;
    try {
      if (req.user) safe = guardNumbers(body, req.user);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[employeeRedact] failed, answering with nothing sensitive:', e && e.message);
      safe = { error: 'Could not prepare this answer.' };
    }
    return json(safe);
  };
  next();
}

// ---------------------------------------------------------------------------
// WHAT AN EDIT MAY WRITE (2026-12-05, routes/employees.js PUT /:id).
// ---------------------------------------------------------------------------
const BANK_EDIT_KEYS = ['bankName', 'bankAccountNumber', 'ifscCode'];
const BANK_EDIT_REFUSAL = 'Only HR, an Admin or the Super Admin can change bank details. The employee can change them from My Employee Profile, for HR to approve.';
// Bank details of an employee record are changed by the HR desk only.
const mayChangeBank = (user) => !!user && (require('./exitDate').isHrDesk(user) || !!user.hrSuper); // eslint-disable-line global-require

// Cleans `data` (what the edit form sent) against the record, for THIS editor. -> a refusal in words, or null.
//   * The form sends back every field it showed. A number this editor saw masked ("XXXX1234"), or a field they saw empty because it is
//     hidden from them, is never written over the real value; something new that they typed is.
//   * Bank details: only the HR desk may change them. Sending back what was shown is not a change.
function screenEdit(data, existing, user) {
  const level = levelFor(user);
  const shown = redactRow(existing, level, { own: isOwn(existing, user) });
  const text = (v) => String(v == null ? '' : v).trim();
  const asShown = (k) => text(data[k]) === text(shown[k]);
  if (!mayChangeBank(user)) {
    if (BANK_EDIT_KEYS.some((k) => data[k] !== undefined && !asShown(k) && text(data[k]) !== text(existing[k]))) return BANK_EDIT_REFUSAL;
    BANK_EDIT_KEYS.forEach((k) => { delete data[k]; });
  }
  if (level !== FULL) Object.keys(data).forEach((k) => { if (has(existing, k) && shown[k] !== existing[k] && asShown(k)) delete data[k]; });
  return null;
}

module.exports = { FULL, PAYROLL, MASKED, HIDDEN, levelFor, redactRow, redactDeep, redactMiddleware, guardNumbers, numbersGuard, screenEdit, mayChangeBank, isOwn, lastN, dayMonth, SENSITIVE_FIELD_NAMES };

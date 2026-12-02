// ---------------------------------------------------------------------------
// THE TWO ADDRESSES (founder, 2026-12-02: "current address and permanent address renduu mandatory ga fill cheyali").
//
// Every employee has a CURRENT address and a PERMANENT address, and the employee must fill BOTH on their own profile.
//   current    = the original Employee columns (addressLine1 ... postalCode)  — unchanged, so letters, payslips, exports
//                and HR screens that already read them keep working
//   permanent  = permAddressLine1 ... permPostalCode (added 2026-12-02)
//
// What is mandatory: line 1, city / town, state, country and postal code, for each of the two. Line 2 and district stay
// optional (many addresses have neither). A column HR has paused in Manage Fields is off the form, so it is not asked for.
// The same rule is used by PUT /me (the server is what refuses) and by the page (it tells the person before they press Submit).
// ---------------------------------------------------------------------------

const KEYS = ['line1', 'line2', 'city', 'district', 'state', 'country', 'postal'];
const CURRENT = {
  line1: 'addressLine1', line2: 'addressLine2', city: 'city', district: 'district', state: 'state', country: 'country', postal: 'postalCode',
};
const PERMANENT = {
  line1: 'permAddressLine1', line2: 'permAddressLine2', city: 'permCity', district: 'permDistrict', state: 'permState', country: 'permCountry', postal: 'permPostalCode',
};
const REQUIRED = ['line1', 'city', 'state', 'country', 'postal'];
const LABEL = {
  line1: 'Address line 1', line2: 'Address line 2', city: 'City / Town', district: 'District', state: 'State / Province', country: 'Country', postal: 'Postal code',
};
const SETS = [
  { name: 'Current address', cols: CURRENT },
  { name: 'Permanent address', cols: PERMANENT },
];
const PERMANENT_COLS = KEYS.map((k) => PERMANENT[k]);
const ALL_COLS = [...KEYS.map((k) => CURRENT[k]), ...PERMANENT_COLS];
// The columns that are mandatory (line 1, city, state, country, postal code of each address).
const REQUIRED_COLS = new Set(SETS.flatMap(({ cols }) => REQUIRED.map((k) => cols[k])));

const text = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const isIndia = (country) => ['india', 'in', 'bharat', 'republic of india'].includes(text(country).toLowerCase());

// An Indian PIN is six digits and never starts with 0. Anywhere else: 3-10 letters, digits, spaces or hyphens.
function postalFault(postal, country) {
  const p = text(postal);
  if (!p) return null;
  if (isIndia(country)) return /^[1-9]\d{5}$/.test(p) ? null : 'must be a 6-digit PIN code';
  return /^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(p) ? null : 'does not look like a postal code';
}

// `values` holds the 14 address columns (any missing one counts as empty). `paused` = a Set of columns off the form.
// Returns [{ set, col, key, label, problem }] — empty when both addresses are complete.
function addressProblems(values, paused = new Set()) {
  const out = [];
  const v = values || {};
  SETS.forEach(({ name, cols }) => {
    REQUIRED.forEach((k) => {
      const col = cols[k];
      if (paused.has(col)) return;
      if (!text(v[col])) out.push({ set: name, col, key: k, label: LABEL[k], problem: 'is required' });
    });
    const fault = !paused.has(cols.postal) && text(v[cols.postal]) ? postalFault(v[cols.postal], v[cols.country]) : null;
    if (fault) out.push({ set: name, col: cols.postal, key: 'postal', label: LABEL.postal, problem: fault });
  });
  return out;
}

// One sentence for the person: what is missing, set by set.
function addressMessage(problems) {
  if (!problems.length) return '';
  const bySet = new Map();
  problems.forEach((p) => {
    if (!bySet.has(p.set)) bySet.set(p.set, []);
    bySet.get(p.set).push(p);
  });
  const parts = [...bySet.entries()].map(([name, list]) => {
    const missing = list.filter((p) => p.problem === 'is required').map((p) => p.label);
    const faulty = list.filter((p) => p.problem !== 'is required').map((p) => `${p.label} ${p.problem}`);
    return `${name}: ${[...(missing.length ? [`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} required`] : []), ...faulty].join('; ')}`;
  });
  return `Both your current and your permanent address must be filled in. ${parts.join('. ')}.`;
}

// The 14 values after a submission: what the form sent, else what is on the record.
function merged(row, body) {
  const out = {};
  ALL_COLS.forEach((c) => { out[c] = body && body[c] !== undefined ? body[c] : (row ? row[c] : ''); });
  return out;
}

module.exports = {
  KEYS, CURRENT, PERMANENT, REQUIRED, REQUIRED_COLS, LABEL, SETS, PERMANENT_COLS, ALL_COLS,
  isIndia, postalFault, addressProblems, addressMessage, merged,
};

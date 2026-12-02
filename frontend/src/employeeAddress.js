// THE TWO ADDRESSES on the employee's form — the browser's copy of backend/src/utils/employeeAddress.js.
// The server is what refuses a profile with either address missing; this copy lets the page say so BEFORE Submit, and mark the
// box. backend/scripts/employee-address-test.js runs both on the same inputs and fails if they ever disagree.
export const KEYS = ['line1', 'line2', 'city', 'district', 'state', 'country', 'postal'];
export const CURRENT = {
  line1: 'addressLine1', line2: 'addressLine2', city: 'city', district: 'district', state: 'state', country: 'country', postal: 'postalCode',
};
export const PERMANENT = {
  line1: 'permAddressLine1', line2: 'permAddressLine2', city: 'permCity', district: 'permDistrict', state: 'permState', country: 'permCountry', postal: 'permPostalCode',
};
export const REQUIRED = ['line1', 'city', 'state', 'country', 'postal'];
export const LABEL = {
  line1: 'Address line 1', line2: 'Address line 2', city: 'City / Town', district: 'District', state: 'State / Province', country: 'Country', postal: 'Postal code',
};
export const SETS = [
  { name: 'Current address', cols: CURRENT },
  { name: 'Permanent address', cols: PERMANENT },
];
export const PERMANENT_COLS = KEYS.map((k) => PERMANENT[k]);
export const ALL_COLS = [...KEYS.map((k) => CURRENT[k]), ...PERMANENT_COLS];

const text = (v) => (v === null || v === undefined ? '' : String(v)).trim();
export const isIndia = (country) => ['india', 'in', 'bharat', 'republic of india'].includes(text(country).toLowerCase());

export function postalFault(postal, country) {
  const p = text(postal);
  if (!p) return null;
  if (isIndia(country)) return /^[1-9]\d{5}$/.test(p) ? null : 'must be a 6-digit PIN code';
  return /^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(p) ? null : 'does not look like a postal code';
}

// `values` holds the 14 address columns; `paused` is a Set of columns HR switched off (not asked for).
export function addressProblems(values, paused = new Set()) {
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

export function addressMessage(problems) {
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

// Is the permanent address the same, word for word, as the current one (and filled)?
export function sameAsCurrent(values) {
  const v = values || {};
  if (!text(v[CURRENT.line1])) return false;
  return KEYS.every((k) => text(v[PERMANENT[k]]) === text(v[CURRENT[k]]));
}

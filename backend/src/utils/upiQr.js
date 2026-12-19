// ---------------------------------------------------------------------------
// UPI QR / payment-link rules for Smart Scan & Pay (Accounts).
//
// A standard UPI QR is the text  upi://pay?pa=<UPI ID>&pn=<name>&am=<amount>&tn=<note>&cu=INR
// (NPCI linking specification). The browser parses what the camera reads
// (frontend/src/utils/upiQr.js, the same rules) and the server parses it AGAIN
// from the raw text, so a hand-made request cannot skip a rule.
//
// Nothing here moves money and nothing here knows a PIN: it only reads a string
// and builds the same kind of string for a UPI app to open.
// ---------------------------------------------------------------------------

const UPI_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const MAX_AMOUNT = 10000000; // sanity ceiling (Rs 1 crore); the bank / UPI app enforces the real limits
const CONTROL = /[\u0000-\u001f\u007f]/g;

const MESSAGE = {
  EMPTY: 'The QR has no text in it.',
  NOT_UPI: 'This is not a UPI payment QR. It must start with upi://pay',
  NO_UPI_ID: 'This UPI QR has no UPI ID (pa=) in it.',
  BAD_UPI_ID: 'The UPI ID in this QR is not valid.',
  BAD_AMOUNT: 'The amount in this QR is not a valid rupee amount.',
  BAD_CURRENCY: 'Only INR payments are supported.',
  TOO_LONG: 'This QR text is too long to be a UPI payment QR.',
};

const clean = (s, max) => String(s == null ? '' : s).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// -> { ok: true, upiId, name, amount (number|null), note, currency, merchantCode, txnRef, canonical }
//  | { ok: false, code, error }
function parseUpiQr(text) {
  const raw = String(text == null ? '' : text).trim();
  const fail = (code) => ({ ok: false, code, error: MESSAGE[code] });
  if (!raw) return fail('EMPTY');
  if (raw.length > 2000) return fail('TOO_LONG');
  const m = /^upi:\/\/pay\?(.*)$/is.exec(raw);
  if (!m) return fail('NOT_UPI');
  let q;
  try { q = new URLSearchParams(m[1]); } catch { return fail('NOT_UPI'); }
  const get = (k) => { // UPI keys are lower case; accept any case of the key
    for (const [key, v] of q.entries()) if (key.toLowerCase() === k) return v;
    return '';
  };
  const upiId = clean(get('pa'), 320);
  if (!upiId) return fail('NO_UPI_ID');
  if (!UPI_ID.test(upiId)) return fail('BAD_UPI_ID');
  const cu = clean(get('cu'), 5).toUpperCase() || 'INR';
  if (cu !== 'INR') return fail('BAD_CURRENCY');
  let amount = null;
  const am = clean(get('am'), 20);
  if (am) {
    if (!/^\d+(\.\d{1,2})?$/.test(am)) return fail('BAD_AMOUNT');
    amount = Number(am);
    if (!(amount > 0) || amount > MAX_AMOUNT) return fail('BAD_AMOUNT');
  }
  const out = {
    ok: true,
    upiId,
    name: clean(get('pn'), 99),
    amount,
    note: clean(get('tn'), 80),
    currency: 'INR',
    merchantCode: clean(get('mc'), 8),
    txnRef: clean(get('tr'), 35),
  };
  out.canonical = buildUpiLink({ ...out });
  return out;
}

const rupees = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2);

// The link a UPI app opens. Every value is URL-encoded; amount is always 2 decimals.
function buildUpiLink({ upiId, name, amount, note, merchantCode, txnRef }) {
  const p = [`pa=${encodeURIComponent(upiId)}`];
  if (name) p.push(`pn=${encodeURIComponent(name)}`);
  if (merchantCode) p.push(`mc=${encodeURIComponent(merchantCode)}`);
  if (txnRef) p.push(`tr=${encodeURIComponent(txnRef)}`);
  if (amount != null && amount !== '' && Number(amount) > 0) p.push(`am=${rupees(amount)}`);
  p.push('cu=INR');
  if (note) p.push(`tn=${encodeURIComponent(note)}`);
  return `upi://pay?${p.join('&')}`;
}

// A UPI reference (UTR / RRN) as printed in GPay / PhonePe / BHIM: 12 digits.
const isUpiRef = (s) => /^\d{12}$/.test(String(s || '').trim());
// A bank / provider reference is looser (NEFT/IMPS/RTGS/provider ids): 8-35 letters, digits, - _ /
const isBankRef = (s) => /^[A-Za-z0-9][A-Za-z0-9\-_/]{7,34}$/.test(String(s || '').trim());

module.exports = { parseUpiQr, buildUpiLink, isUpiRef, isBankRef, UPI_ID, MAX_AMOUNT, MESSAGE };

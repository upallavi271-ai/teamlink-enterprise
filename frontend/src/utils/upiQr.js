// Smart Scan & Pay: the browser's copy of backend/src/utils/upiQr.js (same rules; the server re-checks the raw QR text).
// Plus the links that open GPay / PhonePe / BHIM / Paytm. TeamLink never sees a PIN: the UPI app takes it.

const UPI_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const MAX_AMOUNT = 10000000;
const CONTROL = /[\u0000-\u001f\u007f]/g;

export const QR_MESSAGE = {
  EMPTY: 'The QR has no text in it.',
  NOT_UPI: 'This is not a UPI payment QR. It must start with upi://pay',
  NO_UPI_ID: 'This UPI QR has no UPI ID (pa=) in it.',
  BAD_UPI_ID: 'The UPI ID in this QR is not valid.',
  BAD_AMOUNT: 'The amount in this QR is not a valid rupee amount.',
  BAD_CURRENCY: 'Only INR payments are supported.',
  TOO_LONG: 'This QR text is too long to be a UPI payment QR.',
};

const clean = (s, max) => String(s == null ? '' : s).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const rupees = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2);

export function buildUpiQuery({ upiId, name, amount, note, merchantCode, txnRef }) {
  const p = [`pa=${encodeURIComponent(upiId)}`];
  if (name) p.push(`pn=${encodeURIComponent(name)}`);
  if (merchantCode) p.push(`mc=${encodeURIComponent(merchantCode)}`);
  if (txnRef) p.push(`tr=${encodeURIComponent(txnRef)}`);
  if (amount != null && amount !== '' && Number(amount) > 0) p.push(`am=${rupees(amount)}`);
  p.push('cu=INR');
  if (note) p.push(`tn=${encodeURIComponent(note)}`);
  return p.join('&');
}

export const buildUpiLink = (d) => `upi://pay?${buildUpiQuery(d)}`;

export function parseUpiQr(text) {
  const raw = String(text == null ? '' : text).trim();
  const fail = (code) => ({ ok: false, code, error: QR_MESSAGE[code] });
  if (!raw) return fail('EMPTY');
  if (raw.length > 2000) return fail('TOO_LONG');
  const m = /^upi:\/\/pay\?(.*)$/is.exec(raw);
  if (!m) return fail('NOT_UPI');
  let q;
  try { q = new URLSearchParams(m[1]); } catch { return fail('NOT_UPI'); }
  const get = (k) => {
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
    ok: true, upiId, name: clean(get('pn'), 99), amount, note: clean(get('tn'), 80), currency: 'INR', merchantCode: clean(get('mc'), 8), txnRef: clean(get('tr'), 35),
  };
  out.canonical = buildUpiLink(out);
  return out;
}

// Links for each UPI app. Android Chrome: an intent:// link that names the app's package (opens that app, or the Play Store if absent).
// iPhone: the app's own scheme. Anything else (a laptop): only the generic upi:// link, which a phone can open, so the screen also shows it as text.
export const UPI_APPS = [
  { id: 'gpay', label: 'Google Pay', pkg: 'com.google.android.apps.nbu.paisa.user', ios: 'tez://upi/pay' },
  { id: 'phonepe', label: 'PhonePe', pkg: 'com.phonepe.app', ios: 'phonepe://pay' },
  { id: 'bhim', label: 'BHIM', pkg: 'in.org.npci.upiapp', ios: 'bhim://pay' },
  { id: 'paytm', label: 'Paytm', pkg: 'net.one97.paytm', ios: 'paytmmp://pay' },
];

export function platformOf(ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'other';
}

export function appLinks(d, platform = platformOf()) {
  const q = buildUpiQuery(d);
  const generic = `upi://pay?${q}`;
  const links = [{ id: 'any', label: 'Choose a UPI app', href: generic }];
  if (platform === 'other') return links;
  for (const a of UPI_APPS) {
    links.push({
      id: a.id,
      label: a.label,
      href: platform === 'android' ? `intent://pay?${q}#Intent;scheme=upi;package=${a.pkg};end` : `${a.ios}?${q}`,
    });
  }
  return links;
}

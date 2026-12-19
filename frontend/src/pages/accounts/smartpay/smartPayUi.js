// Smart Scan & Pay - small shared helpers.
export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const errMsg = (e, fallback = 'Something went wrong. Nothing was changed.') => e?.response?.data?.error || (e?.response ? fallback : 'Could not reach the server. Check the connection and try again.');

// One key per confirm screen: pressing the button twice (or a retry after a slow network) cannot make two payments.
export function newKey() {
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && c.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export const STATUS_TONE = {
  AWAITING_PAYMENT: 'review', AWAITING_VERIFICATION: 'review', PENDING_APPROVAL: 'review', APPROVED: 'interview', SENT: 'interview', VERIFIED: 'approved', FAILED: 'rejected', REJECTED: 'rejected', CANCELLED: 'rejected',
};

export const METHODS = { COMPANY_BANK: 'Company bank', PERSONAL_UPI: 'Personal UPI (employee paid)' };

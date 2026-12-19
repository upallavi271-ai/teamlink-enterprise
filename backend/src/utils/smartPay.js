// ---------------------------------------------------------------------------
// SMART SCAN & PAY — the rules (pure functions, no database) the route and the tests share.
//
// STATUS
//   Personal UPI   AWAITING_PAYMENT -> AWAITING_VERIFICATION -> VERIFIED
//                                   \-> FAILED / CANCELLED          (VERIFIED and FAILED are final)
//   Company bank   PENDING_APPROVAL -> APPROVED -> SENT -> VERIFIED
//                                   \-> REJECTED   \-> FAILED       (provider said so)
//
// VERIFIED is the only "paid" state. It is reached ONLY by
//   * an approver verifying a personal UPI payment (a different person from whoever recorded it), or
//   * the bank provider's own status answer for a company payment.
// ---------------------------------------------------------------------------

const METHOD = { PERSONAL: 'PERSONAL_UPI', COMPANY: 'COMPANY_BANK' };
const ST = {
  AWAITING_PAYMENT: 'AWAITING_PAYMENT',
  AWAITING_VERIFICATION: 'AWAITING_VERIFICATION',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  SENT: 'SENT',
  VERIFIED: 'VERIFIED',
  FAILED: 'FAILED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
};
const LABEL = {
  AWAITING_PAYMENT: 'Awaiting payment',
  AWAITING_VERIFICATION: 'Awaiting verification',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved - not sent',
  SENT: 'Sent to bank',
  VERIFIED: 'Verified - paid',
  FAILED: 'Failed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

const NEXT = {
  AWAITING_PAYMENT: ['AWAITING_VERIFICATION', 'FAILED', 'CANCELLED'],
  AWAITING_VERIFICATION: ['VERIFIED', 'FAILED', 'AWAITING_PAYMENT', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SENT', 'CANCELLED', 'FAILED'],
  SENT: ['VERIFIED', 'FAILED'],
  VERIFIED: [],
  FAILED: [],
  REJECTED: [],
  CANCELLED: [],
};
const canMove = (from, to) => (NEXT[from] || []).includes(to);

// The dashboard sections.
const PENDING = ['AWAITING_PAYMENT', 'AWAITING_VERIFICATION', 'PENDING_APPROVAL', 'APPROVED', 'SENT'];
const FAILED = ['FAILED', 'REJECTED', 'CANCELLED'];
const bucketOf = (status) => (status === 'VERIFIED' ? 'paid' : (PENDING.includes(status) ? 'pending' : 'failed'));

const rupees = (n) => Math.round((Number(n) || 0) * 100) / 100;
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const isRealDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Problems with the confirmed details (same wording on the form and the API). -> string | null
function detailsProblem(b, { today = todayIst() } = {}) {
  if (!String(b.receiverName || '').trim()) return 'Receiver name is required.';
  if (!(Number(b.amount) > 0)) return 'Amount must be more than zero.';
  if (rupees(b.amount) !== Number(b.amount) && Math.abs(rupees(b.amount) - Number(b.amount)) > 1e-9) return 'Amount can have at most 2 decimals.';
  if (!String(b.category || '').trim()) return 'Expense category is required.';
  if (!isRealDay(b.paymentDate)) return 'Payment date is required (YYYY-MM-DD).';
  if (b.paymentDate > today) return 'Payment date cannot be in the future.';
  if (!METHOD_LIST.includes(b.method)) return 'Choose a payment method: Company bank or Personal UPI.';
  return null;
}
const METHOD_LIST = Object.values(METHOD);

// Is somebody else's approval needed? The person who recorded / requested a payment never approves or verifies it.
const sameUser = (a, b) => !!a && !!b && String(a) === String(b);
function selfApproval({ createdById, payerUserId }, actorId) {
  return sameUser(createdById, actorId) || sameUser(payerUserId, actorId);
}

// Can a personal UPI payment be put forward for verification? Needs the real UPI reference and a proof file.
function proofProblem({ txnRef, hasProof }, { isUpiRef }) {
  if (!isUpiRef(txnRef)) return 'Enter the 12-digit UPI reference (UTR) shown in the UPI app after the payment.';
  if (!hasProof) return 'Upload the payment screenshot or receipt as proof.';
  return null;
}

// A bank statement debit that proves a personal UPI payment: same amount (within 50 paise), a debit, and the UTR is in its reference or narration.
function matchStatementLine(lines, { txnRef, amount }) {
  const ref = String(txnRef || '').trim();
  if (!ref) return null;
  return (lines || []).find((l) => l && l.type === 'Debit' && !l.excluded
    && Math.abs(Number(l.amount) - Number(amount)) <= 0.5
    && `${l.reference || ''} ${l.description || ''}`.includes(ref)) || null;
}

// What the provider said -> the next status (null = unchanged). Only a provider answer can verify a company payment.
function afterProvider(current, answer) {
  if (!answer || !['SENT', 'APPROVED'].includes(current)) return null;
  if (answer.status === 'SUCCESS') return answer.bankRef ? 'VERIFIED' : null; // success without a bank reference is not enough
  if (answer.status === 'FAILED') return 'FAILED';
  return null;
}

module.exports = {
  METHOD, ST, LABEL, NEXT, PENDING, FAILED, canMove, bucketOf, detailsProblem, selfApproval, proofProblem, matchStatementLine, afterProvider, todayIst, isRealDay, rupees,
};

// AN ENTRY ALREADY WAITING TO BE PAID IS NEVER BOOKED A SECOND TIME BY A STATEMENT IMPORT (founder 2026-11-30: the
// month's salary, PF, ESI, rent ... are entered first as Pending; the statement that pays them must find them).
//   link  the line is for that entry's amount (within ₹2) and says so (its narration names the payee or the kind)
//   hold  the line is of the same kind as a waiting entry but another amount (one person's salary, a changed bill):
//         no new expense is made - the line waits for a person to match it
// Which month: the line's own month first, then an earlier month (nearest first), then the next one.
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const R = (n) => Math.round((Number(n) || 0) * 100) / 100;
const net = (e) => R(Number(e.monthlyAmount || 0) - Number(e.tdsAmount || 0));
const monthNo = (d) => Number(String(d).slice(0, 4)) * 12 + Number(String(d).slice(5, 7));

// how a bank narration names each kind of payment
const SAYS = [
  ['pf', /\bepfo?\b|provident/i],
  ['esi', /\besic?\b/i],
  ['tds', /\bdtax\b|\btds\b|income ?tax/i],
  ['pt', /profession(al)? ?tax/i],
  ['salary', /salar|\bsal\b/i],
  ['officerent', /\brent\b|work ?spaces/i],
  ['airtelbill', /airtel/i],
  ['internet', /internet|fibernet|broadband/i],
  ['portals', /naukri|shine|portal|linkedin|monster/i],
];
function namesIt(txn, bill) {
  const text = `${txn.description || ''} ${txn.reference || ''}`;
  const hay = norm(text);
  const vendor = norm(bill.vendor).slice(0, 8);
  if (vendor.length >= 4 && hay.includes(vendor)) return true;
  const cat = norm(bill.category);
  const rule = SAYS.find(([k]) => k === cat);
  return rule ? rule[1].test(text) : (cat.length >= 5 && hay.includes(cat));
}

// marked Paid because a proof was attached: its statement line is still to come (never for cash or card payments)
const paidByProof = (e) => e.approvalStatus === 'PAID' && !!e.proofFile && !/cash|card/i.test(e.paymentMode || '');

function find(txn, expenses, planCategory) {
  if (!txn || txn.type !== 'Debit') return null;
  const T = monthNo(txn.date);
  const waiting = (expenses || []).filter((e) => (['PENDING', 'APPROVED'].includes(e.approvalStatus) || paidByProof(e)) && !e.bankTxnId && e.entryKind !== 'hand' && e.expenseDate)
    .map((e) => ({ e, gap: monthNo(e.expenseDate) - T }))
    // a bill already Paid is only looked for around its own month
    .filter((x) => x.gap <= 1 && (x.e.approvalStatus !== 'PAID' || x.gap >= -1))
    // own month, then earlier (nearest first), then the next month
    .sort((a, b) => rank(a.gap) - rank(b.gap));
  if (!waiting.length) return null;
  const same = (e) => !!planCategory && norm(e.category) === norm(planCategory);
  const exact = waiting.filter((x) => Math.abs(net(x.e) - R(txn.amount)) <= 2 && (namesIt(txn, x.e) || same(x.e)));
  if (exact.length) {
    const best = exact.filter((x) => x.gap === exact[0].gap);
    return best.length === 1 ? { link: best[0].e } : { hold: best[0].e };
  }
  // another amount: only a recent waiting entry (this month or the one before) holds the line back
  const kind = waiting.find((x) => (x.gap === 0 || x.gap === -1) && (same(x.e) || namesIt(txn, x.e)));
  return kind ? { hold: kind.e } : null;
}
function rank(gap) { if (gap === 0) return 0; if (gap < 0) return -gap; return 1000 + gap; }

const holdReason = (bill) => `${bill.category} ${bill.expenseCode || ''} of ₹${net(bill).toLocaleString('en-IN')} (${String(bill.expenseDate).slice(0, 10)}) ${bill.approvalStatus === 'PAID' ? 'is already entered with its proof' : 'is waiting to be paid'} - match this line to it; no new expense was made`.replace(/\s+/g, ' ');

module.exports = { find, holdReason, namesIt };

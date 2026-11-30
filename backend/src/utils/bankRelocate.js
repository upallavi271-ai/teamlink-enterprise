// STATEMENT LINES IMPORTED INTO THE WRONG ACCOUNT (founder 2026-11-30: ICICI statement files had gone into HDFC).
// Moves the lines of chosen statement files from one account to another. A line the target account already holds (same
// date, direction, amount and running balance) is not moved twice: its records (receipts, bills, hand-loan link) are
// carried to the target's copy and the extra copy is deleted. Where BOTH copies created their own office bill, the bill
// with less on it is deleted (it is the same payment booked twice). Anything else that both copies carry blocks the whole
// run. plan() changes nothing; apply() does everything in one transaction.
const prisma = require('../db');
const SD = require('./bankStatementDedupe');

const sameKey = (t) => [t.date, t.type, Math.round(Number(t.amount) * 100), t.balance == null ? '' : Math.round(Number(t.balance) * 100)].join('|');
const FILING = ['category', 'categoryKind', 'vendor', 'counterparty', 'clientName', 'createdBillId', 'billLinks', 'excess', 'matched', 'matchedInvoiceId', 'matchedBy', 'matchedDate', 'reconStatus', 'ignoredReason', 'reviewReason'];

async function recordsOf(db, id, txn) {
  const [payments, adjustments, invoices, expenses, loan, payouts] = await Promise.all([
    db.invoicePayment.findMany({ where: { bankTxnId: id } }),
    db.invoiceAdjustment.findMany({ where: { bankTxnId: id } }),
    db.invoice.findMany({ where: { bankTxnId: id }, select: { id: true, invoiceNumber: true } }),
    db.officeExpense.findMany({ where: { OR: [{ bankTxnId: id }, ...(txn.createdBillId ? [{ id: txn.createdBillId }] : [])] } }),
    db.handLoanLink.findUnique({ where: { bankTxnId: id } }),
    db.partnerPayout.findMany({ where: { bankTxnId: id } }),
  ]);
  const count = payments.length + adjustments.length + invoices.length + expenses.length + (loan ? 1 : 0) + payouts.length + (txn.billLinks ? 1 : 0) + (txn.matchedInvoiceId ? 1 : 0);
  return { payments, adjustments, invoices, expenses, loan, payouts, count };
}

// How much a person has put on a bill: the one with more is the one kept.
const weight = (e) => (e.proofFile ? 16 : 0) + (Number(e.gstAmount || 0) > 0 ? 8 : 0) + (e.vendor ? 4 : 0) + (e.billNumber ? 2 : 0) + (Number(e.tdsAmount || 0) > 0 ? 1 : 0);

// The one bill a line created, when that is the only record the line carries.
const ownBill = (txn, r) => (txn.createdBillId && !txn.billLinks && r.expenses.length === 1 && r.expenses[0].id === txn.createdBillId
  && !r.payments.length && !r.adjustments.length && !r.invoices.length && !r.loan && !r.payouts.length && !txn.matchedInvoiceId ? r.expenses[0] : null);

async function plan(db, { fromAccountId, toAccountId, files }) {
  const [from, to] = await Promise.all([fromAccountId, toAccountId].map((id) => db.bankAccount.findUnique({ where: { id: String(id || '') } })));
  if (!from || !to) return { error: 'Choose the account the lines are in and the account they belong to.' };
  if (from.id === to.id) return { error: 'The two accounts are the same.' };
  const names = [...new Set((files || []).map(String).filter(Boolean))];
  if (!names.length) return { error: 'Tick at least one statement file.' };
  const source = await db.bankTransaction.findMany({ where: { bankAccountId: from.id, importFile: { in: names } }, orderBy: { date: 'asc' } });
  if (!source.length) return { error: 'No lines from those files are in this account.' };
  const target = await db.bankTransaction.findMany({ where: { bankAccountId: to.id } });
  const held = new Map();
  target.forEach((t) => held.set(sameKey(t), [...(held.get(sameKey(t)) || []), t]));
  const move = []; const pairs = []; const blocked = [];
  for (const t of source) {
    const copy = (held.get(sameKey(t)) || []).shift();
    if (!copy) { move.push(t); continue; }
    const [a, b] = await Promise.all([recordsOf(db, t.id, t), recordsOf(db, copy.id, copy)]);
    const pair = { drop: t, keep: copy, dropRecords: a, action: 'remove the extra copy', removeBill: null, keepBill: null };
    const mine = ownBill(t, a); const theirs = ownBill(copy, b);
    if (mine && theirs && mine.id !== theirs.id) {
      if (mine.proofFile && theirs.proofFile) { blocked.push({ date: t.date, amount: t.amount, why: 'both bills have a file attached' }); continue; }
      const winner = weight(mine) > weight(theirs) ? mine : theirs;
      pair.action = 'remove the extra copy and the bill booked twice';
      pair.keepBill = winner; pair.removeBill = winner === mine ? theirs : mine;
    } else if (a.count && b.count) {
      blocked.push({ date: t.date, amount: t.amount, why: 'both copies carry receipts, bills or a hand loan' }); continue;
    } else if (a.count || ((t.category || t.categoryKind) && !(copy.category || copy.categoryKind) && !b.count)) {
      pair.action = 'carry its records to the copy that stays, then remove it';
    }
    pairs.push(pair);
  }
  return { from, to, files: names, move, pairs, blocked };
}

const filingOf = (t) => Object.fromEntries(FILING.map((k) => [k, t[k]]));

async function apply(args) {
  await SD.ensureSchema();
  return prisma.$transaction(async (db) => {
    const p = await plan(db, args);
    if (p.error || p.blocked.length) return p;
    for (const x of p.pairs) {
      const { drop, keep } = x;
      if (x.removeBill) {
        await db.officeExpense.delete({ where: { id: x.removeBill.id } });
        await db.officeExpense.update({ where: { id: x.keepBill.id }, data: { bankTxnId: keep.id } });
        if (x.keepBill.id === drop.createdBillId) await db.bankTransaction.update({ where: { id: keep.id }, data: filingOf(drop) });
      } else if (x.action.startsWith('carry')) {
        const where = { bankTxnId: drop.id };
        for (const m of ['invoicePayment', 'invoiceAdjustment', 'invoice', 'officeExpense', 'handLoanLink', 'partnerPayout']) {
          await db[m].updateMany({ where, data: { bankTxnId: keep.id } });
        }
        await db.bankTransaction.update({ where: { id: keep.id }, data: filingOf(drop) });
      }
      await db.bankTransaction.updateMany({ where: { reversalOfId: drop.id }, data: { reversalOfId: keep.id } });
      await db.bankTransaction.delete({ where: { id: drop.id } });
    }
    const ids = p.move.map((t) => t.id);
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const marks = chunk.map(() => '?').join(',');
      // the duplicate-check keys belong to an account: they are written again, for the new account, at the next import
      await db.$executeRawUnsafe(`DELETE FROM "BankTxnKey" WHERE "txnId" IN (${marks})`, ...chunk);
      await db.bankTransaction.updateMany({ where: { id: { in: chunk } }, data: { bankAccountId: p.to.id } });
    }
    const imports = await db.bankImport.findMany({ where: { bankAccountId: p.from.id, file: { in: p.files } }, select: { id: true } });
    for (const im of imports) {
      await db.bankImport.update({ where: { id: im.id }, data: { bankAccountId: p.to.id } });
      await db.$executeRawUnsafe('UPDATE "BankStmtBatch" SET "bankAccountId" = ? WHERE "importId" = ?', p.to.id, im.id);
    }
    return p;
  }, { maxWait: 15000, timeout: 60000 });
}

// What the screen shows, and the copy of every record as it was before the change.
function report(p) {
  const bill = (e) => (e ? { code: e.expenseCode, category: e.category, amount: e.monthlyAmount } : null);
  return {
    from: p.from.bank,
    to: p.to.bank,
    move: p.move.length,
    duplicates: p.pairs.map((x) => ({
      date: x.drop.date, type: x.drop.type, amount: x.drop.amount, description: x.drop.description, action: x.action, removeBill: bill(x.removeBill), keepBill: bill(x.keepBill),
    })),
    blocked: p.blocked,
    backup: {
      moved: p.move,
      removedCopies: p.pairs.map((x) => ({ line: x.drop, keptLine: x.keep, records: x.dropRecords, removedBill: x.removeBill })),
    },
  };
}

module.exports = { plan, apply, report };

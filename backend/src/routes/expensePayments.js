// Accounts Dashboard > Expense payments (founder 2026-12-22): upcoming / pending & overdue / completed, Mark as Paid (full or part), planned date.
// The expenses are the Office & Expenses rows themselves (utils/expenseDue.js). See them: Office & Expenses view; change: approve.
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const due = require('../utils/expenseDue');

const router = express.Router();
router.use(requireAuth);
router.use(requireProduct('accounts'));
router.use(requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'));
const mayPay = requirePerm('accounts', 'accounts', 'Office & Expenses', 'approve');
const actor = (req) => req.user.name || req.user.email || null;

router.get('/', async (req, res) => {
  const all = await due.load();
  res.json({ today: due.istToday(), rows: all });
});

router.post('/:id/pay', mayPay, async (req, res) => {
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const mode = String(req.body?.mode || '').trim().slice(0, 40) || 'Bank Transfer';
  const reference = String(req.body?.reference || '').trim().slice(0, 80) || null;
  if (!(amount > 0)) return res.status(400).json({ error: 'Type the amount paid.' });
  const today = due.istToday(); // the actual payment date is recorded automatically
  const out = await prisma.$transaction(async (tx) => {
    const e = await tx.officeExpense.findUnique({ where: { id: req.params.id } });
    if (!e || e.approvalStatus === 'REJECTED' || e.entryKind === 'hand') return { code: 404, error: 'Expense not found' };
    if (e.paidStatus !== 'Unpaid') return { code: 409, error: 'This expense is already paid.' };
    const before = due.view(e, await tx.expensePayment.findMany({ where: { expenseId: e.id } }), today);
    if (amount > before.balance + 0.5) return { code: 400, error: `Only ${before.balance} is left to pay on this expense.` };
    const full = amount >= before.balance - 0.5;
    await tx.expensePayment.create({ data: { id: crypto.randomUUID(), expenseId: e.id, amount, paidOn: today, mode, reference, byId: req.user.id, byName: actor(req) } });
    // a part payment leaves the bill Unpaid; the last one marks it Paid exactly as the Change status window does
    const data = { updatedById: req.user.id, paymentReference: reference || e.paymentReference || null };
    if (full) {
      const now = new Date();
      Object.assign(data, { approvalStatus: 'PAID', paidStatus: 'Paid', paidAt: now, paidById: req.user.id, paymentDate: today, paymentMode: mode });
      if (e.approvalStatus === 'PENDING') Object.assign(data, { approvedById: req.user.id, approvedAt: now, approvedBy: actor(req) });
    }
    await tx.officeExpense.update({ where: { id: e.id }, data });
    return { full, balance: full ? 0 : Math.round((before.balance - amount) * 100) / 100, expense: e };
  }, { timeout: 20000 });
  if (out.error) return res.status(out.code).json({ error: out.error });
  await logAudit({
    userId: req.user.id, actorName: actor(req), action: out.full ? 'Office expense status: Paid' : 'Office expense part payment', entity: 'OfficeExpense', entityId: req.params.id,
    toValue: `${amount} on ${today} by ${mode}${reference ? ` ref ${reference}` : ''}${out.full ? '' : `, ${out.balance} left`}`,
  }).catch(() => null);
  return res.json({ ok: true, full: out.full, balance: out.balance });
});

router.post('/:id/planned-date', mayPay, async (req, res) => {
  const date = String(req.body?.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return res.status(400).json({ error: 'That date is not valid.' });
  const e = await prisma.officeExpense.findUnique({ where: { id: req.params.id } });
  if (!e) return res.status(404).json({ error: 'Expense not found' });
  if (e.paidStatus !== 'Unpaid') return res.status(409).json({ error: 'A paid expense keeps its original payment date.' });
  await prisma.officeExpense.update({ where: { id: e.id }, data: { dueDate: date, updatedById: req.user.id } });
  await logAudit({ userId: req.user.id, actorName: actor(req), action: 'Expense payment date changed', entity: 'OfficeExpense', entityId: e.id, fromValue: e.dueDate || '-', toValue: date }).catch(() => null);
  return res.json({ ok: true });
});

module.exports = router;

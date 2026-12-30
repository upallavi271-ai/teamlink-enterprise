// TYPED GST LISTS on the Office & Expenses and Accounts Dashboard GST boxes.
//   /api/other-income-gst   "Other incomes GST" (founder 2026-12-18): GST on incomes that are not client invoices, typed by hand.
//   /api/gst-paid-govt      "GST paid to government" (founder 2026-12-19): GST already paid to the government, typed by hand.
// Each is a short list of typed entries (date, details, GST amount) kept in one AppSetting JSON list, changed inside a transaction.
// The screens add up the entries that fall in the chosen period (other incomes are added to the GST to pay; payments are taken off it).
//
//   GET    /   { entries }  newest first
//   POST   /   { date, text, amount }
//   DELETE /:id
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const attachments = require('../utils/attachments');

const MAX = 1000;
const parse = (row) => { try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; } catch { return []; } };
const sorted = (list) => [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
const who = (req) => (req.user && (req.user.name || req.user.email)) || 'Unknown';

// GST ALREADY PAID TO THE GOVERNMENT comes by itself from Office & Expenses (founder 2026-12-23): a PAID bill that says it is a GST payment
// ("GST payment", "GST challan", "GST paid to government" ...) - never a bank charge "+GST", a filing fee or a vendor bill that merely carries GST.
const IS_GST_PAYMENT = /\bgst\b[\s-]*(filing[\s-]*)?(payment|paid|challan)\b|\bgst\b[\s-]*(paid[\s-]*)?(to[\s-]*)?(the[\s-]*)?(govt|government)\b/i;
const NOT_PAYMENT = /\b(fees?|charges?|chg|consult\w*|auditor)\b/i;
async function paidFromExpenses() {
  const bills = await prisma.officeExpense.findMany({ where: { paidStatus: 'Paid' } });
  return bills.filter((b) => {
    const t = [b.category, b.vendor, b.description].join(' | ');
    return b.entryKind !== 'hand' && b.approvalStatus !== 'REJECTED' && IS_GST_PAYMENT.test(t) && !NOT_PAYMENT.test(t);
  }).map((b) => ({
    id: `auto:${b.id}`, auto: true, date: String(b.paymentDate || (b.paidAt && new Date(b.paidAt).toISOString()) || b.expenseDate || '').slice(0, 10),
    text: `${b.vendor || b.description || b.category}${b.expenseCode ? ` (${b.expenseCode})` : ''} - paid, from Office & Expenses`,
    amount: Math.round((Number(b.monthlyAmount || 0) - Number(b.tdsAmount || 0)) * 100) / 100, createdAt: '',
    billId: b.id, proof: b.proofFile ? { name: b.proofName } : null,
  }));
}

// An automatic row can be taken off the list (founder 2026-12-29: "delete button ivvu"): only its bill id is noted here; the bill itself
// stays in Office & Expenses, untouched.
const HIDDEN_KEY = 'accounts.gst-paid-govt.hidden';
async function hiddenBills(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: HIDDEN_KEY } });
  return row ? parse(row) : [];
}

// The typed date, details and GST amount -> { date, text, amount } | { error }
function fields(body) {
  const b = body || {};
  const date = String(b.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return { error: 'Pick the date.' };
  const amount = Number(String(b.amount == null ? '' : b.amount).replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e12) return { error: 'Type the GST amount (more than 0).' };
  return { date, text: String(b.text || '').trim().slice(0, 300), amount: Math.round(amount * 100) / 100 };
}

function make(KEY, LABEL) {
  const router = express.Router();
  router.use(requireAuth);
  router.use(requireProduct('accounts'));

  async function change(fn) {
    return prisma.$transaction(async (tx) => {
      const row = await tx.appSetting.findUnique({ where: { key: KEY } });
      const out = fn(row ? parse(row) : []);
      if (out.error) return out;
      await tx.appSetting.upsert({ where: { key: KEY }, update: { value: JSON.stringify(out.list) }, create: { key: KEY, value: JSON.stringify(out.list) } });
      return out;
    }, { timeout: 20000 });
  }

  router.get('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    let auto = [];
    if (KEY === 'accounts.gst-paid-govt') {
      const hidden = new Set(await hiddenBills());
      auto = (await paidFromExpenses()).filter((x) => !hidden.has(x.billId));
    }
    res.json({ entries: sorted([...(row ? parse(row) : []), ...auto]) });
  });

  router.post('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
    const f = fields(req.body);
    if (f.error) return res.status(400).json({ error: f.error });
    const { date, text, amount } = f;
    const out = await change((list) => {
      if (list.length >= MAX) return { error: `The list holds ${MAX} entries.` };
      const entry = { id: crypto.randomUUID(), date, text, amount, by: who(req), createdAt: new Date().toISOString() };
      return { list: [...list, entry], entry };
    });
    if (out.error) return res.status(400).json({ error: out.error });
    await logAudit({ userId: req.user.id, action: `${LABEL} added`, entity: 'AppSetting', entityId: KEY, toValue: `${date} ${text.slice(0, 80)} GST ${out.entry.amount}` }).catch(() => null);
    res.json({ entry: out.entry });
  });

  // The challan / receipt of an entry (founder 2026-12-23).
  router.post('/:id/proof', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
    let stored;
    try { stored = attachments.store((await attachments.parseMultipart(req)).file, { allowWord: true }); } catch (err) { return res.status(400).json({ error: attachments.MESSAGE[err.code] || 'Could not read the upload.' }); }
    let old = null;
    const out = await change((list) => {
      const i = list.findIndex((n) => n.id === req.params.id);
      if (i < 0) return { error: 'That entry is no longer there.' };
      old = list[i].proof || null;
      const entry = { ...list[i], proof: { name: stored.billName, mime: stored.billMime, file: stored.billFile } };
      return { list: list.map((n, k) => (k === i ? entry : n)) };
    });
    if (out.error) { attachments.remove(stored.billFile); return res.status(404).json({ error: out.error }); }
    if (old && old.file) attachments.remove(old.file);
    await logAudit({ userId: req.user.id, action: `${LABEL} proof attached`, entity: 'AppSetting', entityId: KEY, toValue: stored.billName }).catch(() => null);
    return res.json({ ok: true });
  });

  router.get('/:id/proof/file', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    const entry = (row ? parse(row) : []).find((n) => n.id === req.params.id);
    const full = entry && entry.proof && attachments.resolveStored(entry.proof.file);
    if (!full) return res.status(404).json({ error: 'No proof is attached to that entry.' });
    res.setHeader('Content-Type', entry.proof.mime || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(entry.proof.name)}"`);
    return res.sendFile(full);
  });

  // Change a typed entry (founder 2026-12-28). Its proof stays.
  router.patch('/:id', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
    const f = fields(req.body);
    if (f.error) return res.status(400).json({ error: f.error });
    let old = null;
    const out = await change((list) => {
      old = list.find((n) => n.id === req.params.id) || null;
      if (!old) return { error: 'That entry is no longer there.' };
      const entry = { ...old, ...f, editedBy: who(req), editedAt: new Date().toISOString() };
      return { list: list.map((n) => (n.id === old.id ? entry : n)), entry };
    });
    if (out.error) return res.status(404).json({ error: out.error });
    const say = (n) => `${n.date} ${String(n.text).slice(0, 80)} GST ${n.amount}`;
    await logAudit({ userId: req.user.id, action: `${LABEL} changed`, entity: 'AppSetting', entityId: KEY, fromValue: say(old), toValue: say(out.entry) }).catch(() => null);
    return res.json({ entry: out.entry });
  });

  router.delete('/:id', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
    if (KEY === 'accounts.gst-paid-govt' && req.params.id.startsWith('auto:')) {
      const x = (await paidFromExpenses()).find((n) => n.id === req.params.id);
      if (!x) return res.status(404).json({ error: 'That entry is no longer there.' });
      await prisma.$transaction(async (tx) => {
        const value = JSON.stringify([...new Set([...(await hiddenBills(tx)), x.billId])]);
        await tx.appSetting.upsert({ where: { key: HIDDEN_KEY }, update: { value }, create: { key: HIDDEN_KEY, value } });
      }, { timeout: 20000 });
      await logAudit({ userId: req.user.id, action: `${LABEL} removed from the list (the bill stays)`, entity: 'AppSetting', entityId: HIDDEN_KEY, fromValue: `${x.date} ${x.text.slice(0, 80)} GST ${x.amount}` }).catch(() => null);
      return res.json({ ok: true });
    }
    let gone = null;
    const out = await change((list) => {
      gone = list.find((n) => n.id === req.params.id) || null;
      if (!gone) return { error: 'That entry is no longer there.' };
      return { list: list.filter((n) => n.id !== req.params.id) };
    });
    if (out.error) return res.status(404).json({ error: out.error });
    await logAudit({ userId: req.user.id, action: `${LABEL} deleted`, entity: 'AppSetting', entityId: KEY, fromValue: `${gone.date} ${String(gone.text).slice(0, 80)} GST ${gone.amount}` }).catch(() => null);
    res.json({ ok: true });
  });

  return router;
}

module.exports = make('accounts.other-income-gst', 'Other income GST');
module.exports.make = make;

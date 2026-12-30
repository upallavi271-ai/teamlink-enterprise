// ACCOUNTS DASHBOARD NOTES (founder 2026-12-18: "dashboard loo oka text form ... dates, paid, pending tho add chesukovali" - notes only).
// A short list of typed entries (date, text, paid, pending) kept for the people who can open the Accounts Dashboard. It is a
// notebook: nothing here is added to any dashboard total. Kept as one JSON list in AppSetting, changed inside a transaction.
//
//   GET    /api/dashboard-notes        the list, newest date first
//   POST   /api/dashboard-notes        { date, text, pending }
//   PUT    /api/dashboard-notes/:id    same fields
//   POST   /api/dashboard-notes/:id/paid   { paidOn?, undo? }  mark an entry paid on a day (it leaves the pending list, stays as history) or back
//
// An unpaid entry whose amount AND name match a bill already PAID on Office & Expenses (founder 2026-12-19: "proof already office and
// expenses loo pay chesam ... adhi ikkada change ayipovali") is shown as paid by that bill, on the bill's payment date, with its proof.
// This is worked out on every read and written nowhere; "Back to pending" on such an entry keeps it pending (autoOff).
//   DELETE /api/dashboard-notes/:id
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const attachments = require('../utils/attachments');

const router = express.Router();
const KEY = 'accounts.dashboard.notes';
const MAX = 500;

router.use(requireAuth);
router.use(requireProduct('accounts'));
router.use(requirePerm('accounts', 'accounts', 'Accounts Dashboard', 'view'));

const parse = (row) => { try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; } catch { return []; } };
// an entry with no date sorts by the day it was added
const dayOf = (n) => String(n.date || n.createdAt || '').slice(0, 10);
const sorted = (list) => [...list].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || String(b.createdAt).localeCompare(String(a.createdAt)));
const STOP = new Set(['payment', 'payments', 'bill', 'bills', 'pending', 'paid', 'pay', 'the', 'and', 'for', 'with', 'details', 'amount', 'charges', 'charge', 'fee', 'fees']);
const tokens = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.51;
const dayOnly = (v) => { const m = String(v || '').match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : ''; };

// For each unpaid entry, the paid Office & Expenses bill with the same amount (as billed, with GST, or after TDS) and a shared name word; a bill is used once.
async function paidBills() {
  return prisma.officeExpense.findMany({
    where: { paidStatus: 'Paid', NOT: { entryKind: 'hand' } },
    select: { id: true, expenseCode: true, vendor: true, category: true, description: true, notes: true, monthlyAmount: true, gstAmount: true, tdsAmount: true, paymentDate: true, paidAt: true, expenseDate: true, proofName: true, proofFile: true, bankTxnId: true },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  }).catch(() => []);
}

// Every bill paid on Office & Expenses, month by month, by the day it was paid (founder 2026-12-19: "e month em pay chesam adhi kuda ravali").
const billPaidOn = (b) => dayOnly(b.paymentDate) || dayOnly(b.paidAt) || dayOnly(b.expenseDate);
function paidByMonth(bills) {
  const by = new Map();
  for (const b of bills) {
    const d = billPaidOn(b);
    if (!d) continue;
    const m = d.slice(0, 7);
    const net = (Number(b.monthlyAmount) || 0) - (Number(b.tdsAmount) || 0); // the bill amount already includes GST
    const row = by.get(m) || { month: m, bills: 0, amount: 0 };
    row.bills += 1; row.amount = Math.round((row.amount + net) * 100) / 100;
    by.set(m, row);
  }
  return [...by.values()].sort((a, b) => b.month.localeCompare(a.month));
}

function withOfficePaid(list, bills) {
  const open = list.filter((n) => !n.paidOn && !n.autoOff && Number(n.pending) > 0);
  if (!open.length) return list;
  const used = new Set();
  const found = new Map();
  for (const n of open) {
    const words = tokens(n.text);
    if (!words.length) continue;
    // a bill paid long before the entry was made is a different month's bill (rent repeats every month with the same amount)
    const since = new Date(`${dayOnly(n.date) || dayOnly(n.createdAt)}T00:00:00Z`).getTime() - 45 * 86400000;
    const hit = bills.find((b) => {
      if (used.has(b.id)) return false;
      const paid = billPaidOn(b);
      if (!paid || new Date(`${paid}T00:00:00Z`).getTime() < since) return false;
      const m = Number(b.monthlyAmount) || 0; const g = Number(b.gstAmount) || 0; const t = Number(b.tdsAmount) || 0;
      if (![m, m + g, m + g - t, m - t].some((a) => near(a, n.pending))) return false;
      const hay = new Set(tokens(`${b.vendor} ${b.category} ${b.description} ${b.notes}`));
      return words.some((w) => hay.has(w));
    });
    if (hit) {
      used.add(hit.id);
      found.set(n.id, { billId: hit.id, code: hit.expenseCode || null, vendor: hit.vendor || hit.category || '', proof: !!(hit.proofFile || hit.proofName || hit.bankTxnId), paidOn: billPaidOn(hit) });
    }
  }
  return list.map((n) => (found.has(n.id) ? { ...n, paidOn: found.get(n.id).paidOn || dayOnly(n.createdAt), paidVia: found.get(n.id) } : n));
}

const who = (req) => (req.user && (req.user.name || req.user.email)) || 'Unknown';

function clean(body) {
  const b = body || {};
  // the date is optional (founder: "date petakaa poyinaa tisukovali")
  const date = String(b.date || '').slice(0, 10);
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) return { error: 'That date is not valid.' };
  const text = String(b.text || '').trim().slice(0, 500);
  const num = (v) => {
    if (v === '' || v == null) return { v: null };
    const n = Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) && n >= 0 && n < 1e12 ? { v: Math.round(n * 100) / 100 } : { error: true };
  };
  const pending = num(b.pending);
  if (pending.error) return { error: 'Pending to pay must be an amount (0 or more).' };
  if (!text && pending.v == null) return { error: 'Type a note or an amount.' };
  return { date, text, pending: pending.v };
}

async function change(fn) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.appSetting.findUnique({ where: { key: KEY } });
    const list = row ? parse(row) : [];
    const out = fn(list);
    if (out.error) return out;
    await tx.appSetting.upsert({ where: { key: KEY }, update: { value: JSON.stringify(out.list) }, create: { key: KEY, value: JSON.stringify(out.list) } });
    return out;
  }, { timeout: 20000 });
}

router.get('/', async (req, res) => {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const bills = await paidBills();
  res.json({ notes: sorted(withOfficePaid(row ? parse(row) : [], bills)), paidByMonth: paidByMonth(bills) });
});

router.post('/', async (req, res) => {
  const c = clean(req.body);
  if (c.error) return res.status(400).json({ error: c.error });
  const out = await change((list) => {
    if (list.length >= MAX) return { error: `The notebook holds ${MAX} entries - delete old ones first.` };
    const note = { id: crypto.randomUUID(), ...c, by: who(req), createdAt: new Date().toISOString() };
    return { list: [...list, note], note };
  });
  if (out.error) return res.status(400).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: 'Dashboard note added', entity: 'AppSetting', entityId: KEY, toValue: `${c.date} ${c.text.slice(0, 80)} pending ${c.pending ?? '-'}` }).catch(() => null);
  res.json({ note: out.note });
});

router.put('/:id', async (req, res) => {
  const c = clean(req.body);
  if (c.error) return res.status(400).json({ error: c.error });
  const out = await change((list) => {
    const i = list.findIndex((n) => n.id === req.params.id);
    if (i < 0) return { error: 'That entry is no longer there.' };
    const note = { ...list[i], ...c, editedBy: who(req), editedAt: new Date().toISOString() };
    return { list: list.map((n, k) => (k === i ? note : n)), note };
  });
  if (out.error) return res.status(404).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: 'Dashboard note changed', entity: 'AppSetting', entityId: KEY, toValue: `${c.date} ${c.text.slice(0, 80)} pending ${c.pending ?? '-'}` }).catch(() => null);
  res.json({ note: out.note });
});

router.post('/:id/paid', async (req, res) => {
  const undo = !!(req.body && req.body.undo);
  const today = new Date().toISOString().slice(0, 10);
  const asked = String((req.body && req.body.paidOn) || '').slice(0, 10);
  if (!undo && asked && (!/^\d{4}-\d{2}-\d{2}$/.test(asked) || Number.isNaN(Date.parse(`${asked}T00:00:00Z`)))) return res.status(400).json({ error: 'That paid date is not valid.' });
  const out = await change((list) => {
    const i = list.findIndex((n) => n.id === req.params.id);
    if (i < 0) return { error: 'That entry is no longer there.' };
    const note = { ...list[i] };
    // back to pending also stops the Office & Expenses match from paying it again
    if (undo) { delete note.paidOn; delete note.paidBy; note.autoOff = true; } else { note.paidOn = asked || today; note.paidBy = who(req); delete note.autoOff; }
    return { list: list.map((n, k) => (k === i ? note : n)), note };
  });
  if (out.error) return res.status(404).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: undo ? 'Dashboard note back to pending' : 'Dashboard note marked paid', entity: 'AppSetting', entityId: KEY, toValue: `${out.note.date} ${String(out.note.text).slice(0, 80)} pending ${out.note.pending ?? '-'}` }).catch(() => null);
  res.json({ note: out.note });
});

// The payment proof of an entry that is not an Office & Expenses bill (founder 2026-12-22: scan, pay, then attach the proof).
router.post('/:id/proof', async (req, res) => {
  let stored;
  try { stored = attachments.store((await attachments.parseMultipart(req)).file, { allowWord: true }); } catch (err) { return res.status(400).json({ error: attachments.MESSAGE[err.code] || 'Could not read the upload.' }); }
  let old = null;
  const out = await change((list) => {
    const i = list.findIndex((n) => n.id === req.params.id);
    if (i < 0) return { error: 'That entry is no longer there.' };
    old = list[i].proof || null;
    const note = { ...list[i], proof: { name: stored.billName, mime: stored.billMime, file: stored.billFile, by: who(req), at: new Date().toISOString() } };
    return { list: list.map((n, k) => (k === i ? note : n)), note };
  });
  if (out.error) { attachments.remove(stored.billFile); return res.status(404).json({ error: out.error }); }
  if (old && old.file) attachments.remove(old.file);
  await logAudit({ userId: req.user.id, action: 'Dashboard note proof attached', entity: 'AppSetting', entityId: KEY, toValue: stored.billName }).catch(() => null);
  return res.json({ ok: true });
});

router.get('/:id/proof/file', async (req, res) => {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const note = (row ? parse(row) : []).find((n) => n.id === req.params.id);
  const full = note && note.proof && attachments.resolveStored(note.proof.file);
  if (!full) return res.status(404).json({ error: 'No proof is attached to that entry.' });
  res.setHeader('Content-Type', note.proof.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(note.proof.name)}"`);
  return res.sendFile(full);
});

router.delete('/:id', async (req, res) => {
  let gone = null;
  const out = await change((list) => {
    gone = list.find((n) => n.id === req.params.id) || null;
    if (!gone) return { error: 'That entry is no longer there.' };
    return { list: list.filter((n) => n.id !== req.params.id) };
  });
  if (out.error) return res.status(404).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: 'Dashboard note deleted', entity: 'AppSetting', entityId: KEY, fromValue: `${gone.date} ${String(gone.text).slice(0, 80)} pending ${gone.pending ?? '-'}` }).catch(() => null);
  res.json({ ok: true });
});

module.exports = router;

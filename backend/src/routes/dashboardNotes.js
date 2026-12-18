// ACCOUNTS DASHBOARD NOTES (founder 2026-12-18: "dashboard loo oka text form ... dates, paid, pending tho add chesukovali" - notes only).
// A short list of typed entries (date, text, paid, pending) kept for the people who can open the Accounts Dashboard. It is a
// notebook: nothing here is added to any dashboard total. Kept as one JSON list in AppSetting, changed inside a transaction.
//
//   GET    /api/dashboard-notes        the list, newest date first
//   POST   /api/dashboard-notes        { date, text, pending }
//   PUT    /api/dashboard-notes/:id    same fields
//   POST   /api/dashboard-notes/:id/paid   { undo? }  mark an entry paid (it leaves the pending list, stays as history) or back
//   DELETE /api/dashboard-notes/:id
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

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
  res.json({ notes: sorted(row ? parse(row) : []) });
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
  const out = await change((list) => {
    const i = list.findIndex((n) => n.id === req.params.id);
    if (i < 0) return { error: 'That entry is no longer there.' };
    const note = { ...list[i] };
    if (undo) { delete note.paidOn; delete note.paidBy; } else { note.paidOn = today; note.paidBy = who(req); }
    return { list: list.map((n, k) => (k === i ? note : n)), note };
  });
  if (out.error) return res.status(404).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: undo ? 'Dashboard note back to pending' : 'Dashboard note marked paid', entity: 'AppSetting', entityId: KEY, toValue: `${out.note.date} ${String(out.note.text).slice(0, 80)} pending ${out.note.pending ?? '-'}` }).catch(() => null);
  res.json({ note: out.note });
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

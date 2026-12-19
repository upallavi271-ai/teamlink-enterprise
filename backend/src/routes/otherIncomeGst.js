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

const MAX = 1000;
const parse = (row) => { try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; } catch { return []; } };
const sorted = (list) => [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
const who = (req) => (req.user && (req.user.name || req.user.email)) || 'Unknown';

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
    res.json({ entries: sorted(row ? parse(row) : []) });
  });

  router.post('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
    const b = req.body || {};
    const date = String(b.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return res.status(400).json({ error: 'Pick the date.' });
    const amount = Number(String(b.amount == null ? '' : b.amount).replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e12) return res.status(400).json({ error: 'Type the GST amount (more than 0).' });
    const text = String(b.text || '').trim().slice(0, 300);
    const out = await change((list) => {
      if (list.length >= MAX) return { error: `The list holds ${MAX} entries.` };
      const entry = { id: crypto.randomUUID(), date, text, amount: Math.round(amount * 100) / 100, by: who(req), createdAt: new Date().toISOString() };
      return { list: [...list, entry], entry };
    });
    if (out.error) return res.status(400).json({ error: out.error });
    await logAudit({ userId: req.user.id, action: `${LABEL} added`, entity: 'AppSetting', entityId: KEY, toValue: `${date} ${text.slice(0, 80)} GST ${out.entry.amount}` }).catch(() => null);
    res.json({ entry: out.entry });
  });

  router.delete('/:id', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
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

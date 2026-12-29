// THE SAVED UPI QR OF A VENDOR / CATEGORY (founder 2026-12-29: "attach the QR once; after that whoever pays picks the category or vendor
// and the same QR comes, never asked again"). Kept in the database (AppSetting), one per vendor, or per category when a bill has no
// vendor. Only the QR's own UPI text is stored - never a PIN or a bank password. Every change is in the audit log with the old and new
// UPI ID, and the screen shows who saved it: a QR decides where money goes.
const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { parseUpiQr } = require('../utils/upiQr');

const KEY = 'accounts.saved-qr';
const router = express.Router();
router.use(requireAuth);
router.use(requireProduct('accounts'));

const keyOf = (kind, name) => `${kind}:${String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
// one bill's own amount / note / reference is not kept: the saved QR is for the payee, not for that one payment
const reusable = (raw) => {
  const i = raw.indexOf('?');
  return raw.slice(0, i + 1) + raw.slice(i + 1).split('&').filter((p) => !/^(am|mam|tn|tr)=/i.test(p)).join('&');
};
const readAll = async (db = prisma) => {
  const row = await db.appSetting.findUnique({ where: { key: KEY } });
  try { return (row && JSON.parse(row.value)) || {}; } catch { return {}; }
};
const show = async (e) => ({ ...e, image: await require('qrcode').toDataURL(e.raw, { width: 280, margin: 1 }) }); // eslint-disable-line global-require

router.get('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const all = await readAll();
  if (!req.query.name) {
    return res.json({ list: Object.values(all).map(({ kind, name, upiId, payee }) => ({ kind, name, upiId, payee })).sort((a, b) => a.name.localeCompare(b.name)) });
  }
  const e = all[keyOf(req.query.kind === 'category' ? 'category' : 'vendor', req.query.name)];
  return res.json({ saved: e ? await show(e) : null });
});

router.put('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
  const b = req.body || {};
  const kind = b.kind === 'category' ? 'category' : 'vendor';
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'Say which vendor or category this QR is for.' });
  const raw = String(b.raw || '').trim();
  const qr = parseUpiQr(raw);
  if (!qr.ok) return res.status(400).json({ error: qr.error });
  const key = keyOf(kind, name);
  const entry = { kind, name, raw: reusable(raw), upiId: qr.upiId, payee: qr.name || '', by: req.user.name || req.user.email || 'Unknown', at: new Date().toISOString() };
  let old = null;
  await prisma.$transaction(async (tx) => {
    const all = await readAll(tx);
    old = all[key] || null;
    const value = JSON.stringify({ ...all, [key]: entry });
    await tx.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  }, { timeout: 20000 });
  await logAudit({ userId: req.user.id, action: old ? 'Saved UPI QR changed' : 'UPI QR saved', entity: 'AppSetting', entityId: KEY, fromValue: old ? `${old.name}: ${old.upiId}` : '', toValue: `${name}: ${qr.upiId}` }).catch(() => null);
  return res.json({ saved: await show(entry) });
});

module.exports = router;

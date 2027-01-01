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
// THE AMOUNT GOES INTO THE QR ON SCREEN (founder 2026-12-30: "scan it and the amount should already be there"). The saved QR itself keeps
// none. A signed QR (sign=) is shown as it is: changing it would make the UPI app refuse it.
const withAmount = (raw, amount) => {
  const n = Number(amount);
  if (!(n > 0) || n > 10000000 || /[?&]sign=/i.test(raw)) return raw;
  return `${reusable(raw)}&am=${n.toFixed(2)}${/[?&]cu=/i.test(raw) ? '' : '&cu=INR'}`;
};
const show = async (e, amount) => {
  const text = withAmount(e.raw, amount);
  return { ...e, hasAmount: text !== e.raw, image: await require('qrcode').toDataURL(text, { width: 280, margin: 1 }) }; // eslint-disable-line global-require
};

router.get('/', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const all = await readAll();
  if (!req.query.name) {
    return res.json({ list: Object.values(all).map(({ kind, name, upiId, payee }) => ({ kind, name, upiId, payee })).sort((a, b) => a.name.localeCompare(b.name)) });
  }
  const e = all[keyOf(req.query.kind === 'category' ? 'category' : 'vendor', req.query.name)];
  return res.json({ saved: e ? await show(e, req.query.amount) : null });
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

// ALL THAT IS PENDING FOR A VENDOR / CATEGORY (founder 2026-12-30: "total pending for that vendor, pay one amount, the one proof goes on
// every bill it covers"). Oldest first. A category means its bills that name no vendor: two vendors are never paid on one QR.
const same = (a, b) => keyOf('x', a) === keyOf('x', b);
// what is still to pay on one bill (after TDS)
const due = (b) => Math.round((Number(b.monthlyAmount || 0) - Number(b.tdsAmount || 0)) * 100) / 100;
const payable = (b) => b.entryKind !== 'hand' && b.approvalStatus !== 'REJECTED' && due(b) > 0;

// ALL SCANNERS IN ONE PLACE, EACH WITH WHAT IS PENDING (founder 2027-01-01). Every saved QR, and every vendor / category that has unpaid
// bills and no QR yet (so it can be added there). A bill with a vendor counts for the vendor, else for its category.
router.get('/pending-all', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const saved = await readAll();
  const rows = {};
  for (const [key, e] of Object.entries(saved)) rows[key] = { kind: e.kind, name: e.name, upiId: e.upiId, total: 0, count: 0, billId: '' };
  const bills = (await prisma.officeExpense.findMany({ where: { paidStatus: 'Unpaid' } })).filter(payable)
    .sort((a, b) => String(a.expenseDate || '').slice(0, 10).localeCompare(String(b.expenseDate || '').slice(0, 10)) || String(a.expenseCode || '').localeCompare(String(b.expenseCode || '')));
  for (const b of bills) {
    const kind = String(b.vendor || '').trim() ? 'vendor' : 'category';
    const name = String((kind === 'vendor' ? b.vendor : b.category) || '').trim();
    if (!name) continue;
    const key = keyOf(kind, name);
    rows[key] = rows[key] || { kind, name, upiId: '', total: 0, count: 0, billId: '' };
    const r = rows[key];
    r.total = Math.round((r.total + due(b)) * 100) / 100;
    r.count += 1;
    r.billId = r.billId || b.id; // the oldest one: the pay window starts there
  }
  res.json({ list: Object.values(rows).sort((a, b) => (b.total > 0) - (a.total > 0) || a.name.localeCompare(b.name)) });
});

router.get('/pending', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const name = String(req.query.name || '').trim();
  const byCategory = req.query.kind === 'category';
  const rows = name ? await prisma.officeExpense.findMany({ where: { paidStatus: 'Unpaid' } }) : [];
  const bills = rows
    .filter((b) => b.entryKind !== 'hand' && b.approvalStatus !== 'REJECTED')
    .filter((b) => (byCategory ? !String(b.vendor || '').trim() && same(b.category, name) : same(b.vendor, name)))
    .map((b) => ({ id: b.id, code: b.expenseCode || '', date: String(b.expenseDate || '').slice(0, 10), category: b.category || '', amount: Math.round((Number(b.monthlyAmount || 0) - Number(b.tdsAmount || 0)) * 100) / 100 }))
    .filter((b) => b.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  res.json({ bills, total: Math.round(bills.reduce((s, b) => s + b.amount, 0) * 100) / 100 });
});

// Reads a payment proof and says which of the possible totals it shows - only when exactly one of them is on it. A suggestion for the
// screen: nothing is saved or marked paid here.
const amountOnProof = (text, possible) => {
  const seen = new Set((String(text || '').match(/(?<![\d:\/.-])\d[\d,]*(?:\.\d{1,2})?(?![\d:\/-])/g) || []).map((t) => Number(t.replace(/,/g, ''))));
  const hit = [...new Set(possible)].filter((n) => seen.has(n));
  return hit.length === 1 ? hit[0] : null;
};
// THE NAME THE PHONE SHOWS (founder 2026-12-30): it is the bank's, not in the QR - but a payment screenshot says "Paid to <name>".
const nameOnProof = (text) => {
  const m = /(?:paid\s+(?:successfully\s+)?to|sent\s+to|transferred\s+to|banking\s+name)\s*[:\-]?\s*([^\n]{0,80})(?:\n\s*([^\n]{0,80}))?/i.exec(String(text || ''));
  if (!m) return null;
  const clean = (s) => String(s || '').replace(/(?:₹|rs\.?|inr)?\s*\d[\d,.]*.*$/i, '').replace(/[^A-Za-z .&'-]/g, ' ').replace(/\s+/g, ' ').trim();
  const name = [m[1], m[2]].map(clean).find((x) => x.replace(/[^A-Za-z]/g, '').length >= 3);
  return name ? name.slice(0, 60) : null;
};
router.put('/name', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
  const b = req.body || {};
  const key = keyOf(b.kind === 'category' ? 'category' : 'vendor', b.name);
  const phoneName = String(b.phoneName || '').trim().slice(0, 60);
  let done = false;
  await prisma.$transaction(async (tx) => {
    const all = await readAll(tx);
    if (!all[key]) return;
    const value = JSON.stringify({ ...all, [key]: { ...all[key], phoneName } });
    await tx.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
    done = true;
  }, { timeout: 20000 });
  if (!done) return res.status(404).json({ error: 'No QR is saved for this yet.' });
  await logAudit({ userId: req.user.id, action: 'Saved UPI QR: name shown on the phone', entity: 'AppSetting', entityId: KEY, toValue: `${String(b.name).slice(0, 80)}: ${phoneName}` }).catch(() => null);
  return res.json({ phoneName });
});

router.post('/read-proof', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
  const attachments = require('../utils/attachments'); // eslint-disable-line global-require
  let stored;
  try { stored = attachments.store((await attachments.parseMultipart(req)).file, { allowWord: true }); } catch (err) { return res.status(400).json({ error: attachments.MESSAGE[err.code] || 'Could not read the upload.' }); }
  let amount = null;
  let payee = null;
  try {
    const { text } = await require('../utils/docCheck').readText({ file: stored.billFile, mime: stored.billMime }); // eslint-disable-line global-require
    payee = nameOnProof(text);
    amount = amountOnProof(text, String(req.query.possible || '').split(',').map(Number).filter((n) => n > 0));
  } catch { amount = null; payee = null; }
  attachments.remove(stored.billFile);
  return res.json({ amount, payee });
});

// BANK DETAILS OF A VENDOR / CATEGORY (founder 2026-12-30: "some we pay by bank - can the details be kept as a PDF or document?").
// The file as given (PDF or a photo); nothing in it is read or typed into the books. Who attached it is kept and logged.
const DOC_KEY = 'accounts.payee-bank-doc';
const docs = async (db = prisma) => {
  const row = await db.appSetting.findUnique({ where: { key: DOC_KEY } });
  try { return (row && JSON.parse(row.value)) || {}; } catch { return {}; }
};
const docKey = (q) => keyOf(q.kind === 'category' ? 'category' : 'vendor', q.name);
router.get('/bank-doc', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const d = (await docs())[docKey(req.query)];
  res.json({ doc: d ? { name: d.fileName, by: d.by, at: d.at } : null });
});
router.get('/bank-doc/file', requirePerm('accounts', 'accounts', 'Office & Expenses', 'view'), async (req, res) => {
  const attachments = require('../utils/attachments'); // eslint-disable-line global-require
  const d = (await docs())[docKey(req.query)];
  const full = d && attachments.resolveStored(d.file);
  if (!full) return res.status(404).json({ error: 'No bank details file is attached.' });
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(d.fileName)}"`);
  return res.sendFile(full);
});
router.post('/bank-doc', requirePerm('accounts', 'accounts', 'Office & Expenses', 'edit'), async (req, res) => {
  const attachments = require('../utils/attachments'); // eslint-disable-line global-require
  const name = String(req.query.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'Say which vendor or category this is for.' });
  let stored;
  try { stored = attachments.store((await attachments.parseMultipart(req)).file, { allowWord: true }); } catch (err) { return res.status(400).json({ error: attachments.MESSAGE[err.code] || 'Could not read the upload.' }); }
  const entry = { fileName: stored.billName, mime: stored.billMime, file: stored.billFile, by: req.user.name || req.user.email || 'Unknown', at: new Date().toISOString() };
  const key = docKey({ kind: req.query.kind, name });
  let old = null;
  await prisma.$transaction(async (tx) => {
    const all = await docs(tx);
    old = all[key] || null;
    const value = JSON.stringify({ ...all, [key]: entry });
    await tx.appSetting.upsert({ where: { key: DOC_KEY }, update: { value }, create: { key: DOC_KEY, value } });
  }, { timeout: 20000 });
  // the replaced file is left on the server: the audit log names it, and a wrong replacement can be put back
  await logAudit({ userId: req.user.id, action: old ? 'Payee bank details changed' : 'Payee bank details attached', entity: 'AppSetting', entityId: DOC_KEY, fromValue: old ? `${name}: ${old.fileName} (${old.file})` : '', toValue: `${name}: ${entry.fileName}` }).catch(() => null);
  return res.json({ doc: { name: entry.fileName, by: entry.by, at: entry.at } });
});

module.exports = router;
module.exports.amountOnProof = amountOnProof;
module.exports.withAmount = withAmount;
module.exports.nameOnProof = nameOnProof;

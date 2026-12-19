// ---------------------------------------------------------------------------
// ACCOUNTS -> SMART SCAN & PAY.  Mounted at /api/smart-pay.  Plan: docs/smart-scan-pay.md
//
// Access = the Office & Expenses rights (Super Admin / Admin / Accountant): view to read, edit to scan and record,
// approve (office.isApprover) to approve company payments and to verify. The person who recorded or paid a payment never
// approves or verifies it.
//
// A payment is only ever "paid" (VERIFIED) through verify (personal UPI, an approver's check of the UTR + proof, ideally
// against the bank statement) or through the bank provider's own status answer (company bank). The OfficeExpense is
// created at that moment and not before. No PIN / password / full account number is received, stored or returned.
// ---------------------------------------------------------------------------
const fs = require('fs');
const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { roleForProduct, SET } = require('../utils/permissions');
const attachments = require('../utils/attachments');
const { toCsv, toXlsx, toPdf } = require('../utils/tabularExport');
const upi = require('../utils/upiQr');
const SP = require('../utils/smartPay');
const provider = require('../utils/smartPayProvider');

const router = express.Router();
router.use(requireAuth);
router.use(requireProduct('accounts'));
const FEATURE = 'Office & Expenses';
router.use(requirePerm('accounts', 'accounts', FEATURE, 'view'));
router.use((req, res, next) => {
  const role = roleForProduct(req.user, 'accounts');
  if (role && SET.ACCOUNTS.includes(role)) return next();
  return res.status(403).json({ error: 'Smart Scan & Pay is open to Super Admin, Admin and Accounts only' });
});
const WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];
router.use((req, res, next) => (WRITE.includes(req.method) ? requirePerm('accounts', 'accounts', FEATURE, 'edit')(req, res, next) : next()));

const office = () => require('./office'); // eslint-disable-line global-require
const actorOf = (u) => u.name || u.email || null;
const isApprover = (u) => office().isApprover(u);
const NOT_APPROVER = 'Only an approver (Super Admin, Admin, or an Accountant with approve on Office & Expenses) may do this.';
const E = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// ---- the row the screen sees (no stored file name, no raw QR) -------------------------------------------------
const present = (p, expenseCodes = {}) => ({
  id: p.id,
  code: p.code,
  method: p.method,
  methodLabel: p.method === SP.METHOD.COMPANY ? 'Company bank' : 'Personal UPI (employee paid)',
  status: p.status,
  statusLabel: SP.LABEL[p.status] || p.status,
  bucket: SP.bucketOf(p.status),
  receiverName: p.receiverName,
  upiId: p.upiId,
  amount: p.amount,
  note: p.note,
  category: p.category,
  vendorId: p.vendorId,
  vendorName: p.vendorName,
  paymentDate: p.paymentDate,
  billNumber: p.billNumber,
  vendorGstin: p.vendorGstin,
  payerName: p.payerName,
  reimbursable: p.reimbursable,
  reimbursedOn: p.reimbursedOn,
  reimbursement: !p.reimbursable ? null : (p.reimbursedOn ? `Reimbursed ${p.reimbursedOn}` : (p.status === 'VERIFIED' ? 'To be reimbursed' : 'Employee-paid, not verified yet')),
  bankAccountLabel: p.bankAccountLabel,
  approvedByName: p.approvedByName,
  approvedAt: p.approvedAt,
  rejectReason: p.rejectReason,
  provider: p.provider,
  providerStatus: p.providerStatus,
  providerCheckedAt: p.providerCheckedAt,
  txnRef: p.txnRef,
  txnRefSource: p.txnRefSource,
  verifiedByName: p.verifiedByName,
  verifiedAt: p.verifiedAt,
  verifyMethod: p.verifyMethod,
  verifyNote: p.verifyNote,
  failReason: p.failReason,
  hasReceipt: !!p.proofFile,
  receiptName: p.proofName,
  expenseId: p.expenseId,
  expenseCode: p.expenseId ? (expenseCodes[p.expenseId] || null) : null,
  createdByName: p.createdByName,
  createdById: p.createdById,
  payerUserId: p.payerUserId,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
});

async function expenseCodesOf(rows) {
  const ids = [...new Set(rows.map((r) => r.expenseId).filter(Boolean))];
  if (!ids.length) return {};
  const ex = await prisma.officeExpense.findMany({ where: { id: { in: ids } }, select: { id: true, expenseCode: true } });
  return Object.fromEntries(ex.map((e) => [e.id, e.expenseCode]));
}

const audit = (req, p, action, from, to, reason) => logAudit({
  userId: req.user.id, actorName: actorOf(req.user), action, entity: 'SmartPayment', entityId: p.id, fromValue: from == null ? null : String(from), toValue: to == null ? null : String(to), reason: reason || null,
});

async function nextCode() {
  const last = await prisma.smartPayment.findMany({ where: { code: { not: null } }, select: { code: true }, orderBy: { code: 'desc' }, take: 1 });
  const n = last.length ? Number(String(last[0].code).replace(/\D/g, '')) || 0 : 0;
  return `SP-${String(n + 1).padStart(6, '0')}`;
}

// ---- filters -----------------------------------------------------------------------------------------------------
function whereOf(q) {
  const w = {};
  if (q.method && Object.values(SP.METHOD).includes(q.method)) w.method = q.method;
  if (q.status) {
    if (['pending', 'failed', 'paid'].includes(q.status)) w.status = { in: q.status === 'pending' ? SP.PENDING : (q.status === 'failed' ? SP.FAILED : ['VERIFIED']) };
    else w.status = String(q.status);
  }
  if (q.category) w.category = String(q.category);
  const day = (s) => (SP.isRealDay(s) ? s : null);
  if (day(q.from) || day(q.to)) w.paymentDate = { ...(day(q.from) ? { gte: q.from } : {}), ...(day(q.to) ? { lte: q.to } : {}) };
  if (q.receipt === '1') w.proofFile = { not: null };
  const text = clip(q.q || q.receiver, 80);
  if (text) w.OR = [{ receiverName: { contains: text } }, { upiId: { contains: text } }, { txnRef: { contains: text } }, { code: { contains: text } }];
  return w;
}

// ---- meta ----------------------------------------------------------------------------------------------------------
router.get('/meta', async (req, res, next) => {
  try {
    const [cats, vendors, groups] = await Promise.all([
      prisma.expenseCategory.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { name: true } }),
      prisma.officeVendor.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true }, take: 2000 }),
      prisma.smartPayment.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const counts = { pending: 0, failed: 0, paid: 0 };
    groups.forEach((g) => { counts[SP.bucketOf(g.status)] += g._count._all; });
    res.json({
      provider: provider.publicStatus(),
      categories: cats.map((c) => c.name),
      vendors,
      canApprove: await isApprover(req.user),
      me: { id: req.user.id, name: actorOf(req.user) },
      statuses: SP.LABEL,
      counts,
    });
  } catch (err) { next(err); }
});

// Server-side check of a scanned QR (the screen sends the raw text; an uploaded image is decoded in the browser, then comes here too).
router.post('/parse', (req, res) => {
  const r = upi.parseUpiQr(req.body && req.body.text);
  if (!r.ok) return E(res, 422, r.error, { code: r.code });
  return res.json(r);
});

// ---- create (the confirm screen's button) --------------------------------------------------------------------------------
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const key = clip(b.idempotencyKey, 80);
    if (key.length < 16) return E(res, 400, 'Refresh the page and scan again (missing the one-time submit key).');
    const same = await prisma.smartPayment.findUnique({ where: { idempotencyKey: key } });
    if (same) return res.status(200).json({ payment: present(same, await expenseCodesOf([same])), duplicate: true, upiLink: same.method === SP.METHOD.PERSONAL ? linkOf(same) : null });

    const qr = upi.parseUpiQr(b.qrRaw);
    if (!qr.ok) return E(res, 422, qr.error, { code: qr.code });
    if (clip(b.upiId, 320).toLowerCase() !== qr.upiId.toLowerCase()) return E(res, 400, 'The UPI ID does not match the scanned QR.');
    if (qr.amount != null && Math.abs(Number(b.amount) - qr.amount) > 0.001) return E(res, 400, 'The amount does not match the amount fixed in the scanned QR.');
    const receiverName = qr.name || clip(b.receiverName, 99);
    const body = {
      receiverName, amount: SP.rupees(b.amount), category: clip(b.category, 120), paymentDate: clip(b.paymentDate, 10), method: b.method,
    };
    const problem = SP.detailsProblem(body);
    if (problem) return E(res, 400, problem);
    const cat = await prisma.expenseCategory.findFirst({ where: { name: body.category, isActive: true } });
    if (!cat) return E(res, 400, `"${body.category}" is not on the expense category list. Pick one from the list.`);

    let vendor = null;
    if (b.vendorId) {
      vendor = await prisma.officeVendor.findUnique({ where: { id: String(b.vendorId) }, select: { id: true, name: true } });
      if (!vendor) return E(res, 400, 'That vendor is not in the vendor list.');
    }
    const company = body.method === SP.METHOD.COMPANY;
    const prov = provider.status();
    if (company && !prov.enabled) {
      return E(res, 409, 'Company bank payments are not switched on: no authorised bank / payment provider is configured yet.', { code: 'PROVIDER_OFF', missing: prov.missing });
    }
    // Same UPI ID and amount a few minutes ago (and not failed) = probably the same payment pressed twice from two screens.
    if (!b.allowDuplicate) {
      const since = new Date(Date.now() - 10 * 60000);
      const near = await prisma.smartPayment.findFirst({
        where: { upiId: qr.upiId, amount: body.amount, createdAt: { gte: since }, status: { notIn: SP.FAILED } }, orderBy: { createdAt: 'desc' },
      });
      if (near) return E(res, 409, `${near.code} already records ${body.amount} to ${qr.upiId} a few minutes ago. If this is a second payment, confirm "pay again".`, { code: 'DUPLICATE', duplicateOf: near.code });
    }
    const data = {
      idempotencyKey: key,
      method: body.method,
      status: company ? SP.ST.PENDING_APPROVAL : SP.ST.AWAITING_PAYMENT,
      receiverName,
      upiId: qr.upiId,
      amount: body.amount,
      note: clip(b.note, 80) || qr.note || null,
      category: cat.name,
      vendorId: vendor ? vendor.id : null,
      vendorName: vendor ? vendor.name : null,
      paymentDate: body.paymentDate,
      billNumber: clip(b.billNumber, 60) || null,
      vendorGstin: clip(b.vendorGstin, 15).toUpperCase() || null,
      qrRaw: clip(b.qrRaw, 2000),
      createdById: req.user.id,
      createdByName: actorOf(req.user),
    };
    if (company) {
      data.bankAccountLabel = prov.accountLabel;
      data.provider = prov.name;
    } else {
      data.reimbursable = true;
      data.payerName = clip(b.payerName, 60) || actorOf(req.user);
      data.payerUserId = !clip(b.payerName, 60) || clip(b.payerName, 60) === actorOf(req.user) ? req.user.id : null;
    }
    let row = null;
    for (let i = 0; i < 5 && !row; i += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        row = await prisma.smartPayment.create({ data: { ...data, code: await nextCode() } });
      } catch (err) {
        if (err.code !== 'P2002') throw err;
        // eslint-disable-next-line no-await-in-loop
        const again = await prisma.smartPayment.findUnique({ where: { idempotencyKey: key } });
        if (again) return res.status(200).json({ payment: present(again), duplicate: true });
      }
    }
    if (!row) return E(res, 503, 'Could not number the payment, try again.');
    await audit(req, row, 'Smart Pay created', '— (new)', `${row.code} · ${row.method} · ${row.receiverName} · ${row.upiId} · Rs ${row.amount} · ${row.category} · ${row.paymentDate}`);
    return res.status(201).json({ payment: present(row), duplicate: false, upiLink: company ? null : linkOf(row) });
  } catch (err) { return next(err); }
});

const linkOf = (p) => upi.buildUpiLink({ upiId: p.upiId, name: p.receiverName, amount: p.amount, note: p.note });

// ---- list / export -----------------------------------------------------------------------------------------------------
router.get('/', async (req, res, next) => {
  try {
    const where = whereOf(req.query);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const [rows, total, sum] = await Promise.all([
      prisma.smartPayment.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: limit, skip: offset }),
      prisma.smartPayment.count({ where }),
      prisma.smartPayment.aggregate({ where, _sum: { amount: true } }),
    ]);
    const codes = await expenseCodesOf(rows);
    res.json({ total, limit, offset, sum: SP.rupees(sum._sum.amount), rows: rows.map((r) => present(r, codes)) });
  } catch (err) { next(err); }
});

const EXPORT_HEADERS = ['Transaction ID', 'Payment ID', 'Receiver', 'UPI ID', 'Amount', 'Method', 'Category', 'Date', 'Status', 'Paid by', 'Reimbursement', 'Receipt', 'Expense ID', 'Verified by'];
async function sendExport(req, res, format) {
  const rows = await prisma.smartPayment.findMany({ where: whereOf(req.query), orderBy: [{ createdAt: 'desc' }], take: 20000 });
  const codes = await expenseCodesOf(rows);
  const table = rows.map((r) => {
    const p = present(r, codes);
    return [p.txnRef || '', p.code, p.receiverName, p.upiId, p.amount, p.methodLabel, p.category, p.paymentDate, p.statusLabel, p.payerName || (r.method === SP.METHOD.COMPANY ? 'Company' : ''), p.reimbursement || '', p.hasReceipt ? 'Yes' : 'No', p.expenseCode || '', p.verifiedByName || ''];
  });
  await logAudit({
    userId: req.user.id, actorName: actorOf(req.user), action: `Smart Pay report exported (${format.toUpperCase()})`, entity: 'SmartPayment', toValue: `${table.length} payment(s)`,
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `smart-pay-payments-${stamp}`;
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(toCsv(EXPORT_HEADERS, table));
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
    return res.send(toPdf(EXPORT_HEADERS, table, { title: 'Smart Scan & Pay - Payment History', subtitle: `${table.length} payment(s) · exported ${new Date().toLocaleString('en-GB')} by ${req.user.name || 'user'}` }));
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  return res.send(toXlsx(EXPORT_HEADERS, table, 'Payments'));
}
['csv', 'xlsx', 'pdf'].forEach((f) => router.get(`/export.${f}`, requirePerm('accounts', 'accounts', FEATURE, 'export'), (req, res, next) => sendExport(req, res, f).catch(next)));

// ---- one payment -----------------------------------------------------------------------------------------------------------
async function load(req, res, next) {
  try {
    const p = await prisma.smartPayment.findUnique({ where: { id: req.params.id } });
    if (!p) return E(res, 404, 'Payment not found');
    req.pay = p;
    return next();
  } catch (err) { return next(err); }
}

router.get('/:id', load, async (req, res, next) => {
  try {
    const p = req.pay;
    const trail = await prisma.auditLog.findMany({ where: { entity: 'SmartPayment', entityId: p.id }, orderBy: { createdAt: 'asc' }, take: 100 });
    res.json({
      payment: present(p, await expenseCodesOf([p])),
      upiLink: p.method === SP.METHOD.PERSONAL && ['AWAITING_PAYMENT'].includes(p.status) ? linkOf(p) : null,
      audit: trail.map((a) => ({ at: a.createdAt, by: a.actorName, action: a.action, from: a.fromValue, to: a.toValue, reason: a.reason })),
    });
  } catch (err) { next(err); }
});

// Move a row only if it is still in the status we read: two people (or two clicks) cannot both win.
async function move(p, to, data = {}) {
  if (!SP.canMove(p.status, to)) return null;
  const r = await prisma.smartPayment.updateMany({ where: { id: p.id, status: p.status }, data: { ...data, status: to } });
  return r.count === 1 ? prisma.smartPayment.findUnique({ where: { id: p.id } }) : null;
}
const CONFLICT = (p) => `This payment is ${SP.LABEL[p.status] || p.status} - it cannot be changed that way.`;

// Personal UPI: after paying in the UPI app, record the real UPI reference and upload the proof. Not "paid" yet - it waits for verification.
router.post('/:id/submit', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (p.method !== SP.METHOD.PERSONAL) return E(res, 400, 'Only a personal UPI payment is recorded this way.');
    if (!['AWAITING_PAYMENT', 'AWAITING_VERIFICATION'].includes(p.status)) return E(res, 409, CONFLICT(p));
    let fields = req.body || {};
    let stored = null;
    if (/^multipart\/form-data/i.test(req.headers['content-type'] || '')) {
      let parsed;
      try { parsed = await attachments.parseMultipart(req); } catch (err) { return E(res, 400, attachments.MESSAGE[err.code] || 'Could not read the upload.'); }
      fields = parsed.fields;
      if (parsed.file) {
        try { stored = attachments.store(parsed.file); } catch (err) { return E(res, 400, attachments.MESSAGE[err.code] || 'Could not store the upload.'); }
      }
    }
    const txnRef = clip(fields.txnRef, 12);
    const bad = SP.proofProblem({ txnRef, hasProof: !!stored || !!p.proofFile }, upi);
    if (bad) { if (stored) attachments.remove(stored.billFile); return E(res, 400, bad); }
    const dupe = await prisma.smartPayment.findFirst({ where: { txnRef, id: { not: p.id } }, select: { code: true } });
    if (dupe) { if (stored) attachments.remove(stored.billFile); return E(res, 409, `This UPI reference is already recorded on ${dupe.code}. The same transaction cannot be recorded twice.`, { code: 'DUPLICATE_REF' }); }
    const data = { txnRef, txnRefSource: 'ENTERED', failReason: null };
    if (stored) Object.assign(data, { proofName: stored.billName, proofMime: stored.billMime, proofSize: stored.billSize, proofFile: stored.billFile, proofAt: new Date() });
    let row;
    if (p.status === 'AWAITING_PAYMENT') row = await move(p, 'AWAITING_VERIFICATION', data);
    else row = (await prisma.smartPayment.updateMany({ where: { id: p.id, status: p.status }, data })).count ? await prisma.smartPayment.findUnique({ where: { id: p.id } }) : null;
    if (!row) { if (stored) attachments.remove(stored.billFile); return E(res, 409, 'Someone else just changed this payment. Reload and check.'); }
    if (stored && p.proofFile) attachments.remove(p.proofFile);
    await audit(req, row, 'Smart Pay reference and proof recorded', p.txnRef || '—', `UTR ${txnRef} · proof ${row.proofName}`);
    return res.json({ payment: present(row) });
  } catch (err) {
    if (err && err.code === 'P2002') return E(res, 409, 'This UPI reference is already recorded on another payment.', { code: 'DUPLICATE_REF' });
    return next(err);
  }
});

// The employee came back and says it did not go through: nothing was paid, nothing is booked.
router.post('/:id/cancel', load, async (req, res, next) => {
  try {
    const p = req.pay;
    const approver = await isApprover(req.user);
    if (!approver && String(p.createdById) !== String(req.user.id)) return E(res, 403, 'Only the person who recorded this payment, or an approver, can cancel it.');
    const reason = clip(req.body && req.body.reason, 200);
    if (!reason) return E(res, 400, 'Say why it is being cancelled.');
    const row = await move(p, p.status === 'AWAITING_PAYMENT' && req.body && req.body.failed ? 'FAILED' : 'CANCELLED', { failReason: reason });
    if (!row) return E(res, 409, CONFLICT(p));
    await audit(req, row, `Smart Pay ${row.status === 'FAILED' ? 'failed' : 'cancelled'}`, p.status, row.status, reason);
    return res.json({ payment: present(row) });
  } catch (err) { return next(err); }
});

// The expense this payment becomes, created only when the payment is VERIFIED. Returns the expense.
async function bookExpense(p, by) {
  const o = office();
  const now = new Date();
  const personal = p.method === SP.METHOD.PERSONAL;
  const data = {
    category: p.category,
    monthlyAmount: p.amount,
    gstAmount: 0,
    tdsAmount: 0,
    recurring: false,
    frequency: 'One-Time',
    vendor: p.vendorName || p.receiverName,
    expenseDate: p.paymentDate,
    paymentDate: p.paymentDate,
    paymentMode: personal ? 'UPI' : 'Bank Transfer',
    entryKind: 'expense',
    description: p.note || null,
    billNumber: p.billNumber || null,
    vendorGstin: p.vendorGstin || null,
    notes: `Smart Scan & Pay ${p.code} · UPI ${p.upiId} · ref ${p.txnRef}${personal ? ` · paid by ${p.payerName || 'employee'} (to be reimbursed)` : ' · company bank'}`,
    approvalStatus: 'PAID',
    paidStatus: 'Paid',
    approvedById: by.id,
    approvedBy: actorOf(by),
    approvedAt: now,
    paidById: by.id,
    paidAt: now,
    createdById: p.createdById || by.id,
    paidByPerson: personal ? (p.payerName || null) : null,
  };
  // The proof is copied, so replacing / deleting it on the expense never removes the payment's own receipt.
  const full = p.proofFile && attachments.resolveStored(p.proofFile);
  if (full) {
    try {
      const s = attachments.store({ filename: p.proofName, contentType: p.proofMime, data: fs.readFileSync(full) });
      Object.assign(data, { proofName: s.billName, proofMime: s.billMime, proofSize: s.billSize, proofFile: s.billFile, proofAt: now.toISOString().slice(0, 10), proofBy: actorOf(by) });
    } catch { /* the receipt stays on the payment; the expense is still booked */ }
  }
  await require('../utils/vendorMaster').attachVendor(data, { vendorId: p.vendorId || null }); // eslint-disable-line global-require
  return o.createWithCode(data);
}

// VERIFIED: one place. Sets the paid state, then books the expense; if booking fails the payment goes back to what it was.
async function finalize(req, p, to, extra) {
  const row = await move(p, to, extra);
  if (!row) return { error: 'Someone else just changed this payment. Reload and check.' };
  try {
    const ex = await bookExpense(row, req.user);
    const done = await prisma.smartPayment.update({ where: { id: row.id }, data: { expenseId: ex.id } });
    await audit(req, done, 'Smart Pay verified - paid', p.status, 'VERIFIED', `${done.verifyMethod} · ref ${done.txnRef} · expense ${ex.expenseCode || ex.id}`);
    if (ex.vendorId) require('../utils/vendorPosting').syncExpense(ex.id, { id: req.user.id, name: actorOf(req.user) }).catch((e) => console.error('[vendor-post]', e && e.message)); // eslint-disable-line global-require, no-console
    await logAudit({
      userId: req.user.id, actorName: actorOf(req.user), action: 'Expense Created', entity: 'OfficeExpense', entityId: ex.id, fromValue: '— (new)', toValue: `${ex.expenseCode || ''} · ${ex.expenseDate} · ${ex.category} · ${ex.vendor} · Rs ${ex.monthlyAmount} · Smart Scan & Pay ${done.code}`,
    });
    return { row: done };
  } catch (err) {
    await prisma.smartPayment.updateMany({ where: { id: row.id, status: 'VERIFIED', expenseId: null }, data: { status: p.status, verifiedById: null, verifiedByName: null, verifiedAt: null, verifyMethod: null, verifyNote: null, bankTxnId: null } });
    console.error('[smart-pay] could not book the expense for %s: %s', p.code, err && err.message); // eslint-disable-line no-console
    return { error: 'The payment could not be booked in Expenses, so it stays unverified. Try again.' };
  }
}

// Personal UPI: an approver (not the person who recorded / paid) verifies it.
//   BANK_STATEMENT  the UTR is on an imported statement debit of the same amount (found by the server, not typed)
//   PROOF_CHECKED   the approver looked at the UPI reference and screenshot; a note is required
router.post('/:id/verify', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (!(await isApprover(req.user))) return E(res, 403, NOT_APPROVER);
    if (p.method !== SP.METHOD.PERSONAL) return E(res, 400, 'A company bank payment is verified by the bank provider, not by hand.');
    if (p.status !== 'AWAITING_VERIFICATION') return E(res, 409, CONFLICT(p));
    if (SP.selfApproval(p, req.user.id)) return E(res, 403, 'The person who recorded or paid this cannot verify it. Another approver must.', { code: 'SELF_APPROVAL' });
    if (!p.txnRef || !p.proofFile) return E(res, 400, 'The UPI reference and the proof are not both recorded yet.');
    const how = String(req.body && req.body.method || '');
    const extra = { verifiedById: req.user.id, verifiedByName: actorOf(req.user), verifiedAt: new Date(), verifyNote: clip(req.body && req.body.note, 300) || null };
    if (how === 'BANK_STATEMENT') {
      const d = Date.parse(`${p.paymentDate}T00:00:00Z`);
      const iso = (t) => new Date(t).toISOString().slice(0, 10);
      const lines = await prisma.bankTransaction.findMany({
        where: { type: 'Debit', date: { gte: iso(d - 7 * 864e5), lte: iso(d + 7 * 864e5) }, amount: { gte: p.amount - 0.5, lte: p.amount + 0.5 } }, take: 500,
      });
      const hit = SP.matchStatementLine(lines, p);
      if (!hit) return E(res, 409, 'No imported bank statement debit with this UPI reference and amount was found (within 7 days of the payment date). Import the statement first, or verify by checking the proof.', { code: 'NO_STATEMENT_LINE' });
      Object.assign(extra, { verifyMethod: 'BANK_STATEMENT', bankTxnId: hit.id });
    } else if (how === 'PROOF_CHECKED') {
      if (clip(req.body && req.body.note, 300).length < 5) return E(res, 400, 'Write what you checked (at least a few words) - the proof and the UPI reference.');
      extra.verifyMethod = 'PROOF_CHECKED';
    } else return E(res, 400, 'Choose how it was verified: bank statement, or proof checked.');
    const r = await finalize(req, p, 'VERIFIED', extra);
    if (r.error) return E(res, 409, r.error);
    return res.json({ payment: present(r.row, await expenseCodesOf([r.row])) });
  } catch (err) { return next(err); }
});

// An approver says the payment is wrong / not made: personal -> FAILED, company awaiting approval -> REJECTED.
router.post('/:id/reject', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (!(await isApprover(req.user))) return E(res, 403, NOT_APPROVER);
    const reason = clip(req.body && req.body.reason, 200);
    if (!reason) return E(res, 400, 'Say why it is rejected.');
    const to = p.method === SP.METHOD.COMPANY && p.status === 'PENDING_APPROVAL' ? 'REJECTED' : 'FAILED';
    const row = await move(p, to, to === 'REJECTED' ? { rejectReason: reason, failReason: reason } : { failReason: reason });
    if (!row) return E(res, 409, CONFLICT(p));
    await audit(req, row, `Smart Pay ${to === 'REJECTED' ? 'rejected' : 'failed'}`, p.status, to, reason);
    return res.json({ payment: present(row) });
  } catch (err) { return next(err); }
});

// Company bank: approval (a different person from the one who asked), then a separate "send".
router.post('/:id/approve', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (!(await isApprover(req.user))) return E(res, 403, NOT_APPROVER);
    if (p.method !== SP.METHOD.COMPANY) return E(res, 400, 'Only a company bank payment needs this approval.');
    if (p.status !== 'PENDING_APPROVAL') return E(res, 409, CONFLICT(p));
    if (SP.selfApproval(p, req.user.id)) return E(res, 403, 'The person who requested this payment cannot approve it. Another approver must.', { code: 'SELF_APPROVAL' });
    const row = await move(p, 'APPROVED', { approvedById: req.user.id, approvedByName: actorOf(req.user), approvedAt: new Date() });
    if (!row) return E(res, 409, 'Someone else just changed this payment. Reload and check.');
    await audit(req, row, 'Smart Pay approved', p.status, 'APPROVED', `Rs ${row.amount} to ${row.receiverName} (${row.upiId})`);
    return res.json({ payment: present(row) });
  } catch (err) { return next(err); }
});

async function applyProviderAnswer(req, p, answer) {
  const base = { providerStatus: String(answer.status || '').slice(0, 30), providerCheckedAt: new Date() };
  const to = SP.afterProvider(p.status, answer);
  if (to === 'VERIFIED') {
    return finalize(req, p, 'VERIFIED', {
      ...base, txnRef: clip(answer.bankRef, 35), txnRefSource: 'PROVIDER', verifyMethod: 'PROVIDER_API', verifiedById: req.user.id, verifiedByName: `${provider.status().name} (confirmed by the bank provider)`, verifiedAt: new Date(),
    });
  }
  if (to === 'FAILED') {
    const row = await move(p, 'FAILED', { ...base, failReason: clip(answer.reason, 200) || 'The bank provider reported the payment as failed.' });
    if (row) await audit(req, row, 'Smart Pay failed (bank provider)', p.status, 'FAILED', row.failReason);
    return row ? { row } : { error: 'Someone else just changed this payment. Reload and check.' };
  }
  await prisma.smartPayment.update({ where: { id: p.id }, data: base });
  return { row: await prisma.smartPayment.findUnique({ where: { id: p.id } }), pending: true };
}

router.post('/:id/send', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (!(await isApprover(req.user))) return E(res, 403, NOT_APPROVER);
    if (p.method !== SP.METHOD.COMPANY) return E(res, 400, 'Only a company bank payment is sent to the bank.');
    if (p.status !== 'APPROVED') return E(res, 409, CONFLICT(p));
    const prov = provider.status();
    if (!prov.enabled) return E(res, 409, 'Company bank payments are not switched on: no authorised bank / payment provider is configured yet.', { code: 'PROVIDER_OFF', missing: prov.missing });
    const sent = await move(p, 'SENT', { sentAt: new Date(), provider: prov.name });
    if (!sent) return E(res, 409, 'Someone else just changed this payment. Reload and check.');
    let answer;
    try {
      answer = await prov.adapter.createPayout({
        ref: sent.code, amount: sent.amount, upiId: sent.upiId, name: sent.receiverName, note: sent.note, idempotencyKey: sent.idempotencyKey, env: process.env,
      });
    } catch (err) {
      // The adapter is idempotent on idempotencyKey, so going back to APPROVED makes "send" safe to press again.
      await prisma.smartPayment.updateMany({ where: { id: sent.id, status: 'SENT' }, data: { status: 'APPROVED', sentAt: null, failReason: `The bank provider could not be reached: ${clip(err && err.message, 120)}` } });
      await audit(req, sent, 'Smart Pay send failed (provider not reached)', 'SENT', 'APPROVED', clip(err && err.message, 200));
      return E(res, 502, 'The bank provider could not be reached. Nothing was marked paid; try again.');
    }
    await prisma.smartPayment.update({ where: { id: sent.id }, data: { providerRef: clip(answer && answer.providerRef, 80) || null } });
    await audit(req, sent, 'Smart Pay sent to bank', 'APPROVED', 'SENT', `${prov.name} · ${clip(answer && answer.providerRef, 80) || 'no provider id'}`);
    const cur = await prisma.smartPayment.findUnique({ where: { id: sent.id } });
    const r = await applyProviderAnswer(req, cur, answer || { status: 'PENDING' });
    if (r.error) return E(res, 409, r.error);
    return res.json({ payment: present(r.row, await expenseCodesOf([r.row])), pending: !!r.pending });
  } catch (err) { return next(err); }
});

// Ask the bank provider for the real status of a payment that was sent.
router.post('/:id/refresh', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (p.method !== SP.METHOD.COMPANY || p.status !== 'SENT') return E(res, 409, 'Only a payment that was sent to the bank has a status to check.');
    const prov = provider.status();
    if (!prov.enabled) return E(res, 409, 'The bank provider is not configured, so the status cannot be checked.', { code: 'PROVIDER_OFF', missing: prov.missing });
    let answer;
    try { answer = await prov.adapter.getStatus({ providerRef: p.providerRef, env: process.env }); } catch (err) { return E(res, 502, 'The bank provider could not be reached. The payment stays "Sent to bank".'); }
    const r = await applyProviderAnswer(req, p, answer || { status: 'PENDING' });
    if (r.error) return E(res, 409, r.error);
    return res.json({ payment: present(r.row, await expenseCodesOf([r.row])), pending: !!r.pending });
  } catch (err) { return next(err); }
});

// Employee reimbursement: the office sent the money back. Uses the expense's existing "paid by a person / sent back" fields.
router.post('/:id/reimburse', load, async (req, res, next) => {
  try {
    const p = req.pay;
    if (!(await isApprover(req.user))) return E(res, 403, NOT_APPROVER);
    if (!p.reimbursable || p.status !== 'VERIFIED' || !p.expenseId) return E(res, 409, 'Only a verified employee-paid payment can be marked reimbursed.');
    const day = clip(req.body && req.body.date, 10) || SP.todayIst();
    if (!SP.isRealDay(day) || day > SP.todayIst()) return E(res, 400, 'Give the date the money was sent back (not in the future).');
    await prisma.officeExpense.update({ where: { id: p.expenseId }, data: { personSettledOn: day, updatedById: req.user.id } });
    const row = await prisma.smartPayment.update({ where: { id: p.id }, data: { reimbursedOn: day } });
    await audit(req, row, 'Smart Pay reimbursement recorded', p.reimbursedOn || 'to be reimbursed', `sent back ${day}`);
    return res.json({ payment: present(row, await expenseCodesOf([row])) });
  } catch (err) { return next(err); }
});

// The receipt (uploaded proof). Same file rules as an expense proof.
router.get('/:id/receipt', load, (req, res) => {
  const p = req.pay;
  if (!p.proofFile) return E(res, 404, 'No receipt was uploaded for this payment.');
  const full = attachments.resolveStored(p.proofFile);
  if (!full) return E(res, 404, 'The receipt file is no longer on the server.');
  res.setHeader('Content-Type', p.proofMime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${attachments.safeDisplayName(p.proofName)}"`);
  return res.sendFile(full);
});

module.exports = router;

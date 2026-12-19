// Smart Scan & Pay end to end: the real router + the real auth + permission engine over a THROW-AWAY database
// (migrated from prisma/migrations and seeded; never the live one).  node backend/test-fixtures/smartPayFlow.test.js
// The only test double is the bank provider's adapter (a company payment cannot be exercised without one, and none ships).
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');

const BACK = path.resolve(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpay-'));
const dbFile = path.join(work, 't.db');
const env = { ...process.env, DATABASE_URL: `file:${dbFile.split(path.sep).join('/')}`, JWT_SECRET: 'test-secret-not-real', UPLOAD_DIR: path.join(work, 'uploads'), TEST_MODE: '1', TEAMLINK_SANDBOX: '1' };
fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });
Object.assign(process.env, env);
const sh = (args) => { const r = spawnSync(process.execPath, args, { cwd: BACK, env, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`); };
sh([path.join(BACK, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy']);
sh([path.join(BACK, 'prisma', 'seed.js')]);

const express = require('express');
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const provider = require('../src/utils/smartPayProvider');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const QR = (pa, extra = '') => `upi://pay?pa=${pa}&pn=Ramesh%20Stores${extra}`;
let n = 0;
const key = () => `test-key-${Date.now()}-${(n += 1)}-abcdefgh`;

async function main() {
  const app = express();
  app.use(express.json());
  app.use('/api/smart-pay', require('../src/routes/smartPay'));
  app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'server error' }); }); // eslint-disable-line no-unused-vars
  const server = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/smart-pay`;

  const byEmail = async (e) => prisma.user.findUnique({ where: { email: e } });
  const admin = await byEmail('admin@teamlink.test');
  const acct = await byEmail('accountant@teamlink.test');
  const emp = await byEmail('employee@teamlink.test');
  // a second approver (an Admin), so "somebody else approves" can be tested
  const admin2 = await prisma.user.create({ data: { name: 'Second Admin', email: 'admin2@teamlink.test', passwordHash: 'not-a-login', role: 'ADMIN', accountsAccess: true, accountsRole: 'ADMIN', status: 'Active' } });
  const tok = (u) => jwt.sign({ id: u.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (u, method, p, body, raw) => {
    const headers = u ? { Authorization: `Bearer ${tok(u)}` } : {};
    let payload;
    if (body instanceof FormData) payload = body; else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers, body: payload });
    if (raw) return r;
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, body: json, text };
  };
  const ok = (r, s = 200) => { assert.equal(r.status, s, `${r.status} ${r.text}`); return r.body; };
  const say = (m) => console.log(`PASS  ${m}`);

  // ---- access ---------------------------------------------------------------------------------------------------------
  assert.equal((await call(null, 'GET', '/meta')).status, 401); say('no login -> 401');
  assert.equal((await call(emp, 'GET', '/meta')).status, 403); say('an employee without Accounts access -> 403');
  assert.equal((await call(emp, 'POST', '/', { idempotencyKey: key() })).status, 403); say('an employee cannot create a payment');
  const meta = ok(await call(admin, 'GET', '/meta'));
  assert.equal(meta.provider.enabled, false); assert.ok(meta.provider.missing.length >= 3); assert.ok(meta.categories.length > 3);
  
  assert.equal(meta.canApprove, true); say('meta: provider is OFF and lists what is missing; categories come from Office & Expenses');
  const cat = meta.categories[0];
  const accMeta = ok(await call(acct, 'GET', '/meta'));
  console.log(`      (accountant canApprove = ${accMeta.canApprove})`);

  // ---- QR parsing on the server ----------------------------------------------------------------------------------------------
  assert.equal(ok(await call(admin, 'POST', '/parse', { text: QR('ramesh@okhdfcbank', '&am=10') })).amount, 10);
  const badQr = await call(admin, 'POST', '/parse', { text: 'https://evil.example/pay' });
  assert.equal(badQr.status, 422); assert.equal(badQr.body.code, 'NOT_UPI'); say('server parses a valid QR and refuses a non-UPI one with a clear message');

  // ---- create: validation -----------------------------------------------------------------------------------------------------
  const good = (over = {}) => ({ idempotencyKey: key(), qrRaw: QR('ramesh@okhdfcbank'), upiId: 'ramesh@okhdfcbank', receiverName: 'x', amount: 250, note: 'Tea', category: cat, method: 'PERSONAL_UPI', paymentDate: '2026-12-18', payerName: 'Meera Iyer', ...over });
  assert.equal((await call(admin, 'POST', '/', good({ idempotencyKey: 'short' }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ qrRaw: 'hello' }))).status, 422);
  assert.equal((await call(admin, 'POST', '/', good({ upiId: 'other@ybl' }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ qrRaw: QR('ramesh@okhdfcbank', '&am=99'), amount: 250 }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ category: 'Not a category' }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ category: '' }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ paymentDate: '2099-01-01' }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ amount: 0 }))).status, 400);
  assert.equal((await call(admin, 'POST', '/', good({ method: 'CASH' }))).status, 400);
  assert.equal(await prisma.smartPayment.count(), 0); say('every bad confirm-screen submission is refused and nothing is saved');

  // ---- company bank is off ------------------------------------------------------------------------------------------------------
  const off = await call(admin, 'POST', '/', good({ method: 'COMPANY_BANK' }));
  assert.equal(off.status, 409); assert.equal(off.body.code, 'PROVIDER_OFF'); assert.ok(off.body.missing.length);
  assert.equal(await prisma.smartPayment.count(), 0); say('company bank payment is refused while no provider is configured (nothing saved, no fake success)');

  // ---- personal UPI: create, idempotency, duplicates -----------------------------------------------------------------------------
  const body1 = good();
  const c1 = ok(await call(admin, 'POST', '/', body1), 201);
  assert.equal(c1.payment.status, 'AWAITING_PAYMENT'); assert.equal(c1.payment.reimbursable, true); assert.equal(c1.payment.code, 'SP-000001');
  assert.equal(c1.payment.receiverName, 'Ramesh Stores', 'the QR name wins over the typed one');
  assert.match(c1.upiLink, /^upi:\/\/pay\?pa=ramesh%40okhdfcbank&pn=Ramesh%20Stores&am=250\.00&cu=INR&tn=Tea$/);
  const c1b = ok(await call(admin, 'POST', '/', body1), 200);
  assert.equal(c1b.duplicate, true); assert.equal(c1b.payment.id, c1.payment.id);
  assert.equal(await prisma.smartPayment.count(), 1); say('same one-time key twice -> one payment (idempotent), UPI link is built from the confirmed details');
  const near = await call(admin, 'POST', '/', good());
  assert.equal(near.status, 409); assert.equal(near.body.code, 'DUPLICATE'); assert.equal(await prisma.smartPayment.count(), 1);
  const again = ok(await call(admin, 'POST', '/', good({ allowDuplicate: true })), 201);
  assert.equal(await prisma.smartPayment.count(), 2); say('the same UPI ID + amount a minute later is stopped unless "pay again" is confirmed');
  assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: 'Smart Scan & Pay' } } }), 0); say('nothing is booked in Expenses for a payment that is not verified');

  // ---- record reference + proof --------------------------------------------------------------------------------------------------------
  const form = (ref, withFile = true, type = 'image/png', data = png) => { const f = new FormData(); if (ref != null) f.append('txnRef', ref); if (withFile) f.append('file', new Blob([data], { type }), 'receipt.png'); return f; };
  const id1 = c1.payment.id;
  assert.equal((await call(admin, 'POST', `/${id1}/submit`, form('123'))).status, 400);
  assert.equal((await call(admin, 'POST', `/${id1}/submit`, form('412345678901', false))).status, 400);
  assert.equal((await call(admin, 'POST', `/${id1}/submit`, form('412345678901', true, 'text/html', Buffer.from('<html>')))).status, 400);
  assert.equal((await call(admin, 'POST', `/${id1}/submit`, form('412345678901', true, 'image/png', Buffer.from('not really a png')))).status, 400);
  assert.equal((await call(admin, 'POST', `/${id1}/verify`, { method: 'PROOF_CHECKED', note: 'looked at it' })).status, 409, 'cannot verify before reference + proof');
  const s1 = ok(await call(admin, 'POST', `/${id1}/submit`, form('412345678901')));
  assert.equal(s1.payment.status, 'AWAITING_VERIFICATION'); assert.equal(s1.payment.hasReceipt, true); assert.equal(s1.payment.txnRef, '412345678901');
  assert.equal(JSON.stringify(s1).includes('proofFile'), false); say('reference + proof: bad reference / no file / wrong type / fake image refused; good one waits for verification, stored file name never exposed');
  const id2 = again.payment.id;
  const dupRef = await call(admin, 'POST', `/${id2}/submit`, form('412345678901'));
  assert.equal(dupRef.status, 409); assert.equal(dupRef.body.code, 'DUPLICATE_REF'); say('the same UPI reference cannot be recorded on two payments');
  const rc = await call(admin, 'GET', `/${id1}/receipt?inline=1`, null, true);
  assert.equal(rc.status, 200); assert.equal(rc.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await rc.arrayBuffer()).length, png.length);
  assert.equal((await call(admin, 'GET', `/${id2}/receipt`, null, true)).status, 404); say('receipt downloads; a payment with none says so');

  // ---- verification: not by the person who recorded it, never without evidence --------------------------------------------------------
  const self = await call(admin, 'POST', `/${id1}/verify`, { method: 'PROOF_CHECKED', note: 'I checked the screenshot' });
  assert.equal(self.status, 403); assert.equal(self.body.code, 'SELF_APPROVAL');
  assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: 'SP-000001' } } }), 0);
  assert.equal((await call(admin2, 'POST', `/${id1}/verify`, { method: 'PROOF_CHECKED', note: 'ok' })).status, 400, 'a note of a few words is required');
  assert.equal((await call(admin2, 'POST', `/${id1}/verify`, { method: 'whatever' })).status, 400);
  const noLine = await call(admin2, 'POST', `/${id1}/verify`, { method: 'BANK_STATEMENT' });
  assert.equal(noLine.status, 409); assert.equal(noLine.body.code, 'NO_STATEMENT_LINE');
  assert.equal((await prisma.smartPayment.findUnique({ where: { id: id1 } })).status, 'AWAITING_VERIFICATION'); say('the recorder cannot verify; no statement line / no note = still not paid');

  // verify against a real imported statement line (a bank account + a debit with the UTR in its narration)
  const bank = await prisma.bankAccount.create({ data: { bank: 'Test Bank', name: 'Test current', accNo: '000111222333' } });
  const line = await prisma.bankTransaction.create({ data: { date: '2026-12-18', description: 'UPI/412345678901/RAMESH STORES', type: 'Debit', amount: 250, bankAccountId: bank.id } });
  const v1 = ok(await call(admin2, 'POST', `/${id1}/verify`, { method: 'BANK_STATEMENT' }));
  assert.equal(v1.payment.status, 'VERIFIED'); assert.equal(v1.payment.verifyMethod, 'BANK_STATEMENT'); assert.ok(v1.payment.expenseCode);
  assert.equal((await prisma.smartPayment.findUnique({ where: { id: id1 } })).bankTxnId, line.id);
  const ex = await prisma.officeExpense.findUnique({ where: { id: v1.payment.expenseId } });
  assert.equal(ex.approvalStatus, 'PAID'); assert.equal(ex.paymentMode, 'UPI'); assert.equal(ex.monthlyAmount, 250); assert.equal(ex.category, cat);
  assert.equal(ex.vendor, 'Ramesh Stores'); assert.equal(ex.paidByPerson, 'Meera Iyer'); assert.equal(ex.personSettledOn, null); assert.equal(ex.paymentDate, '2026-12-18');
  assert.ok(ex.proofFile && ex.proofFile !== (await prisma.smartPayment.findUnique({ where: { id: id1 } })).proofFile, 'the expense holds its own copy of the proof');
  assert.equal(v1.payment.reimbursement, 'To be reimbursed'); say('verified against the bank statement -> Paid expense booked, employee-paid & to be reimbursed, proof copied, statement line recorded');
  assert.equal((await call(admin2, 'POST', `/${id1}/verify`, { method: 'PROOF_CHECKED', note: 'again please' })).status, 409); say('a verified payment cannot be verified (or booked) twice');
  assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: 'SP-000001' } } }), 1);

  // ---- reimbursement -----------------------------------------------------------------------------------------------------------------------
  const rb = ok(await call(admin2, 'POST', `/${id1}/reimburse`, { date: '2026-12-19' }));
  assert.equal(rb.payment.reimbursedOn, '2026-12-19'); assert.match(rb.payment.reimbursement, /Reimbursed/);
  assert.equal((await prisma.officeExpense.findUnique({ where: { id: ex.id } })).personSettledOn, '2026-12-19');
  assert.equal((await call(admin2, 'POST', `/${id2}/reimburse`, { date: '2026-12-19' })).status, 409); say('reimbursement is recorded on the payment AND on the expense (existing "sent back" field); only for verified payments');

  // ---- personal: failed / cancelled create nothing ---------------------------------------------------------------------------------------------
  assert.equal((await call(admin, 'POST', `/${id2}/cancel`, {})).status, 400);
  const cx = ok(await call(admin, 'POST', `/${id2}/cancel`, { reason: 'Payment failed in the UPI app', failed: true }));
  assert.equal(cx.payment.status, 'FAILED'); assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: 'SP-000002' } } }), 0);
  assert.equal((await call(admin, 'POST', `/${id2}/submit`, form('412345678999'))).status, 409); say('a failed payment is final and books nothing');
  // an approver rejects a submitted proof
  const p3 = ok(await call(admin, 'POST', '/', good({ amount: 75, qrRaw: QR('chai@paytm') , upiId: 'chai@paytm' })), 201);
  ok(await call(admin, 'POST', `/${p3.payment.id}/submit`, form('412345678222')));
  assert.equal((await call(admin2, 'POST', `/${p3.payment.id}/reject`, {})).status, 400);
  assert.equal(ok(await call(admin2, 'POST', `/${p3.payment.id}/reject`, { reason: 'Screenshot is for a different amount' })).payment.status, 'FAILED'); say('an approver can reject a submitted proof (reason required)');

  // ---- company bank with a provider (test double for the adapter only) ----------------------------------------------------------------------------
  const calls = { create: 0, status: 0 }; let answer = { status: 'PENDING' }; let failCreate = false;
  const adapter = {
    requiredEnv: [],
    async createPayout(x) { calls.create += 1; if (failCreate) throw new Error('network down'); assert.ok(x.idempotencyKey); return { providerRef: `PRV-${x.ref}`, status: 'PENDING' }; },
    async getStatus() { calls.status += 1; return answer; },
  };
  const realStatus = provider.status; const realPublic = provider.publicStatus;
  provider.status = () => ({ name: 'testbank', enabled: true, missing: [], accountLabel: 'TEST BANK ••••1234', adapter });
  provider.publicStatus = () => ({ provider: 'testbank', enabled: true, missing: [], accountLabel: 'TEST BANK ••••1234' });
  const m2 = ok(await call(admin, 'GET', '/meta')); assert.equal(m2.provider.enabled, true); assert.equal(JSON.stringify(m2).includes('adapter'), false);
  const cb = ok(await call(admin, 'POST', '/', good({ method: 'COMPANY_BANK', amount: 5000, qrRaw: QR('vendor@icici'), upiId: 'vendor@icici' })), 201);
  const cid = cb.payment.id;
  assert.equal(cb.payment.status, 'PENDING_APPROVAL'); assert.equal(cb.payment.bankAccountLabel, 'TEST BANK ••••1234'); assert.equal(cb.upiLink, null); assert.equal(cb.payment.reimbursable, false);
  assert.equal((await call(admin2, 'POST', `/${cid}/send`, {})).status, 409, 'cannot send before approval');
  assert.equal((await call(admin, 'POST', `/${cid}/approve`, {})).status, 403, 'the requester cannot approve their own payment');
  assert.equal((await call(emp, 'POST', `/${cid}/approve`, {})).status, 403);
  const ap = ok(await call(admin2, 'POST', `/${cid}/approve`, {})); assert.equal(ap.payment.status, 'APPROVED'); assert.equal(calls.create, 0, 'approval alone sends nothing to the bank');
  failCreate = true;
  const nr = await call(admin2, 'POST', `/${cid}/send`, {});
  assert.equal(nr.status, 502); assert.equal((await prisma.smartPayment.findUnique({ where: { id: cid } })).status, 'APPROVED', 'a provider that could not be reached leaves it Approved, not paid');
  failCreate = false;
  const sent = ok(await call(admin2, 'POST', `/${cid}/send`, {}));
  assert.equal(sent.payment.status, 'SENT'); assert.equal(sent.pending, true); assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: 'SP-00000' + '4' } } }), 0);
  assert.equal((await call(admin2, 'POST', `/${cid}/send`, {})).status, 409, 'cannot be sent twice');
  const pend = ok(await call(admin2, 'POST', `/${cid}/refresh`, {})); assert.equal(pend.payment.status, 'SENT'); assert.equal(pend.pending, true);
  answer = { status: 'SUCCESS' }; // success with no bank reference is not enough
  assert.equal(ok(await call(admin2, 'POST', `/${cid}/refresh`, {})).payment.status, 'SENT');
  answer = { status: 'SUCCESS', bankRef: 'UTR20261219000123' };
  const paid = ok(await call(admin2, 'POST', `/${cid}/refresh`, {}));
  assert.equal(paid.payment.status, 'VERIFIED'); assert.equal(paid.payment.txnRef, 'UTR20261219000123'); assert.equal(paid.payment.txnRefSource, 'PROVIDER'); assert.equal(paid.payment.verifyMethod, 'PROVIDER_API');
  const cex = await prisma.officeExpense.findUnique({ where: { id: paid.payment.expenseId } });
  assert.equal(cex.paymentMode, 'Bank Transfer'); assert.equal(cex.approvalStatus, 'PAID'); assert.equal(cex.paidByPerson, null); assert.equal(cex.monthlyAmount, 5000);
  say('company payment: approval by someone else -> send -> provider pending -> provider success WITH bank reference -> verified, expense booked as company-paid');
  assert.equal((await call(admin2, 'POST', `/${cid}/refresh`, {})).status, 409);
  // a failure from the bank books nothing
  const cf = ok(await call(admin, 'POST', '/', good({ method: 'COMPANY_BANK', amount: 700, qrRaw: QR('vendor2@icici'), upiId: 'vendor2@icici' })), 201);
  ok(await call(admin2, 'POST', `/${cf.payment.id}/approve`, {})); ok(await call(admin2, 'POST', `/${cf.payment.id}/send`, {}));
  answer = { status: 'FAILED', reason: 'Beneficiary bank rejected' };
  const failed = ok(await call(admin2, 'POST', `/${cf.payment.id}/refresh`, {}));
  assert.equal(failed.payment.status, 'FAILED'); assert.match(failed.payment.failReason, /rejected/);
  assert.equal(await prisma.officeExpense.count({ where: { notes: { contains: failed.payment.code } } }), 0); say('a provider failure is recorded as Failed and books nothing');
  // a rejected request
  const cr = ok(await call(admin, 'POST', '/', good({ method: 'COMPANY_BANK', amount: 90, qrRaw: QR('vendor3@icici'), upiId: 'vendor3@icici' })), 201);
  assert.equal(ok(await call(admin2, 'POST', `/${cr.payment.id}/reject`, { reason: 'Not approved by the founder' })).payment.status, 'REJECTED');
  provider.status = realStatus; provider.publicStatus = realPublic;
  assert.equal((await call(admin2, 'POST', `/${cid}/send`, {})).status, 409);
  const off2 = await call(admin, 'POST', '/', good({ method: 'COMPANY_BANK', amount: 11, qrRaw: QR('v4@icici'), upiId: 'v4@icici' })); assert.equal(off2.body.code, 'PROVIDER_OFF'); say('switching the provider off stops company payments again');

  // ---- history, filters, exports --------------------------------------------------------------------------------------------------------------------------
  const all = ok(await call(admin, 'GET', '/?limit=100')); assert.equal(all.total, await prisma.smartPayment.count()); assert.ok(all.rows.every((r) => !('proofFile' in r) && !('qrRaw' in r) && !('idempotencyKey' in r)));
  assert.ok(ok(await call(admin, 'GET', '/?method=COMPANY_BANK')).rows.every((r) => r.method === 'COMPANY_BANK'));
  assert.ok(ok(await call(admin, 'GET', '/?status=failed')).rows.every((r) => ['FAILED', 'REJECTED', 'CANCELLED'].includes(r.status)));
  assert.ok(ok(await call(admin, 'GET', '/?status=pending')).rows.every((r) => r.bucket === 'pending'));
  assert.equal(ok(await call(admin, 'GET', '/?status=VERIFIED')).total, 2);
  assert.equal(ok(await call(admin, 'GET', '/?q=412345678901')).total, 1);
  assert.equal(ok(await call(admin, 'GET', '/?q=ramesh')).rows.length >= 1, true);
  assert.equal(ok(await call(admin, 'GET', '/?from=2026-12-19&to=2026-12-31')).total, 0);
  assert.ok(ok(await call(admin, 'GET', '/?receipt=1')).rows.every((r) => r.hasReceipt));
  assert.equal(ok(await call(admin, 'GET', '/?limit=2&offset=0')).rows.length, 2); say('history: filters by receiver / reference / method / status / date / receipt, paging; no internal file names in the rows');
  const x = await call(admin, 'GET', '/export.xlsx?method=PERSONAL_UPI', null, true);
  assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const XLSX = require('xlsx'); const wb = XLSX.read(Buffer.from(await x.arrayBuffer())); const rows = XLSX.utils.sheet_to_json(wb.Sheets.Payments, { header: 1 });
  assert.equal(rows[0][0], 'Transaction ID'); assert.equal(rows.length - 1, await prisma.smartPayment.count({ where: { method: 'PERSONAL_UPI' } }));
  const csv = await (await call(admin, 'GET', '/export.csv?status=paid', null, true)).text(); assert.match(csv, /412345678901/); assert.match(csv, /UTR20261219000123/);
  const pdf = await call(admin, 'GET', '/export.pdf', null, true); assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).slice(0, 4).toString(), '%PDF');
  assert.equal((await call(emp, 'GET', '/export.xlsx', null, true)).status, 403); say('Excel / CSV / PDF exports follow the filters; an unauthorised login cannot export');

  // ---- audit log -------------------------------------------------------------------------------------------------------------------------------------------
  const trail = await prisma.auditLog.findMany({ where: { entity: 'SmartPayment' } });
  const acts = new Set(trail.map((a) => a.action));
  for (const a of ['Smart Pay created', 'Smart Pay reference and proof recorded', 'Smart Pay verified - paid', 'Smart Pay reimbursement recorded', 'Smart Pay approved', 'Smart Pay sent to bank', 'Smart Pay failed (bank provider)', 'Smart Pay rejected', 'Smart Pay failed', 'Smart Pay send failed (provider not reached)', 'Smart Pay report exported (XLSX)']) assert.ok(acts.has(a), `audit row missing: ${a}`);
  assert.ok(trail.every((a) => a.actorName)); assert.ok(await prisma.auditLog.count({ where: { entity: 'OfficeExpense', action: 'Expense Created', toValue: { contains: 'Smart Scan & Pay' } } }) >= 2);
  const det = ok(await call(admin, 'GET', `/${id1}`)); assert.ok(det.audit.length >= 4);
  const dump = JSON.stringify(await prisma.smartPayment.findMany()) + JSON.stringify(trail);
  say('audit log: every step has a row with the actor; the expense creation is audited too');

  // ---- Accounts integration: the expense is in the Office & Expenses register the normal way -------------------------------------------------------------
  const reg = await prisma.officeExpense.findMany({ where: { notes: { contains: 'Smart Scan & Pay' } } });
  assert.equal(reg.length, 2); assert.ok(reg.every((e) => e.expenseCode && e.approvalStatus === 'PAID' && e.paidStatus === 'Paid')); say('Accounts integration: 2 verified payments = 2 Paid expenses with Expense IDs; unverified / failed / rejected ones = none');

  server.close();
  await prisma.$disconnect();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* db still open on Windows */ }
  console.log('smartPay flow ok');
  setTimeout(() => process.exit(0), 200);
}
main().catch((e) => { console.error(e); setTimeout(() => process.exit(1), 200); });

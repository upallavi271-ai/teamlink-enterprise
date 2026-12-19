// Smart Scan & Pay: QR parsing, UPI link building, status rules, provider setting, verification rules.
//   node backend/test-fixtures/smartPay.test.js
// (The database / API flow is in smartPayFlow.test.js.)
const assert = require('node:assert/strict');
const U = require('../src/utils/upiQr');
const SP = require('../src/utils/smartPay');
const P = require('../src/utils/smartPayProvider');

// ---- valid QR -----------------------------------------------------------------------------------------------------
let r = U.parseUpiQr('upi://pay?pa=ramesh.stores@okhdfcbank&pn=Ramesh%20Stores&am=1250.50&tn=Tea%20and%20snacks&cu=INR');
assert.equal(r.ok, true);
assert.equal(r.upiId, 'ramesh.stores@okhdfcbank');
assert.equal(r.name, 'Ramesh Stores');
assert.equal(r.amount, 1250.5);
assert.equal(r.note, 'Tea and snacks');
assert.equal(r.currency, 'INR');
// a static QR has no amount
r = U.parseUpiQr('upi://pay?pa=shop@ybl&pn=Shop');
assert.equal(r.ok, true); assert.equal(r.amount, null);
// "+" is a space, scheme case does not matter, merchant fields are kept
r = U.parseUpiQr('UPI://PAY?pa=abc@paytm&pn=A+B&mc=5411&tr=T123&am=10');
assert.equal(r.ok, true); assert.equal(r.name, 'A B'); assert.equal(r.merchantCode, '5411'); assert.equal(r.txnRef, 'T123');

// ---- invalid QR: each with a clear code and message ------------------------------------------------------------
const bad = (txt, code) => { const x = U.parseUpiQr(txt); assert.equal(x.ok, false, txt); assert.equal(x.code, code, txt); assert.ok(x.error && x.error.length > 10); };
bad('', 'EMPTY');
bad('   ', 'EMPTY');
bad('https://example.com/pay?pa=a@b', 'NOT_UPI');
bad('hello world', 'NOT_UPI');
bad('upi://mandate?pa=a@b', 'NOT_UPI');
bad('upi://pay?pn=NoId&am=5', 'NO_UPI_ID');
bad('upi://pay?pa=nohandle&am=5', 'BAD_UPI_ID');
bad('upi://pay?pa=a%20b@bank', 'BAD_UPI_ID');
bad('upi://pay?pa=a@b@c', 'BAD_UPI_ID');
bad('upi://pay?pa=shop@ybl&am=-5', 'BAD_AMOUNT');
bad('upi://pay?pa=shop@ybl&am=0', 'BAD_AMOUNT');
bad('upi://pay?pa=shop@ybl&am=abc', 'BAD_AMOUNT');
bad('upi://pay?pa=shop@ybl&am=1.234', 'BAD_AMOUNT');
bad('upi://pay?pa=shop@ybl&am=99999999999', 'BAD_AMOUNT');
bad('upi://pay?pa=shop@ybl&am=5&cu=USD', 'BAD_CURRENCY');
bad(`upi://pay?pa=shop@ybl&tn=${'x'.repeat(3000)}`, 'TOO_LONG');
assert.equal(U.parseUpiQr(null).ok, false);

// ---- control characters never reach the note / name ----------------------------------------------------------------
r = U.parseUpiQr('upi://pay?pa=shop@ybl&pn=Bad%0AName&tn=a%00b');
assert.equal(r.ok, true); assert.equal(r.name, 'Bad Name'); assert.equal(r.note, 'a b');

// ---- building the link a UPI app opens ------------------------------------------------------------------------------------
const link = U.buildUpiLink({ upiId: 'ramesh.stores@okhdfcbank', name: 'Ramesh Stores', amount: 1250.5, note: 'Tea & snacks #1' });
assert.equal(link, 'upi://pay?pa=ramesh.stores%40okhdfcbank&pn=Ramesh%20Stores&am=1250.50&cu=INR&tn=Tea%20%26%20snacks%20%231');
// the link we build parses back to the same values (round trip), special characters included
const back = U.parseUpiQr(link);
assert.equal(back.ok, true); assert.equal(back.upiId, 'ramesh.stores@okhdfcbank'); assert.equal(back.amount, 1250.5); assert.equal(back.note, 'Tea & snacks #1');
// no amount -> no am=
assert.ok(!/am=/.test(U.buildUpiLink({ upiId: 'a@b', name: 'x' })));
assert.ok(/am=7\.00/.test(U.buildUpiLink({ upiId: 'a@b', amount: 7 })));
assert.equal(U.parseUpiQr(link).canonical, link);

// the browser's copy follows the same rules (frontend/src/utils/upiQr.js is an ES module: loaded by import())
(async () => {
  const F = await import('../../frontend/src/utils/upiQr.js');
  for (const t of ['upi://pay?pa=ramesh.stores@okhdfcbank&pn=Ramesh%20Stores&am=1250.50&tn=Tea%20and%20snacks&cu=INR', 'upi://pay?pa=shop@ybl', 'x', 'upi://pay?pa=shop@ybl&am=-1', 'upi://pay?pa=shop@ybl&cu=USD', link]) {
    const a = U.parseUpiQr(t); const b = F.parseUpiQr(t);
    assert.deepEqual(b, a, `browser and server parse differ for ${t}`);
  }
  assert.equal(F.buildUpiLink({ upiId: 'a@b', name: 'N M', amount: 5, note: 'hi' }), U.buildUpiLink({ upiId: 'a@b', name: 'N M', amount: 5, note: 'hi' }));
  // per-app links: Android intent names the package, iPhone uses the app scheme, a laptop gets only the generic link
  const d = { upiId: 'a@b', name: 'N', amount: 5, note: 'x' };
  const and = F.appLinks(d, 'android');
  assert.equal(and[0].href, F.buildUpiLink(d));
  assert.ok(and.find((l) => l.id === 'gpay').href.startsWith('intent://pay?pa=a%40b'));
  assert.ok(and.find((l) => l.id === 'gpay').href.endsWith('#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end'));
  assert.ok(and.find((l) => l.id === 'phonepe').href.includes('package=com.phonepe.app'));
  assert.ok(and.find((l) => l.id === 'bhim').href.includes('package=in.org.npci.upiapp'));
  assert.ok(F.appLinks(d, 'ios').find((l) => l.id === 'phonepe').href.startsWith('phonepe://pay?pa=a%40b'));
  assert.equal(F.appLinks(d, 'other').length, 1);
  console.log('smartPay browser copy ok');
})().catch((e) => { console.error(e); process.exit(1); });

// ---- references ---------------------------------------------------------------------------------------------------------
assert.ok(U.isUpiRef('412345678901'));
assert.ok(!U.isUpiRef('41234567890')); assert.ok(!U.isUpiRef('41234567890A')); assert.ok(!U.isUpiRef(''));

// ---- status machine --------------------------------------------------------------------------------------------------------
assert.ok(SP.canMove('AWAITING_PAYMENT', 'AWAITING_VERIFICATION'));
assert.ok(!SP.canMove('AWAITING_PAYMENT', 'VERIFIED'), 'a payment can never jump to paid without verification');
assert.ok(!SP.canMove('PENDING_APPROVAL', 'SENT'), 'a company payment cannot be sent before approval');
assert.ok(!SP.canMove('PENDING_APPROVAL', 'VERIFIED'));
assert.ok(!SP.canMove('APPROVED', 'VERIFIED'), 'approved is not paid');
assert.ok(SP.canMove('SENT', 'VERIFIED'));
for (const final of ['VERIFIED', 'FAILED', 'REJECTED', 'CANCELLED']) assert.equal(SP.NEXT[final].length, 0, `${final} is final`);
assert.equal(SP.bucketOf('VERIFIED'), 'paid');
assert.equal(SP.bucketOf('SENT'), 'pending');
assert.equal(SP.bucketOf('REJECTED'), 'failed');

// ---- the confirmed details ---------------------------------------------------------------------------------------------------
const today = '2026-12-19';
const ok = { receiverName: 'Ramesh', amount: 100, category: 'Tea', paymentDate: '2026-12-19', method: 'PERSONAL_UPI' };
assert.equal(SP.detailsProblem(ok, { today }), null);
assert.match(SP.detailsProblem({ ...ok, receiverName: ' ' }, { today }), /Receiver/);
assert.match(SP.detailsProblem({ ...ok, amount: 0 }, { today }), /Amount/);
assert.match(SP.detailsProblem({ ...ok, amount: 10.123 }, { today }), /2 decimals/);
assert.match(SP.detailsProblem({ ...ok, category: '' }, { today }), /category/i);
assert.match(SP.detailsProblem({ ...ok, paymentDate: '2026-12-20' }, { today }), /future/);
assert.match(SP.detailsProblem({ ...ok, paymentDate: '2026-02-30' }, { today }), /date/i);
assert.match(SP.detailsProblem({ ...ok, method: 'CASH' }, { today }), /method/i);

// ---- who may approve / verify -----------------------------------------------------------------------------------------------
assert.equal(SP.selfApproval({ createdById: 'u1', payerUserId: null }, 'u1'), true);
assert.equal(SP.selfApproval({ createdById: 'u2', payerUserId: 'u1' }, 'u1'), true, 'the employee who paid cannot verify their own payment');
assert.equal(SP.selfApproval({ createdById: 'u2', payerUserId: null }, 'u1'), false);

// ---- proof + reference -----------------------------------------------------------------------------------------------------------
assert.match(SP.proofProblem({ txnRef: '123', hasProof: true }, U), /12-digit/);
assert.match(SP.proofProblem({ txnRef: '412345678901', hasProof: false }, U), /proof/i);
assert.equal(SP.proofProblem({ txnRef: '412345678901', hasProof: true }, U), null);

// ---- bank statement evidence ------------------------------------------------------------------------------------------------------
const lines = [
  { id: 'a', type: 'Credit', amount: 500, reference: '412345678901' },
  { id: 'b', type: 'Debit', amount: 499.8, reference: 'x', description: 'UPI/412345678901/Ramesh' },
  { id: 'c', type: 'Debit', amount: 500, reference: null, description: 'UPI/999999999999/other' },
  { id: 'd', type: 'Debit', amount: 500, excluded: true, description: 'UPI/412345678901' },
];
assert.equal(SP.matchStatementLine(lines, { txnRef: '412345678901', amount: 500 }).id, 'b', 'within 50 paise, a debit, not excluded, UTR present');
assert.equal(SP.matchStatementLine(lines, { txnRef: '412345678901', amount: 700 }), null);
assert.equal(SP.matchStatementLine(lines, { txnRef: '', amount: 500 }), null);

// ---- what the bank provider may do to a status ---------------------------------------------------------------------------------------
assert.equal(SP.afterProvider('SENT', { status: 'SUCCESS', bankRef: 'UTR123456789' }), 'VERIFIED');
assert.equal(SP.afterProvider('SENT', { status: 'SUCCESS' }), null, 'success with no bank reference is not enough');
assert.equal(SP.afterProvider('SENT', { status: 'PENDING' }), null);
assert.equal(SP.afterProvider('SENT', { status: 'FAILED' }), 'FAILED');
assert.equal(SP.afterProvider('PENDING_APPROVAL', { status: 'SUCCESS', bankRef: 'UTR123456789' }), null, 'a payment nobody approved cannot be marked paid by an answer');
assert.equal(SP.afterProvider('VERIFIED', { status: 'FAILED' }), null);

// ---- the provider setting: off by default, never a fake --------------------------------------------------------------------------------
let s = P.status({});
assert.equal(s.enabled, false); assert.equal(s.name, 'off'); assert.ok(s.missing.length >= 3);
s = P.status({ SMART_PAY_PROVIDER: 'off', SMART_PAY_KEY_ID: 'x', SMART_PAY_KEY_SECRET: 'y', SMART_PAY_ACCOUNT_LABEL: 'HDFC ••••1234' });
assert.equal(s.enabled, false, 'off stays off even with credentials present');
s = P.status({ SMART_PAY_PROVIDER: 'nosuchbank', SMART_PAY_KEY_ID: 'x', SMART_PAY_KEY_SECRET: 'y', SMART_PAY_ACCOUNT_LABEL: 'L' });
assert.equal(s.enabled, false); assert.ok(s.missing.some((m) => /adapter/.test(m)));
s = P.status({ SMART_PAY_PROVIDER: '../../etc/passwd' });
assert.equal(s.enabled, false, 'a provider name is never turned into a path');
const stub = { requiredEnv: ['SMART_PAY_WEBHOOK_SECRET'], createPayout() {}, getStatus() {} }; // a test double for the adapter contract only
s = P.status({ SMART_PAY_PROVIDER: 'testbank', SMART_PAY_KEY_ID: 'x', SMART_PAY_KEY_SECRET: 'y', SMART_PAY_ACCOUNT_LABEL: 'L' }, () => stub);
assert.equal(s.enabled, false); assert.deepEqual(s.missing, ['SMART_PAY_WEBHOOK_SECRET']);
s = P.status({ SMART_PAY_PROVIDER: 'testbank', SMART_PAY_KEY_ID: 'x', SMART_PAY_KEY_SECRET: 'y', SMART_PAY_ACCOUNT_LABEL: 'HDFC ••••1234', SMART_PAY_WEBHOOK_SECRET: 'w' }, () => stub);
assert.equal(s.enabled, true);
const pub = P.publicStatus({ SMART_PAY_PROVIDER: 'testbank', SMART_PAY_KEY_ID: 'KEYID', SMART_PAY_KEY_SECRET: 'SECRETVALUE', SMART_PAY_ACCOUNT_LABEL: 'HDFC ••••1234', SMART_PAY_WEBHOOK_SECRET: 'w' }, () => stub);
assert.ok(!JSON.stringify(pub).includes('SECRETVALUE') && !JSON.stringify(pub).includes('KEYID'), 'no credential reaches the browser');
assert.equal(pub.accountLabel, 'HDFC ••••1234');

console.log('smartPay rules ok');

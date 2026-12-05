#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE AADHAAR BOX'S OTP (founder 2026-12-05: OTP beside the Aadhaar number, like phone and email).
// NO REAL SMS and NO REAL AADHAAR NUMBER: the provider is a mock HTTP server on 127.0.0.1, the numbers are made up.
// Runs in-process on a COPY of the database (refuses dev.db):
//   TL_TEST_DB=C:/path/copy.db node scripts/employee-aadhaar-otp-test.js
// Proves: what is on file shows as its last four digits only; a code goes to the phone and the full number is stored and
// logged nowhere; the Phone box does not take the Aadhaar code (nor the other way round); a check is "checked only", never
// "verified", even with an eSign token saved; nothing already on file is lost.
// ---------------------------------------------------------------------------
const http = require('http');
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = String(process.env.TL_TEST_DB || '');
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a COPY of the database (never dev.db).'); process.exit(2); }
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
delete process.env.TEAMLINK_SANDBOX;
delete process.env.TEST_MODE;
process.env.SMS_PUSH_DLR_PULL = 'off';

const GOT = [];
const mock = http.createServer((req, res) => {
  GOT.push({ url: req.url });
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: { ackid: `AK${GOT.length}`, msgid: [`OTP${GOT.length}X,9000000000`] } }));
});

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail != null ? `  -> ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)}` : ''}`);
};

(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TL_DEV_MESSAGING_BASE_URL = `http://127.0.0.1:${mock.address().port}`;

  const prisma = require(path.join(BACK, 'src/db'));
  const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
  const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));
  const store = require(path.join(BACK, 'src/utils/integrationStore'));
  const empVerify = require(path.join(BACK, 'src/utils/employeeVerification'));
  const { SMS_FIELDS: F } = require(path.join(BACK, 'src/utils/adminCatalog'));
  const express = require(path.join(BACK, 'node_modules/express'));

  // two made-up numbers that pass the 12-digit checksum
  const madeUp = (base) => { for (let d = 0; d < 10; d += 1) if (empVerify.aadhaarShape(`${base}${d}`).ok) return `${base}${d}`; throw new Error('no check digit'); };
  const NUM_A = madeUp('23456789012');
  const NUM_B = madeUp('98765432109');
  const FULL_OLD = madeUp('55512345678');
  const MOBILE = '9000000000';

  const emp = await prisma.employee.findFirst({ where: { userId: { not: null }, employmentStatus: 'Active', NOT: { name: { contains: 'ZZTEST' } } } });
  const user = await prisma.user.findUnique({ where: { id: emp.userId } });
  const smsBefore = await prisma.integration.findUnique({ where: { id: 'sms' } });
  const esignBefore = await prisma.integration.findUnique({ where: { id: 'esign' } });
  const proofBefore = await prisma.appSetting.findMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });
  const token = jwt.sign(tokenPayload(await resolveIdentity(user.id)), process.env.JWT_SECRET, { expiresIn: '1h' });

  const app = express();
  app.use(express.json());
  app.use('/api/employees', require(path.join(BACK, 'src/routes/employees')));
  app.use((err, req, res, next) => { res.status(500).json({ error: 'Something went wrong', why: err.message }); }); // eslint-disable-line no-unused-vars
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const API = `http://127.0.0.1:${srv.address().port}/api/employees`;
  const call = async (method, p, body) => {
    const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.2.4' }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, body: json || {} };
  };
  const logs = [];
  const info = console.info;
  console.info = (...a) => { logs.push(a.join(' ')); };

  const row = () => prisma.employee.findUnique({ where: { id: emp.id } });
  const set = (data) => prisma.employee.update({ where: { id: emp.id }, data });
  const noCooldown = () => set({ verifyOtpExpiresAt: new Date(Date.now() + 60000) }); // the code stays good, the minute is over
  const lastCode = () => (/OTP is (\d{6})/.exec(new URL(GOT[GOT.length - 1].url, 'http://x').searchParams.get('text') || '') || [])[1];
  const since = new Date();
  const CLEAR = { aadhaarNumber: null, aadhaarLast4: null, aadhaarVerifiedAt: null, aadhaarVerifyRef: null, aadhaarVerifyNote: null, verifyKind: null, verifyTarget: null, verifyLast4: null, verifyOtpHash: null, verifyOtpExpiresAt: null, verifyOtpAttempts: 0 };

  try {
    const w = await store.writeValues('sms', {
      [F.provider]: 'MSG91', [F.pushUser]: 'zzuser', [F.pushPass]: 'zz-pass-1', [F.pushSender]: 'TMLINK', [F.pushPe]: '1201160000000000001',
      [F.pushBulkTpl]: '1107000000000000111', [F.pushOtpTpl]: '1107000000000000999', [F.pushOtpText]: 'Your TeamLink OTP is {code}. Valid for {minutes} minutes.',
    });
    await prisma.integration.upsert({ where: { id: 'sms' }, update: { values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' }, create: { id: 'sms', values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' } });
    await prisma.appSetting.deleteMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });
    await prisma.appSetting.create({ data: { key: 'smsgw.accepted', value: JSON.stringify({ at: new Date().toISOString(), ref: 'T1' }) } });
    await prisma.appSetting.create({ data: { key: 'smsgw.dlrSeen', value: JSON.stringify({ at: new Date().toISOString() }) } });
    await set(CLEAR);

    // A. what the box shows as filled
    let r = await call('GET', '/me/verify/aadhaar-state');
    check('A1 nothing on file: no last four, not verified, no code out', r.status === 200 && r.body.last4 === null && r.body.verified === false && r.body.pending === null && r.body.channel.deliverable === true, r);
    await set({ aadhaarLast4: '4321' });
    r = await call('GET', '/me/verify/aadhaar-state');
    check('A2 digits HR entered show as on file, with no "checked" note', r.body.last4 === '4321' && !r.body.note && r.body.verified === false, r.body);
    await set({ aadhaarLast4: null, aadhaarNumber: FULL_OLD });
    r = await call('GET', '/me/verify/aadhaar-state');
    let me = await call('GET', '/me');
    check('A3 an old full number shows as its last four only, never the number', r.body.last4 === FULL_OLD.slice(-4) && me.body.verification.aadhaar.last4 === FULL_OLD.slice(-4) && !JSON.stringify(r.body).includes(FULL_OLD), r.body);
    check('A4 reading the box changes nothing on the record', (await row()).aadhaarNumber === FULL_OLD && (await row()).aadhaarLast4 === null);
    await set(CLEAR);

    // B. send the code
    const bad = `${NUM_A.slice(0, 11)}${(Number(NUM_A[11]) + 1) % 10}`;
    r = await call('POST', '/me/verify/start', { kind: 'AADHAAR', aadhaar: bad, mobile: MOBILE });
    check('B1 a mistyped number is refused and nothing is sent', r.status === 400 && /checksum/.test(r.body.error) && GOT.length === 0, r);
    r = await call('POST', '/me/verify/start', { kind: 'AADHAAR', aadhaar: NUM_A, mobile: MOBILE });
    check('B2 a good number: the code goes by SMS, and the answer says it is not a UIDAI check', r.status === 200 && r.body.delivered === true && GOT.length === 1 && /not a UIDAI/.test(r.body.esignNote || ''), r);
    const codeA = lastCode();
    check('B3 the SMS carries the code only, never the Aadhaar number', !!codeA && !decodeURIComponent(GOT[0].url).includes(NUM_A), codeA);
    let e = await row();
    check('B4 the full number is nowhere on the record', !JSON.stringify(e).includes(NUM_A) && e.verifyLast4 === NUM_A.slice(-4));
    r = await call('GET', '/me/verify/aadhaar-state');
    check('B5 the Aadhaar box has the code outstanding (last four only)', !!r.body.pending && r.body.pending.last4 === NUM_A.slice(-4), r.body);
    r = await call('GET', `/me/verify/mobile-state?phone=${MOBILE}`);
    check('B6 the Phone box does not show that code as its own', r.body.pending === null, r.body);
    r = await call('POST', '/me/verify/confirm', { otp: codeA, kind: 'MOBILE' });
    check('B7 typed into the Phone box it is refused, saying where it belongs, and costs no attempt', r.status === 400 && /beside the Aadhaar number/.test(r.body.error) && (await row()).verifyOtpAttempts === 0, r);

    // C. confirm
    r = await call('POST', '/me/verify/confirm', { otp: codeA, kind: 'AADHAAR' });
    e = await row();
    check('C1 the right code: last four saved, mobile proved, recorded as checked only', r.status === 200 && r.body.verified === false && e.aadhaarLast4 === NUM_A.slice(-4) && !!e.mobileVerifiedAt && e.phone === MOBILE, r);
    check('C2 not marked verified, and the note says it is not UIDAI', e.aadhaarVerifiedAt === null && /NOT a UIDAI/.test(e.aadhaarVerifyNote || ''), e.aadhaarVerifyNote);
    check('C3 the code is cleared', e.verifyKind === null && e.verifyOtpHash === null && e.verifyLast4 === null);

    // D. a saved eSign token must not turn a check into "verified"
    const esignValues = JSON.stringify({ 'Auth token': 'zz-not-a-real-token' });
    await prisma.integration.upsert({ where: { id: 'esign' }, update: { values: esignValues, enabled: true, connected: true, state: 'Connected' }, create: { id: 'esign', values: esignValues, enabled: true, connected: true, state: 'Connected' } });
    await call('POST', '/me/verify/start', { kind: 'AADHAAR', aadhaar: NUM_B, mobile: MOBILE });
    r = await call('POST', '/me/verify/confirm', { otp: lastCode(), kind: 'AADHAAR' });
    e = await row();
    check('D1 with an eSign token saved it is still only checked (nothing was sent to eMudhra)', r.status === 200 && r.body.verified === false && e.aadhaarVerifiedAt === null && e.aadhaarLast4 === NUM_B.slice(-4), [r.body, e.aadhaarVerifyNote]);

    // E. nothing already on file is lost
    const when = new Date('2026-01-15T10:00:00Z');
    await set({ ...CLEAR, aadhaarLast4: NUM_A.slice(-4), aadhaarVerifiedAt: when, aadhaarVerifyNote: 'Earlier note' });
    await call('POST', '/me/verify/start', { kind: 'AADHAAR', aadhaar: NUM_A, mobile: MOBILE });
    r = await call('POST', '/me/verify/confirm', { otp: lastCode(), kind: 'AADHAAR' });
    e = await row();
    check('E1 an already-verified record keeps its mark when the same number is checked again', r.status === 200 && e.aadhaarVerifiedAt && e.aadhaarVerifiedAt.getTime() === when.getTime() && e.aadhaarVerifyNote === 'Earlier note', e.aadhaarVerifyNote);
    await call('POST', '/me/verify/start', { kind: 'AADHAAR', aadhaar: NUM_B, mobile: MOBILE });
    await call('POST', '/me/verify/confirm', { otp: lastCode(), kind: 'AADHAAR' });
    e = await row();
    check('E2 a different number does not inherit it', e.aadhaarVerifiedAt === null && e.aadhaarLast4 === NUM_B.slice(-4));

    // F. an old caller that sends no kind still works; a phone code is not taken by the Aadhaar box
    r = await call('POST', '/me/verify/start', { kind: 'MOBILE', mobile: MOBILE });
    const codeM = lastCode();
    r = await call('POST', '/me/verify/confirm', { otp: codeM, kind: 'AADHAAR' });
    check('F1 a phone code typed beside Aadhaar is refused', r.status === 400 && /beside the Phone box/.test(r.body.error), r);
    await noCooldown();
    r = await call('POST', '/me/verify/confirm', { otp: codeM });
    check('F2 without a kind (an older screen) the code still confirms', r.status === 200 && r.body.kind === 'MOBILE', r);

    // G. nowhere in the log or the audit trail
    const audit = await prisma.auditLog.findMany({ where: { entityId: emp.id, createdAt: { gte: since } } });
    const everything = `${logs.join('\n')}\n${JSON.stringify(audit)}`;
    check('G1 the server log and the audit trail never hold a full Aadhaar number', audit.length > 0 && ![NUM_A, NUM_B, FULL_OLD].some((n) => everything.includes(n)), audit.length);
  } finally {
    console.info = info;
    await set({
      phone: emp.phone, mobileVerified: emp.mobileVerified, mobileVerifiedAt: emp.mobileVerifiedAt, mobileVerifiedHash: emp.mobileVerifiedHash,
      aadhaarNumber: emp.aadhaarNumber, aadhaarLast4: emp.aadhaarLast4, aadhaarVerifiedAt: emp.aadhaarVerifiedAt, aadhaarVerifyRef: emp.aadhaarVerifyRef, aadhaarVerifyNote: emp.aadhaarVerifyNote,
      verifyKind: emp.verifyKind, verifyTarget: emp.verifyTarget, verifyLast4: emp.verifyLast4, verifyOtpHash: emp.verifyOtpHash, verifyOtpExpiresAt: emp.verifyOtpExpiresAt, verifyOtpAttempts: emp.verifyOtpAttempts,
    });
    for (const [id, before] of [['sms', smsBefore], ['esign', esignBefore]]) {
      // eslint-disable-next-line no-await-in-loop
      if (before) await prisma.integration.update({ where: { id }, data: { values: before.values, enabled: before.enabled, connected: before.connected, state: before.state } });
      else await prisma.integration.deleteMany({ where: { id } }); // eslint-disable-line no-await-in-loop
    }
    await prisma.appSetting.deleteMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });
    for (const p of proofBefore) await prisma.appSetting.create({ data: { key: p.key, value: p.value } }); // eslint-disable-line no-await-in-loop
    srv.close(); mock.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });

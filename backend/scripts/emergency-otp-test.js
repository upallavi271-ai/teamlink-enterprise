// EMERGENCY CONTACT NUMBER OTP over the saved SMS Gateway (founder 2026-12-05: "add the emergency contact number verification OTP also").
// NO REAL SMS: the provider is a mock HTTP server on 127.0.0.1. Runs on a COPY of the database:
//
//   TL_TEST_DB=C:/path/copy.db node scripts/emergency-otp-test.js
//
// Proves: the code goes to the emergency number (never the employee's own, which is refused); confirming records only the proof -
// no number on the record changes; another number does not inherit it; the hash never leaves the server; the log has no code or number.
const http = require('http');
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = String(process.env.TL_TEST_DB || '');
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a COPY of the database (never dev.db).'); process.exit(2); }
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
delete process.env.TEAMLINK_SANDBOX;
process.env.SMS_PUSH_DLR_PULL = 'off';

const OTP_TPL = '1107000000000000999';
const GOT = [];
const mock = http.createServer((req, res) => {
  GOT.push({ method: req.method, url: req.url });
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: { ackid: `AK${GOT.length}`, msgid: [`OTP${GOT.length}X,9000000001`] } }));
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
  const { SMS_FIELDS: F } = require(path.join(BACK, 'src/utils/adminCatalog'));
  const express = require(path.join(BACK, 'node_modules/express'));

  const emp = await prisma.employee.findFirst({ where: { userId: { not: null }, employmentStatus: 'Active', NOT: { name: { contains: 'ZZTEST' } } } });
  const user = await prisma.user.findUnique({ where: { id: emp.userId } });
  const empBefore = { ...emp };
  const smsBefore = await prisma.integration.findUnique({ where: { id: 'sms' } });
  const proofBefore = await prisma.appSetting.findMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });

  const OWN = '9000000000';
  const KIN = '9000000001';
  const OTHER = '9000000002';
  await prisma.employee.update({ where: { id: emp.id }, data: { phone: OWN, emergencyContactPhone: KIN, emergencyVerifiedAt: null, emergencyVerifiedHash: null, verifyKind: null, verifyOtpHash: null, verifyOtpExpiresAt: null } });

  const token = jwt.sign(tokenPayload(await resolveIdentity(user.id)), process.env.JWT_SECRET, { expiresIn: '1h' });
  const app = express();
  app.use(express.json());
  // the app's global filter (src/index.js NEVER_SERIALISED), read from the file so this check follows it
  const never = /const NEVER_SERIALISED = new Set\(\[([^\]]*)\]/.exec(require('fs').readFileSync(path.join(BACK, 'src/index.js'), 'utf8'))[1].match(/[A-Za-z]+/g);
  app.set('json replacer', (key, value) => (never.includes(key) ? undefined : value));
  app.use('/api/employees', require(path.join(BACK, 'src/routes/employees')));
  app.use((err, req, res, next) => { res.status(500).json({ error: 'Something went wrong', why: err.message }); }); // eslint-disable-line no-unused-vars
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const API = `http://127.0.0.1:${srv.address().port}/api/employees`;
  const call = async (method, p, body) => {
    const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.2.3' }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, body: json || {} };
  };
  const logs = [];
  const info = console.info;
  console.info = (...a) => { logs.push(a.join(' ')); };
  const save = async (incoming) => { const w = await store.writeValues('sms', incoming); await prisma.integration.update({ where: { id: 'sms' }, data: { values: JSON.stringify(w.values) } }); };
  const row = () => prisma.employee.findUnique({ where: { id: emp.id } });
  const noCooldown = () => prisma.employee.update({ where: { id: emp.id }, data: { verifyOtpExpiresAt: new Date(Date.now() - 60000) } });
  const lastCode = () => { const s = GOT[GOT.length - 1]; const text = s ? new URL(s.url, 'http://x').searchParams.get('text') || '' : ''; return (/OTP is (\d{6})\./.exec(text) || [])[1]; };

  try {
    await save({
      [F.provider]: 'MSG91', [F.pushUser]: 'zzotpuser', [F.pushPass]: 'zz-otp-pass-7', [F.pushSender]: 'TMLINK', [F.pushPe]: '1201160000000000001',
      [F.pushBulkTpl]: '1107000000000000111', [F.pushOtpTpl]: OTP_TPL, [F.pushOtpText]: 'Your TeamLink OTP is {code}. Valid for {minutes} minutes.',
    });
    await prisma.integration.update({ where: { id: 'sms' }, data: { enabled: true, connected: true, state: 'Connected' } });
    await prisma.appSetting.deleteMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });
    await prisma.appSetting.create({ data: { key: 'smsgw.accepted', value: JSON.stringify({ at: new Date().toISOString(), ref: 'T1' }) } });

    let r = await call('GET', `/me/verify/emergency-state?phone=${OWN}`);
    check('1 the employee’s own number: said so, and not offered a code', r.status === 200 && r.body.valid === false && /your own number/i.test(r.body.problem || ''), r.body);
    r = await call('POST', '/me/verify/start', { kind: 'EMERGENCY', mobile: OWN });
    check('2 a code for the own number is refused: nothing sent, no code made', r.status === 400 && /your own number/i.test(r.body.error) && GOT.length === 0 && !(await row()).verifyOtpHash, r);
    r = await call('POST', '/me/verify/start', { kind: 'EMERGENCY', mobile: '12345' });
    check('3 a wrong number is refused in plain words', r.status === 400 && /10 digits/.test(r.body.error) && GOT.length === 0, r);

    r = await call('POST', '/me/verify/start', { kind: 'EMERGENCY', mobile: KIN });
    const code = lastCode();
    check('4 the code goes by SMS to the emergency number, with the approved OTP template', r.status === 200 && r.body.delivered === true && GOT.length === 1 && GOT[0].url.includes(KIN) && !GOT[0].url.includes(OWN) && GOT[0].url.includes(`template_id=${OTP_TPL}`) && !!code, { r, got: GOT.length });
    check('5 the code is never in the answer to the browser', !JSON.stringify(r.body).includes(code), r.body);
    r = await call('GET', `/me/verify/emergency-state?phone=${KIN}`);
    check('6 the emergency box shows a code waiting; the Phone box does not', !!r.body.pending && !(await call('GET', `/me/verify/mobile-state?phone=${KIN}`)).body.pending, r.body);

    r = await call('POST', '/me/verify/confirm', { otp: code, kind: 'MOBILE' });
    check('7 the code typed in the Phone box is not taken, and no attempt is spent', r.status === 400 && /emergency contact/i.test(r.body.error) && (await row()).verifyOtpAttempts === 0, r);
    r = await call('POST', '/me/verify/confirm', { otp: code === '000000' ? '000001' : '000000', kind: 'EMERGENCY' });
    check('8 a wrong code is refused', r.status === 400 && /not right/i.test(r.body.error), r);
    r = await call('POST', '/me/verify/confirm', { otp: code, kind: 'EMERGENCY' });
    let after = await row();
    check('9 the right code verifies it', r.status === 200 && r.body.verified === true && !!after.emergencyVerifiedAt && !!after.emergencyVerifiedHash && r.body.verification.emergency.currentVerified === true, r);
    check('10 no number on the record changed, and the mobile is not marked by it', after.phone === OWN && after.emergencyContactPhone === KIN && String(after.mobileVerifiedAt) === String(empBefore.mobileVerifiedAt) && !('phone' in r.body), { after: { phone: after.phone === OWN, kin: after.emergencyContactPhone === KIN }, body: Object.keys(r.body) });
    check('11 the same number reads verified; a different one does not', (await call('GET', `/me/verify/emergency-state?phone=${KIN}`)).body.verified === true && (await call('GET', `/me/verify/emergency-state?phone=${OTHER}`)).body.verified === false);

    const me = await call('GET', '/me');
    check('12 the hash never leaves the server', me.status === 200 && !JSON.stringify(me.body).includes('emergencyVerifiedHash') && !JSON.stringify(me.body).includes(after.emergencyVerifiedHash) && me.body.verification.emergency.currentVerified === true, Object.keys(me.body));
    let rec = await call('GET', `/${emp.id}`);
    check('13 the record says the number is verified', rec.status === 200 && rec.body.emergencyContactVerified === true && !JSON.stringify(rec.body).includes(after.emergencyVerifiedHash), rec.status);
    await prisma.employee.update({ where: { id: emp.id }, data: { emergencyContactPhone: OTHER } });
    rec = await call('GET', `/${emp.id}`);
    check('14 change the number on the record and it is no longer verified', rec.body.emergencyContactVerified === false, rec.body.emergencyContactVerified);

    // a number left out of the request: the one on the record is used
    await noCooldown();
    r = await call('POST', '/me/verify/start', { kind: 'EMERGENCY' });
    check('15 without a typed number the code goes to the emergency number on file', r.status === 200 && GOT.length === 2 && GOT[1].url.includes(OTHER), r);
    r = await call('POST', '/me/verify/start', { kind: 'EMERGENCY', mobile: OTHER });
    check('16 a second press within a minute: 429, no second SMS', r.status === 429 && GOT.length === 2, r);

    const all = logs.join('\n');
    check('17 the log never has the code or either number', !all.includes(code) && !all.includes(KIN) && !all.includes(OWN), all);
  } finally {
    console.info = info;
    await prisma.employee.update({
      where: { id: emp.id },
      data: {
        phone: empBefore.phone, emergencyContactPhone: empBefore.emergencyContactPhone, emergencyVerifiedAt: empBefore.emergencyVerifiedAt, emergencyVerifiedHash: empBefore.emergencyVerifiedHash,
        verifyKind: empBefore.verifyKind, verifyTarget: empBefore.verifyTarget, verifyLast4: empBefore.verifyLast4, verifyOtpHash: empBefore.verifyOtpHash,
        verifyOtpExpiresAt: empBefore.verifyOtpExpiresAt, verifyOtpAttempts: empBefore.verifyOtpAttempts,
      },
    });
    if (smsBefore) await prisma.integration.update({ where: { id: 'sms' }, data: { values: smsBefore.values, enabled: smsBefore.enabled, connected: smsBefore.connected, state: smsBefore.state } });
    await prisma.appSetting.deleteMany({ where: { key: { in: ['smsgw.accepted', 'smsgw.dlrSeen'] } } });
    for (const p of proofBefore) await prisma.appSetting.create({ data: { key: p.key, value: p.value } }); // eslint-disable-line no-await-in-loop
    srv.close(); mock.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });

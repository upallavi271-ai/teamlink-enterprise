#!/usr/bin/env node
// ---------------------------------------------------------------------------
// A DLT PORTAL BLANK ({#num#}, {#var#}) NEVER LEAVES FROM THE SCREENS THAT SEND WORDS AS WRITTEN (founder 2026-12-05:
// the SMS showed "{#num#}"). NO REAL SMS: the provider is a mock HTTP server on 127.0.0.1.
// Runs in-process on a COPY of the database (refuses dev.db):
//   TL_TEST_DB=C:/path/copy.db node scripts/sms-dlt-blank-test.js
// ---------------------------------------------------------------------------
const http = require('http');
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = String(process.env.TL_TEST_DB || '');
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a COPY of the database (never dev.db).'); process.exit(2); }
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
delete process.env.TEAMLINK_SANDBOX;
process.env.TEST_MODE = '0';
process.env.SMS_PUSH_DLR_PULL = 'off';

const GOT = [];
const mock = http.createServer((req, res) => {
  GOT.push(req.url);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: { ackid: `AK${GOT.length}`, msgid: [`M${GOT.length}X,9000000000`] } }));
});
let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail != null ? `  -> ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
};

(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TL_DEV_MESSAGING_BASE_URL = `http://127.0.0.1:${mock.address().port}`;

  const prisma = require(path.join(BACK, 'src/db'));
  const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
  const express = require(path.join(BACK, 'node_modules/express'));
  const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));
  const store = require(path.join(BACK, 'src/utils/integrationStore'));
  const { SMS_FIELDS: F } = require(path.join(BACK, 'src/utils/adminCatalog'));
  const sms = require(path.join(BACK, 'src/utils/smsGateway'));

  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } });
  const token = jwt.sign(tokenPayload(await resolveIdentity(admin.id)), process.env.JWT_SECRET, { expiresIn: '1h' });
  const app = express();
  app.use(express.json());
  app.use('/api/sms-platform', require(path.join(BACK, 'src/routes/smsPlatform')));
  app.use('/api/admin', require(path.join(BACK, 'src/routes/admin')));
  app.use((err, req, res, next) => { res.status(500).json({ error: 'Something went wrong', why: err.message }); }); // eslint-disable-line no-unused-vars
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const call = async (p, body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    const w = await store.writeValues('sms', {
      [F.provider]: 'SMS Push Platform', [F.pushUser]: 'zzuser', [F.pushPass]: 'zz-pass-1', [F.pushSender]: 'TMLINK', [F.pushPe]: '1201160000000000001', [F.pushBulkTpl]: '1107000000000000111',
    });
    await prisma.integration.upsert({ where: { id: 'sms' }, update: { values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' }, create: { id: 'sms', values: JSON.stringify(w.values), enabled: true, connected: true, state: 'Connected' } });
    for (const key of ['smsgw.accepted', 'smsgw.dlrSeen']) {
      const value = JSON.stringify({ at: new Date().toISOString(), ref: 'T1' });
      await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } }); // eslint-disable-line no-await-in-loop
    }
    const tpl = (name, body) => prisma.messageTemplate.create({ data: { purpose: `CUSTOM_${name}`, purposeLabel: name, channel: 'SMS', audience: 'employee', name, body, active: true, isDefault: false, dltTemplateId: '1107000000000000555', senderId: 'TMLINK' } });
    const bad = await tpl('zz_blank', 'Your verification OTP is {#num#}. Valid for 5 minutes.');
    const good = await tpl('zz_plain', 'TeamLink: the office is closed on Monday.');
    const to = [{ mobile: '9000000000' }];

    let r = await call('/api/sms-platform/preview', { templateId: bad.id });
    check('1 Preview says the blank would not be sent', r.status === 200 && /still has \{#num#\}/.test(r.body.problem || ''), r);
    r = await call('/api/sms-platform/send', { templateId: bad.id, recipients: to, module: 'HRMS' });
    check('2 Send SMS refuses a template with a blank; nothing reaches the provider', r.status === 400 && /still has \{#num#\}/.test(r.body.error || '') && GOT.length === 0, { r, got: GOT.length });
    r = await call('/api/sms-platform/preview', { templateId: good.id });
    check('3 Preview of a plain template has no problem', r.status === 200 && r.body.problem === null, r);
    r = await call('/api/sms-platform/send', { templateId: good.id, recipients: to, module: 'HRMS' });
    check('4 Send SMS still sends a plain template', r.status === 200 && r.body.ok === true && GOT.length === 1, { r, got: GOT.length });
    r = await call('/api/admin/integrations/sms/test-message', { to: '9000000000', text: 'Your Login ID is {#var#}.' });
    check('5 Test SMS refuses a text with a blank; nothing reaches the provider', r.status === 400 && /still has \{#var#\}/.test(r.body.error || '') && GOT.length === 1, { r, got: GOT.length });
    r = await call('/api/admin/integrations/sms/test-message', { to: '9000000000', text: 'TeamLink test message.' });
    check('6 Test SMS still sends a plain text', r.status === 200 && GOT.length === 2, { r, got: GOT.length });

    const fill = (t) => sms.otpText({ otpText: t }, '482913', 5, 'fallback');
    check('7 OTP text: one {#var#} gets the code', fill('OTP is {#var#}. Valid 5 minutes.') === 'OTP is 482913. Valid 5 minutes.');
    check('8 OTP text: one {#num#} gets the code', fill('OTP is {#num#}. Valid 5 minutes.') === 'OTP is 482913. Valid 5 minutes.');
    check('9 OTP text: two blanks are not guessed', fill('OTP {#num#} for {#var#}') === 'fallback' && fill('OTP {#var#} for {#var#}') === 'fallback');
    check('10 OTP text: a link blank is never the code', fill('Open {#url#} now') === 'fallback');
    check('11 OTP text: {code} still works', fill('OTP {code}, {minutes} min') === 'OTP 482913, 5 min');
  } catch (e) {
    fail += 1; console.log('ERR', e.stack);
  } finally {
    srv.close(); mock.close();
    await prisma.$disconnect().catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();

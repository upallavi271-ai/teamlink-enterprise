// The candidate's WhatsApp chat as the Job Portal reads it (utils/portalChat.js).
//   node backend/test-fixtures/portalChat.test.js     (throw-away copy of prisma/sandbox.db; nothing is sent)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-chat-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const prisma = require('../src/db');
const { ensure } = require('../src/omniwa/schema');
const { chatFor } = require('../src/utils/portalChat');

const say = (id, e164, direction, body, at, ai = 0) => prisma.$executeRawUnsafe(
  'INSERT INTO "OmniWaMessage" ("id","e164","direction","body","aiGenerated","at","createdAt") VALUES (?,?,?,?,?,?,?)', id, e164, direction, body, ai, at, at);

(async () => {
  await ensure();
  await say('pc1', '919000000011', 'out', 'Are you interested?', 1000, 1);
  await say('pc2', '919000000011', 'in', 'Yes', 2000);
  await say('pc3', '919000000012', 'in', 'somebody else', 3000);
  const none = { green: async () => ({ list: [], missed: 0 }) };
  const mine = await chatFor(['+91 90000 00011'], none);
  assert.deepEqual(mine.messages.map((m) => [m.inbound, m.text, m.by]), [[false, 'Are you interested?', 'Assistant'], [true, 'Yes', '']]);
  console.log('PASS only this number, oldest first');

  const gs = { green: async () => ({ missed: 0, list: [
    { createdAt: new Date(1500).toISOString(), direction: 'inbound', text: 'from Green Start', type: 'text' },
    { createdAt: new Date(2000).toISOString(), direction: 'inbound', text: 'Yes', type: 'text' }] }) };
  const both = await chatFor(['9000000011'], gs);
  assert.deepEqual(both.messages.map((m) => [m.text, m.via]), [['Are you interested?', 'Omni-channel'], ['from Green Start', 'Green Start'], ['Yes', 'Omni-channel']]);
  const down = await chatFor(['9000000011'], { green: async () => { throw new Error('down'); } });
  assert.equal(down.messages.length, 2);
  assert.match(down.note, /Green Start/);
  console.log('PASS Green Start is mixed in by time, a repeat shows once, and its failure is said');

  assert.deepEqual((await chatFor([''])).messages, []);
  assert.deepEqual((await chatFor(['123'])).messages, []);
  console.log('PASS no usable number, nothing');

  const emp = await prisma.employee.findFirst({ select: { id: true } });
  await prisma.employee.update({ where: { id: emp.id }, data: { phone: '+91 90000 00012' } });
  const theirs = await chatFor(['9000000012'], none);
  assert.equal(theirs.messages.length, 0);
  assert.match(theirs.note, /employee/);
  console.log("PASS an employee's chat is not shown");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

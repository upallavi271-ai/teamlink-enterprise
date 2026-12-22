// A WhatsApp voice note reaches the chat as the words that were said (omniwa/voiceNote.js + agent.js).
//   node backend/test-fixtures/omniVoiceNote.test.js     (throw-away copy of prisma/sandbox.db; nothing is sent; the transcriber is a stand-in)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wa-voice-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1'; process.env.TL_WA_MEDIA_WAIT = '1';
process.env.BROWSER_CALL_FAKE_STT = 'I am interested, what is the salary?';
const agent = require('../src/omniwa/agent');
const S = require('../src/outreach/store');

const media = { id: 'm1', type: 'audio', mime: 'audio/ogg; codecs=opus', voice: true, _testBytes: Buffer.from('voice').toString('base64') };
const said = async (from) => (await require("../src/db").$queryRawUnsafe('SELECT body FROM "OmniWaMessage" WHERE e164 = ? ORDER BY at', from)).map((x) => x.body);

(async () => {
  await agent.onInbound({ channel: 'WhatsApp', from: '919000000001', text: '[Voice note]', id: 'wamid.v1', media }, {});
  assert.deepEqual(await said('919000000001'), ['I am interested, what is the salary?']);
  console.log('PASS a voice note is stored and answered as the words said');

  delete process.env.BROWSER_CALL_FAKE_STT; // nothing can write it down: the chat carries on as before
  await agent.onInbound({ channel: 'WhatsApp', from: '919000000002', text: '[Voice note]', id: 'wamid.v2', media }, {});
  assert.deepEqual(await said('919000000002'), ['[Voice note]']);
  console.log('PASS a note that cannot be written down stays [Voice note]');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

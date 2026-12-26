// Interested on WhatsApp -> portal account + application (founder 2026-12-23). OFF unless switched on.
'use strict';
const assert = require('assert');

// a stand-in database, so a whole pass of run() can be tried without one
const saved = {};
const SINCE = Date.now() - 60000;
const chats = [{ e164: '919000000001', body: 'I am interested', at: Date.now() - 1000, name: 'Test Person', campaignId: null, campaignName: null, requirementId: null, candidateId: null, personType: null, collected: null }];
const fakeDb = {
  appSetting: {
    findUnique: async ({ where }) => (saved[where.key] ? { value: saved[where.key] } : where.key === 'omni.wa.portalRegister' ? { value: JSON.stringify({ on: true, since: SINCE }) } : null),
    update: async ({ where, data }) => { saved[where.key] = data.value; },
    upsert: async ({ where, create }) => { saved[where.key] = create.value; },
    deleteMany: async ({ where }) => { delete saved[where.key]; },
  },
  $queryRawUnsafe: async (sql) => (/OmniWaMessage/.test(sql) ? chats : []),
  candidate: { findMany: async () => [] },
  requirement: { findUnique: async () => null },
};
require.cache[require.resolve('../src/db')] = { id: require.resolve('../src/db'), filename: require.resolve('../src/db'), loaded: true, exports: fakeDb };

const P = require('../src/utils/portalInterest');

assert.strictEqual(P.interest(['YES'], { promoted: true }), 'interested');
assert.strictEqual(P.interest(['YES']), null);
assert.strictEqual(P.interest(['I am interested']), 'interested');
assert.strictEqual(P.interest(['yes', 'not interested'], { promoted: true }), null);
assert.strictEqual(P.interest(['[Document: cv.pdf]']), 'resume');
assert.strictEqual(P.interest(['what is the salary?'], { promoted: true }), null);
const req = { id: 'r1', title: 'Hardware Engineer', department: 'Manufacturing' };
assert.strictEqual(P.jobFor({ campaignName: 'hardware_engineer_shine' }, req), 'r1');
assert.strictEqual(P.jobFor({ campaignName: 'test ai chatbot 3' }, { id: 'h', title: 'HR Recruiter', department: 'HR' }), null);
assert.strictEqual(P.jobFor({ campaignName: 'hr_recruiter_promotion_22' }, { id: 'h', title: 'HR Recruiter', department: 'HR' }), 'h');

// a new person who says interested is registered once and remembered (the pass used to fail for every new person)
(async () => {
  const calls = [];
  const fetchPortal = async (path) => { calls.push(path); return { results: [{ candidateId: 'cand1', result: 'invited' }] }; };
  const first = await P.run({ fetchPortal });
  assert.strictEqual(first.failed, 0);
  assert.strictEqual(first.done, 1);
  const kept = JSON.parse(saved['omni.portal.reg.9000000001']);
  assert.strictEqual(kept.candidateId, 'cand1');
  assert.strictEqual(kept.login, 'invited');
  const second = await P.run({ fetchPortal });
  assert.strictEqual(second.done, 0);
  assert.strictEqual(calls.length, 1);

  // a try that makes no profile is remembered with its reason, waits its turn, and does not block the people behind it
  for (const k of Object.keys(saved)) delete saved[k];
  chats.length = 0;
  const say = (n, ago) => chats.push({ e164: `9190000000${n}`, body: 'I am interested', at: Date.now() - ago, name: `Person ${n}`, campaignId: null, campaignName: null, requirementId: null, candidateId: null, personType: null, collected: null });
  say(11, 3000); say(12, 2000);
  const asked = [];
  const refuse = async (path, o) => { asked.push(o.body.people[0].ref); return { results: [{ result: 'not-sent', reason: 'insert failed for a.b@example.com 9876543210' }] }; };
  const t = Date.now();
  const a = await P.run({ fetchPortal: refuse, limit: 1, now: t });
  assert.deepStrictEqual([a.done, a.failed, asked], [0, 1, ['9000000011']]);
  const note = JSON.parse(saved[`${P.FAIL}9000000011`]);
  assert.strictEqual(note.tries, 1);
  assert.strictEqual(note.reason, 'not-sent: insert failed for (email) (number)');
  await P.run({ fetchPortal: refuse, limit: 1, now: t + 60000 });
  assert.deepStrictEqual(asked, ['9000000011', '9000000012'], 'the next pass reaches the next person');
  const quiet = await P.run({ fetchPortal: refuse, limit: 1, now: t + 120000 });
  assert.deepStrictEqual([quiet.failed, asked.length], [0, 2], 'both are waiting');
  await P.run({ fetchPortal: async () => { throw new Error('the job portal did not answer in time'); }, limit: 1, now: t + 31 * 60000 });
  const again = JSON.parse(saved[`${P.FAIL}9000000011`]);
  assert.deepStrictEqual([again.tries, again.reason], [2, 'the job portal did not answer in time'], 'tried again after the wait, a thrown error is kept too');
  const ok = await P.run({ fetchPortal: async () => ({ results: [{ candidateId: 'c2', result: 'invited' }] }), now: t + 3 * 3600000 });
  assert.strictEqual(ok.done, 2);
  assert.ok(!saved[`${P.FAIL}9000000011`] && !saved[`${P.FAIL}9000000012`], 'the reason is cleared once they are registered');

  // test numbers only <-> everyone (the switch on the Interested tab)
  const sw = () => JSON.parse(saved[P.KEY]);
  saved[P.KEY] = JSON.stringify({ on: true, since: SINCE, testPhones: ['9000000099'] });
  assert.strictEqual((await P.setMode({ everyone: false })).status, 409, 'already test numbers only');
  assert.strictEqual((await P.setMode({ everyone: true, now: SINCE + 5000 })).test, 0);
  assert.deepStrictEqual([sw().testPhones, sw().keptTestPhones, sw().since], [[], ['9000000099'], SINCE + 5000], 'everyone, from now');
  assert.strictEqual((await P.setMode({ everyone: false })).test, 1);
  assert.strictEqual((await P.setMode({ everyone: true, backlog: true })).since, SINCE + 5000, 'with the last days: the start is not moved');
  saved[P.KEY] = JSON.stringify({ on: false });
  assert.strictEqual((await P.setMode({ everyone: true })).status, 409, 'the switch cannot turn registration on when it is off');
  console.log('portalInterest: all passed');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

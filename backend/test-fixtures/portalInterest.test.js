// Interested on WhatsApp -> portal account + application (founder 2026-12-23). OFF unless switched on.
'use strict';
const assert = require('assert');

// a stand-in database, so a whole pass of run() can be tried without one
const saved = {};
const SINCE = Date.now() - 60000;
const chats = [{ e164: '919000000001', body: 'I am interested', at: Date.now() - 1000, name: 'Test Person', campaignId: null, campaignName: null, requirementId: null, candidateId: null, personType: null, collected: null }];
const fakeDb = {
  appSetting: {
    findUnique: async ({ where }) => (where.key === 'omni.wa.portalRegister' ? { value: JSON.stringify({ on: true, since: SINCE }) } : saved[where.key] ? { value: saved[where.key] } : null),
    upsert: async ({ where, create }) => { saved[where.key] = create.value; },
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
  console.log('portalInterest: all passed');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

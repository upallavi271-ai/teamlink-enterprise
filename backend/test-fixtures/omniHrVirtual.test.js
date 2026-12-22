// HR chat: a virtual / online interview asked for is answered "no, please come" (founder 2026-12-22).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');
(async () => {
  for (const m of ['Can we connect through virtual', 'virtual?', 'Is online interview possible?', 'Can I attend the interview on phone', 'telephonic round available?', 'video call interview sir']) {
    const r = await H.reply({}, m, { jd: null });
    assert.strictEqual(r.reply, H.NO_VIRTUAL, m);
  }
  for (const m of ['I applied online', 'Is it a work from home job or virtual work?', 'My phone number is 9000000000', 'what is the salary']) assert(!H.asksVirtual(m), m);
  for (const m of ['Are you AI?', 'are you a human', 'is this a bot?', 'nuvvu AI aa', 'meeru human aa', 'bot?']) assert.strictEqual((await H.reply({}, m, { jd: null })).reply, H.WHO_AM_I, m);
  for (const m of ['I am an AI engineer', 'is this an AI job role', 'are you hiring', 'what is the salary']) assert(!H.asksIfAi(m), m);
  for (const m of ['Welcome', 'You are welcome', 'Good']) {
    const first = await H.reply({}, m, { jd: null });
    assert.strictEqual(first.reply, H.THANKS_ONCE, m);
    assert.strictEqual((await H.reply({}, m, { jd: null, state: { thanked: true } })).reply, '', m);
  }
  assert.strictEqual((await H.reply({}, 'Is there a swimming pool?', { jd: null })).reply, H.UNKNOWN);
  for (const m of ['How much we can expect', 'According to salary expectation i will come for an interview.basic pay from which amount we can expect', 'Is salary negotiable?', 'My expected salary is 4 LPA']) assert.strictEqual((await H.reply({}, m, { jd: null })).reply, H.CTC_ANSWER, m);
  console.log('omniHrVirtual: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

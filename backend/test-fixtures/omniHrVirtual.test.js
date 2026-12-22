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
  console.log('omniHrVirtual: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

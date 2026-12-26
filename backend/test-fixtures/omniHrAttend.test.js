// HR number: yes -> "will you attend?" -> yes -> "when?" -> the day they name is accepted (2026-12-26).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

(async () => {
  let state = {};
  const say = async (t) => (await H.reply({ e164: '919999999999' }, t, { state, save: async (s) => { state = s; }, holidays: [], jd: '', now: Date.parse('2026-12-28T05:00:00Z') })).reply;
  assert((await say('Yes')).includes(H.ASK_ATTEND));
  assert.strictEqual(await say('Yes'), H.ASK_ATTEND_WHEN);
  assert(/Map:/.test(await say('tomorrow 11 am')));
  assert(state.availability === 'tomorrow 11 am' && !state.askedAttend);
  state = {}; await say('Interested');
  assert(/attend the interview tomorrow[\s\S]*Map:/.test(await say('yes tomorrow'))); // a day said with the yes needs no second question
  state = {}; await say('Yes');
  assert(/reason|why/i.test(await say('No')));
  console.log('omniHrAttend: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

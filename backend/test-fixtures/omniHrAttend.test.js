// HR number: yes -> "available by tomorrow?" (no resume asked) -> yes: come; no: "when?" (founder 2027-01-01).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

(async () => {
  let state = {};
  const say = async (t) => (await H.reply({ e164: '919999999999' }, t, { state, save: async (s) => { state = s; }, holidays: [], jd: '', now: Date.parse('2026-12-28T05:00:00Z') })).reply;
  const first = await say('Yes');
  assert(first.includes(H.ASK_ATTEND) && !/resume/i.test(first));
  assert(/Map:/.test(await say('Yes')));
  assert(state.availability && !state.askedAttend);
  state = {}; await say('Yes');
  assert.strictEqual(await say('No'), H.ASK_ATTEND_WHEN);
  assert(/Map:/.test(await say('tomorrow 11 am')));
  assert(state.availability === 'tomorrow 11 am' && !state.askedAttend);
  state = {}; await say('Interested');
  assert(/attend the interview tomorrow[\s\S]*Map:/.test(await say('yes tomorrow'))); // a day said with the yes needs no second question
  assert(/Monday 4 Jan|4 Jan/.test(H.askAttend(Date.parse('2027-01-02T05:00:00Z')))); // Saturday: tomorrow is Sunday
  console.log('omniHrAttend: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

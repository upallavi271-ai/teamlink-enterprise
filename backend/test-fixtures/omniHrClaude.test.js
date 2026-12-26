// HR replies written by Claude, with the standard answer as the floor (founder 2026-12-26).
'use strict';
const assert = require('assert');
const C = require('../src/omniwa/hrClaude');
const H = require('../src/omniwa/hrChat');

const std = 'Sunday 27 Dec is a holiday (weekly off), so please come on Monday 28 Dec, between 9 AM and 3 PM.';
const opts = (reply) => ({ now: Date.UTC(2026, 11, 26, 7), holidays: [], model: async () => ({ reply }) });

(async () => {
  const good = 'Sorry, Sunday 27 Dec is our weekly off. Please come on Monday 28 Dec, any time from 9 AM to 3 PM.';
  assert.strictEqual(await C.write('sunday ok?', std, opts(good)), good);
  assert.strictEqual(await C.write('sunday ok?', std, opts('Yes, come any time.')), std, 'a dropped date keeps the standard answer');
  assert.strictEqual(await C.write('sunday ok?', std, opts(`${good} Salary is 40000.`)), std, 'an invented figure keeps the standard answer');
  assert.strictEqual(await C.write('x', std, opts('')), std);
  assert.strictEqual(await C.write('x', std, { model: async () => { throw new Error('down'); } }), std);
  assert.strictEqual(await C.write('x', std, { timeoutMs: 20, model: () => new Promise(() => {}) }), std, 'late');
  assert.strictEqual(await C.write('jd', H.DM_JD, opts('short')), H.DM_JD, 'the JD goes word for word');
  assert(!/12500/.test(C.facts({ state: { dm: true } }).replace(/,/g, '')), 'no HR Recruiter salary in a Digital Marketing talk');
  console.log('omniHrClaude: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

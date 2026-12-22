// A candidate who is at the office is not told the timings, "tomorrow" or reschedule (founder 2026-12-22, a live chat).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

(async () => {
  let st = {};
  const say = async (m) => { const r = await H.reply({}, m, { state: st, save: async (x) => { st = x; }, jd: null }); return r.silent ? '' : r.reply; };
  const first = await say('Yes I have reached');
  assert(/6th floor/.test(first) && !/tomorrow|9 AM/i.test(first), first);
  const form = await say('I have tried but my mobil is not supporting');
  assert(/help you with the form/.test(form), form);
  const why = await say('But why ..?\nAs I am already in the office');
  assert(!/9 AM|tomorrow|reschedule/i.test(why), why);
  for (const m of ['Yes', 'But I am in the office']) assert(!/9 AM|tomorrow|reschedule/i.test(await say(m)));
  st = {};
  assert(/6th floor/.test(await say('Hello I am unable find the 606')));
  st = {};
  assert(!/Thank you for coming/.test(await say('After reaching to whom I should contact')));
  assert(!/Thank you for coming/.test(await say('I will reach by 11 am')));
  console.log('omniHrArrival: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

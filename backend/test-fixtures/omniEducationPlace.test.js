// A place with openings that need more than this person has is never called "no vacancies" (2026-12-29).
'use strict';
const assert = require('assert');
const E = require('../src/omniwa/education');

const alive = setInterval(() => {}, 1000);
(async () => {
  const openJobs = async (text, extra, place) => (place && place.name === 'Hyderabad'
    ? { list: '1. Assistant Professor - CSE (M.Tech) - Hyderabad - 2-6 yrs', places: ['Hyderabad'], department: 'Education' }
    : { list: '1. Lab Instructor (B.Tech) - Karnataka - 0-2 yrs', places: ['Karnataka'], department: 'Education' });
  const got = await E.reply({ e164: '919999999999', collected: '{}' }, 'jobs in hyderabad', { openJobs, state: { key: null, done: true, answers: { qualification: 'currently in btech' } }, save: async () => {}, history: [], sent: [] });
  assert(/We do have openings in Hyderabad[\s\S]*postgraduate/.test(got.reply), got.reply);
  assert(!/no vacancies|no openings/i.test(got.reply), got.reply);
  console.log('omniEducationPlace: all passed');
  clearInterval(alive);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

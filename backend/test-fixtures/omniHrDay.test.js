// Real HR candidate messages: a score, pay or experience is never an interview day (2026-12-29).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

const alive = setInterval(() => {}, 1000);
(async () => {
  const jd = { title: 'HR Recruiter', location: 'Hyderabad', salary: '2.4L', closingDate: '2027-01-30', description: 'Walk-in interviews every day.', skills: 'Calling' };
  const now = Date.UTC(2026, 11, 29, 5, 30);
  const ask = async (q) => {
    let st = { askedDay: true };
    await H.reply({}, q, { state: st, save: async (s) => { st = s; }, jd, now, holidays: [] });
    return st.availability;
  };
  for (const q of ['6.2', 'CGPA 7.8', '2.5 lpa', '2026,9.4', '5.5 or 6', '1.5 years of experience']) assert.ok(!(await ask(q)), q);
  for (const q of ['Tomorrow', '26/12', 'Saturday 11am', '02-01-2027']) assert.ok(await ask(q), q);
  console.log('omniHrDay: all passed');
  clearInterval(alive);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

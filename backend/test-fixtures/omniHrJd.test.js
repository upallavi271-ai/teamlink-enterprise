// The HR chat answers job / JD questions from the founder's HR Recruiter job description (2026-12-22).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

(async () => {
  const ask = async (m, state = {}) => (await H.reply({}, m, { state, jd: null })).reply;
  for (const m of ['Send me the JD', 'job details please']) assert(/Any Degree/.test(await ask(m)) && /Naukri/.test(await ask(m)), m);
  for (const m of ['What is the job role?', 'job role enti']) assert(/HR Recruiter/.test(await ask(m)) && /Source candidates/.test(await ask(m)), m);
  assert(/Source candidates/.test(await ask('what are the responsibilities?')));
  assert(/MS Excel/.test(await ask('What skills are required?')));
  assert(/any degree/i.test(await ask('What qualification is needed?')));
  for (const m of ['What are the office timings?', 'Is it work from home?', 'working days?']) assert(/9 AM to 6 PM|office-based|Monday to Saturday/.test(await ask(m)), m);
  assert(/12,500/.test(await ask('What is the salary?')));
  assert(!/6:00 PM/.test(await ask('What are the interview timings?')));
  assert(!/Source candidates/.test(await ask('My qualification is B.Com')));
  console.log('omniHrJd: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

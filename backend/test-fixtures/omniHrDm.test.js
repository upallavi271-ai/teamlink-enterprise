// A Digital Marketing promotion on the HR number sends the founder's job description (founder 2026-12-26).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

const sent = ['*Position* : Digital Marketing\nWe are hiring.'];
async function chat(msgs, campaignId = 'c1', bodies = sent) {
  let st = {}; const out = [];
  for (const m of msgs) {
    const r = await H.reply({ e164: '919000000000', campaignId }, m, { state: st, sent: st.dm ? [] : bodies, save: async (x) => { st = x; }, now: Date.UTC(2026, 11, 28, 7), holidays: [] });
    out.push(r.reply || '');
  }
  return out;
}

(async () => {
  let o = await chat(['Hi', 'send jd', 'What is the salary?', 'What are the skills?']);
  assert(o[0] === H.DM_INVITE && /9 AM to 3 PM/.test(o[0]), o[0]);
  assert(o[1] === H.DM_JD, o[1]);
  assert(/HR team will confirm the salary/.test(o[2]) && !/12,500/.test(o[2]), o[2]);
  assert(o[3] === H.DM_JD, o[3]);
  for (const m of ['Yes', 'Interested', 'What is the timings of the job', 'where is the office location?', 'timings?']) {
    o = await chat([m]);
    assert(o[0] === H.DM_INVITE, `${m}: ${o[0]}`);
  }
  o = await chat(['Not interested']);
  assert(!/Job Description/.test(o[0]), o[0]);
  o = await chat(['Hi'], 'c2', ['Position: HR Recruiter']);
  assert(!/Digital Marketing/.test(o[0]), 'the HR Recruiter campaign is as before');
  console.log('omniHrDm: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

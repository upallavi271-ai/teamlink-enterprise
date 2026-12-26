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
  let o = await chat(['Hi', 'What is the salary?', 'What are the skills?', 'Yes']);
  assert(o[0].startsWith('*Job Description – Digital Marketing*') && /Are you interested in this position\?/.test(o[0]), o[0]);
  assert(/HR team will confirm the salary/.test(o[1]) && !/12,500/.test(o[1]), o[1]);
  assert(o[2] === H.DM_JD, o[2]);
  assert(o[3] === H.DM_INVITE && /9 AM to 3 PM/.test(o[3]), o[3]);
  for (const yes of ['Yes', 'Interested', 'yes I am interested sir', 'ok']) {
    o = await chat([yes, 'send jd']);
    assert(o[0] === H.DM_INVITE, `${yes}: ${o[0]}`);
    assert(o[1] === H.DM_JD, o[1]);
  }
  o = await chat(['Not interested']);
  assert(!/Job Description/.test(o[0]), o[0]);
  o = await chat(['Hi'], 'c2', ['Position: HR Recruiter']);
  assert(!/Digital Marketing/.test(o[0]), 'the HR Recruiter campaign is as before');
  console.log('omniHrDm: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

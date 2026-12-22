// A steel plant (Sales Officer) candidate who wants other jobs gets open ATS jobs, told from their JDs only (founder 2026-12-22).
'use strict';
const assert = require('assert');
const M = require('../src/omniwa/manufacturingChat');

const rows = [
  { id: 'a', title: 'Junior Engineer - Electrical', department: 'Manufacturing', location: null, description: 'Location: Maheshwaram, Telangana\nQualification: B.Tech EEE\nExperience: 2-3 years\nContact: Ravi 9999999999' },
  { id: 'b', title: 'Sales Engineer', department: 'Manufacturing', location: 'Chennai', description: 'Salary Range: Rs 35,000 per month' },
  { id: 'c', title: 'Assistant Professor', department: 'Medical', location: 'Hyderabad', description: '' },
];
(async () => {
  let st = {};
  const say = async (m) => (await M.reply({}, m, { state: st, save: async (x) => { st = x; }, allJobs: async () => rows })).reply;
  const list = await say('I am not interested in steel plant, I want other jobs');
  assert(/1\. /.test(list) && /Electrical/.test(list) && !/Professor/.test(list), list);
  const d = await say('1');
  assert(/Location: /.test(d) && !/9999999999|Contact/.test(d), d);
  assert(/resume/i.test(await say('yes interested')));
  st = {};
  const ch = await say('naaku vere jobs kavali Chennai lo');
  assert(/Sales Engineer, Chennai/.test(ch) && !/Electrical/.test(ch), ch);
  assert(/35,000/.test(await say('1')));
  console.log('omniOtherJobs: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

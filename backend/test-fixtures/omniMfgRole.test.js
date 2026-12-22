// A hardware promotion is answered about that requirement only, never the Sales Officer's (founder's template-based script, 2026-12-22).
'use strict';
const assert = require('assert');
const R = require('../src/omniwa/mfgRole');

const rows = [
  { id: 'h', reqCode: 'REQ-0917', title: 'Hardware Engineer', department: 'Manufacturing', location: 'Hyderabad', experience: '5-8 yrs', salary: '—', description: 'Responsibilities:\nReview and understand electrical schematic designs.\nPerform layout design based on these schematics.' },
  { id: 'd', reqCode: 'REQ-0899', title: 'Hardware Design System Engineer', department: 'Manufacturing', location: 'Hyderabad', experience: '2-12 yrs', salary: '—', description: 'Design and development of RF tracking systems using FPGA.' },
  { id: 's', title: 'Sales Officer', department: 'Manufacturing', location: 'Bangalore', description: '' },
];
(async () => {
  assert.deepStrictEqual(R.match(rows, { words: 'hardware engineer promo 22' }).map((r) => r.id), ['h']);
  assert.deepStrictEqual(R.match(rows, { words: 'Hardware Design System Engineer opening' }).map((r) => r.id), ['d']);
  assert.strictEqual(R.match(rows, { words: 'hardware data 1' }).length, 2);
  for (const w of ['Staff Nurse hard disk data 1500', 'sales officer jindal', 'Microbiology Total Data Base man 5']) assert.strictEqual(R.match(rows, { words: w }).length, 0, w);
  assert.strictEqual(R.match(rows, { requirementId: 's', words: 'hardware' }).length, 0);

  let st = {};
  const say = async (m, jobs = [rows[0]]) => (await R.reply({ campaignId: 'c' }, m, { jobs, state: st, save: async (x) => { st = x; }, allJobs: async () => rows })).reply;
  assert(/years of experience/.test(await say('Yes')));
  const sal = await say('What is the salary?');
  assert(/20 LPA/.test(sal) && !/27,000/.test(sal) && /years of experience/.test(sal), sal);
  assert(/company name/.test(await say('Which company?')));
  assert(/schematic/.test(await say('6 years')));
  for (const m of ['yes, PCB layout', 'Engineer at ABC', 'Hyderabad', '18 LPA', '30 days']) await say(m);
  assert(/noted your details/.test(await say('I will send tonight')));
  st = {};
  assert(/which one/i.test(await say('yes', rows.slice(0, 2))));
  console.log('omniMfgRole: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

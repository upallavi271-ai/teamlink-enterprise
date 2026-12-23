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
  assert(/whenever it is ready/.test(await say('I will send tonight')));
  st = {};
  assert(/which one/i.test(await say('yes', rows.slice(0, 2))));
  console.log('omniMfgRole: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

// whatever is promoted, the chat follows the promotion message (founder 2026-12-23)
(async () => {
  const ad = 'Dear A,\n\nYour profile is under consideration for an Anatomy Faculty Opportunity in Multiple locations.\n\nPositions Available : \nSenior Resident/Professor\n\n📍 Location:  Multiple locations\n\n📝 Apply Here:\nhttps://forms.gle/abc\n';
  const rows = [{ id: 's', title: 'Sales Officer', department: 'Manufacturing', description: '' }];
  const deps = (text) => ({ isNumber: async () => true, rows: async () => rows, sent: async () => [text] });
  const conv = { numberId: 'n', campaignId: 'gs:1', campaignName: 'Anatomy_man_2' };
  const jobs = await R.jobsFor(conv, deps(ad));
  assert.strictEqual(jobs[0].title, 'Anatomy Faculty');
  let st = {};
  const say = async (m) => (await R.reply(conv, m, { jobs, state: st, save: async (x) => { st = x; }, allJobs: async () => [] })).reply;
  assert(/years of experience/.test(await say('Yes')));
  assert(/forms\.gle\/abc/.test(await say('send the link')));
  assert(/not specified/.test(await say('salary?')));
  assert(/qualification/.test(await say('4 years')));
  assert.deepStrictEqual(await R.jobsFor({ ...conv, campaignName: 'x' }, deps('opening for a Sales Officer position with Jindal Steel')), []);
  assert.deepStrictEqual(await R.jobsFor({ numberId: 'n' }, deps('')), []);
  const chem = R.fromMessage('Your profile is under review for a Chemical Plant Operator position.\n👨‍💼 Position: Chemical Plant Operator / Production Executive\n📍 Location: Hyderabad\n🕒 Interview Mode: Offline');
  assert(chem.location === 'Hyderabad' && chem.mode === 'Offline' && /Chemical Plant/.test(chem.title));
  st = { campaignId: 'gs:old', step: 'done', id: jobs[0].id, answers: { experience: '4' } };
  assert(/years of experience/.test(await say('YES')));
  st = { campaignId: 'gs:1', step: 'location', id: jobs[0].id, answers: { experience: '5', skills: 'yes', current: 'a' } };
  assert(/expected salary/.test(await say('yes working in hyderabad and relocation is okay to mee?')));
  assert(/notice/.test(await say('4.5 lpa')));
  assert(/resume/.test(await say('1 month')));
  assert(/whenever it is ready/.test(await say('no right now i will send later')));
  const prof = await R.jobsFor({ ...conv, campaignName: 'test ai chatbot 3', collected: JSON.stringify({ role: { id: 'h', campaignId: 'gs:1' } }) }, { isNumber: async () => true, rows: async () => [{ id: 'h', title: 'Hardware Engineer', department: 'Manufacturing', description: '' }], sent: async () => ['Your profile is currently under review for an -Regular Medical Faculty requirement based on your experience.\nPositions: Senior Resident / Assistant Professor', 'shortlisted for the Hardware Engineer position'] });
  assert.strictEqual(prof[0].title, 'Medical Faculty');
  const q = await R.reply(conv, 'yes', { jobs: prof, state: { campaignId: 'gs:1', id: 'h', step: 'done', answers: {} }, allJobs: async () => [] });
  assert(/years of experience/.test(q.reply), q.reply);
  console.log('omniMfgRole campaigns: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

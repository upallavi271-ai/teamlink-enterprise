// Omni-Channel WhatsApp AI on the Education numbers (omniwa/education.js): fixed trust answers, short vs detailed, job questions from the JD only.
//   node backend/test-fixtures/omniEducation.test.js
const assert = require('node:assert/strict');
const E = require('../src/omniwa/education');

(async () => {
  assert.equal(E.trustReply('Do you charge any money?'), 'No. We do not charge candidates any money.');
  assert.match(E.trustReply('meeru emaina money charge chestara'), /^Ledu andi/);
  const real = E.trustReply('Is your company true?');
  assert.match(real, /genuine/); assert.match(real, /606, 6th Floor, Manjeera Trinity, KPHB/); assert.match(real, /https:\/\/tmlink\.in/);
  assert.match(E.trustReply('where is your office?'), /KPHB/);
  assert.equal(E.trustReply('What salary will the college give?'), null);
  assert.equal(E.trustReply('Does the college provide free food?'), null);
  assert.equal(E.trustReply('Where is the college located?'), null);
  assert.match(E.ackReply('Yes'), /confirming your interest/);
  assert.match(E.ackReply('avunu'), /note chesamu/);
  assert.equal(E.ackReply('yes, what is the salary?'), null);
  assert.ok(E.faqSearch('Will I get PF and ESI?').some((r) => /PF/.test(r.q)));

  let seen = '';
  const model = async (system) => { seen = system; return { reply: 'ok' }; };
  const job = { available: true, title: 'Assistant Professor CSE', salary: '30,000 per month', location: 'Guntur' };
  const fixed = await E.reply({}, 'any fees?', { model, history: [], job });
  assert.equal(fixed.written, true); assert.equal(seen, '', 'a trust question never reaches the model');
  await E.reply({}, 'what is the salary?', { model, history: [], job });
  assert.match(seen, /one to three short lines/); assert.match(seen, /Salary: 30,000 per month/); assert.match(seen, /about the job/);
  await E.reply({}, 'explain the job in detail', { model, history: [], job });
  assert.match(seen, /Up to eight short points/);
  await E.reply({}, 'what is the salary?', { model, history: [], job: { available: false } });
  assert.match(seen, /No job description is linked/);
  // after our promotion: yes -> one job question at a time; a question is answered and the owed one follows; no is argued once only
  const F = require('../src/omniwa/educationFlow');
  let r = F.turn('Yes', undefined, 'c1');
  assert.match(r.reply, /qualification/); assert.equal(r.state.step, 0);
  assert.equal(F.turn('what is the salary?', r.state, 'c1'), null);
  assert.match(F.again(r.state), /qualification/);
  r = F.turn('M.Tech CSE', r.state, 'c1');
  assert.equal(r.state.answers.qualification, 'M.Tech CSE'); assert.match(r.reply, /Which year/);
  r = F.turn('salary is low', r.state, 'c1');
  assert.match(r.reply, /final salary/i); assert.match(r.reply, /Which year/);
  let n = F.turn('not interested', undefined, 'c1');
  assert.match(n.reply, /concern/); assert.ok(!n.notInterested);
  n = F.turn('not interested', n.state, 'c1');
  assert.equal(n.notInterested, true);
  let s = F.turn('yes', undefined, 'c2').state;
  for (let i = 0; i < F.STEPS.length - 1; i++) s = F.turn(`answer ${i}`, s, 'c2').state;
  const end = F.turn('all with me', s, 'c2');
  assert.ok(end.handoff && end.state.done);
  assert.equal(F.turn('yes', end.state, 'c2'), null, 'finished: not asked again');
  assert.equal(F.turn('yes', end.state, 'c3').state.step, 0, 'a new promotion starts again');
  assert.match(E.topicReply('M.Tech pursuing, can I apply?'), /completed M\.Tech/);
  assert.match(E.topicReply('I have only B.Tech, eligible aa?'), /PG|postgraduate/);
  assert.match(E.topicReply('I am a fresher, can I apply?'), /freshers/);
  assert.match(E.topicReply('do you give job guarantee?'), /cannot guarantee/);
  assert.match(E.topicReply('what documents are needed?'), /CMM/);
  assert.match(E.topicReply('call me'), /call/);
  assert.equal(E.topicReply('what is the salary?'), null);
  assert.equal((await E.reply({}, 'send me the job details', { model, history: [], job, sent: ['OUR PROMO'] })).reply, 'OUR PROMO');
  console.log('omniEducation: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

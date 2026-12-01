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
  console.log('omniEducation: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

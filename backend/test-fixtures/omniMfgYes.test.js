// Manufacturing campaign YES (omniwa/mfgFlow.js): name, fresher / experienced, company, current salary, years, expected salary, resume.
//   node backend/test-fixtures/omniMfgYes.test.js
const assert = require('node:assert/strict');
const M = require('../src/omniwa/mfgFlow');
const F = require('../src/omniwa/educationFlow');

// the chat is a Manufacturing one by the job's department, the campaign's name or the message we sent
assert.ok(M.isManufacturing({ department: 'Manufacturing' }));
assert.ok(M.isManufacturing({ campaignName: 'Manufacturing hiring Dec' }));
assert.ok(M.isManufacturing({ sent: ['Dear Ravi, Manufacturing jobs ...'] }));
assert.ok(!M.isManufacturing({ department: 'Education', campaignName: 'Faculty', sent: ['Faculty job'] }));

// YES starts it with the name, not the interview date
let r = M.turn('YES', undefined, 'c1');
assert.match(r.reply, /Thank you for your interest\.\nMay I know your full name/); assert.ok(!/date and time/i.test(r.reply)); assert.equal(r.interested, true);
assert.equal(M.turn('hello there', undefined, 'c1'), null, 'not a yes: ordinary answering');
r = M.turn('Sravanthi Goud', r.state, 'c1');
assert.match(r.reply, /Thank you, Sravanthi Goud\. Are you a fresher or experienced/);
assert.equal(M.turn('what is the salary?', r.state, 'c1'), null, 'a question is answered as usual');
assert.match(M.again(r.state), /fresher or experienced/);

// experienced: company, current salary, years, expected salary, resume
let s = r.state; const keys = [];
r = M.turn('Experienced', s, 'c1'); keys.push(r.state.key); assert.match(r.reply, /Which company/);
r = M.turn('Tata Motors', r.state, 'c1'); assert.match(r.reply, /current salary/);
r = M.turn('22000', r.state, 'c1'); assert.match(r.reply, /how many years|years of experience/i);
r = M.turn('3 years', r.state, 'c1'); assert.match(r.reply, /expected salary/);
r = M.turn('28000', r.state, 'c1'); assert.match(r.reply, /resume/); assert.equal(r.state.key, 'resume');
r = M.turn('[document]', r.state, 'c1');
assert.ok(r.state.done && r.handoff && /recruitment team/.test(r.reply));
assert.equal(r.state.answers.company, 'Tata Motors'); assert.equal(r.state.answers.expectedSalary, '28000');
assert.equal(M.turn('yes', r.state, 'c1'), null, 'finished: not asked again');

// fresher: no company / current salary / years
r = M.turn('ok', undefined, 'c2'); r = M.turn('Ravi', r.state, 'c2'); r = M.turn('Fresher', r.state, 'c2');
assert.match(r.reply, /expected salary/); assert.equal(r.state.key, 'expectedSalary');
r = M.turn('no experience', M.turn('Ravi', M.turn('YES', undefined, 'c3').state, 'c3').state, 'c3'); assert.equal(r.state.key, 'expectedSalary');

// Tenglish, and a plain no at the start
r = M.turn('avunu', undefined, 'c4'); assert.match(r.reply, /Mee full name/);
r = M.turn('no', M.turn('yes', undefined, 'c5').state, 'c5'); assert.equal(r.notInterested, true);

// Education behaviour is untouched
let e = F.turn('Interested', undefined, 'c1');
assert.match(e.reply, /full name/); assert.equal(e.state.key, 'name');
assert.equal(F.STEPS[0][0], 'name'); assert.equal(F.STEPS[1][0], 'qualification');
console.log('omniMfgYes ok');

// "any negosiable in salary" is about the chat's own job, never another one (founder 2026-12-21: answered about an HR Recruiter job)
const T = require('../src/omniwa/tools');
const jindal = { available: true, title: 'Sales Officer', salary: '27,000 - 38,000' };
for (const q of ['any negosiable in salary', 'is salary negotiable?', 'hike untunda negotiation']) {
  const a = T.quickAnswer(jindal, q);
  assert.ok(a && a.text, q);
  assert.match(a.text, /27,000 - 38,000/); assert.match(a.text, /skills and experience within this range/); assert.match(a.text, /recruitment team will discuss/);
  assert.ok(!/HR Recruiter/.test(a.text));
}
assert.match(T.quickAnswer({ available: true, title: 'X' }, 'any negosiable in salary').text, /skills and experience; our recruitment team/);
assert.match(T.quickAnswer(jindal, 'what is the salary?').text, /^The salary: 27,000/, 'plain salary question unchanged');
console.log('negotiable ok');

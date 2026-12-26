// Fit score: experience as people really type it, and the designation (26 Dec 2026). node test-fixtures/matchingExperience.test.js
'use strict';
const assert = require('assert');
const M = require('../src/utils/matching');

const fit = (cand, req) => M.computeMatch({ name: 'Test', ...cand }, { title: 'Staff Nurse', ...req });
const says = (list, words) => list.some((t) => t.includes(words));

// experience
const exp = (years, typed) => fit({ experienceYears: years }, { experience: typed });
assert.ok(says(exp(7, '5+ years').reasons, '7 yrs is inside'), '5+ years, 7');
assert.ok(says(exp(3, '5+ years').gaps, '3 yrs is below'), '5+ years, 3');
assert.ok(says(exp(1, 'minimum 3 years').gaps, '1 yrs is below'), 'minimum 3');
assert.ok(says(exp(4, 'above 1 year').reasons, '4 yrs is inside'), 'above 1 year');
assert.ok(says(exp(4, '2 to 5 years').reasons, '4 yrs is inside'), '2 to 5');
assert.ok(says(exp(4, '2-5 years').reasons, '4 yrs is inside'), '2-5 as before');
assert.ok(says(exp(4, 'upto 2 years').gaps, 'Over-qualified'), 'upto 2');
assert.ok(says(exp(1, '1.5 years').gaps, '1 yrs is below'), '1.5 years is not read as 5');
assert.ok(!says(exp(null, 'freshers').reasons, 'yrs is inside'), 'unknown experience is not called 0');
assert.ok(says(exp(0, 'freshers').reasons, '0 yrs is inside'), 'a fresher fits a freshers job');
assert.ok(!says(exp(8, 'freshers and experienced').gaps, 'Over-qualified'), 'freshers and experienced');
assert.ok(!says(exp(8, 'as per NMC norms').gaps, 'Over-qualified'), 'no number, no judgement');
const noRel = fit({ experienceYears: 6, relevantExperienceYears: null }, { experience: '5+ years' });
assert.ok(!says(noRel.gaps, 'relevant') && !says(noRel.reasons, '0 yrs relevant'), 'empty relevant experience is unknown');

// designation
const of = (current, title) => fit({ currentDesignation: current }, { title });
const different = (current, title) => says(of(current, title).gaps, 'Different designation');
assert.ok(different('Staff Nurse', 'Professor'));
assert.ok(different('Java Developer', 'Staff Nurse'));
for (const [current, title] of [['Nursing Officer', 'Staff Nurse'], ['Gynecologist', 'Consultant — Gynecology'], ['Lecturer', 'Assistant Professor'], ['HR Executive', 'HR Recruiter'],
  ['Software Developer', 'Software Engineer'], ['Accountant', 'Accounts Executive'], ['', 'Professor'], ['NA', 'Professor'], ['Fresher', 'Staff Nurse'], ['Manager', 'Professor']]) {
  assert.ok(!different(current, title), `${current} -> ${title}`);
}
assert.strictEqual(of('Professor', 'Professor').overall - of('Staff Nurse', 'Professor').overall, 15);
console.log('matching experience and designation: all passed');
process.exit(0);

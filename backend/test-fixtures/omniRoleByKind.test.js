// Omni-Channel: which Green Start role a TeamLink login gets (utils/omniDeptLogins.js staffRoleFor).
//   node backend/test-fixtures/omniRoleByKind.test.js
const assert = require('node:assert/strict');
const D = require('../src/utils/omniDeptLogins');

delete process.env.OMNI_ROLE_BY_KIND;
for (const k of ['recruiter', 'tl', 'bde', 'view', 'hr', 'none']) assert.equal(D.staffRoleFor(k), 'team_leader', `${k}: switch off = Team Leader as before`);
process.env.OMNI_ROLE_BY_KIND = '1';
assert.equal(D.staffRoleFor('recruiter'), 'recruiter');
for (const k of ['tl', 'bdetl', 'bde', 'view', 'hr', 'marketing']) assert.equal(D.staffRoleFor(k), 'team_leader', `${k} stays Team Leader`);
// All Customers for Team Leads only, the Green Start side (2026-12-02): OMNI_CUSTOMERS_TL_ONLY (off by default) gives Manager / AM, BDE and Marketing the Recruiter role
delete process.env.OMNI_CUSTOMERS_TL_ONLY;
for (const k of ['view', 'bde', 'marketing']) assert.equal(D.staffRoleFor(k), 'team_leader', `${k}: customers switch off = Team Leader as before`);
process.env.OMNI_CUSTOMERS_TL_ONLY = '1';
for (const k of ['view', 'bde', 'marketing', 'recruiter']) assert.equal(D.staffRoleFor(k), 'recruiter', `${k}: customers switch on = Recruiter (no All Customers)`);
for (const k of ['tl', 'bdetl', 'hr', 'none']) assert.equal(D.staffRoleFor(k), 'team_leader', `${k} keeps Team Leader with the customers switch on`);
console.log('omniRoleByKind: all passed');
process.exit(0);

// Interested on WhatsApp -> portal account + application (founder 2026-12-23). OFF unless switched on.
'use strict';
const assert = require('assert');
const P = require('../src/utils/portalInterest');

assert.strictEqual(P.interest(['YES'], { promoted: true }), 'interested');
assert.strictEqual(P.interest(['YES']), null);
assert.strictEqual(P.interest(['I am interested']), 'interested');
assert.strictEqual(P.interest(['yes', 'not interested'], { promoted: true }), null);
assert.strictEqual(P.interest(['[Document: cv.pdf]']), 'resume');
assert.strictEqual(P.interest(['what is the salary?'], { promoted: true }), null);
const req = { id: 'r1', title: 'Hardware Engineer', department: 'Manufacturing' };
assert.strictEqual(P.jobFor({ campaignName: 'hardware_engineer_shine' }, req), 'r1');
assert.strictEqual(P.jobFor({ campaignName: 'test ai chatbot 3' }, { id: 'h', title: 'HR Recruiter', department: 'HR' }), null);
assert.strictEqual(P.jobFor({ campaignName: 'hr_recruiter_promotion_22' }, { id: 'h', title: 'HR Recruiter', department: 'HR' }), 'h');
console.log('portalInterest: all passed');
process.exit(0);

// the bot's own reply is not "our person is chatting" (2026-12-26)
'use strict';
const assert = require('assert');
const { staffIn } = require('../src/omniwa/gsCampaign');

const at = new Date().toISOString();
const msg = (text) => ({ direction: 'outbound', sentBy: { id: 'u1', name: 'HR' }, createdAt: at, text });
const ours = ['Please come for the interview. Bring your resume.'];
assert.strictEqual(staffIn([msg('Please come for the interview.\nBring your resume.')], 0, ours), null);
assert(staffIn([msg('Let us know once your course is done'), msg(ours[0])], 0, ours), 'a typed message still counts');
console.log('omniStaffOwn: all passed');
process.exit(0);

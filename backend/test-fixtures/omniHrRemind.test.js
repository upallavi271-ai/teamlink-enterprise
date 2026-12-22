// HR number: a candidate who has said neither yes nor no is asked once "are you interested?" (founder 22 Dec 2026).
'use strict';
const assert = require('assert');
const R = require('../src/omniwa/silentRemind');

assert.strictEqual(R.hrUndecided({}), true);
assert.strictEqual(R.hrUndecided({ hr: { reason: null } }), true);
for (const hr of [{ declined: true }, { askedDay: true }, { askedAvailability: true }]) assert.strictEqual(R.hrUndecided({ hr }), false);
assert(/"Interested".*"Not interested"/.test(R.hrAsk(false)));
assert(/interest unda\?/.test(R.hrAsk(true)));
console.log('omniHrRemind: all passed');
process.exit(0);

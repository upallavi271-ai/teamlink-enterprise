// Real candidate messages: scores, pay, years and dates are never a time; times still are (2026-12-29).
'use strict';
const assert = require('assert');
const T = require('../src/omniwa/educationTime');

const now = Date.UTC(2026, 11, 29, 5, 30);
for (const s of ['2020 8.35 cgpa', '8.25', '7.24', '9.17', '2.10', '3.25', '8.20', '1.25 k', '2.10,000', '1.25 atleast', '1.55 in hand', '4.11 years', '7.10 yrs', '7.50 in mit college',
  'My current is 16.40 Papa', 'I m getting 4.5 pm', 'I may consider at 2 lpm', 'Looking for on paper expected 2.5 pm', '20.12.26', 'CGPA 8.00', 'Good Morning']) {
  assert.equal(T.wantedAt(s, now), null, s);
}
for (const s of ['11:30', '11.30', '8.00', '10:30 AM', '8.40 pm', '5pm', 'tomorrow 10 am', '23/12/26 at 11 am', '11:30 ki free ga vuntanu', 'call me at 5.45', 'after 1 hour', 'evening', 'I have 5 years experience, call me at 6 pm']) {
  assert.ok(T.wantedAt(s, now), s);
}
console.log('omniEducationTime: all passed');

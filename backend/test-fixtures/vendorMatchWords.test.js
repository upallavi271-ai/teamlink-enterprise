// Expense -> vendor: a vendor's own "match words" (e.g. "laptop repair") tie an expense to it when no vendor name was typed.
//   node backend/test-fixtures/vendorMatchWords.test.js
const assert = require('node:assert/strict');
const { vendorByWords, wordsOf } = require('../src/utils/vendorMaster');

const brilliant = { id: 'b', name: 'Brilliant Repair', isActive: true, matchWords: 'Laptop Repair, screen  repair' };
const other = { id: 'o', name: 'Other Co', isActive: true, matchWords: 'laptop' };
const off = { id: 'x', name: 'Old', isActive: false, matchWords: 'laptop repair' };

assert.deepEqual(wordsOf('Laptop Repair, screen  repair;ab'), ['laptop repair', 'screen repair']);
assert.equal(vendorByWords([null, 'laptop repair', null, null], [brilliant]).id, 'b');          // category says it
assert.equal(vendorByWords(['', 'Misc', 'Paid for LAPTOP   repair at shop', ''], [brilliant]).id, 'b'); // description says it, case/space blind
assert.equal(vendorByWords(['', 'Misc', 'tea', ''], [brilliant]), null);                        // nothing matches
assert.equal(vendorByWords(['', 'laptop repair', '', ''], [other, brilliant]).id, 'b');         // longest phrase wins
assert.equal(vendorByWords(['', 'laptop repair', '', ''], [off]), null);                        // switched-off vendor never claims
assert.equal(vendorByWords(['', 'laptop repair', '', ''], [brilliant, { ...brilliant, id: 'c' }]), null); // two equal claims = a person decides
assert.equal(vendorByWords([], [brilliant]), null);
console.log('vendorMatchWords: all passed');

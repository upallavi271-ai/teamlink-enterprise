'use strict';
const assert = require('assert');
const { wish, FROM, TO } = require('../src/omniwa/newYear');

const at = (now, extra = {}) => wish({ input: 'hi', phone: '910000000001', now, ...extra });
assert.strictEqual(at(FROM - 1), '');
assert.strictEqual(at(TO), '');
assert.ok(at(FROM).includes('Happy New Year 2027'));
assert.ok(at(FROM, { input: 'salary entha andi' }).includes('korukuntunnam'));
assert.ok(at(FROM, { input: 'జీతం ఎంత' }).includes('శుభాకాంక్షలు'));
assert.ok(at(FROM, { employer: true }).includes('organisation'));
assert.strictEqual(at(FROM, { input: 'please stop' }), '');
assert.strictEqual(at(FROM, { input: 'he passed away' }), '');
assert.strictEqual(at(FROM, { ctx: { notInterested: true } }), '');
console.log('omniNewYear ok');

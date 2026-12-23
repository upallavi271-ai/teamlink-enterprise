// The chatbot never repeats one reply in a chat (founder 2026-12-23).
'use strict';
const assert = require('assert');
const { noRepeat } = require('../src/omniwa/noRepeat');
const T = 'Thank you. Our recruitment team will take it from here.';
assert.deepStrictEqual(noRepeat([], 'YES', T), { text: T, handoff: false });
assert.strictEqual(noRepeat([T], 'ok', T).text, null);
assert.strictEqual(noRepeat([T], '[Photo]', T).text, null);
const a = noRepeat([T], 'but i want to attend the interview on 29', T);
assert.ok(a.text.startsWith('Noted: "but i want') && a.handoff);
assert.strictEqual(noRepeat([T, a.text], 'can I come at 5', T).text, null);
assert.strictEqual(noRepeat(['Your qualification?'], 'what', 'Your qualification?').text, 'Sorry, I could not follow that. Your qualification?');
assert.strictEqual(noRepeat([T], 'send the link again', T).text, T);
assert.strictEqual(noRepeat(['Your qualification?', 'Your experience?'], '5', 'Your qualification?').text, 'Your qualification?');
console.log('omniNoRepeat: all passed');

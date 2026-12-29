// Real candidate messages the Medical and Manufacturing chats misread (2026-12-29).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = (f) => fs.readFileSync(path.join(__dirname, '../src/omniwa', f), 'utf8');
const re = (text) => { const i = text.lastIndexOf('/'); return new RegExp(text.slice(1, i), text.slice(i + 1)); };
const third = re(/const THIRD = (\/.*\/i);/.exec(src('doctorChat.js'))[1]);
for (const s of ['Assistant professor', 'I am eligible for Assistant professor', 'On paper Assistant prof Pathology', 'staff nurse', 'I want teaching staff post']) assert.ok(!third.test(s), s);
for (const s of ['I am his PA', 'This is the secretary', 'on behalf of Dr Rao', 'I will pass it on', 'assistant to doctor']) assert.ok(third.test(s), s);
const cb = re(/tag: 'CB - Callback Required', re: (\/\(\?<!.*?\/i),/.exec(src('manufacturingChat.js'))[1]);
for (const s of ['expected 2.5 pm', 'expected 3.75 pm']) assert.ok(!cb.test(s), s);
for (const s of ['call at 7.30 pm', '5pm', '10:00 am']) assert.ok(cb.test(s), s);
console.log('omniBotReading: all passed');

// A resume in any chat: its details are sent back to be confirmed; yes and a correction are noted (2026-12-26).
'use strict';
const assert = require('assert');
const R = require('../src/omniwa/resumeConfirm');

const alive = setInterval(() => {}, 1000); // the module's own timers do not keep node running
(async () => {
  const conv = { id: 'c1', e164: '919999999999', numberId: 'n1', candidateId: 'k1', collected: '{}' };
  const notes = []; const sent = [];
  const deps = {
    isResume: () => true, delayMs: 0, allowed: async (c) => c, addNote: async (d) => notes.push(d.body),
    read: async () => ({ skills: ['excel', 'tally'], totalExperienceYears: 2, location: 'Guntur', currentCtc: '3 LPA' }),
    send: async (c, t) => { sent.push(t); return { ok: true }; },
    save: async (c, check) => { c.collected = JSON.stringify(check ? { resumeCheck: check } : {}); },
  };
  assert.strictEqual((await R.onFile(conv, {}, deps)).sent, true);
  assert(/excel, tally/.test(sent[0]) && /2 years/.test(sent[0]) && /Guntur/.test(sent[0]) && /current 3 LPA/.test(sent[0]) && /Is this correct\?/.test(sent[0]));
  assert.strictEqual(await R.reply(conv, 'what is the salary?', deps), null); // their own question: the chat's bot
  assert(/which detail is wrong/.test((await R.reply(conv, 'No', deps)).reply));
  assert(/noted your correction/.test((await R.reply(conv, 'Experience is 3 years', deps)).reply));
  assert(/3 years/.test(notes[0]));
  assert.strictEqual(await R.reply(conv, 'Yes', deps), null); // closed
  await R.onFile(conv, {}, deps);
  assert(/available to attend the interview/.test((await R.reply(conv, 'Yes', { ...deps, isHr: async () => true })).reply));
  await R.onFile(conv, {}, deps);
  deps.isHr = async () => false;
  assert(/confirmed/.test((await R.reply(conv, 'Yes', deps)).reply));
  assert(/Please also tell us your skills, salary/.test(R.messageOf(R.detailsOf({ totalExperienceYears: 0, location: 'Vizag' }), false)));
  assert.strictEqual((await R.onFile(conv, {}, { ...deps, allowed: async () => null })).sent, false);
  // Claude's reading; a place that is not in the resume is not taken, and no answer keeps the app reader's details
  const c = await R.byClaude('Lives in Guntur. CTC 3,20,000', { location: 'Guntur', skills: ['x'] }, async () => ({ skills: ['Tally'], experienceYears: 2, location: 'Mumbai', currentSalary: '320000' }));
  assert.deepStrictEqual([c.skills, c.totalExperienceYears, c.location, c.currentCtc], [['Tally'], 2, 'Guntur', '320000']);
  assert.deepStrictEqual(await R.byClaude('x', { location: 'Vizag' }, async () => { throw new Error('down'); }), { location: 'Vizag' });
  console.log('omniResumeConfirm: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

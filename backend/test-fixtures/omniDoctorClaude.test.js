'use strict';
// doctors chat written by Claude from the founder's sample chats (31 Dec 2026), and Claude answering questions of the other chats
const assert = require('assert');
const DC = require('../src/omniwa/doctorClaude');
const Kb = require('../src/omniwa/doctorKb');
const Doc = require('../src/omniwa/doctorChat');
const Bot = require('../src/omniwa/botClaude');

const alive = setInterval(() => {}, 1000);
const say = (reply, extra = {}) => async () => ({ reply, ...extra });

(async () => {
  assert.strictEqual(Kb.CHATS.length, 356);
  assert.ok(Kb.search('what are your charges')[0].title.includes('charges'));
  assert.ok(Kb.pick('salary entha').length <= 9000);

  // doctors only
  assert.ok(DC.isDoctorTalk({ campaign: true, promo: 'Hiring Assistant Professor MD Anatomy' }));
  assert.ok(DC.isDoctorTalk({ campaign: true, promo: 'Hi', input: 'I am a doctor, MBBS' }));
  assert.ok(DC.isDoctorTalk({}));
  assert.ok(!DC.isDoctorTalk({ campaign: true, promo: 'Hiring Staff Nurse, GNM / BSc Nursing. TeamLink Consultants', input: 'yes' }));
  assert.ok(!DC.isDoctorTalk({ campaign: true, promo: 'Walk-in for Sales Officer', input: 'yes' }));

  assert.ok(!DC.isDoctorTalk({ campaign: true, promo: 'Hi Dr.Y.Sarojini, your interview for Faculty - CSE starts in 15 minutes' }));
  assert.ok(DC.isDoctorTalk({ campaign: true, promo: 'Hi Hamsini, your interview for Associate Professor - Pathology starts in 15 minutes' }));

  const facts = { title: 'Senior Resident - Medicine', location: 'Nizamabad', salary: '150000 per month' };
  let system = '';
  const ok = await DC.write('salary entha?', { model: async (s) => { system = s; return { reply: 'Salary nelaki 150000 Doctor. Mee qualification enti?', status: 'interested', details: { qual: 'MD', junk: 'x' } }; }, facts });
  assert.deepStrictEqual(ok.details, { qual: 'MD' });
  assert.ok(system.includes('Nizamabad') && system.includes('SAMPLE CHATS'));
  assert.strictEqual(await DC.write('salary?', { model: say('It is 2.5 lakh Doctor.'), facts }), null); // a salary that is in nothing
  assert.strictEqual(await DC.write('salary?', { model: say('It is [verified salary].'), facts }), null);
  assert.strictEqual(await DC.write('are you human?', { model: say('Yes, I am a real person.'), facts }), null);
  assert.strictEqual(await DC.write('hi', { model: async () => new Promise(() => {}), facts, timeoutMs: 20 }), null);
  assert.ok((await DC.write('charges?', { model: say('Our charge is 8.33% + GST of annual salary, with 1 month replacement.'), facts: {} })).reply);

  // through the doctor chat: Claude's reply goes; an opt-out never reaches it; without Claude the fixed chat answers
  const conv = { id: 'c1', e164: '910000000000', collected: '{}' };
  let state = {}; const save = async (s) => { state = s; };
  const vacancy = { title: 'Senior Resident - Medicine', location: 'Nizamabad' };
  const r = await Doc.reply(conv, 'Where is it?', { vacancy, state, save, claude: say('It is in Nizamabad, Doctor. What is your qualification?') });
  assert.strictEqual(r.reply, 'It is in Nizamabad, Doctor. What is your qualification?');
  let out = false; let called = false;
  await Doc.reply(conv, 'stop messaging me', { vacancy, state, save, optOut: async () => { out = true; }, claude: async () => { called = true; return { reply: 'x' }; } });
  assert.ok(out && !called);
  const plain = await Doc.reply(conv, 'Hi', { vacancy, state: {}, save, claude: async () => null });
  assert.ok(/TeamLink/.test(plain.reply));

  // the other chats: only a question goes to Claude, and it may not add or drop a figure
  const std = { reply: 'The interview is at 11. Are you a GNM or BSc Nursing?', ctx: {} };
  assert.strictEqual((await Bot.answer('nursing', 'ok', std, { model: say('changed') })).reply, std.reply);
  assert.strictEqual((await Bot.answer('nursing', 'what is GNM?', std, { model: say('GNM is a nursing diploma. The interview is at 11. Are you a GNM or BSc Nursing?') })).reply.slice(0, 6), 'GNM is');
  assert.strictEqual((await Bot.answer('nursing', 'salary entha?', std, { model: say('Salary 25000. Interview at 11.') })).reply, std.reply);
  assert.strictEqual((await Bot.answer('nursing', 'where?', std, { model: say('Our team will confirm.') })).reply, std.reply);

  clearInterval(alive);
  console.log('omniDoctorClaude ok');
})().catch((e) => { console.error(e); process.exit(1); });

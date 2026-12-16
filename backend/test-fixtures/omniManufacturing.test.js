'use strict';
const assert = require('assert');
const M = require('../src/omniwa/manufacturingChat');
const { JOB } = require('../src/omniwa/manufacturingKb');

const chat = () => {
  let state = {};
  return { say: async (t) => { const r = await M.reply({}, t, { state, save: async (s) => { state = JSON.parse(JSON.stringify(s)); } }); return r; }, state: () => state };
};

(async () => {
  // the whole screening, in Tenglish
  let c = chat();
  assert.match((await c.say('hi')).reply, /Which language/);
  assert.match((await c.say('4')).reply, /Sales Officer[\s\S]*interest unda/);
  assert.match((await c.say('yes')).reply, /field sales lo enni years/);
  assert.match((await c.say('4 years')).reply, /manufacturing industry/);
  assert.match((await c.say('ledu, FMCG')).reply, /consider chestaru[\s\S]*Dealers/);
  const q = await c.say('incentives untaya?');
  assert.match(q.reply, /confirmed information naa daggara ledu[\s\S]*Dealers/);
  assert.match(q.ctx.handoff, /Incentive/);
  assert.match((await c.say('yes dealers handle chesanu')).reply, /notice period/);
  assert.match((await c.say('yes, 30 days')).reply, /current salary/);
  assert.match((await c.say('current 30000 expected 38000')).reply, /Bangalore/);
  assert.match((await c.say('Bangalore lo unnanu')).reply, /field visits/);
  assert.match((await c.say('yes')).reply, /Kannada/);
  const last = await c.say('yes all three');
  assert.match(last.reply, /resume/);
  assert.match(last.ctx.handoff, /INT - Interested Candidate[\s\S]*4 years/);
  assert.match((await c.say('[Document: ravi_resume.pdf]')).ctx.handoff, /resume received/);

  // a word of a question inside an answer stays an answer; a Tenglish question without "?" is a question
  c = chat();
  await c.say('yes interested');
  await c.say('5 years');
  assert.match((await c.say('insurance industry')).reply, /Dealers|dealers/);
  assert.match((await c.say('salary entha')).reply, /27,000[\s\S]*(Dealers|dealers)/);

  // several late messages: the same answer is not repeated; an answer with "?" is still an answer
  c = chat();
  await c.say('yes interested');
  await c.say('4 years');
  await c.say('steel');
  assert.match((await c.say('who are you?')).reply, /automated assistant/);
  assert.match((await c.say('May I know who is this')).reply, /As mentioned above[\s\S]*dealers/);
  assert.match((await c.say('Are you there?')).reply, /I'm here[\s\S]*dealers/);
  assert.match((await c.say('why are you asking this many times?')).reply, /Sorry for repeating/);
  assert.match((await c.say('Yeah I have worked with contractors?')).reply, /notice period/);

  // above the budget, below the experience
  c = chat();
  await c.say('I am interested in the job');
  assert.match((await c.say('2 years')).reply, /generally needs 3 years/);
  await c.say('steel'); await c.say('yes'); await c.say('no, I can join immediately');
  assert.match((await c.say('current 40k expected 50k')).reply, /approved range/);

  // not interested -> reason -> keep
  c = chat();
  await c.say('English');
  assert.match((await c.say('not interested')).reply, /reason/);
  assert.match((await c.say('looking for office job, location is far')).reply, /location would you prefer/);
  assert.match((await c.say('Vijayawada')).reply, /keep your profile/);
  assert.match((await c.say('yes')).ctx.handoff, /NI - Location Mismatch \(keep profile\)/);

  // busy, wrong number, stop, company, unknown question
  c = chat();
  assert.match((await c.say('I am busy now')).reply, /What time/);
  assert.match((await c.say('tomorrow 11 am')).ctx.handoff, /CB - Callback Required: tomorrow 11 am/);
  c = chat();
  let r = await c.say('wrong number');
  assert.ok(r.ctx.notInterested && /WN/.test(r.ctx.handoff));
  c = chat();
  r = await c.say('please dont message me again');
  assert.ok(r.ctx.notInterested && /DNC/.test(r.ctx.handoff));
  c = chat();
  assert.match((await c.say('which company is this?')).reply, /Jindal Steel Limited/);
  assert.match((await c.say('is there a canteen?')).reply, /recruitment team will confirm/);

  // only manufacturing numbers, only this job, only while it is open
  const prisma = (status) => ({ requirement: { findUnique: async () => ({ status }) } });
  const mfg = { isNumber: async (id) => id === 'm', prisma: prisma('OPEN') };
  assert.strictEqual(await M.handles({ numberId: 'm' }, mfg), true);
  assert.strictEqual(await M.handles({ numberId: 'edu' }, mfg), false);
  assert.strictEqual(await M.handles({ numberId: 'm', requirementId: 'other' }, mfg), false);
  assert.strictEqual(await M.handles({ numberId: 'm', requirementId: JOB.requirementId }, { ...mfg, prisma: prisma('CLOSED') }), false);
  // the trial list: only those phones on a manufacturing number; other numbers are not touched
  const list = (v) => ({ isNumber: mfg.isNumber, prisma: { appSetting: { findUnique: async () => (v ? { value: v } : null) } } });
  const phones = list(JSON.stringify(['9959096222']));
  assert.strictEqual(await M.allowed({ numberId: 'm', e164: '919959096222' }, phones), true);
  assert.strictEqual(await M.allowed({ numberId: 'm', e164: '919000000000' }, phones), false);
  assert.strictEqual(await M.allowed({ numberId: 'edu', e164: '919000000000' }, phones), true);
  assert.strictEqual(await M.allowed({ numberId: 'm', e164: '919000000000' }, list(null)), true);
  console.log('omniManufacturing: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

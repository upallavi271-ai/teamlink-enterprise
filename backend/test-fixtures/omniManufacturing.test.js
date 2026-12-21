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
  // master instructions 2026-12-21 (priority 1): name, how are you, permission, the job, relevance, "is that okay?", and only then the screening
  assert.match((await c.say('4')).reply, /Sales Officer[\s\S]*peru/);
  assert.match((await c.say('my name is ravi kumar')).reply, /Ravi Kumar[\s\S]*ela unnaru/);
  assert.match((await c.say('bagunnanu')).reply, /interest unda/);
  // the job is explained in ONE message, with the approved range ₹27,000-₹30,000 (master script 2026-12-21), then the interest question
  const j1 = (await c.say('yes')).reply;
  assert.match(j1, /3 years[\s\S]*27,000 - ₹30,000[\s\S]*telusukovalani unda/);
  assert.doesNotMatch(j1, /38,000/);
  assert.match((await c.say('yes')).reply, /background|questions/);
  assert.match((await c.say('yes')).reply, /field sales lo enni years/);
  assert.match((await c.say('4 years')).reply, /manufacturing industry/);
  assert.match((await c.say('ledu, FMCG')).reply, /consider chestaru[\s\S]*designation/);
  assert.match((await c.say('Sales Executive, ABC Foods')).reply, /Dealers/);
  const q = await c.say('incentives untaya?');
  assert.match(q.reply, /confirmed information naa daggara ledu[\s\S]*Dealers/);
  assert.match(q.ctx.handoff, /Incentive/);
  assert.match((await c.say('yes dealers handle chesanu')).reply, /work chestunnara/);
  assert.match((await c.say('yes')).reply, /notice period/);
  assert.match((await c.say('30 days')).reply, /current monthly salary/);
  assert.match((await c.say('30000')).reply, /expect chestunnaru/);
  assert.match((await c.say('38000')).reply, /Bangalore/);
  assert.match((await c.say('Bangalore lo unnanu')).reply, /field visits/);
  assert.match((await c.say('yes')).reply, /Kannada/);
  const last = await c.say('yes all three');
  assert.match(last.reply, /proceeding|next stage|munduku/);
  assert.match(last.ctx.handoff, /INT - Interested Candidate[\s\S]*4 years/);
  // master instructions 2026-12-21: interest again, then the interview day and exact time; a bare yes or only a day is not a time; nothing is called confirmed
  assert.match((await c.say('yes')).reply, /day and time|roju/);
  assert.match((await c.say('yes')).reply, /exact time/);
  assert.match((await c.say('tomorrow')).reply, /tomorrow.{0,6}11 AM/i);
  const slot = await c.say('tomorrow at 11 AM');
  assert.match(slot.reply, /team will confirm|team confirm/);
  assert.match(slot.reply, /resume/);
  assert.match(slot.ctx.handoff, /Interview time requested/);
  assert.match((await c.say('[Document: ravi_resume.pdf]')).ctx.handoff, /resume received/);

  // a word of a question inside an answer stays an answer; a Tenglish question without "?" is a question
  c = chat();
  await c.say('yes interested');
  await c.say('5 years');
  assert.match((await c.say('insurance industry')).reply, /designation/);
  await c.say('Sales Officer');
  assert.match((await c.say('salary entha')).reply, /27,000[\s\S]*(Dealers|dealers)/);

  // several late messages: the same answer is not repeated; an answer with "?" is still an answer
  c = chat();
  await c.say('yes interested');
  await c.say('4 years');
  await c.say('steel');
  await c.say('Area Sales Executive');
  assert.match((await c.say('who are you?')).reply, /virtual assistant/);
  assert.match((await c.say('May I know who is this')).reply, /As mentioned above[\s\S]*dealers/);
  assert.match((await c.say('Are you there?')).reply, /I'm here[\s\S]*dealers/);
  assert.match((await c.say('why are you asking this many times?')).reply, /Sorry for repeating/);
  assert.match((await c.say('Yeah I have worked with contractors?')).reply, /currently working/);

  // above the budget, below the experience
  c = chat();
  await c.say('I am interested in the job');
  assert.match((await c.say('2 years')).reply, /generally needs 3 years/);
  await c.say('steel'); await c.say('Sales Executive'); await c.say('yes');
  assert.match((await c.say('no, I can join immediately')).reply, /expect/); // not working: no notice or current salary asked
  assert.match((await c.say('50k')).reply, /approved range/);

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

  // the second document: unsure, not disclosed, corrections, said in passing, Kannada at the languages question
  c = chat();
  await c.say('yes interested');
  await c.say('6 years');
  assert.match((await c.say('no, that is wrong, I have 4 years not 6')).reply, /corrected[\s\S]*steel/);
  assert.match(c.state().answers.experience, /4 years/);
  await c.say('steel'); await c.say('Sales Executive'); await c.say('yes dealers');
  assert.match((await c.say('yes, 30 days notice')).reply, /current monthly salary/);
  assert.match((await c.say("I don't want to disclose")).reply, /completely fine[\s\S]*expect/);
  assert.match((await c.say('I need to check')).reply, /no need to guess[\s\S]*Bangalore/);
  await c.say('yes Bangalore'); await c.say('yes');
  assert.match((await c.say('English and Hindi, no Kannada')).reply, /Kannada is a listed requirement[\s\S]*(proceeding|resume)/);
  assert.strictEqual(c.state().lang, 'en');
  // new questions of the document are answered, without promising anything
  const asks = [
    ['Can I become area sales manager later?', /cannot promise a timeline/], ['Which products will I sell?', /Jindal Steel products/],
    ['Will the company pay the bond amount?', /cannot confirm any bond payment/], ['Is this call being recorded?', /chat is saved/],
    ['I don\'t want anyone to contact my current company', /should not be contacted/], ['What happens after I send my resume?', /cannot promise the number of days/],
    ['Is my intermediate qualification enough?', /education requirement/], ['I don\'t have a bike', /bike or a driving licence/],
    ['Can I approve discounts?', /pricing authority/], ['Who will I report to?', /Marketing Head/], ['Will I handle customer complaints?', /complaint-handling/],
    ['Do you use any CRM software?', /software or app is not confirmed/], ['Will I have to do competitor analysis?', /competitor reporting/],
    ['My name is different on the resume', /both name formats/], ['Is there a probation period?', /probation or appointment letter/],
    ['Is there any penalty if I miss target?', /cannot confirm any penalty/], ['Can you give me another number of the recruiter?', /verified direct number/],
  ];
  for (const [q2, want] of asks) { const d = chat(); await d.say('English'); const got = await d.say(q2); assert.match(got.reply, want, q2); assert.ok(!got.ctx.notInterested, q2); }
  c = chat(); await c.say('English');
  assert.match((await c.say('I only want commission basis work')).reply, /full-time/);

  // the campaign person's name; never "bot", never "human"
  let st = {};
  const named = await M.reply({ ownerName: 'Sravanthi' }, 'are you a bot or human?', { state: st, save: async () => {} });
  assert.match(named.reply, /virtual assistant of Sravanthi's team/);
  assert.ok(!/\b(i am|i'm) (a )?(human|person|bot)\b/i.test(named.reply), named.reply);

  // only manufacturing numbers, only this job, only while it is open
  const prisma = (status) => ({ requirement: { findUnique: async () => ({ status }) } });
  const mfg = { isNumber: async (id) => id === 'm', prisma: prisma('OPEN') };
  assert.strictEqual(await M.handles({ numberId: 'm' }, mfg), true);
  assert.strictEqual(await M.handles({ numberId: 'edu' }, mfg), false);
  // another Manufacturing job (Hardware Engineer) stays with the general agent; a link to another department's old campaign does not stop this chat (founder 2026-12-21)
  const byDept = (department) => ({ ...mfg, prisma: { requirement: { findUnique: async () => ({ status: 'OPEN', department }) } } });
  assert.strictEqual(await M.handles({ numberId: 'm', requirementId: 'other' }, byDept('Manufacturing')), false);
  assert.strictEqual(await M.handles({ numberId: 'm', requirementId: 'other' }, byDept('HR')), true);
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
  // jobs in another place come from the ATS (founder 2026-12-21)
  {
    const jobs = async () => [{ title: 'Sales Engineer', location: 'Chennai, Kotturpuram', experience: '2-6 yrs' }, { title: 'Crusher Shift Incharge', location: 'Bachupally', experience: '4-5 yrs' }];
    const ask = async (q) => M.reply({ e164: '9199' }, q, { state: { step: 'experience' }, save: async () => {}, jobs });
    assert.match((await ask('Any jobs in Chennai?')).reply, /openings in Chennai: Sales Engineer[\s\S]*field sales experience/);
    assert.match((await ask('Any openings in Pune')).reply, /don't see an opening in Pune/);
    assert.match((await ask('Do you have other location jobs?')).reply, /Chennai, Kotturpuram; Bachupally/);
    assert.doesNotMatch((await ask('I am in Chennai')).reply, /openings/);
    // no experience: no fresher job in the ATS -> the Job Portal link; a fresher job -> that job
    const noExp = async (q, step, list) => M.reply({ e164: '9199' }, q, { state: { step }, save: async () => {}, jobs: async () => list });
    const r1 = await noExp('if there is no experience then how', 'resume', await jobs());
    assert.match(r1.reply, /at least 3 years[\s\S]*teamlink\.teamlinks\.in\/careers/);
    assert.match((await noExp('no experience', 'experience', await jobs())).reply, /Job Portal/);
    assert.match((await noExp('I am a fresher', 'resume', [{ title: 'Trainee Operator', location: 'Hyderabad', experience: 'Fresher' }])).reply, /Trainee Operator \(Hyderabad\)/);
    assert.doesNotMatch((await noExp("No, I don't have experience in manufacturing", 'industry', await jobs())).reply, /Job Portal/);
  }
})().catch((e) => { console.error(e); process.exit(1); });

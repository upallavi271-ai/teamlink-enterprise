#!/usr/bin/env node
// The HR number's chat (omniwa/hrChat.js): the standard HR responses, word for word. No server, no database, no model.
//   cd backend && node scripts/omni-hr-chat-test.js
const H = require('../src/omniwa/hrChat');
const { FAQ } = require('../src/omniwa/hrFaq');

let pass = 0; let fail = 0;
const check = (name, ok, d) => { if (ok) pass += 1; else { fail += 1; console.log('FAIL', name, '->', JSON.stringify(d)); } };
const first = (t) => (H.match(t)[0] || {}).q || null;

(async () => {
  // every question of the document finds its own answer (two document questions share one entry)
  for (const f of FAQ) check(`its own question: ${f.q}`, H.match(f.q).some((h) => h.a === f.a), H.match(f.q).map((h) => h.q));
  [['salary entha?', 'What is the salary package?'], ['office ekkada undi', 'Where is your company located?'], ['timings?', 'What are the office timings?'], ['repu ravacha interview ki', 'Can I attend tomorrow?'],
    ['any registration charges?', 'Is there any registration fee?'], ['is it wfh', 'Is this a work-from-home job?'], ['pf untunda', 'Is PF available?'], ['can i come at 5 pm', 'Can I come after 3 PM?']]
    .forEach(([t, q]) => check(t, first(t) === q, first(t)));
  const two = await H.reply({}, 'What is the salary and office timings?');
  check('two questions, two answers', /CTC details/.test(two.reply) && /9 AM to 6 PM/.test(two.reply) && two.written, two.reply);
  let state = {};
  const save = async (s) => { state = s; };
  const r1 = await H.reply({}, 'Can I reschedule my interview?', { state, save });
  const r2 = await H.reply({}, 'tomorrow 11 am', { state, save });
  check('reschedule: availability asked, then noted for HR', /May I know your availability/.test(r1.reply) && r2.reply === H.TOMORROW && /tomorrow 11 am/.test(r2.ctx.handoff), [r1.reply, r2.reply]);
  const un = await H.reply({}, 'Do you provide cab facility?');
  check('not in the document: never guessed, goes to HR', un.reply === H.UNKNOWN && !!un.ctx.handoff, un);
  const te = await H.reply({}, 'జీతం ఎంత?', { model: async () => ({ n: FAQ.findIndex((f) => f.q === 'What is the salary package?') + 1 }) });
  check('another script: the model only points, the answer is the document\'s', /CTC details will be discussed/.test(te.reply), te.reply);
  const wild = await H.reply({}, 'zzz', { model: async () => ({ n: 0, reply: 'Salary is 50000' }) });
  check('the model cannot write an answer', wild.reply === H.UNKNOWN, wild.reply);
  const map = await H.reply({}, 'share location');
  check('the map link is kept', map.trusted.length === 1 && /maps\.google/.test(map.reply), map);
  const hi = await H.reply({}, 'Hi sir');
  check('greeting', hi.reply === H.GREETING && !hi.ctx.handoff, hi.reply);
  for (const [t, want] of [['Yes, I am Interested', H.INTERESTED], ['YES', H.INTERESTED], ['I ll attend tomorrow at 10 AM', H.TOMORROW], ['My Qualification is MCA', H.DETAILS]]) {
    const x = await H.reply({}, t);
    check(`live message: ${t}`, x.reply === want, x.reply);
  }
  let st = {};
  const keep = async (s) => { st = s; };
  await H.reply({}, 'Yes, I am Interested', { state: st, save: keep });
  const q1 = await H.reply({}, 'can I attend tomorrow', { state: st, save: keep });
  check('asked without "?": the document answers', q1.reply === H.TOMORROW && !/new interview time/.test(q1.reply), q1.reply);
  const q2 = await H.reply({}, 'tomorrow 11 am', { state: st, save: keep });
  check('the day after "Which day": a visit, not a reschedule', q2.reply === H.TOMORROW, q2.reply);
  for (const t of ['can I attend tomorrow', 'Can I attend the interview tomorrow', 'can i come today?', 'Can I come on Monday', 'Tmr I will attend them', 'repu ravacha interview ki']) {
    const x = await H.reply({}, t);
    check(`told to come, with the address: ${t}`, [H.VISIT, H.TODAY, H.TOMORROW].includes(x.reply) && /Manjeera Trinity/.test(x.reply) && !/will confirm/.test(x.reply), x.reply);
  }
  const late = await H.reply({}, 'can I come after 3 pm?');
  check('after 3 PM keeps its own answer', /9 AM to 3 PM/.test(late.reply) && late.reply !== H.VISIT, late.reply);
  let u = {};
  const hold = async (s) => { u = s; };
  const say = async (t) => (await H.reply({}, t, { state: u, save: hold })).reply;
  const flow = async (name, turns) => { u = {}; const got = []; for (const [t] of turns) got.push(await say(t)); check(name, turns.every(([, w], i) => got[i] === w), got); };
  await flow('update: interview today -> 2 days', [['any update?', H.ASK_WHEN], ['Today', H.IN_TWO_DAYS]]);
  await flow('update: yesterday, no call -> not selected', [['please let me know my interview result', H.ASK_WHEN], ['Yesterday', H.ASK_CALLED], ['No', H.NOT_SELECTED]]);
  await flow('update: yesterday, got a call -> HR', [['interview update please', H.ASK_WHEN], ['ninna', H.ASK_CALLED], ['yes', H.AFTER_PROCESS]]);
  await flow('update: older interview -> HR, no rejection', [['any update', H.ASK_WHEN], ['3 days ago', H.UNKNOWN]]);
  await flow('update: the day is already in the message', [['Thank you for taking my interview today. Please let me know the update.', H.IN_TWO_DAYS]]);
  check('thanks for the update, cannot come: no update flow', (await H.reply({}, 'Thank you for the update. However I wont be able to attend the interview today')).reply !== H.TODAY);
  check('cannot come is never told to come', ![H.VISIT, H.TODAY, H.TOMORROW].includes((await H.reply({}, "I can't attend tomorrow")).reply));
  check('today has the document words', (await H.reply({}, 'can I attend today')).reply === H.TODAY);
  check('HR recruiter role', /Maintain daily recruitment reports/.test((await H.reply({}, 'what is the HR recruiter job role?')).reply));
  await flow('not interested -> why -> salary -> noted', [['Then not interested', H.ASK_REASON], ['salary', H.ASK_SALARY], ['3 LPA', H.REASON_NOTED]]);
  await flow('not interested -> location', [['Not interested', H.ASK_REASON], ['location issue', H.ASK_PLACE], ['Vizag', H.REASON_NOTED]]);
  await flow('not interested -> another field', [['I am not interested', H.ASK_REASON], ['different field', H.ASK_FIELD], ['accounts', H.REASON_NOTED]]);
  await flow('not interested, then nothing', [['not interested', H.ASK_REASON], ['No', H.NO_PROBLEM]]);
  await flow('the reason is in the message', [['not interested, salary is low', H.ASK_SALARY]]);
  await flow('a full answer is noted at once', [['not interested', H.ASK_REASON], ['I am looking for a software developer job', H.REASON_NOTED]]);
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

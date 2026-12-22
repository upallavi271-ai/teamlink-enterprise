// The doctor chat by the founder's "Doctor Recruitment Chatbot Documentation" v1.1 (2026-12-22): understand first, answer before asking, one question per message,
// reasons / referral / retention recorded, nothing invented, "On Paper" posts never described as offered.
'use strict';
const assert = require('assert');
const D = require('../src/omniwa/doctorChat');

const JD = 'Qualification: MD/DNB\n\nPackage:\nExperience - 0 to 2 Years\nSalary - upto 2.20 Lakh \nAccomodation is provided\nMust handle all cases\n\nFrom the Medical team requirements sheet (tab Running, row 51).';
const vac = { title: 'General Physician', location: 'Warangal', salary: '', experience: '', description: JD };
const SENT = ['Dear Doctor, greetings from TeamLink Consultants. Reply YES if interested.'];
async function chat(msgs, { start = {}, v = vac, sent = SENT } = {}) {
  let st = JSON.parse(JSON.stringify(start));
  const out = [];
  for (const m of msgs) {
    const r = await D.reply({ requirementId: 'r1' }, m, { state: st, save: async (x) => { st = JSON.parse(JSON.stringify(x)); }, vacancy: v, sent, optOut: async () => {} });
    out.push({ text: r.silent ? '' : r.reply, silent: !!r.silent, handoff: r.ctx.handoff, notInterested: r.ctx.notInterested });
  }
  return { out, st };
}
const oneQ = (out) => { for (const o of out) assert((o.text.match(/\?/g) || []).length <= 1, `one question: ${o.text}`); };

(async () => {
  // facts come only from labelled lines of the JD; sheet notes are never quoted
  const f = D.facts(vac);
  assert.strictEqual(f.salary, 'upto 2.20 Lakh'); assert.strictEqual(f.qualification, 'MD/DNB'); assert.strictEqual(f.experience, '0 to 2 Years');
  assert.strictEqual(D.facts({ title: 'Professor', description: 'Qualification: MD\nPackage:\nOn Paper\nSalary : 70k' }).salary, null);

  // interested: reason first, then the profile in the document's order, nothing asked twice
  let { out, st } = await chat(['Yes', 'I want to be near my parents', 'Ravi Kumar', 'MD General Medicine', '3 years, consultant', 'ABC hospital', 'Telangana', 'Karimnagar', 'Hyderabad and Warangal', 'full time', 'on roll', '2 lakh', '8-15 days', 'later']);
  assert(/What interests you/.test(out[0].text), out[0].text);
  assert(/full name/.test(out[1].text) && /qualification and specialisation/.test(out[2].text) && /total experience/.test(out[3].text) && /currently working/.test(out[4].text));
  assert(/registration/.test(out[5].text) && /current location/.test(out[6].text) && /prefer for work/.test(out[7].text) && /full-time/.test(out[8].text) && /on roll/.test(out[9].text) && /salary/.test(out[10].text) && /notice/.test(out[11].text) && /CV/.test(out[12].text));
  assert(/convenient/.test(out[13].text) && /CV Pending/.test(out[13].handoff)); oneQ(out);
  assert.strictEqual(st.answers.why, 'I want to be near my parents');

  // a salary question is answered and is not interest; declined: reason, referral, retention, one at a time
  ({ out, st } = await chat(['What is the salary?', 'yes', 'no', 'salary is low', 'my friend Kiran', 'no']));
  assert(/2\.20 Lakh/.test(out[0].text) && /other details/.test(out[0].text) && !(st.flags || []).includes('INTERESTED'));
  assert(/MD\/DNB/.test(out[1].text) && !/Running|row 51/.test(out[1].text) && /interested/.test(out[1].text));
  assert(/reason/.test(out[2].text) && /refer/.test(out[3].text) && /keep your profile/.test(out[4].text)); assert(out[5].notInterested); assert.strictEqual(st.answers.retain, 'No'); oneQ(out);

  ({ out } = await chat(['Hi', 'just checking', 'What are the duty hours?'])); assert(/just checking/.test(out[0].text) && /would you like to know/i.test(out[1].text) && /confirm/.test(out[2].text)); oneQ(out);
  ({ out } = await chat(['not now', 'after 6 months, bond', 'yes'])); assert(/consider a change/.test(out[0].text) && /keep your profile/.test(out[1].text));
  ({ out } = await chat(['I am already working', 'yes'])); assert(/open to a better/.test(out[0].text) && /General Physician/.test(out[1].text));
  ({ out } = await chat(['We need two duty doctors at our clinic', 'Sri clinic, Guntur'])); assert(/hospital or college name/.test(out[0].text) && /specialisation and designation/.test(out[1].text));

  // not eligible: the exact mismatch
  ({ out } = await chat(['MBBS'], { start: { step: 'qual', answers: { name: 'R' } } })); assert(/asks for MD\/DNB/.test(out[0].text), out[0].text);
  // honesty and safety
  ({ out } = await chat(['Are you a bot?'])); assert(/virtual assistant/i.test(out[0].text));
  ({ out } = await chat(['Which hospital?'])); assert(/cannot disclose/.test(out[0].text));
  ({ out } = await chat(['Can I do it on paper only?'])); assert(/really works/.test(out[0].text));
  ({ out } = await chat(['My aadhaar is 1234 5678 9012'])); assert(/do not share/.test(out[0].text) && !/1234/.test(out[0].text));
  ({ out } = await chat(['Stop sending me these messages', 'hello'])); assert(/respect your request/.test(out[0].text) && out[1].silent);
  ({ out } = await chat(['Yes'], { v: { title: 'Professor', description: 'Package:\nOn Paper\nSalary : 70k' }, start: { step: 'details', answers: {} } })); assert(/really works/.test(out[0].text) && !/70k/.test(out[0].text));
  // Telugu-English, and a talk started under the older flow goes on
  ({ out } = await chat(['salary entha?'])); assert(/listed salary/.test(out[0].text) && /cheppana/.test(out[0].text));
  ({ out } = await chat(['yes'], { start: { step: 'permission', answers: { name: 'R' } } })); assert(/General Physician/.test(out[0].text));
  // a message that does not answer the pending question is not stored and does not fire the next one
  ({ out, st } = await chat(['my mobile is not supporting'], { start: { step: 'duty', answers: { name: 'R' } } }));
  assert(/passed your message/.test(out[0].text) && !st.answers.duty && st.step === 'duty' && !/on roll/.test(out[0].text), out[0].text);
  // staff messages are told apart from campaigns and TeamLink's own
  const S = require('../src/omniwa/gsCampaign');
  const m = (x) => ({ direction: 'outbound', status: 'sent', createdAt: new Date().toISOString(), text: 'scan the QR', sentBy: { id: 'u1', name: 'HR' }, ...x });
  assert(S.staffIn([m({})], Date.now() - 60000));
  assert(!S.staffIn([m({ templateName: 't' }), m({ sentBy: undefined }), m({ direction: 'inbound' }), m({ createdAt: '2020-01-01' })], Date.now() - 60000));
  console.log('omniDoctor: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

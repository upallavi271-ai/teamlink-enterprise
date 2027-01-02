// Staff Nurse chat: the founder's nursing training guide (22 Dec 2026). One question a turn, only the guide's openings and pay.
'use strict';
const assert = require('assert');
const N = require('../src/omniwa/nursingChat');

const ALL = Object.keys(N.JOBS);
async function chat(msgs, start = {}) {
  let st = JSON.parse(JSON.stringify(start));
  const out = [];
  for (const m of msgs) {
    const r = await N.reply({}, m, { state: st, save: async (x) => { st = JSON.parse(JSON.stringify(x)); }, optOut: async () => {}, open: ALL });
    out.push({ said: m, text: r.silent ? '' : r.reply, handoff: r.ctx.handoff });
  }
  return { out, st, last: out[out.length - 1] };
}
const at = (step, answers = {}) => ({ lang: 'en', step, answers: { name: 'Sita', qualification: 'GNM', ...answers }, asked: [], questions: [] });
const show = process.argv.includes('--show');

(async () => {
  // the whole talk, in order
  const full = await chat(['Hi', 'Yes', 'ok', 'Sita Lakshmi', 'B.Sc Nursing', '3 years', 'ICU', 'Ventilator, monitors, IV lines', 'Vijayawada', 'Hyderabad', 'Yes', '16000 and 19000', 'Yes 60 days', 'Yes negotiable', '60 days', 'resume.pdf']);
  if (show) full.out.forEach((x) => console.log(`C: ${x.said}\nA: ${x.text}`));
  assert(/Are you looking for a Staff Nurse job/.test(full.out[0].text));
  assert(/questions about your nursing experience/.test(full.out[1].text) && /full name/.test(full.out[2].text) && /qualification/.test(full.out[3].text) && /years of experience/.test(full.out[4].text));
  assert(/critical-care equipment/.test(full.out[6].text) && /current location/.test(full.out[7].text) && /Registration/.test(full.out[9].text));
  assert(/negotiable/.test(full.out[12].text), full.out[12].text);
  assert(/Thank you for sharing your details/.test(full.last.text), full.last.text);
  assert(/Multiple Requirements/.test(full.last.handoff) && /Kompally/.test(full.last.handoff) && /Negotiable/.test(full.last.handoff));
  for (const x of full.out) assert((x.text.match(/\?/g) || []).length <= 1, x.text);

  const cases = [
    ['I have three years of general ward experience', at('experience'), /current location|location would you prefer/],
    ['I completed B.Sc Nursing and have four years of experience', at('qualification', { qualification: undefined }), /Which department/],
    ['I am a fresher', at('experience'), /internship/],
    ['What nursing jobs do you have?', at('interest'), /BMT Nurse/],
    ['Where are the jobs located?', at('experience'), /Mancherial/],
    ['No, I am not looking right now', {}, /No problem/],
    ['I want to speak with HR', at('experience'), /convenient/],
    ['What is the salary for the Chennai job?', at('experience'), /discuss salary/],
    ['Will the hospital provide accommodation?', at('current'), /hospital’s policy.*current location/],
    ['Can you guarantee me this job?', at('current'), /cannot guarantee/],
    ['When is my interview?', at('current'), /not scheduled/],
    ['Do you have an Emergency Nurse vacancy?', at('current'), /not in the openings/],
    ['I am looking for a job in Bengaluru', at('preferred'), /willing to relocate/],
    ['Can I apply for Gynecology?', at('current', { experience: '2 years', units: ['General Ward'] }), /maternity experience/],
    ['I have ICU experience but never worked in BMT', at('department', { experience: '2 years' }), /not the same as BMT/],
    ['I worked in a transplant unit', at('department', { experience: '2 years' }), /Bone Marrow/],
    ['I do not have Nursing Council Registration', at('registration'), /thank you for informing me/i],
    ['My notice period is 60 days', at('working', { fresher: undefined, experience: '2 years', units: ['General Ward'], current: 'Guntur', preferred: 'Chennai', registration: 'Yes', salary: '18000' }), /negotiable/],
    ['I do not have an updated resume right now', at('resume', { experience: '2 years', units: ['General Ward'], current: 'x', preferred: 'Chennai', registration: 'Yes', salary: '1', working: 'No', joining: 'now' }), /share it when ready/],
    ['salary entha?', at('current', { units: ['OT'] }), /maa team matladutundi/],
  ];
  for (const [msg, start, want] of cases) {
    const r = await chat([msg], start);
    if (show) console.log(`C: ${msg}\nA: ${r.last.text}`);
    assert(want.test(r.last.text), `${msg} -> ${r.last.text}`);
    assert((r.last.text.match(/\?/g) || []).length <= 1, r.last.text);
  }
  const te = await chat(['naaku staff nurse job kavali']);
  assert(/experience gurinchi konni questions adagacha/.test(te.last.text), te.last.text);
  // only the Medical and Manufacturing numbers, and a doctor stays with the doctor chat
  const dep = (d) => ({ departments: async () => d, prisma: { requirement: { findUnique: async () => null } } });
  assert.strictEqual(await N.handles({ collected: '{}' }, 'I am a staff nurse', dep(['medical'])), true);
  assert.strictEqual(await N.handles({ collected: '{}' }, 'GNM completed', dep(['manufacturing'])), true);
  assert.strictEqual(await N.handles({ collected: '{}' }, 'I am a staff nurse', dep(['education'])), false);
  assert.strictEqual(await N.handles({ collected: '{}' }, 'I am a staff nurse', dep(['hr'])), false);
  assert.strictEqual(await N.handles({ collected: '{}' }, 'I am a doctor, MBBS', dep(['medical'])), false);
  assert.strictEqual(await N.handles({ collected: '{}' }, 'Sales Officer job', dep(['manufacturing'])), false);
  const started = (n) => JSON.stringify({ nurse: n });
  assert.strictEqual(await N.handles({ numberId: 'med', collected: started({ numberId: 'med' }) }, 'Yes', dep(['medical'])), true);
  assert.strictEqual(await N.handles({ numberId: 'mfg', collected: started({ numberId: 'med' }) }, 'Yes', dep(['manufacturing'])), false);
  assert.strictEqual(await N.handles({ numberId: 'mfg', collected: started({ step: 'name' }) }, 'Yes', dep(['manufacturing'])), false);
  assert.strictEqual(await N.handles({ numberId: 'med', collected: started({ step: 'name' }) }, 'Yes', dep(['medical'])), true);
  // the promotion decides (founder 22 Dec 2026)
  const job = (title) => ({ departments: async () => ['manufacturing'], prisma: { requirement: { findUnique: async () => (title ? { title } : null) } } });
  const nursePromo = 'Dear Ravi, Are you looking for a Staff Nurse job opportunity? We have openings for Staff Nurses.';
  const salesPromo = 'Dear Ravi, opening for Sales Officer at Jindal Steel, Bangalore.';
  const c = (x) => ({ numberId: 'mfg', collected: '{}', ...x });
  assert.strictEqual(await N.handles(c({ campaignId: 'c1' }), 'Yes', { ...job(null), sent: async () => [nursePromo] }), true);
  assert.strictEqual(await N.handles(c({ campaignId: 'c2' }), 'Yes', { ...job(null), sent: async () => [salesPromo] }), false);
  assert.strictEqual(await N.handles(c({ requirementId: 'r' }), 'Yes', { ...job('Nurse — Staff Nurses'), sent: async () => [] }), true);
  assert.strictEqual(await N.handles(c({ requirementId: 'r' }), 'Yes', { ...job('Nurse — Pharmacist'), sent: async () => [] }), false);
  assert.strictEqual(await N.handles(c({ campaignId: 'c3', campaignName: 'med03_staffnurse_all' }), 'interested', { ...job(null), sent: async () => [] }), true);
  const talking = JSON.stringify({ nurse: { numberId: 'mfg', campaignId: 'c1' } });
  assert.strictEqual(await N.handles(c({ campaignId: 'c1', collected: talking }), 'Yes', { ...job(null), sent: async () => [] }), true);
  assert.strictEqual(await N.handles(c({ campaignId: 'c2', collected: talking }), 'Yes', { ...job(null), sent: async () => [salesPromo] }), false);
  const promoReq = N.JOBS.staff.req;
  let st = {};
  const r = await N.reply({ numberId: 'mfg', campaignId: 'c1', requirementId: promoReq }, 'hi', { state: {}, save: async (x) => { st = x; }, open: ALL, sent: async () => [nursePromo], prisma: job('Nurse — Staff Nurses').prisma });
  assert(/Staff Nurse job in Chennai/.test(r.reply) && st.job === 'staff', r.reply);
  const mfgNurse = await N.promoted({ campaignId: 'c9', campaignName: 'staff_nurse_manufacturing_4' }, { sent: async () => ['This is an update regarding your Staff Nurse application. Position: Staff Nurse'] });
  assert.strictEqual(mfgNurse.nurse, true);
  assert.strictEqual((await N.promoted({ campaignId: 'c10', campaignName: 'manufacturing_pharma_sep09' }, { sent: async () => ['Please confirm if the manufacturing requirement is still active.'] })).nurse, false);
  // founder 2027-01-02: Claude writes the talk from the 250 scenarios; the fixed flow answers when it cannot
  {
    const C = require('../src/omniwa/nursingClaude');
    let seen = '';
    let kept = {};
    const turn = async (msg, out, state = {}, optOut = async () => {}) => N.reply({}, msg, { state, save: async (x) => { kept = x; }, open: ALL, optOut, claude: async (sys) => { seen = sys; return out; } });
    const one = await turn('Hi', { reply: 'Hello! May I know your full name?', status: 'collecting', details: {} });
    assert(one.byClaude && one.reply === 'Hello! May I know your full name?' && /250 Scenarios/.test(seen) && /Nursing Superintendent/.test(seen) && !/₹/.test(seen), seen.slice(0, 200));
    await turn('I am Sita, GNM, 2 years ICU', { reply: 'Noted. Which location do you prefer?', status: 'collecting', details: { name: 'Sita', qualification: 'GNM', experience: '2 years', departments: 'ICU' } });
    assert(kept.answers.name === 'Sita' && kept.answers.units[0] === 'ICU', JSON.stringify(kept));
    const end = await turn('resume.pdf', { reply: 'Thank you, our team will contact you.', status: 'complete', details: { resume: 'Received' } }, kept);
    assert(/Screening complete/.test(end.ctx.handoff) && kept.step === 'done');
    for (const bad of ['The salary is ₹18,000 per month.', 'You will get 25000 a month.']) {
      const r = await turn('salary?', { reply: bad, status: 'collecting' }, at('current'));
      assert(!r.byClaude && /discuss salary/.test(r.reply), r.reply);
    }
    let out = false;
    const stop = await turn('stop messaging', { reply: 'x', status: 'collecting' }, at('current'), async () => { out = true; });
    assert(!stop.byClaude && out, stop.reply);
    assert(C.MONEY.test('₹15,000') && !C.MONEY.test('Noted as 2 years. Which ICU?'));
  }
  console.log('omniNursing: all passed');
})().catch((e) => { console.error(e.message); process.exit(1); });

// founder 2026-12-22: a bare "Yes" to a Staff Nurse campaign belongs to the nursing chat, not the doctor chat
(async () => {
  const assert2 = require('assert');
  const N = require('../src/omniwa/nursingChat');
  const deps = { departments: async () => ['medical'], sent: async () => ['Thank you for applying for the Staff Nurse position.'] };
  const conv = { numberId: 'x', collected: JSON.stringify({ doc: { step: 'interest' } }) };
  assert2.equal(await N.handles(conv, 'Yes', deps), true);
  assert2.equal(await N.handles(conv, 'I am a doctor', deps), false);
  assert2.equal(await N.handles(conv, 'Yes', { ...deps, sent: async () => ['Position: Senior Resident / Assistant Professor'] }), false);
  // the pay asked without the word salary, or their figure held back until they know it: told once, then the next question
  const held = await chat(['how much you offer pls let me know', 'based on your package i will let you know the expected salary'], at('expected', { experience: '3 years', units: ['ICU'], current: 'Vijayawada', preferred: 'Hyderabad', registration: 'Yes' }));
  assert(/discuss salary/.test(held.out[0].text) && !/₹/.test(held.out[0].text), held.out[0].text);
  assert(!/salary do you expect/i.test(held.last.text) && held.st.answers.salary, held.last.text);
})().catch((e) => { console.error(e); process.exit(1); });

// guide version 6: nursing only; an outside location; a wanted unit is confirmed; ICU wanting Chennai
(async () => {
  const assert3 = require('assert');
  const N = require('../src/omniwa/nursingChat');
  const open = ['icu', 'gyn', 'staff', 'ot'];
  const ask = async (q, state) => (await N.reply({ e164: '9' }, q, { state, open, save: async () => {} })).reply;
  const base = () => ({ step: 'experience', answers: { name: 'A', qualification: 'GNM' } });
  assert3.match(await ask('Any software jobs?', base()), /only nursing job opportunities/);
  assert3.match(await ask('I am looking for a job in Bengaluru, but you have no location there.', base()), /openings are in[\s\S]*relocate/);
  assert3.match(await ask('I first said ICU, but now I want OT.', base()), /Operation Theatre experience/);
  assert3.match(await ask('I have ICU experience, but I want Chennai.', base()), /Staff Nurse opening in Chennai/);
  assert3.match(await ask('Can I apply for Gynecology? I worked in a general ward.', base()), /Gynecology or maternity experience/);
})().catch((e) => { console.error(e); process.exit(1); });

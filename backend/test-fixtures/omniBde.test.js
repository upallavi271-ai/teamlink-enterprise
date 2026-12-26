// BDE chatbot (omniwa/bdeChat.js): the guide's flow for clients - requirement yes/no, department, organization, positions, terms, details, handover.
const assert = require('assert');
const B = require('../src/omniwa/bdeChat');

async function chat(msgs, start = {}) {
  let st = start; const out = [];
  for (const m of msgs) {
    const r = await B.reply({ e164: '919000000000' }, m, { state: st, save: async (x) => { st = JSON.parse(JSON.stringify(x)); }, optOut: async () => {} });
    out.push({ text: r.reply, handoff: r.ctx.handoff, silent: !!r.silent });
  }
  return { out, st };
}
const questions = (t) => (String(t).match(/\?/g) || []).length;

(async () => {
  // the number: only the BDE department
  assert.strictEqual(await B.handles({ numberId: 'x' }, { isNumber: async () => true }), true);
  assert.strictEqual(await B.allowed({ numberId: 'x', e164: '1' }, { isNumber: async () => false }), true, 'other numbers are never held back by the BDE list');

  // the script's order: department, institution type, name, kind, position (read back), vacancies, joining, terms, replacement, details, summary
  const edu = ['Hi', 'Education', 'Engineering College', 'ABC Institute', 'We need faculty members', 'Assistant Professors in CSE', 'Yes', '4 vacancies', 'We need candidates immediately'];
  const rest = ['No', 'M.Tech', '2 years', 'Hyderabad', '40k', 'none', 'Yes'];
  let { out, st } = await chat([...edu, 'The charges are acceptable', ...rest]);
  const want = [/which department or industry/i, /school, engineering college, degree college or university/i, /name of your school, college or university/i, /kind of recruitment requirement/i,
    /which specific positions/i, /looking for Assistant Professors in CSE, correct\?/i, /how many vacancies/i, /urgent, or do you have a specific joining/i, /urgent requirements[\s\S]*8\.33%[\s\S]*acceptable to you\?/i,
    /longer replacement period\?/i, /qualification is required/i, /minimum experience/i, /job location/i, /salary range/i, /mandatory skills/i, /confirm your requirement[\s\S]*ABC Institute[\s\S]*Vacancies: 4[\s\S]*Is everything correct\?/i, /wonderful day/i];
  want.forEach((re, i) => assert(re.test(out[i].text), `step ${i}: ${out[i].text}`));
  for (const o of out) assert(questions(o.text) <= 1, `one question per message: ${o.text}`);
  assert(/HOT lead/.test(out[16].handoff) && /fee accepted/.test(out[16].handoff) && /ABC Institute/.test(out[16].handoff), 'summary handed to the BDE');

  // medical asks what kind of institution; manufacturing goes to the company name; a type already said is not asked again
  ({ out } = await chat(['Hello', 'Medical', 'Medical College', 'ABC Medical College']));
  assert(/medical college, hospital or clinic/i.test(out[1].text) && /name of your hospital/i.test(out[2].text) && /healthcare institutions/i.test(out[3].text), 'medical');
  ({ out } = await chat(['Hello', 'Manufacturing', 'ABC Manufacturing']));
  assert(/company name/i.test(out[1].text) && /manufacturing companies[\s\S]*kind of recruitment/i.test(out[2].text), 'manufacturing');
  ({ out } = await chat(['We need nurses for our hospital', 'City Care Hospital']));
  assert(/Medical/.test(out[0].text) && /name of your hospital/i.test(out[0].text) && /looking for nurses, correct/i.test(out[1].text), 'need said first is not asked again');

  // fee not accepted: their proposal, the BDE, nothing approved, then the flow goes on
  ({ out, st } = await chat([...edu, 'The charges are not acceptable, can you negotiate?', '6%', 'Yes']));
  assert(/comfortable with\?/i.test(out[9].text) && /contact you to discuss/i.test(out[10].text) && /ESCALATION/.test(out[10].handoff), 'proposal asked and passed on');
  assert(/will not confirm an unapproved rate[\s\S]*longer replacement/i.test(out[11].text) && st.reqs[0].proposed === '6%', 'nothing is approved');
  ({ out } = await chat([...edu, 'Your charges are high']));
  assert(/save valuable time/i.test(out[9].text) && /acceptable to you\?/i.test(out[9].text), 'high charges: explained, then the terms question');
  ({ out, st } = await chat([...edu, 'Yes', 'we need 3 months replacement']));
  assert(/subject to management approval and written confirmation/i.test(out[10].text) && /ESCALATION/.test(out[10].handoff) && st.reqs[0].repl === '3 months', 'longer replacement is referred');
  ({ out } = await chat([...edu, 'Yes, but we need an extended replacement period', 'two']));
  assert(/how many months/i.test(out[9].text) && /refer it to our Business Development/i.test(out[10].text), 'months asked, then referred');
  // a discount asked in the middle of the details
  ({ out } = await chat(['Hi', 'Education', 'College', 'ABC College', 'can you reduce your charges?']));
  assert(/standard charges are 8\.33%/i.test(out[4].text) && /comfortable with\?/i.test(out[4].text) && /ESCALATION/.test(out[4].handoff), 'discount goes to the BDE team');

  ({ out, st } = await chat([...edu, '6% only']));
  assert(/contact you to discuss/i.test(out[9].text) && st.reqs[0].proposed === '6% only', 'a lower percentage is their proposal');

  // the other objections
  ({ out } = await chat(['We already have an internal HR team']));
  assert(/additional recruitment support partner/i.test(out[0].text), 'own HR team');
  ({ out } = await chat(['We will think about it']));
  assert(/follow-up from our team\?/i.test(out[0].text), 'will think');
  ({ out } = await chat(['Hi', 'We are not interested', 'we manage internally']));
  assert(/managing all recruitment internally/i.test(out[1].text) && /whenever recruitment assistance/i.test(out[2].text), 'not interested');
  ({ out } = await chat(['I want a refund']));
  assert(/management approval/i.test(out[0].text) && /ESCALATION/.test(out[0].handoff), 'refund goes to the BDE');
  ({ out } = await chat(['The profiles you sent are not suitable']));
  assert(/forward it to the concerned BDE/i.test(out[0].text), 'complaint forwarded');
  ({ out } = await chat(['Hi', 'Education', 'College', 'ABC College', 'Can you guarantee hiring?']));
  assert(/cannot guarantee/i.test(out[4].text) && /kind of recruitment/i.test(out[4].text), 'answer, then the pending question');
  ({ out } = await chat(['Hello', 'No', 'yes']));
  assert(/follows up when you have future/i.test(out[1].text) && /COLD/.test(out[1].handoff), 'no requirement');
  ({ out } = await chat(['I am looking for a job', 'Ravi, nurse']));
  assert(/employers' recruitment requirements/i.test(out[0].text) && /CANDIDATE/.test(out[1].handoff), 'job seeker noted');
  ({ out, st } = await chat([...edu, 'Yes', ...rest, 'We also need doctors for our hospital', 'Sunrise Hospital']));
  assert(st.reqs.length === 2 && st.reqs[0].dept === 'Education' && st.reqs[1].org === 'Sunrise Hospital', 'a second department is a new record');
  ({ out } = await chat(['good morning\nYES', 'education']));
  assert(/which department/i.test(out[0].text) && /school, engineering college/i.test(out[1].text), 'campaign YES is taken as yes');
  ({ out } = await chat(['Do not contact me again', 'hi']));
  assert(/stop further communication/i.test(out[0].text) && out[1].silent, 'stop is obeyed');
  ({ out } = await chat(['Hi', 'ok', 'ok']));
  assert(out[1].text !== out[2].text, 'never the same message twice');
  console.log('omniBde: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

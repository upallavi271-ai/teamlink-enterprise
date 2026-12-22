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

  // the mandatory order
  let { out, st } = await chat(['Hi', 'Yes', 'Education', 'ABC Engineering College', 'Assistant Professor', '3', 'M.Tech', '5 years', '40k', 'Hyderabad', 'immediately', 'none']);
  assert(/recruitment requirements\?/i.test(out[0].text), 'opens with the requirement question');
  assert(/which department/i.test(out[1].text) && !/company name|fee|8\.33/i.test(out[1].text), 'department before the company name, no charges after Yes');
  assert(/school, college or university/i.test(out[2].text), 'education asks the college');
  assert(/which positions/i.test(out[3].text), 'then the positions');
  assert(/8\.33%/.test(out[4].text) && /annual CTC/.test(out[4].text) && /18% GST/.test(out[4].text) && /one month of free replacement/.test(out[4].text) && /how many vacancies/i.test(out[4].text), 'terms right after the positions, then vacancies');
  for (const o of out) assert(questions(o.text) <= 1, `one question per message: ${o.text}`);
  assert(/Our BDE will contact you/.test(out[11].text) && /HOT lead/.test(out[11].handoff) && /ABC Engineering College/.test(out[11].handoff) && /Assistant Professor x3/.test(out[11].handoff), 'summary handed to the BDE');

  // medical and manufacturing ask their own organization question; manufacturing also the hiring department
  ({ out } = await chat(['Hello', 'Yes', 'Medical']));
  assert(/hospital, clinic or medical college/i.test(out[2].text), 'medical asks the hospital');
  ({ out } = await chat(['Hello', 'Yes', 'Manufacturing', 'Jindal Steel']));
  assert(/company name/i.test(out[2].text) && /which department is this requirement for/i.test(out[3].text), 'manufacturing: company then its department');

  // a client who starts with a need skips what is known
  ({ out } = await chat(['We need nurses for our hospital', 'City Care Hospital']));
  assert(/Medical/.test(out[0].text) && /hospital/i.test(out[0].text), 'department read from the first message');
  assert(/8\.33%/.test(out[1].text) && /vacancies do you currently have for nurses/i.test(out[1].text), 'the position said first is not asked again');

  // several positions: separate records
  ({ out, st } = await chat(['Hi', 'Yes', 'Education', 'ABC College', 'CSE, ECE', 'CSE 3, ECE 2']));
  assert(st.reqs[0].positions.length === 2 && st.reqs[0].positions[0].vacancies === '3' && st.reqs[0].positions[1].vacancies === '2', 'each position keeps its own vacancy count');

  // commercial questions: answered from the terms, never approved
  ({ out } = await chat(['What are your charges?', 'Can you reduce your charges?', 'We need three months replacement', 'I want a refund']));
  assert(/8\.33%/.test(out[0].text), 'fee');
  assert(/discuss this with our management and inform you/i.test(out[1].text) && /ESCALATION/.test(out[1].handoff) && !/\b(yes|approved|reduced)\b/i.test(out[1].text), 'discount goes to management, nothing is approved');
  assert(/extended/i.test(out[2].text) && /ESCALATION/.test(out[2].handoff), 'extended replacement goes to the BDE');
  assert(/management approval/i.test(out[3].text) && /ESCALATION/.test(out[3].handoff), 'refund goes to the BDE');
  // in the middle of the details (founder 2026-12-22 screenshot): the negotiation is noted, then the vacancies question goes on
  ({ out } = await chat(['Hi', 'Yes', 'Education', 'ABC College', 'assistant professor and associate professor 3', 'no can we negocicate till 7 % + 15% gst', 'for how much you will provide?']));
  assert(/discuss this with our management and inform you/i.test(out[5].text) && /how many vacancies/i.test(out[5].text) && !/8\.33/.test(out[5].text), 'negotiation answered, then vacancies again');
  assert(/inform you/i.test(out[6].text) && /ESCALATION/.test(out[5].handoff), 'asked again: we will inform');
  // a candidate complaint is not discussed
  ({ out } = await chat(['The profiles you sent are not suitable']));
  assert(/forward it to the concerned BDE/i.test(out[0].text) && !/why|reason/i.test(out[0].text), 'candidate complaint forwarded, not investigated');
  // a question in the middle of the flow: answered, then the pending question again
  ({ out } = await chat(['Hi', 'Yes', 'Education', 'ABC College', 'Assistant Professor', 'Can you guarantee hiring?']));
  assert(/cannot guarantee/i.test(out[5].text) && /how many vacancies/i.test(out[5].text), 'answer, then the pending question');
  // no requirement
  ({ out } = await chat(['Hello', 'No', 'yes']));
  assert(/follows up when you have future/i.test(out[1].text) && /COLD/.test(out[1].handoff), 'no requirement: permission for the future');
  // a job seeker is not put through the client flow
  ({ out } = await chat(['I am looking for a job', 'Ravi, nurse']));
  assert(/employers' recruitment requirements/i.test(out[0].text) && /CANDIDATE/.test(out[1].handoff), 'job seeker noted for the recruitment team');
  // another department after a finished requirement: a separate record
  ({ out, st } = await chat(['Hi', 'Yes', 'Education', 'ABC College', 'Assistant Professor', '3', 'M.Tech', '5 years', '40k', 'Hyderabad', 'immediately', 'none', 'We also need doctors for our hospital', 'Sunrise Hospital']));
  assert(st.reqs.length === 2 && st.reqs[0].dept === 'Education' && st.reqs[1].dept === 'Medical' && st.reqs[1].org === 'Sunrise Hospital', 'a second department keeps the first and starts a new record');
  // the campaign's own Yes button: a first "good morning\nYES" answers its requirement question
  ({ out } = await chat(['good morning\nYES', 'education']));
  assert(/which department/i.test(out[0].text) && !/Greetings/i.test(out[0].text) && /school, college or university/i.test(out[1].text), 'campaign YES is taken as yes');
  // stop
  ({ out, st } = await chat(['Do not contact me again', 'hi']));
  assert(/stop further communication/i.test(out[0].text) && out[1].silent, 'stop is obeyed, then silence');
  // nothing is repeated twice in a row
  ({ out } = await chat(['Hi', 'ok', 'ok']));
  assert(out[1].text !== out[2].text, 'never the same message twice');
  console.log('omniBde: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

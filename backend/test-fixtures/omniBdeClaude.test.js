'use strict';
// BDE: the founder's client script written by Claude; a newer campaign's "yes" is not the answer to an earlier campaign's question (31 Dec 2026)
const assert = require('assert');
const Bde = require('../src/omniwa/bdeChat');

const alive = setInterval(() => {}, 1000);
(async () => {
  let state = { step: 'terms', at: Date.now() - 3 * 86400000, cur: 0, reqs: [{ dept: 'Education', org: 'X', positions: [{ name: 'AP', vacancies: '2' }], posOk: true, joining: 'now', notes: [] }] };
  const save = async (s) => { state = s; };
  const old = JSON.parse(JSON.stringify(state));
  const conv = { e164: '910000000000', campaignId: 'new' };
  const plain = await Bde.reply(conv, 'yes', { state: old, save });
  assert.ok(!/replacement|commercial terms/i.test(plain.reply), plain.reply);
  assert.strictEqual(state.camp, 'new');

  let system = '';
  const claude = async (s) => { system = s; return { reply: 'Thank you. May I know the name of your institution?', status: 'collecting', details: { department: 'Education', junk: 'x' } }; };
  const r = await Bde.reply(conv, 'yes', { state: old, save, claude, promo: async () => 'Please share your faculty positions' });
  assert.strictEqual(r.reply, 'Thank you. May I know the name of your institution?');
  assert.ok(system.includes('faculty positions') && system.includes('Master Instructions'));
  assert.deepStrictEqual(state.data, { department: 'Education' });
  const bad = await Bde.reply(conv, 'fee?', { state, save, claude: async () => ({ reply: 'We can do 5% for you.' }) });
  assert.ok(!bad.reply.includes('5%'));
  const { SYSTEM } = require('../src/omniwa/bdeClaude');
  const at = Date.UTC(2026, 11, 31, 9, 30); // 3 PM in India
  const sys = SYSTEM('Regarding the faculty recruitment enquiry for your educational institution', '', at);
  assert.ok(sys.includes('good afternoon') && sys.includes('ALREADY KNOWN from our message: Education'));
  clearInterval(alive);
  console.log('omniBdeClaude ok');
})().catch((e) => { console.error(e); process.exit(1); });

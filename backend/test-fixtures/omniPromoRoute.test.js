// The promotion decides the chatbot, whatever department the number is (2026-12-29).
'use strict';
const assert = require('assert');
const P = require('../src/omniwa/promoRoute');

const alive = setInterval(() => {}, 1000);
(async () => {
  let kept; let asked = 0;
  const deps = (kind, depts = ['manufacturing']) => ({
    sent: async () => ['Dear Ravi,\nOpening for Senior Resident, Medical College, Hyderabad. Reply YES if interested.'],
    store: { get: async () => kept, set: async (v) => { kept = v; } },
    model: async () => { asked++; return { department: kind }; },
    departments: async () => depts,
    numberOf: async (k) => `num-${k}`,
  });
  const conv = { e164: '919999999999', numberId: 'num-x', campaignId: 'c1' };
  assert.strictEqual(await P.route(conv, deps('medical')), 'num-medical');
  assert.strictEqual(await P.route(conv, deps('medical')), 'num-medical');
  assert.strictEqual(asked, 1); // read once per promotion
  kept = undefined; assert.strictEqual(await P.route(conv, deps('manufacturing')), null); // the number's own department
  kept = undefined; assert.strictEqual(await P.route(conv, deps('other')), null);
  kept = undefined; assert.strictEqual(await P.route(conv, deps('nonsense')), null);
  assert.strictEqual(await P.route({ ...conv, campaignId: null }, deps('medical')), null);
  assert.strictEqual(await P.route({ ...conv, sentNumberId: 'num-y' }, deps('medical')), null);
  assert.strictEqual(P.shape('Dear Ravi,\nCall 9000000000'), P.shape('Dear Sita,\nCall 9111111111'));
  assert.strictEqual(await require('../src/omniwa/manufacturingChat').allowed({ sentNumberId: 'a', numberId: 'b', e164: '1' }, { isNumber: async () => true }), true);
  console.log('omniPromoRoute: all passed');
  clearInterval(alive);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

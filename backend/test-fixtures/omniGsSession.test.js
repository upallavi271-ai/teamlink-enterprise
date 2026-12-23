// An expired Omni-Channel sign-in is renewed and the campaign check still answers (2026-12-23).
'use strict';
const assert = require('assert');
const GI = require('../src/utils/greenStartIntegrations');

let signIns = 0;
GI.signIn = async () => ({ token: `t${++signIns}` });
GI.workspacesOf = async () => [{ id: 'w1' }];
GI.readWaMap = async () => ({});
GI.call = async (m, p, { token }) => {
  if (token === 't1') throw new Error('Your session has expired — sign in again');
  return { found: true, sentAt: '2026-12-23T06:00:00Z', campaignId: 'c1', campaignName: 'x' };
};
const G = require('../src/omniwa/gsCampaign');

(async () => {
  const got = await G.recentSend('919000000001', 7, null);
  assert.strictEqual(got && got.campaignId, 'gs:c1');
  assert.strictEqual(signIns, 2);
  console.log('omniGsSession: all passed');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

// A picture the client said no to is not posted while that "no" is the client's latest answer (2026-12-08: one the team had approved and then sent to the client to confirm was posted on
// Facebook the day after the client said no). Covers the Post window (and the AI Marketing agent, which posts through it) and the automatic post after a client approved.
//   node backend/test-fixtures/mkPostClientNo.test.js   (no database, no Facebook: the store, the accounts, the picture and the publisher are stubs)
const assert = require('node:assert/strict');
const path = require('path');

const SRC = path.resolve(__dirname, '..', 'src');
const stub = (rel, exports) => { const f = require.resolve(path.join(SRC, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };

const t0 = Date.parse('2026-11-25T03:57:17Z'); // 25 Nov, 9:27 am IST
let REVIEWS = []; // OmniMkClientReview rows for item i1, newest LAST
let PLAN = null; // OmniMkItemPlan row for i1
const planStops = [];
let published = 0;
const num = (v) => (v == null ? 0 : Number(v));
stub('outreach/store.js', {
  num, clip: (s, n) => String(s == null ? '' : s).trim().slice(0, n), iso: (v) => (num(v) ? new Date(num(v)).toISOString() : null), newId: (p) => `${p}${Math.random().toString(36).slice(2, 8)}`,
  q: async (sql, ...a) => {
    if (sql.includes('"OmniMkClientReview"') && sql.includes("status != 'revoked' ORDER BY createdAt DESC LIMIT 1")) {
      const live = REVIEWS.filter((r) => r.itemId === a[0] && r.status !== 'revoked');
      return live.length ? [live[live.length - 1]] : [];
    }
    if (sql.includes('"OmniMkClientReview"') && sql.includes("status = 'sent'")) return REVIEWS.filter((r) => r.itemId === a[0] && r.status === 'sent').slice(0, 1);
    if (sql.includes('"OmniMkItemPlan"')) return PLAN ? [{ ...PLAN }] : [];
    if (sql.includes('"OmniMkItemPost"')) return [];
    return [];
  },
  run: async (sql, ...a) => {
    if (sql.includes('"OmniMkItemPlan"') && sql.includes("state = 'posting', lockId = ?")) { if (PLAN && PLAN.state === 'consented') { PLAN.state = 'posting'; PLAN.lockId = a[0]; } return 1; }
    if (sql.includes('"OmniMkItemPlan"') && sql.startsWith('UPDATE') && sql.includes('error = ?')) { PLAN.state = a[0]; PLAN.error = a[1]; planStops.push({ state: a[0], reason: a[1] }); return 1; }
    return 0;
  },
});
stub('outreach/access.js', { has: () => () => true, isAdmin: () => true });
stub('marketing/settings.js', { getSettings: async () => ({ autoPostAllowed: true }) });
stub('utils/audit.js', { logAudit: async () => {} });
stub('utils/notify.js', { notifyUsers: async () => {} });
stub('utils/sandbox.js', { isSandbox: () => false });
stub('marketing/publisher.js', {
  PLATFORMS: ['facebook', 'instagram', 'linkedin', 'x', 'youtube'], WORD: { facebook: 'Facebook' }, NEEDS_SITE: ['facebook', 'instagram'], STORY_PLATFORMS: ['facebook', 'instagram'],
  publish: async (targets) => { published += 1; return targets.map((t) => ({ ...t, ok: true, url: 'https://www.facebook.com/1_2', error: '' })); },
});
stub('utils/socialAccounts.js', { withToken: async (id) => ({ account: { id, platform: 'facebook', name: 'TeamLink Nonit Consultancy', status: 'Connected' }, token: 't' }) });
stub('marketing/projects.js', { siteFor: () => 'https://teamlink.example' });
const ITEM = { id: 'i1', title: 'TeamLink Consultants · 1', status: 'approved', style: 'banner', mime: 'image/png', createdById: 'u1', bytes: 100, spec: JSON.stringify({ rev: 0 }), aspect: '1:1' };
stub('marketing/images.js', {
  getRow: async (u, id) => (id === 'i1' ? { r: { ...ITEM } } : null), rawRow: async (id) => (id === 'i1' ? { ...ITEM } : null),
  isVideoRow: () => false, rawFile: () => null, publicPathOf: () => '/p/i1.png', publicJpegPath: () => '/p/i1.jpg',
});

const Post = require('../src/marketing/postItem');
const Plan = require('../src/marketing/itemPlan');
const team = { id: 'u1', name: 'Team person', role: 'ADMIN' };
const body = { accountIds: ['fb1'], caption: 'Hello', confirm: true };
const sent = (status, extra = {}) => ({ itemId: 'i1', status, clientName: 'TeamLink Consultants', comment: null, decidedAt: null, ...extra });

(async () => {
  // the client said no (25 Nov): the Post window refuses, says who, when and why, and nothing reaches the publisher
  REVIEWS = [sent('changes', { comment: 'the link should be in one line', decidedAt: t0 })];
  let r = await Post.postItem(team, 'i1', body, 'https://teamlink.example');
  assert.equal(r.status, 409); assert.equal(r.code, 'client_no');
  assert.equal(r.error, 'TeamLink Consultants said no to this picture on 25 Nov ("the link should be in one line"). Change it and send it to the client again; post it once they approve.');
  assert.equal(published, 0);
  console.log('PASS  the client\'s "no" stops the Post window (and the AI agent, which posts through it): who, when and why, and nothing is posted');

  // the window says so as soon as it opens
  let w = await Post.posts(team, 'i1');
  assert.match(w.clientNo, /^TeamLink Consultants said no to this picture on 25 Nov/);
  console.log('PASS  the Post window says it at once, before any account is picked');

  // an older "no" with a newer link still waiting: unchanged (the window does not decide for the client)
  REVIEWS = [sent('changes', { decidedAt: t0 }), sent('sent')];
  r = await Post.postItem(team, 'i1', body, 'https://teamlink.example');
  assert.equal(r.error, undefined, JSON.stringify(r)); assert.equal(published, 1);
  // the client approved the new version afterwards: posting works
  REVIEWS = [sent('changes', { decidedAt: t0 }), sent('approved', { decidedAt: t0 + 864e5 })];
  r = await Post.postItem(team, 'i1', body, 'https://teamlink.example');
  assert.equal(r.error, undefined, JSON.stringify(r)); assert.equal(published, 2);
  // never sent to a client: as before
  REVIEWS = [];
  r = await Post.postItem(team, 'i1', body, 'https://teamlink.example');
  assert.equal(r.error, undefined, JSON.stringify(r)); assert.equal(published, 3);
  w = await Post.posts(team, 'i1'); assert.equal(w.clientNo, '');
  console.log('PASS  only the LATEST answer counts: a later approval, an open request or no request at all posts as before');

  // a revoked link is not an answer
  REVIEWS = [sent('changes', { decidedAt: t0 }), sent('revoked')];
  r = await Post.postItem(team, 'i1', body, 'https://teamlink.example');
  assert.equal(r.code, 'client_no');
  console.log('PASS  a link the team took back does not hide the client\'s "no"');

  // the automatic post after a client approved: held back when the latest answer is "no"
  const plan = () => ({ id: 'pl1', itemId: 'i1', state: 'consented', consentVersion: 1, consentBytes: 100, accounts: JSON.stringify([{ accountId: 'fb1', platform: 'facebook', name: 'TeamLink Nonit Consultancy' }]), consentIds: JSON.stringify(['fb1']), caption: 'Hello', consentCaption: 'Hello', consentAt: t0 - 864e5, createdById: 'u1' });
  REVIEWS = [sent('approved', { decidedAt: t0 - 864e5 }), sent('changes', { decidedAt: t0 })];
  PLAN = plan();
  const before = published;
  const out = await Plan.run('i1', { base: 'https://teamlink.example' });
  assert.equal(out.state, 'blocked'); assert.match(out.reason, /^The client said no to this picture since/);
  assert.equal(published, before);
  console.log('PASS  the automatic post after an approval is held back when the client has said no since, and the team is told why');

  // with the approval still the latest answer, this check does not stand in the way
  REVIEWS = [sent('approved', { decidedAt: t0 - 864e5 })];
  PLAN = plan();
  const out2 = await Plan.run('i1', { base: 'https://teamlink.example' });
  assert.doesNotMatch(String(out2.reason || ''), /said no/);
  console.log(`PASS  with the approval as the latest answer the automatic post goes on (state ${out2.state})`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

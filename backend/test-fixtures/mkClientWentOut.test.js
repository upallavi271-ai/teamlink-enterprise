// The client's "Answered" list says where and when a picture went out, also when the client's own answer is not "Posted" (2026-12-08: a picture the client said no to was posted on
// Facebook; the list said only "You said no" while "My social accounts" counted it as posted).
//   node backend/test-fixtures/mkClientWentOut.test.js   (no database: the store, the company, the pictures and the posting plans are stubs)
const assert = require('node:assert/strict');
const path = require('path');

const SRC = path.resolve(__dirname, '..', 'src');
const stub = (rel, exports) => { const f = require.resolve(path.join(SRC, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };

const DAY = 864e5; const t0 = Date.parse('2026-11-25T03:55:00Z');
const REVIEWS = [
  { id: 'r1', kind: 'image', itemId: 'i1', status: 'changes', itemTitle: 'TeamLink Consultants · 1', comment: 'the link should be in one line', createdAt: t0, decidedAt: t0 + 3600e3, snapshot: 'snap' },
  { id: 'r2', kind: 'image', itemId: 'i2', status: 'approved', itemTitle: 'Clinic offer', createdAt: t0, decidedAt: t0 + 3600e3, snapshot: 'snap' },
  { id: 'r3', kind: 'image', itemId: 'i3', status: 'changes', itemTitle: 'Never posted', comment: 'other colours please', createdAt: t0, decidedAt: t0 + 3600e3, snapshot: 'snap' },
  { id: 'r4', kind: 'content', itemId: 'w1', status: 'approved', itemTitle: 'A WhatsApp message', createdAt: t0, decidedAt: t0 + 3600e3, snapshot: 'snap' },
];
const POSTS = [ // OmniMkItemPost: what really went out
  { itemId: 'i1', accountId: 'fb1', platform: 'facebook', accountName: 'TeamLink Nonit Consultancy', ok: 1, url: 'https://facebook.com/p/new', at: t0 + DAY + 3600e3 },
  { itemId: 'i1', accountId: 'fb1', platform: 'facebook', accountName: 'TeamLink Nonit Consultancy', ok: 1, url: 'https://facebook.com/p/old', at: t0 + DAY },
  { itemId: 'i1', platform: 'instagram', accountName: 'teamlink_ig', ok: 0, url: null, at: t0 + DAY },
  { itemId: 'i2', accountId: 'fb9', platform: 'facebook', accountName: 'Clinic Page', ok: 1, url: 'https://facebook.com/p/clinic', at: t0 + DAY },
];
let postQueries = 0;
const num = (v) => (v == null ? 0 : Number(v));
stub('outreach/store.js', {
  num, clip: (s, n) => String(s == null ? '' : s).trim().slice(0, n), iso: (v) => (num(v) ? new Date(num(v)).toISOString() : null),
  q: async (sql, ...args) => {
    if (sql.includes('OmniMkItemPost')) { postQueries += 1; return POSTS.filter((p) => p.ok === 1 && args.includes(p.itemId)).sort((a, b) => b.at - a.at); }
    if (sql.includes('OmniMkClientReview')) return REVIEWS.slice();
    return [];
  },
  run: async () => 0,
});
stub('marketing/settings.js', { getSettings: async () => ({}), getClientAccounts: async () => ({}) });
// the posts taken down on Facebook (marketing/postGone.js, tested on its own in mkPostGone.test.js)
let GONE = new Set();
stub('marketing/postGone.js', { goneUrls: async () => new Set(GONE) });
stub('utils/socialAccounts.js', { list: async () => ({ facebook: [{ id: 'fb1', platform: 'facebook', name: 'TeamLink Nonit Consultancy', status: 'Connected' }, { id: 'fb9', platform: 'facebook', name: 'Clinic Page', status: 'Connected' }] }) });
stub('utils/audit.js', { logAudit: async () => {} });
stub('db.js', { client: { findUnique: async () => ({ id: 'c1', name: 'TeamLink Consultants' }) } });
stub('marketing/clientReview.js', { ensure: async () => true, tokenOf: (id) => `tok-${id}`, snapshotOf: () => 'snap' });
stub('marketing/images.js', { rawRow: async (id) => ({ id, mime: 'image/png', status: 'approved' }) });
stub('marketing/content.js', { rawRow: async (id) => ({ id, texts: JSON.stringify({ whatsapp: 'Hello from TeamLink' }) }) });
stub('marketing/itemPlan.js', {
  summary: async (itemId) => (itemId === 'i2'
    ? { state: 'posted', accounts: [{ accountId: 'fb9', name: 'Clinic Page', platform: 'facebook', platformWord: 'Facebook' }], results: [{ name: 'Clinic Page', platform: 'facebook', platformWord: 'Facebook', ok: true, url: 'https://facebook.com/p/clinic' }] }
    : null),
});

const Phone = require('../src/marketing/clientPhone');
const client = { id: 'u-client', role: 'CLIENT', clientId: 'c1', name: 'Client person' };

(async () => {
  const out = await Phone.list(client);
  assert.equal(out.error, undefined, JSON.stringify(out));
  const card = (id) => out.done.find((x) => x.id === id);

  const no = card('r1');
  assert.equal(no.status, 'changes'); assert.match(no.words, /You said no/);
  assert.equal(no.wentOut.length, 1, JSON.stringify(no.wentOut));
  assert.deepEqual(no.wentOut[0], { platform: 'facebook', name: 'TeamLink Nonit Consultancy', platformWord: 'Facebook', url: 'https://facebook.com/p/new', at: new Date(t0 + DAY + 3600e3).toISOString(), gone: false });
  console.log('PASS  a picture the client said no to, but which went out, says where and when (the newest post on each account, failed tries left out)');

  assert.equal(card('r2').status, 'posted'); assert.deepEqual(card('r2').wentOut, []);
  assert.equal(card('r2').postedOn.length, 1);
  console.log('PASS  a real "Posted" keeps its own list of accounts and gets no second line');

  assert.deepEqual(card('r3').wentOut, []);
  console.log('PASS  a picture that never went out shows nothing more');

  assert.equal(card('r4').kind, 'words'); assert.deepEqual(card('r4').wentOut, []);
  assert.equal(postQueries, 1);
  console.log('PASS  messages are not looked up, and the post history is read once for the whole list');

  assert.deepEqual(out.counts, { waiting: 0, approved: 1, posted: 1, changes: 2 });
  console.log('PASS  the counts are unchanged: a "no" stays a "no"');

  // ---- taken down on Facebook since (2026-12-08, fix 3) ----
  const acc0 = await Phone.accounts(client);
  const clinic0 = acc0.accounts.find((a) => a.name === 'Clinic Page');
  assert.equal(clinic0.posted, 1); assert.equal(clinic0.lastPostUrl, 'https://facebook.com/p/clinic'); assert.equal(acc0.counts.posted, 1);
  assert.deepEqual(acc0.recent[0].on, ['Clinic Page (Facebook)']);

  GONE = new Set(['https://facebook.com/p/new']);
  let o2 = await Phone.list(client);
  let w = o2.done.find((x) => x.id === 'r1').wentOut;
  assert.equal(w.length, 1); assert.equal(w[0].url, 'https://facebook.com/p/old'); assert.equal(w[0].gone, false); assert.equal(w[0].at, new Date(t0 + DAY).toISOString());
  console.log('PASS  newest post taken down, an older one still up on the same Page: the card shows the one still up, with its link');

  GONE = new Set(['https://facebook.com/p/new', 'https://facebook.com/p/old', 'https://facebook.com/p/clinic']);
  o2 = await Phone.list(client);
  w = o2.done.find((x) => x.id === 'r1').wentOut;
  assert.deepEqual(w, [{ platform: 'facebook', name: 'TeamLink Nonit Consultancy', platformWord: 'Facebook', url: '', at: new Date(t0 + DAY + 3600e3).toISOString(), gone: true }]);
  console.log('PASS  every post on the Page taken down: the card still says where and when it went out, marked taken down, with no dead link');

  const posted = o2.done.find((x) => x.id === 'r2');
  assert.equal(posted.status, 'posted'); assert.deepEqual(posted.postedOn, [{ name: 'Clinic Page', platformWord: 'Facebook', url: '', gone: true }]);
  assert.deepEqual(o2.counts, { waiting: 0, approved: 1, posted: 1, changes: 2 });
  console.log('PASS  a "Posted" card marks the taken-down Page and drops its link; the answers and counts stay as they were');

  const acc1 = await Phone.accounts(client);
  const clinic1 = acc1.accounts.find((a) => a.name === 'Clinic Page'); const nonit1 = acc1.accounts.find((a) => a.name === 'TeamLink Nonit Consultancy');
  assert.ok(clinic1 && nonit1, 'the Pages stay listed');
  assert.equal(clinic1.posted, 0); assert.equal(clinic1.lastPostedAt, ''); assert.equal(clinic1.lastPostUrl, '');
  assert.equal(nonit1.lastPostedAt, ''); assert.equal(nonit1.lastPostUrl, '');
  assert.equal(acc1.counts.posted, 0); assert.deepEqual(acc1.recent, []);
  console.log('PASS  "My social accounts" stops counting a post taken down and shows no last post for it, and the Pages stay listed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

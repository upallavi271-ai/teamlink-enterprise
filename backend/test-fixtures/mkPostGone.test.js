// A post deleted on Facebook itself is marked "taken down" (marketing/postGone.js, 2026-12-08): only after Facebook says "not there" twice, an hour or more apart, while the same token still opens
// the Page; never for a sign-in problem, a missing answer or another platform; the token only ever travels in the Authorization header.
//   node backend/test-fixtures/mkPostGone.test.js   (no database, no Facebook: the store, the accounts and Facebook's answers are stubs)
const assert = require('node:assert/strict');
const path = require('path');

const SRC = path.resolve(__dirname, '..', 'src');
const stub = (rel, exports) => { const f = require.resolve(path.join(SRC, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };

const HOUR = 3600e3; const t0 = Date.parse('2026-12-08T06:00:00Z');
const PAGE = '111222333';
const ROWS = [ // OmniMkItemPost
  { id: 'live', itemId: 'i1', accountId: 'fb1', platform: 'facebook', ok: 1, url: `https://www.facebook.com/${PAGE}_9001` },
  { id: 'deleted', itemId: 'i1', accountId: 'fb1', platform: 'facebook', ok: 1, url: `https://www.facebook.com/${PAGE}_9002` },
  { id: 'video', itemId: 'i2', accountId: 'fb1', platform: 'facebook', ok: 1, url: `https://www.facebook.com/${PAGE}/videos/9003` },
  { id: 'insta', itemId: 'i2', accountId: 'ig1', platform: 'instagram', ok: 1, url: 'https://www.instagram.com/p/AbC/' },
  { id: 'other', itemId: 'i9', accountId: 'fb1', platform: 'facebook', ok: 1, url: `https://www.facebook.com/${PAGE}_9009` },
].map((r) => ({ goneAt: null, checkedAt: null, missAt: null, ...r }));
const num = (v) => (v == null ? 0 : Number(v));
let alters = 0;
stub('outreach/store.js', {
  num,
  q: async (sql, ...args) => {
    assert.match(sql, /FROM "OmniMkItemPost" WHERE ok = 1 AND url IS NOT NULL AND itemId IN/);
    return ROWS.filter((r) => args.includes(r.itemId)).map((r) => ({ ...r }));
  },
  run: async (sql, ...a) => {
    if (/^ALTER TABLE/.test(sql)) { alters += 1; if (alters > 3) throw new Error('duplicate column name'); return 0; }
    const r = ROWS.find((x) => x.id === a[a.length - 1]);
    if (/SET goneAt = \?, checkedAt = \? WHERE id = \? AND goneAt IS NULL/.test(sql)) { if (!r.goneAt) { r.goneAt = a[0]; r.checkedAt = a[1]; } return 1; }
    if (/SET checkedAt = \?, missAt = \? WHERE id = \?/.test(sql)) { r.checkedAt = a[0]; r.missAt = a[1]; return 1; }
    throw new Error(`unexpected SQL: ${sql}`);
  },
});
stub('marketing/postItem.js', { ensure: async () => true });
const TOKENS = { fb1: { account: { platform: 'facebook', externalId: PAGE, status: 'Connected' }, token: 'PAGE-TOKEN-SECRET' } };
stub('utils/socialAccounts.js', { withToken: async (id) => TOKENS[id] || null });

// Facebook, faked: what each object answers right now
const ANSWER = { [`${PAGE}_9001`]: 'ok', [`${PAGE}_9002`]: 'gone', 9003: 'ok', [PAGE]: 'ok', [`${PAGE}_9009`]: 'ok' };
const calls = [];
global.fetch = async (url, opts) => {
  const u = new URL(url);
  calls.push({ url, auth: opts && opts.headers && opts.headers.Authorization });
  const id = decodeURIComponent(u.pathname.split('/').pop());
  const a = ANSWER[id];
  if (a === 'throw') throw new Error('network down');
  const body = a === 'ok' ? { id }
    : a === 'gone' ? { error: { message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, type: 'GraphMethodException', code: 100, error_subcode: 33 } }
      : a === 'expired' ? { error: { message: 'Error validating access token: Session has expired', type: 'OAuthException', code: 190 } }
        : { error: { message: 'Application request limit reached', code: 4 } };
  return { ok: a === 'ok', status: a === 'ok' ? 200 : 400, json: async () => body };
};

const G = require('../src/marketing/postGone');
const row = (id) => ROWS.find((r) => r.id === id);
const asked = (id) => calls.filter((c) => new URL(c.url).pathname.endsWith(`/${id}`)).length;

(async () => {
  // the address -> the number Facebook knows the post by
  assert.equal(G.fbIdOf(`https://www.facebook.com/${PAGE}_9001`), `${PAGE}_9001`);
  assert.equal(G.fbIdOf('https://www.facebook.com/9001'), '9001');
  assert.equal(G.fbIdOf(`https://www.facebook.com/${PAGE}/videos/9003`), '9003');
  ['', null, 'https://www.instagram.com/p/AbC/', 'https://facebook.com/p/new', 'https://evil.example/123_456', `https://www.facebook.com/${PAGE}_9001?x=1`, `http://www.facebook.com/${PAGE}_9001`]
    .forEach((u) => assert.equal(G.fbIdOf(u), '', String(u)));
  console.log('PASS  the post number is read only from the addresses TeamLink itself saves (photo, post, video); anything else is not looked up');

  // first look: the live post and the video are fine; the deleted one answers "not there" once -> not yet taken down
  let gone = await G.goneUrls(['i1', 'i2'], t0);
  assert.deepEqual([...gone], []);
  assert.equal(row('live').missAt, null); assert.equal(num(row('live').checkedAt), t0);
  assert.equal(num(row('deleted').missAt), t0); assert.equal(row('deleted').goneAt, null);
  assert.equal(asked('insta'), 0); assert.equal(calls.some((c) => c.url.includes('instagram')), false); assert.equal(row('insta').checkedAt, null);
  assert.equal(asked(`${PAGE}_9009`), 0);
  assert.ok(calls.every((c) => c.auth === 'Bearer PAGE-TOKEN-SECRET' && !c.url.includes('PAGE-TOKEN-SECRET')));
  assert.ok(calls.every((c) => /\?fields=id$/.test(c.url)));
  console.log('PASS  one "not there" is not enough: nothing is marked; Instagram and other items are not asked; the token is only in the Authorization header');

  // 30 minutes later: nothing is due (a live post waits 12 hours, a first "not there" an hour)
  const n = calls.length;
  gone = await G.goneUrls(['i1', 'i2'], t0 + 0.5 * HOUR);
  assert.equal(calls.length, n); assert.deepEqual([...gone], []);
  console.log('PASS  no new look before it is due: Facebook is not asked again on every page view');

  // an hour later: "not there" again and the Page still opens -> taken down
  gone = await G.goneUrls(['i1', 'i2'], t0 + HOUR);
  assert.deepEqual([...gone], [`https://www.facebook.com/${PAGE}_9002`]);
  assert.equal(num(row('deleted').goneAt), t0 + HOUR);
  assert.equal(asked(`${PAGE}_9001`), 1);
  console.log('PASS  a second "not there" an hour later, with the Page still open to the same token, marks the post taken down');

  // once taken down it is never asked again, and stays in the answer
  const n2 = calls.length;
  gone = await G.goneUrls(['i1'], t0 + 48 * HOUR);
  assert.ok(gone.has(`https://www.facebook.com/${PAGE}_9002`)); assert.equal(asked(`${PAGE}_9002`), 2);
  assert.ok(calls.length > n2); // the live post was due again after 12 hours
  console.log('PASS  a post marked taken down is not asked again; a live post is asked again after 12 hours');

  // a token that cannot open the Page any more (expired, narrowed): "not there" proves nothing
  ANSWER[`${PAGE}_9001`] = 'gone'; ANSWER[PAGE] = 'expired';
  await G.goneUrls(['i1'], t0 + 61 * HOUR);
  await G.goneUrls(['i1'], t0 + 74 * HOUR);
  assert.equal(row('live').goneAt, null); assert.equal(row('live').missAt, null);
  console.log('PASS  when the same sign-in cannot open the Page, a "not there" marks nothing');

  // a "not there" followed by a good read is forgotten; a short glitch never marks a live post
  ANSWER[PAGE] = 'ok';
  await G.goneUrls(['i1'], t0 + 87 * HOUR);
  assert.equal(num(row('live').missAt), t0 + 87 * HOUR);
  ANSWER[`${PAGE}_9001`] = 'ok';
  await G.goneUrls(['i1'], t0 + 88 * HOUR);
  assert.equal(row('live').missAt, null); assert.equal(row('live').goneAt, null);
  ANSWER[`${PAGE}_9001`] = 'gone';
  await G.goneUrls(['i1'], t0 + 100 * HOUR);
  assert.equal(num(row('live').missAt), t0 + 100 * HOUR); assert.equal(row('live').goneAt, null);
  console.log('PASS  a good read in between clears the first "not there": a passing glitch never marks a live post');

  // no answer at all, or a rate limit: nothing changes
  const before = { ...row('live') };
  ANSWER[`${PAGE}_9001`] = 'throw';
  await G.goneUrls(['i1'], t0 + 101 * HOUR);
  assert.deepEqual(row('live'), before);
  ANSWER[`${PAGE}_9001`] = 'limit';
  await G.goneUrls(['i1'], t0 + 102 * HOUR);
  assert.equal(num(row('live').missAt), t0 + 100 * HOUR); assert.equal(row('live').goneAt, null);
  console.log('PASS  no answer or a rate limit changes nothing about a post');

  // an account that is gone from TeamLink, or expired: not asked at all
  delete TOKENS.fb1; const n3 = calls.length;
  await G.goneUrls(['i9'], t0 + 200 * HOUR);
  assert.equal(calls.length, n3); assert.equal(row('other').checkedAt, null);
  TOKENS.fb1 = { account: { platform: 'facebook', externalId: PAGE, status: 'Expired' }, token: 'x' };
  await G.goneUrls(['i9'], t0 + 200 * HOUR);
  assert.equal(calls.length, n3);
  console.log('PASS  a Page that is not connected, or whose sign-in expired, is not asked');

  assert.deepEqual([...(await G.goneUrls([], t0))], []);
  assert.equal(alters, 3);
  console.log('PASS  nothing to look at: no question to Facebook; the three new columns are added once');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

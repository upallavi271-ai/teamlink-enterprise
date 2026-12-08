// AI Marketing > the client connects its OWN social accounts (marketing/clientSocial.js + the client side of utils/facebookConnect.js, youtubeConnect.js, linkedinConnect.js):
// the official sign-ins (never a password), back to /client-accounts, kept for the company and never as TeamLink's default account, TeamLink's own connection left alone,
// another company refused, Facebook / Instagram / LinkedIn added to posting by itself (YouTube not), removing only what the client connected; the Admin's flow unchanged.
//   node backend/test-fixtures/mkClientSocial.test.js     (a throw-away copy of prisma/sandbox.db; Facebook, Google and LinkedIn are a local fake: nothing leaves this PC)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const crypto = require('crypto');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mk-social-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(24).toString('hex');
process.env.INTEGRATION_SECRET_KEY = crypto.randomBytes(32).toString('hex');
Object.assign(process.env, { FACEBOOK_APP_ID: '111', FACEBOOK_APP_SECRET: 'fb-secret', YOUTUBE_CLIENT_ID: '123-abc.apps.googleusercontent.com', YOUTUBE_CLIENT_SECRET: 'yt-secret-123', LINKEDIN_CLIENT_ID: 'li12345678', LINKEDIN_CLIENT_SECRET: 'li-secret-1' });

// a local fake of the three platforms
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const q = u.searchParams; const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    if (u.pathname === '/oauth/access_token') return json({ access_token: q.get('grant_type') === 'fb_exchange_token' ? `LONG-${q.get('fb_exchange_token')}` : `SHORT-${q.get('code')}` });
    if (u.pathname === '/me/accounts') {
      const t = q.get('access_token') || '';
      const all = { P1: { id: 'P1', name: 'Sample Clinic Page', access_token: 'tokP1' }, P2: { id: 'P2', name: 'Sample Clinic Offers', access_token: 'tokP2' }, P3: { id: 'P3', name: 'TeamLink Own Page', access_token: 'tokP3-client' } };
      return json({ data: /codeA/.test(t) ? [all.P1, all.P2, all.P3] : /codeB/.test(t) ? [all.P1] : [] });
    }
    if (/^\/P\d$/.test(u.pathname)) return json(u.pathname === '/P1' ? { id: 'P1', instagram_business_account: { id: 'IG1', username: 'sampleclinic', name: 'Sample Clinic' } } : { id: u.pathname.slice(1) });
    if (u.pathname === '/token') return json({ access_token: 'ya29.x', refresh_token: '1//refresh', expires_in: 3600 });
    if (u.pathname === '/youtube/v3/channels') return json({ items: [{ id: 'UC1', snippet: { title: 'Sample Clinic TV', customUrl: '@sampleclinictv' } }] });
    if (u.pathname === '/oauth/v2/accessToken') return json({ access_token: 'li-token', expires_in: 5184000 });
    if (u.pathname === '/v2/userinfo') return json({ sub: 'abc123', name: 'Asha Rao' });
    return json({ error: { message: `fake: no ${u.pathname}` } }, 404);
  });
});

(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const F = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, { TL_FACEBOOK_GRAPH_BASE: F, TL_FACEBOOK_DIALOG_BASE: `${F}/dialog/oauth`, TL_GOOGLE_AUTH_BASE: F, TL_GOOGLE_TOKEN_URL: `${F}/token`, TL_YOUTUBE_API_BASE: `${F}/youtube/v3`, TL_LINKEDIN_AUTH_BASE: F, TL_LINKEDIN_API_BASE: F });
  const prisma = require('../src/db');
  const jwt = require('jsonwebtoken');
  const express = require('express');
  const SA = require('../src/utils/socialAccounts');
  const Cfg = require('../src/marketing/settings');
  const Social = require('../src/marketing/clientSocial');
  const Phone = require('../src/marketing/clientPhone');
  const { encryptSecret } = require('../src/utils/secrets');

  // the copy's own app settings and accounts are put aside: the server settings above are used, and TeamLink's own Page is the only account
  await prisma.integration.update({ where: { id: 'social' }, data: { values: '{}' } }).catch(() => {});
  await prisma.appSetting.deleteMany({ where: { key: { in: ['social.youtube.app', 'social.linkedin.app', 'omni.mk.clientAccounts'] } } });
  const own = { id: crypto.randomUUID(), platform: 'facebook', externalId: 'P3', name: 'TeamLink Own Page', tokenEnc: encryptSecret('tokP3-teamlink'), isDefault: true, status: 'Connected', connectedByName: 'Admin' };
  await SA.writeAll([own]);

  const stamp = Date.now().toString(36);
  const coA = await prisma.client.create({ data: { name: `Social Clinic ${stamp}` } });
  const coB = await prisma.client.create({ data: { name: `Social Other ${stamp}` } });
  const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: false, accountsAccess: false, atsAccess: true, status: 'Active' };
  const mk = (tag, extra) => prisma.user.create({ data: { ...base, name: `Social ${tag} ${stamp}`, email: `so-${tag}-${stamp}@example.test`, username: `so-${tag}-${stamp}@example.test`, ...extra } });
  const cliA = await mk('a', { role: 'CLIENT', atsRole: 'CLIENT', clientId: coA.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const cliB = await mk('b', { role: 'CLIENT', atsRole: 'CLIENT', clientId: coB.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const bill = await mk('bill', { role: 'CLIENT', atsRole: 'CLIENT', clientId: coA.id, portalPerms: 'INVOICES', portalType: 'BILLING' });
  const staff = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
  const req = { headers: { origin: 'https://tl.example' }, get: () => 'tl.example', protocol: 'https' };

  // the three sign-in routers, as index.js mounts them; a request is followed to its redirect only
  const app = express();
  app.use('/api/public/facebook-connect', require('../src/utils/facebookConnect').router);
  app.use('/api/public/youtube-connect', require('../src/utils/youtubeConnect').router);
  app.use('/api/public/linkedin-connect', require('../src/utils/linkedinConnect').router);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const cb = async (p, qs) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/public/${p}-connect/callback?${new URLSearchParams(qs)}`, { redirect: 'manual' }); return r.headers.get('location') || `status ${r.status}`; };
  const stateOf = (url) => new URL(url).searchParams.get('state');

  // 1. who may: the Social posts login of a company; a billing-only login and staff get nothing; X is not offered
  let v = await Social.view(cliA);
  assert.deepEqual([v.company, v.ready, v.mine], [coA.name, { facebook: true, youtube: true, linkedin: true }, []]);
  assert.equal((await Social.view(bill)).status, 404); assert.equal((await Social.view(staff)).status, 404);
  assert.equal((await Social.start(cliA, req, { platform: 'x' })).status, 400);
  console.log('PASS who: the Social posts login sees its company and the three sign-ins; billing-only and staff refused; X not offered');

  // 2. Facebook: Facebook's own sign-in page, a signed state for THIS client, back to /client-accounts with the Pages to pick
  let st = await Social.start(cliA, req, { platform: 'facebook' });
  assert.ok(st.ok && st.url.startsWith(`${F}/dialog/oauth?`) && !/password/i.test(st.url));
  let claims = jwt.verify(stateOf(st.url), process.env.JWT_SECRET); assert.deepEqual([claims.k, claims.u, claims.w, claims.b], ['fbconnect', cliA.id, 'c', 'https://tl.example']);
  let loc = await cb('facebook', { code: 'codeA', state: stateOf(st.url) });
  assert.match(loc, /^https:\/\/tl\.example\/client-accounts\?facebook=pick&k=[a-f0-9]{24}$/);
  const kA = new URL(loc).searchParams.get('k');
  const pg = await Social.pages(cliA, kA); assert.ok(pg.pages, JSON.stringify(pg)); assert.deepEqual(pg.pages.map((p) => p.id), ['P1', 'P2', 'P3']);
  const kX = new URL(await cb('facebook', { code: 'codeA', state: stateOf((await Social.start(cliA, req, { platform: 'facebook' })).url) })).searchParams.get('k');
  assert.equal((await Social.pages(cliB, kX)).status, 410, 'another login cannot open the list (and it is thrown away)'); assert.equal((await Social.pages(cliA, kX)).status, 410);
  assert.equal(await cb('facebook', { error: 'access_denied', state: stateOf(st.url) }), 'https://tl.example/client-accounts?facebook=denied');
  console.log('PASS Facebook sign-in: official page, state signed for this client, back to My social accounts with the Pages; cancel says so');

  // 3. the Pages ticked are kept for the company, with the Instagram account; never the default; TeamLink's own Page untouched
  const r3 = await Social.pickPages(cliA, kA, ['P1', 'P2', 'P3']);
  assert.ok(r3.ok); assert.deepEqual(r3.added.map((a) => `${a.platform}:${a.name}`).sort(), ['facebook:Sample Clinic Offers', 'facebook:Sample Clinic Page', 'facebook:TeamLink Own Page', 'instagram:Sample Clinic']);
  assert.deepEqual(r3.noInstagram.sort(), ['Sample Clinic Offers', 'TeamLink Own Page']);
  let all = await SA.readAll();
  const byExt = (x) => all.find((a) => a.externalId === x);
  ['P1', 'IG1', 'P2'].forEach((x) => { const a = byExt(x); assert.ok(a.viaClient && a.clientId === coA.id && a.isDefault === false && /\(client, Social Clinic/.test(a.connectedByName), x); });
  assert.equal(SA.tokenOf(byExt('IG1')), 'tokP1', 'Instagram posts with its Page token'); assert.ok(!all.some((a) => /tokP1/.test(a.tokenEnc || '')), 'tokens stored encrypted');
  const p3 = byExt('P3'); assert.ok(p3.isDefault && !p3.viaClient && !p3.clientId && SA.tokenOf(p3) === 'tokP3-teamlink', 'TeamLink\'s own Page: still the default, its token not replaced');
  assert.ok(!all.some((a) => a.platform === 'instagram' && a.isDefault), 'the client\'s Instagram never becomes TeamLink\'s default');
  let mem = await Cfg.getClientAccounts();
  const want = ['P1', 'IG1', 'P2', 'P3'].map((x) => byExt(x).id).sort();
  assert.deepEqual([...mem[`c:${coA.id}`].accountIds].sort(), want); assert.deepEqual([...mem[`n:${coA.name.toLowerCase()}`].accountIds].sort(), want);
  console.log('PASS Pages kept: for the company, Instagram found, never the default, TeamLink\'s own Page untouched; all four added to posting by itself');

  // 4. another company cannot take a Page this company connected
  st = await Social.start(cliB, req, { platform: 'facebook' }); loc = await cb('facebook', { code: 'codeB', state: stateOf(st.url) });
  const rB = await Social.pickPages(cliB, new URL(loc).searchParams.get('k'), ['P1']);
  assert.deepEqual([rB.added.length, rB.refused], [0, ['Sample Clinic Page']]); all = await SA.readAll(); assert.equal(byExt('P1').clientId, coA.id);
  console.log('PASS another company: the same Page is refused, it stays with the first company');

  // 5. YouTube: Google's page, the channel kept with its refresh token for the company, not the default, not in posting by itself (videos only)
  st = await Social.start(cliA, req, { platform: 'youtube' }); assert.ok(st.url.startsWith(`${F}/o/oauth2/v2/auth?`));
  assert.equal(jwt.verify(stateOf(st.url), process.env.JWT_SECRET).w, 'c');
  loc = await cb('youtube', { code: 'g1', state: stateOf(st.url) }); assert.equal(loc, 'https://tl.example/client-accounts?youtube=connected&n=1');
  all = await SA.readAll(); const yt = byExt('UC1');
  assert.ok(yt.viaClient && yt.clientId === coA.id && !yt.isDefault && yt.tokenKind === 'refresh' && SA.tokenOf(yt) === '1//refresh');
  mem = await Cfg.getClientAccounts(); assert.ok(!mem[`c:${coA.id}`].accountIds.includes(yt.id));
  console.log('PASS YouTube: Google sign-in, channel kept for the company with a refresh token, not the default, not posted by itself');

  // 6. LinkedIn with a Company Page number: the page permission asked; person + page kept; the page (not the person) posts by itself
  st = await Social.start(cliA, req, { platform: 'linkedin', pageId: '12345678' });
  assert.match(new URL(st.url).searchParams.get('scope'), /w_organization_social/);
  loc = await cb('linkedin', { code: 'l1', state: stateOf(st.url) }); assert.equal(loc, 'https://tl.example/client-accounts?linkedin=connected');
  all = await SA.readAll(); const liPage = byExt('urn:li:organization:12345678'); const liMe = byExt('urn:li:person:abc123');
  assert.ok(liPage.viaClient && liMe.viaClient && !liPage.isDefault && !liMe.isDefault && liPage.clientId === coA.id);
  mem = await Cfg.getClientAccounts(); assert.ok(mem[`c:${coA.id}`].accountIds.includes(liPage.id) && !mem[`c:${coA.id}`].accountIds.includes(liMe.id));
  assert.equal((await Social.start(cliA, req, { platform: 'linkedin', pageId: 'abc' })).status, 400);
  console.log('PASS LinkedIn: page permission asked with a page number, person + page kept for the company, the page posts by itself');

  // 7. the client's list shows its own accounts marked (with an id for Remove); TeamLink's Page shows without one
  const acc = await Phone.accounts(cliA); assert.ok(!acc.error, acc.error);
  const mine = acc.accounts.filter((a) => a.mine).map((a) => a.name).sort();
  assert.deepEqual(mine, ['Asha Rao', 'Company Page 12345678', 'Sample Clinic', 'Sample Clinic Offers', 'Sample Clinic Page', 'Sample Clinic TV']);
  const tl = acc.accounts.find((a) => a.name === 'TeamLink Own Page'); assert.ok(tl && !tl.mine && tl.id === undefined);
  assert.equal((await Phone.accounts(cliB)).accounts.length, 0, 'company B sees none of them');
  console.log('PASS client list: its own accounts marked with an id to remove; TeamLink\'s Page listed without; company B sees nothing');

  // 8. removing: only the accounts the client connected, only its own company's; a Page takes its Instagram along; posting by itself forgets them
  const P1id = byExt('P1').id; const IG1id = byExt('IG1').id;
  assert.equal((await Social.disconnect(cliB, P1id)).status, 403);
  assert.equal((await Social.disconnect(cliA, byExt('P3').id)).status, 403);
  const rm = await Social.disconnect(cliA, P1id); assert.deepEqual([rm.ok, rm.removed], [true, 2]);
  all = await SA.readAll(); assert.ok(!byExt('P1') && !byExt('IG1') && byExt('P3') && byExt('P3').isDefault);
  mem = await Cfg.getClientAccounts(); [`c:${coA.id}`, `n:${coA.name.toLowerCase()}`].forEach((k) => assert.ok(!mem[k].accountIds.includes(P1id) && !mem[k].accountIds.includes(IG1id) && mem[k].accountIds.includes(byExt('P2').id)));
  console.log('PASS remove: another company and TeamLink\'s own Page refused; the Page goes with its Instagram; posting by itself forgets them');

  // 9. the Admin's own flow is unchanged: no client mark, back to Integrations
  const fbc = require('../src/utils/facebookConnect');
  st = await fbc.start(staff, req); claims = jwt.verify(stateOf(st.url), process.env.JWT_SECRET); assert.equal(claims.w, undefined);
  loc = await cb('facebook', { code: 'codeA', state: stateOf(st.url) }); assert.match(loc, /^https:\/\/tl\.example\/admin\/integrations\?tab=facebook&facebook=pick&k=/);
  st = await require('../src/utils/youtubeConnect').start(staff, req); assert.equal(jwt.verify(stateOf(st.url), process.env.JWT_SECRET).w, undefined);
  console.log('PASS Admin flow unchanged: no client mark, back to Integrations');

  // 10. audit lines, and the wiring: mounted ahead of routes/portal.js, behind login + the client tick
  const audits = await prisma.auditLog.count({ where: { action: { startsWith: 'Omni-Channel AI Marketing: client' }, toValue: { contains: coA.name } } }); assert.ok(audits >= 4, `audit lines ${audits}`);
  const idx = fs.readFileSync(path.join(BACK, 'src', 'index.js'), 'utf8');
  assert.ok(idx.indexOf("app.use('/api/portal/client/social', require('./routes/portalSocial'))") > 0 && idx.indexOf("app.use('/api/portal/client/social'") < idx.indexOf("app.use('/api/portal', require('./routes/portal'))"));
  const rt = fs.readFileSync(path.join(BACK, 'src', 'routes', 'portalSocial.js'), 'utf8');
  assert.ok(/router\.use\(requireAuth, guard\)/.test(rt) && /hasCap\(u, 'CREATIVE'\)/.test(rt) && /isClientUser\(u\)/.test(rt));
  console.log('PASS audit + wiring: audit lines written; route mounted ahead of the portal, login + client tick required');
  console.log('client social connect tests: all passed');
  srv.close(); fake.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

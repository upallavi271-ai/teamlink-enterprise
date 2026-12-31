#!/usr/bin/env node
/**
 * SIGN-IN AND ACCESS CHECKS. SANDBOX ONLY: a private server on a COPY of the sandbox database, port 4069,
 * a stand-in identity provider on port 4070, made-up logins only.
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/signin-guards-test.js
 * Every check states what SHOULD happen, so on the unfixed code the holes show up as FAIL.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-guard-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
const PORT = Number(process.env.TEST_PORT) || 4069;
const STUB = PORT + 1;
const ROOT = `http://localhost:${PORT}`;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'guard-test', INTEGRATION_SECRET_KEY: 'guard-test-secret-key',
  TEST_MOCK_PORTS: String(STUB), DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`,
};
Object.assign(process.env, env);
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const MFA = require('../src/utils/mfa');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 260)}` : ''}`); } };
// url is the whole path, so a test can ask for /api/v1/... or /API/...
const call = async (method, url, body, token) => {
  const r = await fetch(ROOT + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* none */ }
  return { status: r.status, body: j };
};
const guarded = (r) => r.status === 403 && !!(r.body && r.body.hrSuperGuard);
const P = process.pid;
const PW = `Zz!Guard-${crypto.randomBytes(6).toString('hex')}`;

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const idp = { email: '', nonce: '' };
const stub = http.createServer((rq, rs) => {
  const json = (o, code = 200) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
  const u = new URL(rq.url, `http://localhost:${STUB}`);
  const base = `http://localhost:${STUB}`;
  if (u.pathname === '/.well-known/openid-configuration') return json({ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, jwks_uri: `${base}/jwks` });
  if (u.pathname === '/jwks') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
  if (u.pathname === '/token') {
    return json({ id_token: jwt.sign({ email: idp.email, email_verified: true, nonce: idp.nonce, sub: 'stub' }, privateKey, { algorithm: 'RS256', keyid: 'k1', issuer: base, audience: 'tl-guard', expiresIn: '5m' }), access_token: 'x', token_type: 'Bearer' });
  }
  return json({ error: 'not found' }, 404);
});

async function mk(tag, role, extra = {}) {
  const email = `zz.guard.${tag}.${P}@zz-guard-test.in`;
  return prisma.user.create({
    data: {
      name: `ZZ guard ${tag}`, email, username: email, passwordHash: await bcrypt.hash(PW, 10), status: 'Active', role, hrmsRole: role,
      atsRole: ['SUPER_ADMIN', 'ADMIN'].includes(role) ? role : 'NONE', accountsRole: ['SUPER_ADMIN', 'ADMIN'].includes(role) ? role : 'NONE',
      hrmsAccess: true, atsAccess: ['SUPER_ADMIN', 'ADMIN'].includes(role), accountsAccess: ['SUPER_ADMIN', 'ADMIN'].includes(role),
      passwordChangedAt: new Date(Date.now() - 3600e3), passwordResetRequired: false, ...extra,
    },
  });
}
const token = async (u) => jwt.sign({ ...tokenPayload(await resolveIdentity(u.id)), tms: Date.now() }, env.JWT_SECRET, { expiresIn: '1h' });

let server;
async function stop(code) {
  if (server) server.kill();
  stub.close();
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } } process.exit(code); }, 800);
}

(async () => {
  stub.listen(STUB);
  const sa = await mk('sa', 'SUPER_ADMIN');
  const saTwo = await mk('satwo', 'SUPER_ADMIN');
  const adm = await mk('admin', 'ADMIN');
  const hr = await mk('delegate', 'HR'); // an "Internal HR" delegate
  const emp = await mk('employee', 'EMPLOYEE');
  const listed = { enabled: true, users: [{ id: hr.id }] };
  await prisma.appSetting.upsert({ where: { key: 'hr-super-access' }, create: { key: 'hr-super-access', value: JSON.stringify(listed) }, update: { value: JSON.stringify(listed) } });
  // two-step on for one Super Admin, the way the app itself turns it on
  const s = await MFA.start(saTwo.id, saTwo.email);
  const secret = s.secret || s.base32 || new URL(s.uri || s.otpauth || s.otpauthUri).searchParams.get('secret');
  await MFA.confirm(saTwo.id, MFA.totp(secret, Date.now() - 30000));
  if (!(await MFA.isOn(saTwo.id))) throw new Error('could not switch two-step on for the test login');

  server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env, stdio: process.env.TEST_DEBUG ? 'inherit' : 'ignore' });
  for (let i = 0; i < 240; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await fetch(`${ROOT}/api/health`).then((r) => r.ok).catch(() => false)) break;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => { setTimeout(r, 500); });
  }
  const tSA = await token(sa); const tAdm = await token(adm); const tHR = await token(hr);
  check('the delegate really has HR super access', (await resolveIdentity(hr.id)).hrSuper && (await resolveIdentity(hr.id)).role === 'SUPER_ADMIN');

  console.log('\n-- 1. single sign-on');
  const settings = { providers: [{ type: 'oidc', name: 'Stand-in', enabled: true, issuer: `http://localhost:${STUB}`, clientId: 'tl-guard' }] };
  const byAdmin = await call('PUT', '/api/ats-plus/sso/settings', settings, tAdm);
  check('an Admin cannot set up a sign-on provider', byAdmin.status === 403, byAdmin);
  const byHR = await call('PUT', '/api/ats-plus/sso/settings', settings, tHR);
  check('an Internal HR delegate cannot set up a sign-on provider', byHR.status === 403, byHR);
  const bySA = await call('PUT', '/api/ats-plus/sso/settings', settings, tSA);
  check('the Super Admin can', bySA.status === 200 && bySA.body.providers.length === 1, bySA);
  const pid = bySA.body.providers[0].id;
  const signIn = async (user) => {
    const st = await call('GET', `/api/sso/${pid}/start?json=1`);
    if (!st.body || !st.body.url) return st;
    const au = new URL(st.body.url);
    idp.nonce = au.searchParams.get('nonce'); idp.email = user.email;
    return call('POST', '/api/sso/oidc/finish', { code: 'x', state: au.searchParams.get('state') });
  };
  for (const [who, u] of [['Super Admin', sa], ['Admin', adm], ['Internal HR delegate', hr], ['Super Admin who uses two-step', saTwo]]) {
    // eslint-disable-next-line no-await-in-loop
    const r = await signIn(u);
    check(`a provider cannot sign in as the ${who}`, !(r.body && r.body.token), { status: r.status, gotASession: !!(r.body && r.body.token) });
  }
  const eIn = await signIn(emp);
  check('an ordinary employee can still sign in with the provider', eIn.status === 200 && !!eIn.body.token, eIn);
  // a provider saved the old way (before only the Super Admin could): not offered until the Super Admin saves it
  const S = require('../src/utils/atsPlus/store');
  await S.settings.set('sso', { providers: [{ id: 'sso_old', type: 'oidc', name: 'Old', enabled: true, issuer: `http://localhost:${STUB}`, clientId: 'tl-guard' }] }, sa);
  await new Promise((r) => { setTimeout(r, 6000); }); // the server keeps settings for 5 seconds
  const oldList = await call('GET', '/api/sso/providers');
  check('a provider nobody approved is not offered', oldList.status === 200 && oldList.body.providers.length === 0 && (await call('GET', '/api/sso/sso_old/start?json=1')).status === 404, oldList);

  console.log('\n-- 2. the same address written differently');
  const forms = [['/api', (p) => `/api${p}`], ['/api/v1', (p) => `/api/v1${p}`], ['CAPITALS', (p) => `/API${p.replace(/^\/([a-z-]+)\/([a-z-]+)/, (m, a, b) => `/${a[0].toUpperCase()}${a.slice(1)}/${b.toUpperCase()}`)}`]];
  for (const [label, f] of forms) {
    /* eslint-disable no-await-in-loop */
    const rc = await call('PUT', f('/admin/role-catalog/ZZNONE'), {}, tHR);
    check(`${label}: the delegate cannot change the Role Catalog`, guarded(rc), { url: f('/admin/role-catalog/ZZNONE'), status: rc.status, body: rc.body });
    const va = await call('GET', f('/admin/view-as/options'), null, tHR);
    check(`${label}: the delegate cannot act as someone else`, guarded(va), { status: va.status });
    const rp = await call('POST', f(`/admin/users/${sa.id}/reset-password`), {}, tHR);
    check(`${label}: the delegate cannot reset the Super Admin's password`, guarded(rp), { status: rp.status, body: rp.body });
    /* eslint-enable no-await-in-loop */
  }

  console.log('\n-- 3. security settings');
  const login = await call('POST', '/api/auth/login', { email: sa.email, password: PW });
  check('the Super Admin signs in with a password as before', login.status === 200 && !!login.body.token, login);
  const saSid = (jwt.decode((login.body || {}).token || '') || {}).sid;
  const eLogin = await call('POST', '/api/auth/login', { email: emp.email, password: PW });
  const eSid = (jwt.decode((eLogin.body || {}).token || '') || {}).sid;
  for (const [name, method, url, body] of [
    ['change the idle sign-out', 'PUT', '/api/auth/security/idle', { minutes: 0 }],
    ['change the password rules', 'PUT', '/api/auth/security/password-policy', {}],
    ['change the allowed addresses', 'PUT', '/api/auth/security/ip-allow', { enabled: false, entries: [] }],
    ['change who must use two-step', 'PUT', '/api/auth/mfa/policy', { roles: [] }],
    ["switch off the Super Admin's two-step", 'POST', `/api/auth/mfa/reset/${saTwo.id}`, {}],
    ["sign the Super Admin's device out", 'POST', `/api/auth/sessions/user/${sa.id}/${saSid}/end`, {}],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const r = await call(method, url, body, tHR);
    check(`the delegate cannot ${name}`, guarded(r), { status: r.status, body: r.body });
  }
  // the id in the address written with a %-escape, and the route words in capitals
  const odd = `%${saTwo.id.charCodeAt(0).toString(16)}${saTwo.id.slice(1)}`;
  for (const [name, url] of [['with the id %-escaped', `/api/auth/mfa/reset/${odd}`], ['with the address in capitals', `/API/Auth/MFA/Reset/${saTwo.id}`]]) {
    // eslint-disable-next-line no-await-in-loop
    const r = await call('POST', url, {}, tHR);
    check(`the delegate cannot switch off the Super Admin's two-step ${name}`, guarded(r), { status: r.status, body: r.body });
  }
  const sso = await call('PUT', '/api/V1/ats-plus/SSO/settings', { providers: [] }, tHR);
  check('the delegate cannot reach the sign-on settings by another spelling', sso.status === 403, sso);
  check("the Super Admin's two-step is still on", await MFA.isOn(saTwo.id));

  console.log('\n-- ordinary work still works');
  const own = await call('PUT', '/api/auth/security/idle', { minutes: 0 }, tAdm);
  check('an Admin can still change the security settings', own.status === 200, own);
  check('the delegate can still open the employee list', (await call('GET', '/api/employees', null, tHR)).status === 200);
  check('the delegate can still open it through /api/v1', (await call('GET', '/api/v1/employees', null, tHR)).status === 200);
  const es = await call('POST', `/api/auth/sessions/user/${emp.id}/${eSid}/end`, {}, tHR);
  check("the delegate can still sign an employee's device out", es.status === 200, es);
  const er = await call('POST', `/api/auth/mfa/reset/${emp.id}`, {}, tHR);
  check("the delegate's two-step reset for an employee is not blocked", !guarded(er), er);

  console.log(`\n${total - failed} of ${total} checks passed.`);
  await stop(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await stop(2); });

// The digital marketing client's MOBILE SIGN-IN and SIGN-UP (routes/clientPhoneAuth.js, utils/clientPhoneLogin.js, the Admin's list in routes/portalLogins.js), 2026-12-19.
//   node backend/test-fixtures/mkClientPhoneLogin.test.js    (runs on a throw-away copy of prisma/sandbox.db and a local server; nothing real is touched, no SMS is sent: a stand-in catches the code)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mk-phone-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1'; process.env.JWT_SECRET = 'test-secret-for-mobile-sign-in';
const express = require('express');
const prisma = require('../src/db');
const CP = require('../src/utils/clientPhoneLogin');
const { resetRateLimits } = require('../src/utils/publicRateLimit');

const admin = { id: 'u-admin', name: 'Test Admin', role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN', products: { ats: true } };
const stranger = { id: 'u-stranger', name: 'Other Team', role: 'EMPLOYEE', atsRole: 'RECRUITER', department: 'No Such Department', products: { ats: true } };
let server; let base; let who = admin; let ipN = 0;
const sent = []; let sendOk = true;
let clock = Date.now();
CP.hooks.now = () => clock;
CP.hooks.send = async ({ kind, mobile, email, code }) => { sent.push({ kind, mobile: mobile || email, code }); return sendOk ? { ok: true, via: kind === 'email' ? 'Email' : 'SMS', tried: ['Sent'] } : { ok: false, tried: ['Failed'] }; };
const lastCode = () => sent[sent.length - 1].code;
const tick = (s) => { clock += s * 1000; };

// each call comes "from" its own address unless told otherwise (the route trusts the last X-Forwarded-For hop of a local proxy), and the in-memory network limits start clean
async function call(method, url, body, opts = {}) {
  if (!opts.keepLimits) resetRateLimits();
  const r = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': opts.ip || `10.1.${Math.floor(++ipN / 250)}.${ipN % 250}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const send = (who, opts) => call('POST', '/api/auth/phone/send', { who }, opts);
const verify = (who, code, opts) => call('POST', '/api/auth/phone/verify', { who, code }, opts);
const signup = (b, opts) => call('POST', '/api/auth/phone/signup', b, opts);
const mkUser = (data) => prisma.user.create({ data: { passwordHash: 'x', role: 'CLIENT', atsRole: 'CLIENT', hrmsRole: 'NONE', atsAccess: true, hrmsAccess: false, portalType: 'MARKETING', status: 'Active', ...data } });

(async () => {
  const real = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, select: { id: true } }); if (real) admin.id = real.id;
  const auth = require('../src/middleware/auth'); auth.requireAuth = (req, _res, next) => { req.user = who; next(); };
  const app = express(); app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/portal/logins', require('../src/routes/portalLogins'));
  app.use((err, _req, res, _next) => { console.error('SERVER ERROR', err); res.status(500).json({ error: String(err && err.message) }); }); // eslint-disable-line no-unused-vars
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;

  // ---- the number must be an Indian mobile ----
  for (const bad of ['', '12345', 'abcdefghij', '+1 415 555 2671', '5123456789', 'a@b', 'no spaces@x.com', 'x@y']) {
    const r = await send(bad); assert.equal(r.status, 400, `${bad}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(sent.length, 0, 'nothing was sent for a bad number');
  console.log('PASS only a 10-digit Indian mobile or a real-looking email is accepted (no code is sent for anything else)');

  // ---- an existing digital marketing client signs in with a code ----
  const co = await prisma.client.create({ data: { name: 'Phone Test Clinic', marketingOnly: true, contactName: 'Dr Rao', contactPhone: '+91 98765 43210', contactEmail: 'owner@phone-clinic.example.test', agreementStatus: 'DRAFT' } });
  const owner = await mkUser({ name: 'Dr Rao', email: 'owner@phone-clinic.example.test', clientId: co.id });
  const second = await mkUser({ name: 'Front Desk', email: 'desk@phone-clinic.example.test', clientId: co.id });
  const r1 = await send('9876543210'); assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual(Object.keys(r1.body).sort(), ['kind', 'masked', 'resendInSeconds', 'sentVia', 'ttlMinutes']);
  assert.equal(sent.length, 1); assert.match(sent[0].code, /^\d{6}$/);
  const ghost = await send('9123456780'); assert.equal(ghost.status, 200, 'an unknown number gets the same answer');
  assert.deepEqual(Object.keys(ghost.body).sort(), Object.keys(r1.body).sort());
  console.log('PASS send code: the same answer for a known and an unknown number');

  const wrong = await verify('9876543210', sent[0].code === '000000' ? '111111' : '000000'); assert.equal(wrong.status, 400); assert.match(wrong.body.error, /4 tries left/);
  const ok = await verify('09876543210', sent[0].code); // typed another way (leading 0): the same number
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.ok(ok.body.token, 'a session'); assert.equal(ok.body.user.email, 'owner@phone-clinic.example.test', 'the company\'s own login (its contact email)');
  const again = await verify('9876543210', sent[0].code); assert.equal(again.status, 400, 'a code works once'); assert.match(again.body.error, /run out|used|new one/i);
  console.log('PASS verify: a wrong code counts, the right code signs in as the company\'s own login, a number typed with a leading 0 is the same number, a code works once');

  // ---- limits ----
  const cool = await send('9876543210'); assert.equal(cool.status, 429); assert.ok(cool.body.retryAfter > 0, 'a minute between codes');
  tick(61); const n2 = await send('9876543210'); assert.equal(n2.status, 200);
  let guess; for (let i = 0; i < 5; i++) { guess = await verify('9876543210', lastCode() === '123456' ? '654321' : '123456'); }
  assert.equal(guess.status, 423, JSON.stringify(guess.body));
  const dead = await verify('9876543210', lastCode()); assert.equal(dead.status, 423, 'five wrong tries kill the code, even the right one'); // eslint-disable-line no-unused-vars
  let capHit = null; for (let i = 0; i < 6 && !capHit; i++) { tick(61); const s = await send('9876543210'); if (s.status === 429) capHit = s; }
  assert.ok(capHit && /hour/.test(capHit.body.error), `five codes an hour for one number: ${JSON.stringify(capHit && capHit.body)}`);
  // the same network address: ten codes an hour, whatever the numbers
  clock += 2 * 3600e3; let ipHit = null; const sameIp = '10.9.9.9';
  for (let i = 0; i < 12 && !ipHit; i++) { tick(1); const s = await send(`9${String(100000000 + i * 7919).slice(0, 9)}`, { ip: sameIp }); if (s.status === 429) ipHit = s; }
  assert.ok(ipHit && /network/.test(ipHit.body.error), `ten codes an hour for one network address: ${JSON.stringify(ipHit && ipHit.body)}`);
  console.log('PASS limits: a minute between codes, 5 wrong tries kill a code, 5 codes an hour for a number, 10 an hour for a network address');

  // ---- who can NOT sign in this way ----
  clock += 2 * 3600e3;
  const refuse = async (mobile) => { tick(61); const s = await send(mobile); assert.equal(s.status, 200, JSON.stringify(s.body)); return verify(mobile, lastCode()); };
  // an ATS client (not marketing-only) with the number, a staff number: unknown numbers, never a sign-in
  await prisma.client.create({ data: { name: 'Plain ATS Client', marketingOnly: false, contactPhone: '9000011111', agreementStatus: 'DRAFT' } });
  const ats = await refuse('9000011111'); assert.equal(ats.status, 200); assert.equal(ats.body.state, 'new'); assert.ok(!ats.body.token, 'no session for an ATS client number');
  // locked
  const coL = await prisma.client.create({ data: { name: 'Locked Co', marketingOnly: true, contactPhone: '9000022222', agreementStatus: 'DRAFT' } });
  await mkUser({ name: 'Locked One', email: 'locked@phone-test.example.test', clientId: coL.id, lockedUntil: new Date(Date.now() + 3600e3) });
  const locked = await refuse('9000022222'); assert.equal(locked.status, 403); assert.ok(!locked.body.token);
  // switched off: no login left, so it is an unknown number
  const coO = await prisma.client.create({ data: { name: 'Off Co', marketingOnly: true, contactPhone: '9000033333', agreementStatus: 'DRAFT' } });
  await mkUser({ name: 'Off One', email: 'off@phone-test.example.test', clientId: coO.id, status: 'Disabled' });
  const off = await refuse('9000033333'); assert.equal(off.body.state, 'new');
  // two companies with one number: not guessed
  const c1 = await prisma.client.create({ data: { name: 'Twin One', marketingOnly: true, contactPhone: '9000044444', agreementStatus: 'DRAFT' } });
  const c2 = await prisma.client.create({ data: { name: 'Twin Two', marketingOnly: true, contactPhone: '+91 90000 44444', agreementStatus: 'DRAFT' } });
  await mkUser({ name: 'T1', email: 't1@phone-test.example.test', clientId: c1.id }); await mkUser({ name: 'T2', email: 't2@phone-test.example.test', clientId: c2.id });
  const twin = await refuse('9000044444'); assert.equal(twin.status, 409); assert.ok(!twin.body.token);
  // two-step sign-in on: refused (the code must not skip it)
  const coM = await prisma.client.create({ data: { name: 'Mfa Co', marketingOnly: true, contactPhone: '9000055555', agreementStatus: 'DRAFT' } });
  const mfaUser = await mkUser({ name: 'Mfa One', email: 'mfa@phone-test.example.test', clientId: coM.id });
  const MFA = require('../src/utils/mfa'); const realOn = MFA.isOn; MFA.isOn = async (id) => id === mfaUser.id || realOn(id);
  const mfa = await refuse('9000055555'); assert.equal(mfa.status, 403); assert.match(mfa.body.error, /two-step/); assert.ok(!mfa.body.token);
  MFA.isOn = realOn;
  console.log('PASS no sign-in for: an ATS client number, a locked login, a login with two-step on, two companies with one number; a switched-off login is an unknown number');

  // ---- a company made before this existed has its number only on the client plan (Client plans > Edit): that number works too ----
  const CS = require('../src/marketing/clientServices');
  const iso = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const mk = await CS.createPlan(admin, { clientName: 'Plan Number Shop', plan: 'basic', months: 1, startDate: iso, contactPhone: '+91 91111 22222' });
  assert.ok(mk.plan, JSON.stringify(mk));
  const coP = await prisma.client.create({ data: { name: 'plan number shop ', marketingOnly: true, agreementStatus: 'DRAFT' } }); // no number on the company record
  await mkUser({ name: 'Plan Owner', email: 'plan-owner@phone-test.example.test', clientId: coP.id });
  const viaPlan = await refuse('9111122222'); assert.equal(viaPlan.status, 200, JSON.stringify(viaPlan.body)); assert.equal(viaPlan.body.user.email, 'plan-owner@phone-test.example.test', 'found by the plan\'s contact number');
  console.log('PASS a number written only on the client plan finds the company\'s login');

  // ---- a new client signs up: nothing is made until an Admin approves ----
  clock += 2 * 3600e3;
  const NEW = '9345678901';
  tick(61); assert.equal((await send(NEW)).status, 200);
  const sv = await verify(NEW, lastCode()); assert.equal(sv.status, 200); assert.equal(sv.body.state, 'new'); assert.ok(sv.body.ticket && !sv.body.token);
  const ticket = sv.body.ticket;
  const bad = await signup({ ticket, name: 'A', business: 'X', email: 'nope' }); assert.equal(bad.status, 400);
  const noTicket = await signup({ ticket: 'abc', name: 'Meera Nair', business: 'Nair Dental', email: 'meera@nair-dental.example.test' }); assert.equal(noTicket.status, 401);
  const taken = await signup({ ticket, name: 'Meera Nair', business: 'Nair Dental', email: 'owner@phone-clinic.example.test' }); assert.equal(taken.status, 409, 'an email that already has a login');
  const u0 = await prisma.user.count(); const c0 = await prisma.client.count();
  const ask = await signup({ ticket, name: 'Meera Nair', business: 'Nair Dental', email: 'Meera@Nair-Dental.example.test' }); assert.equal(ask.status, 200, JSON.stringify(ask.body)); assert.equal(ask.body.waiting, true);
  assert.equal(await prisma.user.count(), u0); assert.equal(await prisma.client.count(), c0, 'no login and no company record until an Admin approves');
  const ask2 = await signup({ ticket, name: 'Meera Nair', business: 'Nair Dental Care', email: 'meera@nair-dental.example.test' }); assert.equal(ask2.status, 200);
  tick(61); assert.equal((await send(NEW)).status, 200);
  const wait = await verify(NEW, lastCode()); assert.equal(wait.body.state, 'waiting', 'coming back before approval: still waiting'); assert.ok(!wait.body.token);
  const bell = await prisma.notification.findFirst({ where: { title: 'New client sign-up' }, orderBy: { createdAt: 'desc' } });
  console.log(`PASS sign-up: a verified unknown number fills name, business, email; nothing is created; asking again updates the one request; coming back says waiting${bell ? ' (the Admins got a bell)' : ''}`);

  // ---- the Admin's side ----
  who = stranger; assert.equal((await call('GET', '/api/portal/logins/phone-signups')).status, 403); assert.equal((await call('POST', '/api/portal/logins/phone-signups/x/approve', {})).status, 403);
  who = admin;
  const list = await call('GET', '/api/portal/logins/phone-signups'); assert.equal(list.status, 200, JSON.stringify(list.body));
  const mine = list.body.pending.filter((p) => p.mobile === NEW); assert.equal(mine.length, 1, 'one request for the number'); assert.equal(mine[0].business, 'Nair Dental Care'); assert.equal(mine[0].email, 'meera@nair-dental.example.test');
  const dup = await prisma.user.create({ data: { name: 'Taken', email: 'meera@nair-dental.example.test', passwordHash: 'x', role: 'EMPLOYEE', status: 'Active' } }); // the email got a login meanwhile
  const clash = await call('POST', `/api/portal/logins/phone-signups/${mine[0].id}/approve`, {}); assert.equal(clash.status, 409); assert.equal(await prisma.client.count(), c0, 'a refused approval leaves no empty company record');
  await prisma.user.delete({ where: { id: dup.id } });
  const appr = await call('POST', `/api/portal/logins/phone-signups/${mine[0].id}/approve`, {}); assert.equal(appr.status, 201, JSON.stringify(appr.body));
  const made = await prisma.client.findFirst({ where: { name: 'Nair Dental Care', marketingOnly: true } });
  assert.ok(made && made.contactPhone === NEW && made.contactEmail === 'meera@nair-dental.example.test', 'the AI Marketing-only company record, the number is its contact number');
  const login = await prisma.user.findFirst({ where: { clientId: made.id } });
  assert.ok(login && login.role === 'CLIENT' && /CREATIVE|MARKETING/.test(String(login.portalPerms || login.portalType)), 'a "Social posts" client login');
  const twice = await call('POST', `/api/portal/logins/phone-signups/${mine[0].id}/approve`, {}); assert.equal(twice.status, 409);
  console.log('PASS Admin approves: the company record (marketing only, the number as its contact) and the "Social posts" login are made once; a taken email is refused with nothing left behind; others are refused');

  tick(61); assert.equal((await send(NEW)).status, 200);
  const inNow = await verify(NEW, lastCode()); assert.equal(inNow.status, 200, JSON.stringify(inNow.body)); assert.ok(inNow.body.token); assert.equal(inNow.body.user.email, 'meera@nair-dental.example.test');
  console.log('PASS after approval the same number and a code sign in');

  // decline
  clock += 2 * 3600e3; const NO = '9456789012';
  tick(61); await send(NO); const sv2 = await verify(NO, lastCode()); await signup({ ticket: sv2.body.ticket, name: 'Ravi Test', business: 'Ravi Shop', email: 'ravi@ravi-shop.example.test' });
  const l2 = await call('GET', '/api/portal/logins/phone-signups'); const rr = l2.body.pending.find((p) => p.mobile === NO);
  const dec = await call('POST', `/api/portal/logins/phone-signups/${rr.id}/decline`, { note: 'Not our client' }); assert.equal(dec.status, 200);
  tick(61); await send(NO); const after = await verify(NO, lastCode()); assert.equal(after.body.state, 'declined'); assert.ok(!after.body.token);
  assert.equal(await prisma.user.count({ where: { email: 'ravi@ravi-shop.example.test' } }), 0, 'nothing made for a declined sign-up');
  console.log('PASS Admin declines: nothing is made, the number is told TeamLink could not open a login');

  // ---- the same with an EMAIL, and choosing a password right after the code ----
  clock += 2 * 3600e3;
  const OWNER_MAIL = 'owner@phone-clinic.example.test';
  tick(61); const es = await send(OWNER_MAIL); assert.equal(es.status, 200, JSON.stringify(es.body)); assert.equal(es.body.kind, 'email'); assert.equal(es.body.sentVia, 'Email');
  assert.ok(!JSON.stringify(es.body).includes('owner@'), 'the answer shows the email masked'); assert.equal(sent[sent.length - 1].kind, 'email');
  tick(61); const ghostMail = await send('nobody-here@phone-test.example.test'); assert.equal(ghostMail.status, 200, 'an unknown email gets the same answer'); assert.deepEqual(Object.keys(ghostMail.body).sort(), Object.keys(es.body).sort());
  const ev = await verify(OWNER_MAIL.toUpperCase(), sent[sent.length - 2].code); assert.equal(ev.status, 200, JSON.stringify(ev.body)); assert.ok(ev.body.token, 'signed in by email + code (typed in capitals)');
  assert.equal(ev.body.user.email, OWNER_MAIL); assert.equal(ev.body.passwordNotSet, true, 'never chose a password: the page offers to');
  console.log('PASS email + code: a login signs in with its own email (same answer for an unknown email); a login with no password of its own is told so');

  const asOwner = { id: owner.id, name: 'Dr Rao', role: 'CLIENT', atsRole: 'CLIENT', clientId: co.id, products: { ats: true } };
  const PW = '/api/auth/phone/password'; const GOOD = 'Clinic#Garden2026!';
  who = { ...asOwner, id: second.id }; assert.equal((await call('POST', PW, { newPassword: GOOD, confirmPassword: GOOD })).status, 403, 'a login that did not just come in by a code cannot use this step');
  who = asOwner;
  assert.equal((await call('POST', PW, { newPassword: 'abc', confirmPassword: 'abc' })).status, 400, 'a weak password is refused');
  assert.equal((await call('POST', PW, { newPassword: GOOD, confirmPassword: GOOD + 'x' })).status, 400, 'two different passwords are refused');
  const okPw = await call('POST', PW, { newPassword: GOOD, confirmPassword: GOOD }); assert.equal(okPw.status, 200, JSON.stringify(okPw.body)); assert.ok(okPw.body.token, 'a fresh session token');
  const bcrypt = require('bcryptjs'); const afterPw = await prisma.user.findUnique({ where: { id: owner.id } });
  assert.ok(await bcrypt.compare(GOOD, afterPw.passwordHash) && afterPw.passwordChangedAt, 'the password is saved');
  assert.equal((await call('POST', PW, { newPassword: GOOD + '2', confirmPassword: GOOD + '2' })).status, 403, 'once per code sign-in');
  who = admin;
  const withPw = await call('POST', '/api/auth/login', { email: OWNER_MAIL, password: GOOD }); assert.equal(withPw.status, 200, JSON.stringify(withPw.body)); assert.ok(withPw.body.token, 'then the email and the new password sign in as always');
  tick(61); await send(OWNER_MAIL); const ev2 = await verify(OWNER_MAIL, lastCode()); assert.equal(ev2.body.passwordNotSet, false, 'not asked again once a password is chosen');
  console.log('PASS choose a password after a code: only right after a code sign-in and once, strength and match checked, then the email + password sign in works and the page does not ask again');

  const STAFF = 'staff-person@phone-test.example.test';
  await prisma.user.create({ data: { name: 'Staff Person', email: STAFF, passwordHash: 'x', role: 'EMPLOYEE', status: 'Active' } });
  tick(61); await send(STAFF); const sv3 = await verify(STAFF, lastCode()); assert.ok(!sv3.body.token, 'a staff email never signs in this way'); assert.equal(sv3.body.state, 'new');
  assert.equal((await signup({ ticket: sv3.body.ticket, name: 'Staff Person', business: 'Some Shop' })).status, 409, 'and cannot sign up with it either');
  console.log('PASS a staff email never signs in or signs up through this page');

  const NEWMAIL = 'kiran@kiran-studio.example.test';
  tick(61); assert.equal((await send(NEWMAIL)).status, 200);
  const nv = await verify(NEWMAIL, lastCode()); assert.equal(nv.status, 200); assert.equal(nv.body.state, 'new'); assert.equal(nv.body.kind, 'email'); assert.ok(nv.body.ticket && !nv.body.token);
  assert.equal((await signup({ ticket: nv.body.ticket, name: 'Kiran Rao', business: 'Kiran Studio', mobile: '12345' })).status, 400, 'a mobile number that is not one is refused');
  const kReq = await signup({ ticket: nv.body.ticket, name: 'Kiran Rao', business: 'Kiran Studio', mobile: '' }); assert.equal(kReq.status, 200, JSON.stringify(kReq.body)); assert.equal(kReq.body.waiting, true);
  const kList = await call('GET', '/api/portal/logins/phone-signups'); const kRow = kList.body.pending.find((p) => p.email === NEWMAIL);
  assert.ok(kRow && kRow.mobile === '' && kRow.verifiedBy === 'email', JSON.stringify(kList.body.pending));
  tick(61); await send(NEWMAIL); assert.equal((await verify(NEWMAIL, lastCode())).body.state, 'waiting', 'still waiting for TeamLink');
  const kAppr = await call('POST', `/api/portal/logins/phone-signups/${kRow.id}/approve`, {}); assert.equal(kAppr.status, 201, JSON.stringify(kAppr.body));
  const kCo = await prisma.client.findFirst({ where: { name: 'Kiran Studio', marketingOnly: true } }); assert.ok(kCo && kCo.contactPhone === null && kCo.contactEmail === NEWMAIL, 'a company with no mobile number yet');
  tick(61); await send(NEWMAIL); const kIn = await verify(NEWMAIL, lastCode()); assert.equal(kIn.status, 200, JSON.stringify(kIn.body)); assert.ok(kIn.body.token); assert.equal(kIn.body.passwordNotSet, true);
  console.log('PASS new client with an EMAIL: code, then name + business (mobile optional), waits, Admin approves, and the email + code signs in (asked to choose a password)');

  tick(61); sendOk = false; const mailFail = await send('someone@phone-test.example.test'); assert.equal(mailFail.status, 500); sendOk = true;
  console.log('PASS when an email code cannot be sent the page is told so');

  // ---- a delivery that fails leaves no working code ----
  clock += 2 * 3600e3; sendOk = false; tick(61);
  const failed = await send('9567890123'); assert.equal(failed.status, 500); assert.match(failed.body.error, /email and password/);
  sendOk = true; const left = await verify('9567890123', sent[sent.length - 1].code); assert.equal(left.status, 400, 'the code of a failed delivery is dead');
  console.log('PASS when no code can be delivered the page is told so (and sent to its email sign-in); that code is dead');

  // ---- the audit trail never holds a code ----
  const rows = await prisma.auditLog.findMany({ where: { OR: [{ action: { startsWith: 'Client code' } }, { action: { startsWith: 'Signed in with a code' } }] }, select: { action: true, toValue: true, reason: true } });
  assert.ok(rows.length > 5, 'the steps are audited');
  const blob = JSON.stringify(rows); for (const s of sent) assert.ok(!blob.includes(`"${s.code}"`) && !new RegExp(`\\b${s.code}\\b`).test(blob.replace(/\d{10,}/g, '')), 'no code in the audit');
  assert.ok(!blob.includes('9876543210') && !blob.includes('owner@'), 'only the masked number / email is audited');
  console.log('PASS audit: code sent / wrong / used / refused are written with the masked number, never the code');

  // ---- the SMS template of this code is its own ----
  const G = require('../src/utils/smsGateway'); const cat = require('../src/utils/adminCatalog');
  assert.equal(G.otpText({ clientOtpText: 'Use {code} to sign in to TeamLink. Valid {minutes} min.', otpText: 'Employee {code}' }, '123456', 10, 'fb', 'clientOtpText'), 'Use 123456 to sign in to TeamLink. Valid 10 min.');
  assert.equal(G.otpText({ otpText: 'Employee {code}' }, '123456', 10, 'fb', 'clientOtpText'), 'fb', 'without its own text the employee sentence is never borrowed');
  assert.ok(JSON.stringify(cat).includes('Client sign-in code'), 'the Integrations form has the two new fields');
  console.log('PASS SMS: the client sign-in code has its own DLT template id and text (Integrations > SMS Gateway); the employee code\'s is never borrowed');

  server.close(); console.log('ALL PASS'); process.exit(0);
})().catch((e) => { console.error(e); if (server) server.close(); process.exit(1); });

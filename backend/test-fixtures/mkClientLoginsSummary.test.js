// AI Marketing > Client plans > "Client logins" box (routes/portalLogins.js, GET /api/portal/logins/marketing-plans/logins): the counts and one row per client, read only, the Admin only.
//   node backend/test-fixtures/mkClientLoginsSummary.test.js     (runs on a throw-away copy of prisma/sandbox.db and a local server; nothing real is touched, nothing is sent)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mk-logins-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const express = require('express');
const prisma = require('../src/db');
const CS = require('../src/marketing/clientServices');

const admin = { id: 'u-admin', name: 'Test Admin', role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN', products: { ats: true } }; // products: as the signed-in login carries them (middleware/auth.js)
const stranger = { id: 'u-stranger', name: 'Other Team', role: 'EMPLOYEE', atsRole: 'RECRUITER', department: 'No Such Department', products: { ats: true } };
const DAY = 864e5;
const isoDay = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
let server;

(async () => {
  const real = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, select: { id: true } }); if (real) admin.id = real.id;
  const auth = require('../src/middleware/auth'); let who = admin; auth.requireAuth = (req, _res, next) => { req.user = who; next(); };
  const app = express(); app.use(express.json()); app.use('/api/portal/logins', require('../src/routes/portalLogins'));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  const URL = `http://127.0.0.1:${server.address().port}/api/portal/logins/marketing-plans/logins`;
  const read = async () => { const r = await fetch(URL); return { status: r.status, body: await r.json() }; };

  const before = await read(); assert.equal(before.status, 200, JSON.stringify(before.body)); const b0 = before.body.counts;

  // three clients on a plan: one with three logins (signed in, invite waiting, invite link expired) and an old plan of the same name, one with no login, one ended with a switched-off login
  const now = Date.now();
  const a = (await CS.createPlan(admin, { clientName: 'Logins Test Clinic', plan: 'growth', months: 6, startDate: isoDay(now) })).plan;
  const aOld = (await CS.createPlan(admin, { clientName: 'logins test clinic ', plan: 'basic', months: 1, startDate: isoDay(now - 400 * DAY) })).plan; // a renewal: the same name, past its end date
  const b = (await CS.createPlan(admin, { clientName: 'Second Test Shop', plan: 'basic', months: 3, startDate: isoDay(now) })).plan;
  const c = (await CS.createPlan(admin, { clientName: 'Ended Test Co', plan: 'premium', months: 1, startDate: isoDay(now - 60 * DAY) })).plan;
  assert.ok(a && aOld && b && c, 'plans made');
  assert.ok(!(await CS.updatePlan(admin, c.id, { status: 'ended' })).error, 'plan ended');
  const coA = await prisma.client.create({ data: { name: 'Logins Test Clinic', marketingOnly: true, agreementStatus: 'DRAFT' } });
  const coC = await prisma.client.create({ data: { name: 'Ended Test Co', marketingOnly: true, agreementStatus: 'DRAFT' } });
  const user = (data) => prisma.user.create({ data: { passwordHash: 'x', role: 'CLIENT', atsRole: 'CLIENT', portalType: 'MARKETING', ...data } });
  const signedIn = new Date(now - 2 * DAY);
  await user({ name: 'Signed In Person', email: 'logins-a1@example.test', clientId: coA.id, lastLoginAt: signedIn, passwordChangedAt: new Date(now - 3 * DAY) });
  await user({ name: 'Waiting Person', email: 'logins-a2@example.test', clientId: coA.id, setPasswordTokenHash: 'secret-hash-1', setPasswordExpiresAt: new Date(now + 2 * DAY) });
  await user({ name: 'Expired Person', email: 'logins-a3@example.test', clientId: coA.id, setPasswordTokenHash: 'secret-hash-2', setPasswordExpiresAt: new Date(now - DAY) });
  await user({ name: 'Off Person', email: 'logins-c1@example.test', clientId: coC.id, status: 'Disabled', lastLoginAt: new Date(now - 30 * DAY) });

  const tables = async () => [await prisma.user.count(), await prisma.client.count(), await prisma.auditLog.count()];
  const t0 = await tables();
  const { status, body } = await read();
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(await tables(), t0, 'reading changes nothing: no login, company record or audit line is made');
  const raw = JSON.stringify(body); assert.ok(!raw.includes('secret-hash') && !raw.includes('passwordHash') && !raw.includes('setPassword'), 'no password or invite secret is sent');

  // the counts: what was added on top of the sandbox's own plans
  const d = Object.fromEntries(Object.keys(body.counts).map((k) => [k, body.counts[k] - b0[k]]));
  assert.deepEqual(d, { clients: 3, running: 2, withLogin: 1, signedIn: 1, waiting: 1, expired: 1, off: 1 }, JSON.stringify({ before: b0, after: body.counts }));
  console.log('PASS counts: clients on a plan, running, with a login, signed in, waiting, link expired, switched off');

  // one row per client: a renewal of the same name is one client, shown by its running plan
  const mine = body.rows.filter((r) => /^(logins test clinic|second test shop|ended test co)$/i.test(String(r.clientName).trim()));
  assert.equal(mine.length, 3, JSON.stringify(mine));
  const rA = mine.find((r) => /logins test clinic/i.test(r.clientName)); const rB = mine.find((r) => r.clientName === 'Second Test Shop'); const rC = mine.find((r) => r.clientName === 'Ended Test Co');
  assert.deepEqual([rA.planId, rA.renewal, rA.hidden, rA.lastLoginAt && new Date(rA.lastLoginAt).getTime()], [a.id, 'running', false, signedIn.getTime()]);
  assert.deepEqual(rA.logins.map((l) => [l.name, l.state.key, l.off]).sort(), [['Expired Person', 'expired', false], ['Signed In Person', 'active', false], ['Waiting Person', 'invited', false]]);
  assert.deepEqual(Object.keys(rA.logins[0]).sort(), ['email', 'id', 'lastLoginAt', 'name', 'off', 'state'], 'only what the box shows');
  assert.deepEqual([rB.planId, rB.renewal, rB.logins.length, rB.lastLoginAt, rB.hidden], [b.id, 'running', 0, null, false]);
  assert.deepEqual([rC.planId, rC.renewal, rC.logins.map((l) => [l.state.key, l.off])], [c.id, 'ended', [['off', true]]]);
  console.log('PASS rows: one row per client (a renewal counted once, shown by its running plan), each login with its state, last sign-in, no login, switched off');

  // only the Admin
  who = stranger; const no = await read(); assert.equal(no.status, 403, JSON.stringify(no.body));
  who = admin;
  console.log('PASS another login without the Admin right is refused (the box is not shown)');

  server.close(); console.log('ALL PASS'); process.exit(0);
})().catch((e) => { console.error(e); if (server) server.close(); process.exit(1); });

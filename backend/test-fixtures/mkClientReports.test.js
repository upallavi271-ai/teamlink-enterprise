// AI Marketing > Client plans > Monthly report > "Share with client" and the client login's Reports (marketing/monthlyReport.js shareWithClient, stopSharing, forClientLogin, oneForClientLogin;
// routes/omniGsMarketing.js /services/plans/:id/report/share; routes/portalPosts.js /reports): only a saved month the team shared, a copy without the team's note, staff names or the price,
// own company only (never from the address; two companies with one name see nothing), "Share again" replaces it, "Stop sharing" takes it back.
//   node backend/test-fixtures/mkClientReports.test.js     (a throw-away copy of prisma/sandbox.db; the client's bell is a stand-in: nothing is sent)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mk-reports-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const express = require('express');
const prisma = require('../src/db');
const S = require('../src/outreach/store');
const CS = require('../src/marketing/clientServices');
const R = require('../src/marketing/monthlyReport');
const bells = []; require('../src/utils/notify').notifyUsers = async (ids, msg) => { bells.push({ ids: [...ids], ...msg }); return ids.length; };
const admin = { id: 'u-admin', name: 'Reportstaff Admin', role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN' };

(async () => {
  const real = await prisma.user.findFirst({ select: { id: true } }); if (real) admin.id = real.id; // a real id keeps the audit log quiet
  await prisma.$executeRawUnsafe('ALTER TABLE "Client" ADD COLUMN "marketingOnly" BOOLEAN NOT NULL DEFAULT false').catch(() => {}); // as migration 20261125160000 does on live (an older copy lacks it)
  const stamp = Date.now().toString(36); const month = '2026-11';
  const coA = await prisma.client.create({ data: { name: `Report Clinic ${stamp}` } });
  const coB = await prisma.client.create({ data: { name: `Report Other ${stamp}` } });
  const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: false, accountsAccess: false, atsAccess: true, status: 'Active' };
  const mk = (tag, extra) => prisma.user.create({ data: { ...base, name: `Report ${tag} ${stamp}`, email: `rp-${tag}-${stamp}@example.test`, username: `rp-${tag}-${stamp}@example.test`, ...extra } });
  const cliA = await mk('a', { role: 'CLIENT', atsRole: 'CLIENT', clientId: coA.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const cliB = await mk('b', { role: 'CLIENT', atsRole: 'CLIENT', clientId: coB.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const plan = (await CS.createPlan(admin, { clientName: coA.name, plan: 'premium', months: 3, startDate: '2026-11-01', notes: `Internal plan note ${stamp}` })).plan; assert.ok(plan && plan.id);
  const planB = (await CS.createPlan(admin, { clientName: coB.name, plan: 'basic', months: 1, startDate: '2026-11-01' })).plan;
  const price = (await CS.getPlan(admin, plan.id, month)).plan.pricePaid;
  const NOTE = `Team note ${stamp}: discount talk, call back on Friday`;

  // 1. nothing to share before the month is saved; then share
  let r = await R.build(admin, plan.id, month); assert.equal(r.shared, null);
  r = await R.shareWithClient(admin, plan.id, { month }); assert.deepEqual([r.status, r.error], [409, 'Save the report first.']);
  assert.equal(S.num((await S.q('SELECT COUNT(*) AS n FROM "OmniMkSharedReport" WHERE planId = ?', plan.id))[0].n), 0);
  r = await R.save(admin, plan.id, { month, metrics: { social: { reach: '4321' }, gbp: { calls: '17' } }, notes: NOTE }); assert.ok(r.saved && r.shared === null && r.report.html.includes(NOTE), 'the team\'s own page keeps its note');
  r = await R.shareWithClient(admin, plan.id, { month }); assert.ok(r.shared && r.shared.at && r.shared.changed === false && r.saved, JSON.stringify(r).slice(0, 200)); assert.equal(r.clientHtml, undefined, 'the copy is not sent back to the staff screen');
  assert.deepEqual((await R.build(admin, plan.id, month)).shared.changed, false);
  assert.equal(bells.length, 1); assert.deepEqual([bells[0].ids, bells[0].open, bells[0].title], [[cliA.id], '/client-reports', 'November 2026 report'], 'a bell for the client login only');
  assert.ok(await prisma.auditLog.count({ where: { action: 'Omni-Channel AI Marketing: monthly report shared with the client', toValue: `${coA.name}: ${month}` } }) >= 1);
  console.log('PASS share: refused until the month is saved; shared copy kept; the client login gets a bell; audit line');

  // 2. what the client gets: the report without the team's note, staff names, price or the team's to-do words
  let list = await R.forClientLogin(coA); assert.equal(list.company, coA.name); assert.equal(list.items.length, 1);
  assert.deepEqual(Object.keys(list.items[0]).sort(), ['id', 'month', 'monthWords', 'sharedAt']); assert.deepEqual([list.items[0].month, list.items[0].monthWords], [month, 'November 2026']);
  let one = await R.oneForClientLogin(coA, list.items[0].id); const h = one.html;
  assert.ok(h.includes(coA.name) && h.includes('November 2026') && h.includes('4,321') && h.includes('17'), 'the numbers the team saved');
  assert.ok(!h.includes(NOTE) && !/Note from the team/.test(h), 'no team note'); assert.ok(!h.includes(admin.name) && !h.includes(`Internal plan note ${stamp}`), 'no staff name, no plan note');
  if (price) assert.ok(!h.includes(Number(price).toLocaleString('en-IN')) && !h.includes(`>${price}<`), 'no price'); assert.ok(!/Run the profile audit/.test(h), 'no to-do words for the team');
  assert.ok(!/<script/i.test(h), 'a plain page');
  console.log('PASS the copy: the saved numbers; no team note, staff name, plan note, price or team to-do words');

  // 3. own company only
  assert.deepEqual((await R.forClientLogin(coB)).items, [], 'another company sees nothing');
  assert.deepEqual([(await R.oneForClientLogin(coB, one.id)).status, (await R.oneForClientLogin(coA, 'nope')).status], [404, 404]);
  const twin = await prisma.client.create({ data: { name: `  report clinic ${stamp} ` } });
  assert.deepEqual([(await R.forClientLogin(coA)).items, (await R.forClientLogin(twin)).items, (await R.oneForClientLogin(coA, one.id)).status], [[], [], 404], 'two companies with one name: nothing for either');
  await prisma.client.delete({ where: { id: twin.id } }); assert.equal((await R.forClientLogin(coA)).items.length, 1);
  console.log('PASS own company: another company and a same-name company see nothing');

  // 3b. the live case (8 Dec): an ATS client and the AI Marketing-only record (where the client login is given, routes/portalLogins.js) carry one name: the AI Marketing record's login sees it
  const twinName = `Report Twin ${stamp}`;
  const ats = await prisma.client.create({ data: { name: twinName.toLowerCase() } }); // the ATS client, made first
  const mkOnly = async (name, dept = null) => { const c = await prisma.client.create({ data: { name } }); await prisma.$executeRawUnsafe('UPDATE "Client" SET "marketingOnly" = 1, "ownerDepartment" = ? WHERE id = ?', dept, c.id); return c; }; // raw: the shared test node_modules may hold an older Prisma client
  const mkt = await mkOnly(twinName); const later = await mkOnly(` ${twinName} `);
  const cliM = await mk('m', { role: 'CLIENT', atsRole: 'CLIENT', clientId: mkt.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const cliAts = await mk('t', { role: 'CLIENT', atsRole: 'CLIENT', clientId: ats.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const planT = (await CS.createPlan(admin, { clientName: twinName, plan: 'growth', months: 6, startDate: '2026-11-01' })).plan;
  await R.save(admin, planT.id, { month, metrics: { gbp: { calls: '42' } } }); const before = bells.length;
  r = await R.shareWithClient(admin, planT.id, { month }); assert.ok(r.shared);
  assert.deepEqual(bells.slice(before).map((b) => b.ids), [[cliM.id]], 'the bell goes to the AI Marketing record\'s login only, not the ATS client\'s');
  const tl = await R.forClientLogin(mkt); assert.equal(tl.items.length, 1, 'the login on the AI Marketing record sees it');
  assert.ok((await R.oneForClientLogin(mkt, tl.items[0].id)).html.includes('42'));
  assert.deepEqual([(await R.forClientLogin(ats)).items, (await R.forClientLogin(later)).items], [[], []], 'the ATS client and a newer AI Marketing record of the same name see nothing');
  assert.equal((await R.oneForClientLogin(ats, tl.items[0].id)).status, 404); assert.ok(cliAts.id);
  const Phone = require('../src/marketing/clientPhone');
  assert.deepEqual([(await Phone.companyForName(`  ${twinName.toUpperCase()} `)).id, await Phone.companyForName(''), await Phone.companyForName(`Nobody ${stamp}`)], [mkt.id, null, null]);
  console.log('PASS one name on an ATS client and the AI Marketing record: the AI Marketing record\'s login sees it and gets the bell; the ATS client and a newer record do not');

  // 3c. the live case (8 Dec, 2nd): "Client login" makes one AI Marketing record a department (ownerDepartment = the plan's), so an older record of the same name can be another department's
  const deptName = `Report Dept ${stamp}`;
  const eduRec = await mkOnly(deptName, 'Education'); const medRec = await mkOnly(deptName, 'Medical'); // Education's is the older one
  const cliMed = await mk('med', { role: 'CLIENT', atsRole: 'CLIENT', clientId: medRec.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const cliEdu = await mk('edu', { role: 'CLIENT', atsRole: 'CLIENT', clientId: eduRec.id, portalPerms: 'CREATIVE', portalType: 'MARKETING' });
  const planMed = (await CS.createPlan(admin, { clientName: deptName, plan: 'growth', months: 6, startDate: '2026-11-01', department: 'Medical' })).plan; assert.equal(planMed.department, 'Medical');
  await R.save(admin, planMed.id, { month, metrics: { gbp: { calls: '73' } } }); let b0 = bells.length;
  r = await R.shareWithClient(admin, planMed.id, { month }); assert.ok(r.shared);
  assert.deepEqual(bells.slice(b0).map((b) => b.ids), [[cliMed.id]], 'the bell goes to the Medical record\'s login, not the older Education one');
  const med = await R.forClientLogin(medRec); assert.equal(med.items.length, 1, 'the Medical login sees the Medical plan\'s report'); assert.ok((await R.oneForClientLogin(medRec, med.items[0].id)).html.includes('73'));
  assert.deepEqual((await R.forClientLogin(eduRec)).items, [], 'the Education record of the same name does not'); assert.equal((await R.oneForClientLogin(eduRec, med.items[0].id)).status, 404);
  const planEdu = (await CS.createPlan(admin, { clientName: deptName, plan: 'basic', months: 1, startDate: '2026-11-01', department: 'Education' })).plan;
  await R.save(admin, planEdu.id, { month, metrics: {} }); b0 = bells.length; await R.shareWithClient(admin, planEdu.id, { month });
  assert.deepEqual(bells.slice(b0).map((b) => b.ids), [[cliEdu.id]]);
  assert.deepEqual([(await R.forClientLogin(eduRec)).items.length, (await R.forClientLogin(medRec)).items.length], [1, 1], 'each department\'s login sees its own plan\'s report only');
  const noDeptName = `Report NoDept ${stamp}`; const noDept = await mkOnly(noDeptName); // a record with no department and a plan of a department with no record of its own
  const planIt = (await CS.createPlan(admin, { clientName: noDeptName, plan: 'basic', months: 1, startDate: '2026-11-01', department: 'IT' })).plan;
  await R.save(admin, planIt.id, { month, metrics: {} }); await R.shareWithClient(admin, planIt.id, { month }); assert.equal((await R.forClientLogin(noDept)).items.length, 1, 'no record in the plan\'s department: the one with no department');
  const Ph = require('../src/marketing/clientPhone');
  assert.deepEqual([await Ph.recordForPlan(deptName, 'medical '), await Ph.recordForPlan(deptName, 'Education'), await Ph.recordForPlan(deptName, 'IT'), await Ph.recordForPlan('', 'Medical')], [medRec.id, eduRec.id, null, null], 'a department with no record and no record without a department: nobody');
  console.log('PASS one name in two departments: each department\'s login sees its own plan\'s report and gets the bell; a record with no department stands in for a department without one');

  // 4. saved again -> "changed since"; Share again replaces the copy
  await R.save(admin, plan.id, { month, metrics: { social: { reach: '5555' } }, notes: NOTE });
  r = await R.build(admin, plan.id, month); assert.equal(r.shared.changed, true, 'changed after sharing');
  assert.ok((await R.oneForClientLogin(coA, one.id)).html.includes('4,321'), 'the client still has the shared copy, not the unshared numbers');
  r = await R.shareWithClient(admin, plan.id, { month }); assert.equal(r.shared.changed, false);
  list = await R.forClientLogin(coA); assert.equal(list.items.length, 1, 'one copy per month');
  one = await R.oneForClientLogin(coA, list.items[0].id); assert.ok(one.html.includes('5,555') && !one.html.includes('4,321'));
  await R.save(admin, planB.id, { month, metrics: {} }); await R.shareWithClient(admin, planB.id, { month });
  assert.equal((await R.forClientLogin(coA)).items.length, 1); assert.equal((await R.forClientLogin(coB)).items.length, 1);
  console.log('PASS share again: "changed since" after a new save, the client keeps the old copy until shared again, then one new copy');

  // 5. stop sharing; wrong input
  r = await R.stopSharing(admin, plan.id, { month }); assert.equal(r.shared, null); assert.deepEqual((await R.forClientLogin(coA)).items, []); assert.equal((await R.oneForClientLogin(coA, one.id)).status, 404);
  assert.ok(await prisma.auditLog.count({ where: { action: 'Omni-Channel AI Marketing: monthly report no longer shared', toValue: `${coA.name}: ${month}` } }) >= 1);
  r = await R.stopSharing(admin, plan.id, { month }); assert.equal(r.shared, null, 'again: no error');
  assert.equal((await R.shareWithClient(admin, plan.id, { month: '2026-13' })).status, 400); assert.equal((await R.stopSharing(admin, plan.id, {})).status, 400);
  assert.ok((await R.shareWithClient(admin, 'no-such-plan', { month })).error);
  console.log('PASS stop sharing: gone from the client at once, audit line; a wrong month or plan is refused');

  // 6. the routes: staff share / stop; the client's list and page with the creative tick, own company from the login
  const auth = require('../src/middleware/auth'); let who = null; auth.requireAuth = (req, _res, next) => { req.user = who; next(); };
  const app = express(); app.use(express.json());
  app.use('/m', (req, _res, next) => { req.user = admin; next(); }, require('../src/routes/omniGsMarketing'));
  app.use('/p', require('../src/routes/portalPosts'));
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); }); const B = `http://127.0.0.1:${srv.address().port}`;
  let rr = await fetch(`${B}/m/services/plans/${plan.id}/report/share`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ month }) }); let jj = await rr.json();
  assert.equal(rr.status, 200, JSON.stringify(jj).slice(0, 200)); assert.ok(jj.shared);
  who = { id: cliA.id, role: 'CLIENT', clientId: coA.id, portalPerms: 'CREATIVE' };
  rr = await fetch(`${B}/p/reports`); jj = await rr.json(); assert.equal(rr.status, 200, JSON.stringify(jj)); assert.equal(rr.headers.get('cache-control'), 'no-store'); assert.equal(jj.items.length, 1);
  const rid = jj.items[0].id; rr = await fetch(`${B}/p/reports/${rid}`); jj = await rr.json(); assert.equal(rr.status, 200); assert.ok(jj.html.includes('5,555') && jj.monthWords === 'November 2026');
  who = { id: cliB.id, role: 'CLIENT', clientId: coB.id, portalPerms: 'CREATIVE' };
  assert.equal((await fetch(`${B}/p/reports/${rid}`)).status, 404, 'another company cannot open it by its number');
  jj = await (await fetch(`${B}/p/reports?clientId=${coA.id}&company=${encodeURIComponent(coA.name)}`)).json(); assert.ok(jj.items.every((x) => x.id !== rid), 'the address cannot ask for another company');
  who = { id: 'u-x', role: 'CLIENT', clientId: coA.id, portalPerms: 'INVOICES' }; assert.equal((await fetch(`${B}/p/reports`)).status, 403, 'without the creative tick');
  who = admin; assert.equal((await fetch(`${B}/p/reports`)).status, 403, 'staff use their own screen');
  rr = await fetch(`${B}/m/services/plans/${plan.id}/report/share?month=${month}`, { method: 'DELETE' }); jj = await rr.json(); assert.equal(rr.status, 200); assert.equal(jj.shared, null);
  who = { id: cliA.id, role: 'CLIENT', clientId: coA.id, portalPerms: 'CREATIVE' }; assert.deepEqual((await (await fetch(`${B}/p/reports`)).json()).items, []);
  srv.close();
  console.log('PASS routes: staff share and stop; the client reads its own list and page (no-store); another company, no creative tick, staff: refused');

  // 7. the screens are wired
  const F = path.join(BACK, '..', 'frontend', 'src'); const rd = (p) => fs.readFileSync(path.join(F, p), 'utf8');
  assert.ok(/path="client-reports" element={<ClientOnly><ClientReports \/><\/ClientOnly>}/.test(rd('App.jsx')) && /'\/client-reports', 'Reports'/.test(rd('nav.js')) && /to: '\/client-reports', label: 'Reports'/.test(rd('components/ClientTabBar.jsx')));
  assert.ok(/repeat\(5,/.test(rd('components/clientTabBar.css')) && /Share with client/.test(rd('components/omni/pages/MkServicesPage.jsx')) && /report\/share/.test(rd('components/omni/pages/MkServicesPage.jsx')));
  console.log('PASS wiring: route, menu, phone tab, staff button');
  console.log('client reports tests: all passed');
  await prisma.$disconnect(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

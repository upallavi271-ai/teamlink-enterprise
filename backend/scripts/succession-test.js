#!/usr/bin/env node
// ---------------------------------------------------------------------------
// SUCCESSION PLANNING - routes/succession.js and utils/succession.js, tested through the real API (sign-in and access included). It starts its
// own API on a spare port, plants a few ZZ-SU people in the SANDBOX database and removes everything it made. It refuses to run outside the
// test sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/succession-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require */
const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
if (!truthy(process.env.TEST_MODE) && !truthy(process.env.TEAMLINK_SANDBOX)) {
  console.error('Refusing to run: this test writes to the database. Run it with TEST_MODE=1 against the sandbox.');
  process.exit(2);
}
const bcrypt = require('bcryptjs');
const prisma = require('../src/db');
const S = require('../src/utils/succession');

const PORT = Number(process.env.SUCCESSION_TEST_PORT) || 4092;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const today = ymd(now);
const PASS = `Zz-${stamp}-${Math.random().toString(36).slice(2)}!9A`;
const made = { employees: [], users: [] };
let passed = 0;
let server = null;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

async function cleanup() {
  const del = async (fn) => { try { await fn(); } catch { /* already gone */ } };
  const eids = made.employees;
  const who = { startsWith: 'ZZ SU' };
  const roles = (await prisma.succRole.findMany({ where: { createdByName: who }, select: { id: true } }).catch(() => [])).map((r) => r.id);
  await del(() => prisma.succSuccessor.deleteMany({ where: { OR: [{ roleId: { in: roles } }, { employeeId: { in: eids } }] } }));
  await del(() => prisma.succRole.deleteMany({ where: { id: { in: roles } } }));
  await del(() => prisma.succPotential.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.succProgram.deleteMany({ where: { createdByName: who } }));
  await del(() => prisma.succFill.deleteMany({ where: { createdByName: who } }));
  await del(() => prisma.trainPlan.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.performanceReview.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.employee.deleteMany({ where: { id: { in: eids } } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } })); // eslint-disable-line no-await-in-loop
  }
  await del(() => prisma.appSetting.deleteMany({ where: { key: { in: ['succession.settings', 'succession.sent', 'succession.sweep'] } } }));
}

const tokens = {};
async function call(who, method, url, body) {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data };
}
const good = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
const refused = async (status, ...args) => { const r = await call(...args); assert.strictEqual(r.status, status, `${args[0]} ${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

(async () => {
  console.log('Succession planning');
  await prisma.appSetting.deleteMany({ where: { key: { in: ['succession.settings', 'succession.sent', 'succession.sweep'] } } });
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const person = async (key, role, extra = {}) => {
      const email = `zzsu-${key}-${stamp}@example.test`;
      const u = await prisma.user.create({ data: { name: `ZZ SU ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZS-${key}-${stamp}`, name: `ZZ SU ${key}`, email, department: 'ZZ SU Dept', designation: extra.designation || 'Executive', employmentStatus: 'Active', dateOfJoining: new Date(now - 400 * DAY) } });
      made.employees.push(e.id);
      return { u, e, email };
    };
    const P = {
      admin: await person('admin', 'ADMIN', { designation: 'Admin' }), hr: await person('hr', 'HR', { designation: 'HR' }), tl: await person('tl', 'TL', { designation: 'Team Lead' }),
      holder: await person('holder', 'EMPLOYEE', { designation: 'Department Head' }), s1: await person('s1', 'EMPLOYEE'), s2: await person('s2', 'EMPLOYEE'), s3: await person('s3', 'EMPLOYEE'),
      bk: await person('bk', 'EMPLOYEE'), im: await person('im', 'EMPLOYEE'), mgr: await person('mgr', 'MANAGER', { designation: 'Manager' }),
    };
    server = spawn(process.execPath, ['-r', 'dotenv/config', path.join(__dirname, '..', 'src', 'index.js')], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = ''; server.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    let up = false;
    for (let i = 0; i < 90 && !up; i += 1) { try { up = (await fetch(`${API}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await new Promise((r) => setTimeout(r, 700)); } } // eslint-disable-line no-await-in-loop
    assert.ok(up, `API did not start: ${errText}`);
    for (const key of ['admin', 'hr', 'tl', 's1']) {
      const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: P[key].email, password: PASS }) }); // eslint-disable-line no-await-in-loop
      const d = await r.json(); // eslint-disable-line no-await-in-loop
      assert.ok(d.token, `no sign-in for ${key}: ${r.status}`);
      tokens[key] = d.token;
    }
    const E = (k) => P[k].e.id; const ids = {};

    await t('confidential: only the Admin side opens it; HR without the chart right, a Team Lead and the people named here are refused', async () => {
      assert.ok((await good('admin', 'GET', '/succession/context')).hr);
      for (const who of ['hr', 'tl', 's1']) { await refused(403, who, 'GET', '/succession/context'); await refused(403, who, 'GET', '/succession/roles'); await refused(403, who, 'POST', '/succession/roles', { title: 'x' }); }
    });

    await t('suggestions from the chart: leaders who are not critical roles yet', async () => {
      const c = await good('admin', 'GET', '/succession/context');
      assert.ok(c.suggestions.some((s) => s.id === E('mgr') && s.level === 'Manager'), 'a Manager is suggested');
      assert.ok(!c.suggestions.some((s) => s.id === E('s1')), 'an ordinary employee is not');
    });

    await t('a critical role: needs a name, sane review months, a real holder; holder, interim and backups differ', async () => {
      await refused(400, 'admin', 'POST', '/succession/roles', { title: '' });
      await refused(400, 'admin', 'POST', '/succession/roles', { title: 'ZZ SU x', reviewEveryMonths: 99 });
      await refused(400, 'admin', 'POST', '/succession/roles', { title: 'ZZ SU x', holderEmployeeId: 'nobody' });
      await refused(400, 'admin', 'POST', '/succession/roles', { title: 'ZZ SU x', holderEmployeeId: E('holder'), interimEmployeeId: E('holder') });
      await refused(400, 'admin', 'POST', '/succession/roles', { title: 'ZZ SU x', holderEmployeeId: E('holder'), backupIds: [E('holder')] });
      const r = await good('admin', 'POST', '/succession/roles', { title: 'ZZ SU Head of Operations', holderEmployeeId: E('holder'), impact: 'High', risk: 'Medium', interimEmployeeId: E('im'), backupIds: [E('bk')], reviewEveryMonths: 6 });
      ids.role = r.id;
      await refused(409, 'admin', 'POST', '/succession/roles', { title: 'ZZ SU Head of Operations', holderEmployeeId: E('holder') });
      const row = (await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.find((x) => x.id === r.id);
      assert.deepStrictEqual([row.holder.name, row.interim.name, row.backups.length, row.coverage, row.noBackup, row.noInterim], ['ZZ SU holder', 'ZZ SU im', 1, 'No successor', false, false]);
      const gap = Math.round((Date.parse(`${row.nextReviewOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
      assert.ok(gap >= 180 && gap <= 186, `next review in about 6 months, not ${gap} days`);
      assert.ok(!(await good('admin', 'GET', '/succession/context')).suggestions.some((s) => s.id === E('holder')), 'a person who is a critical role holder is no longer suggested');
    });

    await t('successors: readiness, order, what is missing, preparation, the linked development plan; coverage follows readiness', async () => {
      const url = `/succession/roles/${ids.role}/successors`;
      await refused(400, 'admin', 'POST', url, { employeeId: 'nobody' });
      await refused(400, 'admin', 'POST', url, { employeeId: E('holder') });
      await refused(400, 'admin', 'POST', url, { employeeId: E('s1'), readyInMonths: 500 });
      await refused(400, 'admin', 'POST', url, { employeeId: E('s1'), trainPlanId: 'nope' });
      const plan = await prisma.trainPlan.create({ data: { employeeId: E('s1'), goal: 'ZZ SU grow into operations', actions: '[]', startOn: today } });
      const a1 = await good('admin', 'POST', url, { employeeId: E('s1'), readiness: 'Ready in 1-2 years', gaps: 'Needs budgeting experience', strengths: 'Knows the clients', trainPlanId: plan.id, prep: [{ text: 'Run the monthly review meeting', kind: 'Stretch task', dueOn: ymd(now + 30 * DAY) }, { text: 'Shadow the head for a quarter', kind: 'Mentoring' }] });
      ids.s1 = a1.id;
      await refused(409, 'admin', 'POST', url, { employeeId: E('s1') });
      let row = (await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.find((x) => x.id === ids.role);
      assert.deepStrictEqual([row.coverage, row.bestReadiness, row.successors[0].readyInMonths, row.successors[0].prep.length, row.successors[0].trainPlanId === plan.id], ['Needs preparation', 'Ready in 1-2 years', 18, 2, true]);
      const a2 = await good('admin', 'POST', url, { employeeId: E('s2'), readiness: 'Ready now', rank: 2 });
      ids.s2 = a2.id;
      row = (await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.find((x) => x.id === ids.role);
      assert.deepStrictEqual([row.coverage, row.bestReadiness], ['Covered', 'Ready now']);
      await refused(400, 'admin', 'PUT', `/succession/successors/${ids.s1}`, { action: 'prep', actionId: row.successors[0].prep[0].id, status: 'Maybe' });
      await good('admin', 'PUT', `/succession/successors/${ids.s1}`, { action: 'prep', actionId: row.successors[0].prep[0].id, status: 'Done' });
      await good('admin', 'PUT', `/succession/successors/${ids.s1}`, { readiness: 'Ready now', rank: 1 });
      const hist = (await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.find((x) => x.id === ids.role).successors.find((s) => s.id === ids.s1);
      assert.ok(hist.history.some((h) => /Readiness: Ready in 1-2 years to Ready now/.test(h.note || '')) && hist.prepOpen === 1);
      await good('admin', 'PUT', `/succession/successors/${ids.s1}`, { readiness: 'Ready in 1-2 years' });
      const s3 = await good('admin', 'POST', url, { employeeId: E('s3') });
      await good('admin', 'DELETE', `/succession/successors/${s3.id}`);
    });

    await t('a holder who is leaving or gone puts the role at high risk; the lists and filters say so', async () => {
      await prisma.employee.update({ where: { id: E('holder') }, data: { employmentStatus: 'Notice Period' } });
      let out = await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=leaving');
      const r = out.rows.find((x) => x.id === ids.role);
      assert.ok(r && r.holderLeaving && r.riskNow === 'High' && r.risk === 'Medium', 'risk shown as high while the holder serves notice');
      await prisma.employee.update({ where: { id: E('holder') }, data: { employmentStatus: 'Relieved' } });
      assert.ok((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=leaving')).rows.find((x) => x.id === ids.role).vacant, 'a relieved holder = vacant');
      await prisma.employee.update({ where: { id: E('holder') }, data: { employmentStatus: 'Active' } });
      out = await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=leaving');
      assert.strictEqual(out.rows.filter((x) => x.id === ids.role).length, 0);
      const second = await good('admin', 'POST', '/succession/roles', { title: 'ZZ SU Finance lead', holderEmployeeId: E('mgr'), reviewEveryMonths: 12 });
      ids.role2 = second.id;
      assert.strictEqual((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=gaps')).rows.some((x) => x.id === second.id), true, 'no successor = a gap');
      assert.strictEqual((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=nobackup')).rows.some((x) => x.id === second.id), true);
    });

    await t('review: a note is needed, it signs off and moves the next date; an overdue review shows', async () => {
      await refused(400, 'admin', 'POST', `/succession/roles/${ids.role}/review`, {});
      await prisma.succRole.update({ where: { id: ids.role }, data: { nextReviewOn: ymd(now - 10 * DAY) } });
      assert.ok((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=review')).rows.some((x) => x.id === ids.role && x.reviewOverdue));
      const rv = await good('admin', 'POST', `/succession/roles/${ids.role}/review`, { note: 'S2 is ready now; S1 needs budgeting' });
      assert.ok(rv.nextReviewOn > today);
      const row = (await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.find((x) => x.id === ids.role);
      assert.deepStrictEqual([row.lastReviewedOn, row.signedOffByName, row.reviewOverdue, row.successors.every((s) => s.lastReviewedOn === today)], [today, 'ZZ SU admin', false, true]);
      await prisma.succRole.update({ where: { id: ids.role }, data: { nextReviewOn: ymd(now - 5 * DAY) } });
    });

    await t('potential is rated by a person and set against the latest review: nine-box, unrated strong performers, never your own', async () => {
      await prisma.performanceReview.create({ data: { employeeId: E('s2'), period: 'ZZ SU', score: 85, band: 'High', recommendation: 'Recommended' } });
      await prisma.performanceReview.create({ data: { employeeId: E('s3'), period: 'ZZ SU', score: 55, band: 'Medium', recommendation: 'Recommended' } });
      await refused(400, 'admin', 'POST', '/succession/potential', { employeeId: E('s2'), potential: 'Great' });
      await refused(400, 'admin', 'POST', '/succession/potential', { employeeId: 'nobody', potential: 'High' });
      await refused(403, 'admin', 'POST', '/succession/potential', { employeeId: E('admin'), potential: 'High' });
      const before = await good('admin', 'GET', '/succession/potential');
      assert.ok(before.unrated.some((u) => u.id === E('s2') && u.score === 85), 'a strong performer nobody has rated is listed');
      await good('admin', 'POST', '/succession/potential', { employeeId: E('s2'), potential: 'High', aspiration: 'Yes', note: 'Asks for more responsibility' });
      await good('admin', 'POST', '/succession/potential', { employeeId: E('s3'), potential: 'Low' });
      const out = await good('admin', 'GET', '/succession/potential?q=ZZ%20SU');
      const s2 = out.rows.find((r) => r.person.id === E('s2'));
      assert.deepStrictEqual([s2.potential, s2.performance, s2.aspiration, out.rows.find((r) => r.person.id === E('s3')).performance], ['High', 'High', 'Yes', 'Medium']);
      assert.ok(out.nine['High|High'] >= 1 && out.nine['Low|Medium'] >= 1 && out.highPotential >= 1);
      assert.ok(!out.unrated.some((u) => u.id === E('s2')), 'once rated it leaves the unrated list');
      await good('admin', 'DELETE', `/succession/potential/${E('s3')}`);
      await refused(404, 'admin', 'DELETE', `/succession/potential/${E('s3')}`);
    });

    await t('leadership programmes: a cohort, modules, mentors, and an outcome is needed when someone completes or leaves', async () => {
      await refused(400, 'admin', 'POST', '/succession/programs', { name: '' });
      const p = await good('admin', 'POST', '/succession/programs', { name: 'ZZ SU Emerging leaders', aim: 'Grow team leads into managers', startOn: today, endOn: ymd(now + 180 * DAY), mentors: 'Sunita, Ravi', modules: [{ text: 'Leading a team', dueOn: ymd(now + 30 * DAY) }, { text: 'Budgets and targets' }] });
      ids.prog = p.id;
      await refused(400, 'admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'addMembers', employeeIds: ['nobody'] });
      await good('admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'addMembers', employeeIds: [E('s1'), E('s3')] });
      await refused(400, 'admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'addMembers', employeeIds: [E('s1')] });
      await refused(400, 'admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'member', employeeId: E('s3'), status: 'Left' });
      await good('admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'member', employeeId: E('s3'), status: 'Left', outcome: 'Moved to another team' });
      const list = (await good('admin', 'GET', '/succession/programs')).rows.find((x) => x.id === p.id);
      await good('admin', 'PATCH', `/succession/programs/${p.id}`, { action: 'module', moduleId: list.modules[0].id, done: true });
      const after = (await good('admin', 'GET', '/succession/programs')).rows.find((x) => x.id === p.id);
      assert.deepStrictEqual([after.mentors.length, after.members.length, after.members.find((m) => m.employeeId === E('s3')).status, after.modules[0].done, after.modules[1].done], [2, 2, 'Left', true, false]);
    });

    await t('the leadership pipeline: successors, high potential and programme members, with what each is', async () => {
      const out = await good('admin', 'GET', '/succession/pipeline');
      const row = (k) => out.rows.find((r) => r.id === E(k));
      assert.ok(row('s1') && row('s1').tags.includes('Successor') && row('s1').tags.includes('In a leadership programme') && row('s1').targets.some((x) => /Head of Operations/.test(x)));
      assert.ok(row('s2') && row('s2').tags.includes('High potential') && row('s2').tags.includes('Successor') && row('s2').readiness === 'Ready now' && row('s2').score === 85);
      assert.ok(!row('s3'), 'someone who left the programme and is nothing else is not in the pipeline');
    });

    await t('how a key role was filled, and whether the plans work', async () => {
      await refused(400, 'admin', 'POST', '/succession/fills', { roleTitle: '' });
      await refused(400, 'admin', 'POST', '/succession/fills', { roleTitle: 'ZZ SU x', vacatedOn: today, filledOn: ymd(now - 3 * DAY) });
      await refused(400, 'admin', 'POST', '/succession/fills', { roleTitle: 'ZZ SU x', vacatedOn: today, filledOn: ymd(now + 3 * DAY) });
      const f1 = await good('admin', 'POST', '/succession/fills', { roleId: ids.role, vacatedOn: ymd(now - 60 * DAY), filledOn: ymd(now - 40 * DAY), internal: true, filledById: E('s2') });
      assert.strictEqual(f1.wasNamedSuccessor, true, 'filled by the named successor');
      await good('admin', 'POST', '/succession/fills', { roleTitle: 'ZZ SU Sales head', vacatedOn: ymd(now - 100 * DAY), filledOn: ymd(now - 40 * DAY), internal: false, filledByName: 'Hired from outside' });
      const m = await good('admin', 'GET', '/succession/effectiveness');
      assert.strictEqual(m.fills.internal >= 1 && m.fills.external >= 1 && m.fills.namedSuccessor >= 1, true);
      assert.ok(m.fills.avgDaysToFill !== null && m.roles >= 2 && m.coveredPct !== null && m.reviewOverdue >= 1 && m.noSuccessor >= 1);
      assert.ok(m.readiness['Ready now'] >= 1 && /at least one named successor/.test(m.note));
    });

    await t('reminders: off until switched on; a due review and a key role at risk go to the Admin side only, once a week', async () => {
      assert.strictEqual((await S.sweep({ force: true })).skipped, true);
      await refused(403, 'hr', 'PUT', '/succession/settings', { enabled: true });
      await good('admin', 'PUT', '/succession/settings', { enabled: true });
      await prisma.employee.update({ where: { id: E('mgr') }, data: { employmentStatus: 'Notice Period' } });
      const sent = [];
      const notify = async (to, n) => { sent.push({ to, n }); };
      const first = await S.sweep({ force: true, notify });
      assert.ok(first.told.reviews >= 1 && first.told.leaving >= 1, JSON.stringify(first.told));
      assert.ok(sent.some((s) => /Succession plan overdue: ZZ SU Head of Operations/.test(s.n.title)));
      assert.ok(sent.some((s) => /Key role at risk: ZZ SU Finance lead/.test(s.n.title) && /Notice Period/.test(s.n.message)));
      const named = [P.holder, P.s1, P.s2, P.s3, P.bk, P.im, P.mgr].map((p) => p.u.id);
      assert.ok(sent.every((s) => !s.to.some((id) => named.includes(id))), 'nobody named in a plan is told about it');
      assert.ok(sent.every((s) => s.n.open === '/admin/org-chart?view=succession'));
      assert.deepStrictEqual((await S.sweep({ force: true, notify })).told, { reviews: 0, leaving: 0 });
      await good('admin', 'PUT', '/succession/settings', { enabled: false });
      await prisma.employee.update({ where: { id: E('mgr') }, data: { employmentStatus: 'Active' } });
    });

    await t('lists download (audited), taking a role off the list, and nobody named was ever sent a notice', async () => {
      for (const k of ['matrix', 'plan', 'pipeline', 'potential', 'programs']) assert.strictEqual((await call('admin', 'GET', `/succession/export/${k}?format=csv`)).status, 200, k);
      const x = await call('admin', 'GET', '/succession/export/matrix?format=xlsx');
      assert.ok(x.status === 200 && x.data.slice(0, 2).toString() === 'PK');
      await refused(404, 'admin', 'GET', '/succession/export/payroll?format=csv');
      await refused(403, 'hr', 'GET', '/succession/export/matrix?format=csv');
      assert.ok(await prisma.auditLog.count({ where: { entity: 'Succession', action: { startsWith: 'Succession list downloaded' } } }) >= 6);
      await good('admin', 'PUT', `/succession/roles/${ids.role2}`, { active: false });
      assert.strictEqual((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU')).rows.some((r) => r.id === ids.role2), false);
      assert.strictEqual((await good('admin', 'GET', '/succession/roles?q=ZZ%20SU&filter=retired')).rows.some((r) => r.id === ids.role2), true);
      assert.strictEqual(await prisma.notification.count({ where: { userId: { in: [P.holder, P.s1, P.s2, P.s3, P.bk, P.im].map((p) => p.u.id) } } }), 0, 'no notice was ever created for a person named in a plan');
    });
  } catch (e) {
    console.error(`  FAIL (setup) ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (server) server.kill();
    await cleanup();
    await prisma.$disconnect();
    console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
  }
})();

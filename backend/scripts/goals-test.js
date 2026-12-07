#!/usr/bin/env node
// ---------------------------------------------------------------------------
// GOALS, IMPROVEMENT PLANS, ONE-TO-ONES AND REVIEW CYCLES - routes/goals.js and utils/goals.js, tested through the real API (sign-in,
// permissions and scope included). It starts its own API on a spare port, plants a few ZZ-GL people in the SANDBOX database and removes
// everything it made. It refuses to run outside the test sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/goals-test.js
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
const G = require('../src/utils/goals');

const PORT = Number(process.env.GOALS_TEST_PORT) || 4086;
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
  const where = { employeeId: { in: eids } };
  for (const m of ['perfPip', 'perfNote', 'perfCycleEntry', 'perfAppeal', 'performanceReview', 'salaryStructureVersion', 'employeeRecord', 'attendance', 'leaveRequest']) await del(() => prisma[m].deleteMany({ where })); // eslint-disable-line no-await-in-loop
  await del(() => prisma.perfGoal.deleteMany({ where: { OR: [where, { title: { startsWith: 'ZZ GL' } }] } }));
  await del(() => prisma.perfCycle.deleteMany({ where: { name: { startsWith: 'ZZ GL' } } }));
  await del(() => prisma.perfKpi.deleteMany({ where: { createdByName: { startsWith: 'ZZ GL' } } }));
  await del(() => prisma.perfCalibration.deleteMany({ where: { createdByName: { startsWith: 'ZZ GL' } } }));
  await del(() => prisma.auditLog.deleteMany({ where: { entity: 'Employee', entityId: { in: eids } } }));
  await del(() => prisma.employee.deleteMany({ where: { id: { in: eids } } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { OR: [{ userId: { in: made.users } }, { message: { contains: 'ZZ GL' } }, { title: { contains: 'ZZ GL' } }] } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } })); // eslint-disable-line no-await-in-loop
  }
  await del(() => prisma.appSetting.deleteMany({ where: { key: { in: ['perfgoals.settings', 'perfgoals.sweep'] } } }));
}

const tokens = {};
async function call(whoKey, method, url, body) {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[whoKey]}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, type };
}
const good = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
const refused = async (status, ...args) => { const r = await call(...args); assert.strictEqual(r.status, status, `${args[0]} ${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

(async () => {
  console.log('Goals, improvement plans, one-to-ones and review cycles');
  await prisma.appSetting.deleteMany({ where: { key: { in: ['perfgoals.settings', 'perfgoals.sweep'] } } });
  const reviewsBefore = await prisma.performanceReview.count();
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const person = async (key, role, extra = {}) => {
      const email = `zzgl-${key}-${stamp}@example.test`;
      const dept = extra.department || 'ZZ GL One'; const team = extra.team || 'ZZ GL Team A';
      const u = await prisma.user.create({ data: { name: `ZZ GL ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZG-${key}-${stamp}`, name: `ZZ GL ${key}`, email, department: dept, team, designation: extra.designation || 'Executive', employmentStatus: 'Active', dateOfJoining: new Date(now - 900 * DAY) } });
      made.employees.push(e.id);
      return { u, e, email };
    };
    const P = {
      hr: await person('hr', 'HR', { department: 'ZZ GL HR', team: 'ZZ GL HR', designation: 'HR' }),
      tl: await person('tl', 'TL', { designation: 'Team Lead' }),
      a: await person('a', 'EMPLOYEE'),
      peer: await person('peer', 'EMPLOYEE'),
      tl2: await person('tl2', 'TL', { department: 'ZZ GL Two', team: 'ZZ GL Team B', designation: 'Team Lead' }),
      b: await person('b', 'EMPLOYEE', { department: 'ZZ GL Two', team: 'ZZ GL Team B' }),
      sa: await person('sa', 'SUPER_ADMIN', { department: 'ZZ GL HR', team: 'ZZ GL HR', designation: 'Super Admin' }),
    };
    server = spawn(process.execPath, ['-r', 'dotenv/config', path.join(__dirname, '..', 'src', 'index.js')], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = ''; server.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    let up = false;
    for (let i = 0; i < 90 && !up; i += 1) { try { up = (await fetch(`${API}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await new Promise((r) => setTimeout(r, 700)); } }
    assert.ok(up, `API did not start: ${errText}`);
    for (const [key, p] of Object.entries(P)) {
      const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: p.email, password: PASS }) }); // eslint-disable-line no-await-in-loop
      const d = await r.json(); // eslint-disable-line no-await-in-loop
      assert.ok(d.token, `no sign-in for ${key}: ${r.status} ${JSON.stringify(d).slice(0, 200)}`);
      tokens[key] = d.token;
    }
    const A = P.a.e.id; const B = P.b.e.id; const ids = {};
    const due = ymd(now + 40 * DAY);

    await t('who is asking: HR sees everybody, a Team Lead only the own team, an employee nobody', async () => {
      const hr = await good('hr', 'GET', '/goals/context');
      assert.ok(hr.hr && hr.reports.length >= 7, 'HR gets the reports');
      // Goals are hidden from Monthly Targets (founder 2026-12-07): their two follow-up lists are not offered
      assert.ok(!hr.reports.some((r) => ['no-goal', 'goal-follow-up'].includes(r.key)), 'the goal follow-up lists are not offered');
      assert.ok(hr.people.some((x) => x.id === A) && hr.people.some((x) => x.id === B));
      assert.ok(!hr.people.some((x) => x.id === P.hr.e.id), 'HR does not write about themselves');
      const tl = await good('tl', 'GET', '/goals/context');
      assert.ok(tl.lead && !tl.hr && tl.reports.length === 0);
      assert.ok(tl.people.some((x) => x.id === A), 'own team member');
      assert.ok(!tl.people.some((x) => x.id === B) && !tl.people.some((x) => x.id === P.tl.e.id), 'not another team, not oneself');
      const emp = await good('a', 'GET', '/goals/context');
      assert.ok(!emp.lead && !emp.hr && emp.people.length === 0);
    });

    await t('a goal needs words, a measure and a date', async () => {
      await refused(400, 'tl', 'POST', '/goals/goals', { employeeId: A, measure: 'x', dueOn: due });
      await refused(400, 'tl', 'POST', '/goals/goals', { employeeId: A, title: 'ZZ GL goal', dueOn: due });
      await refused(400, 'tl', 'POST', '/goals/goals', { employeeId: A, title: 'ZZ GL goal', measure: 'x', dueOn: 'soon' });
    });

    await t('Team Lead proposes for the own team only; employees cannot set goals; nobody sets their own', async () => {
      await refused(403, 'tl', 'POST', '/goals/goals', { employeeId: B, title: 'ZZ GL other team', measure: 'x', dueOn: due });
      await refused(403, 'tl', 'POST', '/goals/goals', { employeeId: P.tl.e.id, title: 'ZZ GL own', measure: 'x', dueOn: due });
      await refused(403, 'a', 'POST', '/goals/goals', { employeeId: A, title: 'ZZ GL self', measure: 'x', dueOn: due });
      await refused(403, 'tl', 'POST', '/goals/goals', { scope: 'Company', title: 'ZZ GL company', measure: 'x', dueOn: due });
      const o = await good('tl', 'POST', '/goals/goals', { employeeId: A, title: 'ZZ GL three joinings', measure: 'Joinings in the ATS', target: '3', dueOn: due, periodType: 'Quarter' });
      assert.strictEqual(o.status, 'Proposed'); ids.goal = o.ids[0];
    });

    await t('the employee does not see a goal until HR approves it; approval needs the tick', async () => {
      assert.strictEqual((await good('a', 'GET', '/goals/goals')).rows.filter((g) => g.id === ids.goal).length, 0);
      await refused(403, 'tl', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'approve', checked: true });
      await refused(400, 'hr', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'approve' });
      await refused(400, 'hr', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'return' });
      await good('hr', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'approve', checked: true });
      const mine = (await good('a', 'GET', '/goals/goals')).rows.find((g) => g.id === ids.goal);
      assert.ok(mine && mine.can.acknowledge && mine.can.progress && !mine.can.close && !mine.can.approve);
      assert.ok(/^[A-Z][a-z]{2}-[A-Z][a-z]{2} \d{4}$/.test(mine.period), mine.period);
      assert.strictEqual((await good('tl2', 'GET', '/goals/goals')).rows.filter((g) => g.id === ids.goal).length, 0, 'another Team Lead sees nothing');
      assert.strictEqual((await good('peer', 'GET', '/goals/goals')).rows.filter((g) => g.id === ids.goal).length, 0, 'a colleague sees nothing');
    });

    await t('confirm, progress, close with a score', async () => {
      await refused(403, 'tl', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'acknowledge' });
      await good('a', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'acknowledge' });
      await good('a', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'progress', progress: 40 });
      await refused(400, 'a', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'progress', progress: 140 });
      await refused(403, 'a', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'close', score: 100, note: 'me' });
      await refused(400, 'tl', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'close', note: 'done' });
      await good('tl', 'PATCH', `/goals/goals/${ids.goal}`, { action: 'close', score: 82, note: 'Two of three joined' });
      const g = await prisma.perfGoal.findUnique({ where: { id: ids.goal } });
      assert.deepStrictEqual([g.status, g.score, g.progress], ['Closed', 82, 40]);
    });

    await t('company and department goals, a goal linked under them, many people at once', async () => {
      const c = await good('hr', 'POST', '/goals/goals', { scope: 'Company', title: 'ZZ GL company revenue', measure: 'Revenue', dueOn: due, periodType: 'Year' });
      assert.ok((await good('b', 'GET', '/goals/goals')).rows.some((g) => g.id === c.ids[0]), 'everyone reads the company goal');
      await refused(400, 'tl', 'POST', '/goals/goals', { employeeId: A, title: 'ZZ GL x', measure: 'x', dueOn: due, parentId: ids.goal });
      const many = await good('tl', 'POST', '/goals/goals', { employeeIds: [A, P.peer.e.id], title: 'ZZ GL follow up on time', measure: '95%', dueOn: due, parentId: c.ids[0] });
      assert.strictEqual(many.made, 2);
      await refused(403, 'tl', 'POST', '/goals/goals', { employeeIds: [A, B], title: 'ZZ GL mixed', measure: 'x', dueOn: due });
      assert.strictEqual(await prisma.perfGoal.count({ where: { title: 'ZZ GL mixed' } }), 0, 'nothing half-made');
    });

    const planBody = { employeeId: A, concern: 'ZZ GL follow ups are late', cause: 'Workload', startOn: ymd(now - 40 * DAY), milestones: [{ text: 'All follow ups on the day', dueOn: ymd(now - 10 * DAY) }] };
    await t('improvement plan: needs a cause and a milestone, runs 90 days, one open plan per person', async () => {
      await refused(400, 'tl', 'POST', '/goals/plans', { ...planBody, cause: 'Because' });
      await refused(400, 'tl', 'POST', '/goals/plans', { ...planBody, milestones: [] });
      await refused(400, 'tl', 'POST', '/goals/plans', { ...planBody, endOn: ymd(now - 35 * DAY) });
      await refused(403, 'tl', 'POST', '/goals/plans', { ...planBody, employeeId: B });
      const o = await good('tl', 'POST', '/goals/plans', planBody);
      assert.strictEqual(o.status, 'Proposed'); ids.plan = o.id;
      const p = await prisma.perfPip.findUnique({ where: { id: o.id } });
      assert.strictEqual(p.endOn, ymd(Date.parse(`${planBody.startOn}T00:00:00Z`) + 90 * DAY - 330 * 60000));
      await refused(409, 'hr', 'POST', '/goals/plans', planBody);
    });

    await t('improvement plan: hidden until approved, check-ins and milestones by the lead, outcome by HR', async () => {
      assert.strictEqual((await good('a', 'GET', '/goals/plans')).rows.length, 0);
      await refused(403, 'tl', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'approve' });
      await good('hr', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'approve' });
      let mine = (await good('a', 'GET', '/goals/plans')).rows[0];
      assert.ok(mine.can.acknowledge && mine.can.comment && !mine.can.checkin && !mine.can.close);
      assert.ok(mine.checkinDue && mine.lateMilestones === 1);
      await good('a', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'acknowledge' });
      await good('a', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'comment', note: 'ZZ GL I had two extra desks' });
      await refused(403, 'a', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'checkin', note: 'x' });
      await refused(403, 'tl2', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'checkin', note: 'x' });
      await refused(400, 'tl', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'checkin', note: 'x', on: ymd(now + 3 * DAY) });
      await good('tl', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'checkin', note: 'Better this week', rating: 'On track' });
      await good('tl', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'milestone', milestoneId: mine.milestones[0].id, status: 'Met' });
      mine = (await good('a', 'GET', '/goals/plans')).rows[0];
      assert.deepStrictEqual([mine.checkins.length, mine.checkinDue, mine.lateMilestones, mine.employeeComment.startsWith('ZZ GL')], [1, false, 0, true]);
      await refused(403, 'tl', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'close', outcome: 'Successful', note: 'x' });
      await refused(400, 'hr', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'extend', endOn: ymd(now), note: 'x' });
      await good('hr', 'PATCH', `/goals/plans/${ids.plan}`, { action: 'extend', endOn: ymd(now + 80 * DAY), note: 'One more month' });
    });

    await t('one-to-ones and feedback: the employee never receives the private note', async () => {
      await refused(403, 'tl', 'POST', '/goals/talks', { employeeId: B, notes: 'x' });
      await refused(400, 'tl', 'POST', '/goals/talks', { employeeId: A, onDate: ymd(now + 5 * DAY), notes: 'x' });
      await refused(400, 'tl', 'POST', '/goals/talks', { employeeId: A });
      const planned = await good('tl', 'POST', '/goals/talks', { employeeId: A, status: 'Planned', onDate: ymd(now + 5 * DAY), topic: 'ZZ GL month talk' });
      await good('tl', 'PATCH', `/goals/talks/${planned.id}`, { action: 'done', notes: 'Talked about follow ups', privateNote: 'ZZ GL SECRET', actions: 'Plan the day each morning' });
      await good('tl', 'POST', '/goals/talks', { kind: 'Feedback', employeeId: A, feedbackType: 'Praise', notes: 'Handled a hard client well' });
      const mine = await good('a', 'GET', '/goals/talks');
      assert.strictEqual(mine.rows.length, 2);
      assert.ok(!JSON.stringify(mine).includes('SECRET'));
      assert.ok(JSON.stringify(await good('tl', 'GET', '/goals/talks')).includes('SECRET'));
      await good('a', 'PATCH', `/goals/talks/${planned.id}`, { action: 'comment', note: 'Agreed' });
      await refused(403, 'peer', 'PATCH', `/goals/talks/${planned.id}`, { action: 'comment', note: 'x' });
      assert.strictEqual((await good('tl2', 'GET', '/goals/talks')).rows.filter((r) => r.employeeId === A).length, 0);
    });

    await t('review cycle: self review, colleague input, manager review, next step', async () => {
      const dates = { fromDate: ymd(now - 80 * DAY), toDate: today, selfDue: ymd(now + 2 * DAY), managerDue: ymd(now + 9 * DAY) };
      await refused(403, 'tl', 'POST', '/goals/cycles', { name: 'ZZ GL cycle', ...dates });
      await refused(400, 'hr', 'POST', '/goals/cycles', { name: 'ZZ GL cycle', ...dates, managerDue: ymd(now) });
      const c = await good('hr', 'POST', '/goals/cycles', { name: 'ZZ GL cycle', ...dates, departments: ['ZZ GL One'] }); ids.cycle = c.id;
      assert.strictEqual(c.people, 3);
      const url = `/goals/cycles/${c.id}/people/${A}`;
      await refused(403, 'tl', 'PATCH', url, { action: 'self', text: 'x' });
      await good('a', 'PATCH', url, { action: 'self', text: 'I did well', score: 75 });
      await refused(403, 'a', 'PATCH', url, { action: 'manager', text: 'x', score: 100 });
      await refused(403, 'tl2', 'PATCH', url, { action: 'manager', text: 'x', score: 10 });
      await refused(409, 'hr', 'PATCH', url, { action: 'next', nextStep: 'Training' });
      await good('tl', 'PATCH', url, { action: 'peers', peerIds: [P.peer.e.id] });
      const asked = await good('peer', 'GET', `/goals/cycles/${c.id}`);
      assert.strictEqual(asked.askedOfMe.length, 1);
      await refused(403, 'b', 'PATCH', url, { action: 'peer', text: 'x' });
      await good('peer', 'PATCH', url, { action: 'peer', text: 'ZZ GL PEERWORDS good to work with' });
      await good('tl', 'PATCH', url, { action: 'manager', text: 'Solid quarter', score: 78 });
      await refused(403, 'tl', 'PATCH', url, { action: 'next', nextStep: 'Increment' });
      await good('hr', 'PATCH', url, { action: 'next', nextStep: 'Training', note: 'ZZ GL NEXTNOTE' });
      const mine = await good('a', 'GET', `/goals/cycles/${c.id}`);
      assert.strictEqual(mine.rows.length, 1, 'an employee sees only the own row');
      assert.ok(!JSON.stringify(mine).includes('PEERWORDS') && !JSON.stringify(mine).includes('NEXTNOTE'));
      assert.strictEqual(mine.rows[0].managerScore, 78);
      const hrSees = (await good('hr', 'GET', `/goals/cycles/${c.id}`)).rows.find((r) => r.employeeId === A);
      assert.deepStrictEqual([hrSees.nextStep, hrSees.peers[0].text.includes('PEERWORDS')], ['Training', true]);
      assert.strictEqual((await good('b', 'GET', '/goals/cycles')).rows.filter((r) => r.id === c.id).length, 0);
      await good('hr', 'PATCH', `/goals/cycles/${c.id}`, { status: 'Closed' });
      await refused(409, 'a', 'PATCH', url, { action: 'self', text: 'late' });
      await good('hr', 'PATCH', `/goals/cycles/${c.id}`, { status: 'Open' });
    });

    await t('objection to a rating: own review only, one open at a time, HR decides, the rating itself is not edited', async () => {
      const list = await good('a', 'GET', '/goals/appeals');
      const mine = list.myReviews.find((r) => r.reviewKind === 'Cycle');
      assert.ok(mine && mine.score === 78);
      await refused(404, 'b', 'POST', '/goals/appeals', { reviewKind: 'Cycle', reviewId: mine.reviewId, reason: 'This is not my review at all' });
      await refused(400, 'a', 'POST', '/goals/appeals', { reviewKind: 'Cycle', reviewId: mine.reviewId, reason: 'no' });
      const o = await good('a', 'POST', '/goals/appeals', { reviewKind: 'Cycle', reviewId: mine.reviewId, reason: 'My joinings of December were not counted' });
      await refused(409, 'a', 'POST', '/goals/appeals', { reviewKind: 'Cycle', reviewId: mine.reviewId, reason: 'My joinings of December were not counted' });
      await refused(403, 'tl', 'PATCH', `/goals/appeals/${o.id}`, { status: 'Rating stays', decision: 'x' });
      await refused(400, 'hr', 'PATCH', `/goals/appeals/${o.id}`, { status: 'Rating changed', decision: 'x' });
      await good('hr', 'PATCH', `/goals/appeals/${o.id}`, { status: 'Rating changed', decision: 'December joinings added', newScore: 84 });
      const entry = await prisma.perfCycleEntry.findUnique({ where: { id: mine.reviewId } });
      assert.strictEqual(entry.managerScore, 78);
      assert.strictEqual((await good('tl2', 'GET', '/goals/appeals')).rows.length, 0);
    });

    await t('KPI list and calibration notes belong to HR', async () => {
      await refused(403, 'tl', 'POST', '/goals/kpis', { name: 'x', measure: 'y' });
      await refused(403, 'a', 'POST', '/goals/kpis/starter');
      const had = await prisma.perfKpi.count();
      if (!had) assert.ok((await good('hr', 'POST', '/goals/kpis/starter')).made >= 10);
      await refused(409, 'hr', 'POST', '/goals/kpis/starter');
      const k = await good('hr', 'POST', '/goals/kpis', { role: 'ZZ GL role', name: 'ZZ GL kpi', measure: 'Count' });
      await good('hr', 'PATCH', `/goals/kpis/${k.id}`, { active: false });
      assert.ok(!(await good('tl', 'GET', '/goals/kpis')).rows.some((r) => r.id === k.id));
      await refused(403, 'tl', 'GET', '/goals/calibrations');
      await good('hr', 'POST', '/goals/calibrations', { period: 'ZZ GL Q3', notes: 'Two teams compared', heldOn: today });
    });

    await t('reports: HR only, all of them run, and they download', async () => {
      await refused(403, 'tl', 'GET', '/goals/reports/no-goal');
      await refused(404, 'hr', 'GET', '/goals/reports/constructor');
      for (const key of G.REPORT_KEYS.filter((k) => k !== 'rise-compare')) {
        const r = await good('hr', 'GET', `/goals/reports/${key}`); // eslint-disable-line no-await-in-loop
        assert.ok(Array.isArray(r.columns) && Array.isArray(r.rows), key);
        assert.ok(r.rows.every((row) => row.length === r.columns.length), `${key}: a row does not match its columns`);
      }
      const x = await call('hr', 'GET', '/goals/reports/rating-spread?format=xlsx');
      assert.ok(x.status === 200 && x.data.slice(0, 2).toString() === 'PK');
    });

    await t('reports: a rise during a plan or after a warning, a role change, and a strong performer at risk', async () => {
      for (const [from, ctc] of [[ymd(now - 800 * DAY), 240000], [ymd(now - 20 * DAY), 300000]]) await prisma.salaryStructureVersion.create({ data: { employeeId: A, effectiveFrom: from, ctc } }); // eslint-disable-line no-await-in-loop
      await prisma.employeeRecord.create({ data: { type: 'DISCIPLINARY', employeeId: B, title: 'ZZ GL warning', date: ymd(now - 60 * DAY) } });
      await prisma.auditLog.create({ data: { entity: 'Employee', entityId: B, action: 'Role changed (transfer)', fromValue: 'Executive', toValue: 'Senior Executive' } });
      const r = await good('hr', 'GET', '/goals/reports/rise-during-plan');
      const code = (e) => `ZZG-${e}-${stamp}`;
      assert.ok(r.rows.some((x) => x[0] === code('a') && /Salary/.test(x[4]) && /Improvement plan/.test(x[6])), 'rise during the plan');
      assert.ok(r.rows.some((x) => x[0] === code('b') && /Role changed/.test(x[4]) && /Disciplinary/.test(x[6])), 'role change after a warning');
      await prisma.performanceReview.create({ data: { employeeId: P.peer.e.id, period: 'ZZ GL', score: 90, band: 'High', recommendation: 'Recommended' } });
      const risk = await good('hr', 'GET', '/goals/reports/at-risk');
      assert.ok(risk.rows.some((x) => x[0] === code('peer') && /No one-to-one/.test(x[6])));
      await prisma.performanceReview.deleteMany({ where: { employeeId: P.peer.e.id } });
      const pay = await good('sa', 'GET', '/goals/reports/rise-compare');
      assert.ok(pay.rows.some((x) => x[0] === code('a') && x[4] === '25%') && pay.rows.every((x) => x.length === pay.columns.length), 'salary comparison');
      await refused(403, 'tl', 'GET', '/goals/reports/rise-compare');
    });

    await t('reminders: off until HR switches them on, then once a week per item', async () => {
      assert.strictEqual((await G.sweep({ force: true })).skipped, true);
      await refused(403, 'tl', 'PUT', '/goals/settings', { enabled: true });
      await good('hr', 'PUT', '/goals/settings', { enabled: true });
      await prisma.perfPip.update({ where: { id: ids.plan }, data: { checkins: '[]' } });
      const sent = [];
      const notify = async (to, n) => { sent.push({ to, n }); };
      const first = await G.sweep({ force: true, notify });
      assert.ok(first.told.plans >= 1 && first.told.selfReviews >= 1, JSON.stringify(first.told));
      assert.ok(sent.some((s) => s.to.includes(P.tl.u.id) && /Check-in due/.test(s.n.title)));
      assert.ok(!sent.some((s) => s.to.includes(P.a.u.id) && /Self review/.test(s.n.title)), 'a finished self review is not chased');
      const second = await G.sweep({ force: true, notify });
      assert.deepStrictEqual(second.told, { plans: 0, selfReviews: 0 });
      await good('hr', 'PUT', '/goals/settings', { enabled: false });
    });

    await t('bell notices open the section inside the existing tab', async () => {
      const links = (await prisma.notification.findMany({ where: { userId: { in: made.users } }, select: { message: true } }))
        .map((n) => (/\nOpen: (\S+)$/.exec(n.message || '') || [])[1]).filter(Boolean);
      assert.ok(links.includes('/performance?tab=targets&section=goals'), 'goal notice');
      for (const s of ['plans', 'talks', 'cycles', 'objections']) assert.ok(links.includes(`/performance?tab=reports&section=${s}`), `${s} notice`);
      assert.ok(!links.some((l) => /tab=goals/.test(l)));
    });

    await t('existing reviews are as they were', async () => {
      assert.strictEqual(await prisma.performanceReview.count(), reviewsBefore);
      assert.strictEqual((await call('hr', 'GET', '/performance')).status, 200);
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

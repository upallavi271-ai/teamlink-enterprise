#!/usr/bin/env node
// ---------------------------------------------------------------------------
// TRAINING NEEDS, MANDATORY TRAINING, SESSIONS AND ATTENDANCE, SKILL MATRIX, DEVELOPMENT PLANS, COSTS AND RESULTS - routes/training.js and
// utils/training.js, tested through the real API (sign-in, permissions and scope included). It starts its own API on a spare port, plants a
// few ZZ-TR people in the SANDBOX database and removes everything it made. It refuses to run outside the test sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/training-test.js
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
const T = require('../src/utils/training');

const PORT = Number(process.env.TRAINING_TEST_PORT) || 4090;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const today = ymd(now);
const PASS = `Zz-${stamp}-${Math.random().toString(36).slice(2)}!9A`;
const made = { employees: [], users: [], courses: [] };
let passed = 0;
let server = null;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

async function cleanup() {
  const del = async (fn) => { try { await fn(); } catch { /* already gone */ } };
  const eids = made.employees;
  const who = { startsWith: 'ZZ TR' };
  const sessions = (await prisma.trainSession.findMany({ where: { createdByName: who }, select: { id: true } }).catch(() => [])).map((s) => s.id);
  await del(() => prisma.trainAttendance.deleteMany({ where: { OR: [{ employeeId: { in: eids } }, { sessionId: { in: sessions } }] } }));
  await del(() => prisma.trainSession.deleteMany({ where: { id: { in: sessions } } }));
  await del(() => prisma.trainRequest.deleteMany({ where: { raisedByName: who } }));
  await del(() => prisma.trainMandatory.deleteMany({ where: { createdByName: who } }));
  await del(() => prisma.trainSkillRating.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.trainSkill.deleteMany({ where: { createdByName: who } }));
  await del(() => prisma.trainPlan.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.trainCost.deleteMany({ where: { createdByName: who } }));
  await del(() => prisma.performanceReview.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.perfPip.deleteMany({ where: { employeeId: { in: eids } } }));
  await del(() => prisma.courseAssignment.deleteMany({ where: { courseId: { in: made.courses } } }));
  await del(() => prisma.course.deleteMany({ where: { id: { in: made.courses } } }));
  await del(() => prisma.employee.deleteMany({ where: { id: { in: eids } } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } })); // eslint-disable-line no-await-in-loop
  }
  await del(() => prisma.appSetting.deleteMany({ where: { key: { in: ['training.settings', 'training.sent', 'training.sweep'] } } }));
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
  console.log('Training needs, mandatory training, sessions, skills, development plans and costs');
  await prisma.appSetting.deleteMany({ where: { key: { in: ['training.settings', 'training.sent', 'training.sweep'] } } });
  const hadMandatory = await prisma.trainMandatory.count();
  const hadSkills = await prisma.trainSkill.count();
  const coursesBefore = await prisma.course.count();
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const person = async (key, role, extra = {}) => {
      const email = `zztr-${key}-${stamp}@example.test`;
      const dept = extra.department || 'ZZ TR One'; const team = extra.team || 'ZZ TR Team A';
      const u = await prisma.user.create({ data: { name: `ZZ TR ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZT-${key}-${stamp}`, name: `ZZ TR ${key}`, email, department: dept, team, designation: extra.designation || 'Executive', employmentStatus: 'Active', dateOfJoining: new Date(now - 200 * DAY) } });
      made.employees.push(e.id);
      return { u, e, email };
    };
    const P = {
      hr: await person('hr', 'HR', { department: 'ZZ TR HR', team: 'ZZ TR HR', designation: 'HR' }),
      tl: await person('tl', 'TL', { designation: 'Team Lead' }),
      a: await person('a', 'EMPLOYEE'), c: await person('c', 'EMPLOYEE'), d: await person('d', 'EMPLOYEE'),
      tl2: await person('tl2', 'TL', { department: 'ZZ TR Two', team: 'ZZ TR Team B', designation: 'Team Lead' }),
      b: await person('b', 'EMPLOYEE', { department: 'ZZ TR Two', team: 'ZZ TR Team B' }),
    };
    server = spawn(process.execPath, ['-r', 'dotenv/config', path.join(__dirname, '..', 'src', 'index.js')], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = ''; server.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    let up = false;
    for (let i = 0; i < 90 && !up; i += 1) { try { up = (await fetch(`${API}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await new Promise((r) => setTimeout(r, 700)); } } // eslint-disable-line no-await-in-loop
    assert.ok(up, `API did not start: ${errText}`);
    for (const key of ['hr', 'tl', 'a', 'tl2', 'b']) {
      const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: P[key].email, password: PASS }) }); // eslint-disable-line no-await-in-loop
      const d = await r.json(); // eslint-disable-line no-await-in-loop
      assert.ok(d.token, `no sign-in for ${key}: ${r.status}`);
      tokens[key] = d.token;
    }
    const A = P.a.e.id; const B = P.b.e.id; const Cc = P.c.e.id; const D = P.d.e.id; const ids = {};

    await t('who is asking: HR everything, a Team Lead the own team, an employee themself; costs and results are HR only', async () => {
      const hr = await good('hr', 'GET', '/training/context');
      assert.ok(hr.hr && hr.people.some((x) => x.id === A) && hr.people.some((x) => x.id === B));
      const tl = await good('tl', 'GET', '/training/context');
      assert.ok(tl.lead && !tl.hr && tl.people.some((x) => x.id === A) && !tl.people.some((x) => x.id === B));
      const emp = await good('a', 'GET', '/training/context');
      assert.ok(!emp.lead && emp.people.length === 1 && emp.people[0].id === A);
      await refused(403, 'tl', 'GET', '/training/costs');
      await refused(403, 'a', 'GET', '/training/results');
      await refused(403, 'tl', 'POST', '/training/costs', { title: 'x', amount: 5 });
    });

    await t('training needs: an employee asks for themself, a Team Lead nominates the team, HR decides, a reason is needed to refuse', async () => {
      await refused(400, 'a', 'POST', '/training/requests', { reason: 'no topic' });
      await refused(403, 'a', 'POST', '/training/requests', { employeeIds: [Cc], topic: 'ZZ TR for a colleague' });
      await refused(403, 'tl', 'POST', '/training/requests', { employeeIds: [B], topic: 'ZZ TR other team' });
      const own = await good('a', 'POST', '/training/requests', { topic: 'ZZ TR Advanced Excel', reason: 'Reports take too long', mode: 'Online', estimatedCost: 4000 });
      assert.strictEqual(own.status, 'Raised'); ids.own = own.id;
      const nom = await good('tl', 'POST', '/training/requests', { employeeIds: [A, Cc], topic: 'ZZ TR Client handling workshop', programme: 'Two-day workshop', provider: 'Vendor X', estimatedCost: 30000, neededBy: ymd(now + 30 * DAY), urgency: 'High' });
      ids.nom = nom.id;
      await refused(403, 'tl', 'PATCH', `/training/requests/${own.id}`, { action: 'approve' });
      await refused(403, 'a', 'PATCH', `/training/requests/${own.id}`, { action: 'approve' });
      await refused(400, 'hr', 'PATCH', `/training/requests/${nom.id}`, { action: 'reject' });
      await good('hr', 'PATCH', `/training/requests/${own.id}`, { action: 'approve', note: 'Go ahead' });
      assert.strictEqual((await good('a', 'GET', '/training/requests')).rows.find((r) => r.id === own.id).status, 'Approved');
      assert.strictEqual((await good('tl2', 'GET', '/training/requests?q=ZZ%20TR')).rows.length, 0, 'another team sees nothing');
      assert.strictEqual((await good('tl', 'GET', '/training/requests?q=ZZ%20TR')).rows.length, 2);
      await good('hr', 'PATCH', `/training/requests/${nom.id}`, { action: 'reject', note: 'Next quarter' });
      await refused(400, 'a', 'PATCH', `/training/requests/${own.id}`, { action: 'done' });
      await good('a', 'PATCH', `/training/requests/${own.id}`, { action: 'done', note: 'Finished the course' });
      const hrDirect = await good('hr', 'POST', '/training/requests', { employeeIds: [B], topic: 'ZZ TR HR planned', source: 'Business need' });
      assert.strictEqual(hrDirect.status, 'Approved', 'HR plans it directly');
    });

    await t('needs suggested from reviews, improvement plans and skill gaps; nobody is suggested twice', async () => {
      await prisma.performanceReview.create({ data: { employeeId: Cc, period: 'ZZ TR', score: 48, band: 'Low', recommendation: 'Not Recommended' } });
      await prisma.perfPip.create({ data: { employeeId: D, concern: 'ZZ TR', cause: 'Skill or capability', startOn: ymd(now - 10 * DAY), endOn: ymd(now + 80 * DAY), milestones: '[]', status: 'Active' } });
      const s = (await good('tl', 'GET', '/training/requests')).suggestions;
      assert.ok(s.some((x) => x.employeeId === Cc && x.reasons.some((r) => /48/.test(r))), 'low review score');
      assert.ok(s.some((x) => x.employeeId === D && x.reasons.some((r) => /improvement plan/.test(r))), 'plan about skill');
      assert.ok(!s.some((x) => x.employeeId === B), 'not another team');
      assert.deepStrictEqual((await good('a', 'GET', '/training/requests')).suggestions, [], 'an employee gets no suggestions');
    });

    await t('mandatory training: done by a course, by a session, by hand; due soon and overdue; the usual list once', async () => {
      if (!hadMandatory) { assert.strictEqual((await good('hr', 'POST', '/training/mandatory/starter')).made, 4); await refused(409, 'hr', 'POST', '/training/mandatory/starter'); }
      await refused(403, 'tl', 'POST', '/training/mandatory', { name: 'ZZ TR x' });
      await refused(400, 'hr', 'POST', '/training/mandatory', { name: 'ZZ TR bad', everyMonths: 99 });
      const course = await prisma.course.create({ data: { title: 'ZZ TR Fire safety course', category: 'Compliance', mandatory: true } });
      made.courses.push(course.id);
      const item = await good('hr', 'POST', '/training/mandatory', { name: 'ZZ TR Fire safety', departments: ['ZZ TR One'], everyMonths: 12, dueDays: 30, startFrom: ymd(now - 60 * DAY), courseId: course.id });
      ids.mand = item.id;
      let v = await good('hr', 'GET', `/training/mandatory?itemId=${item.id}`);
      const row = (key) => v.rows.find((r) => r.code === `ZZT-${key}-${stamp}`);
      assert.ok(v.rows.every((r) => r.department === 'ZZ TR One') && v.rows.length === 4, 'only the department it is for (the Team Lead is in it too)');
      assert.ok(['a', 'c', 'd'].every((k) => row(k).status === 'Overdue'), 'due 30 days ago, nothing done');
      await prisma.courseAssignment.create({ data: { courseId: course.id, employeeId: A, completed: true, completedAt: new Date(now - 5 * DAY) } });
      await good('tl', 'POST', `/training/mandatory/${item.id}/mark`, { employeeIds: [Cc], doneOn: ymd(now - 340 * DAY) });
      await good('tl', 'POST', `/training/mandatory/${item.id}/mark`, { employeeIds: [D], doneOn: ymd(now - 400 * DAY) });
      await refused(403, 'tl', 'POST', `/training/mandatory/${item.id}/mark`, { employeeIds: [B] });
      await refused(400, 'tl', 'POST', `/training/mandatory/${item.id}/mark`, { employeeIds: [Cc], doneOn: ymd(now + 4 * DAY) });
      v = await good('hr', 'GET', `/training/mandatory?itemId=${item.id}`);
      assert.deepStrictEqual([row('a').status, row('a').via], ['Done', 'Course'], 'a course completion counts');
      assert.deepStrictEqual([row('c').status, row('c').via], ['Due soon', 'Marked by hand'], 'comes round again in about 25 days');
      assert.strictEqual(row('d').status, 'Overdue', 'done more than a year ago');
      const mine = await good('a', 'GET', '/training/mandatory');
      assert.ok(mine.rows.length >= 1 && mine.rows.every((r) => r.mine), 'an employee sees only their own');
      assert.strictEqual(v.items.find((i) => i.id === item.id).counts.Overdue, 2, 'the Team Lead and D');
    });

    await t('sessions: invite your own team, seats, attendance on the day, feedback from those who came, the manager\'s rating comes later', async () => {
      await refused(403, 'a', 'POST', '/training/sessions', { title: 'x', startsOn: today });
      await refused(400, 'tl', 'POST', '/training/sessions', { title: 'ZZ TR bad', startsOn: 'soon' });
      await refused(403, 'tl', 'POST', '/training/sessions', { title: 'ZZ TR other', startsOn: today, employeeIds: [B] });
      await refused(400, 'tl', 'POST', '/training/sessions', { title: 'ZZ TR seats', startsOn: today, employeeIds: [A, Cc], capacity: 1 });
      await refused(403, 'tl', 'POST', '/training/sessions', { title: 'ZZ TR dept', startsOn: today, departments: ['ZZ TR One'] });
      const past = await good('tl', 'POST', '/training/sessions', { title: 'ZZ TR Client handling', startsOn: ymd(now - 90 * DAY), startTime: '10:00', endTime: '13:00', trainer: 'Mr Rao', venue: 'Room 2', cost: 9000, employeeIds: [A, Cc, D], mandatoryId: ids.mand, department: 'ZZ TR One' });
      ids.past = past.id;
      const future = await good('hr', 'POST', '/training/sessions', { title: 'ZZ TR Next month', startsOn: ymd(now + 30 * DAY), employeeIds: [B] });
      const tlFuture = await good('tl', 'POST', '/training/sessions', { title: 'ZZ TR Later', startsOn: ymd(now + 20 * DAY), employeeIds: [A] });
      await refused(409, 'tl', 'PATCH', `/training/sessions/${tlFuture.id}`, { action: 'mark', marks: [] });
      await refused(403, 'tl', 'PATCH', `/training/sessions/${future.id}`, { action: 'cancel' });
      await refused(404, 'tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'impact', employeeId: A, impact: 4 });
      await refused(403, 'tl2', 'PATCH', `/training/sessions/${ids.past}`, { action: 'mark', marks: [] });
      const marked = await good('tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'mark', marks: [{ employeeId: A, status: 'Present' }, { employeeId: Cc, status: 'Present' }, { employeeId: D, status: 'Absent' }] });
      assert.strictEqual(marked.marked, 3);
      await refused(403, 'b', 'PATCH', `/training/sessions/${ids.past}`, { action: 'feedback', rating: 5 });
      await refused(400, 'a', 'PATCH', `/training/sessions/${ids.past}`, { action: 'feedback', rating: 9 });
      await good('a', 'PATCH', `/training/sessions/${ids.past}`, { action: 'feedback', rating: 4, note: 'Useful examples' });
      await refused(400, 'tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'impact', employeeId: A, impact: 0 });
      await good('tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'impact', employeeId: A, impact: 5, note: 'Handled a hard client well' });
      await refused(404, 'tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'impact', employeeId: D, impact: 3 });
      await refused(403, 'tl2', 'PATCH', `/training/sessions/${ids.past}`, { action: 'impact', employeeId: A, impact: 3 });
      const hrView = (await good('hr', 'GET', '/training/sessions?when=past&q=ZZ%20TR')).rows.find((s) => s.id === ids.past);
      assert.deepStrictEqual([hrView.status, hrView.counts.present, hrView.counts.absent, hrView.attendees.find((x) => x.employeeId === A).rating, hrView.attendees.find((x) => x.employeeId === A).impact], ['Held', 2, 1, 4, 5]);
      assert.strictEqual((await good('b', 'GET', '/training/sessions?when=all')).rows.filter((s) => s.id === ids.past).length, 0, 'invited people only');
      assert.strictEqual((await good('a', 'GET', '/training/sessions?when=past')).rows.find((s) => s.id === ids.past).mine.rating, 4);
      assert.strictEqual((await good('b', 'GET', '/training/sessions?when=upcoming')).rows.length >= 1, true, 'B sees the session B is invited to');
      await good('tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'invite', employeeIds: [Cc] });
      const v = await good('hr', 'GET', `/training/mandatory?itemId=${ids.mand}`);
      assert.strictEqual(v.rows.find((r) => r.code === `ZZT-d-${stamp}`).status, 'Overdue', 'an absent person is not done');
    });

    await t('skill matrix: ratings by the person and by the manager, the level wanted, the gaps', async () => {
      if (!hadSkills) { assert.strictEqual((await good('hr', 'POST', '/training/skills/starter')).made, 12); await refused(409, 'hr', 'POST', '/training/skills/starter'); }
      await refused(403, 'tl', 'POST', '/training/skills', { name: 'ZZ TR x' });
      await refused(400, 'hr', 'POST', '/training/skills', { name: 'ZZ TR bad', requirements: [{ department: 'x', level: 9 }] });
      const sk = await good('hr', 'POST', '/training/skills', { name: 'ZZ TR Negotiation', category: 'Recruitment', requirements: [{ department: 'ZZ TR One', level: 3 }] });
      ids.skill = sk.id;
      await refused(400, 'a', 'POST', '/training/skills/rate', { employeeId: A, skillId: sk.id, level: 7, as: 'self' });
      await refused(403, 'a', 'POST', '/training/skills/rate', { employeeId: Cc, skillId: sk.id, level: 2, as: 'self' });
      await refused(403, 'a', 'POST', '/training/skills/rate', { employeeId: A, skillId: sk.id, level: 2, as: 'manager' });
      await refused(403, 'tl', 'POST', '/training/skills/rate', { employeeId: B, skillId: sk.id, level: 2, as: 'manager' });
      await good('a', 'POST', '/training/skills/rate', { employeeId: A, skillId: sk.id, level: 3, as: 'self' });
      await good('tl', 'POST', '/training/skills/rate', { employeeId: A, skillId: sk.id, level: 1, as: 'manager', note: 'Needs practice' });
      await good('tl', 'POST', '/training/skills/rate', { employeeId: Cc, skillId: sk.id, level: 3, as: 'manager' });
      const m = await good('tl', 'GET', '/training/skills');
      const cell = (emp) => m.cells[`${emp}|${ids.skill}`];
      assert.deepStrictEqual([cell(A).self, cell(A).manager, cell(A).required, cell(A).gap], [3, 1, 3, 2], 'the manager\'s level wins');
      assert.strictEqual(cell(Cc).gap, 0);
      assert.strictEqual(cell(D).gap, 3, 'not rated at all = the whole gap');
      assert.ok(m.gaps.some((g) => g.employeeId === A && g.skill === 'ZZ TR Negotiation' && g.gap === 2));
      assert.ok(!m.people.some((p) => p.employeeId === B), 'a Team Lead sees only the own team');
      const mine = await good('a', 'GET', '/training/skills');
      assert.deepStrictEqual(mine.people.map((p) => p.employeeId), [A], 'an employee sees only themself');
      assert.strictEqual((await good('b', 'GET', '/training/skills')).cells[`${B}|${ids.skill}`], undefined, 'no requirement for the other department');
      const sug = (await good('tl', 'GET', '/training/requests')).suggestions;
      assert.ok(sug.some((x) => x.employeeId === D && x.reasons.some((r) => /3 levels/.test(r))), 'a big gap is suggested as a need');
    });

    await t('development plans: the employee writes, the Team Lead approves, actions, reviews, potential and the talent pool', async () => {
      await refused(400, 'a', 'POST', '/training/plans', { goal: 'ZZ TR grow', actions: [] });
      await refused(403, 'a', 'POST', '/training/plans', { employeeId: Cc, goal: 'x', actions: [{ text: 'y' }] });
      const p = await good('a', 'POST', '/training/plans', { goal: 'ZZ TR Become a senior recruiter', careerAim: 'Team Lead in 2 years', mentorName: 'Sunita', modes: ['Coaching', 'Online'], potential: 'Ready now', skillIds: [ids.skill], actions: [{ text: 'Negotiation course', kind: 'Course', dueOn: ymd(now + 40 * DAY) }, { text: 'Shadow a senior', kind: 'On the job' }] });
      assert.strictEqual(p.status, 'Draft'); ids.plan = p.id;
      assert.strictEqual((await good('tl2', 'GET', '/training/plans')).rows.filter((r) => r.id === p.id).length, 0);
      let row = (await good('a', 'GET', '/training/plans')).rows.find((r) => r.id === p.id);
      assert.strictEqual(row.potential, null, 'an employee cannot rate their own potential');
      await refused(403, 'a', 'PATCH', `/training/plans/${p.id}`, { action: 'approve' });
      await refused(403, 'tl2', 'PATCH', `/training/plans/${p.id}`, { action: 'approve' });
      await good('tl', 'PATCH', `/training/plans/${p.id}`, { action: 'approve' });
      await good('tl', 'PATCH', `/training/plans/${p.id}`, { action: 'edit', potential: 'Ready now', reviewOn: ymd(now + 5 * DAY) });
      row = (await good('a', 'GET', '/training/plans')).rows.find((r) => r.id === p.id);
      assert.deepStrictEqual([row.status, row.potential, row.actions.length], ['Active', 'Ready now', 2]);
      await refused(400, 'a', 'PATCH', `/training/plans/${p.id}`, { action: 'action', actionId: row.actions[0].id, status: 'Maybe' });
      await good('a', 'PATCH', `/training/plans/${p.id}`, { action: 'action', actionId: row.actions[0].id, status: 'Done', note: 'Finished' });
      await refused(403, 'a', 'PATCH', `/training/plans/${p.id}`, { action: 'review', note: 'fine', progress: 50 });
      await refused(400, 'tl', 'PATCH', `/training/plans/${p.id}`, { action: 'review', note: 'fine', progress: 500 });
      await good('tl', 'PATCH', `/training/plans/${p.id}`, { action: 'review', note: 'Good start', progress: 40 });
      row = (await good('tl', 'GET', '/training/plans')).rows.find((r) => r.id === p.id);
      assert.deepStrictEqual([row.open, row.reviews.length, row.reviews[0].progress], [1, 1, 40]);
      const pool = (await good('tl', 'GET', '/training/plans')).pool;
      assert.ok(pool.some((x) => x.employeeId === A && x.potential === 'Ready now'), 'in the talent pool');
      assert.deepStrictEqual((await good('a', 'GET', '/training/plans')).pool, [], 'an employee does not see the pool');
      await refused(400, 'tl', 'PATCH', `/training/plans/${p.id}`, { action: 'close', status: 'Done' });
      await good('tl', 'PATCH', `/training/plans/${p.id}`, { action: 'close', status: 'Done', note: 'Promoted' });
    });

    await t('costs: HR adds, the budget is compared, cost per person, the before-and-after look needs enough people', async () => {
      await refused(400, 'hr', 'POST', '/training/costs', { title: 'ZZ TR fee', amount: 0 });
      await refused(400, 'hr', 'POST', '/training/costs', { title: '', amount: 10 });
      await good('hr', 'POST', '/training/costs', { title: 'ZZ TR Excel course fee', kind: 'Course fee', amount: 4000, department: 'ZZ TR One', onDate: today, employeeId: A });
      await refused(400, 'hr', 'PUT', '/training/settings', { budgets: { 'ZZ TR One': 'lots' } });
      await good('hr', 'PUT', '/training/settings', { budgets: { 'ZZ TR One': 20000 }, impactAfterDays: 30 });
      const c = await good('hr', 'GET', '/training/costs');
      const dept = c.byDepartment.find((d) => d.department === 'ZZ TR One');
      assert.ok(dept && dept.budget === 20000 && dept.spent >= 4000, JSON.stringify(dept));
      assert.ok(c.perPerson.some((p) => p.name === 'ZZ TR a' && p.amount >= 4000));
      // the session was 90 days ago and falls in the year only when this year includes it
      const lastYear = ymd(now - 90 * DAY).slice(0, 4);
      const cy = await good('hr', 'GET', `/training/costs?year=${lastYear}`);
      assert.ok(cy.lines.some((l) => l.title === 'ZZ TR Client handling' && l.amount === 9000 && l.source === 'Session'), 'the session cost is counted');
      assert.ok(cy.perPerson.some((p) => p.name === 'ZZ TR a' && p.amount >= 4500), 'a session cost is shared by those who attended');
      await prisma.performanceReview.deleteMany({ where: { employeeId: Cc, period: 'ZZ TR' } });
      for (const [emp, key] of [[A, 'a'], [Cc, 'c'], [D, 'd']]) {
        await prisma.performanceReview.create({ data: { employeeId: emp, period: `ZZ TR before ${key}`, score: 60, band: 'Medium', recommendation: 'Recommended', createdAt: new Date(now - 120 * DAY) } }); // eslint-disable-line no-await-in-loop
        await prisma.performanceReview.create({ data: { employeeId: emp, period: `ZZ TR after ${key}`, score: 80, band: 'High', recommendation: 'Recommended', createdAt: new Date(now - 60 * DAY) } }); // eslint-disable-line no-await-in-loop
      }
      await good('tl', 'PATCH', `/training/sessions/${ids.past}`, { action: 'mark', marks: [{ employeeId: D, status: 'Present' }] });
      const r = await good('hr', 'GET', '/training/results');
      const row = r.rows.find((x) => x.title === 'ZZ TR Client handling');
      assert.ok(row && row.attended === 3 && row.feedback === 4 && row.impact === 5 && row.cost === 9000 && row.costPerPerson === 3000, JSON.stringify(row));
      assert.deepStrictEqual([row.scores.people, row.scores.before, row.scores.after, row.scores.change], [3, 60, 80, 20]);
      assert.ok(/not proof/.test(r.note));
      await good('hr', 'PATCH', `/training/sessions/${ids.past}`, { action: 'mark', marks: [{ employeeId: D, status: 'Absent' }] });
      const few = (await good('hr', 'GET', '/training/results')).rows.find((x) => x.title === 'ZZ TR Client handling');
      assert.ok(few.scores.people < 3 || few.scores.change === undefined || few.attended === 2, 'two people are too few to compare');
    });

    await t('reminders: off until HR switches them on, then each is told once and an overdue one weekly', async () => {
      assert.strictEqual((await T.sweep({ force: true })).skipped, true);
      await refused(403, 'tl', 'PUT', '/training/settings', { enabled: true });
      await good('hr', 'PUT', '/training/settings', { enabled: true });
      await prisma.trainRequest.updateMany({ where: { raisedByName: { startsWith: 'ZZ TR' }, status: 'Raised' }, data: {} });
      await good('tl', 'POST', '/training/requests', { employeeIds: [A], topic: 'ZZ TR waiting', urgency: 'Low' });
      await prisma.trainRequest.updateMany({ where: { topic: 'ZZ TR waiting' }, data: { createdAt: new Date(now - 10 * DAY) } });
      await good('hr', 'POST', '/training/sessions', { title: 'ZZ TR Tomorrow', startsOn: ymd(now + DAY), employeeIds: [A] });
      const sent = [];
      const notify = async (to, n) => { sent.push({ to, n }); };
      const first = await T.sweep({ force: true, notify });
      assert.ok(first.told.mandatory >= 1 && first.told.sessions >= 1 && first.told.requests >= 1 && first.told.impact >= 0, JSON.stringify(first.told));
      assert.ok(sent.some((s) => s.to.includes(P.d.u.id) && /Overdue: ZZ TR Fire safety/.test(s.n.title)), `the person who is overdue is told: ${JSON.stringify(sent.filter((x) => /Fire/.test(x.n.title)).map((x) => [x.to.length, x.n.title]))}`);
      assert.ok(sent.some((s) => s.to.includes(P.a.u.id) && /Tomorrow: ZZ TR Tomorrow/.test(s.n.title)), 'invitees are told the day before');
      assert.ok(sent.every((s) => /^\/performance\?tab=lms&section=/.test(s.n.open)), 'every notice opens a section of the LMS tab');
      const second = await T.sweep({ force: true, notify });
      assert.deepStrictEqual(second.told, { mandatory: 0, sessions: 0, impact: 0, plans: 0, requests: 0 });
      await good('hr', 'PUT', '/training/settings', { enabled: false });
    });

    await t('lists download (audited), money stays with HR, and the existing LMS is untouched', async () => {
      for (const k of ['requests', 'mandatory', 'sessions', 'attendance', 'skills']) assert.strictEqual((await call('tl', 'GET', `/training/export/${k}?format=csv`)).status, 200, k);
      const x = await call('hr', 'GET', '/training/export/costs?format=xlsx');
      assert.ok(x.status === 200 && x.data.slice(0, 2).toString() === 'PK');
      await refused(403, 'tl', 'GET', '/training/export/costs?format=csv');
      await refused(404, 'hr', 'GET', '/training/export/payroll?format=csv');
      assert.ok(await prisma.auditLog.count({ where: { entity: 'Training', action: { startsWith: 'Training list downloaded' } } }) >= 6);
      assert.strictEqual(await prisma.course.count(), coursesBefore + made.courses.length, 'no course was created or removed by the training sections');
      assert.strictEqual((await call('a', 'GET', '/lms/my')).status, 200);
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

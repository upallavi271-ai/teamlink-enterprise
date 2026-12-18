#!/usr/bin/env node
// ---------------------------------------------------------------------------
// EVERYDAY HR CONTROLS (HR gap area 16), through the real routes. A private server on the SANDBOX database (port CTL_TEST_PORT,
// default 4099); ZZ-EC people; everything it makes is removed.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/everyday-controls-test.js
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

const PORT = Number(process.env.CTL_TEST_PORT) || 4099;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const today = ymd(now);
const PASS = `Zz-${stamp}-practice!`;
const made = { employees: [], users: [], other: [] };
let passed = 0;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const tokens = {};
async function call(who, method, url, body) {
  const headers = {};
  if (who) headers.Authorization = `Bearer ${tokens[who]}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90000) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function good(who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.ok(out.status < 300, `${method} ${url} as ${who}: ${out.status} ${out.data.error || ''}`);
  return out.data;
}
async function refused(status, who, method, url, body, words) {
  const out = await call(who, method, url, body);
  assert.strictEqual(out.status, status, `${method} ${url} as ${who} should be ${status}, was ${out.status} ${out.data.error || ''}`);
  if (words) assert.ok(words.test(out.data.error || ''), `${url}: "${out.data.error}" should say ${words}`);
}
const TABLES = ['hrPromotion', 'hrShiftRequest', 'hrExitFollowUp'];
const KEYS = ['expense.rules', 'requests.oldDates', 'promotion.rules', 'shift.requests'];

(async () => {
  console.log('Everyday HR controls');
  const saved = {};
  for (const k of KEYS) saved[k] = await prisma.appSetting.findUnique({ where: { key: k } });
  const before = {};
  for (const m of TABLES) before[m] = new Set((await prisma[m].findMany({ select: { id: true } })).map((r) => r.id));
  let server = null;
  try {
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ EC ${tag}`, email: `zzec-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZE-${tag}-${stamp}`, name: `ZZ EC ${tag}`, department: 'ZZ EC Dept', designation: 'Executive', employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 900 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const boss = await mk('Boss', 'SUPER_ADMIN');
    const hr = await mk('Hr', 'HR');
    const ann = await mk('Ann', 'EMPLOYEE', { gender: 'Female', shift: 'General' });
    const ben = await mk('Ben', 'EMPLOYEE', { gender: 'Male', dateOfJoining: new Date(now - 60 * DAY) });
    await prisma.performanceReview.create({ data: { employeeId: ann.e.id, period: 'ZZ Q3', score: 85, band: 'High', recommendation: 'Recommended', approvalStatus: 'Approved' } }).then((r) => made.other.push(['performanceReview', r.id]));

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['boss', boss], ['hr', hr], ['ann', ann], ['ben', ben]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status} ${r.data.error || ''}`);
      tokens[who] = r.data.token;
    }
    const claim = (who, extra) => call(who, 'POST', '/expenses', { title: 'ZZ claim', amount: 400, date: today, category: 'Food', ...extra });
    const keep = (r) => { if (r.data && r.data.id) made.other.push(['employeeRecord', r.data.id]); return r; };

    await t('claims: with no rule everything is as before, repeats included', async () => {
      assert.strictEqual(keep(await claim('ann')).status, 201);
      assert.strictEqual(keep(await claim('ann')).status, 201);
      const rules = await good('ann', 'GET', '/hr-controls/claim-rules');
      assert.deepStrictEqual(rules.categories, ['Food', 'Travel', 'Accommodation', 'Other']);
    });

    await t('claims: the Super Admin sets extra categories, a limit, bill required and no repeats', async () => {
      await refused(403, 'hr', 'PUT', '/hr-controls/claim-rules', { stopRepeats: true });
      await refused(400, 'boss', 'PUT', '/hr-controls/claim-rules', { rules: [{ category: 'Food', max: -1 }] });
      const s = await good('boss', 'PUT', '/hr-controls/claim-rules', { extra: 'Mobile, Internet, mobile', stopRepeats: true, rules: [{ category: 'Mobile', max: 500 }, { category: 'Travel', billRequired: true }] });
      assert.deepStrictEqual(s.categories.slice(4), ['Mobile', 'Internet']);
      const over = keep(await claim('ann', { category: 'Mobile', amount: 600 }));
      assert.strictEqual(over.status, 400);
      assert.ok(/at most Rs 500/.test(over.data.error), over.data.error);
      assert.strictEqual(keep(await claim('ann', { category: 'Mobile', amount: 450 })).status, 201);
      const again = keep(await claim('ann', { category: 'Food', amount: 450 }));
      assert.strictEqual(again.status, 400, 'same amount and date is a repeat');
      const travel = keep(await claim('ann', { category: 'Travel', amount: 999 }));
      assert.strictEqual(travel.status, 201);
      await refused(409, 'hr', 'PATCH', `/expenses/${travel.data.id}/status`, { status: 'Approved' }, /needs its bill/);
      await good('hr', 'PATCH', `/expenses/${travel.data.id}/status`, { status: 'Rejected' });
    });

    await t('old dates: no limit until set; then a limit and a reason, the Super Admin excepted', async () => {
      const send = (who, back, reason) => call(who, 'POST', '/attendance/regularizations', { date: ymd(now - back * DAY), requestedCheckIn: '09:30', requestedCheckOut: '18:00', reason });
      const clean = async (r) => { if (r.data && r.data.id) made.other.push(['attendanceRegularization', r.data.id]); return r; };
      // since 2026-12-18 every correction must be asked within 2 working days (utils/regularizationPolicy.js), with a proper reason: that is stricter than any old-date limit
      const wide = await clean(await send('ann', 40, 'ZZ forgot to punch at the gate'));
      assert.ok(wide.status === 400 && wide.data.code === 'WINDOW', `${wide.status} ${wide.data.error || ''}`);
      await refused(403, 'hr', 'PUT', '/hr-controls/old-date-rules', { correctionDaysBack: 5 });
      await refused(400, 'boss', 'PUT', '/hr-controls/old-date-rules', { correctionDaysBack: -2 });
      await good('boss', 'PUT', '/hr-controls/old-date-rules', { correctionDaysBack: 30, leaveDaysBack: 30, reasonAfterDays: 7 });
      const far = await clean(await send('ann', 41, 'ZZ forgot'));
      assert.strictEqual(far.status, 400);
      assert.strictEqual(far.data.code, 'OLD_DATE');
      const noWhy = await clean(await send('ann', 12, ''));
      assert.ok(noWhy.status === 400 && /Write the reason/.test(noWhy.data.error), noWhy.data.error);
      const past = await clean(await send('ann', 12, 'ZZ forgot to punch at the gate'));
      assert.ok(past.status === 400 && past.data.code === 'WINDOW', 'with a reason it gets past the old-date rule and meets the 2-working-day rule');
      assert.strictEqual((await clean(await send('ann', 1, 'ZZ forgot to punch out'))).status, 201);
      const leave = await call('ann', 'POST', '/leave', { type: 'Casual Leave', fromDate: ymd(now - 45 * DAY), toDate: ymd(now - 45 * DAY), reason: 'ZZ old' });
      assert.strictEqual(leave.data.code, 'OLD_DATE', `${leave.status} ${leave.data.error || ''}`);
    });

    await t('approval pattern: for HR, counts who decided what', async () => {
      await refused(403, 'ann', 'GET', '/hr-controls/approval-pattern');
      const p = await good('hr', 'GET', '/hr-controls/approval-pattern');
      assert.strictEqual(p.days, 90);
      assert.ok(Array.isArray(p.rows));
    });

    await t('promotions: shortlist by the rule; proposed by HR, approved by the Super Admin; nothing changes by itself', async () => {
      await refused(403, 'ann', 'GET', '/hr-controls/promotions');
      await refused(403, 'hr', 'PUT', '/hr-controls/promotions/rule', { minMonths: 1 });
      await good('boss', 'PUT', '/hr-controls/promotions/rule', { minMonths: 12, minScore: 80 });
      let o = await good('hr', 'GET', '/hr-controls/promotions');
      const of = (list, p) => list.find((x) => x.employeeId === p.e.id);
      assert.strictEqual(of(o.people, ann).meets, true);
      assert.strictEqual(of(o.people, ben).meets, false, 'joined two months ago and has no review');
      await refused(400, 'hr', 'POST', '/hr-controls/promotions', { employeeId: ann.e.id, toDesignation: 'executive', effectiveDate: today, reason: 'x' });
      await good('hr', 'POST', '/hr-controls/promotions', { employeeId: ann.e.id, toDesignation: 'Senior Executive', effectiveDate: today, reason: 'Good reviews' });
      await refused(409, 'hr', 'POST', '/hr-controls/promotions', { employeeId: ann.e.id, toDesignation: 'Lead', effectiveDate: today, reason: 'again' });
      const row = of((await good('hr', 'GET', '/hr-controls/promotions')).promotions, ann);
      await refused(403, 'hr', 'POST', `/hr-controls/promotions/${row.id}/decide`, { decision: 'approve' });
      await refused(400, 'boss', 'POST', `/hr-controls/promotions/${row.id}/decide`, { decision: 'reject' });
      await good('boss', 'POST', `/hr-controls/promotions/${row.id}/decide`, { decision: 'approve' });
      assert.strictEqual((await prisma.employee.findUnique({ where: { id: ann.e.id } })).designation, 'Executive', 'the record is not changed');
      o = await good('hr', 'GET', '/hr-controls/promotions');
      assert.strictEqual(of(o.promotions, ann).state, 'Approved, change the designation');
      await prisma.employee.update({ where: { id: ann.e.id }, data: { designation: 'Senior Executive' } });
      assert.strictEqual(of((await good('hr', 'GET', '/hr-controls/promotions')).promotions, ann).state, 'Done on the record');
      await refused(409, 'hr', 'DELETE', `/hr-controls/promotions/${row.id}`);
    });

    await t('shift change: off until switched on; approved by HR on the day, a later date waits; history kept', async () => {
      await refused(403, 'ann', 'POST', '/hr-controls/shift/requests', { toShift: 'Night', fromDate: today, reason: 'x' }, /not switched on/);
      await refused(403, 'hr', 'PUT', '/hr-controls/shift/settings', { enabled: true });
      await good('boss', 'PUT', '/hr-controls/shift/settings', { enabled: true });
      await refused(400, 'ann', 'POST', '/hr-controls/shift/requests', { toShift: 'general', fromDate: today, reason: 'x' });
      await refused(400, 'ann', 'POST', '/hr-controls/shift/requests', { toShift: 'Night', fromDate: ymd(now - DAY), reason: 'x' });
      await good('ann', 'POST', '/hr-controls/shift/requests', { toShift: 'Night', fromDate: today, reason: 'Study' });
      await refused(409, 'ann', 'POST', '/hr-controls/shift/requests', { toShift: 'Day', fromDate: today, reason: 'x' });
      assert.strictEqual((await good('ben', 'GET', '/hr-controls/shift/requests')).rows.length, 0, 'nobody sees another person’s request');
      const first = (await good('hr', 'GET', '/hr-controls/shift/requests')).rows.find((r) => r.employeeId === ann.e.id);
      await refused(403, 'ann', 'POST', `/hr-controls/shift/requests/${first.id}/decide`, { decision: 'approve' });
      await good('hr', 'POST', `/hr-controls/shift/requests/${first.id}/decide`, { decision: 'approve' });
      assert.strictEqual((await prisma.employee.findUnique({ where: { id: ann.e.id } })).shift, 'Night');
      await good('ann', 'POST', '/hr-controls/shift/requests', { toShift: 'Day', fromDate: ymd(now + 5 * DAY), reason: 'Later' });
      const later = (await good('hr', 'GET', '/hr-controls/shift/requests')).rows.find((r) => r.toShift === 'Day' && r.employeeId === ann.e.id);
      await good('hr', 'POST', `/hr-controls/shift/requests/${later.id}/decide`, { decision: 'approve' });
      assert.strictEqual((await prisma.employee.findUnique({ where: { id: ann.e.id } })).shift, 'Night', 'not before its date');
      await prisma.hrShiftRequest.update({ where: { id: later.id }, data: { fromDate: today } });
      await good('hr', 'GET', '/hr-controls/shift/requests');
      assert.strictEqual((await prisma.employee.findUnique({ where: { id: ann.e.id } })).shift, 'Day');
      const h = await good('ann', 'GET', `/hr-controls/shift/history/${ann.e.id}`);
      assert.strictEqual(h.changes.length, 2);
      await refused(403, 'ben', 'GET', `/hr-controls/shift/history/${ann.e.id}`);
    });

    await t('rehire: a "no" needs its reason, and is said when somebody brings the person back', async () => {
      const gone = await mk('Gone', 'EMPLOYEE', { employmentStatus: 'Relieved' });
      await refused(400, 'hr', 'PUT', `/exit-follow-up/${gone.e.id}`, { rehire: 'No' }, /Write why/);
      await good('hr', 'PUT', `/exit-follow-up/${gone.e.id}`, { rehire: 'No', rehireReason: 'ZZ left without notice' });
      const R = require('../src/utils/rejoin');
      const plan = await R.prepare({ employee: await prisma.employee.findUnique({ where: { id: gone.e.id } }), actor: { ...boss.u }, input: { date: today, reason: 'ZZ back', department: 'ZZ EC Dept', designation: 'Executive' } });
      assert.ok(!plan.refusal, plan.refusal && plan.refusal.error);
      assert.ok(plan.plan.warnings.some((w) => /marked "No": ZZ left without notice/.test(w)), JSON.stringify(plan.plan.warnings));
    });

    await t('downloads come out', async () => {
      for (const url of ['/hr-controls/approval-pattern/export', '/hr-controls/promotions/export', '/hr-controls/promotions/export?what=shortlist', '/hr-controls/shift/export']) {
        const r = await fetch(`${API}${url}${url.includes('?') ? '&' : '?'}format=csv`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
        assert.strictEqual(r.status, 200, url);
      }
    });
  } finally {
    if (server) server.kill();
    const del = async (fn) => { try { await fn(); } catch { /* gone */ } };
    for (const m of TABLES) {
      const extra = (await prisma[m].findMany({ select: { id: true } })).filter((r) => !before[m].has(r.id)).map((r) => r.id);
      await del(() => prisma[m].deleteMany({ where: { id: { in: extra } } }));
    }
    await del(() => prisma.approvalStep.deleteMany({ where: { recordId: { in: made.other.map(([, id]) => id) } } }));
    for (const [m, id] of made.other.reverse()) await del(() => prisma[m].delete({ where: { id } }));
    await del(() => prisma.employeeRecord.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.attendanceRegularization.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.leaveRequest.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: made.users } }, { entityId: { in: made.employees } }] } }));
    await del(() => prisma.employee.deleteMany({ where: { id: { in: made.employees } } }));
    await del(() => prisma.user.deleteMany({ where: { id: { in: made.users } } }));
    for (const k of KEYS) {
      if (saved[k]) await del(() => prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value: saved[k].value }, update: { value: saved[k].value } }));
      else await del(() => prisma.appSetting.deleteMany({ where: { key: k } }));
    }
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZE-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

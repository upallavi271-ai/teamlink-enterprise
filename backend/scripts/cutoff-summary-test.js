#!/usr/bin/env node
// ---------------------------------------------------------------------------
// PAYROLL CUT-OFF CHECKS, THE PAYROLL LOCK AND THE MONTHLY HR SUMMARY (HR gap areas 14-15), through the real routes. A private server
// on the SANDBOX database (port CUT_TEST_PORT, default 4098); ZZ-PC people; everything it makes is removed.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/cutoff-summary-test.js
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

const PORT = Number(process.env.CUT_TEST_PORT) || 4098;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const today = new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addMonths = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const month = addMonths(today.slice(0, 7), -1); // a finished calendar month (the practice database has no 16th-to-15th cycle)
const day = (n) => `${month}-${String(n).padStart(2, '0')}`;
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
async function refused(status, who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.strictEqual(out.status, status, `${method} ${url} as ${who} should be ${status}, was ${out.status} ${out.data.error || ''}`);
}
const TABLES = ['hrPayFreeze', 'hrCutoffSignoff', 'hrPayCheck'];
const KEYS = ['payroll.cutoffCalendar', 'payroll.cycle', 'hrsummary.targets', 'hrsummary.notes'];
const make = async (m, data) => { const row = await prisma[m].create({ data }); made.other.push([m, row.id]); return row; };

(async () => {
  console.log('Payroll cut-off checks, payroll lock, monthly HR summary');
  const saved = {};
  for (const k of KEYS) saved[k] = await prisma.appSetting.findUnique({ where: { key: k } });
  const before = {};
  for (const m of TABLES) before[m] = new Set((await prisma[m].findMany({ select: { id: true } })).map((r) => r.id));
  let server = null;
  try {
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ PC ${tag}`, email: `zzpc-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZC-${tag}-${stamp}`, name: `ZZ PC ${tag}`, department: 'ZZ PC Dept', designation: 'Executive', employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 900 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const boss = await mk('Boss', 'SUPER_ADMIN');
    const hr = await mk('Hr', 'HR');
    const ann = await mk('Ann', 'EMPLOYEE', { bankAccountNumber: '123456789012', ifscCode: 'HDFC0001234' });
    const ben = await mk('Ben', 'EMPLOYEE', { bankAccountNumber: '123456789012', ifscCode: 'BAD' });
    const leave = await make('leaveRequest', { employeeId: ann.e.id, type: 'Casual Leave', fromDate: day(10), toDate: day(10), days: 1, status: 'Pending', createdAt: new Date(now - 10 * DAY) });
    const reg = await make('attendanceRegularization', { employeeId: ann.e.id, date: day(11), requestedCheckIn: '09:30', requestedCheckOut: '18:30', reason: 'ZZ forgot', status: 'Pending' });
    const late = await make('latePermission', { employeeId: ann.e.id, date: day(12), expectedTime: '10:30', reason: 'ZZ bus', status: 'Pending' });
    await make('attendance', { employeeId: ann.e.id, date: day(5), status: 'Present', checkIn: '09:30' });
    await make('attendance', { employeeId: ann.e.id, date: day(6), status: 'Late', checkIn: '11:00', checkOut: '18:00' });
    await make('salaryStructure', { employeeId: ann.e.id, basic: 20000, hra: 0 });
    const version = await make('salaryStructureVersion', { employeeId: ann.e.id, effectiveFrom: month, basic: 20000, hra: 0, ctc: 20000, createdBy: hr.u.name });
    for (const n of [1, 2]) await make('employeeRecord', { employeeId: ann.e.id, type: 'EXPENSE', title: `ZZ claim ${n}`, amount: 450, date: day(3), status: 'Pending' });
    await make('biometricDevice', { vendor: 'ZZ', protocol: 'ADMS', serialNumber: `ZZ${stamp}`, endpoint: '/x', status: 'Active', lastSeenAt: new Date(now - 3 * DAY) });
    await make('biometricPunchLog', { deviceSerial: `ZZ${stamp}`, pin: '999', punchAt: `${day(7)} 09:15:00` });
    const run = (employeeId, m, netPay, extra = {}) => make('employeePayrollRun', { employeeId, month: m, year: Number(m.slice(0, 4)), monthNum: Number(m.slice(5)), netPay, status: 'DRAFT', ...extra });
    await run(ann.e.id, addMonths(month, -1), 20000, { status: 'PAID' });
    await run(ann.e.id, month, 10000, { daysPresent: 20 });
    await run(ben.e.id, month, 0, { daysPresent: 5 });
    const gone = await mk('Gone', 'EMPLOYEE', { employmentStatus: 'Exited', dateOfJoining: new Date(`${day(2)}T00:00:00+05:30`) });
    await make('leaveRequest', { employeeId: gone.e.id, type: 'Casual Leave', fromDate: day(10), toDate: day(10), days: 1, status: 'Pending', createdAt: new Date(now - 10 * DAY) });
    for (const [employeeId, field, label, fromValue] of [[ann.e.id, 'bankAccountNumber', 'Account number', '000011112222'], [ann.e.id, 'ifscCode', 'IFSC code', 'SBIN0000001'], [ben.e.id, 'bankAccountNumber', 'Account number', '']]) {
      await prisma.auditLog.create({ data: { userId: hr.u.id, action: 'Profile field submitted', entity: 'Employee', entityId: employeeId, field, fieldLabel: label, fromValue, toValue: 'XXXX', approvalStatus: 'Pending' } });
    }

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['boss', boss], ['hr', hr], ['ann', ann]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status} ${r.data.error || ''}`);
      tokens[who] = r.data.token;
    }
    const overview = () => good('hr', 'GET', `/payroll-cutoff/overview?month=${month}`);
    const find = (o, key) => o.checks.find((c) => c.key === key);
    const has = (o, key, text) => find(o, key).rows.some((r) => r.join(' | ').includes(text));

    await t('cut-off checks: for payroll people only; each problem put there is found', async () => {
      await refused(403, 'ann', 'GET', '/payroll-cutoff/overview');
      assert.strictEqual((await good('hr', 'GET', '/payroll-cutoff/overview')).month, month, 'the ended month with an open payroll opens first');
      const o = await overview();
      assert.deepStrictEqual([o.month, o.from, o.lockable, o.lock], [month, day(1), true, null]);
      assert.ok(has(o, 'leavePending', 'ZZ PC Ann'));
      assert.ok(has(o, 'correctionPending', 'ZZ PC Ann'));
      assert.ok(has(o, 'latePending', 'ZZ PC Ann'));
      assert.ok(has(o, 'noAttendance', 'ZZ PC Ben') && !has(o, 'noAttendance', 'ZZ PC Ann'));
      assert.ok(has(o, 'noCheckout', 'ZZ PC Ann'));
      assert.ok(has(o, 'deviceSilent', `ZZ${stamp}`));
      assert.ok(has(o, 'punchUnmatched', '999'));
      assert.ok(has(o, 'noSalary', 'ZZ PC Ben') && !has(o, 'noSalary', 'ZZ PC Ann'));
      assert.ok(has(o, 'bankProblem', 'same account as another employee') && has(o, 'bankProblem', 'IFSC format looks wrong'));
      assert.ok(!JSON.stringify(find(o, 'bankProblem').rows).includes('123456789012'), 'account numbers are not shown');
      assert.ok(has(o, 'salaryChanged', 'Not yet') && has(o, 'salaryChanged', 'First salary'));
      assert.ok(!has(o, 'leavePending', 'ZZ PC Gone'), 'a request of somebody long gone is not listed');
      assert.deepStrictEqual(find(o, 'bankChanged').rows.map((r) => r.slice(0, 2).join(' | ')), [`ZZ PC Ann (ZZC-Ann-${stamp}) | IFSC code, Account number`].map((x) => x), 'one line per person, only replaced details');
      assert.ok(!JSON.stringify(find(o, 'bankChanged').rows).includes('000011112222'));
      assert.ok(has(o, 'claimTwice', 'ZZ claim 1'));
      assert.ok(has(o, 'payMoved', 'ZZ PC Ann'));
      assert.ok(has(o, 'zeroNet', 'ZZ PC Ben'));
      assert.ok(has(o, 'notInPayroll', 'ZZ PC Hr') && !has(o, 'notInPayroll', 'ZZ PC Ann'));
      assert.strictEqual(o.calendar.length, 4);
      assert.strictEqual(o.calendar[1].done, false);
    });

    await t('cut-off checks: looked-at marks, and a salary change needs a second person', async () => {
      await good('hr', 'POST', '/payroll-cutoff/signoff', { month, key: 'leavePending', note: 'asked the lead' });
      let o = await overview();
      assert.deepStrictEqual([find(o, 'leavePending').signoff.by, find(o, 'leavePending').signoff.changed], ['ZZ PC Hr', false]);
      await make('leaveRequest', { employeeId: ann.e.id, type: 'Casual Leave', fromDate: day(20), toDate: day(20), days: 1, status: 'Pending' });
      o = await overview();
      assert.strictEqual(find(o, 'leavePending').signoff.changed, true, 'a new item shows the mark is out of date');
      await refused(404, 'hr', 'POST', '/payroll-cutoff/signoff', { month, key: 'nothing' });
      await refused(403, 'hr', 'POST', `/payroll-cutoff/salary-check/${version.id}`);
      await good('boss', 'POST', `/payroll-cutoff/salary-check/${version.id}`);
      assert.ok(has(await overview(), 'salaryChanged', 'ZZ PC Boss'));
    });

    await t('no lock yet: nothing is refused for the lock', async () => {
      const r = await call('hr', 'PATCH', `/leave/${leave.id}/decision`, { status: 'Rejected' });
      assert.notStrictEqual(r.data.code, 'PAYROLL_LOCKED');
    });

    await t('the lock: Super Admin only; then others cannot decide those days, and unlocking frees them', async () => {
      await refused(403, 'hr', 'POST', '/payroll-cutoff/lock', { month });
      await refused(400, 'boss', 'POST', '/payroll-cutoff/lock', { month: today.slice(0, 7) });
      await good('boss', 'POST', '/payroll-cutoff/lock', { month });
      await refused(409, 'boss', 'POST', '/payroll-cutoff/lock', { month });
      const tries = [
        ['PATCH', `/leave/${leave.id}/decision`, { status: 'Approved' }],
        ['PATCH', `/attendance/regularizations/${reg.id}/decision`, { status: 'Approved' }],
        ['PATCH', `/late-permissions/${late.id}/decision`, { status: 'Approved' }],
        ['POST', '/attendance', { employeeId: ann.e.id, date: day(5), status: 'Present' }],
        ['POST', '/attendance/bulk', { employeeIds: [ann.e.id], from: day(8), to: day(9), status: 'Present' }],
      ];
      for (const [method, url, body] of tries) {
        const r = await call('hr', method, url, body);
        assert.strictEqual(r.data.code, 'PAYROLL_LOCKED', `${url} should say locked, was ${r.status} ${r.data.error || ''}`);
      }
      assert.strictEqual((await prisma.leaveRequest.findUnique({ where: { id: leave.id } })).status, 'Pending');
      const free = await call('hr', 'POST', '/attendance', { employeeId: ann.e.id, date: today, status: 'Present' });
      assert.notStrictEqual(free.data.code, 'PAYROLL_LOCKED', 'a day outside the locked period is not touched');
      const boss2 = await call('boss', 'POST', '/attendance', { employeeId: ann.e.id, date: day(5), status: 'Present' });
      assert.ok(boss2.status < 300, `the Super Admin may still change it: ${boss2.status} ${boss2.data.error || ''}`);
      const o = await overview();
      assert.strictEqual(o.lock.frozenByName, 'ZZ PC Boss');
      await refused(403, 'hr', 'POST', `/payroll-cutoff/unlock/${o.lock.id}`);
      await good('boss', 'POST', `/payroll-cutoff/unlock/${o.lock.id}`);
      const after = await call('hr', 'POST', '/attendance', { employeeId: ann.e.id, date: day(5), status: 'Present' });
      assert.notStrictEqual(after.data.code, 'PAYROLL_LOCKED');
      assert.strictEqual((await overview()).locks.find((l) => l.id === o.lock.id).liftedByName, 'ZZ PC Boss');
      const rows = await prisma.attendance.findMany({ where: { employeeId: ann.e.id } });
      rows.forEach((r) => { if (!made.other.some(([m, id]) => m === 'attendance' && id === r.id)) made.other.push(['attendance', r.id]); });
    });

    await t('cut-off settings are the Super Admin’s; the list downloads', async () => {
      await refused(403, 'hr', 'PUT', '/payroll-cutoff/settings', { inputDays: 1, approveDays: 3, payDays: 5, changePct: 60 });
      await refused(400, 'boss', 'PUT', '/payroll-cutoff/settings', { inputDays: 40, approveDays: 3, payDays: 5, changePct: 60 });
      await good('boss', 'PUT', '/payroll-cutoff/settings', { inputDays: 1, approveDays: 3, payDays: 5, changePct: 60 });
      assert.ok(!has(await overview(), 'payMoved', 'ZZ PC Ann'), 'a 50% move is under a 60% limit');
      const r = await fetch(`${API}/payroll-cutoff/export?month=${month}&format=csv`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
      assert.strictEqual(r.status, 200);
      assert.ok((await r.text()).includes('ZZ PC Ann'));
    });

    await t('monthly summary: for HR; numbers, departments, approvals waiting and the week', async () => {
      await refused(403, 'ann', 'GET', '/hr-summary');
      const p = await good('hr', 'GET', `/hr-summary?month=${month}`);
      assert.strictEqual(p.month, month);
      assert.deepStrictEqual(['headcount', 'attritionPct', 'absencePct', 'payCost'].filter((k) => !p.metrics.some((m) => m.key === k)), []);
      assert.strictEqual(p.trend.length, 6);
      const dept = p.departments.find((d) => d.name === 'ZZ PC Dept');
      assert.strictEqual(dept.people, 4);
      assert.strictEqual(dept.latePerPerson, 0.3, 'one late arrival among four people');
      assert.ok(p.waiting.total >= 1 && p.waiting.ofLeft >= 1);
      assert.ok(p.footnotes.includes('no last working day') && p.footnotes.includes('people who have left'));
      assert.strictEqual(dept.joined, 0, 'an exited record with no last working day is not a joiner');
      assert.strictEqual(p.weekly.rows.length, 7);
      assert.strictEqual(p.canSetTargets, false);
    });

    await t('monthly summary: limits by the Super Admin flag a number; HR writes a note; downloads', async () => {
      await refused(403, 'hr', 'PUT', '/hr-summary/targets', { waitingApprovals: 0 });
      await refused(400, 'boss', 'PUT', '/hr-summary/targets', { waitingApprovals: -1 });
      await good('boss', 'PUT', '/hr-summary/targets', { waitingApprovals: 0 });
      await good('hr', 'PUT', '/hr-summary/note', { month, text: 'ZZ note for the month' });
      const p = await good('boss', 'GET', `/hr-summary?month=${month}`);
      assert.strictEqual(p.metrics.find((m) => m.key === 'waitingApprovals').off, true);
      assert.ok(p.alerts.some((a) => a.includes('past the limit')));
      assert.strictEqual(p.note.text, 'ZZ note for the month');
      for (const what of ['', 'departments', 'weekly']) {
        const r = await fetch(`${API}/hr-summary/export?month=${month}&what=${what}&format=csv`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
        assert.strictEqual(r.status, 200, what);
        assert.ok((await r.text()).length > 40);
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
    await del(() => prisma.attendance.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.attendancePunch.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.leaveRequest.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.employee.deleteMany({ where: { id: { in: made.employees } } }));
    await del(() => prisma.user.deleteMany({ where: { id: { in: made.users } } }));
    for (const k of KEYS) {
      if (saved[k]) await del(() => prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value: saved[k].value }, update: { value: saved[k].value } }));
      else await del(() => prisma.appSetting.deleteMany({ where: { key: k } }));
    }
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZC-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

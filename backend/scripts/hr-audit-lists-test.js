#!/usr/bin/env node
// ---------------------------------------------------------------------------
// HR AUDIT: THE REMAINING RED-FLAG LISTS AND ATTRITION (utils/hrAuditLists.js, utils/hrAuditNotes.js, utils/attrition.js).
// It plants known problems for ZZ-LISTS people in the SANDBOX database, checks each list, and removes everything it made.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/hr-audit-lists-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require */
const assert = require('assert');

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
if (!truthy(process.env.TEST_MODE) && !truthy(process.env.TEAMLINK_SANDBOX)) {
  console.error('Refusing to run: this test writes to the database. Run it with TEST_MODE=1 against the sandbox.');
  process.exit(2);
}
const prisma = require('../src/db');
const checks = require('../src/utils/hrAuditChecks');
const notes = require('../src/utils/hrAuditNotes');
const attrition = require('../src/utils/attrition');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const now = Date.now();
const ago = (d) => new Date(now - d * DAY);
const agoDay = (d) => iso(now - d * DAY);
const made = [];
let passed = 0;
async function t(name, fn) {
  checks.resetCache();
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const rowsOf = async (key) => (await checks.detail(key)).rows;
const rowFor = (rows, name) => rows.find((r) => r.name === name);
const keep = async (model, data) => { const row = await prisma[model].create({ data }); made.push([model, row.id]); return row; };

(async () => {
  console.log('HR audit lists and attrition');
  const stamp = String(now).slice(-6);
  const limitsBefore = await prisma.appSetting.findUnique({ where: { key: 'hraudit.limits' } });
  const wfhBefore = await prisma.appSetting.findUnique({ where: { key: 'attendance.workFromHome' } });
  const notesBefore = new Set((await prisma.hrAuditNote.findMany({ select: { id: true } })).map((x) => x.id));
  try {
    const mkUser = (tag, role = 'EMPLOYEE', extra = {}) => keep('user', { name: `ZZ Lists ${tag}`, email: `zzlists-${tag}-${stamp}@example.test`, passwordHash: 'x', role, hrmsRole: role, status: 'Active', ...extra });
    const mkEmp = (tag, extra = {}) => keep('employee', { employeeCode: `ZZL-${tag}-${stamp}`, name: `ZZ Lists ${tag}`, department: 'ZZ Lists Dept', designation: 'Executive', employmentStatus: 'Active', dateOfJoining: ago(700), ...extra });
    const hrUser = await mkUser('Hr', 'HR');
    const recUser = await mkUser('Rec', 'RECRUITER');
    const goneUser = await mkUser('Gone', 'EMPLOYEE', { status: 'Inactive' });
    const a = await mkEmp('A', { userId: recUser.id });
    const b = await mkEmp('B', { employeeType: 'Contract' });
    const gone = await mkEmp('Gone', { employmentStatus: 'Relieved', offboardingStatus: 'Cleared', userId: goneUser.id, companyEmail: `zzgone-${stamp}@example.test` });

    await t('a person with no target or goal is listed; a goal takes the person off the list', async () => {
      assert.ok(rowFor(await rowsOf('no-target-or-goal'), a.name));
      await keep('perfGoal', { scope: 'Employee', employeeId: a.id, periodType: 'Quarter', period: '2026-Q4', title: 'ZZ goal', measure: 'count', dueOn: agoDay(-30), status: 'Approved' });
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('no-target-or-goal'), a.name));
    });

    await t('attendance with no shift on record is listed, and not once a shift is written', async () => {
      await keep('attendance', { employeeId: a.id, date: agoDay(3), status: 'Present', checkIn: '09:30', checkOut: '18:30' });
      assert.ok(/1 day of attendance/.test(rowFor(await rowsOf('no-shift'), a.name).detail));
      await prisma.employee.update({ where: { id: a.id }, data: { shift: 'Night' } });
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('no-shift'), a.name));
    });

    await t('six corrections in one month are listed; five are not', async () => {
      const month = agoDay(40).slice(0, 7);
      for (let i = 1; i <= 5; i += 1) await keep('attendanceRegularization', { employeeId: a.id, date: `${month}-0${i}`, reason: 'ZZ', status: 'Approved' });
      assert.ok(!rowFor(await rowsOf('many-corrections'), a.name));
      await keep('attendanceRegularization', { employeeId: a.id, date: `${month}-06`, reason: 'ZZ', status: 'Approved' });
      checks.resetCache();
      assert.ok(/6 days corrected/.test(rowFor(await rowsOf('many-corrections'), a.name).detail));
    });

    await t('a fuel claim on a work-from-home day is listed, a stationery claim is not', async () => {
      const day = agoDay(6);
      const list = JSON.parse((wfhBefore && wfhBefore.value) || '[]');
      list.push({ id: `zz-${stamp}`, employeeId: a.id, from: day, to: day, addedBy: 'test', addedAt: new Date().toISOString() });
      const value = JSON.stringify(list);
      await prisma.appSetting.upsert({ where: { key: 'attendance.workFromHome' }, create: { key: 'attendance.workFromHome', value }, update: { value } });
      await keep('employeeRecord', { type: 'EXPENSE', employeeId: a.id, title: 'Fuel for bike', category: 'Fuel', amount: 350, date: day, status: 'Approved' });
      await keep('employeeRecord', { type: 'EXPENSE', employeeId: a.id, title: 'ZZ stationery', category: 'Stationery', amount: 90, date: day, status: 'Approved' });
      const mine = (await rowsOf('travel-claim-wfh')).filter((r) => r.name === a.name);
      assert.strictEqual(mine.length, 1);
      assert.ok(/Rs 350/.test(mine[0].detail));
    });

    await t('a salary change with no approval is listed; recording the approval removes it', async () => {
      const base = { employeeId: a.id, payMode: 'Salary', basic: 10000, hra: 4000, ctc: 180000 };
      await keep('salaryStructureVersion', { ...base, effectiveFrom: agoDay(300) });
      const v2 = await keep('salaryStructureVersion', { ...base, basic: 12000, ctc: 204000, effectiveFrom: agoDay(60), createdBy: 'ZZ' });
      const row = rowFor(await rowsOf('salary-change-no-approval'), a.name);
      assert.ok(row && row.act.subjectId === v2.id && /Rs 14,000/.test(row.detail) && /Rs 16,000/.test(row.detail));
      const bad = await notes.add({ kind: 'salaryApproval', subjectId: v2.id, employeeId: a.id }, hrUser);
      assert.ok(bad.error, 'an empty note must be refused');
      await notes.add({ kind: 'salaryApproval', subjectId: v2.id, employeeId: a.id, note: 'Approved by mail' }, hrUser);
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('salary-change-no-approval'), a.name));
      const after = await prisma.salaryStructureVersion.findUnique({ where: { id: v2.id } });
      assert.strictEqual(after.basic, 12000, 'the salary itself is never touched');
    });

    await t('leave approved after the salary was worked out is listed', async () => {
      const month = iso(now).slice(0, 7);
      const PC = require('../src/utils/payrollCycle');
      const p = await PC.cycleFor(month);
      await keep('employeePayrollRun', { employeeId: a.id, month, year: Number(month.slice(0, 4)), monthNum: Number(month.slice(5)), status: 'APPROVED', netPay: 14000, calculatedAt: ago(5) });
      await keep('leaveRequest', { employeeId: a.id, type: 'Casual', fromDate: p.from, toDate: p.from, days: 1, status: 'Approved', decidedAt: ago(1) });
      assert.ok(/after .* salary was worked out/.test(rowFor(await rowsOf('leave-after-salary'), a.name).detail));
    });

    await t('a full salary in the month a person left early is listed', async () => {
      const month = (() => { const d = new Date(`${iso(now).slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 2); return d.toISOString().slice(0, 7); })();
      const PC = require('../src/utils/payrollCycle');
      const p = await PC.cycleFor(month);
      const lwd = PC.addDays(p.from, 9);
      await keep('employeeRecord', { type: 'RESIGNATION', employeeId: gone.id, title: 'ZZ exit', status: 'Relieved', date: lwd });
      await keep('employeePayrollRun', { employeeId: gone.id, month, year: Number(month.slice(0, 4)), monthNum: Number(month.slice(5)), status: 'APPROVED', netPay: 20000, daysLop: 0, lopDeduction: 0 });
      assert.ok(/nothing deducted/.test(rowFor(await rowsOf('full-salary-leaving-month'), gone.name).detail));
    });

    await t('a leaver marked Relieved and Cleared still shows when a full and final is not done', async () => {
      const rec = await prisma.employeeRecord.findFirst({ where: { employeeId: gone.id, type: 'RESIGNATION' } });
      await prisma.employeeRecord.update({ where: { id: rec.id }, data: { date: agoDay(50) } });
      const before = await prisma.employee.findUnique({ where: { id: gone.id } });
      const row = rowFor(await rowsOf('exit-clearance-pending'), gone.name);
      assert.ok(row && /50 days ago/.test(row.detail) && /Full & final/.test(row.detail), row && row.detail);
      const after = await prisma.employee.findUnique({ where: { id: gone.id } });
      assert.strictEqual(after.offboardingTasks, before.offboardingTasks, 'the check must not write the checklist');
      assert.strictEqual(after.offboardingStatus, before.offboardingStatus);
    });

    await t('a full and final 50 days late is in the "over 45 days" band and can carry a reason', async () => {
      let row = rowFor(await rowsOf('fnf-late'), gone.name);
      assert.ok(/^Over 45 days/.test(row.detail) && /No reason recorded/.test(row.detail), row.detail);
      await notes.add({ kind: 'fnfDelay', subjectId: gone.id, employeeId: gone.id, note: 'Waiting for the laptop' }, hrUser);
      checks.resetCache();
      row = rowFor(await rowsOf('fnf-late'), gone.name);
      assert.ok(row && /Waiting for the laptop/.test(row.detail));
    });

    await t('a leaver whose accounts are not confirmed closed is listed until HR records it', async () => {
      const row = rowFor(await rowsOf('accounts-not-confirmed'), gone.name);
      assert.ok(row && /company email zzgone-/.test(row.detail), row && row.detail);
      await notes.add({ kind: 'accountsClosed', subjectId: gone.id, employeeId: gone.id, note: 'Mail closed', onDate: agoDay(1) }, hrUser);
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('accounts-not-confirmed'), gone.name));
    });

    await t('a contract worker over 240 days is listed until a review is recorded', async () => {
      assert.ok(/never reviewed/.test(rowFor(await rowsOf('contract-240'), b.name).detail));
      await notes.add({ kind: 'clraReview', subjectId: b.id, employeeId: b.id, note: 'Reviewed', onDate: agoDay(2) }, hrUser);
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('contract-240'), b.name));
    });

    await t('a request waiting 20 days is listed', async () => {
      await keep('leaveRequest', { employeeId: b.id, type: 'Casual', fromDate: agoDay(10), toDate: agoDay(10), days: 1, status: 'Pending', createdAt: ago(20) });
      assert.ok(/waiting 20 days/.test(rowFor(await rowsOf('requests-waiting'), b.name).detail));
    });

    await t('a payroll download by a recruiter login is listed in both access lists; an HR download in office hours is not', async () => {
      const officeTime = new Date(now - 2 * DAY); officeTime.setUTCHours(6, 0, 0, 0); // 11:30 IST
      while (new Date(officeTime.getTime() + 330 * 60000).getUTCDay() === 0) officeTime.setTime(officeTime.getTime() - DAY);
      await keep('auditLog', { userId: recUser.id, action: 'Payroll exported (XLSX)', entity: 'Payroll', createdAt: officeTime });
      await keep('auditLog', { userId: hrUser.id, action: 'Payroll exported (XLSX)', entity: 'Payroll', createdAt: officeTime });
      const odd = await rowsOf('exports-odd');
      assert.ok(rowFor(odd, a.name) && /by a RECRUITER login/.test(rowFor(odd, a.name).detail));
      assert.ok(!odd.some((r) => r.name === hrUser.name));
      const seen = await rowsOf('salary-seen-outside');
      assert.ok(rowFor(seen, a.name));
      assert.ok(!seen.some((r) => r.name === hrUser.name));
    });

    await t('a payslip that no longer exists is never called someone else’s; a real one of another person is; one’s own is not', async () => {
      const viewer = await mkUser('Viewer', 'EMPLOYEE');
      const v = await mkEmp('Viewer', { userId: viewer.id, department: 'ZZ Lists Other' });
      const mkSlip = (employeeId, month) => keep('payslip', { employeeId, month, basic: 1000, hra: 0, allowances: 0, deductions: 0, netPay: 1000 });
      await keep('auditLog', { userId: viewer.id, action: 'Payslip downloaded', entity: 'Payslip', entityId: `zz-gone-${stamp}` });
      assert.ok(!rowFor(await rowsOf('salary-seen-outside'), v.name), 'a payslip that no longer exists must not be listed');
      const own = await mkSlip(v.id, '2026-10');
      await keep('auditLog', { userId: viewer.id, action: 'Payslip downloaded', entity: 'Payslip', entityId: own.id });
      checks.resetCache();
      assert.ok(!rowFor(await rowsOf('salary-seen-outside'), v.name), 'their own payslip must not be listed');
      const other = await mkSlip(b.id, '2026-10');
      await keep('auditLog', { userId: viewer.id, action: 'Payslip downloaded', entity: 'Payslip', entityId: other.id });
      checks.resetCache();
      assert.ok(/^1 time /.test(rowFor(await rowsOf('salary-seen-outside'), v.name).detail));
    });

    await t('two log lines written by one download count as one download', async () => {
      const u = await mkUser('Twice', 'RECRUITER');
      const e = await mkEmp('Twice', { userId: u.id, department: 'ZZ Lists Other' });
      const at = new Date(now - 3 * DAY); at.setUTCHours(6, 0, 5, 0);
      while (new Date(at.getTime() + 330 * 60000).getUTCDay() === 0) at.setTime(at.getTime() - DAY);
      await keep('auditLog', { userId: u.id, action: 'Leave report exported (XLSX)', entity: 'LeaveBalance', createdAt: at });
      await keep('auditLog', { userId: u.id, action: 'Data export — Leave', entity: 'DataIO', createdAt: new Date(at.getTime() + 2000) });
      assert.ok(/^1 download by a RECRUITER login/.test(rowFor(await rowsOf('exports-odd'), e.name).detail));
    });

    await t('an expired document is listed with the days since', async () => {
      await keep('trackedDocument', { employeeId: b.id, employeeName: b.name, kind: 'Licence', title: 'ZZ licence', expiresOn: ago(12), status: 'Active' });
      assert.ok(/ZZ licence expired/.test(rowFor(await rowsOf('documents-expired'), b.name).detail));
    });

    await t('the limits can be changed, the title follows, and a silly value is refused', async () => {
      const bad = await notes.saveLimits({ lateLimit: 0 }, hrUser);
      assert.ok(bad.error);
      await notes.saveLimits({ lateLimit: 7 }, hrUser);
      checks.resetCache();
      const s = await checks.summary({ refresh: true });
      assert.ok(/late 7 or more/.test(s.checks.find((c) => c.key === 'repeat-late').title));
      const broken = s.checks.filter((c) => c.count === null).map((c) => c.key);
      assert.strictEqual(broken.length, 0, `checks that failed: ${broken.join(', ')}`);
    });

    await t('attrition counts the leaver in the right month, department and reason', async () => {
      const o = await attrition.overview({ months: 12, department: 'ZZ Lists Dept' });
      assert.strictEqual(o.totals.left, 1);
      assert.strictEqual(o.monthly.length, 12);
      assert.strictEqual(o.monthly.reduce((x, m) => x + m.left, 0), 1);
      assert.strictEqual(o.totals.headcountNow, 2);
      assert.strictEqual(o.departments[0].name, 'ZZ Lists Dept');
      assert.strictEqual(o.leavers[0].reason, 'Not recorded');
      assert.ok(o.totals.attritionPct > 0 && o.totals.retentionPct < 100);
    });

    await t('an exit interview is counted and a retention action needs a title and a date', async () => {
      assert.ok((await notes.add({ kind: 'retentionAction', note: 'x' }, hrUser)).error);
      const ok = await notes.add({ kind: 'retentionAction', title: 'Stay talks', dueOn: agoDay(-10), data: { owner: 'HR' } }, hrUser);
      assert.strictEqual(ok.note.status, 'Open');
      await notes.add({ kind: 'exitInterview', subjectId: gone.id, employeeId: gone.id, onDate: agoDay(49), data: { wouldReturn: 'Maybe', mainReason: 'Salary' } }, hrUser);
      const o = await attrition.overview({ months: 12, department: 'ZZ Lists Dept' });
      assert.strictEqual(o.interviewSummary.done, 1);
      assert.deepStrictEqual(o.interviewSummary.wouldReturn, [{ answer: 'Maybe', count: 1 }]);
    });

    await t('absenteeism and the watch list work out; the watch list needs several signs', async () => {
      const ab = await attrition.absence({ months: 3 });
      assert.ok(Array.isArray(ab.monthly) && Array.isArray(ab.departments));
      await notes.saveLimits({ watchSignals: 2 }, hrUser);
      for (let i = 0; i < 2; i += 1) await keep('leaveRequest', { employeeId: a.id, type: 'Casual', fromDate: agoDay(30 + i), toDate: agoDay(30 + i), days: 1, status: 'Rejected' });
      await keep('employeeRecord', { type: 'HELPDESK', employeeId: a.id, title: 'ZZ old ticket', status: 'Open', createdAt: ago(20) });
      const w = await attrition.watch();
      const me = w.people.find((p) => p.name === a.name);
      assert.ok(me && me.count >= 2 && me.signs.some((s) => /rejected/.test(s)), JSON.stringify(me));
      assert.ok(w.people.every((p) => p.count >= 2));
      assert.ok(/not a prediction/.test(w.notes));
    });

    await t('every download list has headings and rows that match them', async () => {
      for (const what of ['monthly', 'departments', 'cohorts', 'reasons', 'leavers', 'absence', 'watch', 'actions']) {
        const x = await attrition.table(what, { months: 6 });
        assert.ok(x && x.headers.length, what);
        assert.ok(x.rows.every((r) => r.length === x.headers.length), `${what}: a row does not match its headings`);
      }
      assert.strictEqual(await attrition.table('nope'), null);
    });
  } finally {
    const extra = (await prisma.hrAuditNote.findMany({ select: { id: true } })).filter((x) => !notesBefore.has(x.id)).map((x) => x.id);
    await prisma.hrAuditNote.deleteMany({ where: { id: { in: extra } } }).catch(() => {});
    for (const [model, id] of made.reverse()) await prisma[model].delete({ where: { id } }).catch(() => {});
    const restore = async (key, before) => {
      if (before) await prisma.appSetting.update({ where: { key }, data: { value: before.value } });
      else await prisma.appSetting.deleteMany({ where: { key } });
    };
    await restore('hraudit.limits', limitsBefore);
    await restore('attendance.workFromHome', wfhBefore);
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZL-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

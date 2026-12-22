#!/usr/bin/env node
// ---------------------------------------------------------------------------
// PAYROLL TAKES AN IMPORTED ATTENDANCE SUMMARY (founder 2026-12-22, NISH) - SANDBOX ONLY.
//
//   cd backend
//   DATABASE_URL="file:D:/.../prisma/sandbox.db" TEST_MODE=1 node -r dotenv/config scripts/payroll-attendance-summary-test.js
//
// A company that imports its attendance as a monthly SUMMARY per person (Present / Week offs / Leaves / Payable days,
// table AttendanceHistorySummary) has no day marks, so payroll used to see every working day unmarked = LOP. Now (utils/
// attendanceSummaryDays.js) a person with NO day-by-day attendance in the pay period and a summary for exactly that pay period
// gets days present = payable days and LOP = payroll days - payable days. HR's override still wins; day marks still win.
// Makes ZZSUM employees and removes every row it made. Refuses to run against anything but a sandbox database.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
if (!/sandbox/i.test(String(process.env.DATABASE_URL || ''))) { console.error('Refusing to run: DATABASE_URL is not a sandbox database.'); process.exit(2); }
const prisma = require('../src/db');
const E = require('../src/utils/payrollEngine');
const PC = require('../src/utils/payrollCycle');
const SD = require('../src/utils/attendanceSummaryDays');
const LB = require('../src/utils/payrollLopBreakdown');

let pass = 0; let fail = 0;
const ok = (n, cond, d) => { if (cond) pass += 1; else fail += 1; console.log(`${cond ? 'PASS' : 'FAIL'}  ${n}${!cond && d != null ? `  -> ${JSON.stringify(d)}` : ''}`); };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;

(async () => {
  const stamp = Date.now().toString(36);
  const month = '2026-04';
  const settings = await PC.getSettings();
  const cycle = PC.cycleOf(month, settings.cycle);
  const policy = await E.getPolicy();
  const wd = E.payrollWorkingDays(month, policy, cycle);
  const hadRun = !!(await prisma.payrollRun.findUnique({ where: { month } }));
  const ids = []; const P = {};
  // the sheet writes "31" for the end of a 30-day month (NISH's real file): read as the end of the month
  const sheetTo = /-30$/.test(cycle.to) ? `${cycle.to.slice(0, 8)}31` : cycle.to;
  const mk = async (tag, { days = [], summary = null } = {}) => {
    const e = await prisma.employee.create({ data: { employeeCode: `ZZS${tag}${stamp}`.toUpperCase(), name: `ZZTEST Sum ${tag}`, email: `zztest-sum-${tag}-${stamp}@example.test`, department: `ZZSUM-${stamp}`, employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z') } });
    ids.push(e.id); P[tag] = e;
    const v = await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-01-01', payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
    await prisma.salaryStructure.create({ data: { employeeId: e.id, currentVersionId: v.id, payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
    for (const date of days) await prisma.attendance.create({ data: { employeeId: e.id, date, status: 'Present' } });
    if (summary) await sum(e, summary);
    return e;
  };
  const sum = (e, o) => prisma.attendanceHistorySummary.create({
    data: {
      employeeRef: e.employeeCode, employeeId: e.id, matchStatus: 'Matched', sourceName: 'ZZTEST sheet', periodFrom: cycle.from, periodTo: sheetTo,
      present: 18, weekOffs: 8, leaves: 1, halfDay: 0, publicHolidays: 0, payableDays: 27, importBatch: `zztest-${stamp}`, ...o,
    },
  });
  const auto = async (tag) => (await E.attendanceDefaults([P[tag]], month, policy)).map.get(P[tag].id);
  const rec = (tag) => prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: P[tag].id, month } } });
  const firstDay = cycle.from;

  try {
    ok('S00 a month nobody real is paid for, a pay period with payroll days', wd > 0 && cycle.from && cycle.to, [cycle.from, cycle.to, wd]);
    ok('S01 "31 Apr" is read as the end of April', SD.normDate('2026-04-31') === '2026-04-30' && SD.normDate('2026-02-31') === '2026-02-28' && SD.normDate('2026-11-31') === '2026-11-30' && SD.normDate('2026-03-31') === '2026-03-31' && SD.normDate('') === null, null);

    await mk('A', { summary: { payableDays: 27 } }); // summary only
    await mk('B', { summary: { payableDays: 29.5, halfDay: 1 } }); // a half day in the payable days
    await mk('C', { summary: { payableDays: wd + 3 } }); // more than the pay period: capped
    await mk('D', { days: [firstDay], summary: { payableDays: 27 } }); // has a day mark: worked out from marks as before
    await mk('E', { summary: { payableDays: 27, periodFrom: '2026-04-02' } }); // not this pay period
    await mk('F', { summary: { payableDays: 20 } }); // HR override later
    await mk('G', {}); // nothing at all
    await mk('H', { summary: { payableDays: 10 } }); // re-imported with new figures later
    await mk('I', { summary: { payableDays: 0 } }); // a sheet that says 0 payable days
    await mk('J', {}); // two imports of the same period, the later wins
    await sum(P.J, { payableDays: 5, periodTo: cycle.to, importBatch: `zztest-old-${stamp}` }); // the real date
    await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: P.J.id, periodTo: cycle.to }, data: { updatedAt: new Date('2026-01-01T00:00:00Z') } }).catch(() => {});
    await sum(P.J, { payableDays: 22 }); // the "31" spelling, newer

    let a = await auto('A');
    ok('A1 summary only: days present = payable days', near(a.daysPresent, 27), a);
    ok('A2 LOP = payroll days - payable days', near(a.daysLop, wd - 27) && near(a.workingDays, wd), a);
    ok('A3 still source ATTENDANCE, and says it came from the summary', a.source === 'ATTENDANCE' && a.fromSummary && near(a.fromSummary.payable, 27) && a.fromSummary.sourceName === 'ZZTEST sheet', a.fromSummary);
    a = await auto('B');
    ok('B1 half day in the payable days: 29.5 present, LOP the rest', near(a.daysPresent, 29.5) && near(a.daysLop, wd - 29.5), a);
    a = await auto('C');
    ok('C1 payable days above the pay period are capped: all present, no LOP', near(a.daysPresent, wd) && near(a.daysLop, 0), a);
    a = await auto('D');
    ok('D1 somebody with a day mark is worked out from the marks, summary ignored', !a.fromSummary && !near(a.daysPresent, 27), a);
    a = await auto('E');
    ok('E1 a summary of another period is ignored (every working day unmarked = LOP, as before)', !a.fromSummary && near(a.daysPresent, 0), a);
    a = await auto('G');
    ok('G1 no summary, no marks: unchanged (not from summary)', !a.fromSummary && near(a.daysPresent, 0), a);
    a = await auto('I');
    ok('I1 a sheet that says 0 payable days gives 0 present and all LOP', a.fromSummary && near(a.daysPresent, 0) && near(a.daysLop, wd), a);
    a = await auto('J');
    ok('J1 the latest import of the same period is the one used', a.fromSummary && near(a.daysPresent, 22), a);

    // HR's override beats the summary
    await prisma.payrollAttendance.create({ data: { employeeId: P.F.id, month, year: 2026, monthNum: 4, workingDays: wd, daysPresent: 15, daysLop: wd - 15, reason: 'ZZTEST override' } });
    const f = (await E.attendanceInputs([P.F], month, policy)).map.get(P.F.id);
    ok('F1 HR override stands over the summary', f.source === 'OVERRIDE' && near(f.daysPresent, 15), f);

    // Calculate -> the record carries the summary's days
    await E.calculateMonth({ month, employeeIds: ids, actor: { id: null, name: 'ZZTEST' } });
    let r = await rec('A');
    ok('R1 Calculate stores the summary days on the record', r && near(r.daysPresent, 27) && near(r.daysLop, wd - 27) && r.attendanceSource === 'ATTENDANCE' && r.status === 'DRAFT', r && [r.daysPresent, r.daysLop, r.attendanceSource]);
    const ra = await rec('A'); const rd = await rec('D');
    ok('R2 pay follows the days (more LOP = less earned)', ra.lopDeduction > 0 && ra.earnedGross < ra.grossPay && rd.lopDeduction >= ra.lopDeduction - 1, [ra.lopDeduction, ra.earnedGross, rd.lopDeduction]);
    r = await rec('F');
    ok('R3 the overridden person keeps the override figures', r && near(r.daysPresent, 15) && r.attendanceSource === 'OVERRIDE', r && [r.daysPresent, r.attendanceSource]);

    // a new import of the same person's summary, then Calculate again: payroll follows (the founder's complaint)
    await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: P.H.id }, data: { payableDays: 26 } });
    await E.calculateMonth({ month, employeeIds: [P.H.id], actor: { id: null, name: 'ZZTEST' } });
    r = await rec('H');
    ok('R4 summary changed then Recalculate: payroll follows', r && near(r.daysPresent, 26) && near(r.daysLop, wd - 26), r && [r.daysPresent, r.daysLop]);

    // the attendance-inputs screen (route) shows the same figures
    const inputs = (await E.attendanceInputs([P.A, P.F], month, policy)).map;
    ok('R5 the attendance input list agrees with Calculate', near(inputs.get(P.A.id).daysPresent, 27) && inputs.get(P.F.id).source === 'OVERRIDE', null);

    // submitted records are never changed behind HR's back: only DRAFTs are recalculated
    await prisma.employeePayrollRun.update({ where: { id: (await rec('B')).id }, data: { status: 'PENDING_APPROVAL' } });
    await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: P.B.id }, data: { payableDays: 1 } });
    await E.calculateMonth({ month, employeeIds: [P.B.id], actor: { id: null, name: 'ZZTEST' } });
    r = await rec('B');
    ok('R6 a submitted record is not touched by Calculate', r && r.status === 'PENDING_APPROVAL' && near(r.daysPresent, 29.5), r && [r.status, r.daysPresent]);

    // the LOP dates screen explains it instead of saying attendance changed
    const full = await prisma.employee.findUnique({ where: { id: P.A.id } });
    const row = await rec('A');
    const b = await LB.forEntry({ ...row, employee: full }, { desk: true });
    ok('L1 LOP dates screen: says the days come from the imported summary', b.notes.some((n) => /attendance summary imported/.test(n)) && b.status !== 'attendance-changed', { status: b.status, notes: b.notes });
    ok('L2 ... with the payable days and LOP days', b.notes.some((n) => /27 payable day/.test(n)), b.notes);

    // an unmatched summary row (employeeId null) is never used
    const un = await prisma.attendanceHistorySummary.create({ data: { employeeRef: `ZZNONE${stamp}`, employeeId: null, matchStatus: 'Unmatched Employee', periodFrom: cycle.from, periodTo: cycle.to, payableDays: 30, importBatch: `zztest-${stamp}` } });
    const map = await SD.forPeople(ids, cycle, wd);
    ok('U1 an unmatched row is never used; only the matched people with a summary and no marks', !map.has(null) && map.has(P.A.id) && !map.has(P.D.id) && !map.has(P.E.id) && !map.has(P.G.id), [...map.keys()].length);
    await prisma.attendanceHistorySummary.delete({ where: { id: un.id } });

    // the summary is removed: back to the old way
    await prisma.attendanceHistorySummary.deleteMany({ where: { employeeId: P.A.id } });
    a = await auto('A');
    ok('X1 summary removed: back to working it out from marks (none)', !a.fromSummary && near(a.daysPresent, 0), a);
  } catch (err) {
    fail += 1; console.log('ERROR', String(err.stack || err).slice(-1500));
  } finally {
    const recs = await prisma.employeePayrollRun.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...recs.map((x) => x.id)] } }, { actorName: 'ZZTEST' }, { fieldLabel: { contains: 'ZZTEST Sum' } }] } });
    await prisma.employeePayrollRun.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.payrollAttendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.attendanceHistorySummary.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { importBatch: { contains: stamp } }] } });
    await prisma.attendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.employee.deleteMany({ where: { id: { in: ids } } }).catch((x) => console.log('cleanup employees', x.message.slice(-120)));
    if (!hadRun) await prisma.payrollRun.deleteMany({ where: { month, entries: { none: {} } } }).catch(() => {});
    console.log(`payroll-attendance-summary: ${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });

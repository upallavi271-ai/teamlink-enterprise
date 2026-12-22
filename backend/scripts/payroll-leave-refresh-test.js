#!/usr/bin/env node
// ---------------------------------------------------------------------------
// A LEAVE DECISION REACHES PAYROLL (founder 2026-12-22, NISH) - SANDBOX ONLY.
//
//   cd backend
//   DATABASE_URL="file:D:/.../prisma/sandbox.db" TEST_MODE=1 node -r dotenv/config scripts/payroll-leave-refresh-test.js
//
// Part 1, utils/attendanceSummaryDays.js: for a person paid from an imported attendance SUMMARY, a PAID leave approved AFTER the import adds
//   its days to the payable days; a leave decided before the import, a waiting / rejected / cancelled one, and an unpaid leave type add nothing.
// Part 2, utils/payrollLeaveRefresh.js: after a leave decision a DRAFT record is recalculated when the days change; a record HR typed the days
//   of, an edited / imported one and a submitted one are never changed (the people who set them are told, once); the switch turns it all off.
// Makes ZZLR employees and removes every row it made. Refuses to run against anything but a sandbox database.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
if (!/sandbox/i.test(String(process.env.DATABASE_URL || ''))) { console.error('Refusing to run: DATABASE_URL is not a sandbox database.'); process.exit(2); }
const prisma = require('../src/db');
const E = require('../src/utils/payrollEngine');
const PC = require('../src/utils/payrollCycle');
const SD = require('../src/utils/attendanceSummaryDays');
const LB = require('../src/utils/payrollLopBreakdown');
const RF = require('../src/utils/payrollLeaveRefresh');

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
  const ids = []; const P = {}; const leaveIds = []; const userIds = []; const typeIds = [];
  const day = (n) => PC.addDays(cycle.from, n); // n days into the pay period
  const T = (iso) => new Date(iso);
  const IMPORTED = T('2026-05-02T04:00:00Z'); // the sheet was imported at this moment
  const BEFORE = T('2026-05-01T04:00:00Z'); const AFTER = T('2026-05-03T04:00:00Z');
  const sheetTo = /-30$/.test(cycle.to) ? `${cycle.to.slice(0, 8)}31` : cycle.to;

  const mk = async (tag, { summary = null, marks = [] } = {}) => {
    const e = await prisma.employee.create({ data: { employeeCode: `ZZLR${tag}${stamp}`.toUpperCase(), name: `ZZTEST Lr ${tag}`, email: `zztest-lr-${tag}-${stamp}@example.test`, department: `ZZLR-${stamp}`, employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z') } });
    ids.push(e.id); P[tag] = e;
    const v = await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-01-01', payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
    await prisma.salaryStructure.create({ data: { employeeId: e.id, currentVersionId: v.id, payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
    for (const date of marks) await prisma.attendance.create({ data: { employeeId: e.id, date, status: 'Present' } });
    if (summary) {
      await prisma.attendanceHistorySummary.create({
        data: { employeeRef: e.employeeCode, employeeId: e.id, matchStatus: 'Matched', sourceName: 'ZZTEST sheet', periodFrom: cycle.from, periodTo: sheetTo, present: 18, weekOffs: 8, leaves: 1, halfDay: 0, publicHolidays: 0, payableDays: 27, importBatch: `zztest-${stamp}`, ...summary },
      });
      await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: e.id }, data: { updatedAt: IMPORTED } });
    }
    return e;
  };
  const leave = async (tag, o = {}) => {
    const from = o.from || day(5); const to = o.to || from;
    const l = await prisma.leaveRequest.create({
      data: { employeeId: P[tag].id, type: o.type || 'Casual', fromDate: from, toDate: to, days: o.days != null ? o.days : 1, reason: 'ZZTEST', status: o.status || 'Approved', decidedAt: o.decidedAt === undefined ? AFTER : o.decidedAt, decidedBy: 'ZZTEST' },
    });
    leaveIds.push(l.id); return l;
  };
  const setLeave = (l, data) => prisma.leaveRequest.update({ where: { id: l.id }, data });
  const sheet = async (tag) => (await SD.forPeople([P[tag].id], cycle, wd)).get(P[tag].id);
  const rec = (tag) => prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: P[tag].id, month } } });
  const calc = (tag) => E.calculateMonth({ month, employeeIds: [P[tag].id], actor: { id: null, name: 'ZZTEST' } });
  const refresh = async (l) => (await RF.refreshLeave(l.id)).find((r) => r.month === month) || null;
  const auditsOf = (tag) => prisma.auditLog.findMany({ where: { entityId: (rec(tag) && undefined) || undefined, actorName: 'Automatic (leave change)', fieldLabel: { contains: `ZZTEST Lr ${tag}` } } });

  try {
    ok('S00 a pay period with payroll days', wd > 20 && cycle.from && cycle.to, [cycle.from, cycle.to, wd]);

    // ---------------- Part 1: the sheet rule ----------------
    await mk('A', { summary: { payableDays: 27 } });
    let s = await sheet('A');
    ok('A0 no leave: the sheet alone (27 paid)', near(s.present, 27) && near(s.leaveAdded, 0), s);
    const la = await leave('A', { from: day(5), days: 1 });
    s = await sheet('A');
    ok('A1 a paid leave approved AFTER the import adds its day: 28 paid, LOP the rest', near(s.present, 28) && near(s.lop, wd - 28) && near(s.leaveAdded, 1) && s.leaveIds.includes(la.id), s);
    ok('A1b the sheet\'s own figure is still reported', near(s.payable, 27), s.payable);

    await setLeave(la, { decidedAt: BEFORE });
    s = await sheet('A');
    ok('A2 a leave decided BEFORE the import is in the sheet already: not added', near(s.present, 27) && near(s.leaveAdded, 0), s);
    await setLeave(la, { decidedAt: AFTER });

    for (const [st, extra] of [['Pending', { decidedAt: null }], ['Rejected', {}], ['Cancelled', {}]]) {
      await setLeave(la, { status: st, ...extra });
      s = await sheet('A');
      ok(`A3 a ${st} leave adds nothing`, near(s.present, 27), s);
    }
    await setLeave(la, { status: 'Approved', decidedAt: AFTER });
    s = await sheet('A');
    ok('A4 approved again: counted again', near(s.present, 28), s);

    const ut = await prisma.leaveType.create({ data: { code: `ZZLR${stamp}`.toUpperCase(), name: `ZZTEST Unpaid ${stamp}`, cap: 0, unit: 'unpaid' } });
    typeIds.push(ut.id);
    await setLeave(la, { type: ut.name });
    s = await sheet('A');
    ok('A5 an UNPAID leave type adds nothing', near(s.present, 27), s);
    await setLeave(la, { type: 'Casual', days: 0.5 });
    s = await sheet('A');
    ok('A6 a half day adds half a day', near(s.present, 27.5) && near(s.lop, wd - 27.5), s);
    await setLeave(la, { days: 1 });

    await mk('B', { summary: { payableDays: 29 } });
    await leave('B', { from: day(3), to: day(5), days: 3 });
    s = await sheet('B');
    ok('B1 paid days never pass the payroll days (29 + 3 -> all present, 1 counted)', near(s.present, wd) && near(s.lop, 0) && near(s.leaveAdded, wd - 29), s);

    await mk('C', { summary: { payableDays: 20 } });
    await leave('C', { from: cycle.to.slice(0, 8) + String(Math.max(1, Number(cycle.to.slice(8)) - 1)).padStart(2, '0'), to: PC.addDays(cycle.to, 2), days: 4 });
    s = await sheet('C');
    ok('C1 a leave across two pay periods adds only its share inside this one (2 of 4 days)', near(s.leaveAdded, 2), s);

    await mk('D', { summary: { payableDays: 27 } });
    const ld = await leave('D', { from: day(6), days: 1 });
    await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: P.D.id }, data: { updatedAt: T('2026-05-10T04:00:00Z') } });
    s = await sheet('D');
    ok('D1 the sheet imported AGAIN after the leave was approved: back in the sheet\'s hands', near(s.present, 27) && near(s.leaveAdded, 0), s);
    ok('D2 the leave is untouched by it', (await prisma.leaveRequest.findUnique({ where: { id: ld.id } })).status === 'Approved', null);

    // ---------------- Part 2: the refresh ----------------
    // a person paid from the sheet, a draft calculated, then the leave story the founder described
    await mk('R', { summary: { payableDays: 27 } });
    await calc('R');
    let r = await rec('R');
    ok('R0 draft calculated from the sheet: 27 paid', r && r.status === 'DRAFT' && near(r.daysPresent, 27) && r.attendanceSource === 'ATTENDANCE', r && [r.daysPresent, r.attendanceSource]);
    const net0 = r.netPay;
    const lr = await leave('R', { from: day(7), days: 1 });
    let x = await refresh(lr);
    r = await rec('R');
    ok('R1 leave approved: the draft is recalculated at once (28 paid, more net)', x && x.did === 'recalculated' && near(r.daysPresent, 28) && near(r.daysLop, wd - 28) && r.netPay > net0, { x, p: r.daysPresent, net: r.netPay });
    const audit = await prisma.auditLog.findMany({ where: { entityId: r.id, action: 'Payroll recalculated after a leave change' } });
    ok('R1b one line in the audit log, by "Automatic (leave change)", with before and after', audit.length === 1 && audit[0].actorName === 'Automatic (leave change)' && /present 27/.test(audit[0].fromValue) && /present 28/.test(audit[0].toValue) && /Casual leave/.test(audit[0].reason), audit);
    x = await refresh(lr);
    ok('R1c the same decision looked at again changes nothing', x && x.did === 'already right', x);

    await setLeave(lr, { status: 'Pending', decidedAt: null }); // REVOKED (waiting again)
    x = await refresh(lr);
    r = await rec('R');
    ok('R2 approval revoked: the draft goes back to 27 paid', x && x.did === 'recalculated' && near(r.daysPresent, 27) && near(r.netPay, net0), { x, p: r.daysPresent });
    await setLeave(lr, { status: 'Approved', decidedAt: AFTER });
    await refresh(lr);
    await setLeave(lr, { status: 'Rejected', decidedAt: AFTER }); // REJECTED
    x = await refresh(lr);
    r = await rec('R');
    ok('R3 approved then rejected: back to 27 paid', x && x.did === 'recalculated' && near(r.daysPresent, 27) && near(r.netPay, net0), { x, p: r.daysPresent });
    await setLeave(lr, { status: 'Approved', decidedAt: AFTER });
    await refresh(lr);
    await setLeave(lr, { status: 'Cancelled' }); // CANCELLED
    x = await refresh(lr);
    r = await rec('R');
    ok('R4 approved then cancelled: back to 27 paid', x && x.did === 'recalculated' && near(r.daysPresent, 27), { x, p: r.daysPresent });
    ok('R5 only this person\'s record changed (one record for the month made here)', (await prisma.employeePayrollRun.count({ where: { month, employeeId: { in: ids } } })) === 1, null);

    // HR typed the days: never changed, the person who typed them is told once
    const hr = await prisma.user.create({ data: { email: `zztest-lr-hr-${stamp}@example.test`, name: 'ZZTEST HR', role: 'HR', passwordHash: 'x' } });
    userIds.push(hr.id);
    await mk('H', { summary: { payableDays: 27 } });
    await prisma.payrollAttendance.create({ data: { employeeId: P.H.id, month, year: 2026, monthNum: 4, workingDays: wd, daysPresent: 27, daysLop: wd - 27, reason: 'ZZTEST typed', overriddenBy: hr.id, overriddenByName: 'ZZTEST HR' } });
    await calc('H');
    r = await rec('H');
    ok('H0 the record carries HR\'s typed days', r.attendanceSource === 'OVERRIDE' && near(r.daysPresent, 27), r.attendanceSource);
    const lh = await leave('H', { from: day(8), days: 1 });
    x = await refresh(lh);
    r = await rec('H');
    ok('H1 leave approved: the typed days are NOT changed', x && x.did === 'hand-set record kept' && near(r.daysPresent, 27) && r.attendanceSource === 'OVERRIDE', { x, p: r.daysPresent });
    ok('H1b the person who typed them is told once', x.told === true && (await prisma.notification.count({ where: { userId: hr.id, title: { contains: 'ZZTEST Lr H' } } })) === 1, x);
    const note = (await prisma.notification.findFirst({ where: { userId: hr.id, title: { contains: 'ZZTEST Lr H' } } })) || { message: '' };
    ok('H1c the message says what changed, both sets of days, that payroll was not changed, and opens Payroll', /approved/.test(note.message) && /present 27/.test(note.message) && /present 28/.test(note.message) && /not changed/.test(note.message) && /Open: \/payroll/.test(note.message), note.message);
    x = await refresh(lh);
    ok('H2 the same difference again: not told twice', x.told === false && (await prisma.notification.count({ where: { userId: hr.id, title: { contains: 'ZZTEST Lr H' } } })) === 1, x);
    await setLeave(lh, { status: 'Pending', decidedAt: null });
    x = await refresh(lh);
    ok('H3 leave revoked: attendance agrees with the typed days again, nobody told, the memory is cleared', x.told === false && !(await prisma.appSetting.findUnique({ where: { key: `${RF.FLAG_PREFIX}${r.id}` } })), x);
    await setLeave(lh, { status: 'Approved', decidedAt: AFTER });
    x = await refresh(lh);
    ok('H4 approved once more: told again (it is a new difference)', x.told === true && (await prisma.notification.count({ where: { userId: hr.id, title: { contains: 'ZZTEST Lr H' } } })) === 2, x);

    // a submitted record is never touched
    await mk('P', { summary: { payableDays: 27 } });
    await calc('P');
    await prisma.employeePayrollRun.update({ where: { id: (await rec('P')).id }, data: { status: 'PENDING_APPROVAL' } });
    const lp = await leave('P', { from: day(9), days: 1 });
    x = await refresh(lp);
    r = await rec('P');
    ok('P1 a submitted record is not changed', x && x.did === 'not a draft' && r.status === 'PENDING_APPROVAL' && near(r.daysPresent, 27), { x, s: r.status });
    ok('P1b ... and the people on the record are told', x.told === true, x);

    // nothing calculated for the month yet
    await mk('N', { summary: { payableDays: 27 } });
    const ln = await leave('N', { from: day(4), days: 1 });
    x = await refresh(ln);
    ok('N1 no record for the month: nothing is created', x && x.did === 'no record' && !(await rec('N')), x);

    // somebody with day marks: the same normal Calculate arithmetic
    const marks = []; for (let i = 0; i < 28; i += 1) { const d = day(i); const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); if (i !== 10 && dow !== 0) marks.push(d); }
    await mk('M', { marks });
    await calc('M');
    r = await rec('M');
    const lopBefore = r.daysLop;
    const lm = await leave('M', { from: day(10), type: 'Casual', days: 1 });
    x = await refresh(lm);
    r = await rec('M');
    const afterApprove = r.daysLop;
    console.log(`      (day-marks person: LOP before the leave ${lopBefore}, after it was approved ${afterApprove}, refresh said "${x && x.did}")`);
    ok('M1 a person with day marks: an approved leave on an unmarked day is recalculated into their draft (LOP drops)', x && x.did === 'recalculated' && afterApprove < lopBefore, { x, lopBefore, afterApprove });
    await setLeave(lm, { status: 'Rejected' });
    x = await refresh(lm);
    r = await rec('M');
    ok('M2 rejected: the draft follows and goes back to the LOP it had', x && x.did === 'recalculated' && near(r.daysLop, lopBefore), { x, lopBefore, afterApprove, now: r.daysLop });
    await setLeave(lm, { status: 'Pending', decidedAt: null });
    x = await refresh(lm);
    ok('M3 waiting again (revoked) behaves like not approved: nothing more to change', x && x.did === 'already right' && near((await rec('M')).daysLop, lopBefore), x);

    // the whole thing can be switched off
    await prisma.appSetting.upsert({ where: { key: RF.OFF_KEY }, update: { value: '1' }, create: { key: RF.OFF_KEY, value: '1' } });
    const before = (await rec('R')).daysPresent;
    await setLeave(lr, { status: 'Approved', decidedAt: AFTER });
    x = await RF.refreshLeave(lr.id);
    ok('Z1 switched off: nothing is looked at, nothing changes', x[0] && x[0].did === 'switched off' && near((await rec('R')).daysPresent, before), x);
    await prisma.appSetting.delete({ where: { key: RF.OFF_KEY } });

    // months a leave touches
    const mo = await RF.monthsOf(day(2), day(2));
    const two = await RF.monthsOf(cycle.to, PC.addDays(cycle.to, 2));
    ok('Z2 a one-day leave is in one payroll month; one that crosses the period end is in two', mo.length === 1 && mo[0] === month && two.length === 2 && two[0] === month, [mo, two]);

    // the LOP dates screen says it
    await setLeave(lr, { status: 'Approved', decidedAt: AFTER });
    await calc('R');
    const full = await prisma.employee.findUnique({ where: { id: P.R.id } });
    const b = await LB.forEntry({ ...(await rec('R')), employee: full }, { desk: true });
    ok('L1 the LOP dates screen tells that leave approved after the import adds paid days', b.notes.some((n) => /Leave approved after the sheet was imported adds 1 paid day/.test(n)), b.notes);
  } catch (err) {
    fail += 1; console.log('ERROR', String(err.stack || err).slice(-1800));
  } finally {
    const recs = await prisma.employeePayrollRun.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    const recIds = recs.map((x) => x.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...recIds, ...leaveIds] } }, { actorName: { in: ['ZZTEST', 'Automatic (leave change)'] } }, { fieldLabel: { contains: 'ZZTEST Lr' } }] } });
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { title: { contains: 'ZZTEST Lr' } }] } });
    await prisma.appSetting.deleteMany({ where: { OR: [{ key: { in: recIds.flatMap((id) => [`${RF.FLAG_PREFIX}${id}`, `payroll.edit:${id}`]) } }, { key: RF.OFF_KEY }] } });
    await prisma.employeePayrollRun.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.payrollAttendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.attendanceHistorySummary.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { importBatch: { contains: stamp } }] } });
    await prisma.attendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.employee.deleteMany({ where: { id: { in: ids } } }).catch((x) => console.log('cleanup employees', x.message.slice(-120)));
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch((x) => console.log('cleanup users', x.message.slice(-120)));
    await prisma.leaveType.deleteMany({ where: { id: { in: typeIds } } }).catch(() => {});
    if (!hadRun) await prisma.payrollRun.deleteMany({ where: { month, entries: { none: {} } } }).catch(() => {});
    console.log(`payroll-leave-refresh: ${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });

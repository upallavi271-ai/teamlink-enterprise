// A leave decision reaches payroll THROUGH THE REAL ROUTES (founder 2026-12-22). Sandbox only: TL_API=http://localhost:4091 (never 4010), TL_TEST_DB picks the copy.
// Run: TL_API=http://localhost:4091 JWT_SECRET=<the one the sandbox server uses> node scripts/payroll-leave-refresh-route-test.js
// Approve -> Revoke -> Reject of a leave of a person paid from an imported attendance summary: the DRAFT payroll record follows each decision by itself;
// a record HR typed the days of is left alone and its owner is told. Makes ZZTEST rows and removes them.
const Z = require('./lib/zzfix')('LRR');

const { prisma } = Z;
const E = require('../src/utils/payrollEngine');
const PC = require('../src/utils/payrollCycle');

const month = '2026-04';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, ms = 12000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(400); } };

(async () => {
  const leaves = []; const recs = [];
  try {
    const sa0 = await Z.mkUser('sa', { role: 'SUPER_ADMIN', hrmsRole: 'SUPER_ADMIN', atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false }, {});
    const sa = { u: sa0, token: await Z.mint(sa0) };
    const settings = await PC.getSettings();
    const cycle = PC.cycleOf(month, settings.cycle);
    const policy = await E.getPolicy();
    const wd = E.payrollWorkingDays(month, policy, cycle);
    const sheetTo = /-30$/.test(cycle.to) ? `${cycle.to.slice(0, 8)}31` : cycle.to;
    const person = async (tag) => {
      const u = await Z.mkUser(tag, { role: 'EMPLOYEE', hrmsRole: 'EMPLOYEE', atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false }, {});
      const e = await prisma.employee.update({ where: { userId: u.id }, data: { employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z') } });
      const v = await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-01-01', payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
      await prisma.salaryStructure.create({ data: { employeeId: e.id, currentVersionId: v.id, payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000 } });
      await prisma.attendanceHistorySummary.create({ data: { employeeRef: e.employeeCode, employeeId: e.id, matchStatus: 'Matched', sourceName: 'ZZTEST sheet', periodFrom: cycle.from, periodTo: sheetTo, present: 18, weekOffs: 8, leaves: 1, payableDays: 27, importBatch: `zztest-${Z.RUN}` } });
      await prisma.attendanceHistorySummary.updateMany({ where: { employeeId: e.id }, data: { updatedAt: new Date('2026-05-02T04:00:00Z') } });
      return { u, e, token: await Z.mint(u) };
    };
    const leave = async (who, d) => {
      const l = await prisma.leaveRequest.create({ data: { employeeId: who.e.id, type: 'Casual Leave', fromDate: d, toDate: d, days: 1, status: 'Pending', reason: 'practice' } });
      leaves.push(l.id); return l;
    };
    const rec = (who) => prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: who.e.id, month } } });
    const calc = async (who) => { await E.calculateMonth({ month, employeeIds: [who.e.id], actor: { id: null, name: 'ZZTEST' } }); const r = await rec(who); recs.push(r.id); return r; };
    const present = async (who) => Number((await rec(who)).daysPresent);
    const autoAudits = (who) => prisma.auditLog.count({ where: { entityId: (recs.at(-1) || 'none'), action: 'Payroll recalculated after a leave change' } });

    // ---- the person paid from the sheet
    const a = await person('a');
    const r0 = await calc(a);
    Z.check('A0 draft calculated from the sheet: 27 paid', r0.status === 'DRAFT' && Number(r0.daysPresent) === 27, [r0.status, r0.daysPresent]);
    const l1 = await leave(a, PC.addDays(cycle.from, 7));

    const ap = await Z.call('PATCH', `/api/leave/${l1.id}/decision`, sa.token, { status: 'Approved', approvalReason: 'ok' });
    Z.check('B1 the Super Admin approves the leave (the route works as before)', ap.status === 200 && (await prisma.leaveRequest.findUnique({ where: { id: l1.id } })).status === 'Approved', [ap.status, ap.text.slice(0, 200)]);
    Z.check('B2 ... and the DRAFT payroll record is recalculated by itself: 28 paid', !!(await until(async () => (await present(a)) === 28)), await present(a));

    const rv = await Z.call('POST', `/api/leave/${l1.id}/revoke`, sa.token, { reason: 'came to work that day' });
    Z.check('C1 the approval is revoked (the route works as before)', rv.status === 200, [rv.status, rv.text.slice(0, 200)]);
    Z.check('C2 ... the record goes back to 27 paid, by itself', !!(await until(async () => (await present(a)) === 27)), await present(a));

    const rj = await Z.call('PATCH', `/api/leave/${l1.id}/decision`, sa.token, { status: 'Rejected', rejectReason: 'not allowed' });
    Z.check('D1 the waiting leave is rejected (the route works as before)', rj.status === 200 && (await prisma.leaveRequest.findUnique({ where: { id: l1.id } })).status === 'Rejected', [rj.status, rj.text.slice(0, 200)]);
    await sleep(3500);
    Z.check('D2 ... the record stays at 27 paid', (await present(a)) === 27, await present(a));
    const audits = await prisma.auditLog.findMany({ where: { entityId: r0.id, action: 'Payroll recalculated after a leave change' } });
    Z.check('D3 the audit log has the two recalculations (27 -> 28 and 28 -> 27), by "Automatic (leave change)"', audits.length === 2 && audits.every((x) => x.actorName === 'Automatic (leave change)'), audits.map((x) => [x.fromValue, x.toValue]));

    // ---- a person whose days HR typed
    const h = await person('h');
    const hr = await Z.mkUser('hrk', { role: 'HR', hrmsRole: 'HR', atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false }, {});
    await prisma.payrollAttendance.create({ data: { employeeId: h.e.id, month, year: 2026, monthNum: 4, workingDays: wd, daysPresent: 27, daysLop: wd - 27, reason: 'ZZTEST typed', overriddenBy: hr.id, overriddenByName: 'ZZTEST HR' } });
    const rh = await calc(h);
    Z.check('E0 the record carries the typed days', rh.attendanceSource === 'OVERRIDE' && Number(rh.daysPresent) === 27, rh.attendanceSource);
    const l2 = await leave(h, PC.addDays(cycle.from, 8));
    const ap2 = await Z.call('PATCH', `/api/leave/${l2.id}/decision`, sa.token, { status: 'Approved', approvalReason: 'ok' });
    Z.check('E1 the leave is approved', ap2.status === 200, [ap2.status, ap2.text.slice(0, 160)]);
    const told = await until(async () => (await prisma.notification.count({ where: { userId: hr.id, title: { startsWith: 'Payroll days need a look' } } })) === 1);
    Z.check('E2 the person who typed the days is told (a bell message that opens Payroll)', !!told, null);
    Z.check('E3 ... and the record is NOT changed', (await present(h)) === 27 && (await rec(h)).attendanceSource === 'OVERRIDE', await present(h));
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    try {
      const ids = Z.made.emps;
      const all = await prisma.employeePayrollRun.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
      const recIds = [...all.map((x) => x.id), ...recs];
      await prisma.approvalStep.deleteMany({ where: { recordId: { in: leaves } } });
      await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...leaves, ...recIds, ...ids] } }, { actorName: { in: ['ZZTEST', 'Automatic (leave change)'] } }] } });
      await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: Z.made.users } }, { title: { startsWith: 'Payroll days need a look' }, message: { contains: 'ZZTEST' } }] } });
      await prisma.appSetting.deleteMany({ where: { key: { in: recIds.flatMap((id) => [`payroll.leaveflag:${id}`, `payroll.edit:${id}`]) } } });
      await prisma.employeePayrollRun.deleteMany({ where: { employeeId: { in: ids } } });
      await prisma.payrollAttendance.deleteMany({ where: { employeeId: { in: ids } } });
      await prisma.attendanceHistorySummary.deleteMany({ where: { importBatch: { contains: Z.RUN } } });
      await prisma.leaveRequest.deleteMany({ where: { id: { in: leaves } } });
      await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: ids } } });
      await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: ids } } });
      await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: ids } } });
    } catch (e) { console.log('cleanup problem', String(e.message).slice(0, 200)); }
    await Z.cleanup().catch((e) => console.log('cleanup problem', String(e.message).slice(0, 160)));
    console.log(`payroll-leave-refresh-route: ${Z.pass} passed, ${Z.fail} failed`);
    await Z.finish();
  }
})();

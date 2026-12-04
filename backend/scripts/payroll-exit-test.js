'use strict';
// Exited people and the payroll (utils/payrollExit.js) - SANDBOX ONLY:  node -r dotenv/config scripts/payroll-exit-test.js
// Makes its own ZZTEST people in a department of their own and removes them again.
const prisma = require('../src/db');
const D = require('../src/utils/attendanceDays');
const PC = require('../src/utils/payrollCycle');
const E = require('../src/utils/payrollEngine');
const PX = require('../src/utils/payrollExit');

let pass = 0;
let fail = 0;
const ok = (id, cond, info = '') => { if (cond) { pass += 1; } else { fail += 1; console.log(`FAIL ${id} ${info}`); } };

(async () => {
  if (!/sandbox/i.test(String(process.env.DATABASE_URL || ''))) throw new Error('Refusing to run: DATABASE_URL is not a sandbox database.');
  const stamp = Date.now().toString(36);
  const dept = `ZZEXIT-${stamp}`;
  const month = '2026-12';
  const settings = await PC.getSettings();
  const cycle = PC.cycleOf(month, settings.cycle);
  const cfg = await prisma.hrConfig.findFirst();
  const offs = D.weeklyOffs(cfg);
  const holidays = new Set((await prisma.holiday.findMany()).map((h) => String(h.date).slice(0, 10)));
  const working = D.eachDay(cycle.from, D.localDate()).filter((d) => d <= cycle.to && !holidays.has(d) && !offs.has(new Date(`${d}T00:00:00Z`).getUTCDay()));
  const [d1, d2, d3, d4] = working;
  const hadRun = !!(await prisma.payrollRun.findUnique({ where: { month } }));
  const ids = [];
  const P = {};
  const mk = async (tag, days) => {
    const e = await prisma.employee.create({ data: { employeeCode: `ZZX${tag}${stamp}`.toUpperCase(), name: `ZZTEST Exit ${tag}`, email: `zztest-exit-${tag}-${stamp}@example.test`, department: dept, employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z') } });
    ids.push(e.id); P[tag] = e;
    const v = await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-01-01', payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000, employeePf: 1200, employerPf: 1200, professionalTax: 150, gratuity: 481 } });
    await prisma.salaryStructure.create({ data: { employeeId: e.id, currentVersionId: v.id, payMode: 'Package', ctc: 240000, basic: 10000, hra: 4000, bonus: 1000, specialAllowance: 5000, employeePf: 1200, employerPf: 1200, professionalTax: 150, gratuity: 481, effectiveFrom: '2026-01-01' } });
    for (const date of days) await prisma.attendance.create({ data: { employeeId: e.id, date, status: 'Present' } }); // eslint-disable-line no-await-in-loop
    return e;
  };
  const rec = (tag) => prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId: P[tag].id, month } } });
  const status = (tag, employmentStatus) => prisma.employee.update({ where: { id: P[tag].id }, data: { employmentStatus } });
  const lastDay = (tag, date) => prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: P[tag].id, title: 'ZZTEST resignation', status: 'Relieved', date } });
  const calc = (extra = {}) => E.calculateMonth({ month, employeeIds: ids, actor: { id: null, name: 'ZZTEST' }, ...extra });

  try {
    ok('S00', cycle.custom && working.length >= 8, JSON.stringify([cycle.from, cycle.to, working.length]));
    await mk('A', [d1, d2, d3]); // came 3 days, then exited with a last working day
    await mk('B', []); // never came, exited
    await mk('C', [d1, d2]); // came 2 days, exited, no last working day on file
    await mk('D', []); // exited, never came, but the record is imported
    await mk('E', []); // on notice: not exited
    await mk('F', []); // exited, never came, record already approved
    await mk('G', []); // relieved before the pay period
    await mk('H', []); // exited, HR typed the days
    await mk('I', []); // exited, never came, an incentive is owed
    await calc();
    const first = {};
    for (const t of Object.keys(P)) first[t] = await rec(t); // eslint-disable-line no-await-in-loop
    ok('S01', Object.values(first).every((r) => r && r.status === 'DRAFT'), 'all calculated while active');

    await prisma.employeePayrollRun.update({ where: { id: first.F.id }, data: { status: 'APPROVED' } });
    await prisma.employeePayrollRun.update({ where: { id: first.D.id }, data: { importNote: 'ZZTEST import' } });
    await prisma.employeePayrollRun.update({ where: { id: first.I.id }, data: { incentive: 500 } });
    for (const t of ['A', 'B', 'C', 'D', 'F', 'H', 'I']) await status(t, 'Exited'); // eslint-disable-line no-await-in-loop
    await status('E', 'Notice Period');
    await status('G', 'Relieved');
    await lastDay('A', d4);
    await lastDay('G', D.eachDay('2026-11-01', cycle.from).slice(-7)[0]);
    await prisma.payrollAttendance.create({ data: { employeeId: P.H.id, month, year: 2026, monthNum: 12, workingDays: 31, daysPresent: 5, daysLop: 20, reason: 'ZZTEST' } });

    const dry = await calc({ dryRun: true });
    ok('P01', !!(await rec('B')) && dry.skipped.some((x) => x.employeeId === P.B.id && /no day attended/i.test(x.reason)), 'a preview removes nothing');
    ok('P02', (await PX.removeNoShow({ month: '2026-10' })).length === 0, 'older months are never touched');

    const removed = await PX.removeNoShow({ month, employeeWhere: { id: { in: ids } } });
    const names = removed.map((r) => r.employeeId).sort();
    ok('R01', JSON.stringify(names) === JSON.stringify([P.B.id, P.G.id].sort()), JSON.stringify(removed.map((r) => r.name)));
    ok('R02', !(await rec('B')) && !(await rec('G')));
    for (const t of ['A', 'C', 'D', 'E', 'F', 'H', 'I']) ok(`R03-${t}`, !!(await rec(t)), 'kept'); // eslint-disable-line no-await-in-loop
    const log = await prisma.auditLog.findFirst({ where: { entityId: first.B.id, action: 'Payroll record removed: exited, no day attended' } });
    ok('R04', log && JSON.parse(log.fromValue).netPay === first.B.netPay, 'the removed record is kept in the audit trail');

    await calc();
    ok('C01', !(await rec('B')) && !(await rec('G')), 'Calculate does not bring them back');
    const a = await rec('A');
    ok('C02', a && a.daysPresent === 3 && a.netPay < first.A.netPay && a.daysLop > first.A.daysLop, JSON.stringify([a && a.daysPresent, a && a.netPay, first.A.netPay]));
    const c = await rec('C');
    const afterC = D.eachDay(d2, cycle.to).length - 1;
    ok('C03', c && c.daysPresent === 2 && c.daysLop >= afterC && c.netPay < first.C.netPay, JSON.stringify({ present: c && c.daysPresent, lop: c && c.daysLop, afterC, net: c && c.netPay, was: first.C.netPay }));
    const f = await rec('F');
    ok('C04', f.status === 'APPROVED' && f.netPay === first.F.netPay, 'an approved record is untouched');
    ok('C05', (await rec('D')).netPay === first.D.netPay, 'an imported record is untouched');
    const e = await rec('E');
    ok('C06', e && e.status === 'DRAFT' && e.netPay > 0, 'somebody on notice stays');
    const h = await rec('H');
    ok('C07', h && h.daysPresent === 5, JSON.stringify([h && h.daysPresent]));
    ok('C08', !!(await rec('I')), 'money still owed keeps the record');

    // ---- A. a resignation still WAITING for approval is not a last working day
    const J = await mk('J', [d1, d2, d3, d4]);
    await status('J', 'Notice Period');
    await prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: J.id, title: 'ZZTEST pending resignation', status: 'Pending Approval', date: d2 } });
    const je = await prisma.employee.findUnique({ where: { id: J.id } });
    ok('A01', !(await E.leaversIn([je], cycle)).has(J.id), 'a pending date is not used');
    await calc();
    const j = await rec('J');
    ok('A02', j && j.daysPresent === 4 && j.netPay > 0, JSON.stringify([j && j.daysPresent, j && j.netPay]));
    await prisma.employeeRecord.updateMany({ where: { employeeId: J.id }, data: { status: 'Accepted' } });
    ok('A03', (await E.leaversIn([je], cycle)).get(J.id) === d2, 'an approved date is used');

    // ---- B. days after the last working day are apart from LOP (A: left on d4, came d1-d3)
    const JD = require('../src/utils/payrollJoinDays');
    const aRec = await rec('A');
    const split = await JD.splitter();
    const s = await split(month, aRec, P.A.dateOfJoining);
    const afterDays = D.eachDay(d4, cycle.to).length - 1;
    ok('B01', s && s.leftOn === d4 && s.afterDays === afterDays && s.lopDays === Math.round((aRec.daysLop - afterDays) * 100) / 100 && s.daysFromJoining === aRec.workingDays - afterDays && s.periodTo === d4 && s.word === 'leaving', JSON.stringify([s, aRec.daysLop, afterDays]));
    ok('B02', s.paidDays === Math.round((aRec.workingDays - aRec.daysLop) * 100) / 100, 'paid days are unchanged');
    const early = await split(month, { workingDays: aRec.workingDays, daysLop: 0, employeeId: P.A.id }, P.A.dateOfJoining);
    ok('B03', early === null, 'a record that does not take those days off is not split');
    ok('B04', /last working day/.test(JD.tooFew('X', s, 0) || ''), JD.tooFew('X', s, 0));
    const box = await require('../src/utils/payrollLopBreakdown').forEntry(await prisma.employeePayrollRun.findUnique({ where: { id: aRec.id }, include: { employee: true } }), { desk: true });
    ok('B05', box.join && box.join.leftOn === d4 && box.terms.afterLeaving === 0 && box.dates.every((x) => x.date <= d4) && box.record.daysLop === s.lopDays, JSON.stringify([box.record.daysLop, s.lopDays, box.dates.map((x) => x.date).slice(-3)]));

    // marked exited later -> the sweep takes the record off
    await status('E', 'Exited');
    const swept = await PX.sweepOnce();
    ok('W01', swept.some((r) => r.employeeId === P.E.id) && !(await rec('E')), JSON.stringify(swept.filter((r) => ids.includes(r.employeeId)).map((r) => r.name)));
    ok('W02', !!(await rec('A')) && !!(await rec('C')), 'those who came stay');
  } catch (err) {
    fail += 1; console.log('ERROR', String(err.stack || err).slice(-1500));
  } finally {
    const recs = await prisma.employeePayrollRun.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...recs.map((r) => r.id)] } }, { actorName: 'ZZTEST' }, { fieldLabel: { contains: 'ZZTEST Exit' } }] } });
    await prisma.employeePayrollRun.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.payrollAttendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.attendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.employeeRecord.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.employee.deleteMany({ where: { id: { in: ids } } }).catch((x) => console.log('cleanup employees', x.message.slice(-120)));
    if (!hadRun) await prisma.payrollRun.deleteMany({ where: { month, entries: { none: {} } } }).catch(() => {});
    console.log(`payroll-exit: ${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });

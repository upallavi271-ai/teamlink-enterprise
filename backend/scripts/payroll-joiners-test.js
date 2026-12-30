// NEW JOINERS UNDER 5 DAYS PRESENT (utils/payrollJoiners.js). Part 1 is pure; part 2 runs on the LOCAL TEST SERVER ONLY:
//   npm run sandbox -- --keep --detach --no-watch     then     TL_API=http://localhost:4011 node scripts/payroll-joiners-test.js
const Z = require('./lib/zzfix')('JOIN');
const JN = require('../src/utils/payrollJoiners');
const { payrollCalc } = require('../src/utils/payrollCalc');

const M = (month, present, hasRecord = false) => ({ month, present, hasRecord });
const dec = '2026-12';
const jan = '2027-01';

(async () => {
  const { prisma } = Z;
  // ---- the rule by itself ----------------------------------------------------------------------------
  let x = JN.decide(5, [M(dec, 3)]);
  Z.check('R1 3 days present: held', x.held && x.total === 3, x);
  x = JN.decide(5, [M(dec, 5)]);
  Z.check('R2 5 days present: paid', !x.held && !x.carry.length, x);
  x = JN.decide(5, [M(dec, 3), M(jan, 20)]);
  Z.check('R3 3 then 20: paid, December carried', !x.held && x.carry.length === 1 && x.carry[0].month === dec, x);
  x = JN.decide(5, [M(dec, 2), M(jan, 1.5)], { gone: true, possible: 20 });
  Z.check('R4 left with 3.5 days in all: never paid', x.held && x.total === 3.5, x);
  x = JN.decide(5, [M(dec, 2, true), M(jan, 1)]);
  Z.check('R5 already on a record: not held again', !x.held && !x.carry.length, x);
  x = JN.decide(5, [M(dec, 2)], { possible: 3 });
  Z.check('R6 pay period still open and can reach 5: not held yet', !x.held, x);
  x = JN.decide(5, [M(dec, 9), M(jan, 20)]);
  Z.check('R7 enough days but that month was never calculated: not carried by itself', !x.held && !x.carry.length, x);
  x = JN.decide(5, [M('2026-12', 1), M('2027-01', 1), M('2027-02', 10)]);
  Z.check('R8 two held months are both carried', !x.held && x.carry.map((c) => c.month).join() === '2026-12,2027-01', x);
  const rules = { payMode: 'Package', pf: { basicRef: 6000, employeeFull: 720, employerFull: 720, gratuityFull: 289 }, carried: { pfEmployee: 72, pfEmployer: 72, gratuity: 29 } };
  const c = { workingDays: 30, daysLop: 0, basic: 6000, hra: 2400, bonus: 1000, specialAllowance: 4150, extraEarn: [1355], manual: {} };
  const r = payrollCalc(c, rules);
  const plain = payrollCalc(c, { ...rules, carried: undefined });
  Z.check('R9 carried PF is added on top, and only PF / gratuity move', r.pfEmployee === plain.pfEmployee + 72 && r.pfEmployer === plain.pfEmployer + 72 && r.gratuity === plain.gratuity + 29 && r.netPay === plain.netPay - 72 && r.grossPay === plain.grossPay, [plain.pfEmployee, r.pfEmployee, plain.netPay, r.netPay]);

  // ---- through payroll, on the test server ----------------------------------------------------------
  const E = require('../src/utils/payrollEngine');
  const PEdit = require('../src/utils/payrollEdit');
  const { missingFor } = require('../src/utils/payrollMissing');
  const had = await prisma.appSetting.findUnique({ where: { key: JN.KEY } });
  // TeamLink's own pay period (16th - 15th), so December is over whatever the test copy was set to
  const PC = require('../src/utils/payrollCycle');
  const hadCycle = await prisma.appSetting.findUnique({ where: { key: 'payroll.cycle' } });
  const setting = (key, value) => prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  await setting('payroll.cycle', JSON.stringify({ startDay: 16, effectiveFrom: '2026-09' }));
  await PC.getSettings({ fresh: true });
  const hadRuns = new Map();
  for (const m of [dec, jan]) hadRuns.set(m, await prisma.payrollRun.findUnique({ where: { month: m } }));
  const people = [];
  const rule = async (on) => {
    if (!on) { await prisma.appSetting.deleteMany({ where: { key: JN.KEY } }); return; }
    const value = JSON.stringify({ days: 5, from: dec });
    await prisma.appSetting.upsert({ where: { key: JN.KEY }, update: { value }, create: { key: JN.KEY, value } });
  };
  try {
    const sa = await Z.mkUser('sa', { role: 'SUPER_ADMIN', hrmsRole: 'SUPER_ADMIN', hrmsAccess: true, accountsAccess: true }, {});
    const actor = { id: sa.id, name: sa.name };
    const mk = async (tag, joined, status, present) => {
      const u = await Z.mkUser(tag, { role: 'EMPLOYEE' }, {});
      const e = await prisma.employee.findFirst({ where: { userId: u.id } });
      await prisma.employee.update({ where: { id: e.id }, data: { dateOfJoining: new Date(`${joined}T00:00:00Z`), employmentStatus: status } });
      await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-12-01', payMode: 'Package', ctc: 180000, basic: 6000, hra: 2400, bonus: 1000, specialAllowance: 4150, employeePf: 720, employerPf: 720, gratuity: 289, professionalTax: 0, esiApplicable: true } });
      await prisma.payrollAttendance.create({ data: { month: dec, year: 2026, monthNum: 12, employeeId: e.id, workingDays: 30, daysPresent: present, daysLop: 30 - present, reason: 'ZZTEST' } });
      people.push(e.id);
      return e.id;
    };
    const a = await mk('a', '2026-12-13', 'Active', 3);
    const b = await mk('b', '2026-12-01', 'Exited', 2);
    const good = await mk('c', '2026-12-01', 'Active', 8);
    const d = await mk('d', '2026-12-10', 'Active', 2);
    const rec = (id, month) => prisma.employeePayrollRun.findFirst({ where: { employeeId: id, month }, include: { employee: true } });

    await rule(false);
    await E.calculateMonth({ month: dec, employeeIds: [d], actor });
    Z.check('1 rule off: a 2-day joiner gets a record, as before', !!(await rec(d, dec)));
    await rule(true);

    const first = await E.calculateMonth({ month: dec, employeeIds: [a, b, good, d], actor });
    const why = (id) => (first.skipped.find((s) => s.employeeId === id) || {}).reason || '';
    Z.check('2 December: 3 days present is held, with the reason', !(await rec(a, dec)) && /3 of 5 days/.test(why(a)), why(a));
    Z.check('3 December: left with 2 days is not on the payroll', !(await rec(b, dec)) && /left with 2 day/.test(why(b)), why(b));
    Z.check('4 December: 8 days present is paid as usual', !!(await rec(good, dec)) && (await rec(good, dec)).arrears === 0);
    const gone = await prisma.auditLog.count({ where: { action: 'Payroll record removed: new joiner under the minimum days', fieldLabel: { contains: (await prisma.employee.findUnique({ where: { id: d } })).employeeCode } } });
    Z.check('5 the Draft made before the rule comes off, kept in the audit trail', !(await rec(d, dec)) && gone >= 1, gone);
    const list = await missingFor({ month: dec, haveIds: [good] });
    const row = list.find((m) => m.employeeId === a);
    Z.check('6 "no salary record" list says Held and offers no Calculate', row && row.code === 'JOINER_HELD' && row.canCalculate === false, row);

    // January: a has attended 20 days
    await prisma.payrollAttendance.create({ data: { month: jan, year: 2027, monthNum: 1, employeeId: a, workingDays: 31, daysPresent: 20, daysLop: 5, reason: 'ZZTEST' } });
    await prisma.payrollAttendance.create({ data: { month: jan, year: 2027, monthNum: 1, employeeId: good, workingDays: 31, daysPresent: 20, daysLop: 5, reason: 'ZZTEST' } });
    await prisma.payrollAttendance.create({ data: { month: jan, year: 2027, monthNum: 1, employeeId: b, workingDays: 31, daysPresent: 0, daysLop: 31, reason: 'ZZTEST' } });
    await E.calculateMonth({ month: jan, employeeIds: [a, b, good], actor });
    const ja = await rec(a, jan);
    const state = await PEdit.readState(ja.id);
    const line = (state.extras.earnings || []).find((l) => l.adj === `join-${dec}`);
    const decRow = E.computeEntry({ version: await prisma.salaryStructureVersion.findFirst({ where: { employeeId: a } }), att: { workingDays: 30, daysPresent: 3, daysLop: 27 }, policy: E.forMonth(await E.getPolicy(), dec) });
    const gj = await rec(good, jan);
    Z.check('7 January carries December as one named line', line && line.amount === decRow.earnedGross && ja.arrears === decRow.earnedGross && /Joining days of December 2026 \(3 present\)/.test(line.label), [line, ja.arrears, decRow.earnedGross]);
    Z.check('8 December PF rides on it (employee and company)', ja.pfEmployee === gj.pfEmployee + decRow.pfEmployee && ja.pfEmployer === gj.pfEmployer + decRow.pfEmployer && decRow.pfEmployee > 0, [ja.pfEmployee, gj.pfEmployee, decRow.pfEmployee]);
    Z.check('9 net = gross less the deductions', ja.netPay === ja.grossPay - ja.totalDeductions, [ja.grossPay, ja.totalDeductions, ja.netPay]);
    Z.check('10 someone paid in December carries nothing', gj.arrears === 0, gj.arrears);
    Z.check('11 left with 2 days: still nothing in January', !(await rec(b, jan)));

    const token = await Z.mint(sa);
    const ed = await Z.call('GET', `/api/payroll/entries/${ja.id}/edit`, token);
    Z.check('12 edit screen: nothing reads as typed by hand', ed.status === 200 && ed.body.drift.length === 0, [ed.status, ed.body && ed.body.drift, ed.body && ed.body.error]);
    const det = await Z.call('GET', `/api/payroll/entries/${ja.id}`, token);
    const lines = det.body && det.body.lines;
    Z.check('13 Details adds up, names the line and the joining PF', det.status === 200 && lines.addsUp && lines.earnings.some((l) => /Joining days/.test(l.label)) && lines.deductions.some((l) => l.key === 'pf' && /joining days/.test(l.how)), [det.status, lines && lines.gap, lines && lines.deductions.map((l) => [l.key, l.how])]);
    // the edit window's own arithmetic (the same payrollCalc, the server's rules), with one line added
    const before = [ja.pfEmployee, ja.netPay, ja.arrears];
    const cm = ed.body.components;
    const own = payrollCalc({ ...cm, extraEarn: [...cm.earnings.map((l) => l.amount), 100], extraDed: cm.deductions.map((l) => l.amount) }, ed.body.rules);
    const totals = { grossPay: own.grossPay, earnedGross: own.earnedGross, totalDeductions: own.totalDeductions, netPay: own.netPay, ctc: own.earnedGross + own.pfEmployer + own.esiEmployer + own.gratuity };
    const save = await Z.call('PUT', `/api/payroll/entries/${ja.id}/edit`, token, { reason: 'ZZ add a line', fields: {}, earnings: [{ label: 'ZZ extra', amount: 100 }], deductions: [], totals, version: ed.body.version });
    const after = await rec(a, jan);
    const kept = (await PEdit.readState(ja.id)).extras.earnings.some((l) => l.adj === `join-${dec}`);
    Z.check('14 saving from the edit screen keeps the line and its PF', save.status === 200 && kept && after.pfEmployee === before[0] && after.arrears === before[2] + 100 && after.netPay === own.netPay, [save.status, save.body && save.body.error, before, [after.pfEmployee, after.netPay, after.arrears]]);
    await prisma.appSetting.deleteMany({ where: { key: `payroll.edit:${ja.id}` } });
    await E.calculateMonth({ month: jan, employeeIds: [a], actor });
    await E.calculateMonth({ month: jan, employeeIds: [a], actor });
    const again = await rec(a, jan);
    Z.check('15 calculating again does not add it twice', again.arrears === before[2] && again.pfEmployee === before[0], [again.arrears, again.pfEmployee]);
    const redo = await E.calculateMonth({ month: dec, employeeIds: [a], actor });
    Z.check('16 December calculated again: still held', !(await rec(a, dec)) && redo.skipped.length === 1, redo.skipped);
  } catch (err) {
    Z.check('no error', false, String(err.stack || err).slice(0, 1200));
  } finally {
    const runs = await prisma.employeePayrollRun.findMany({ where: { employeeId: { in: people } }, select: { id: true } });
    await prisma.appSetting.deleteMany({ where: { key: { in: runs.map((r) => `payroll.edit:${r.id}`) } } });
    await prisma.employeePayrollRun.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.payrollAttendance.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: people } } });
    await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: people } } }).catch(() => {});
    for (const m of [dec, jan]) {
      if (!hadRuns.get(m)) await prisma.payrollRun.deleteMany({ where: { month: m } });
      else await E.refreshMonthRun(m, null);
    }
    if (had) await prisma.appSetting.upsert({ where: { key: JN.KEY }, update: { value: had.value }, create: { key: JN.KEY, value: had.value } });
    else await prisma.appSetting.deleteMany({ where: { key: JN.KEY } });
    if (hadCycle) await setting('payroll.cycle', hadCycle.value);
    else await prisma.appSetting.deleteMany({ where: { key: 'payroll.cycle' } });
    await Z.cleanup();
    await prisma.$disconnect();
    console.log(`SUMMARY pass=${Z.pass} fail=${Z.fail}`);
    process.exit(Z.fail ? 1 : 0);
  }
})();

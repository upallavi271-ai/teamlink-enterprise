// THE PAYROLL DOWNLOAD AS THE FORMULA SHEET (utils/payrollSheet.js) and WHO IS NOT ON A MONTH (utils/payrollOff.js).
// Part 1 is pure; part 2 runs on the LOCAL TEST SERVER ONLY:
//   npm run sandbox -- --keep --detach --no-watch     then     TL_API=http://localhost:4011 node scripts/payroll-sheet-test.js
// SHEET_OUT=<file> keeps the downloaded workbook (test copy of real data: keep it private, delete it after).
const fs = require('fs');
const ExcelJS = require('exceljs');
const Z = require('./lib/zzfix')('SHEET');
const PS = require('../src/utils/payrollSheet');
const OFF = require('../src/utils/payrollOff');

const month = '2026-12';

(async () => {
  const { prisma } = Z;
  // ---- the sheet's arithmetic by itself ---------------------------------------------------------------
  const rules = PS.sheetRules({ employeePfMonthlyCap: 3000, employerPfMonthlyCap: 3000, pfFixedAtLimit: true });
  const input = { D: 'Package', E: 25000, F: 'No', G: 30, H: 0, I: 0, J: 0 };
  const std = { K: 10000, L: 4000, M: 1000, O: 23319, P: 0, Q: 23319, R: 1200, S: 0, T: 200, U: 0, X: 21919, Y: 1200, Z: 0, AA: 481 };
  let p = PS.planRow(input, std, rules);
  Z.check('S1 a standard package: every figure comes from the formulas', Object.keys(p.typed).length === 0 && p.values.X === 21919 && p.values.N === 8319, p.typed);
  p = PS.planRow(input, { ...std, K: 12500, L: 5000, R: 1500, X: 21619, Y: 1500, AA: 601, O: 22900, Q: 22900 }, rules);
  Z.check('S2 an own structure: those figures are typed and net pay is the record\'s', p.typed.K === 12500 && p.typed.X === undefined && p.values.X === 21619, [p.typed, p.values.X]);
  p = PS.planRow(input, { ...std, X: 20000 }, rules);
  Z.check('S3 another cut on the record goes to Other, net pay matches', p.typed.V === 1919 && p.values.X === 20000, [p.typed, p.values.X]);
  p = PS.planRow({ ...input, D: 'Stipend', E: 10000, H: 6, F: 'Auto' }, { K: 0, L: 0, M: 0, O: 10000, P: 2000, Q: 8000, R: 0, S: 0, T: 0, U: 0, X: 8000, Y: 0, Z: 0, AA: 0 }, rules);
  Z.check('S4 a stipend with unpaid days', Object.keys(p.typed).length === 0 && p.values.X === 8000, p.typed);

  // ---- who is not on a month -----------------------------------------------------------------------------
  const cycle = { from: '2026-11-16', to: '2026-12-15' };
  const d = OFF.decide([{ id: 'a', dateOfJoining: new Date('2026-12-23') }, { id: 'b', dateOfJoining: new Date('2026-12-15') }, { id: 'c', dateOfJoining: null }, { id: 'x', dateOfJoining: new Date('2026-01-01') }], cycle, { x: 'why' });
  Z.check('S5 joins after the period = off; on the last day or no date = on; named = off', d.get('a').code === 'NOT_JOINED' && !d.has('b') && !d.has('c') && d.get('x').code === 'EXCLUDED', [...d]);

  // ---- through payroll and the download, on the test server -----------------------------------------------
  const E = require('../src/utils/payrollEngine');
  const PC = require('../src/utils/payrollCycle');
  const { missingFor } = require('../src/utils/payrollMissing');
  const setting = (key, value) => prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  const restore = async (key, had) => { if (had) await setting(key, had.value); else await prisma.appSetting.deleteMany({ where: { key } }); };
  const hadCycle = await prisma.appSetting.findUnique({ where: { key: 'payroll.cycle' } });
  const hadOff = await prisma.appSetting.findUnique({ where: { key: OFF.KEY } });
  const hadRun = await prisma.payrollRun.findUnique({ where: { month } });
  await setting('payroll.cycle', JSON.stringify({ startDay: 16, effectiveFrom: '2026-09' }));
  await PC.getSettings({ fresh: true });
  const people = [];
  try {
    const sa = await Z.mkUser('sa', { role: 'SUPER_ADMIN', hrmsRole: 'SUPER_ADMIN', hrmsAccess: true, accountsAccess: true }, {});
    const actor = { id: sa.id, name: sa.name };
    const mk = async (tag, joined) => {
      const u = await Z.mkUser(tag, { role: 'EMPLOYEE' }, {});
      const e = await prisma.employee.findFirst({ where: { userId: u.id } });
      await prisma.employee.update({ where: { id: e.id }, data: { dateOfJoining: new Date(`${joined}T00:00:00Z`), employmentStatus: 'Active' } });
      // the structure the app itself would make for 25,000 a month under this copy's rules
      const x = require('../src/utils/salaryRules').computeStructure(25000, E.forMonth(await E.getPolicy(), month));
      await prisma.salaryStructureVersion.create({ data: { employeeId: e.id, effectiveFrom: '2026-12-01', payMode: 'Package', ctc: 300000, basic: x.basic, hra: x.hra, bonus: x.bonus, specialAllowance: x.special, employeePf: x.employeePf, employerPf: x.employerPf, gratuity: x.gratuity, professionalTax: x.professionalTax } });
      await prisma.payrollAttendance.create({ data: { month, year: 2026, monthNum: 12, employeeId: e.id, workingDays: 30, daysPresent: 30, daysLop: 0, reason: 'ZZTEST' } });
      people.push(e.id);
      return e.id;
    };
    const on = await mk('a', '2026-11-16');
    const late = await mk('b', '2026-12-23');
    const named = await mk('c', '2026-11-16');
    const rec = (id) => prisma.employeePayrollRun.findFirst({ where: { employeeId: id, month } });

    await restore(OFF.KEY, null);
    await E.calculateMonth({ month, employeeIds: [on, named], actor });
    Z.check('1 both get a record', !!(await rec(on)) && !!(await rec(named)));
    await setting(OFF.KEY, JSON.stringify({ [month]: { [named]: 'ZZ taken off' } }));
    const out = await E.calculateMonth({ month, employeeIds: [on, named, late], actor });
    Z.check('2 the named one loses the Draft and gets no new one', !(await rec(named)) && out.skipped.some((s) => s.employeeId === named && /Taken off/.test(s.reason)), out.skipped);
    Z.check('3 joining after the period: no record', !(await rec(late)) && out.skipped.some((s) => s.employeeId === late && /after this pay period/.test(s.reason)), out.skipped);
    const miss = await missingFor({ month, employeeWhere: { id: { in: [named, late] } } });
    Z.check('4 both are listed with why', miss.map((m) => m.code).sort().join() === 'EXCLUDED,NOT_JOINED', miss.map((m) => [m.code, m.reason]));

    const token = await Z.mint(sa);
    const res = await fetch(`${process.env.TL_API || 'http://localhost:4011'}/api/payroll/runs/${month}/export?format=xlsx`, { headers: { Authorization: `Bearer ${token}` } });
    const buf = Buffer.from(await res.arrayBuffer());
    if (process.env.SHEET_OUT) fs.writeFileSync(process.env.SHEET_OUT, buf);
    Z.check('5 the download answers with a workbook', res.status === 200 && buf.slice(0, 2).toString() === 'PK', [res.status, buf.slice(0, 200).toString()]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const names = wb.worksheets.map((w) => w.name);
    Z.check('6 sheets: salary sheet first, then Rules, Calculator, the register', names[0] === 'Salary Sheet Dec 2026' && names[1] === 'Rules' && names[2] === 'Calculator' && names[3] === 'Payroll', names);
    const ws = wb.worksheets[0];
    const records = await prisma.employeePayrollRun.findMany({ where: { month }, include: { employee: { select: { employeeCode: true } } } });
    const rows = [];
    for (let r = 5; r <= ws.rowCount; r += 1) if (ws.getCell(`B${r}`).value) rows.push(r);
    Z.check('7 one row for every record', rows.length === records.length, [rows.length, records.length]);
    const byCode = new Map(records.map((x) => [x.employee.employeeCode, x]));
    const val = (a) => { const c = ws.getCell(a).value; return c && typeof c === 'object' ? c.result : c; };
    const wrong = rows.filter((r) => { const x = byCode.get(val(`B${r}`)); return !x || Math.abs(Number(val(`X${r}`)) - x.netPay) > 0.01 || Math.abs(Number(val(`AB${r}`)) - x.netPay) > 0.01; });
    Z.check('8 net pay on the sheet = the payroll record, on every row', wrong.length === 0, wrong.slice(0, 5).map((r) => [val(`B${r}`), val(`X${r}`), val(`AB${r}`)]));
    const mine = rows.find((r) => val(`B${r}`) === (records.find((x) => x.employeeId === on).employee.employeeCode));
    const f = (a) => (ws.getCell(a).value || {}).formula;
    Z.check('9 an ordinary package is all formulas', mine && ['K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'T', 'X', 'Y', 'AA'].every((c) => f(`${c}${mine}`)), mine && ws.getCell(`AD${mine}`).value);
    const totalRow = [...Array(ws.rowCount).keys()].map((i) => i + 1).find((r) => ws.getCell(`C${r}`).value === 'TOTAL');
    Z.check('10 a TOTAL row sums the columns', !!totalRow && /^SUM\(X5:X\d+\)$/.test(f(`X${totalRow}`)), totalRow && f(`X${totalRow}`));
    const typedRows = rows.filter((r) => ws.getCell(`AD${r}`).value).length;
    console.log(`  (rows with a typed figure or note: ${typedRows} of ${rows.length})`);
  } finally {
    for (const id of people) {
      await prisma.employeePayrollRun.deleteMany({ where: { employeeId: id } });
      await prisma.payrollAttendance.deleteMany({ where: { employeeId: id } });
      await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: id } });
    }
    if (!hadRun) await prisma.payrollRun.deleteMany({ where: { month } });
    else await E.refreshMonthRun(month, null);
    await restore(OFF.KEY, hadOff);
    await restore('payroll.cycle', hadCycle);
    await Z.cleanup();
    await prisma.$disconnect();
    console.log(`SUMMARY pass=${Z.pass} fail=${Z.fail}`);
    process.exit(Z.fail ? 1 : 0);
  }
})();

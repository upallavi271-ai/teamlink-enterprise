// The Payroll Dashboard's Loss of Pay card also says how many LOP days (founder 2026-12-12).
// Sandbox only: TL_API=http://localhost:4011 (never 4010), TL_TEST_DB picks the copy.
// Run: TL_API=http://localhost:4090 TL_TEST_DB=ai-sandbox.db node scripts/payroll-lop-days-card-test.js
const Z = require('./lib/zzfix')('LDC');

const { prisma } = Z;
const MONTH = '2031-04'; // a month nothing else uses

(async () => {
  const slipIds = [];
  const runIds = [];
  try {
    const dept = `ZZTEST LDC ${Z.RUN}`;
    const person = async (tag, role) => {
      const u = await Z.mkUser(tag, { role, hrmsRole: role, atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false, atsDepartment: dept }, {});
      const e = await prisma.employee.findUnique({ where: { userId: u.id } });
      return { u, e, token: await Z.mint(u) };
    };
    const sa = await person('sa', 'SUPER_ADMIN');
    const a = await person('a', 'EMPLOYEE');
    const b = await person('b', 'EMPLOYEE');
    const n = await person('n', 'EMPLOYEE');
    const slip = async (who, lopDays, lopDeduction) => {
      const s = await prisma.payslip.create({ data: { employeeId: who.e.id, month: MONTH, basic: 10000, hra: 4000, allowances: 1000, deductions: lopDeduction, netPay: 15000 - lopDeduction, gross: 15000, lopDays, lopDeduction, workingDays: 30 } });
      slipIds.push(s.id);
      return s;
    };
    await slip(a, 2, 1000);
    const slipB = await slip(b, 1.5, 750);
    const run = await prisma.employeePayrollRun.create({ data: { employeeId: n.e.id, month: MONTH, year: 2031, monthNum: 4, workingDays: 30, daysLop: 30, daysPresent: 0, grossPay: 5000, lopDeduction: 5000, netPay: 0 } });
    runIds.push(run.id);

    const card = async () => {
      const r = await Z.call('GET', `/api/insights/payroll?from=${MONTH}-01&to=${MONTH}-30`, sa.token);
      return (r.body.tiles || []).find((t) => t.key === 'lop') || {};
    };
    const first = await card();
    Z.check('A1 the rupees count the payslips and the record that pays nothing (1000 + 750 + 5000)', first.value === 6750, first);
    Z.check('A2 the card says the days: 3.5 on payslips + 30 for the one with no pay = 33.5', first.hint === '33.5 LOP days · includes 30 for 1 with no pay', first.hint);

    await prisma.employeePayrollRun.deleteMany({ where: { id: { in: runIds } } });
    const noNil = await card();
    Z.check('B1 nobody with no pay: just the days on payslips (3.5)', noNil.value === 1750 && noNil.hint === '3.5 LOP days', noNil);

    await prisma.payslip.update({ where: { id: slipB.id }, data: { lopDays: 0, lopDeduction: 0 } });
    const one = await card();
    Z.check('B2 the days are the sum of the payslips (2 + 0 = 2)', one.hint === '2 LOP days', one.hint);
    await prisma.payslip.updateMany({ where: { employeeId: a.e.id, month: MONTH }, data: { lopDays: 1, lopDeduction: 500 } });
    const single = await card();
    Z.check('B3 exactly one day reads "1 LOP day", not "1 LOP days"', single.hint === '1 LOP day', single.hint);
    await prisma.payslip.updateMany({ where: { employeeId: a.e.id, month: MONTH }, data: { lopDays: 0, lopDeduction: 0 } });
    const none = await card();
    Z.check('B4 nobody lost pay: "0 LOP days"', none.value === 0 && none.hint === '0 LOP days', none);
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    try {
      await prisma.payslip.deleteMany({ where: { id: { in: slipIds } } });
      await prisma.employeePayrollRun.deleteMany({ where: { id: { in: runIds } } });
    } catch (e) { console.log('cleanup problem', String(e.message).slice(0, 160)); }
    await Z.cleanup().catch((e) => console.log('cleanup problem', String(e.message).slice(0, 160)));
    console.log(`\n${Z.pass} passed, ${Z.fail} failed`);
    await prisma.$disconnect();
    process.exit(Z.fail ? 1 : 0);
  }
})();

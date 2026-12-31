'use strict';
// ---------------------------------------------------------------------------
// OLD UNAPPROVED MONTHS ARE NOT SHOWN AS PROVISIONAL PAYSLIPS (founder 2026-12-30) - runs against the SANDBOX database only.
//
//   cd backend
//   DATABASE_URL=file:./sandbox.db node -r dotenv/config scripts/payslip-provisional-old-months-test.js
//
// utils/payslipProvisional.js ownFor(): a person's calculated-but-not-approved month is listed only while none of their LATER months was
// issued. Uses months in 2025 on the first sandbox employee, and removes everything it made.
// ---------------------------------------------------------------------------
if (!/sandbox\.db/.test(process.env.DATABASE_URL || '')) { console.error('Refusing to run: DATABASE_URL must point at the sandbox database.'); process.exit(2); }
const path = require('path');
const prisma = require(path.join(__dirname, '..', 'src', 'db'));
const P = require(path.join(__dirname, '..', 'src', 'utils', 'payslipProvisional'));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => { if (ok) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}`, detail === undefined ? '' : detail); } };
const MONTHS = ['2025-03', '2025-04', '2025-05'];
const months = (list) => list.map((s) => s.month).sort().join();

(async () => {
  const emp = await prisma.employee.findFirst({ orderBy: { createdAt: 'asc' } });
  if (!emp) throw new Error('no employee in the sandbox');
  const clean = async () => {
    await prisma.employeePayrollRun.deleteMany({ where: { employeeId: emp.id, month: { in: MONTHS } } });
    await prisma.payslip.deleteMany({ where: { employeeId: emp.id, month: { in: MONTHS } } });
  };
  await clean();
  try {
    const draft = (month, status) => prisma.employeePayrollRun.create({ data: { employeeId: emp.id, month, year: Number(month.slice(0, 4)), monthNum: Number(month.slice(5)), status } });
    await draft('2025-03', 'DRAFT'); // abandoned: April was issued
    await draft('2025-04', 'PENDING_APPROVAL'); // the same month as an issued payslip (re-opened)
    await draft('2025-05', 'PENDING_APPROVAL'); // newer than the issued one: waiting for approval

    check('1 nothing issued yet: all three calculated months are listed', months(await P.ownFor(emp.id)) === '2025-03,2025-04,2025-05', months(await P.ownFor(emp.id)));

    await prisma.payslip.create({ data: { employeeId: emp.id, month: '2025-04', basic: 1, hra: 0, allowances: 0, deductions: 0, netPay: 1 } });
    const after = await P.ownFor(emp.id);
    check('2 April issued: March (older, never approved) is hidden, April is the issued one, May (newer) is still listed', months(after) === '2025-05', months(after));
    check('3 asking for the hidden month by name returns nothing', (await P.ownFor(emp.id, { month: '2025-03' })).length === 0);
    check('4 May is still marked provisional', after.length === 1 && after[0].provisional === true);

    // the payroll desk still opens the hidden month's slip by its id (Process Payroll > Payslip)
    const march = await prisma.employeePayrollRun.findFirst({ where: { employeeId: emp.id, month: '2025-03' } });
    const found = await P.byId(P.idFor(march.id));
    check('5 the payroll desk can still open the hidden month by its id', !!(found && found.slip && found.slip.month === '2025-03'), found && Object.keys(found));
  } finally {
    await clean();
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); await prisma.$disconnect().catch(() => {}); process.exit(1); });

// The Payroll Dashboard: the work-from-home card shows the gross and net of those people apart from everybody else's,
// in a month before their first day too, and the department box can take several departments (founder 2026-12-15).
// Sandbox only: TL_API=http://localhost:4011 (never 4010), TL_TEST_DB picks the copy.
// Run: TL_API=http://localhost:4091 TL_TEST_DB=split-check.db node scripts/payroll-wfh-split-test.js
const Z = require('./lib/zzfix')('WSP');

const { prisma } = Z;
const MONTH = '2031-04'; // a month nothing else uses (pay month 16 Mar - 15 Apr)
const KEY = 'attendance.workFromHome';

(async () => {
  const slipIds = [];
  const runIds = [];
  const before = await prisma.appSetting.findUnique({ where: { key: KEY } });
  try {
    const dA = `ZZTEST WSP A ${Z.RUN}`;
    const dB = `ZZTEST WSP B ${Z.RUN}`;
    const dC = `ZZTEST WSP C ${Z.RUN}`;
    const person = async (tag, role, dept) => {
      const u = await Z.mkUser(tag, { role, hrmsRole: role, atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false, atsDepartment: dept }, {});
      const e = await prisma.employee.findUnique({ where: { userId: u.id } });
      return { u, e, token: await Z.mint(u) };
    };
    const sa = await person('sa', 'SUPER_ADMIN', null);
    const a1 = await person('a1', 'EMPLOYEE', dA); // work from home, department A
    const a2 = await person('a2', 'EMPLOYEE', dA);
    const b1 = await person('b1', 'EMPLOYEE', dB); // work from home, department B, only a calculated record (no payslip)
    const b2 = await person('b2', 'EMPLOYEE', dB);
    const c1 = await person('c1', 'EMPLOYEE', dC);
    const slip = async (who, gross, net) => {
      const s = await prisma.payslip.create({ data: { employeeId: who.e.id, month: MONTH, basic: gross, hra: 0, allowances: 0, deductions: gross - net, netPay: net, gross, lopDays: 0, lopDeduction: 0, workingDays: 30 } });
      slipIds.push(s.id);
    };
    await slip(a1, 60000, 57000);
    await slip(a2, 40000, 37000);
    await slip(b2, 30000, 28000);
    await slip(c1, 20000, 19000);
    const run = await prisma.employeePayrollRun.create({ data: { employeeId: b1.e.id, month: MONTH, year: 2031, monthNum: 4, workingDays: 30, daysLop: 0, daysPresent: 30, grossPay: 50000, lopDeduction: 0, netPay: 47000, status: 'DRAFT' } });
    runIds.push(run.id);
    // both are put on work from home only AFTER that pay month: "last month they were present full days"
    const value = JSON.stringify([
      { id: `zz-${Z.RUN}-1`, employeeId: a1.e.id, from: '2031-06-02', to: null, addedBy: 'test', addedAt: '2031-06-02' },
      { id: `zz-${Z.RUN}-2`, employeeId: b1.e.id, from: '2031-06-02', to: null, addedBy: 'test', addedAt: '2031-06-02' },
    ]);
    await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });

    const get = async (dept) => {
      const r = await Z.call('GET', `/api/insights/payroll?from=${MONTH}-01&to=${MONTH}-30${dept ? `&department=${encodeURIComponent(dept)}` : ''}`, sa.token);
      return r.body || {};
    };
    const mineOnly = (d) => d; // the answer is for the whole sandbox; every figure below is read as a difference from the other sandbox people

    // whole company: the sandbox may hold other people, so compare through the departments of this test
    const both = await get(`${dA}|${dB}`);
    const w = both.wfh || {};
    Z.check('A1 two people on the list show in the month BEFORE their first day', w.people === 2 && (w.rows || []).length === 2, w);
    Z.check('A2 their gross is 60,000 + 50,000 and net 57,000 + 47,000', w.gross === 110000 && w.net === 104000, w);
    Z.check('A3 the card shows 0 days from home for that month', (w.rows || []).every((r) => r.daysFromHome === 0), w.rows);
    Z.check('A4 everybody in those two departments: 4 people, gross 180,000, net 169,000', w.all && w.all.people === 4 && w.all.gross === 180000 && w.all.net === 169000, w.all);
    Z.check('A5 everyone else = 2 people, gross 70,000, net 65,000 (the whole less the work-from-home people)', w.all && w.all.restPeople === 2 && w.all.restGross === 70000 && w.all.restNet === 65000, w.all);
    Z.check('A6 the department box with two departments leaves out department C', (both.tiles || []).find((t) => t.key === 'payslips').value === 3, (both.tiles || []).find((t) => t.key === 'payslips'));
    Z.check('A7 the Gross box counts the same three payslips: 130,000', (both.tiles || []).find((t) => t.key === 'gross').value === 130000, (both.tiles || []).find((t) => t.key === 'gross'));

    const one = await get(dA);
    Z.check('B1 one department works as before: only A\'s work-from-home person', one.wfh && one.wfh.people === 1 && one.wfh.gross === 60000 && one.wfh.all.gross === 100000 && one.wfh.all.restGross === 40000, one.wfh);
    const none = await get(dC);
    Z.check('B2 a department with nobody on the list: no work-from-home people', none.wfh && none.wfh.people === 0 && none.wfh.rows.length === 0, none.wfh);
    const dFour = await get(`${dA}|${dB}|${dC}`);
    Z.check('B3 three departments: 4 payslips counted', (dFour.tiles || []).find((t) => t.key === 'payslips').value === 4, (dFour.tiles || []).find((t) => t.key === 'payslips'));
    mineOnly(dFour);

    // the card is for the payroll desk only
    const plain = await person('emp', 'EMPLOYEE', dA);
    const r = await Z.call('GET', `/api/insights/payroll?from=${MONTH}-01&to=${MONTH}-30&department=${encodeURIComponent(`${dA}|${dB}`)}`, plain.token);
    Z.check('C1 an ordinary employee gets no work-from-home figures', !(r.body && r.body.wfh), r.body && r.body.wfh);
    const x = await Z.call('GET', `/api/insights/payroll/export?from=${MONTH}-01&to=${MONTH}-30&department=${encodeURIComponent(`${dA}|${dB}`)}&format=csv`, sa.token);
    Z.check('C2 the export takes the same several departments (3 payslip rows)', x.status === 200 && String(x.text).split('\n').filter((l) => /ZZTEST/.test(l)).length === 3, `${x.status} ${String(x.text).slice(0, 200)}`);
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    try {
      await prisma.payslip.deleteMany({ where: { id: { in: slipIds } } });
      await prisma.employeePayrollRun.deleteMany({ where: { id: { in: runIds } } });
      if (before) await prisma.appSetting.update({ where: { key: KEY }, data: { value: before.value } });
      else await prisma.appSetting.deleteMany({ where: { key: KEY } });
    } catch (e) { console.log('cleanup problem', String(e.message).slice(0, 160)); }
    await Z.cleanup().catch((e) => console.log('cleanup problem', String(e.message).slice(0, 160)));
    console.log(`\n${Z.pass} passed, ${Z.fail} failed`);
    await prisma.$disconnect();
    process.exit(Z.fail ? 1 : 0);
  }
})();

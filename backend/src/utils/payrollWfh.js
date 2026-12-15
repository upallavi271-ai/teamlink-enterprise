'use strict';
// ---------------------------------------------------------------------------
// WORK FROM HOME ON THE PAYROLL DASHBOARD (founder 2026-12-15: "the people who
// work from home must show separately on the payroll dashboard").
//
// Read only: who was on work from home inside the chosen pay months, how many
// days of each month came from that, and the month's salary figures. Nothing is
// calculated or saved here, and the other boxes still count these people.
// The list of people is the one the Super Admin keeps on Attendance
// (utils/workFromHome.js). Everybody on it shows in every chosen pay month that holds their pay, also a month before
// their first day (founder 2026-12-15: "they were present full days last month"), so last month's gross and net of these
// people can be read apart from everybody else's: `all` is the whole payroll of the same people-scope and months.
// ---------------------------------------------------------------------------
const WFH = require('./workFromHome');
const PC = require('./payrollCycle');
const D = require('./attendanceDays');

const nextMonth = (m) => { const [y, n] = m.split('-').map(Number); return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
// the same words Process Payroll uses for a month's record (frontend components/payroll/payrollUi.js)
const STATUS_WORDS = { DRAFT: 'Calculated', PENDING_APPROVAL: 'Pending Approval', APPROVED: 'Approved', SYNCED_TO_ACCOUNTS: 'Synced', PAID: 'Paid' };

// The pay months of a date range, the same ones the dashboard's payslips use.
async function monthsOf(period) {
  const first = (await PC.monthOf(period.from)).month;
  const last = period.to.slice(0, 7);
  const months = [first];
  while (months[months.length - 1] < last && months.length < 36) months.push(nextMonth(months[months.length - 1]));
  return months;
}

// where: the Employee conditions of this login's payroll scope and filters.
async function summary(prisma, { period, where, cfg }) {
  const none = { people: 0, net: 0, gross: 0, calculated: 0, rows: [], all: null };
  const entries = await WFH.list(prisma);
  if (!entries.length) return none;
  const periods = await WFH.periodsFor(prisma, [...new Set(entries.map((p) => p.employeeId))]); // cut at the last working day
  const months = await monthsOf(period);
  const windows = await Promise.all(months.map(async (month) => ({ month, ...(await PC.cycleFor(month)) })));
  const touches = (id, w) => (periods.get(id) || []).some((p) => p.from <= w.to && (!p.to || p.to >= w.from));
  const ids = [...periods.keys()];
  if (!ids.length) return none;
  const people = await prisma.employee.findMany({ where: { AND: [{ id: { in: ids } }, ...where] }, orderBy: { employeeCode: 'asc' } });
  if (!people.length) return none;
  const seen = people.map((e) => e.id);
  const [records, slips, roll] = await Promise.all([
    prisma.employeePayrollRun.findMany({ where: { employeeId: { in: seen }, month: { in: months } }, select: { employeeId: true, month: true, status: true, grossPay: true, daysLop: true, netPay: true } }),
    prisma.payslip.findMany({ where: { employeeId: { in: seen }, month: { in: months } }, select: { employeeId: true, month: true, gross: true, lopDays: true, netPay: true } }),
    D.rollOf(prisma, people),
  ]);
  const at = (list, id, month) => list.find((x) => x.employeeId === id && x.month === month) || null;
  const rows = [];
  for (const w of windows) { // one month at a time: a long range must not read every day at once
    // in the month: their work-from-home days fall in it, or the month holds their pay (a month before their first day too)
    const inMonth = roll.employees.filter((e) => touches(e.id, w) || at(slips, e.id, w.month) || at(records, e.id, w.month));
    if (!inMonth.length) continue;
    const homeDays = inMonth.filter((e) => touches(e.id, w));
    const { days, today } = homeDays.length ? await D.loadDays(prisma, { employees: homeDays, from: w.from, to: w.to, cfg, lastDayOf: roll.lastDayOf }) : { days: () => [], today: '' };
    inMonth.forEach((e) => {
      const slip = at(slips, e.id, w.month);
      const rec = at(records, e.id, w.month);
      const since = (periods.get(e.id) || []).map((p) => p.from).sort()[0];
      rows.push({
        employeeId: e.id, code: e.employeeCode, name: e.name, department: e.department || '', month: w.month, since,
        daysFromHome: touches(e.id, w) ? days(e).filter((r) => r.wfhAuto && r.date <= today).length : 0,
        lopDays: slip ? round2(slip.lopDays) : rec ? round2(rec.daysLop) : null,
        gross: slip ? Math.round(slip.gross || 0) : rec ? Math.round(rec.grossPay || 0) : null,
        net: slip ? Math.round(slip.netPay || 0) : rec ? Math.round(rec.netPay || 0) : null,
        status: slip ? 'Payslip issued' : rec ? STATUS_WORDS[rec.status] || rec.status : 'Not calculated',
      });
    });
  }
  // the whole payroll of the same scope and months, one figure per person per month: the payslip, else the calculated record
  const [allSlips, allRuns] = await Promise.all([
    prisma.payslip.findMany({ where: { month: { in: months }, employee: { AND: where } }, select: { employeeId: true, month: true, gross: true, netPay: true } }),
    prisma.employeePayrollRun.findMany({ where: { month: { in: months }, employee: { AND: where } }, select: { employeeId: true, month: true, grossPay: true, netPay: true } }),
  ]);
  const figure = new Map();
  allSlips.forEach((p) => figure.set(`${p.employeeId} ${p.month}`, { gross: Number(p.gross) || 0, net: Number(p.netPay) || 0 }));
  allRuns.forEach((r) => { const k = `${r.employeeId} ${r.month}`; if (!figure.has(k)) figure.set(k, { gross: Number(r.grossPay) || 0, net: Number(r.netPay) || 0 }); });
  const everyone = [...figure.values()];
  const everyoneIds = new Set([...figure.keys()].map((k) => k.split(' ')[0]));
  const homeIds = new Set(rows.filter((r) => r.net !== null).map((r) => r.employeeId));
  const homeGross = rows.reduce((s, r) => s + (r.gross || 0), 0);
  const homeNet = rows.reduce((s, r) => s + (r.net || 0), 0);
  const allGross = Math.round(everyone.reduce((s, f) => s + f.gross, 0));
  const allNet = Math.round(everyone.reduce((s, f) => s + f.net, 0));
  return {
    people: new Set(rows.map((r) => r.employeeId)).size,
    calculated: rows.filter((r) => r.net !== null).length,
    net: homeNet,
    gross: homeGross,
    all: {
      people: everyoneIds.size, gross: allGross, net: allNet,
      restPeople: [...everyoneIds].filter((id) => !homeIds.has(id)).length, restGross: allGross - homeGross, restNet: allNet - homeNet,
    },
    rows: rows.sort((a, b) => b.month.localeCompare(a.month) || String(a.code).localeCompare(String(b.code), undefined, { numeric: true })),
  };
}

module.exports = { summary, monthsOf };

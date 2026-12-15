'use strict';
// ---------------------------------------------------------------------------
// WORK FROM HOME ON THE PAYROLL DASHBOARD (founder 2026-12-15: "the people who
// work from home must show separately on the payroll dashboard").
//
// Read only: who was on work from home inside the chosen pay months, how many
// days of each month came from that, and the month's salary figures. Nothing is
// calculated or saved here, and the other boxes still count these people.
// The list of people is the one the Super Admin keeps on Attendance
// (utils/workFromHome.js).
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
  const none = { people: 0, net: 0, calculated: 0, rows: [] };
  const entries = await WFH.list(prisma);
  if (!entries.length) return none;
  const periods = await WFH.periodsFor(prisma, [...new Set(entries.map((p) => p.employeeId))]); // cut at the last working day
  const months = await monthsOf(period);
  const windows = await Promise.all(months.map(async (month) => ({ month, ...(await PC.cycleFor(month)) })));
  const touches = (id, w) => (periods.get(id) || []).some((p) => p.from <= w.to && (!p.to || p.to >= w.from));
  const ids = [...periods.keys()].filter((id) => windows.some((w) => touches(id, w)));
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
    const inMonth = roll.employees.filter((e) => touches(e.id, w));
    if (!inMonth.length) continue;
    const { days, today } = await D.loadDays(prisma, { employees: inMonth, from: w.from, to: w.to, cfg, lastDayOf: roll.lastDayOf });
    inMonth.forEach((e) => {
      const slip = at(slips, e.id, w.month);
      const rec = at(records, e.id, w.month);
      const since = (periods.get(e.id) || []).map((p) => p.from).sort()[0];
      rows.push({
        employeeId: e.id, code: e.employeeCode, name: e.name, department: e.department || '', month: w.month, since,
        daysFromHome: days(e).filter((r) => r.wfhAuto && r.date <= today).length,
        lopDays: slip ? round2(slip.lopDays) : rec ? round2(rec.daysLop) : null,
        gross: slip ? Math.round(slip.gross || 0) : rec ? Math.round(rec.grossPay || 0) : null,
        net: slip ? Math.round(slip.netPay || 0) : rec ? Math.round(rec.netPay || 0) : null,
        status: slip ? 'Payslip issued' : rec ? STATUS_WORDS[rec.status] || rec.status : 'Not calculated',
      });
    });
  }
  return {
    people: new Set(rows.map((r) => r.employeeId)).size,
    calculated: rows.filter((r) => r.net !== null).length,
    net: rows.reduce((s, r) => s + (r.net || 0), 0),
    rows: rows.sort((a, b) => b.month.localeCompare(a.month) || String(a.code).localeCompare(String(b.code), undefined, { numeric: true })),
  };
}

module.exports = { summary, monthsOf };

// ---------------------------------------------------------------------------
// PAYROLL DAYS FROM AN IMPORTED ATTENDANCE SUMMARY (founder 2026-12-22, NISH:
// "attendance data is updated in the attendance module but the records are not
// updating in payroll").
//
// A company that does not punch in TeamLink (NISH) imports its attendance as a
// monthly SUMMARY per person (Attendance > Import history: Present / Half day /
// Week offs / Leaves / Payable days, table AttendanceHistorySummary). There are
// no day-by-day marks, so payroll - which counts day marks - saw every working
// day as unmarked and paid nothing. Until now somebody had to retype each
// person's days as an HR override (the 6 people done by hand on 13 Dec).
//
// THE RULE (the same one the team's own attendance sheet import has used since
// 2026-10-28 - io/payroll-attendance.js: "Days present = Payable Days, LOP days
// = Non Payable Days"): when a person has NO day-by-day attendance at all in
// the payroll month (no attendance mark, no imported history day, no punch) and
// there is an imported summary for exactly that pay period, payroll takes
//     days present = Payable days of the summary (capped at the payroll days)
//     LOP days     = payroll days - days present
// HR's own override still wins over it, and any person who has day marks keeps
// being worked out from them: nothing changes for a company that punches.
// A summary whose period is not the pay period (TeamLink's 16th-to-15th cycle
// against a calendar-month sheet) is never used.
//
// A sheet that says "31 Nov" is read as the end of that month.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const pad = (n) => String(n).padStart(2, '0');
const lastDayNo = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const half = (n) => Math.round(Number(n) * 2) / 2;

// "2026-11-31" -> "2026-11-30" (a day number past the month's end means the end of the month); anything unreadable -> null
function normDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return null;
  return `${m[1]}-${m[2]}-${pad(Math.min(d, lastDayNo(y, mo)))}`;
}

// Map(employeeId -> { present, lop, payable, from, to, sourceName, importBatch, importedAt }) for the people this applies to.
async function forPeople(employeeIds, cycle, workingDays) {
  const out = new Map();
  const ids = [...new Set((employeeIds || []).filter(Boolean))];
  if (!ids.length || !cycle || !cycle.from || !cycle.to) return out;
  const wd = Number(workingDays) || 0;
  if (!(wd > 0)) return out;
  const sums = await prisma.attendanceHistorySummary.findMany({
    where: { employeeId: { in: ids }, periodFrom: cycle.from },
    orderBy: { updatedAt: 'asc' },
  });
  const fit = sums.filter((s) => normDate(s.periodTo) === cycle.to && s.payableDays != null && Number.isFinite(Number(s.payableDays)));
  if (!fit.length) return out;
  // somebody who has day-by-day attendance in this pay period is worked out from it, as before
  const withDays = new Set();
  const range = { gte: cycle.from, lte: cycle.to };
  const who = [...new Set(fit.map((s) => s.employeeId))];
  const [a, h, p] = await Promise.all([
    prisma.attendance.groupBy({ by: ['employeeId'], where: { employeeId: { in: who }, date: range } }),
    prisma.attendanceHistory.groupBy({ by: ['employeeId'], where: { employeeId: { in: who }, date: range } }),
    prisma.attendancePunch.groupBy({ by: ['employeeId'], where: { employeeId: { in: who }, date: range } }),
  ]);
  [...a, ...h, ...p].forEach((g) => withDays.add(g.employeeId));
  fit.forEach((s) => { // oldest first, so the latest import of the same period is the one that stays
    if (withDays.has(s.employeeId)) return;
    const payable = Math.max(0, Math.min(wd, half(s.payableDays)));
    out.set(s.employeeId, {
      present: payable, lop: Math.max(0, half(wd - payable)), payable: Number(s.payableDays),
      from: s.periodFrom, to: normDate(s.periodTo), sourceName: s.sourceName || null, importBatch: s.importBatch || null,
      importedAt: s.updatedAt || s.createdAt || null,
      figures: { present: s.present, halfDay: s.halfDay, weekOffs: s.weekOffs, publicHolidays: s.publicHolidays, leaves: s.leaves },
    });
  });
  return out;
}

module.exports = { forPeople, normDate };

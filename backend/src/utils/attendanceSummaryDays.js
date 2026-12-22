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
//
// LEAVES APPROVED AFTER THE SHEET WAS IMPORTED (founder 2026-12-22, NISH: "when I revoke or reject an already approved leave, the change is
// not properly reflected in the payroll records"). The sheet cannot know a leave that was approved after it was imported, so such a leave
// (status Approved, decided AFTER the import, a PAID leave type, inside the pay period) adds its days to the payable days, up to the payroll
// days. A leave decided before the import is taken to be in the sheet already (no double count). Because it is worked out from the leave's
// status each time, a leave that is revoked (waiting again), rejected or cancelled stops adding its days at once; importing the sheet again
// puts everything back in the sheet's hands.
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

const dayNo = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 : null; };

// Map(employeeId -> { days, ids }): the days of PAID leave approved after `importedAt` (per person) that fall inside the pay period.
async function leaveAfterImport(importedAt, cycle) {
  const out = new Map();
  const ids = [...importedAt.keys()];
  if (!ids.length) return out;
  const [leaves, unpaidTypes] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, status: 'Approved', decidedAt: { not: null }, fromDate: { lte: cycle.to }, toDate: { gte: cycle.from } },
      select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, decidedAt: true },
    }),
    prisma.leaveType.findMany({ where: { unit: 'unpaid' }, select: { name: true } }).catch(() => []),
  ]);
  const unpaid = new Set(unpaidTypes.map((t) => t.name));
  leaves.forEach((l) => {
    const at = importedAt.get(l.employeeId);
    if (!at || new Date(l.decidedAt).getTime() <= new Date(at).getTime()) return; // decided before the import: the sheet knows it
    if (unpaid.has(l.type)) return; // an unpaid leave type is not a paid day
    const f = String(l.fromDate).slice(0, 10); const t = String(l.toDate).slice(0, 10);
    const span = Math.max(1, dayNo(t) - dayNo(f) + 1);
    const applied = Number(l.days) > 0 ? Number(l.days) : span;
    const inside = Math.max(0, Math.min(dayNo(t), dayNo(cycle.to)) - Math.max(dayNo(f), dayNo(cycle.from)) + 1);
    const n = inside >= span ? applied : half((applied * inside) / span); // a leave across two pay periods: the share inside this one
    if (!(n > 0)) return;
    const cur = out.get(l.employeeId) || { days: 0, ids: [] };
    cur.days += n; cur.ids.push(l.id);
    out.set(l.employeeId, cur);
  });
  return out;
}

// Map(employeeId -> { present, lop, payable, leaveAdded, leaveIds, from, to, sourceName, importBatch, importedAt }) for the people this applies to.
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
  const chosen = new Map(); // the latest import of the same period is the one that stays (oldest first)
  fit.forEach((s) => { if (!withDays.has(s.employeeId)) chosen.set(s.employeeId, s); });
  const after = await leaveAfterImport(new Map([...chosen].map(([id, s]) => [id, s.updatedAt || s.createdAt || null])), cycle);
  chosen.forEach((s, employeeId) => {
    const payable = Math.max(0, Math.min(wd, half(s.payableDays)));
    const extra = after.get(employeeId) || null;
    const present = extra ? Math.max(0, Math.min(wd, half(payable + extra.days))) : payable; // leave approved after the import (see the note on top)
    out.set(employeeId, {
      present, lop: Math.max(0, half(wd - present)), payable: Number(s.payableDays),
      leaveAdded: Math.max(0, present - payable), leaveIds: extra ? extra.ids : [],
      from: s.periodFrom, to: normDate(s.periodTo), sourceName: s.sourceName || null, importBatch: s.importBatch || null,
      importedAt: s.updatedAt || s.createdAt || null,
      figures: { present: s.present, halfDay: s.halfDay, weekOffs: s.weekOffs, publicHolidays: s.publicHolidays, leaves: s.leaves },
    });
  });
  return out;
}

module.exports = { forPeople, normDate };

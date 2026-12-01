'use strict';
// ---------------------------------------------------------------------------
// WHO CAME LATE, AND HOW MANY TIMES (founder 2026-12-01: "if somebody takes more than 2 late comings we cannot tell who - filters for
// late comings, and by how many: 2, 3, 4, 5"). Attendance -> Late coming, GET /attendance/late-counts.
//
// ONE COUNT, THE SAME ONE PAYROLL USES: a late arrival is a day row with `late` true (utils/attendanceDays.js), loaded the way
// utils/payrollEngine.js attendanceDefaults loads it. An APPROVED late coming is not a late arrival (lateExcused) on days the
// 2026-10-05 day rule applies (Attendance policy "New attendance rules from"); on days before that date - or while it is not set -
// payroll still counts it, so it is counted here too and said to be approved (approvedCounted). One still waiting or rejected counts.
// The loss of pay shown for a pay month is the engine's own arithmetic:
// the founder's group rule from the month it is on (floor(late / every) x days), before that "free allowance, then half a day each".
//
// Pure functions only: nothing here reads or writes the database.
// ---------------------------------------------------------------------------
const NOT_COUNTED = ['Upcoming', 'Not Joined', 'Left']; // as the payroll engine leaves them out

// the day rows of one person -> { late, approved (not counted), approvedCounted, waiting, days:[{ date, checkIn, state, counted }] }
function countOf(dayRows) {
  const out = { late: 0, approved: 0, approvedCounted: 0, waiting: 0, days: [] };
  (dayRows || []).forEach((d) => {
    if (!d || NOT_COUNTED.includes(d.status)) return;
    if (!d.late && !d.lateExcused) return;
    const state = d.lateExcused && !d.late ? 'approved' : (d.lateState || 'none');
    if (d.late) { out.late += 1; if (state === 'pending') out.waiting += 1; if (state === 'approved') out.approvedCounted += 1; } else out.approved += 1;
    out.days.push({ date: d.date, checkIn: d.checkIn || null, state, counted: !!d.late });
  });
  out.days.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

// loss of pay for `late` late arrivals in one pay month. rule = payrollCycle.lateRuleFor(month); free = policy.freeLateArrivalsPerMonth
function lopFor(late, rule, free) {
  const n = Math.max(0, Number(late) || 0);
  if (rule && rule.active) return Math.floor(n / rule.every) * rule.days;
  return 0.5 * Math.max(0, n - Number(free || 0));
}

// the count filter: "N or more", or exactly N. min < 1 means everybody who was late at all.
function matches(late, min, exact) {
  const m = Math.floor(Number(min) || 0);
  if (m < 1) return late >= 1;
  return exact ? late === m : late >= m;
}

module.exports = { NOT_COUNTED, countOf, lopFor, matches };

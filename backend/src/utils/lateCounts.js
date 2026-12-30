'use strict';
// ---------------------------------------------------------------------------
// WHO CAME LATE, AND HOW MANY TIMES (founder 2026-12-01: "if somebody takes more than 2 late comings we cannot tell who - filters for
// late comings, and by how many: 2, 3, 4, 5"). Attendance -> Late coming, GET /attendance/late-counts.
//
// ONE COUNT, THE SAME ONE PAYROLL USES: a late arrival is a day row with `late` true (utils/attendanceDays.js), loaded the way
// utils/payrollEngine.js attendanceDefaults loads it. Approved, waiting, rejected and unexplained late comings ALL count (founder
// 2026-12-01); how many of them were approved or are waiting is said beside the count. The loss of pay shown for a pay month is
// the engine's own arithmetic: the founder's group rule from the month it is on (floor(late / every) x days), before that "free
// allowance, then half a day each".
//
// Pure functions only: nothing here reads or writes the database.
// ---------------------------------------------------------------------------
const NOT_COUNTED = ['Upcoming', 'Not Joined', 'Left']; // as the payroll engine leaves them out

// the day rows of one person -> { late, approved, waiting, days:[{ date, checkIn, state }] }   (approved / waiting are part of late)
function countOf(dayRows) {
  // late = late logins plus the early logouts that share their allowance (row.earlyMark); early = how many of them were early logouts
  const out = { late: 0, early: 0, approved: 0, waiting: 0, days: [] };
  (dayRows || []).forEach((d) => {
    if (!d || !(d.late || d.earlyMark) || NOT_COUNTED.includes(d.status)) return;
    const state = (d.late ? d.lateState : d.earlyState) || 'none';
    out.late += 1;
    if (!d.late) out.early += 1;
    if (state === 'approved') out.approved += 1;
    if (state === 'pending') out.waiting += 1;
    out.days.push({ date: d.date, checkIn: d.checkIn || null, state, ...(d.late ? {} : { early: true, checkOut: d.checkOut || null }) });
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

// WHERE THE LATE COMING CUT FALLS (founder 2026-12-15: "3 late comings = one LOP, not every late coming as LOP").
// One pay month's late days are numbered from its first day. With the group rule the late coming that completes a group (every 3rd,
// every 4th from 16 Dec) carries `days` LOP and the others nothing; with the old rule each one after the free ones costs half a day.
// The same attribution as the payroll LOP dates screen (utils/payrollLopBreakdown.js). lateDates = the late days of ONE pay month
// (ISO dates); returns the cut that lies on days inside [from, to].
function cutInRange(lateDates, from, to, rule, free) {
  let cut = 0;
  [...(lateDates || [])].sort().forEach((d, i) => {
    const n = i + 1;
    const cost = rule && rule.active ? (n % rule.every === 0 ? rule.days : 0) : (n > Number(free || 0) ? 0.5 : 0);
    if (cost && d >= from && d <= to) cut += cost;
  });
  return Math.round(cut * 100) / 100;
}

// the count filter: "N or more", or exactly N. min < 1 means everybody who was late at all.
function matches(late, min, exact) {
  const m = Math.floor(Number(min) || 0);
  if (m < 1) return late >= 1;
  return exact ? late === m : late >= m;
}

module.exports = { NOT_COUNTED, countOf, lopFor, cutInRange, matches };

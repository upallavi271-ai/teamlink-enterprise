'use strict';
// ---------------------------------------------------------------------------
// CALCULATED PERFORMANCE (founder 2026-12-15): "in the last report of Performance & Development, take each employee's
// attendance and monthly target so far, and calculate the performance from them."
//
// Read only. Nothing is saved and no review is created: the Reports tab shows this beside the reviews people type in.
//
//   ATTENDANCE  paid days / working days of the month so far - the same day reading and the same counting every
//               attendance and payroll screen uses (utils/attendanceDays.js loadDays + summarise). Holidays, week offs
//               and days not yet come do not count; approved leave is a paid day; work from home is a present day.
//   TARGET      joinings so far / the monthly target, exactly the "3 of 4" the Recruiter joinings screen shows (the target
//               with what was carried from earlier months included), capped at 100. Only people who have a joinings target
//               get one. Medical is measured by the team's category targets, so a Medical person has no personal target.
//   SCORE       half attendance + half target. With no target it is the attendance alone, and the row says so.
//   BAND        High 75+, Medium 50+, Low below - the same limits routes/performance.js puts on a typed review.
// ---------------------------------------------------------------------------
const D = require('./attendanceDays');
const RJ = require('./recruiterJoinings');
const JC = require('./joiningCategories');

const WEIGHTS = { attendance: 50, target: 50 };
// Keep these two in step with routes/performance.js (the band and the recommendation of a typed review).
const bandOf = (score) => (score == null ? null : score >= 75 ? 'High' : score >= 50 ? 'Medium' : 'Low');
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function scoreOf(attendancePct, targetPct) {
  // no working day counted yet (a future month, or the person has not started): nothing to measure, so no score
  if (attendancePct == null) return null;
  if (targetPct == null) return attendancePct;
  return Math.round((attendancePct * WEIGHTS.attendance + targetPct * WEIGHTS.target) / (WEIGHTS.attendance + WEIGHTS.target));
}

// The joinings target of each person for the month: employeeId -> { joinings, target, note }.
// `carryPlanFor` is the recruiter joinings screen's own target (base + carried), so both screens print the same number.
async function targetsOf(month, carryPlanFor) {
  const board = await RJ.monthBoard(month, { bde: true });
  const cp = await carryPlanFor(board);
  const out = new Map();
  (board.rows || []).forEach((r) => {
    if (!r.employeeId) return;
    const p = cp && cp.plan ? cp.plan.get(r.employeeId) : null;
    out.set(r.employeeId, { joinings: Number(r.joinings) || 0, target: Number(p ? p.target : r.target) || 0, department: r.department || '' });
  });
  return out;
}

// employees: Employee rows (already limited to what the viewer may see). Returns one row per person.
async function calculate(prisma, { month, employees, cfg, carryPlanFor }) {
  const { from, to } = D.monthRange(month);
  const roll = await D.rollOf(prisma, employees);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const { days } = await D.loadDays(prisma, { employees: roll.employees, from, to, cfg, lastDayOf: roll.lastDayOf });
  const targets = await targetsOf(month, carryPlanFor);
  return roll.employees.map((e) => {
    const emp = byId.get(e.id) || e;
    const s = D.summarise(days(e));
    const attendancePct = pct(s.paidDays, s.workingDays);
    const t = targets.get(e.id);
    const byCategory = JC.hasCategories(emp.department);
    const hasTarget = !!t && t.target > 0 && !byCategory;
    const targetPct = hasTarget ? Math.min(100, pct(t.joinings, t.target)) : null;
    const score = scoreOf(attendancePct, targetPct);
    const bits = [];
    if (attendancePct != null) bits.push(`Attendance ${round1(s.paidDays)} of ${s.workingDays} days (${attendancePct}%)`);
    if (hasTarget) bits.push(`Joinings ${t.joinings} of ${t.target} (${targetPct}%)`);
    const targetNote = byCategory ? 'Measured by team category targets' : !t || !(t.target > 0) ? 'No monthly target' : '';
    return {
      employee: {
        id: emp.id, name: emp.name, employeeCode: emp.employeeCode, department: emp.department, designation: emp.designation,
        employmentStatus: emp.employmentStatus, loginStatus: emp.user ? emp.user.status : null,
      },
      month,
      attendance: { workingDays: s.workingDays, paidDays: round1(s.paidDays), presentDays: round1(s.presentDays), leaveDays: round1(s.leaveDays), absentDays: round1(s.absentDays), pct: attendancePct },
      target: hasTarget ? { joinings: t.joinings, target: t.target, pct: targetPct } : null,
      targetNote,
      score,
      band: bandOf(score),
      basis: score == null ? 'Nothing to measure yet this month' : `${bits.join(' · ')}${hasTarget ? '' : ` · score is attendance only (${byCategory ? 'Medical is measured by the team category targets' : 'no monthly target'})`}`,
    };
  });
}

module.exports = { calculate, scoreOf, bandOf, WEIGHTS };

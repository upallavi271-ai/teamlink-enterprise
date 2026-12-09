// ---------------------------------------------------------------------------
// CARRY-FORWARD LEAVE (founder 2026-11-25): "an employee who took no leave for 2 months has 2 leaves saved to take next month". Chosen with him:
//   * the saved leaves are the UNUSED monthly free leave day (HrConfig.paidLeaveDaysPerMonth, 1) of the earlier pay periods;
//   * they stay until 31 Dec and start again from zero in January (payroll month keys of one calendar year: Jan payroll resets);
//   * the months are LEAVE months (utils/leaveMonths.js, founder 2026-12-08): 16th to 15th for every month, counted from 16 Feb 2026;
//   * LEFT AND REJOINED (founder 2026-12-08, Luhitha): a month that touches the time away (utils/rejoin.js gap) gives no free day, and
//     what was saved before leaving ends there - after rejoining the person saves again from the first whole month back;
//   * SANDWICH DAYS (founder 2026-12-08: "in this year not mention the sandwich method to carry forward leaves"): in the leave months up
//     to leave.months.noSandwichUntil (TeamLink: all of 2026) a Sunday / holiday that is leave only because it sits between two leave
//     days is not counted in the month's leave for the saved days (the month shows how many were left out). Pay is not changed by it;
//   * CUT AS LOP ALREADY (founder 2026-12-09, G Keerthi 21 Oct: "lop cut to that day so its not saved leave consider"): when the person's
//     payslip for a month before the carry rule starts in payroll (settings.carry.effectiveFrom, Dec 2026) was issued, salary has cut the
//     leave beyond the free day as LOP, so no saved day is used for it as well: that month only ADDS saved days. A month whose payslip is
//     not issued yet (Oct 2026) still lets saved days cover the extra leave. The month shows how many days were cut (`cut`);
//   * an approved leave beyond this period's free day is paid from the saved days first, and only then cut as LOP (payrollLeaveRule.js).
// Worked out, never stored: for each earlier pay period of the year (cycle-aware: utils/payrollCycle.js) the approved leave days the person took
// (utils/attendanceDays.js rows, the same ones payroll reads), starting with the period the person had joined by:
//     used <= free  ->  the unused part is saved          used > free  ->  the extra is paid from the saved days (as far as they go)
// Reads only. Results of one earlier pay period are kept for 5 minutes (one payroll run asks for many people and many months).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const D = require('./attendanceDays');
const PC = require('./payrollCycle');
const LM = require('./leaveMonths');
const LR = require('./payrollLeaveRule');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const cache = new Map();
const TTL_MS = 5 * 60 * 1000;

// Map(employeeId -> { used, sandwich, issued, onRoll, from, to }) for ONE earlier payroll month (`issued`: that month's payslip exists). skipSandwich: sandwich days are not counted in
// `used` (`sandwich` = how many were left out).
async function usedIn(employees, q, policy, settings, skipSandwich = false) {
  const cycle = PC.cycleOf(q, settings.cycle);
  const out = new Map();
  const todo = [];
  const now = Date.now();
  employees.forEach((e) => {
    const c = cache.get(`${q}|${cycle.from}|${cycle.to}|${skipSandwich ? 's' : ''}|${e.id}`);
    if (c && now - c.t < TTL_MS) out.set(e.id, c.v); else todo.push(e);
  });
  if (todo.length) {
    const { days } = await D.loadDays(prisma, { employees: todo, from: cycle.from, to: cycle.to, cfg: policy });
    todo.forEach((e) => {
      const rows = days(e);
      const counted = rows.filter((r) => r.counted && (Number(r.leave) || 0) > 0);
      const left = skipSandwich ? counted.filter((r) => r.sandwich) : [];
      const used = r2(counted.filter((r) => !left.includes(r)).reduce((n, r) => n + (Number(r.leave) || 0), 0));
      const sandwich = r2(left.reduce((n, r) => n + (Number(r.leave) || 0), 0));
      const joined = e.dateOfJoining ? new Date(e.dateOfJoining).toISOString().slice(0, 10) : null;
      const v = { used, sandwich, onRoll: !joined || joined <= cycle.to, from: cycle.from, to: cycle.to };
      cache.set(`${q}|${cycle.from}|${cycle.to}|${skipSandwich ? 's' : ''}|${e.id}`, { t: now, v });
      out.set(e.id, v);
    });
  }
  // whether the month's payslip was issued is read fresh every time (it is not kept in the 5-minute cache above)
  const slips = await prisma.payslip.findMany({ where: { month: q, employeeId: { in: employees.map((e) => e.id) } }, select: { employeeId: true } }).catch(() => []);
  const issued = new Set(slips.map((x) => x.employeeId));
  employees.forEach((e) => { const v = out.get(e.id); if (v) out.set(e.id, { ...v, issued: issued.has(e.id) }); });
  return out;
}

// -> Map(employeeId -> { saved, months: [{ month, label, from, to, used, saved, covered }] }) : the days saved at the START of `month`.
async function carryIn(employees, month, policy, settings) {
  const free = Number(policy.paidLeaveDaysPerMonth || 0);
  const [y, m] = String(month).split('-').map(Number);
  const res = new Map(employees.map((e) => [e.id, { saved: 0, months: [] }]));
  const lm = await LM.load(settings);
  const leaveSettings = { ...settings, cycle: lm.cycle };
  const gaps = await D.rejoinGapsFor(prisma, employees.map((e) => e.id));
  const drawFrom = settings.carry && settings.carry.effectiveFrom ? String(settings.carry.effectiveFrom) : null; // saved days are used from this payroll month
  for (let i = 1; i < m; i += 1) {
    const q = `${y}-${pad(i)}`;
    if (lm.countFrom && q < lm.countFrom) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    const used = await usedIn(employees, q, policy, leaveSettings, !!(lm.noSandwichUntil && q <= lm.noSandwichUntil));
    employees.forEach((e) => {
      const u = used.get(e.id);
      const st = res.get(e.id);
      if (!u || !u.onRoll) return; // not yet with the company: no free day that month
      // away (left, then rejoined) at any time in this month: no free day, and the days saved before leaving end
      if ((gaps.get(e.id) || []).some((g) => g.from <= u.to && g.to >= u.from)) {
        if (st.saved > 0 || u.used > 0 || st.months.length) st.months.push({ month: q, label: PC.cycleOf(q, lm.cycle).label, from: u.from, to: u.to, used: u.used, sandwich: u.sandwich, saved: 0, covered: 0, away: true, ended: st.saved });
        st.saved = 0;
        return;
      }
      let saved = 0;
      let covered = 0;
      let cut = 0;
      if (u.used <= free) saved = r2(free - u.used);
      else if (drawFrom && q < drawFrom && u.issued) cut = r2(u.used - free); // that month's salary was issued: it cut this as LOP already, no saved day for it too
      else covered = Math.min(st.saved, r2(u.used - free));
      st.saved = r2(st.saved + saved - covered);
      st.months.push({ month: q, label: PC.cycleOf(q, lm.cycle).label, from: u.from, to: u.to, used: u.used, sandwich: u.sandwich, saved, covered, cut });
    });
  }
  return res;
}

// THIS MONTH SO FAR (founder 2026-12-08: "ee month nov16 to dec 15 leaves mention cheyaledha"): the running leave month's leave up to
// now, read fresh each time - the free day, the saved days it uses and anything beyond them, by the allocation salary uses
// (utils/payrollLeaveRule.js: earliest first; a leave still waiting can take the free day but never a saved day), with sandwich days left out
// in the months the saved days leave them out. `carry` = carryIn(...) for the same month (the days saved going into it).
// -> Map(employeeId -> { month, label, rangeText, used, waiting, sandwich, free, fromSaved, beyond, savedAfter } | { ..., away: true })
async function thisMonth(employees, month, policy, settings, carry) {
  const freeDays = Number(policy.paidLeaveDaysPerMonth || 0);
  const lm = await LM.load(settings);
  const c = PC.cycleOf(month, lm.cycle);
  const skip = !!(lm.noSandwichUntil && month <= lm.noSandwichUntil);
  const un = PC.unapprovedRuleFor(month, settings.unapproved);
  const gaps = await D.rejoinGapsFor(prisma, employees.map((e) => e.id));
  const { days } = await D.loadDays(prisma, { employees, from: c.from, to: c.to, cfg: policy });
  const out = new Map();
  employees.forEach((e) => {
    const joined = e.dateOfJoining ? new Date(e.dateOfJoining).toISOString().slice(0, 10) : null;
    if (joined && joined > c.to) return;
    const base = { month, label: c.label, rangeText: c.rangeText, from: c.from, to: c.to };
    if ((gaps.get(e.id) || []).some((g) => g.from <= c.to && g.to >= c.from)) { out.set(e.id, { ...base, away: true }); return; }
    const all = days(e);
    const rows = skip ? all.filter((r) => !r.sandwich) : all;
    const sandwich = r2(all.filter((r) => skip && r.sandwich && r.counted).reduce((n, r) => n + (Number(r.leave) || 0), 0));
    const saved = (carry && carry.get(e.id) ? carry.get(e.id).saved : 0) || 0;
    const a = LR.allocate(rows, { paidLeave: freeDays, days: un.active ? un.days : null, carry: saved });
    const used = r2(rows.filter((r) => r.counted).reduce((n, r) => n + (Number(r.leave) || 0), 0));
    const waiting = r2(rows.filter((r) => r.counted && LR.isLeavePending(r)).reduce((n, r) => n + (Number(r.pending) || 0), 0));
    const free = r2([...a.byDate.values()].reduce((n, p) => n + p.free, 0));
    // what the saved days will be after this month if nothing changes (the same arithmetic carryIn uses once the month is over)
    const savedAfter = used <= freeDays ? r2(saved + freeDays - used) : r2(saved - Math.min(saved, r2(used - freeDays)));
    out.set(e.id, { ...base, used, waiting, sandwich, free, fromSaved: a.carryUsed, beyond: a.leaveCost, savedAfter });
  });
  return out;
}

module.exports = { carryIn, thisMonth };

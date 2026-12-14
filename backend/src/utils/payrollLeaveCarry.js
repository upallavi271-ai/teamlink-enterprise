// ---------------------------------------------------------------------------
// CARRY-FORWARD LEAVE (founder 2026-11-25): "an employee who took no leave for 2 months has 2 leaves saved to take next month". Chosen with him:
//   * the saved leaves are the UNUSED monthly free leave day (HrConfig.paidLeaveDaysPerMonth, 1) of the earlier pay periods;
//   * they stay until the December pay month of the year ends (TeamLink, 16th-15th: 15 Dec - founder 2026-12-10: "End on 15 Dec"; calendar
//     months: 31 Dec) and start again from zero with the January pay month (payroll month keys of one calendar year); endsOn() says the date;
//   * the months are LEAVE months (utils/leaveMonths.js, founder 2026-12-08): 16th to 15th for every month, counted from 16 Feb 2026;
//   * LEFT AND REJOINED (founder 2026-12-08, Luhitha): the days saved before leaving end, and the months spent away give no free day. The
//     month the person comes back DOES count, like a joining month (founder 2026-12-10, Luhitha back on 9 Nov: "Yes, give it"); a month
//     that ends while they are still away gives nothing;
//   * SANDWICH DAYS (founder 2026-12-08: "in this year not mention the sandwich method to carry forward leaves"): in the leave months up
//     to leave.months.noSandwichUntil (TeamLink: all of 2026) a Sunday / holiday that is leave only because it sits between two leave
//     days is not counted in the month's leave for the saved days (the month shows how many were left out). Pay is not changed by it;
//   * LEAVE THAT SALARY CUT OR THAT WAS NOT APPROVED IN TIME USES NO SAVED DAY (founder 2026-12-09). Months before the carry rule starts in
//     payroll (settings.carry.effectiveFrom, Dec 2026) have no saved days in pay, so for the leave beyond the free day of such a month:
//       1. G Keerthi 21 Oct: "lop cut to that day so its not saved leave consider" - the LOP days on that month's payslip already paid for
//          the extra leave, so they use no saved day (the payslip LOP is the cap; a month with no payslip yet cuts nothing);
//       2. Keerthana 19 Oct: "the 19th leave is not approved, that case is 2 LOP for only the 19th" - a leave approved AFTER its pay period
//          closed (the 15th) counts as not approved WHEN SALARY CUT LOP for that month: those days are the LOP and use no saved day.
//          When the payslip has no LOP (or there is no payslip) a late approval is an approval (founder 2026-12-10, Priyanka P Oct: "the 4
//          carry forward leaves are approved and no LOP");
//       3. what is left (approved in time, not cut by the payslip) is paid from the saved days, as before.
//     A not-approved day is priced at the unapproved rule's days (2 LOP: settings.unapproved.days) when the payslip LOP is shared out, and a Sunday /
//     holiday that sits between an approved-in-time leave and a not-approved one IS counted (founder 2026-12-09, Keerthana: "17 free, 18 saved leave,
//     19 not approved = 2 LOP for only the 19th", saved days 1.5): it is paid from a saved day, the not-approved day carries the 2 LOP.
//     The month shows `cut` (days that used no saved day) and `late` (how many of them were approved after the month closed).
//     A payslip's LOP can be for late coming rather than leave (founder 2026-12-10, Priyanka P May): such months are listed in the app setting
//     NOT_LEAVE_KEY ({ employeeId, month }) and their payslip LOP then counts as nothing here;
//     A particular in-between Sunday / holiday can be said NOT to count even so (founder 2026-12-10, G Keerthi 20 Oct, Dussehra: not counted,
//     1 carry forward leave stays): listed in the app setting NOT_COUNTED_KEY ({ employeeId, date });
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
const NOT_LEAVE_KEY = 'leave.carry.lopNotForLeave';
const NOT_COUNTED_KEY = 'leave.carry.sandwichNotCounted';

// -> Set("employeeId|date"): in-between Sundays / holidays that never use a saved day
async function daysNotCounted() {
  const row = await prisma.appSetting.findUnique({ where: { key: NOT_COUNTED_KEY } }).catch(() => null);
  try { return new Set(JSON.parse((row && row.value) || '[]').map((x) => `${x.employeeId}|${x.date}`)); } catch { return new Set(); }
}

// -> Set("employeeId|month"): payslip months whose LOP was not for leave
async function notLeaveLop() {
  const row = await prisma.appSetting.findUnique({ where: { key: NOT_LEAVE_KEY } }).catch(() => null);
  try { return new Set(JSON.parse((row && row.value) || '[]').map((x) => `${x.employeeId}|${x.month}`)); } catch { return new Set(); }
}

// Map(employeeId -> { used, sandwich, mixedDays, late, issued, slipLop, onRoll, from, to }) for ONE earlier payroll month (`mixedDays`: sandwich days between an in-time and a late leave; `late`: counted leave days whose approval came after the month closed;
// `issued` / `slipLop`: that month's payslip and the LOP days on it). skipSandwich: sandwich days are not counted in `used` (`sandwich` = how many were left out).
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
    // approved leave requests of the month with the day they were decided (Indian date): approved after `cycle.to` = approved after the month closed
    const reqs = await prisma.leaveRequest.findMany({ where: { employeeId: { in: todo.map((e) => e.id) }, status: 'Approved', fromDate: { lte: cycle.to }, toDate: { gte: cycle.from } }, select: { employeeId: true, fromDate: true, toDate: true, decidedAt: true } }).catch(() => []);
    const lateOn = (employeeId, date) => reqs.some((r) => r.employeeId === employeeId && r.fromDate <= date && r.toDate >= date && r.decidedAt && new Date(r.decidedAt.getTime() + 330 * 60000).toISOString().slice(0, 10) > cycle.to);
    todo.forEach((e) => {
      const rows = days(e);
      const counted = rows.filter((r) => r.counted && (Number(r.leave) || 0) > 0).sort((a, b) => (a.date < b.date ? -1 : (a.date > b.date ? 1 : 0)));
      const real = counted.filter((r) => !r.sandwich);
      const lateRow = (r) => lateOn(e.id, r.date);
      // a sandwich day between an approved-in-time leave and a late one (`mixedDays`) is counted only when salary cut LOP that month (see carryIn); others are left out
      const mixed = (r) => {
        const before = [...real].reverse().find((x) => x.date < r.date);
        const after = real.find((x) => x.date > r.date);
        return !!before && !!after && lateRow(before) !== lateRow(after);
      };
      const left = skipSandwich ? counted.filter((r) => r.sandwich) : [];
      const kept = counted.filter((r) => !left.includes(r));
      const used = r2(kept.reduce((n, r) => n + (Number(r.leave) || 0), 0));
      const mixedDays = left.filter(mixed).map((r) => ({ date: r.date, leave: Number(r.leave) || 0 }));
      const late = r2(kept.filter((r) => !r.sandwich && lateRow(r)).reduce((n, r) => n + (Number(r.leave) || 0), 0));
      const sandwich = r2(left.reduce((n, r) => n + (Number(r.leave) || 0), 0));
      const joined = e.dateOfJoining ? new Date(e.dateOfJoining).toISOString().slice(0, 10) : null;
      const v = { used, sandwich, mixedDays, late, onRoll: !joined || joined <= cycle.to, from: cycle.from, to: cycle.to };
      cache.set(`${q}|${cycle.from}|${cycle.to}|${skipSandwich ? 's' : ''}|${e.id}`, { t: now, v });
      out.set(e.id, v);
    });
  }
  // whether the month's payslip was issued is read fresh every time (it is not kept in the 5-minute cache above)
  const slips = await prisma.payslip.findMany({ where: { month: q, employeeId: { in: employees.map((e) => e.id) } }, select: { employeeId: true, lopDays: true } }).catch(() => []);
  const slipOf = new Map(slips.map((x) => [x.employeeId, Number(x.lopDays) || 0]));
  employees.forEach((e) => { const v = out.get(e.id); if (v) out.set(e.id, { ...v, issued: slipOf.has(e.id), slipLop: slipOf.get(e.id) || 0 }); });
  return out;
}

// -> Map(employeeId -> { saved, months: [{ month, label, from, to, used, saved, covered }] }) : the days saved at the START of `month`.
async function carryIn(employees, month, policy, settings) {
  const free = Number(policy.paidLeaveDaysPerMonth || 0);
  const [y, m] = String(month).split('-').map(Number);
  const res = new Map(employees.map((e) => [e.id, { saved: 0, months: [] }]));
  if (await require('./policy2027').appliesMonth(month)) return res; // the policy of 16 Dec 2026 saves no days (utils/policy2027.js) // eslint-disable-line global-require
  const lm = await LM.load(settings);
  const leaveSettings = { ...settings, cycle: lm.cycle };
  const gaps = await D.rejoinGapsFor(prisma, employees.map((e) => e.id));
  const drawFrom = settings.carry && settings.carry.effectiveFrom ? String(settings.carry.effectiveFrom) : null; // saved days are used from this payroll month
  const unDays = Number(settings.unapproved && settings.unapproved.days) > 0 ? Number(settings.unapproved.days) : 2; // LOP a not-approved leave day costs
  const notLeave = await notLeaveLop();
  const notCounted = await daysNotCounted();
  for (let i = 1; i < m; i += 1) {
    const q = `${y}-${pad(i)}`;
    if (lm.countFrom && q < lm.countFrom) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    const used = await usedIn(employees, q, policy, leaveSettings, !!(lm.noSandwichUntil && q <= lm.noSandwichUntil));
    employees.forEach((e) => {
      const u = used.get(e.id);
      const st = res.get(e.id);
      if (!u || !u.onRoll) return; // not yet with the company: no free day that month
      // left and rejoined: the days saved before leaving end; a month that ends while still away gives no free day, the month back counts
      const away = (gaps.get(e.id) || []).filter((g) => g.from <= u.to && g.to >= u.from);
      const ended = away.length ? st.saved : 0;
      if (away.length) st.saved = 0;
      if (away.some((g) => g.to >= u.to)) {
        if (ended > 0 || u.used > 0 || st.months.length) st.months.push({ month: q, label: PC.cycleOf(q, lm.cycle).label, from: u.from, to: u.to, used: u.used, sandwich: u.sandwich, saved: 0, covered: 0, away: true, ended });
        return;
      }
      let saved = 0;
      let covered = 0;
      let cut = 0;
      let late = 0;
      const before = !!(drawFrom && q < drawFrom); // no saved days in pay yet: the payslip says what salary cut
      const lop = before && u.issued && !notLeave.has(`${e.id}|${q}`) ? u.slipLop || 0 : 0; // LOP salary cut that can be for leave
      const mix = lop > 0 ? r2((u.mixedDays || []).filter((x) => !notCounted.has(`${e.id}|${x.date}`)).reduce((n, x) => n + x.leave, 0)) : 0;
      const taken = r2(u.used + mix);
      if (taken <= free) saved = r2(free - taken);
      else {
        const extra = r2(taken - free);
        let rest = extra;
        if (before) {
          late = Math.min(extra, u.late || 0, lop); // approved after the month closed is "not approved" only as far as salary really cut LOP
          rest = r2(extra - late);
          const slipLeft = Math.max(0, r2(lop - late * unDays)); // the payslip LOP not already explained by the not-approved days (priced at 2 each)
          cut = r2(late + Math.min(rest, slipLeft));
          rest = r2(extra - cut);
        }
        covered = Math.min(st.saved, rest);
      }
      st.saved = r2(st.saved + saved - covered);
      st.months.push({ month: q, label: PC.cycleOf(q, lm.cycle).label, from: u.from, to: u.to, used: taken, sandwich: r2(u.sandwich - mix), saved, covered, cut, late, ...(ended > 0 ? { ended } : {}) });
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
    const gone = (gaps.get(e.id) || []).filter((g) => g.from <= c.to && g.to >= c.from);
    if (gone.some((g) => g.to >= c.to)) { out.set(e.id, { ...base, away: true }); return; }
    const rejoined = gone.length > 0; // back this month: the free day is theirs, nothing saved from before is
    const all = days(e);
    const rows = skip ? all.filter((r) => !r.sandwich) : all;
    const sandwich = r2(all.filter((r) => skip && r.sandwich && r.counted).reduce((n, r) => n + (Number(r.leave) || 0), 0));
    const saved = (!rejoined && carry && carry.get(e.id) ? carry.get(e.id).saved : 0) || 0;
    const a = LR.allocate(rows, { paidLeave: freeDays, days: un.active ? un.days : null, carry: saved });
    const used = r2(rows.filter((r) => r.counted).reduce((n, r) => n + (Number(r.leave) || 0), 0));
    const waiting = r2(rows.filter((r) => r.counted && LR.isLeavePending(r)).reduce((n, r) => n + (Number(r.pending) || 0), 0));
    const free = r2([...a.byDate.values()].reduce((n, p) => n + p.free, 0));
    // what the saved days will be after this month if nothing changes (the same arithmetic carryIn uses once the month is over)
    const savedAfter = used <= freeDays ? r2(saved + freeDays - used) : r2(saved - Math.min(saved, r2(used - freeDays)));
    out.set(e.id, { ...base, used, waiting, sandwich, free, fromSaved: a.carryUsed, beyond: a.leaveCost, savedAfter, ...(rejoined ? { rejoined } : {}) });
  });
  return out;
}

// -> the last date the days saved in `month`'s year can be used (YYYY-MM-DD), for the screens
async function endsOn(month, settings) {
  const lm = await LM.load(settings);
  return PC.cycleOf(`${String(month).slice(0, 4)}-12`, lm.cycle).to;
}

// a leave decision changes an earlier month's count too: drop what is kept for that person so the screens show it at once
const forget = (employeeId) => { [...cache.keys()].filter((k) => k.endsWith(`|${employeeId}`)).forEach((k) => cache.delete(k)); };

module.exports = { carryIn, thisMonth, endsOn, forget, NOT_LEAVE_KEY, NOT_COUNTED_KEY };

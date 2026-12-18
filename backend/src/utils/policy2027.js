// ---------------------------------------------------------------------------
// THE LEAVE POLICY OF 16 DECEMBER 2026 (founder 2026-12-14: "implement the new leave policy completely in HRMS"), in one place.
// Dates before 16 Dec 2026 keep the earlier rules; nothing stored is rewritten.
//  * a leave year is 16 Dec to 15 Dec. 6 Casual and 6 Sick are there from its first day and close with it; 1 Earned is added on
//    each 16th; Earned not used is carried forward;
//  * somebody who joins inside the year gets 1 Casual less for every pay month missed (joining 16 Mar 2027 = 3 Casual, and 9 Earned
//    by the year's end); Sick stays 6 (founder 2026-12-14);
//  * 2 paid leaves a pay month: 1 Casual OR Sick, and 1 Earned. Every further day is planned leave (the Super Admin approves): paid
//    while there is Earned balance, else 1 LOP a day;
//  * a pay month with no leave at all takes 1 Casual from the balance;
//  * a leave not approved by its date is rejected (utils/leaveDeadline.js); absent without approval is 2 LOP (the payroll rules);
//  * nothing is ever approved by itself (founder 2026-12-17): Sick Leave waits for the Team Lead like every other leave;
//  * salary on a 30-day basis. No free day, no saved days, no "the first leave of the month is Sick".
// Setting: AppSetting `leave.policy2027` { enabled } - on for TeamLink, off for a second company running this code (COMPANY_KEY).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');

const KEY = 'leave.policy2027';
const FROM = '2026-12-16';
const FIRST_MONTH = '2027-01'; // the pay month 16 Dec - 15 Jan
const FIRST_YEAR = 2027; // the leave year 16 Dec 2026 - 15 Dec 2027
const CASUAL_SICK = 6;
const DAY_BASIS = 30;
const USED = ['Approved', 'Cancellation Requested'];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const day = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

const defaults = () => ({ enabled: !String(process.env.COMPANY_KEY || '').trim() });
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return { ...defaults(), ...(row ? JSON.parse(row.value) : {}) }; } catch { return defaults(); }
}
const isOn = async () => !!(await getSettings()).enabled;
const appliesTo = async (date) => day(date) >= FROM && isOn();
const appliesMonth = async (month) => String(month) >= FIRST_MONTH && isOn();

const kindOf = (type) => {
  const t = String(type || '');
  if (/^casual\b/i.test(t)) return 'casual';
  if (/^sick\b/i.test(t)) return 'sick';
  if (/^earned\b/i.test(t)) return 'earned';
  return 'other';
};

// ---- who gets what -------------------------------------------------------
const inGap = (key, cycle, gaps) => { const c = PC.cycleOf(key, cycle); return (gaps || []).some((g) => g.from <= c.from && g.to >= c.to); };
const joinMonth = (joinedOn, cycle) => (joinedOn ? PC.monthOfDate(day(joinedOn), cycle).month : null);
const onRolls = (key, p) => !(p.joined && key < p.joined) && !inGap(key, p.cycle, p.gaps);

// Casual and Sick days of a leave year. Casual: 6, less 1 for every pay month of the year the person was not on the rolls (a joiner of
// 16 Mar 2027 missed 3 months: 3). Sick: 6 for anybody on the rolls in that year. -> { casual, sick }
function entitlement(year, p) {
  let on = 0;
  for (let m = 1; m <= 12; m += 1) if (onRolls(`${year}-${String(m).padStart(2, '0')}`, p)) on += 1;
  return { casual: Math.max(0, CASUAL_SICK - (12 - on)), sick: on ? CASUAL_SICK : 0 };
}

// ---- what one day of leave comes out of ------------------------------------
// One month's allocator over { cl, sl, el } balances: the first day of Casual OR Sick comes out of that balance; everything else
// comes out of the Earned balance while there is any; what is left is LOP.
function monthAllocator(bal) {
  let slot = 1;
  let used = null; // 'casual' | 'sick': only one of the two in a month
  return (type, amount) => {
    let left = r2(amount);
    const kind = kindOf(type);
    let own = 0;
    if ((kind === 'casual' || kind === 'sick') && (!used || used === kind) && slot > 0) {
      const k = kind === 'casual' ? 'cl' : 'sl';
      own = r2(Math.max(0, Math.min(left, slot, bal[k])));
      if (own > 0) { bal[k] = r2(bal[k] - own); slot = r2(slot - own); used = kind; left = r2(left - own); }
    }
    const earned = r2(Math.max(0, Math.min(left, bal.el)));
    bal.el = r2(bal.el - earned);
    left = r2(left - earned);
    return { paid: r2(own + earned), own, earned, lop: left };
  };
}

// A leave on the Saturday AND the Monday (full days): the Sunday between them is a leave day too.
function withSundays(days) {
  const full = new Map();
  days.forEach((d) => full.set(d.date, r2((full.get(d.date) || 0) + d.amount)));
  const out = [...days];
  [...full.keys()].forEach((sat) => {
    if (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6 || full.get(sat) < 1) return;
    const sun = addDays(sat, 1);
    const mon = addDays(sat, 2);
    if (sun < FROM || full.has(sun) || !(full.get(mon) >= 1)) return;
    const monday = days.find((d) => d.date === mon);
    out.push({ date: sun, type: monday.type, amount: 1, sunday: true });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * ONE person's approved leave from 16 Dec 2026, month after month.
 * days: [{ date, type, amount }]; p: { joined (month key), gaps, cycle }; upto: the running (or asked) pay month - months before it
 * are over (a month with no leave takes 1 Casual), Earned days are added up to it.
 * -> Map(monthKey -> { entitlement, earned, before: {cl,sl,el}, after: {cl,sl,el}, deducted })
 */
function walk(days, p, upto) {
  const byMonth = new Map();
  withSundays(days.filter((d) => d.date >= FROM)).forEach((d) => {
    const key = PC.monthOfDate(d.date, p.cycle).month;
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(d);
  });
  const lastDay = [...byMonth.keys(), String(upto), FIRST_MONTH].sort().pop();
  const out = new Map();
  const bal = { cl: 0, sl: 0, el: 0 };
  for (let key = FIRST_MONTH; key <= lastDay; key = PC.addMonths(key, 1)) {
    const year = Number(key.slice(0, 4));
    if (key.endsWith('-01')) { const e = entitlement(year, p); bal.cl = e.casual; bal.sl = e.sick; }
    const earned = key <= upto && onRolls(key, p) ? 1 : 0;
    bal.el = r2(bal.el + earned);
    const before = { ...bal };
    const list = byMonth.get(key) || [];
    const take = monthAllocator(bal);
    list.forEach((d) => take(d.type, d.amount));
    // a whole month worked with no leave at all (not the month somebody joins in part)
    let deducted = 0;
    if (key < upto && !list.length && onRolls(key, p) && !(p.joinedOn && p.joinedOn > PC.cycleOf(key, p.cycle).from) && bal.cl > 0) {
      deducted = Math.min(1, bal.cl);
      bal.cl = r2(bal.cl - deducted);
    }
    out.set(key, { entitlement: entitlement(year, p), earned, before, after: { ...bal }, deducted });
  }
  return out;
}

// ---- reading the people ----------------------------------------------------
async function people(employeeIds, cycle) {
  const rows = await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, dateOfJoining: true } });
  const gaps = await require('./attendanceDays').rejoinGapsFor(prisma, employeeIds); // eslint-disable-line global-require
  return new Map(rows.map((e) => [e.id, {
    cycle, gaps: gaps.get(e.id) || [], joined: joinMonth(e.dateOfJoining, cycle), joinedOn: e.dateOfJoining ? day(e.dateOfJoining) : null,
  }]));
}

// Approved leave of these people from 16 Dec, laid on its dates. -> Map(employeeId -> [{ date, type, amount }])
async function approvedDays(employeeIds) {
  const out = new Map(employeeIds.map((i) => [i, []]));
  const [rows, types] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: employeeIds }, status: { in: USED }, toDate: { gte: FROM } },
      select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, reason: true },
    }),
    prisma.leaveType.findMany({ where: { unit: 'unpaid' }, select: { name: true } }),
  ]);
  if (!rows.length) return out;
  const unpaid = new Set(types.map((t) => t.name));
  const charged = await require('./leaveCharge').chargedMap(rows.map((r) => r.id)); // eslint-disable-line global-require
  const last = rows.map((r) => day(r.toDate || r.fromDate)).sort().pop();
  const calendar = await require('./leaveDays').load('2026-12-01', addDays(last, 7)); // eslint-disable-line global-require
  const { daysOf } = require('./sickFirst'); // eslint-disable-line global-require
  rows.forEach((r) => {
    if (unpaid.has(r.type)) return;
    const amount = charged.has(r.id) ? charged.get(r.id) : Number(r.days == null ? 1 : r.days);
    daysOf(r, { calendar }, amount).forEach((d) => out.get(r.employeeId).push({ date: d.date, type: r.type, amount: d.amount }));
  });
  return out;
}

// -> Map(employeeId -> walk() result), with the Earned days up to the pay month `upto`.
async function ledgers(employeeIds, upto, cycle = null) {
  const c = cycle || (await require('./leaveMonths').load()).cycle; // eslint-disable-line global-require
  const [who, days] = await Promise.all([people(employeeIds, c), approvedDays(employeeIds)]);
  return new Map(employeeIds.map((id) => {
    const p = who.get(id) || { cycle: c, gaps: [], joined: null, joinedOn: null };
    return [id, { months: walk(days.get(id) || [], p, upto), person: p }];
  }));
}

// The balances of one leave year as the screens show them.
// -> Map(employeeId -> { casual: { total, taken }, sick: {..}, earned: {..} })
async function balanceViews(employeeIds, year, { month, cycle = null } = {}) {
  const upto = month < FIRST_MONTH ? FIRST_MONTH : month;
  const all = await ledgers(employeeIds, upto, cycle);
  const out = new Map();
  all.forEach(({ months, person }, id) => {
    const inYear = [...months].filter(([k]) => Number(k.slice(0, 4)) === year).map(([, v]) => v);
    const ent = entitlement(year, person);
    let cl = ent.casual; let sl = ent.sick; let elTotal = 0; let elLeft = 0; let elCarried = 0;
    if (inYear.length) {
      const first = inYear[0];
      const end = inYear[inYear.length - 1].after;
      cl = end.cl; sl = end.sl; elLeft = end.el;
      const carried = r2(first.before.el - first.earned);
      elCarried = carried;
      elTotal = r2(carried + inYear.reduce((n, m) => n + m.earned, 0));
    } else {
      // a year no leave month of which has started: only what is carried into it
      const before = [...months].filter(([k]) => Number(k.slice(0, 4)) < year).pop();
      elTotal = before ? before[1].after.el : 0;
      elLeft = elTotal;
      elCarried = elTotal;
    }
    const noLeaveCut = r2(inYear.reduce((n, m) => n + m.deducted, 0));
    out.set(id, {
      casual: { total: ent.casual, taken: r2(ent.casual - cl), ...(noLeaveCut ? { noLeaveCut } : {}) }, sick: { total: ent.sick, taken: r2(ent.sick - sl) },
      earned: { total: elTotal, taken: r2(elTotal - elLeft), carried: elCarried, added: r2(elTotal - elCarried) }, // carried in from the year before + added in this one
    });
  });
  return out;
}

// One leave year month by month (the Month-wise screen), from a ledgers() entry. A year before the policy: no Earned Leave yet.
// -> { casual: { credited: {key: n}, taken: {key: n}, cut: {key: n} }, sick: {..}, earned: {..} }
function monthView(entry, year) {
  if (year < FIRST_YEAR) return { earned: { credited: {}, taken: {}, cut: {} } };
  const out = {};
  ['casual', 'sick', 'earned'].forEach((k) => { out[k] = { credited: {}, taken: {}, cut: {} }; });
  const ent = entitlement(year, entry.person);
  out.casual.credited[`${year}-01`] = ent.casual;
  out.sick.credited[`${year}-01`] = ent.sick;
  [...entry.months].filter(([key]) => Number(key.slice(0, 4)) === year).forEach(([key, m]) => {
    out.casual.taken[key] = r2(m.before.cl - m.after.cl);
    out.casual.cut[key] = m.deducted;
    out.sick.taken[key] = r2(m.before.sl - m.after.sl);
    out.earned.credited[key] = m.earned;
    out.earned.taken[key] = r2(m.before.el - m.after.el);
    if (key.endsWith('-01')) out.earned.credited[key] = r2(m.before.el); // with what was carried forward
  });
  return out;
}

// ---- salary ----------------------------------------------------------------
// One pay month's attendance rows of one person -> the same shape as utils/payrollLeaveRule.js allocate().
// opening: { cl, sl, el } at the start of the month; opt: { days (LOP for a day not approved), rejected: Set(dates)|null, unmarkedUnpaid }
function allocateRows(rows, opening, opt) {
  const { isLeavePending } = require('./payrollLeaveRule'); // eslint-disable-line global-require
  const ANL = require('./absentNoLeave'); // eslint-disable-line global-require
  const un = Number(opt.days) > 0 ? Number(opt.days) : 2;
  const bal = { cl: 0, sl: 0, el: 0, ...(opening || {}) };
  const take = monthAllocator(bal);
  const byDate = new Map();
  const part = (date) => {
    if (!byDate.has(date)) byDate.set(date, { date, free: 0, carryUsed: 0, leaveCost: 0, pendingLop: 0, rejectedExtra: 0, pendingFraction: 0 });
    return byDate.get(date);
  };
  let leavePendingDays = 0;
  rows
    .filter((r) => r.counted && ((Number(r.leave) || 0) > 0 || isLeavePending(r)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((r) => {
      const p = part(r.date);
      const lv = Number(r.leave) || 0;
      if (lv > 0) { const got = take(r.leaveType, lv); p.free = got.paid; p.leaveCost = got.lop; }
      const pe = isLeavePending(r) ? Number(r.pending) || 0 : 0;
      leavePendingDays += pe;
      p.pendingFraction = r2(pe);
      p.pendingLop = r2(pe * un);
    });
  if (opt.rejected && opt.rejected.size) {
    rows.forEach((r) => {
      if (!opt.rejected.has(r.date) || !ANL.isFullCandidate(r)) return;
      const base = r.status === 'Missing Check-In' ? (opt.unmarkedUnpaid === false ? 0 : 1) : (Number(r.absent) || 1);
      const extra = r2(Math.max(0, un - base));
      if (extra) part(r.date).rejectedExtra = extra;
    });
  }
  const sum = (k) => r2([...byDate.values()].reduce((n, p) => n + p[k], 0));
  return {
    byDate, leavePendingDays: r2(leavePendingDays), pendingLop: sum('pendingLop'), leaveCost: sum('leaveCost'), rejectedExtra: sum('rejectedExtra'), carryUsed: 0, paidFromBalance: sum('free'),
  };
}

// Did this person join or leave inside that pay month? (30-day basis: such a month is paid day by day, utils/payrollCalc.js)
async function isPartMonth(employeeId, month) {
  const { cycle } = await PC.getSettings();
  const c = PC.cycleOf(month, cycle);
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { dateOfJoining: true } });
  if (e && e.dateOfJoining && day(e.dateOfJoining) > c.from) return true;
  const left = await require('./exitDate').effectiveExitDate(employeeId).catch(() => null); // eslint-disable-line global-require
  return !!(left && left < c.to);
}

// ---- applying ----------------------------------------------------------------
// What stops an employee's own application (null = nothing). `mine` = the leave they already have waiting or approved in those months.
function noticeProblem({ type, fromDate, today = todayIst() }) {
  const from = day(fromDate);
  if (from < today) return 'Leave cannot be applied for a date that has passed: it has to be approved by the leave date.';
  const kind = kindOf(type);
  if (kind === 'casual' && from <= today) return 'Casual Leave is applied at least 1 day before.';
  if (kind === 'earned' && from < addDays(today, 4)) return 'Earned Leave is applied at least 4 days before.';
  return null;
}

// "Only one of Casual or Sick in a pay month, and only 1 day of it." wanted / existing: [{ date, type, amount }]
function casualSickProblem({ type, wanted, existing, cycle }) {
  const kind = kindOf(type);
  if (kind !== 'casual' && kind !== 'sick') return null;
  const monthOf = (d) => PC.monthOfDate(d, cycle).month;
  const months = [...new Set(wanted.map((d) => monthOf(d.date)))];
  for (const m of months) { // eslint-disable-line no-restricted-syntax
    const had = existing.filter((d) => monthOf(d.date) === m && ['casual', 'sick'].includes(kindOf(d.type)));
    const asked = r2(wanted.filter((d) => monthOf(d.date) === m).reduce((n, d) => n + d.amount, 0));
    const c = PC.cycleOf(m, cycle);
    if (had.some((d) => kindOf(d.type) !== kind)) return `Only one of Casual or Sick Leave can be used in a payroll month (${c.rangeText}). Apply Earned or Planned Leave.`;
    if (r2(had.reduce((n, d) => n + d.amount, 0) + asked) > 1) return `Only 1 day of Casual or Sick Leave can be used in a payroll month (${c.rangeText}). Apply Earned or Planned Leave for the other days.`;
  }
  return null;
}

const NOTE = 'From 16 December 2026: 6 Casual and 6 Sick Leave a year, 1 Earned Leave added on the 16th of each month (carried forward). In a pay month (16th to 15th) 1 Casual or Sick and 1 Earned Leave are paid; further days are planned leave. A month with no leave takes 1 Casual Leave from the balance.';

module.exports = {
  KEY, FROM, FIRST_MONTH, FIRST_YEAR, DAY_BASIS, NOTE, getSettings, isOn, appliesTo, appliesMonth, kindOf, entitlement, monthAllocator, withSundays,
  walk, ledgers, balanceViews, monthView, approvedDays, allocateRows, isPartMonth, noticeProblem, casualSickProblem,
};

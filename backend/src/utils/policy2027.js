// ---------------------------------------------------------------------------
// THE LEAVE POLICY OF 16 DECEMBER 2026 (founder 2026-12-14: "implement the new leave policy completely in HRMS"), in one place.
// Dates before 16 Dec 2026 keep the earlier rules; nothing stored is rewritten.
//  * a leave year is 16 Dec to 15 Dec. CASUAL AND SICK ARE RELEASED MONTH BY MONTH, ONE A PAY MONTH, IN TURN (founder 2026-12-18:
//    "Jan Sick, Feb Casual, alternately"): the 1st, 3rd, 5th ... pay month of the year release 1 Sick Leave, the 2nd, 4th, 6th ...
//    release 1 Casual Leave (6 + 6 a year). A day not used is CARRIED FORWARD within the leave year (founder 2026-12-29) and lapses when
//    the year ends on 15 Dec; saved days may be taken together in any later pay month. 1 Earned is added on each 16th; Earned not used is
//    carried forward, into the next year too;
//  * somebody who joins inside the year is given the days of the pay months from their joining month on (joining 16 Mar 2027 =
//    5 Casual + 4 Sick, and 9 Earned by the year's end); somebody who has left is given nothing for the pay months that start after their
//    last working day (founder 2026-12-18: the new year starts fresh for the people who are here; what the leavers had stays in the year they left);
//  * a Casual / Sick day is paid from its own saved balance; any other day, and a Casual / Sick day beyond that balance, is planned
//    leave: paid while there is Earned balance, else 1 LOP a day. The pay month's first 2 days and the saved days are the Team Lead's to
//    approve, every further day the Super Admin's (utils/leaveSplit.js);
//  * a leave not approved by its date is rejected (utils/leaveDeadline.js); absent without approval is 2 LOP (the payroll rules);
//  * nothing is ever approved by itself (founder 2026-12-17): Sick Leave waits for the Team Lead like every other leave;
//  * salary on a 30-day basis. No free day, no "the first leave of the month is Sick".
// Setting: AppSetting `leave.policy2027` { enabled } - on for TeamLink, off for a second company running this code (COMPANY_KEY).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');
const MR = require('./leaveMonthly'); // a monthly release typed on a leave type replaces the policy's release of it (founder 2026-12-29)

const KEY = 'leave.policy2027';
const FROM = '2026-12-16';
const FIRST_MONTH = '2027-01'; // the pay month 16 Dec - 15 Jan
const FIRST_YEAR = 2027; // the leave year 16 Dec 2026 - 15 Dec 2027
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
// A pay month that starts after the person's last working day is not theirs: nobody who has left is released a new day.
const leftBefore = (key, p) => !!(p.leftOn && PC.cycleOf(key, p.cycle).from > p.leftOn);
const onRolls = (key, p) => !(p.joined && key < p.joined) && !inGap(key, p.cycle, p.gaps) && !leftBefore(key, p);

// WHICH OF THE TWO A PAY MONTH RELEASES (founder 2026-12-18): the 1st, 3rd, 5th ... pay month of the leave year (Jan, Mar, May ...) releases
// 1 Sick, the 2nd, 4th, 6th ... (Feb, Apr, Jun ...) 1 Casual. 'January' is the pay month 16 Dec - 15 Jan.
const releasedKind = (key) => (Number(String(key).slice(5)) % 2 === 1 ? 'sick' : 'casual');

// What one pay month releases to a person on the rolls: { cl, sl, el }. The policy's own count, unless a monthly release is typed on the
// leave type (p.monthly, from people()): then that many days of it every month.
function releaseOf(key, p) {
  const usual = { casual: releasedKind(key) === 'casual' ? 1 : 0, sick: releasedKind(key) === 'sick' ? 1 : 0, earned: 1 };
  const days = (kind) => { const n = p.monthly ? MR.daysFor(p.monthly.get(kind), key) : null; return n == null ? usual[kind] : n; };
  return { cl: days('casual'), sl: days('sick'), el: days('earned') };
}

// Casual and Sick days a leave year gives one person, over the pay months they are on the rolls. Usual rule: 1 a month, Sick in the odd
// months and Casual in the even ones (a full year 6 + 6; a joiner of 16 Mar 2027: 5 Casual + 4 Sick). -> { casual, sick }
function entitlement(year, p) {
  const out = { casual: 0, sick: 0 };
  for (let m = 1; m <= 12; m += 1) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    if (!onRolls(key, p)) continue; // eslint-disable-line no-continue
    const add = releaseOf(key, p);
    out.casual = r2(out.casual + add.cl);
    out.sick = r2(out.sick + add.sl);
  }
  return out;
}

// ---- what one day of leave comes out of ------------------------------------
// One month's allocator over { cl, sl, el } balances: a Casual / Sick day comes out of its own balance (the saved days too) while there
// is any; everything else comes out of the Earned balance while there is any; what is left is LOP.
function monthAllocator(bal) {
  return (type, amount) => {
    let left = r2(amount);
    const kind = kindOf(type);
    let own = 0;
    if (kind === 'casual' || kind === 'sick') {
      const k = kind === 'casual' ? 'cl' : 'sl';
      own = r2(Math.max(0, Math.min(left, bal[k])));
      if (own > 0) { bal[k] = r2(bal[k] - own); left = r2(left - own); }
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
 * days: [{ date, type, amount }]; p: { joined (month key), gaps, cycle }; upto: the running pay month - Earned days are added up to it;
 * ref: the pay month the balance is read for (the running one, or the month of a leave being applied for): Casual / Sick days still
 * unused in a leave year that ended before it have lapsed.
 * -> Map(monthKey -> { entitlement, earned, add: {cl,sl} (what this month releases), before: {cl,sl,el} (the month's balance as it
 *    opens, saved days included), after: {cl,sl,el}, used: {cl,sl}, lapsed: {cl,sl} })
 */
function walk(days, p, upto, ref = upto) {
  const byMonth = new Map();
  withSundays(days.filter((d) => d.date >= FROM)).forEach((d) => {
    const key = PC.monthOfDate(d.date, p.cycle).month;
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(d);
  });
  const lastDay = [...byMonth.keys(), String(upto), String(ref), FIRST_MONTH].sort().pop();
  const out = new Map();
  const bal = { cl: 0, sl: 0, el: 0 };
  for (let key = FIRST_MONTH; key <= lastDay; key = PC.addMonths(key, 1)) {
    const year = Number(key.slice(0, 4));
    const add = onRolls(key, p) ? releaseOf(key, p) : { cl: 0, sl: 0, el: 0 };
    const earned = key <= upto ? add.el : 0;
    bal.el = r2(bal.el + earned);
    // the month's Casual / Sick days are added to what was saved in this leave year; a new leave year starts with none
    if (key.endsWith('-01')) { bal.cl = 0; bal.sl = 0; }
    bal.cl = r2(bal.cl + add.cl);
    bal.sl = r2(bal.sl + add.sl);
    const before = { ...bal };
    const list = byMonth.get(key) || [];
    const take = monthAllocator(bal);
    list.forEach((d) => take(d.type, d.amount));
    const used = { cl: r2(before.cl - bal.cl), sl: r2(before.sl - bal.sl) };
    // a leave year that is over: what was never used lapses with its last pay month
    const over = key.endsWith('-12') && key < ref;
    const lapsed = over ? { cl: bal.cl, sl: bal.sl } : { cl: 0, sl: 0 };
    if (over) { bal.cl = 0; bal.sl = 0; }
    out.set(key, { entitlement: entitlement(year, p), earned, add: { cl: add.cl, sl: add.sl }, before, after: { ...bal }, used, lapsed });
  }
  return out;
}

// ---- reading the people ----------------------------------------------------
async function people(employeeIds, cycle) {
  const rows = await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, dateOfJoining: true } });
  const gaps = await require('./attendanceDays').rejoinGapsFor(prisma, employeeIds); // eslint-disable-line global-require
  const exits = await require('./exitDate').exitDatesFor(employeeIds).catch(() => new Map()); // eslint-disable-line global-require
  const set = await MR.rules();
  const monthly = new Map(); // 'casual' | 'sick' | 'earned' -> the release typed on that leave type
  set.forEach((list, type) => { const k = kindOf(type); if (k !== 'other') monthly.set(k, list); });
  return new Map(rows.map((e) => [e.id, {
    cycle, monthly, gaps: gaps.get(e.id) || [], joined: joinMonth(e.dateOfJoining, cycle), joinedOn: e.dateOfJoining ? day(e.dateOfJoining) : null,
    leftOn: (exits.get(e.id) || {}).date || null, // the last working day, when the person has one on record
  }]));
}

// Approved leave of these people from 16 Dec, laid on its dates. -> Map(employeeId -> [{ date, type, amount }])
async function approvedDays(employeeIds) {
  const out = new Map(employeeIds.map((i) => [i, []]));
  const [rows, types] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: employeeIds }, status: { in: USED }, toDate: { gte: FROM }, type: require('./optionalHoliday').NOT_LEAVE }, // eslint-disable-line global-require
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
async function ledgers(employeeIds, upto, cycle = null, ref = upto) {
  const c = cycle || (await require('./leaveMonths').load()).cycle; // eslint-disable-line global-require
  const [who, days] = await Promise.all([people(employeeIds, c), approvedDays(employeeIds)]);
  return new Map(employeeIds.map((id) => {
    const p = who.get(id) || { cycle: c, gaps: [], joined: null, joinedOn: null };
    return [id, { months: walk(days.get(id) || [], p, upto, ref), person: p }];
  }));
}

// The pay months of a leave year that release each of the two (for the screens): Jan, Mar, ... Sick; Feb, Apr, ... Casual.
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const releaseMonths = (kind) => MONTH_NAMES.filter((_, i) => releasedKind(`2000-${String(i + 1).padStart(2, '0')}`) === kind);

// The balances of one leave year as the screens show them. `month` is the running pay month, `castMonth` the pay month the balance is read
// for (a leave being applied for): Casual and Sick are read up to that month (the days released by then less those used), Earned for the
// running month.
// -> Map(employeeId -> { casual: { total, taken, used, lapsed, yearTotal, months }, sick: {..}, earned: {..} })
//    casual / sick: total = days released so far in the year, taken = used + lapsed (never used when the year ended), so that
//    total - taken is what is saved and can be used.
async function balanceViews(employeeIds, year, { month, cycle = null, castMonth = null } = {}) {
  const upto = month < FIRST_MONTH ? FIRST_MONTH : month;
  const ref = castMonth ? (castMonth < FIRST_MONTH ? FIRST_MONTH : castMonth) : upto;
  const all = await ledgers(employeeIds, upto, cycle, ref);
  const out = new Map();
  all.forEach(({ months, person }, id) => {
    const inYear = [...months].filter(([k]) => Number(k.slice(0, 4)) === year).map(([k, v]) => [k, v]);
    const ent = entitlement(year, person);
    const readTo = ref > `${year}-12` ? `${year}-12` : ref; // a finished year is read to its end
    const read = inYear.filter(([k]) => k <= readTo).map(([, v]) => v);
    const everyOf = (kind) => { const n = person.monthly ? MR.daysFor(person.monthly.get(kind), ref > `${year}-12` ? `${year}-12` : ref) : null; return n == null ? {} : { every: n }; };
    const kindView = (kind) => {
      const k = kind === 'casual' ? 'cl' : 'sl';
      const used = r2(read.reduce((n, m) => n + m.used[k], 0));
      const lapsed = r2(read.reduce((n, m) => n + m.lapsed[k], 0));
      return { total: r2(read.reduce((n, m) => n + m.add[k], 0)), taken: r2(used + lapsed), used, lapsed, yearTotal: ent[kind], months: releaseMonths(kind), ...everyOf(kind) };
    };
    const items = inYear.map(([, v]) => v);
    let elTotal = 0; let elLeft = 0; let elCarried = 0;
    if (items.length) {
      const first = items[0];
      elLeft = items[items.length - 1].after.el;
      elCarried = r2(first.before.el - first.earned);
      elTotal = r2(elCarried + items.reduce((n, m) => n + m.earned, 0));
    } else {
      // a year no leave month of which has started: only what is carried into it
      const before = [...months].filter(([k]) => Number(k.slice(0, 4)) < year).pop();
      elTotal = before ? before[1].after.el : 0;
      elLeft = elTotal;
      elCarried = elTotal;
    }
    out.set(id, {
      casual: kindView('casual'), sick: kindView('sick'),
      earned: { total: elTotal, taken: r2(elTotal - elLeft), carried: elCarried, added: r2(elTotal - elCarried), ...everyOf('earned') }, // carried in from the year before + added in this one
    });
  });
  return out;
}

// One leave year month by month (the Month-wise screen), from a ledgers() entry. A year before the policy: no Earned Leave yet.
// -> { casual: { credited: {key: n}, taken: {key: n}, lapsed: {key: n} }, sick: {..}, earned: {..} }
// credited = the day the pay month releases (Casual in the even months, Sick in the odd ones); lapsed = what was never used, on the year's last pay month.
function monthView(entry, year) {
  if (year < FIRST_YEAR) return { earned: { credited: {}, taken: {}, lapsed: {} } };
  const out = {};
  ['casual', 'sick', 'earned'].forEach((k) => { out[k] = { credited: {}, taken: {}, lapsed: {} }; });
  [...entry.months].filter(([key]) => Number(key.slice(0, 4)) === year).forEach(([key, m]) => {
    if (m.add.cl) out.casual.credited[key] = m.add.cl;
    if (m.add.sl) out.sick.credited[key] = m.add.sl;
    out.casual.taken[key] = m.used.cl;
    out.casual.lapsed[key] = m.lapsed.cl;
    out.sick.taken[key] = m.used.sl;
    out.sick.lapsed[key] = m.lapsed.sl;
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

// ---- saved Casual / Sick days (founder 2026-12-29: unused days carry forward to the end of the leave year) -------------
// booked / wanted: [{ date, type, amount }] (approved and waiting); person: from people(). A Casual / Sick day can be taken when it has
// been released by its pay month and no other booking of the year needs it.
const paidOf = (months, k) => r2([...months.values()].reduce((n, m) => n + m.used[k], 0));

// The days of one kind that can still be booked in pay month `month`.
function freeDays({ kind, month, booked, person }) {
  const last = `${String(month).slice(0, 4)}-12`;
  const k = kind === 'casual' ? 'cl' : 'sl';
  const months = walk(booked, person, last, last);
  const from = [...months].filter(([key]) => key >= month && key <= last).map(([, v]) => v.after[k]);
  return from.length ? r2(Math.max(0, Math.min(...from))) : 0;
}

// Days of each pay month paid from Casual / Sick days saved in earlier months (more than the 1 the month itself releases): the Team
// Lead approves these on top of the month's first 2 days (utils/leaveSplit.js). booked: approved and waiting days of the person, the
// ones being asked for included. -> Map(monthKey -> days)
function savedUsed({ booked, keys, person }) {
  const last = `${[...keys].sort().pop().slice(0, 4)}-12`;
  const months = walk(booked, person, last, last);
  return new Map(keys.map((k) => { const m = months.get(k); return [k, m ? r2(Math.max(0, m.used.cl + m.used.sl - (m.add.cl + m.add.sl))) : 0]; }));
}

// What stops this Casual / Sick application (null = the saved days cover it).
function carryProblem({ type, wanted, existing, person }) {
  const kind = kindOf(type);
  if (kind !== 'casual' && kind !== 'sick') return null;
  const days = wanted.filter((d) => d.date >= FROM);
  if (!days.length) return null;
  const k = kind === 'casual' ? 'cl' : 'sl';
  const monthOf = (d) => PC.monthOfDate(d.date, person.cycle).month;
  const last = `${days.map(monthOf).sort().pop().slice(0, 4)}-12`;
  const asked = r2(days.reduce((n, d) => n + d.amount, 0));
  const paid = paidOf(walk([...existing, ...days], person, last, last), k) - paidOf(walk(existing, person, last, last), k);
  if (paid >= asked - 0.001) return null;
  const first = days.map((d) => d.date).sort()[0];
  const free = freeDays({ kind, month: monthOf({ date: first }), booked: existing, person });
  const name = kind === 'casual' ? 'Casual' : 'Sick';
  const on = first.split('-').reverse().join('-');
  const have = free > 0 ? `You have only ${free} ${name} Leave day(s) for ${on}` : `You have no ${name} Leave day left for ${on}`;
  const every = person.monthly ? MR.daysFor(person.monthly.get(kind), monthOf({ date: first })) : null;
  const how = every == null ? `1 is released in each of ${releaseMonths(kind).join(', ')}` : `${every} is released every month`;
  return `${have}. ${how}, and unused days are saved until 15 Dec. Apply Earned or Planned Leave for the rest.`;
}

const NOTE = 'From 16 December 2026: 1 Casual or 1 Sick Leave is released each pay month, in turn (Sick in Jan, Mar, May, Jul, Sep, Nov; Casual in Feb, Apr, Jun, Aug, Oct, Dec: 6 + 6 a year); a day not used is carried forward and lapses on 15 December, when the leave year ends. 1 Earned Leave is added on the 16th of each month (carried forward, into the next year too). Saved Casual and Sick days can be taken together; further days are planned leave.';

module.exports = {
  KEY, FROM, FIRST_MONTH, FIRST_YEAR, DAY_BASIS, NOTE, getSettings, isOn, appliesTo, appliesMonth, kindOf, entitlement, releasedKind, releaseMonths, monthAllocator, withSundays,
  releaseOf, walk, ledgers, balanceViews, monthView, approvedDays, allocateRows, isPartMonth, noticeProblem, freeDays, savedUsed, carryProblem, people,
};

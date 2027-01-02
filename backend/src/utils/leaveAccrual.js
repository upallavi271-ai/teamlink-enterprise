// CASUAL AND SICK LEAVE ARE EARNED ONE A MONTH (founder 2026-12-12: "casual and sick leaves add month to month, not 12 at once; whichever
// month an employee joins, add from that month").
//  * the leave year is the twelve pay months January..December (16 December to 15 December with the 16-15 cycle);
//  * each pay month from the joining month adds 1 Casual and 1 Sick, up to the type's yearly limit; time away before rejoining adds nothing;
//  * what is not used lapses when the year ends, and the count starts again at 1 (founder: "start fresh");
//  * out of balance = that type cannot be applied; Planned Leave stays open (founder's words).
// READ-TIME ONLY: nothing stored is rewritten, so switching it off brings the old numbers back. For the year the rule starts in, "taken"
// stays the stored ledger (it holds the PulseHRM days); later years count the approved leave dated in that year.
// A total HR sets by hand is shown exactly as set until the leave year ends.
const prisma = require('../db');
const PC = require('./payrollCycle');
const P27 = require('./policy2027'); // the leave policy of 16 Dec 2026: 1 Casual or Sick released a pay month in turn, Earned 1 a month and carried
const MR = require('./leaveMonthly'); // a monthly release typed on a leave type (founder 2026-12-29)

const KEY = 'leave.accrual';
const HAND = 'Leave balance set by hand';
const EARNED = /^(casual|sick)\b/i;
const USED = ['Approved', 'Cancellation Requested'];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const day = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

const defaults = () => ({ enabled: !String(process.env.COMPANY_KEY || '').trim(), perMonth: 1, ledgerYear: 2026 });

async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return { ...defaults(), ...(row ? JSON.parse(row.value) : {}) }; } catch { return defaults(); }
}

async function context(now = Date.now()) {
  const s = await getSettings();
  const policy = await P27.isOn();
  // types with a monthly release typed on them. Where the policy is on, utils/policy2027.js counts Casual / Sick / Earned itself, so only
  // the other types are counted here.
  const typed = await MR.rules();
  const monthly = policy ? new Map([...typed].filter(([name]) => P27.kindOf(name) === 'other')) : new Map(typed);
  const active = (await prisma.leaveType.findMany()).filter((t) => t.active && t.unit !== 'unpaid');
  [...monthly.keys()].forEach((name) => { if (!active.some((t) => t.name === name)) monthly.delete(name); });
  const types = s.enabled ? active.filter((t) => !monthly.has(t.name) && Number(t.cap || 0) > 0 && (EARNED.test(t.name) || (policy && P27.kindOf(t.name) === 'earned'))) : [];
  if (!types.length && !monthly.size) return null;
  const { cycle } = await require('./leaveMonths').load(); // eslint-disable-line global-require
  const month = PC.monthOfDate(todayIst(now), cycle).month;
  const carried = monthly.size ? await MR.carry() : new Map(); // days handed over as a closing balance, added on top of the monthly release
  return {
    cycle, month, year: Number(month.slice(0, 4)), perMonth: Number(s.perMonth) || 1, ledgerYear: Number(s.ledgerYear), policy, monthly, typed, carried,
    // under the policy the yearly limit of the years BEFORE it stays 12, whatever the types are set to from now on
    types: new Map(types.map((t) => { const cap = t.unit === 'month' ? Number(t.cap) * 12 : Number(t.cap); return [t.name, policy ? Math.max(cap, 12) : cap]; })),
  };
}

const payMonth = (date, ctx) => PC.monthOfDate(day(date), ctx.cycle).month;
// The leave year a date falls in.
const yearOf = (date, ctx) => Number(payMonth(date, ctx).slice(0, 4));
// The balance year a leave starting on `on` is checked against: its own year, never one before the rule's first.
const yearFor = (on, ctx) => (on ? Math.max(ctx.ledgerYear, yearOf(on, ctx)) : ctx.year);

// The pay months that earn a day in `year`: this year up to the running pay month, a coming year its first month, a past year all twelve.
// leftOn = the last working day of somebody who has left: the pay months that start after it earn nothing.
function monthKeys(joinedOn, year, ctx, gaps = [], leftOn = null) {
  const upto = year === ctx.year ? Number(ctx.month.slice(5)) : (year > ctx.year ? 1 : 12);
  const joined = joinedOn ? payMonth(joinedOn, ctx) : null;
  const out = [];
  for (let m = 1; m <= upto; m += 1) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    if (joined && key < joined) continue; // eslint-disable-line no-continue
    const c = PC.cycleOf(key, ctx.cycle);
    if (gaps.some((g) => g.from <= c.from && g.to >= c.to)) continue; // eslint-disable-line no-continue
    if (leftOn && c.from > leftOn) continue; // eslint-disable-line no-continue
    out.push(key);
  }
  return out;
}
const monthsEarned = (joinedOn, year, ctx, gaps = []) => monthKeys(joinedOn, year, ctx, gaps).length;

// Days of one approved request that fall in each leave year. Map(year -> days)
function yearsOf(row, amount, ctx, calendar) {
  const out = new Map();
  if (yearOf(row.fromDate, ctx) === yearOf(row.toDate || row.fromDate, ctx)) return out.set(yearOf(row.fromDate, ctx), amount);
  require('./sickFirst').daysOf(row, { calendar }, amount) // eslint-disable-line global-require
    .forEach((x) => { const y = yearOf(x.date, ctx); out.set(y, r2((out.get(y) || 0) + x.amount)); });
  return out;
}

/**
 * The stored balance rows as they read under the rule, for one leave year.
 * Rows of other leave types, and every row while the rule is off, come back untouched.
 */
async function apply(rows, { ctx = undefined, on = null, year = null, month = null } = {}) {
  const c = ctx === undefined ? await context() : ctx;
  if (!c || !rows.length) return rows;
  if (c.monthly && c.monthly.size) rows = await applyMonthly(rows, c, Math.max(c.ledgerYear, year ? Number(year) : yearFor(on, c)), month); // eslint-disable-line no-param-reassign
  const mine = rows.filter((b) => c.types.has(b.type));
  if (!mine.length) return rows;
  const wanted = Math.max(c.ledgerYear, year ? Number(year) : yearFor(on, c));
  const ids = [...new Set(mine.map((b) => b.employeeId))];
  // FROM THE LEAVE YEAR 16 Dec 2026 - 15 Dec 2027 the new policy's own counting (utils/policy2027.js)
  if (c.policy && wanted >= P27.FIRST_YEAR) {
    // month: the pay month of a leave being applied for (Casual / Sick are read for it); else the running one
    const views = await P27.balanceViews(ids, wanted, { month: c.month, cycle: c.cycle, castMonth: month || null });
    const typed = new Set((await prisma.auditLog.findMany({
      where: { action: HAND, entityId: { in: mine.map((b) => b.id).filter(Boolean) }, createdAt: { gte: new Date(`${PC.cycleOf(`${wanted}-01`, c.cycle).from}T00:00:00+05:30`) } },
      select: { entityId: true },
    })).map((a) => a.entityId));
    return rows.map((b) => {
      const v = c.types.has(b.type) && !typed.has(b.id) && views.get(b.employeeId);
      const mineNow = v && v[P27.kindOf(b.type)];
      return mineNow ? {
        ...b, total: mineNow.total, taken: mineNow.taken,
        ...(mineNow.yearTotal != null ? { used: mineNow.used, lapsed: mineNow.lapsed, yearTotal: mineNow.yearTotal, months: mineNow.months } : {}), // Casual / Sick: released a month at a time
        ...(mineNow.carried != null ? { carried: mineNow.carried, added: mineNow.added } : {}),
        ...(mineNow.every != null ? { every: mineNow.every } : {}), // a monthly release typed on the type
      } : b;
    });
  }
  const [emps, requests, byHand] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, dateOfJoining: true } }),
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, type: { in: [...c.types.keys()] }, status: { in: USED }, toDate: { gte: PC.cycleOf(`${c.ledgerYear}-01`, c.cycle).from } },
      select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, reason: true },
    }),
    prisma.auditLog.findMany({
      where: { action: HAND, entityId: { in: mine.map((b) => b.id).filter(Boolean) }, createdAt: { gte: new Date(`${PC.cycleOf(`${wanted}-01`, c.cycle).from}T00:00:00+05:30`) } },
      select: { entityId: true },
    }),
  ]);
  const joined = new Map(emps.map((e) => [e.id, e.dateOfJoining]));
  const gaps = await require('./attendanceDays').rejoinGapsFor(prisma, ids); // eslint-disable-line global-require
  const charged = await require('./leaveCharge').chargedMap(requests.map((r) => r.id)); // eslint-disable-line global-require
  const straddle = requests.some((r) => yearOf(r.fromDate, c) !== yearOf(r.toDate || r.fromDate, c));
  const calendar = straddle ? await require('./leaveDays').load(`${c.ledgerYear - 1}-12-01`, `${c.year + 2}-12-31`) : null; // eslint-disable-line global-require
  const used = new Map(); // employee|type -> Map(year -> days)
  requests.forEach((r) => {
    const amount = charged.has(r.id) ? charged.get(r.id) : Number(r.days == null ? 1 : r.days);
    const k = `${r.employeeId}|${r.type}`;
    if (!used.has(k)) used.set(k, new Map());
    yearsOf(r, amount, c, calendar).forEach((d, y) => used.get(k).set(y, r2((used.get(k).get(y) || 0) + d)));
  });
  const set = new Set(byHand.map((a) => a.entityId));
  return rows.map((b) => {
    if (!c.types.has(b.type) || set.has(b.id)) return b;
    if (c.policy && P27.kindOf(b.type) === 'earned') return { ...b, total: 0, taken: 0 }; // Earned Leave starts on 16 Dec 2026
    const total = Math.min(c.types.get(b.type), r2(monthsEarned(joined.get(b.employeeId), wanted, c, gaps.get(b.employeeId) || []) * c.perMonth));
    const byYear = used.get(`${b.employeeId}|${b.type}`) || new Map();
    // the first year: the ledger, less leave already approved for a later year. After it: the leave dated in that year.
    const later = [...byYear].filter(([y]) => y > c.ledgerYear).reduce((s, [, d]) => s + d, 0);
    const taken = wanted === c.ledgerYear ? r2(Math.max(0, b.taken - later)) : r2(byYear.get(wanted) || 0);
    return { ...b, total, taken };
  });
}

// The month a leave year is read to: the running one, or the month of the leave being applied for when that is later.
const readTo = (year, ctx, month) => {
  const usual = year === ctx.year ? ctx.month : (year > ctx.year ? `${year}-01` : `${year}-12`);
  return month && month.startsWith(`${year}-`) && month > usual ? month : usual;
};
// The pay months of `year` that released days of a type to one person, up to the running month (or `month` when later): [{ key, days }]
function releasedMonths(entries, joinedOn, year, ctx, gaps = [], leftOn = null, month = null) {
  return monthKeys(joinedOn, year, { ...ctx, year, month: readTo(year, ctx, month) }, gaps, leftOn)
    .map((key) => ({ key, days: MR.daysFor(entries, key) })).filter((m) => m.days != null);
}

/**
 * Rows of the types with a monthly release, for one leave year: total = the days released so far this year, taken = the approved leave
 * dated in it from the month the release started. A total HR set by hand stays until the year ends.
 */
async function applyMonthly(rows, c, year, month = null) {
  const mine = rows.filter((b) => c.monthly.has(b.type));
  if (!mine.length) return rows;
  const ids = [...new Set(mine.map((b) => b.employeeId))];
  const from = PC.cycleOf(`${year}-01`, c.cycle).from;
  const [emps, requests, byHand] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, dateOfJoining: true } }),
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, type: { in: [...c.monthly.keys()] }, status: { in: USED }, toDate: { gte: from } },
      select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, reason: true },
    }),
    prisma.auditLog.findMany({
      where: { action: HAND, entityId: { in: mine.map((b) => b.id).filter(Boolean) }, createdAt: { gte: new Date(`${from}T00:00:00+05:30`) } },
      select: { entityId: true },
    }),
  ]);
  const joined = new Map(emps.map((e) => [e.id, e.dateOfJoining]));
  const gaps = await require('./attendanceDays').rejoinGapsFor(prisma, ids); // eslint-disable-line global-require
  const exits = await require('./exitDate').exitDatesFor(ids).catch(() => new Map()); // eslint-disable-line global-require
  const charged = await require('./leaveCharge').chargedMap(requests.map((r) => r.id)); // eslint-disable-line global-require
  const calendar = requests.length ? await require('./leaveDays').load(`${year - 1}-12-01`, `${year + 1}-01-31`) : null; // eslint-disable-line global-require
  const { daysOf } = require('./sickFirst'); // eslint-disable-line global-require
  const taken = new Map(); // employee|type -> days
  requests.forEach((r) => {
    const amount = charged.has(r.id) ? charged.get(r.id) : Number(r.days == null ? 1 : r.days);
    const start = MR.firstFrom(c.monthly.get(r.type));
    daysOf(r, { calendar }, amount).forEach((d) => {
      const key = payMonth(d.date, c);
      if (Number(key.slice(0, 4)) !== year || (start && key < start)) return;
      const k = `${r.employeeId}|${r.type}`;
      taken.set(k, r2((taken.get(k) || 0) + d.amount));
    });
  });
  const set = new Set(byHand.map((a) => a.entityId));
  return rows.map((b) => {
    if (!c.monthly.has(b.type)) return b;
    const entries = c.monthly.get(b.type);
    const every = MR.daysFor(entries, readTo(year, c, month));
    if (set.has(b.id)) return { ...b, every };
    const months = releasedMonths(entries, joined.get(b.employeeId), year, c, gaps.get(b.employeeId) || [], (exits.get(b.employeeId) || {}).date || null, month);
    const carried = MR.carryFor(c.carried, b.type, b.employeeId, year); // a closing balance handed over, on top of the monthly release
    return { ...b, total: r2(months.reduce((n, m) => n + m.days, 0) + carried), taken: taken.get(`${b.employeeId}|${b.type}`) || 0, every, ...(carried ? { carried } : {}) };
  });
}

// Waiting requests of an earned type count only against their own leave year.
function pendingCounts(row, ctx, year) {
  if (ctx && ctx.monthly && ctx.monthly.has(row.type) && row.fromDate) {
    const start = MR.firstFrom(ctx.monthly.get(row.type));
    return Math.max(ctx.ledgerYear, yearOf(row.fromDate, ctx)) === year && (!start || payMonth(row.fromDate, ctx) >= start);
  }
  if (!ctx || !ctx.types.has(row.type) || !row.fromDate) return true;
  return Math.max(ctx.ledgerYear, yearOf(row.fromDate, ctx)) === year;
}

// "The month's first leave day counts as Sick" (utils/sickFirst.js) takes only what Sick still has: the rest stays in the type it was
// applied as, Casual first. `rows` are one employee's rows after apply(); `shift` is sickFirst.shiftOf's.
function capShift(shift, rows, ctx) {
  if (!ctx) return shift;
  const sick = rows.find((b) => /^sick\b/i.test(b.type) && ctx.types.has(b.type));
  if (!sick) return shift;
  let room = Math.max(0, r2(sick.total - sick.taken));
  const out = { approved: { ...shift.approved }, pending: { ...shift.pending }, approvedTotal: shift.approvedTotal, pendingTotal: shift.pendingTotal };
  ['approved', 'pending'].forEach((bucket) => {
    const moved = out[`${bucket}Total`];
    const take = r2(Math.min(moved, room));
    let over = r2(moved - take);
    Object.keys(out[bucket]).sort((a, b) => (/^casual/i.test(a) ? -1 : 0) - (/^casual/i.test(b) ? -1 : 0)).forEach((type) => {
      const back = r2(Math.min(out[bucket][type], over));
      out[bucket][type] = r2(out[bucket][type] - back);
      over = r2(over - back);
    });
    out[`${bucket}Total`] = take;
    room = r2(room - take);
  });
  return out;
}

// The line the balance screens show while the rule is on.
const NOTE = 'Casual and Sick Leave are added 1 each pay month, from the joining month. Days not used lapse when the leave year ends (15 December).';

const noteFor = (ctx) => {
  const lines = [...((ctx && ctx.typed) || new Map())].map(([name, list]) => { const n = MR.daysFor(list, ctx.month); return n == null ? null : `${name}: ${n} released every month (${r2(n * 12)} a year).`; }).filter(Boolean);
  // a closing balance handed over for this leave year: shown once, so the total on the screen is understood
  [...((ctx && ctx.carried) || new Map())].forEach(([name, c]) => { if (c.year === ctx.year && ctx.monthly.has(name)) lines.push(`${name}: the closing balance handed over is added on top of the monthly release until the leave year ends.`); });
  if (ctx && ctx.policy && ctx.year >= P27.FIRST_YEAR) return [P27.NOTE, ...(lines.length ? ['Set in Leave Types since:', ...lines] : [])].join(' ');
  if (ctx && ctx.types.size) lines.unshift(NOTE);
  else if (lines.length) lines.push('Days not used are saved until the leave year ends.');
  return lines.join(' ');
};

module.exports = { noteFor, KEY, HAND, NOTE, getSettings, context, apply, releasedMonths, capShift, pendingCounts, monthKeys, monthsEarned, yearOf, yearFor };

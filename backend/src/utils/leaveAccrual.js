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
  if (!s.enabled) return null;
  const policy = await P27.isOn();
  const types = (await prisma.leaveType.findMany()).filter((t) => t.active && t.unit !== 'unpaid' && Number(t.cap || 0) > 0 && (EARNED.test(t.name) || (policy && P27.kindOf(t.name) === 'earned')));
  if (!types.length) return null;
  const { cycle } = await require('./leaveMonths').load(); // eslint-disable-line global-require
  const month = PC.monthOfDate(todayIst(now), cycle).month;
  return {
    cycle, month, year: Number(month.slice(0, 4)), perMonth: Number(s.perMonth) || 1, ledgerYear: Number(s.ledgerYear), policy,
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

// Waiting requests of an earned type count only against their own leave year.
function pendingCounts(row, ctx, year) {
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

const noteFor = (ctx) => (ctx && ctx.policy && ctx.year >= P27.FIRST_YEAR ? P27.NOTE : NOTE);

module.exports = { noteFor, KEY, HAND, NOTE, getSettings, context, apply, capShift, pendingCounts, monthKeys, monthsEarned, yearOf, yearFor };

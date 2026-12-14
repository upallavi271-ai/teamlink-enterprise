// ---------------------------------------------------------------------------
// THE FIRST LEAVE OF EVERY MONTH IS SICK LEAVE (founder 2026-12-04):
//   "Our company condition: every month the first leave is considered sick leave. If the employee takes planned or casual leave, that
//    month's first leave is sick leave. If they take no leave at all in a month, it becomes carry-forward leave."
// His answers: they apply as usual - the app takes 1 day from Sick Leave instead of Casual / Planned; "month" = the pay month
// (utils/payrollCycle.js: 16th to 15th where so set, the calendar month before that); for all of 2026; an unused day carries forward.
//
// NOTHING IS REWRITTEN. A request keeps the type it was applied with and the balance rows keep what is on record. This file works out
// which days count as Sick, and every screen that shows balances adds that on top. Switched off, the old numbers are back.
// Salary is not affected: payroll already gives the month's first leave day free, whatever its type.
//
//   * Only Sick, Casual and Planned Leave take part. A half day counts 0.5, so two half days make the month's one day.
//   * Approved leave claims the month's day first (earliest date), then waiting leave. Rejected and cancelled leave never does.
//   * An approved leave that is itself Sick Leave uses the month's day; nothing moves.
// Setting: AppSetting `leave.sickFirst` { enabled, from } - ON for TeamLink, OFF in a second company running this code (COMPANY_KEY).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');
const leaveDays = require('./leaveDays');
const leaveText = require('./leaveText');

const KEY = 'leave.sickFirst';
const FIRST_DAYS = 1; // the month's one day
const SICK = /^sick\b/i;
const MOVABLE = /^(casual|planned)\b/i;
const OPEN = ['Approved', 'Cancellation Requested', 'Pending'];
const PRECOUNTED = 'Leave imported — days already counted in PulseHRM availed';
const NEW = '__new__';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const day = (v) => String(v || '').slice(0, 10);
const addDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

const defaults = () => ({ enabled: !String(process.env.COMPANY_KEY || '').trim(), from: '2026-01-01' });

async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  try { return { ...defaults(), ...(row ? JSON.parse(row.value) : {}) }; } catch { return defaults(); }
}

async function saveSettings({ enabled }, actor = null) {
  if (typeof enabled !== 'boolean') return { error: 'Say whether it is on or off.' };
  const before = await getSettings();
  const settings = { ...before, enabled };
  const value = JSON.stringify(settings);
  const who = { updatedById: actor ? actor.id : null, updatedByName: actor ? actor.name : null };
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value, ...who }, create: { key: KEY, value, ...who } });
  return { before, settings };
}

// Everything the working-out needs, loaded once; null when the rule is off (or there is no Sick Leave type to move days to).
async function context() {
  const s = await getSettings();
  if (!s.enabled) return null;
  const types = (await prisma.leaveType.findMany()).filter((t) => t.active);
  const sick = types.find((t) => SICK.test(t.name));
  const movable = types.filter((t) => MOVABLE.test(t.name)).map((t) => t.name);
  if (!sick || !movable.length) return null;
  // the months are leave months, 16th to 15th, counted from 16 Feb 2026 (utils/leaveMonths.js, founder 2026-12-08)
  const lm = await require('./leaveMonths').load(); // eslint-disable-line global-require
  const from = lm.countFromDate && lm.countFromDate > s.from ? lm.countFromDate : s.from;
  const year = Number(todayIst().slice(0, 4));
  const calendar = await leaveDays.load(`${Number(from.slice(0, 4)) - 1}-12-01`, `${year + 2}-12-31`);
  // the rule ends where the leave policy of 16 Dec 2026 starts (utils/policy2027.js)
  const P27 = require('./policy2027'); // eslint-disable-line global-require
  return { sick: sick.name, movable, from, until: (await P27.isOn()) ? P27.FROM : null, cycle: lm.cycle, calendar };
}

const monthKeyOf = (date, ctx) => PC.monthOfDate(date, ctx.cycle).month;
// The pay month running today.
const currentMonthKey = (ctx, now = Date.now()) => monthKeyOf(todayIst(now), ctx);

// A request's days laid on its dates: whole days on the working dates in order, a half day 0.5; days that sit on no working date
// (a Sunday counted by the sandwich rule) go with the last date.
function daysOf(row, ctx, amount) {
  const from = day(row.fromDate);
  const to = day(row.toDate || row.fromDate);
  const half = leaveText.halfOf(row);
  let dates = [from];
  if (!half) {
    const skipped = new Set(leaveDays.countRange(from, to, ctx.calendar).skipped.map((x) => x.date));
    dates = [];
    for (let d = from; d <= to && dates.length < 400; d = addDay(d, 1)) if (!skipped.has(d)) dates.push(d);
  }
  let left = Number(amount);
  const out = [];
  dates.forEach((date) => {
    const a = r2(Math.max(0, Math.min(half ? 0.5 : 1, left)));
    if (a > 0) { out.push({ date, amount: a }); left = r2(left - a); }
  });
  if (left > 0) {
    if (out.length) out[out.length - 1].amount = r2(out[out.length - 1].amount + left);
    else out.push({ date: from, amount: left });
  }
  return out;
}

// The days of one request per pay month: { '2026-11': 1, '2026-12': 2 }.
function byMonth(row, ctx, amount = row.days) {
  const out = {};
  daysOf(row, ctx, amount == null ? 1 : amount).forEach((x) => { const k = monthKeyOf(x.date, ctx); out[k] = r2((out[k] || 0) + x.amount); });
  return out;
}

// ONE employee's leave -> the days that count as Sick Leave although applied as another type:
// [{ id, type, bucket: 'approved' | 'pending', month, date, days }]
function allocate(rows, ctx) {
  const entries = [];
  rows.forEach((r) => {
    if (!OPEN.includes(r.status) || (r.type !== ctx.sick && !ctx.movable.includes(r.type))) return;
    // waiting leave whose days PulseHRM already counted as taken behaves like approved leave
    const approved = r.status !== 'Pending' || !!r.precounted;
    const amount = approved && r.charged != null ? r.charged : Number(r.days == null ? 1 : r.days);
    daysOf(r, ctx, amount).forEach((x) => {
      if (x.date >= ctx.from && !(ctx.until && x.date >= ctx.until)) entries.push({ ...x, id: r.id, type: r.type, bucket: approved ? 'approved' : 'pending', at: new Date(r.createdAt || 0).getTime() });
    });
  });
  entries.sort((a, b) => (a.bucket === b.bucket ? 0 : a.bucket === 'approved' ? -1 : 1) || a.date.localeCompare(b.date) || a.at - b.at || String(a.id).localeCompare(String(b.id)));
  const left = new Map();
  const moves = [];
  entries.forEach((e) => {
    const month = monthKeyOf(e.date, ctx);
    const quota = left.has(month) ? left.get(month) : FIRST_DAYS;
    const take = r2(Math.min(quota, e.amount));
    if (take <= 0) return;
    left.set(month, r2(quota - take));
    if (e.type !== ctx.sick) moves.push({ id: e.id, type: e.type, bucket: e.bucket, month, date: e.date, days: take });
  });
  return moves;
}

// Map(employeeId -> moves) for these employees. `extra`: Map(employeeId -> rows not saved yet). Reads only.
async function movesFor(employeeIds, ctx = undefined, extra = null) {
  const c = ctx === undefined ? await context() : ctx;
  const out = new Map(employeeIds.map((i) => [i, []]));
  if (!c || !employeeIds.length) return out;
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: employeeIds }, status: { in: OPEN }, type: { in: [c.sick, ...c.movable] }, toDate: { gte: c.from } },
    select: { id: true, employeeId: true, type: true, status: true, fromDate: true, toDate: true, days: true, reason: true, createdAt: true },
  });
  // what an approved request really took (utils/leaveCharge.js): a day somebody came to work on does not use the month's day
  const charged = await require('./leaveCharge').chargedMap(rows.filter((r) => r.status !== 'Pending').map((r) => r.id)); // eslint-disable-line global-require
  const waiting = rows.filter((r) => r.status === 'Pending').map((r) => r.id);
  const pre = new Set(waiting.length ? (await prisma.auditLog.findMany({ where: { action: PRECOUNTED, entityId: { in: waiting } }, select: { entityId: true } })).map((a) => a.entityId) : []);
  const mine = new Map(employeeIds.map((i) => [i, []]));
  rows.forEach((r) => { const list = mine.get(r.employeeId); if (list) list.push({ ...r, charged: charged.has(r.id) ? charged.get(r.id) : null, precounted: pre.has(r.id) }); });
  mine.forEach((list, id) => out.set(id, allocate([...list, ...((extra && extra.get(id)) || [])], c)));
  return out;
}

// The moves of one balance year, summed per type.
function shiftOf(moves, year) {
  const out = { approved: {}, pending: {}, approvedTotal: 0, pendingTotal: 0 };
  (moves || []).filter((m) => String(m.month).startsWith(String(year))).forEach((m) => {
    out[m.bucket][m.type] = r2((out[m.bucket][m.type] || 0) + m.days);
    out[`${m.bucket}Total`] = r2(out[`${m.bucket}Total`] + m.days);
  });
  return out;
}

// The balance year on screen: the year of the running pay month.
const balanceYear = (ctx) => Number(currentMonthKey(ctx).slice(0, 4));

// What the balance on record reads with the rule: taken moved from Casual / Planned to Sick.
function adjustBalance(b, shift, ctx) {
  if (!ctx || !b) return b;
  const taken = b.type === ctx.sick ? r2(b.taken + shift.approvedTotal) : r2(Math.max(0, b.taken - (shift.approved[b.type] || 0)));
  return { ...b, taken };
}
// ...and the days still waiting, the same way.
function adjustPending(type, pending, shift, ctx) {
  if (!ctx) return pending;
  return type === ctx.sick ? r2(pending + shift.pendingTotal) : r2(Math.max(0, pending - (shift.pending[type] || 0)));
}

// How many days of an application not yet saved would count as Sick. -> { days, months: ['Dec 2026'], sick }
async function portionFor(employeeId, { type, fromDate, toDate, days, halfDay = null }) {
  const ctx = await context();
  const none = { days: 0, months: [], sick: ctx ? ctx.sick : null };
  if (!ctx || !ctx.movable.includes(type) || !(Number(days) > 0)) return none;
  const row = {
    id: NEW, employeeId, type, status: 'Pending', fromDate, toDate: toDate || fromDate, days: Number(days), createdAt: new Date(),
    reason: leaveText.compose({ reason: 'new', details: [['Half day', halfDay]] }),
  };
  const moves = (await movesFor([employeeId], ctx, new Map([[employeeId, [row]]]))).get(employeeId).filter((m) => m.id === NEW);
  return {
    days: r2(moves.reduce((n, m) => n + m.days, 0)),
    months: [...new Set(moves.map((m) => PC.cycleOf(m.month, ctx.cycle).label))],
    sick: ctx.sick,
  };
}

module.exports = {
  KEY, getSettings, saveSettings, context, allocate, movesFor, shiftOf, balanceYear, adjustBalance, adjustPending, portionFor, byMonth, daysOf, monthKeyOf, currentMonthKey,
};

// ---------------------------------------------------------------------------
// A MONTHLY RELEASE PER LEAVE TYPE (founder 2026-12-29: "beside the yearly number give one more field - how many to release every month -
// and release that many to every employee", for TeamLink and NISH).
//  * the count typed on the leave type is released every leave month to every employee on the rolls (from the joining month);
//    it DECIDES the yearly total (1 a month = 12 a year);
//  * it starts in the leave month in which it is saved; a later change applies from the month of the change, earlier months stay;
//  * days not used are saved until the leave year ends, then lapse;
//  * clearing the box goes back to the company's usual rule.
// Where the leave policy of 16 Dec 2026 is on (TeamLink) the count replaces that policy's release of the type (utils/policy2027.js reads it,
// so salary follows). Where it is off (NISH) the balance screens are worked out from it here. READ-TIME ONLY: no stored balance is changed.
// Setting: AppSetting `leave.monthlyRelease` { [leave type name]: [{ from: 'YYYY-MM', days: n | null }] }
// ---------------------------------------------------------------------------
const prisma = require('../db');

const KEY = 'leave.monthlyRelease';
const MAX = 31;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function all() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : {}; } catch { return {}; }
}
// Map(type name -> entries in month order)
async function rules() {
  return new Map(Object.entries(await all()).filter(([, list]) => Array.isArray(list) && list.length).map(([k, list]) => [k, [...list].sort((a, b) => a.from.localeCompare(b.from))]));
}
// The days leave month `month` releases by these entries; null = no monthly release for that month (the usual rule).
function daysFor(entries, month) {
  let days = null;
  (entries || []).forEach((e) => { if (e.from <= month) days = e.days; });
  return days == null ? null : r2(days);
}
const firstFrom = (entries) => ((entries || []).find((e) => e.days != null) || {}).from || null;

// Save the count typed on a type, from leave month `month`. days null = clear. keepPast: the months already released stay as they were
// (the policy company); without it clearing removes the rule altogether, and the earlier stored balances show again.
async function save(type, days, month, { keepPast = false } = {}) {
  const now = await all();
  const earlier = (now[type] || []).filter((e) => e.from < month);
  if (days != null) now[type] = [...earlier, { from: month, days: r2(days) }];
  else if (keepPast && earlier.some((e) => e.days != null)) now[type] = [...earlier, { from: month, days: null }];
  else delete now[type];
  const value = JSON.stringify(now);
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return now[type] || [];
}

// ---------------------------------------------------------------------------
// DAYS CARRIED IN (founder 2027-01-02, NISH: "this month everyone has the month's 1, and besides that add the leave balances in the Excel I
// gave"). A closing balance the company hands over is ADDED to what the monthly release gives; it does not replace it, and the monthly
// release keeps adding every month after. Valid for one leave year (`year`), then it lapses like any unused day.
// Setting: AppSetting `leave.carryIn` { [leave type name]: { year: 2027, note, days: { [employee id]: n } } }. READ-TIME ONLY.
// ---------------------------------------------------------------------------
const CARRY_KEY = 'leave.carryIn';

async function carryAll() {
  const row = await prisma.appSetting.findUnique({ where: { key: CARRY_KEY } }).catch(() => null);
  try { const v = row ? JSON.parse(row.value) : {}; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
// Map(type name -> { year, note, days: Map(employee id -> n) }) - only what has a year and at least one person
async function carry() {
  return new Map(Object.entries(await carryAll())
    .filter(([, v]) => v && Number.isInteger(v.year) && v.days && typeof v.days === 'object')
    .map(([name, v]) => [name, { year: v.year, note: v.note || '', days: new Map(Object.entries(v.days).map(([id, n]) => [id, r2(n)]).filter(([, n]) => n > 0)) }])
    .filter(([, v]) => v.days.size));
}
// The days carried in to one person for one leave type in one leave year (0 when none, or when the year is another one).
function carryFor(map, type, employeeId, year) {
  const c = map && map.get(type);
  return c && c.year === Number(year) ? (c.days.get(employeeId) || 0) : 0;
}
// Replace the carried-in days of a type. days: { [employee id]: n }. Returns the setting as it was before (for an undo file).
async function saveCarry(type, year, days, note = '') {
  const now = await carryAll();
  const before = now[type] || null;
  now[type] = { year: Number(year), note: String(note || ''), days: Object.fromEntries(Object.entries(days).map(([id, n]) => [id, r2(n)])) };
  const value = JSON.stringify(now);
  await prisma.appSetting.upsert({ where: { key: CARRY_KEY }, update: { value }, create: { key: CARRY_KEY, value } });
  return before;
}

module.exports = { KEY, MAX, all, rules, daysFor, firstFrom, save, CARRY_KEY, carry, carryFor, saveCarry };

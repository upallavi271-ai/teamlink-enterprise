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

module.exports = { KEY, MAX, all, rules, daysFor, firstFrom, save };

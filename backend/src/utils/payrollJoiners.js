'use strict';
// ---------------------------------------------------------------------------
// A NEW JOINER NEEDS 5 DAYS PRESENT (founder 2026-12-30: "new ga vachina employees lo mimum 5 days ithey ney payroll process avali";
// asked: days PRESENT, not days since joining; under that -> still working: the days are paid with a later month, left: not on the
// payroll; TeamLink and NISH, from the December 2026 payroll month).
//
// A new joiner is put on the payroll once they have `days` present days in total since joining. Until then no record is made. The month
// that takes them on also pays the months held back: one "Other earnings" line for each, with that month's PF carried on the line.
// Somebody who already has a record (any status) has started, and is never held again.
//
// Switch, per company: AppSetting 'payroll.joinerMinDays' {"days":5,"from":"2026-12"}. No setting = off.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { monthLabel } = require('./attendanceMath');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');

const KEY = 'payroll.joinerMinDays';
const GONE = ['Relieved', 'Exited', 'Terminated', 'Exit Process'];
const LOOK_BACK = 3; // payroll months a join can still be waiting

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isoDay = (d) => {
  if (!d) return null;
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10);
};
const prevMonth = (m) => {
  const [y, mm] = m.split('-').map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`;
};

async function getRule() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    return Number(v.days) > 0 && /^\d{4}-\d{2}$/.test(v.from) ? { days: Number(v.days), from: v.from } : null;
  } catch { return null; }
}

// Pure. months = the joining month .. the month being paid, in order: { month, present, hasRecord }.
// possible = the days still to come in the month being paid (0 once its pay period is over).
// -> { held, total, carry: [the earlier months that were held back] }
function decide(days, months, { gone = false, possible = 0 } = {}) {
  const before = months.slice(0, -1);
  const now = months[months.length - 1];
  if (before.some((m) => m.hasRecord)) return { held: false, total: null, carry: [] };
  let total = 0;
  for (const m of before) {
    total = r2(total + (Number(m.present) || 0));
    // the minimum was reached in an earlier month: that month's own record carries what came before it
    if (total >= days) return { held: false, total: null, carry: [] };
  }
  total = r2(total + (Number(now.present) || 0));
  if (total + (gone ? 0 : possible) < days) return { held: true, total, carry: [] };
  return { held: false, total, carry: before };
}

const reasonFor = (h) => (h.gone
  ? `New joiner who left with ${h.total} day(s) present (the payroll needs ${h.days}): not on the payroll.`
  : `New joiner with ${h.total} of ${h.days} days present: held. These days are paid with the month in which they reach ${h.days}.`);

// -> { held: Map(employeeId -> { total, days, gone }), lines: Map(employeeId -> [earning lines to add in `month`]) }
async function forMonth(month, { employeeIds = null, linesOnly = false } = {}) {
  const out = { held: new Map(), lines: new Map() };
  const rule = await getRule();
  if (!rule || !month || month < rule.from) return out;
  const E = require('./payrollEngine'); // eslint-disable-line global-require
  const PC = require('./payrollCycle'); // eslint-disable-line global-require
  const D = require('./attendanceDays'); // eslint-disable-line global-require
  const { versionsFor } = require('./salaryVersions'); // eslint-disable-line global-require

  const settings = await PC.getSettings();
  const months = [];
  for (let m = month, i = 0; i <= LOOK_BACK && m >= rule.from; i += 1, m = prevMonth(m)) months.unshift(m);
  const cycles = new Map(months.map((m) => [m, PC.cycleOf(m, settings.cycle)]));
  const first = cycles.get(months[0]).from;
  const last = cycles.get(month).to;
  if (linesOnly && months.length < 2) return out; // the rule's first month: nothing earlier to carry

  const where = [NOT_SYSTEM_EMPLOYEE, { dateOfJoining: { not: null } }];
  if (Array.isArray(employeeIds)) where.push({ id: { in: employeeIds } });
  const joiners = (await prisma.employee.findMany({ where: { AND: where } }))
    .filter((e) => { const d = isoDay(e.dateOfJoining); return d >= first && d <= last; })
    .map((e) => ({ e, joined: isoDay(e.dateOfJoining) }));
  if (!joiners.length) return out;
  joiners.forEach((j) => { j.from = months.find((m) => j.joined <= cycles.get(m).to); });

  const records = await prisma.employeePayrollRun.findMany({
    where: { employeeId: { in: joiners.map((j) => j.e.id) }, month: { in: months.slice(0, -1) } }, select: { employeeId: true, month: true },
  });
  // somebody already on an earlier record has started: nothing to hold or carry, so their attendance is not read
  const started = new Set(records.map((r) => r.employeeId));
  const todo = joiners.filter((j) => !started.has(j.e.id) && (!linesOnly || j.from < month));
  if (!todo.length) return out;
  const policy = await E.getPolicy();
  const inputs = new Map(); // month -> Map(employeeId -> attendance input)
  for (const m of months) {
    const list = todo.filter((j) => j.from <= m).map((j) => j.e);
    // eslint-disable-next-line no-await-in-loop
    inputs.set(m, list.length ? (await E.attendanceInputs(list, m, E.forMonth(policy, m))).map : new Map());
  }

  // working days still to come in the month being paid: somebody still here can yet reach the minimum
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const offs = D.weeklyOffs(policy);
  const toCome = (joined) => (today > last ? 0 : D.eachDay([today, joined, cycles.get(month).from].sort()[2], last)
    .filter((d) => !offs.has(new Date(`${d}T00:00:00Z`).getUTCDay())).length);

  const carry = [];
  todo.forEach((j) => {
    const { id } = j.e;
    const span = months.filter((m) => m >= j.from).map((m) => ({
      month: m, present: Number((inputs.get(m).get(id) || {}).daysPresent) || 0, hasRecord: false,
    }));
    const gone = GONE.includes(j.e.employmentStatus);
    const x = decide(rule.days, span, { gone, possible: toCome(j.joined) });
    if (x.held) out.held.set(id, { total: x.total, days: rule.days, gone });
    else x.carry.forEach((m) => carry.push({ id, ...m }));
  });
  if (!carry.length) return out;

  // what each held month would have paid, on that month's own salary record, days and rules
  const versions = new Map();
  for (const m of [...new Set([...carry.map((c) => c.month), month])]) {
    // eslint-disable-next-line no-await-in-loop
    versions.set(m, await versionsFor(carry.map((c) => c.id), m));
  }
  carry.forEach((c) => {
    const version = versions.get(c.month).get(c.id) || versions.get(month).get(c.id);
    const att = inputs.get(c.month).get(c.id);
    if (!version || !att) return;
    const row = E.computeEntry({ version, att, policy: E.forMonth(policy, c.month) });
    if (!(row.earnedGross > 0)) return;
    const list = out.lines.get(c.id) || [];
    list.push({
      id: `adj-join-${c.month}`, adj: `join-${c.month}`, sourceMonth: c.month,
      label: `Joining days of ${monthLabel(c.month)} (${c.present} present)`, amount: row.earnedGross,
      pfEmployee: row.pfEmployee || 0, pfEmployer: row.pfEmployer || 0, gratuity: row.gratuity || 0,
    });
    out.lines.set(c.id, list);
  });
  return out;
}

module.exports = { KEY, getRule, decide, reasonFor, forMonth };

// ---------------------------------------------------------------------------
// WHO APPROVES A LEAVE, BY THE PAY MONTH (founder 2026-11-25 / 27):
//   "In a month the TL gives approval for 2 days; more than that the Super Admin gives. If the employee puts 4 leaves in that month, the TL
//    approves 2 leaves and the Super Admin the remaining 2." His answers: counted PER MONTH; the days are SPLIT (the employee can end up
//    with only 2 approved); the days within the 2 need the Team Lead and then HR; STL and Manager only see them.
//
//   * The first `limit` leave days of a pay month (limit = the TL Approval Rule's number, 2)  ->  Team Lead, then HR. Both must approve.
//   * Every further leave day of that month                                                    ->  the Super Admin only.
//   * CARRY-FORWARD (founder 2026-11-27: "carry-forward leaves go to the Team Lead - make it a rule"): the saved leave days the pay month
//     starts with are added to the limit, so a month's quota = limit + carried (see carriedInto below). No carry-forward rule on = + 0.
//   "Month" = the PAY MONTH of utils/payrollCycle.js (16th to 15th when so set), the same month as the free leave day in payroll.
//   Days already applied in that month (waiting or approved, any leave type) use up the quota first; rejected and cancelled ones do not.
//   A half day counts 0.5. A day is within the quota only if it fits whole.
//
// HOW. Each stretch of an application with one kind of approval is saved as its own LeaveRequest row (usually one or two), so balances,
// attendance, the sandwich rule and the payroll rules (utils/payrollLeaveRule.js) work on them unchanged: an approved row is approved leave,
// a waiting row is waiting leave. Meta key leave.meta.<id>.split:
//   { group: <first id>, ids: [..], kinds: ['tl'|'sa'..], part: n, of: n, kind: 'tl'|'sa', limit, totalDays, fromDate, toDate (whole
//     application), months: [{ key, label, rangeText, usedBefore, carried }], carried (of this part's month) }
//
// NOT UNDER THIS RULE (the earlier routing applies unchanged): the setting is off; the TL rule is off or counts requests instead of days;
// a TL's / STL's own leave (utils/leadLeave.js: only the Super Admin, whole); somebody with no Team Lead and no HR above them on the chain
// (a Manager's own leave); a leave HR marked in attendance or one that came from Pulse. Requests raised before keep the routing they were
// raised with (no meta.split).
// WHEN AN EARLIER LEAVE LEAVES THE MONTH (founder 2026-12-09, "Yes, build it"): the routing is fixed when a leave is applied, so a waiting leave that
// went to the Super Admin only because an earlier leave of the same pay month was counted (a repeated copy, or one that is rejected or
// cancelled afterwards) would stay there. rebalance() below moves it back to the Team Lead when - counting only the leaves applied before it -
// all its days now fit the month's first days. Called after a leave is rejected, cancelled or deleted (routes/leave.js).
// Setting: AppSetting `leave.splitApproval` { enabled } - ON for TeamLink unless somebody switched it off. A second company running this
// code (COMPANY_KEY set, utils/companyGuard.js) starts OFF: its approvals do not change unless its own Super Admin switches it on.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const leaveMeta = require('./leaveMeta');
const leaveDays = require('./leaveDays');
const leaveText = require('./leaveText');
const OH = require('./optionalHoliday'); // an optional holiday is not leave: it uses no day of the month
const PC = require('./payrollCycle');
const policy = require('./leavePolicy');
const leadRule = require('./leadLeave');
const LC = require('./payrollLeaveCarry'); // the unused monthly free leave day, saved until the leave year ends

const P27 = require('./policy2027'); // from 16 Dec 2026 the Team Lead alone approves the month's first 2 days

const KEY = 'leave.splitApproval';
const defaults = () => ({ enabled: !String(process.env.COMPANY_KEY || '').trim() });
const USES_QUOTA = ['Pending', 'Approved', 'Cancellation Requested'];
const LABEL = { TL: 'Team Lead', STL: 'STL', HR: 'HR', SUPER_ADMIN: 'Super Admin', MANAGER: 'Manager', ASSISTANT_MANAGER: 'Assistant Manager' };

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const plural = (n) => `${n} day${Number(n) === 1 ? '' : 's'}`;
const day = (v) => String(v || '').slice(0, 10);
const dmy = (iso) => { const s = day(iso); return s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : ''; };
const span = (from, to) => (to && day(to) !== day(from) ? `${dmy(from)} to ${dmy(to)}` : dmy(from));

// "2 days", or "2 days + 3 carried-forward days"
const quota = (limit, carried) => (Number(carried) > 0 ? `${plural(limit)} + ${r2(carried)} carried-forward day${Number(carried) === 1 ? '' : 's'}` : plural(limit));
const saNote = (limit, carried) => `Beyond the first ${quota(limit, carried)} of leave in the pay month - only the Super Admin approves or rejects these`;
const saVisNote = (limit, carried) => `Not needed - leave beyond ${quota(limit, carried)} in the pay month is decided by the Super Admin. Shown for information.`;
const tlVisNote = (limit, carried) => `Not needed - the first ${quota(limit, carried)} of leave in the pay month are approved by the Team Lead. Shown for information.`;
const refusal = (split) => `These days are beyond the first ${quota(split.limit, split.carried)} of leave in the pay month: only the Super Admin approves or rejects them.`;
// What the approver of one row is told, and what the Team Lead's screen says. hr === false: nobody holds HR on this leave's chain.
const explain = (split) => (split.kind === 'sa'
  ? `Beyond the first ${quota(split.limit, split.carried)} of leave in this pay month: only the Super Admin approves.`
  : split.leadOnly
    ? `Within the first ${quota(split.limit, split.carried)} of leave in this pay month: the Team Lead approves.`
  : split.hr === false
    ? `Within the first ${quota(split.limit, split.carried)} of leave in this pay month: the Team Lead approves (no HR approver is set for this department).`
    : `Within the first ${quota(split.limit, split.carried)} of leave in this pay month: the Team Lead and then HR both approve.`);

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

// What the settings screen says: on / off, the day limit (the TL rule's), and why it does nothing when it does not.
async function status() {
  const [settings, rule] = await Promise.all([getSettings(), policy.getTlRule()]);
  let blockedBy = null;
  if (!rule.enabled) blockedBy = 'The TL Approval Rule is switched off, so a TL may approve a leave of any length.';
  else if (rule.mode !== 'days') blockedBy = 'The TL Approval Rule counts requests per month, not days.';
  else if (!(rule.limit >= 1)) blockedBy = 'The TL day limit is 0.';
  return { enabled: !!settings.enabled, limit: rule.limit, applies: !!settings.enabled && !blockedBy, blockedBy };
}

// The days of from..to that a leave really uses (no Sundays / week offs / company holidays).
async function countedDates(fromDate, toDate) {
  const c = await leaveDays.countFor(fromDate, toDate);
  const skip = new Set(c.skipped.map((s) => s.date));
  const out = [];
  const d = new Date(`${day(fromDate)}T00:00:00Z`);
  for (let i = 0; i < c.calendarDays; i += 1) {
    const iso = d.toISOString().slice(0, 10);
    if (!skip.has(iso)) out.push(iso);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// A request's days laid on its dates: [{ date, amount }] - whole days in date order, a half day 0.5.
async function daysOnDates({ fromDate, toDate, days, halfDay = null }) {
  const dates = halfDay ? [day(fromDate)] : await countedDates(fromDate, toDate || fromDate);
  let left = Number(days != null ? days : dates.length);
  return dates.map((date) => {
    const amount = r2(Math.max(0, Math.min(halfDay ? 0.5 : 1, left)));
    left = r2(left - amount);
    return { date, amount };
  }).filter((x) => x.amount > 0);
}

// Leave days this employee has already applied (waiting or approved) in each of these pay months. -> Map(monthKey -> days)
// createdBefore: count only leaves saved before that moment (a waiting leave is judged by the leaves applied before it).
async function usedInMonths(employeeId, monthKeys, cycle, excludeId = null, statuses = USES_QUOTA, createdBefore = null) {
  const used = new Map(monthKeys.map((k) => [k, 0]));
  if (!monthKeys.length) return used;
  const ranges = monthKeys.map((k) => PC.cycleOf(k, cycle));
  const from = ranges.map((r) => r.from).sort()[0];
  const to = ranges.map((r) => r.to).sort().pop();
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId, type: OH.NOT_LEAVE, status: { in: statuses }, fromDate: { lte: to }, toDate: { gte: from }, ...(excludeId ? { id: { not: excludeId } } : {}), ...(createdBefore ? { createdAt: { lt: createdBefore } } : {}) },
    select: { fromDate: true, toDate: true, days: true, reason: true },
  });
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    const laid = await daysOnDates({ fromDate: r.fromDate, toDate: r.toDate, days: r.days, halfDay: leaveText.halfOf(r) }); // eslint-disable-line no-await-in-loop
    laid.forEach((x) => {
      const m = PC.monthOfDate(x.date, cycle);
      if (m && used.has(m.month)) used.set(m.month, r2(used.get(m.month) + x.amount));
    });
  }
  return used;
}

// CARRY-FORWARD LEAVE ON TOP OF THE FIRST DAYS (founder 2026-11-27). The saved days a pay month starts with (utils/payrollLeaveCarry.js:
// the unused free leave day of the earlier pay months of the same year) - less what is already spoken for, so one saved day is never given
// twice: leave still WAITING in an earlier month beyond that month's free day, and any leave applied in a month between the running one
// and the asked one. Nothing is earned ahead: a month after the running one gets what was saved up to the running month, a later year
// starts from zero. `ahead` = days of the SAME application in earlier months, which use saved days too.
async function carriedInto(employee, monthKey, { cycle, settings, excludeId = null, ahead = new Map(), createdBefore = null }) {
  if (await P27.appliesMonth(monthKey)) return 0; // under the policy of 16 Dec 2026 the saved days are counted by savedInMonths
  if (!settings.carry || !settings.carry.effectiveFrom) return 0; // the carry-forward leave rule is not on
  const config = await require('./payrollEngine').getPolicy(); // eslint-disable-line global-require
  const free = Number(config.paidLeaveDaysPerMonth || 0);
  const running = PC.monthOfDate(todayIst(), cycle).month;
  if (monthKey.slice(0, 4) > running.slice(0, 4)) return 0;
  const from = monthKey < running ? monthKey : running;
  const info = (await LC.carryIn([employee], from, config, settings)).get(employee.id);
  if (!info) return 0;
  const earlier = info.months.map((m) => m.month);
  const between = [];
  for (let k = from; k < monthKey; k = PC.addMonths(k, 1)) between.push(k);
  const waiting = await usedInMonths(employee.id, earlier, (await require('./leaveMonths').load(settings)).cycle, excludeId, ['Pending'], createdBefore); // eslint-disable-line global-require
  const applied = await usedInMonths(employee.id, between, cycle, excludeId, USES_QUOTA, createdBefore);
  let claimed = 0;
  info.months.forEach((m) => { claimed += Math.max(0, (waiting.get(m.month) || 0) - Math.max(0, free - m.used)); });
  between.forEach((k) => { claimed += Math.max(0, (applied.get(k) || 0) - free); });
  ahead.forEach((v, k) => { if (k < monthKey) claimed += Math.max(0, v.before + v.days - free) - Math.max(0, v.before - free); });
  return r2(Math.max(0, info.saved - claimed));
}

// THE LAST 3 MONTHS (founder 2026-11-27: "leave history last 3 months must be seen on the approve / reject tab itself"): the running pay
// month and the 3 before it, with the days approved / waiting / rejected in each; `ids` = the requests that touch that window (or come
// after it). A request's days are laid on its dates, so one crossing two pay months is counted in both.
const RECENT_MONTHS = 3;
const BUCKET = { Approved: 'approved', 'Cancellation Requested': 'approved', Pending: 'pending', Rejected: 'rejected' };
const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

async function recentMonths(rows, today = todayIst()) {
  const { cycle } = await PC.getSettings();
  const current = PC.monthOfDate(today, cycle).month;
  const empty = () => ({ approved: 0, pending: 0, rejected: 0 });
  const months = Array.from({ length: RECENT_MONTHS + 1 }, (_, i) => { // newest first
    const c = PC.cycleOf(PC.addMonths(current, -i), cycle);
    return { key: c.key, label: c.label, rangeText: c.rangeText, from: c.from, current: i === 0, ...empty() };
  });
  const since = months[months.length - 1].from;
  const later = empty(); // already applied for a pay month after the running one
  const recent = rows.filter((r) => day(r.toDate || r.fromDate) >= since);
  for (const r of recent) { // eslint-disable-line no-restricted-syntax
    const bucket = OH.is(r.type) ? null : BUCKET[r.status]; // a cancelled leave is listed but counts nowhere, and so is an optional holiday
    if (bucket) {
      const laid = await daysOnDates({ fromDate: r.fromDate, toDate: r.toDate, days: r.days ?? 1, halfDay: leaveText.halfOf(r) }); // eslint-disable-line no-await-in-loop
      // days that sit on no working date (a Sunday counted by the sandwich rule) go with the leave's last date
      const rest = r2(Number(r.days ?? 1) - laid.reduce((n, x) => n + x.amount, 0));
      if (rest > 0) laid.push({ date: laid.length ? laid[laid.length - 1].date : day(r.fromDate), amount: rest });
      laid.filter((x) => x.date >= since).forEach((x) => {
        const key = PC.monthOfDate(x.date, cycle).month;
        const into = key > current ? later : months.find((m) => m.key === key);
        if (into) into[bucket] = r2(into[bucket] + x.amount);
      });
    }
  }
  return { since, months, later: later.approved + later.pending + later.rejected > 0 ? later : null, ids: recent.map((r) => r.id) };
}

// How would this application be approved? -> null (not under this rule) or
// { limit, totalDays, months: [{ key, label, rangeText, usedBefore, carried }], parts: [{ kind: 'tl'|'sa', fromDate, toDate, days, carried }] }
// excludeId: the application itself when it is already saved, so it is not counted as used before.
// Casual / Sick days saved from earlier pay months that this application (with the leave already booked) uses in each pay month: they are
// the Team Lead's to approve on top of the month's first days (founder 2026-12-29). Map(monthKey -> days)
async function savedInMonths({ employee, type, laid, keys, cycle, excludeId, createdBefore }) {
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId: employee.id, type: OH.NOT_LEAVE, status: { in: USES_QUOTA }, toDate: { gte: P27.FROM }, ...(excludeId ? { id: { not: excludeId } } : {}), ...(createdBefore ? { createdAt: { lt: createdBefore } } : {}) },
    select: { type: true, fromDate: true, toDate: true, days: true, reason: true },
  });
  const booked = laid.map((x) => ({ date: x.date, amount: x.amount, type }));
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    const had = await daysOnDates({ fromDate: r.fromDate, toDate: r.toDate, days: r.days, halfDay: leaveText.halfOf(r) }); // eslint-disable-line no-await-in-loop
    had.forEach((x) => booked.push({ ...x, type: r.type }));
  }
  const person = (await P27.people([employee.id], cycle)).get(employee.id);
  return P27.savedUsed({ booked, keys, person });
}

async function plan({ employee, type = null, fromDate, toDate, days, halfDay = null, excludeId = null, createdBefore = null }) {
  if (!employee || !(Number(days) > 0)) return null;
  const s = await status();
  if (!s.applies) return null;
  if (await leadRule.isLeadEmployee(employee)) return null;
  const laid = await daysOnDates({ fromDate, toDate, days, halfDay });
  if (!laid.length) return null;
  const settings = await PC.getSettings();
  const { cycle } = settings;
  laid.forEach((x) => { x.month = PC.monthOfDate(x.date, cycle).month; });
  const keys = [...new Set(laid.map((x) => x.month))].sort();
  const before = await usedInMonths(employee.id, keys, cycle, excludeId, USES_QUOTA, createdBefore);
  const carried = new Map();
  const ahead = new Map(keys.map((k) => [k, { before: before.get(k) || 0, days: r2(laid.filter((x) => x.month === k).reduce((n, x) => n + x.amount, 0)) }]));
  const policyOn = await P27.isOn();
  const saved = policyOn && type && keys[keys.length - 1] >= P27.FIRST_MONTH ? await savedInMonths({ employee, type, laid, keys, cycle, excludeId, createdBefore }) : new Map();
  for (const k of keys) carried.set(k, (saved.get(k) || 0) + await carriedInto(employee, k, { cycle, settings, excludeId, ahead, createdBefore })); // eslint-disable-line no-restricted-syntax, no-await-in-loop
  const used = new Map(before);
  laid.forEach((x) => {
    const had = used.get(x.month) || 0;
    x.kind = had + x.amount <= s.limit + (carried.get(x.month) || 0) + 1e-9 ? 'tl' : 'sa';
    used.set(x.month, r2(had + x.amount));
  });
  const groups = [];
  laid.forEach((x) => {
    const last = groups[groups.length - 1];
    if (last && last[0].kind === x.kind) last.push(x); else groups.push([x]);
  });
  return {
    limit: s.limit,
    totalDays: r2(days),
    months: keys.map((k) => { const c = PC.cycleOf(k, cycle); return { key: k, label: c.label, rangeText: c.rangeText, usedBefore: before.get(k) || 0, carried: carried.get(k) || 0 }; }),
    parts: groups.map((g, i) => ({
      kind: g[0].kind,
      fromDate: i === 0 ? day(fromDate) : g[0].date,
      toDate: i === groups.length - 1 ? day(toDate || fromDate) : g[g.length - 1].date,
      days: r2(g.reduce((n, x) => n + x.amount, 0)),
      carried: carried.get(g[0].month) || 0,
      leadOnly: policyOn && g[0].date >= P27.FROM,
    })),
  };
}

// Save the plan on the request: the saved row (the whole application) becomes the first part and the other parts are added. All rows and
// their meta are written together: a failure leaves the one whole request exactly as it was, which the earlier routing then handles.
async function divide(leave, p) {
  const whole = { fromDate: leave.fromDate, toDate: leave.toDate };
  return prisma.$transaction(async (tx) => {
    const [head, ...tail] = p.parts;
    const rows = [await tx.leaveRequest.update({ where: { id: leave.id }, data: p.parts.length > 1 ? { toDate: head.toDate, days: head.days } : {} })];
    for (const part of tail) { // eslint-disable-line no-restricted-syntax
      rows.push(await tx.leaveRequest.create({ // eslint-disable-line no-await-in-loop
        data: { employeeId: leave.employeeId, type: leave.type, fromDate: part.fromDate, toDate: part.toDate, days: part.days, reason: leave.reason },
      }));
    }
    const shared = {
      group: leave.id, ids: rows.map((r) => r.id), kinds: p.parts.map((x) => x.kind), of: rows.length, limit: p.limit, totalDays: p.totalDays,
      months: p.months, ...whole,
    };
    for (let i = 0; i < rows.length; i += 1) {
      const key = leaveMeta.KEY(rows[i].id);
      const cur = await tx.appSetting.findUnique({ where: { key } }); // eslint-disable-line no-await-in-loop
      let old = {};
      try { old = cur ? JSON.parse(cur.value) : {}; } catch { old = {}; }
      const value = JSON.stringify({ ...old, split: { ...shared, part: i + 1, kind: p.parts[i].kind, carried: p.parts[i].carried || 0, ...(p.parts[i].leadOnly ? { leadOnly: true } : {}) } });
      await tx.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } }); // eslint-disable-line no-await-in-loop
    }
    return rows;
  });
}

// A LEAVE ALREADY WAITING WHEN THIS RULE STARTED (founder 2026-11-27: "the TL gives approval for 2 days only - it is not taking it").
// It keeps the routing it was applied with until the Team Lead / Super Admin presses "Split by the 2-day rule" on its screen; only then is
// it divided like a new application. -> the plan, or null when it cannot be moved: not waiting, already split or decided by somebody,
// within the day limit (the TL may already approve it), a TL's own leave, one from Pulse or marked in attendance, days already counted on
// import, or no day of the month left for the Team Lead.
async function movable(leave, employee) {
  if (!leave || !employee || leave.status !== 'Pending') return null;
  const meta = await leaveMeta.getMeta(leave.id);
  if (meta && (meta.split || (meta.source && meta.source !== 'TeamLink'))) return null;
  if (/Marked as Leave in attendance|Pulse HRM sync/i.test(String(leave.reason || ''))) return null;
  const steps = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: leave.id }, orderBy: { seq: 'asc' } });
  if (steps.some((s) => s.mode !== 'applicant' && ['Approved', 'Rejected'].includes(s.status))) return null;
  if (!firstApprovers(steps).length) return null;
  if (await prisma.auditLog.count({ where: { entityId: leave.id, action: policy.PRECOUNTED } })) return null;
  const p = await plan({
    employee, fromDate: leave.fromDate, toDate: leave.toDate, days: leave.days, halfDay: leaveText.halfOf(leave), excludeId: leave.id,
  });
  if (!p || !(Number(leave.days) > p.limit) || !p.parts.some((x) => x.kind === 'tl')) return null;
  return p;
}

// The split record of one request, or null (an ordinary request).
async function of(id) {
  const m = await leaveMeta.getMeta(id);
  return (m && m.split) || null;
}

const toSuperAdmin = (recordId, limit, carried) => leadRule.sendToSuperAdmin('leave', recordId, { saNote: saNote(limit, carried), visNote: saVisNote(limit, carried) });

// The two approvers of the month's first days on a chain: the Team Lead (the STL only where there is no Team Lead step) and HR.
function firstApprovers(steps) {
  const usable = (s) => !!s.approverUserId && !['Applied', 'Skipped'].includes(s.status);
  const lead = (steps || []).find((s) => s.level === 'TL' && usable(s)) || (steps || []).find((s) => s.level === 'STL' && usable(s)) || null;
  const hr = (steps || []).find((s) => s.level === 'HR' && usable(s)) || null;
  return [lead, hr].filter(Boolean);
}

// Team Lead, then HR; everybody else on the chain only sees it. With neither on the chain (a chain laid down later for somebody who has
// no approver below the Super Admin) the Super Admin decides.
// fresh: the leave is being brought BACK to them (rebalance) - the clock starts now and the old "not needed" note goes.
async function toLeadThenHr(recordId, limit, carried, { fresh = false } = {}) {
  const steps = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId }, orderBy: { seq: 'asc' } });
  const cur0 = await of(recordId);
  // the leave policy of 16 Dec 2026 has no HR step: the Team Lead alone (HR only where there is no Team Lead at all)
  const keep = cur0 && cur0.leadOnly ? firstApprovers(steps).slice(0, 1) : firstApprovers(steps);
  if (!keep.length) return toSuperAdmin(recordId, limit, carried);
  const cur = await of(recordId); // remembered for the labels: is there an HR to approve after the Team Lead?
  if (cur) await leaveMeta.setMeta(recordId, { split: { ...cur, hr: keep.some((s) => s.level === 'HR') } });
  return onlyThese(steps, keep, tlVisNote(limit, carried), fresh);
}

// `keep` approve, one after the other; every other waiting step of the chain only sees it.
async function onlyThese(steps, keep, note, fresh = false) {
  const ids = new Set(keep.map((s) => s.id));
  const others = steps.filter((s) => !ids.has(s.id) && ['Pending', 'Waiting'].includes(s.status));
  if (others.length) await prisma.approvalStep.updateMany({ where: { id: { in: others.map((s) => s.id) } }, data: { status: 'Visibility', note } });
  const now = new Date();
  for (let i = 0; i < keep.length; i += 1) {
    const s = keep[i];
    const clean = fresh ? { note: null } : {};
    const data = i === 0
      ? {
        status: 'Pending', mode: 'required', ...clean, activatedAt: fresh ? now : s.activatedAt || now,
        dueAt: fresh ? (s.slaHours ? new Date(now.getTime() + s.slaHours * 3600000) : null) : s.dueAt || (s.slaHours ? new Date(now.getTime() + s.slaHours * 3600000) : null),
      }
      : { status: 'Waiting', mode: 'required', ...clean, activatedAt: null, dueAt: null };
    await prisma.approvalStep.update({ where: { id: s.id }, data }); // eslint-disable-line no-await-in-loop
  }
  return keep[0];
}

// AN OPTIONAL HOLIDAY (utils/optionalHoliday.js; founder 2026-12-23: the Team Lead approves it, like other leave): when this rule applies it
// goes to the approvers of a month's first days - the Team Lead, and HR where the date is before the policy of 16 Dec 2026. A lead's own, or
// somebody with no approver below the Super Admin, keeps the usual chain.
async function optionalChain(leave, employee) {
  if (!(await status()).applies || await leadRule.isLeadEmployee(employee)) return;
  const steps = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: leave.id }, orderBy: { seq: 'asc' } });
  const approvers = firstApprovers(steps);
  const keep = (await P27.isOn()) && String(leave.fromDate).slice(0, 10) >= P27.FROM ? approvers.slice(0, 1) : approvers;
  if (keep.length) await onlyThese(steps, keep, 'Not needed - an optional holiday is approved by the Team Lead. Shown for information.');
}

// THE LEAVES OF ONE EMPLOYEE THAT CAN COME BACK TO THE TEAM LEAD. Called after one of their leaves was rejected, cancelled or deleted (it no
// longer uses days of the pay month). A waiting leave part that is with the Super Admin only is looked at again, oldest first, counting only
// the leaves applied BEFORE it; when all its days now fit the month's first days it goes back to the Team Lead (then HR): the saved split,
// the chain (a fresh clock) and an audit line. Left alone: one that somebody already decided a step of, a leave from Pulse / marked in
// attendance / with days already counted on import, a part that would only half fit, a part of an application that was divided in two or
// more (each part stands on its own: the Team Lead's no to the first days does not move the rest), and everything when the rule is off.
// -> [{ leave, employee, first (the step now waiting), split }], so the caller can tell the approver.
async function rebalance(employeeId, { by = null, byUserId = null } = {}) {
  const s = await status();
  if (!s.applies || !employeeId) return [];
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!employee || await leadRule.isLeadEmployee(employee)) return [];
  const waiting = await prisma.leaveRequest.findMany({ where: { employeeId, status: 'Pending', type: OH.NOT_LEAVE }, orderBy: { createdAt: 'asc' } });
  const moved = [];
  for (const leave of waiting) { // eslint-disable-line no-restricted-syntax
    const meta = await leaveMeta.getMeta(leave.id); // eslint-disable-line no-await-in-loop
    const split = meta && meta.split;
    if (!split || split.kind !== 'sa' || split.of !== 1 || (meta.source && meta.source !== 'TeamLink')) continue; // eslint-disable-line no-continue
    if (/Marked as Leave in attendance|Pulse HRM sync/i.test(String(leave.reason || ''))) continue; // eslint-disable-line no-continue
    const steps = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: leave.id }, orderBy: { seq: 'asc' } }); // eslint-disable-line no-await-in-loop
    if (steps.some((x) => x.mode !== 'applicant' && ['Approved', 'Rejected'].includes(x.status))) continue; // eslint-disable-line no-continue
    if (!firstApprovers(steps).length) continue; // eslint-disable-line no-continue
    if (await prisma.auditLog.count({ where: { entityId: leave.id, action: policy.PRECOUNTED } })) continue; // eslint-disable-line no-await-in-loop
    const p = await plan({ // eslint-disable-line no-await-in-loop
      employee, type: leave.type, fromDate: leave.fromDate, toDate: leave.toDate, days: leave.days, halfDay: leaveText.halfOf(leave), excludeId: leave.id, createdBefore: leave.createdAt,
    });
    if (!p || !p.parts.length || p.parts.some((x) => x.kind !== 'tl')) continue; // eslint-disable-line no-continue
    const carried = p.parts[0].carried || 0;
    await leaveMeta.setMeta(leave.id, { split: { ...split, kinds: ['tl'], kind: 'tl', limit: p.limit, carried, months: p.months, ...(p.parts[0].leadOnly ? { leadOnly: true } : {}) } }); // eslint-disable-line no-await-in-loop
    const first = await toLeadThenHr(leave.id, p.limit, carried, { fresh: true }); // eslint-disable-line no-await-in-loop
    const now = await of(leave.id); // eslint-disable-line no-await-in-loop
    await require('./audit').logAudit({ // eslint-disable-line no-await-in-loop, global-require
      userId: byUserId, actorName: by, action: 'Leave back to Team Lead', entity: 'LeaveRequest', entityId: leave.id,
      fromValue: 'Super Admin only',
      toValue: `Team Lead${first && first.approverName ? ` ${first.approverName}` : ''} decides: an earlier leave of the pay month is no longer counted, so these days are within the first ${quota(p.limit, carried)}`,
    });
    moved.push({ leave, employee, first, split: now });
  }
  return moved;
}

// Lay the approvers of one part on its chain (the chain has just been started).
const shapeChain = (recordId, split) => (split.kind === 'sa' ? toSuperAdmin(recordId, split.limit, split.carried) : toLeadThenHr(recordId, split.limit, split.carried));

// Who decided (or is to decide) each of these requests, level by level. -> Map(id -> [{ level, label, name, status, at, direct, note }])
async function approvalsFor(ids, { open = false } = {}) {
  const out = new Map(ids.map((i) => [i, []]));
  if (!ids.length) return out;
  const steps = await prisma.approvalStep.findMany({
    where: { workflow: 'leave', recordId: { in: ids }, mode: { not: 'applicant' }, status: { in: open ? ['Approved', 'Rejected', 'Pending', 'Waiting'] : ['Approved', 'Rejected'] } },
    orderBy: { seq: 'asc' },
  });
  steps.forEach((s) => {
    if (['Pending', 'Waiting'].includes(s.status) && s.mode !== 'required') return;
    const done = ['Approved', 'Rejected'].includes(s.status);
    out.get(s.recordId).push({
      level: s.level, label: LABEL[s.level] || s.level, name: (done && s.actedByName) || s.approverName || null, status: s.status,
      at: done ? s.actedAt : null, direct: !!s.direct, note: done ? s.note || null : null,
    });
  });
  return out;
}

// Every part of the same application with its approvals, for the screen and the messages.
async function parts(split) {
  if (!split) return [];
  const rows = await prisma.leaveRequest.findMany({ where: { id: { in: split.ids } } });
  const approvals = await approvalsFor(split.ids, { open: true });
  const withHr = new Set((await prisma.approvalStep.findMany({
    where: { workflow: 'leave', recordId: { in: split.ids }, level: 'HR', approverUserId: { not: null }, mode: 'required' }, select: { recordId: true },
  })).map((s) => s.recordId));
  const policyOn = await P27.isOn();
  return split.ids.map((id, i) => {
    const row = rows.find((r) => r.id === id);
    if (!row) return { id, part: i + 1, kind: split.kinds[i], deleted: true };
    const steps = (approvals.get(id) || []).filter((s) => row.status === 'Pending' || ['Approved', 'Rejected'].includes(s.status));
    const waiting = row.status === 'Pending' ? steps.find((s) => s.status === 'Pending') : null;
    return {
      id, part: i + 1, kind: split.kinds[i], hr: withHr.has(id), leadOnly: policyOn && split.kinds[i] === 'tl' && row.fromDate >= P27.FROM, fromDate: row.fromDate, toDate: row.toDate, days: row.days, status: row.status,
      waitingFor: waiting ? (waiting.name || waiting.label) : null, waitingLevel: waiting ? waiting.label : null,
      decidedBy: row.decidedBy || null, decidedAt: row.decidedAt || null, comment: row.rejectReason || row.approvalReason || null,
      approvals: steps,
    };
  });
}

// The lines the approver of one part gets with the notification.
function noticeFor(split) {
  const which = split.of > 1 ? `This is part ${split.part} of ${split.of} of a ${plural(split.totalDays)} leave (${span(split.fromDate, split.toDate)}). ` : '';
  return `${which}${explain(split)}`;
}

module.exports = {
  KEY, getSettings, saveSettings, status, plan, daysOnDates, countedDates, usedInMonths, recentMonths, carriedInto, divide, movable, rebalance, of, firstApprovers, shapeChain, optionalChain, approvalsFor, parts, noticeFor, explain, refusal,
};

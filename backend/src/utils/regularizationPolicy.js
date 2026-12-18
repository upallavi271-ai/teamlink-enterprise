'use strict';
// ---------------------------------------------------------------------------
// ATTENDANCE REGULARIZATION POLICY (founder 2026-12-18: "minimum two regularization per month, 3rd request for regularization needs TL and HR
// approval and more than 3 Super Admin approval, and a mandatory request within 2 working days if the employee is missing check-in or check-out
// or timings, with a proper reason, the date, and whether it is check-in or check-out with the times").
//
//   * HOW MANY: a person's corrections are counted in the PAY MONTH of the day being corrected (the same months late coming uses: utils/payrollCycle.js,
//     16th to 15th from Sep 2026). Waiting and approved ones count; rejected and cancelled ones do not.
//   * WHO APPROVES (BANDS below, the ONE place to change it): the 1st and 2nd - the TL (a TL's own goes to the Super Admin, as before);
//     the 3rd - the TL, then HR; the 4th and later - the TL, then HR, then the Super Admin. Every other rung only sees the request.
//     The number is written on the request when it is made (monthNo), so a request that is already waiting keeps its chain.
//   * WHEN: the request is made within WINDOW_WORKING_DAYS working days of the day (the day itself, or up to 2 working days after it; Sundays /
//     weekly offs / company holidays do not count: utils/workingDays.js). Later: refused with a plain message; the Super Admin can still correct the
//     day directly (Daily marking). The Super Admin is not held to it.
//   * WHAT: the day, the time(s) - check-in, check-out or both - and a proper reason (at least MIN_REASON characters).
// Nothing here writes: routes/attendance.js saves the request and lays the chain down with `gate`.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');
const WD = require('./workingDays');
const K = require('./registerKit');
const { isRealSuperAdmin } = require('./leadLeave');
const workflow = require('./approvalWorkflow');

const WF = 'regularization';
const WINDOW_WORKING_DAYS = 2;
const MIN_REASON = 10;
const MAX_REASON = 300;
const COUNTED = ['Pending', 'Approved'];
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

// WHO MUST APPROVE, BY THE NUMBER OF THIS CORRECTION IN THE PAY MONTH. `gate: null` = the workflow's own one-approver rule (WORKFLOWS.regularization.oneApprover:
// the TL decides; a TL's own goes to the Super Admin). `gate: { all, backup }` = every level in `all` that is on the request approves in turn (utils/approvalWorkflow.js
// keepGate); a missing one is stood in for by `backup`. If the Super Admin alone should decide from the 4th, change that band to { all: ['SUPER_ADMIN'] }.
const BANDS = [
  { upTo: 2, name: '1st or 2nd', gate: null, note: '' },
  { upTo: 3, name: '3rd', gate: { all: ['TL', 'HR'], backup: 'SUPER_ADMIN' }, note: 'needs the TL and HR to approve' },
  { upTo: Infinity, name: '4th or later', gate: { all: ['TL', 'HR', 'SUPER_ADMIN'], backup: null }, note: 'needs the TL, HR and the Super Admin to approve' },
];
const bandFor = (n) => BANDS.find((b) => n <= b.upTo);
// a request that needs more than the TL's one approval
const isMulti = (monthNo) => !!monthNo && !!bandFor(Number(monthNo)).gate;

const ordinal = (n) => {
  const r = n % 100;
  if (r >= 11 && r <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
};
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = (iso) => `${Number(String(iso).slice(8, 10))} ${MON3[Number(String(iso).slice(5, 7)) - 1]} ${String(iso).slice(0, 4)}`;
const addDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

const refuse = (status, error, code) => ({ error: { status, body: { error, code } } });

// the pay month a day belongs to -> { key, label, from, to, rangeText } | null
async function payMonthOf(date) {
  const hit = await PC.monthOf(date);
  return hit ? PC.cycleFor(hit.month) : null;
}

// how many corrections this person already has in the pay month of `date` (waiting + approved), not counting `exceptId`
async function usedInMonth(employeeId, date, exceptId = null) {
  const month = await payMonthOf(date);
  if (!month) return { used: 0, month: null };
  const used = await prisma.attendanceRegularization.count({
    where: { employeeId, date: { gte: month.from, lte: month.to }, status: { in: COUNTED }, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  return { used, month };
}

// the working-day window: { ok, age (working days since the day), limit, lastDay (the last day it may still be asked) }
async function windowFor(date, today = K.istToday()) {
  await WD.ready();
  const age = WD.after(date, today);
  let d = date;
  for (let n = 0, guard = 0; n < WINDOW_WORKING_DAYS && guard < 60; guard += 1) { d = addDay(d, 1); if (WD.isWorking(d)) n += 1; }
  return { ok: age <= WINDOW_WORKING_DAYS, age, limit: WINDOW_WORKING_DAYS, lastDay: d };
}

const windowMessage = (date, w) => `A correction has to be asked within ${w.limit} working days of the day. ${dmy(date)} is ${w.age} working days back; the last day to ask was ${dmy(w.lastDay)}. Please ask your Super Admin to correct it.`;

// "TL (Divya Rao) and HR (Meena)"
function needsText(needs) {
  const say = (x) => (x.level === 'SUPER_ADMIN' ? 'Super Admin' : x.short); // plain words for the person: not "SA"
  const parts = (needs || []).map((x) => (x.name ? `${say(x)} (${x.name})` : say(x)));
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// The times the person typed: 'H:MM' or 'HH:MM' -> 'HH:MM'; null when empty; false when not a time.
function cleanTime(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return null;
  const m = TIME.exec(s);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : false;
}

// Check what a person asks for. body: { date, requestedCheckIn, requestedCheckOut, reason }.
// -> { error: { status, body } } | { values: { date, requestedCheckIn, requestedCheckOut, reason }, monthNo, band, used, month, window }
async function assess({ user, employee, body, exceptId = null, today = K.istToday() }) {
  const b = body || {};
  const date = String(b.date || '').slice(0, 10);
  if (!K.isDay(date)) return refuse(400, 'Pick the day that needs the correction.', 'DATE');
  if (date > today) return refuse(400, 'That day has not come yet. A correction is for a day that has passed.', 'FUTURE');
  const requestedCheckIn = cleanTime(b.requestedCheckIn);
  const requestedCheckOut = cleanTime(b.requestedCheckOut);
  if (requestedCheckIn === false || requestedCheckOut === false) return refuse(400, 'Write each time like 09:30 (24-hour).', 'TIME');
  if (!requestedCheckIn && !requestedCheckOut) return refuse(400, 'Say which time is missing and what it should be: the check-in time, the check-out time, or both.', 'TIMES');
  if (requestedCheckIn && requestedCheckOut && requestedCheckOut <= requestedCheckIn) return refuse(400, 'The check-out time must be after the check-in time.', 'ORDER');
  const reason = String(b.reason || '').trim();
  if (reason.length < MIN_REASON) return refuse(400, `Write a proper reason (at least ${MIN_REASON} letters): why the time is missing or wrong.`, 'REASON');
  if (reason.length > MAX_REASON) return refuse(400, `The reason is too long (at most ${MAX_REASON} letters).`, 'REASON');

  if (employee) {
    const waiting = await prisma.attendanceRegularization.findFirst({ where: { employeeId: employee.id, date, status: 'Pending', ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (waiting) return refuse(409, `You already have a correction waiting for ${dmy(date)}. Wait for the decision, or cancel it first.`, 'ALREADY');
  }
  const window = await windowFor(date, today);
  if (!window.ok && !isRealSuperAdmin(user)) return refuse(400, windowMessage(date, window), 'WINDOW');

  const { used, month } = employee ? await usedInMonth(employee.id, date, exceptId) : { used: 0, month: await payMonthOf(date) };
  const monthNo = used + 1;
  return { values: { date, requestedCheckIn, requestedCheckOut, reason }, monthNo, band: bandFor(monthNo), used, month, window };
}

// What the form says BEFORE it is sent: which correction of the month this would be, who has to approve, and whether the day is still inside the window.
async function describe({ user, employee, date, today = K.istToday() }) {
  const day = String(date || '').slice(0, 10);
  if (!K.isDay(day)) return { error: { status: 400, body: { error: 'Pick the day that needs the correction.' } } };
  const window = await windowFor(day, today);
  const { used, month } = employee ? await usedInMonth(employee.id, day) : { used: 0, month: await payMonthOf(day) };
  const monthNo = used + 1;
  const band = bandFor(monthNo);
  let needs = [];
  if (employee) needs = await workflow.preview({ workflow: WF, employee, applicantUserId: employee.userId || null, applicantName: employee.name, gate: band.gate });
  const monthText = month ? `${month.label}, ${month.rangeText}` : 'this month';
  let blocked = null;
  if (day > today) blocked = { code: 'FUTURE', message: 'That day has not come yet. A correction is for a day that has passed.' };
  else if (!window.ok && !isRealSuperAdmin(user)) blocked = { code: 'WINDOW', message: windowMessage(day, window) };
  return {
    date: day, monthNo, ordinal: ordinal(monthNo), used, band: band.name, month: month ? { key: month.key, label: month.label, from: month.from, to: month.to, rangeText: month.rangeText } : null,
    needs, needsText: needsText(needs), multi: !!band.gate,
    message: `This is your ${ordinal(monthNo)} correction this month (${monthText})${needs.length ? `: it needs ${needsText(needs)} to approve.` : '.'}`,
    window, minReason: MIN_REASON, blocked,
  };
}

module.exports = { WF, WINDOW_WORKING_DAYS, MIN_REASON, MAX_REASON, BANDS, bandFor, isMulti, ordinal, payMonthOf, usedInMonth, windowFor, needsText, cleanTime, assess, describe };

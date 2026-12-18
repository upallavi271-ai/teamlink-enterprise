'use strict';
// ---------------------------------------------------------------------------
// AN APPROVED CORRECTION IS NOT CHANGED BY JUST ANYBODY (founder 2026-12-18: "once the TL has approved a correction it must not be changed - only HR and the
// Super Admin may change it; when HR changes it the Super Admin must know: which HR person, the time and date, what it was and what it is now, and the reason
// must show").
//
//   * WHO: HR (role or HR position, and the Internal HR delegates) and the real Super Admin. Not the TL, not the employee, not an Admin, nobody else.
//   * HOW: ONE way - PATCH /attendance/regularizations/:id/change (routes/attendance.js) -> change() below. The times of the request are edited and the day's
//     check-in / check-out follow. A reason is a must (same minimum as the request: RP.MIN_REASON). Every change is kept (AttendanceRegularizationChange),
//     written to the audit log, and shown on the request. When HR changes one the Super Admin is told (bell + email when Admin has emails on).
//   * THE DAY: the days an approved correction stands on cannot be re-marked by hand - Daily marking, bulk marking and a manual punch refuse them (dayRefusal /
//     correctedKeys) - so the correction cannot be undone by the side. The decision route and "cancel" already refuse anything that is not waiting.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const RP = require('./regularizationPolicy');
const { isRealSuperAdmin } = require('./leadLeave');
const { clock12 } = require('./punchGuard');
const { logAudit } = require('./audit');
const leaveCharge = require('./leaveCharge');

const isHr = (u) => !!u && (u.role === 'HR' || u.hrmsRole === 'HR' || !!u.hrSuper);
// the role the change is made in: 'Super Admin' | 'HR' | null (nobody else may change)
const roleOf = (u) => (isRealSuperAdmin(u) ? 'Super Admin' : (isHr(u) ? 'HR' : null));
const mayChange = (u) => !!roleOf(u);

const refuse = (status, error, code) => ({ error: { status, body: { error, code } } });

// "Check-in 9:10 AM · Check-out 6:30 PM"
const timesText = (i, o) => [i ? `Check-in ${clock12(i)}` : null, o ? `Check-out ${clock12(o)}` : null].filter(Boolean).join(' · ') || '—';

// "18 Dec 2026, 4:12 PM" in Indian time, however the server clock is set
function atText(d) {
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(d));
  return t.replace(/\b(am|pm)\b/, (m) => m.toUpperCase());
}

function serialize(c) {
  return {
    id: c.id, byName: c.changedByName, byRole: c.changedByRole, at: c.createdAt, atText: atText(c.createdAt),
    fromCheckIn: c.fromCheckIn, fromCheckOut: c.fromCheckOut, toCheckIn: c.toCheckIn, toCheckOut: c.toCheckOut,
    fromText: timesText(c.fromCheckIn, c.fromCheckOut), toText: timesText(c.toCheckIn, c.toCheckOut), reason: c.reason,
  };
}

// Every change of each request, oldest first: Map(requestId -> [change])
async function changesFor(ids) {
  const out = new Map();
  if (!ids || !ids.length) return out;
  const rows = await prisma.attendanceRegularizationChange.findMany({ where: { regularizationId: { in: ids } }, orderBy: { createdAt: 'asc' } });
  rows.forEach((c) => { if (!out.has(c.regularizationId)) out.set(c.regularizationId, []); out.get(c.regularizationId).push(serialize(c)); });
  return out;
}

// ---- the day an approved correction stands on -----------------------------------------------------------------------------
const correctedDay = (employeeId, date) => prisma.attendanceRegularization.findFirst({ where: { employeeId, date: String(date).slice(0, 10), status: 'Approved' }, select: { id: true } });

// What the marking routes say when somebody tries to re-mark a day that carries an approved correction; null = the day is free.
async function dayRefusal(user, employeeId, date) {
  if (!employeeId || !date || !await correctedDay(employeeId, date)) return null;
  if (!mayChange(user)) return { status: 403, body: { error: 'This day was corrected by a request that was approved. Only HR or the Super Admin can change it.', code: 'CORRECTED_DAY' } };
  return { status: 409, body: { error: 'This day carries an approved correction. Change it from that correction (Attendance > Requests > History > Change), so the reason and the history are kept.', code: 'USE_CHANGE' } };
}

// `employeeId|date` of every day in the range that carries an approved correction (bulk marking leaves them alone)
async function correctedKeys(employeeIds, from, to) {
  const rows = await prisma.attendanceRegularization.findMany({ where: { employeeId: { in: employeeIds }, date: { gte: from, lte: to }, status: 'Approved' }, select: { employeeId: true, date: true } });
  return new Set(rows.map((r) => `${r.employeeId}|${r.date}`));
}

// ---- the change itself --------------------------------------------------------------------------------------------------
// reg: the request with its employee. body: { requestedCheckIn?, requestedCheckOut?, reason }. A time that is not sent (or empty) stays as it is.
// -> { error: { status, body } } | { regularization, change }
async function change({ user, reg, body }) {
  const role = roleOf(user);
  if (!role) return refuse(403, 'Only HR or the Super Admin can change an approved correction.', 'NOT_ALLOWED');
  if (reg.status !== 'Approved') return refuse(409, 'Only a correction that is approved can be changed here. A waiting one is decided by its approvers.', 'NOT_APPROVED');
  const b = body || {};
  const given = (v) => (v === undefined || v === null || String(v).trim() === '' ? undefined : RP.cleanTime(v));
  const inGiven = given(b.requestedCheckIn);
  const outGiven = given(b.requestedCheckOut);
  if (inGiven === false || outGiven === false) return refuse(400, 'Write each time like 09:30 (24-hour).', 'TIME');
  const toCheckIn = inGiven || reg.requestedCheckIn || null;
  const toCheckOut = outGiven || reg.requestedCheckOut || null;
  if (toCheckIn === (reg.requestedCheckIn || null) && toCheckOut === (reg.requestedCheckOut || null)) return refuse(400, 'Nothing is different. Change the check-in or the check-out time first.', 'NO_CHANGE');
  if (toCheckIn && toCheckOut && toCheckOut <= toCheckIn) return refuse(400, 'The check-out time must be after the check-in time.', 'ORDER');
  const reason = String(b.reason || '').trim();
  if (reason.length < RP.MIN_REASON) return refuse(400, `Write the reason for the change (at least ${RP.MIN_REASON} letters).`, 'REASON');
  if (reason.length > RP.MAX_REASON) return refuse(400, `The reason is too long (at most ${RP.MAX_REASON} letters).`, 'REASON');

  const row = {
    regularizationId: reg.id, changedByUserId: user.id || null, changedByName: user.name || user.email || role, changedByRole: role,
    fromCheckIn: reg.requestedCheckIn || null, fromCheckOut: reg.requestedCheckOut || null, toCheckIn, toCheckOut, reason,
  };
  const [regularization, saved] = await prisma.$transaction([
    prisma.attendanceRegularization.update({ where: { id: reg.id }, data: { requestedCheckIn: toCheckIn, requestedCheckOut: toCheckOut } }),
    prisma.attendanceRegularizationChange.create({ data: row }),
  ]);
  // the day follows: only the time(s) that changed are written
  const upd = {};
  if (toCheckIn !== row.fromCheckIn) upd.checkIn = toCheckIn;
  if (toCheckOut !== row.fromCheckOut) upd.checkOut = toCheckOut;
  await prisma.attendance.upsert({
    where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
    update: upd,
    create: { employeeId: reg.employeeId, date: reg.date, status: 'Present', checkIn: toCheckIn, checkOut: toCheckOut },
  });
  const change = serialize(saved);
  await logAudit({
    userId: user.id, actorName: `${change.byName} (${role})`, action: `Approved correction changed by ${role}`, entity: 'AttendanceRegularization', entityId: reg.id,
    fromValue: change.fromText, toValue: change.toText, reason,
  });
  leaveCharge.afterAttendanceChange(reg.employeeId, reg.date); // a corrected day can change what an approved leave uses
  return { regularization, change };
}

module.exports = { roleOf, mayChange, timesText, atText, serialize, changesFor, correctedDay, dayRefusal, correctedKeys, change };

// ---------------------------------------------------------------------------
// SHIFT CHANGE REQUESTS (HR gap area 16, 2026-12-05; questions 11, 18, 19, 20). Inside Employee Services > Shift Roster.
//
// An employee asks for another shift from a date, with a reason; HR / Admin approve or reject (never their own). On approval the
// employee's Shift field changes - on that date - and the change is written to the same history every other change is.
// OFF until the Super Admin switches it on. A shift has no effect on pay: attendance and payroll use the company working day.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { logFieldChanges } = require('./audit');

const SETTINGS_KEY = 'shift.requests';
const DEFAULTS = { enabled: false };
const settings = () => K.setting(SETTINGS_KEY, DEFAULTS);
const norm = (v) => String(v || '').trim().toLowerCase();

const me = (user) => prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true, name: true, shift: true, userId: true } });

async function apply(row, by) {
  const e = await prisma.employee.findUnique({ where: { id: row.employeeId }, select: { id: true, shift: true } });
  await prisma.hrShiftRequest.update({ where: { id: row.id }, data: { appliedAt: new Date() } });
  if (!e || norm(e.shift) === norm(row.toShift)) return;
  await prisma.employee.update({ where: { id: e.id }, data: { shift: row.toShift } });
  await logFieldChanges({ userId: by?.id || null, actorName: by?.name || row.decidedByName, entity: 'Employee', entityId: e.id, action: 'Shift changed on an approved request', changes: [{ field: 'shift', label: 'Shift', from: e.shift || '', to: row.toShift }], approvalStatus: 'Approved' });
}
// approved for a later date: changes the field when the day comes (run every half hour, and whenever the list is read)
async function applyDue() {
  const due = await prisma.hrShiftRequest.findMany({ where: { status: 'Approved', appliedAt: null, fromDate: { lte: K.istToday() } } });
  for (const row of due) await apply(row); // eslint-disable-line no-restricted-syntax, no-await-in-loop
  return due.length;
}

async function context(user) {
  const s = await settings();
  const own = await me(user);
  const shifts = (await prisma.shiftPattern.findMany({ where: { active: true }, orderBy: { startTime: 'asc' } })).map((p) => `${p.name} (${p.startTime} - ${p.endTime})`);
  return { enabled: !!s.enabled, approver: K.isHr(user), canSwitch: K.isSuper(user), mine: own ? { shift: own.shift || '' } : null, shifts };
}
async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin switches this on or off.', 403);
  return K.saveSetting(user, SETTINGS_KEY, { enabled: K.yes((body || {}).enabled) }, 'Shift change requests setting changed');
}

async function list(user) {
  await applyDue();
  const own = await me(user);
  const where = K.isHr(user) ? {} : { employeeId: own?.id || 'none' };
  const rows = await prisma.hrShiftRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  const emps = new Map((await prisma.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, name: true, employeeCode: true, department: true } })).map((e) => [e.id, e]));
  return {
    rows: rows.map((r) => ({
      ...r, name: emps.get(r.employeeId)?.name || 'Removed employee', code: emps.get(r.employeeId)?.employeeCode || '', department: emps.get(r.employeeId)?.department || '',
      own: !!own && r.employeeId === own.id, mayDecide: r.status === 'Waiting' && K.isHr(user) && (!own || r.employeeId !== own.id),
    })),
  };
}

async function ask(user, body) {
  if (!(await settings()).enabled) return K.bad('Shift change requests are not switched on yet.', 403);
  const own = await me(user);
  if (!own) return K.bad('Your login is not linked to an employee record.', 404);
  const b = body || {};
  const toShift = String(b.toShift || '').trim().slice(0, 80);
  if (!toShift) return K.bad('Choose the shift you want.');
  if (norm(toShift) === norm(own.shift)) return K.bad('That is your shift now.');
  if (!K.isDay(b.fromDate) || b.fromDate < K.istToday()) return K.bad('Choose a date from today onwards.');
  const reason = String(b.reason || '').trim().slice(0, 1000);
  if (!reason) return K.bad('Write why you need the change.');
  if (await prisma.hrShiftRequest.findFirst({ where: { employeeId: own.id, status: 'Waiting' } })) return K.bad('You already have a request waiting.', 409);
  const row = await prisma.hrShiftRequest.create({ data: { employeeId: own.id, fromShift: own.shift, toShift, fromDate: b.fromDate, reason } });
  await K.audit(user, 'Shift change asked', 'HrShiftRequest', row.id, `${toShift} from ${b.fromDate}`);
  return { ok: true };
}
async function cancel(user, id) {
  const own = await me(user);
  const row = await prisma.hrShiftRequest.findUnique({ where: { id: String(id) } });
  if (!row || !own || row.employeeId !== own.id) return K.bad('That request is not yours.', 404);
  if (row.status !== 'Waiting') return K.bad('This request is already decided.', 409);
  await prisma.hrShiftRequest.update({ where: { id: row.id }, data: { status: 'Cancelled', decidedAt: new Date() } });
  await K.audit(user, 'Shift change request cancelled', 'HrShiftRequest', row.id);
  return { ok: true };
}
async function decide(user, id, body) {
  if (!K.isHr(user)) return K.bad('Only HR or Admin decides a shift change.', 403);
  const row = await prisma.hrShiftRequest.findUnique({ where: { id: String(id) } });
  if (!row) return K.bad('That request is not there any more.', 404);
  if (row.status !== 'Waiting') return K.bad('This request is already decided.', 409);
  const own = await me(user);
  if (own && own.id === row.employeeId) return K.bad('Somebody else decides your own request.', 403);
  const approve = (body || {}).decision === 'approve';
  const note = String((body || {}).note || '').trim().slice(0, 500) || null;
  if (!approve && !note) return K.bad('Write why it is rejected.');
  const saved = await prisma.hrShiftRequest.update({ where: { id: row.id }, data: { status: approve ? 'Approved' : 'Rejected', decisionNote: note, decidedById: user.id, decidedByName: user.name || null, decidedAt: new Date() } });
  await K.audit(user, `Shift change ${approve ? 'approved' : 'rejected'}`, 'HrShiftRequest', row.id, row.toShift);
  if (approve && saved.fromDate <= K.istToday()) await apply(saved, user);
  return { ok: true };
}

// One person's shift history: every change to the Shift field, and the days they were rostered.
async function history(user, employeeId) {
  const own = await me(user);
  if (!K.isHr(user) && (!own || own.id !== String(employeeId))) return K.bad('This history is not yours.', 403);
  const e = await prisma.employee.findUnique({ where: { id: String(employeeId) }, select: { id: true, name: true, shift: true } });
  if (!e) return K.bad('That employee is not there any more.', 404);
  const [changes, roster] = await Promise.all([
    prisma.auditLog.findMany({ where: { entity: 'Employee', entityId: e.id, field: 'shift' }, orderBy: { createdAt: 'desc' }, take: 100, select: { createdAt: true, fromValue: true, toValue: true, actorName: true, action: true } }),
    prisma.employeeRecord.findMany({ where: { type: 'SHIFT', employeeId: e.id }, orderBy: { date: 'desc' }, take: 100, select: { date: true, title: true, status: true } }),
  ]);
  return { name: e.name, now: e.shift || '', changes, roster };
}

async function table(user) {
  if (!K.isHr(user)) return K.bad('This list is for HR and Admin.', 403);
  const l = await list(user);
  return { name: 'Shift change requests', headers: ['Employee code', 'Name', 'Department', 'From shift', 'To shift', 'From date', 'Reason', 'Status', 'Decided by', 'Note'], rows: l.rows.map((r) => [r.code, r.name, r.department, r.fromShift, r.toShift, r.fromDate, r.reason, r.status, r.decidedByName, r.decisionNote]) };
}

module.exports = { context, saveSettings, list, ask, cancel, decide, history, table, applyDue };

// ---------------------------------------------------------------------------
// CANCELLING A RESIGNATION (founder 2026-12-04: "employee apply the resignation ... malli decision change chesukuntey apudu resignation
// cancel chestaru" - when the employee changes their mind, the resignation can be cancelled).
//
// His rule: THE EMPLOYEE CANCELS ALONE, nobody has to confirm it, up to and including the last working day. After they are relieved it is a
// Rejoin (utils/rejoin.js), not a cancel. The HR desk / Super Admin can also cancel for somebody.
// AN EXIT HR STARTED is not the employee's to cancel (founder, same day): Initiate exit, offboarding, a status set on the Edit form, a record
// made from an exit date or loaded from a file - only the HR desk / Super Admin cancels those, never the person it is about.
//
// One function for every way in (the button on the Resignation screen, on the exit record, and PATCH /:id/status 'Withdrawn'):
//   * the record is KEPT and marked 'Withdrawn' (the status the app always used); who, when and why are written in the audit trail
//   * approval steps still open are closed, so it leaves everybody's approval list
//   * somebody the exit had moved to Notice Period / Exit Process goes back to what they were (Active / On Probation)
//   * the offboarding status and the exit checklist opened for it are cleared (what had been ticked is written in the history)
//   * the TL, HR, the Super Admin(s), whoever it was waiting with or had approved it - and the employee, when somebody else did it - are told
// Everything that reads an exit date (attendance, leave, payroll, seats, the notice cards) already skips a Withdrawn record.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit, logFieldChanges } = require('./audit');
const { employeeInScope } = require('./scope');
const exitDate = require('./exitDate');
const exitFlow = require('./exitFlow');

const { PENDING, SERVING, FINAL_STATUSES, NONFINAL_LEAVING, WF } = exitFlow;
const OPEN = [PENDING, ...SERVING];
const WORKING = ['Active', 'On Probation', 'Probation'];
// Every wording the history has used for a cancellation (the last one is PATCH /:id/status before this file existed).
const BY_EMPLOYEE = 'Resignation withdrawn by the employee';
const BY_OTHER = 'Resignation withdrawn by HR';
const ACTIONS = [BY_EMPLOYEE, BY_OTHER, 'Resignation Withdrawn'];

const today = () => require('./positions').today(); // eslint-disable-line global-require

class CancelRefused extends Error {
  constructor(status, message) { super(message); this.status = status; this.refused = true; }
}

const isOwn = (user, record) => !!(user && user.employeeId && record && record.employeeId === user.employeeId);
const onDesk = (user, employee) => exitDate.isHrDesk(user) && employeeInScope(user, employee);
// A resignation the Submit Resignation form made. HR-started exits and loaded history are not "their own resignation".
const selfFiled = (detail) => !detail || (!/^Imported/i.test(detail.submittedByName || '') && (!detail.source || detail.source === 'Filed in TeamLink'));
// The person an exit is about may cancel it only when it is their own resignation - even when they sit on the HR desk themselves.
const HR_STARTED = 'HR started this exit, so only HR or the Super Admin can cancel it.';
const ownButHrStarted = (user, record, detail) => isOwn(user, record) && !selfFiled(detail);

// Why this resignation cannot be cancelled now, in plain words; null = it can. Pure.
function blocker({ record, detail, employee, day = today() }) {
  if (!OPEN.includes(record.status)) return `A ${String(record.status).toLowerCase()} resignation can no longer be cancelled.`;
  if (employee && FINAL_STATUSES.includes(employee.employmentStatus)) return `${employee.name} has already left. To bring them back, use Rejoin.`;
  // The cut-off is the APPROVED last working day. While it still waits for approval the person is plainly still here.
  const lwd = exitDate.dateOf(record, detail);
  if (SERVING.includes(record.status) && lwd && lwd < day) return `The last working day (${exitDate.dmy(lwd)}) is over, so this resignation can no longer be cancelled.`;
  return null;
}

// What the person was before the exit moved them: when it was submitted, else before HR set Exit Process / Notice Period on the Edit form.
async function statusBefore(employeeId, recordId) {
  const filed = await prisma.auditLog.findFirst({
    where: { entity: 'EmployeeRecord', entityId: recordId, action: 'Resignation submitted' }, orderBy: { createdAt: 'asc' }, select: { fromValue: true },
  });
  if (filed && WORKING.includes(filed.fromValue)) return filed.fromValue;
  const edited = await prisma.auditLog.findFirst({
    where: { entity: 'Employee', entityId: employeeId, field: 'employmentStatus', toValue: { in: NONFINAL_LEAVING } }, orderBy: { createdAt: 'desc' }, select: { fromValue: true },
  });
  if (edited && WORKING.includes(edited.fromValue)) return edited.fromValue;
  return 'Active';
}

// What a person had ticked by hand. (The ones the system ticks by itself are worked out again from the facts, so they are not history.)
const ticksOf = (raw) => {
  try { return JSON.parse(raw || '[]').filter((t) => t.completed && !t.auto).map((t) => (t.by ? `${t.task} (${t.by})` : t.task)); } catch { return []; }
};

// Things a person has to look at afterwards. Nothing here is changed by itself.
async function thingsToCheck(record, employee) {
  const out = [];
  try {
    const seatRelease = require('./seatRelease'); // eslint-disable-line global-require
    const mine = await prisma.positionAssignment.findMany({ where: { employeeId: employee.id, toDate: null }, include: { position: { select: { code: true } } } });
    for (const a of mine) {
      // eslint-disable-next-line no-await-in-loop
      const held = await seatRelease.holdersOf(a.positionId, { exceptEmployeeId: employee.id });
      const others = held.active.map((x) => (x.employee ? x.employee.name : 'somebody else'));
      if (others.length) out.push(`Seat ${a.position.code} also has ${others.join(' and ')} in it now.`);
    }
  } catch (e) { console.error('[resignationCancel] seat check failed:', e && e.message); } // eslint-disable-line no-console
  try {
    const st = await require('./exitLetters').statusOf(record); // eslint-disable-line global-require
    const filed = st.letters.filter((l) => l.issued && new Date(l.issued.at) >= new Date(record.createdAt)).map((l) => l.title);
    if (filed.length) out.push(`Already saved in their documents: ${filed.join(' and ')}.`);
  } catch (e) { console.error('[resignationCancel] letter check failed:', e && e.message); } // eslint-disable-line no-console
  return out;
}

async function tellPeople({ record, employee, user, own, why, stage, warnings, steps }) {
  try {
    const around = await exitFlow.peopleAround(employee);
    const sas = await exitFlow.superAdmins({ allowTest: exitFlow.isTest(employee.name, employee.email) });
    // Whoever it was waiting with, and whoever had already approved it.
    const involved = steps.filter((s) => s.mode !== 'applicant' && ['Pending', 'Approved'].includes(s.status)).map((s) => s.actedByUserId || s.approverUserId);
    const who = user.name || user.email;
    const named = `${employee.name}${employee.employeeCode ? ` (${employee.employeeCode})` : ''}`;
    const head = own ? `${named} cancelled their resignation.` : `${who} cancelled ${named}'s resignation.`;
    const check = warnings.length ? ` Please check: ${warnings.join(' ')}` : '';
    const link = exitFlow.exitLink(record.id);
    const team = [around.tl, around.hr, ...sas.map((s) => s.id), ...involved].filter((id) => id && id !== employee.userId);
    const a = await exitFlow.tell({
      userIds: team, title: `Resignation cancelled: ${employee.name}`, message: `${head} It was ${stage}. Reason: ${why}. ${employee.name} stays on as before.${check}`,
      link, key: `${record.id}:cancelled`, email: true, exceptUserId: user.id,
    });
    if (!own && employee.userId) {
      await exitFlow.tell({
        userIds: [employee.userId], title: 'Your resignation was cancelled', message: `${who} cancelled your resignation (it was ${stage}). Reason: ${why}. You stay on as before.`,
        link, key: `${record.id}:cancelled:me`, email: true, exceptUserId: user.id,
      });
    }
    return a.told.length;
  } catch (err) { console.error('[resignationCancel] notice failed:', err && err.message); return 0; } // eslint-disable-line no-console
}

// Is this person one who may cancel this one at all (whatever its state)?
const mayAsk = (user, record, detail, employee) => (isOwn(user, record) ? selfFiled(detail) : onDesk(user, employee));

// What the screens may offer on one resignation: may this person cancel it now, and who cancelled it.
function screenFields({ user, record, detail, employee, cancelled }) {
  const may = !!employee && mayAsk(user, record, detail, employee) && !blocker({ record, detail, employee });
  return { canCancel: may, cancelled: (cancelled && cancelled.get(record.id)) || null };
}

// Cancel one resignation. The caller has already decided this person may ask. Throws CancelRefused in plain words.
async function cancelResignation({ record, employee, user, reason }) {
  const why = String(reason == null ? '' : reason).replace(/\s+/g, ' ').trim().slice(0, 500);
  const detail = await prisma.resignationDetail.findUnique({ where: { recordId: record.id } });
  if (ownButHrStarted(user, record, detail)) throw new CancelRefused(403, HR_STARTED);
  const no = blocker({ record, detail, employee });
  if (no) throw new CancelRefused(409, no);
  if (why.length < 3) throw new CancelRefused(400, 'Say why the resignation is being cancelled (a few words).');

  const own = isOwn(user, record);
  const who = user.name || user.email;
  const lwd = exitDate.dateOf(record, detail);
  const stage = record.status === PENDING ? 'waiting for approval' : `approved, last working day ${lwd ? exitDate.dmy(lwd) : 'not set'}`;
  const moved = NONFINAL_LEAVING.includes(employee.employmentStatus);
  const back = moved ? await statusBefore(employee.id, record.id) : employee.employmentStatus;
  const ticks = ticksOf(employee.offboardingTasks);
  const steps = await prisma.approvalStep.findMany({ where: { workflow: WF, recordId: record.id }, orderBy: { seq: 'asc' } });

  await prisma.$transaction(async (tx) => {
    // Claimed first, so two presses (or the automatic exit running at the same moment) cannot both act on it.
    const claimed = await tx.employeeRecord.updateMany({ where: { id: record.id, status: record.status }, data: { status: 'Withdrawn' } });
    if (!claimed.count) throw new CancelRefused(409, 'This resignation has just changed. Open it again.');
    await tx.approvalStep.updateMany({
      where: { workflow: WF, recordId: record.id, status: { in: ['Pending', 'Waiting'] } },
      data: { status: 'Skipped', note: `Not reached - ${own ? 'the employee' : who} cancelled the resignation` },
    });
    await tx.employee.update({ where: { id: employee.id }, data: { ...(moved ? { employmentStatus: back } : {}), offboardingStatus: null, offboardingTasks: null } });
  }, { timeout: 20000, maxWait: 10000 });

  await logAudit({
    userId: user.id, actorName: who, action: own ? BY_EMPLOYEE : BY_OTHER, entity: 'EmployeeRecord', entityId: record.id,
    fromValue: record.status === PENDING ? record.status : `${record.status}${lwd ? ` (last working day ${lwd})` : ''}`, toValue: 'Withdrawn', reason: why,
  });
  if (moved) {
    await logFieldChanges({
      userId: user.id, actorName: who, entity: 'Employee', entityId: employee.id, action: 'Resignation cancelled', approvalStatus: null, reason: why,
      changes: [{ field: 'employmentStatus', label: 'Employment Status', from: employee.employmentStatus, to: back }],
    });
  }
  if (ticks.length) {
    await logAudit({ userId: user.id, actorName: who, action: 'Exit checklist cleared (resignation cancelled)', entity: 'EmployeeRecord', entityId: record.id, fromValue: ticks.join(', ').slice(0, 900), toValue: 'Cleared' });
  }

  const fresh = await prisma.employeeRecord.findUnique({ where: { id: record.id } });
  const warnings = await thingsToCheck(fresh, employee);
  const told = await tellPeople({ record: fresh, employee, user, own, why, stage, warnings, steps });
  return { record: fresh, detail, warnings, told, restoredTo: moved ? back : null };
}

// Map(recordId -> { by, at, reason }) for the resignations that were cancelled.
async function cancellationsOf(recordIds) {
  if (!recordIds.length) return new Map();
  const rows = await prisma.auditLog.findMany({
    where: { entity: 'EmployeeRecord', entityId: { in: recordIds }, action: { in: ACTIONS } },
    orderBy: { createdAt: 'asc' }, select: { entityId: true, actorName: true, createdAt: true, reason: true, user: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.entityId, { by: r.actorName || (r.user && r.user.name) || null, at: r.createdAt, reason: r.reason || null }]));
}

module.exports = { OPEN, ACTIONS, HR_STARTED, CancelRefused, isOwn, onDesk, selfFiled, mayAsk, blocker, statusBefore, screenFields, cancelResignation, cancellationsOf };

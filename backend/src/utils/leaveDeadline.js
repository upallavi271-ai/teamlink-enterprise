// ---------------------------------------------------------------------------
// A LEAVE IS DECIDED BY ITS DATE (Leave Policy of 16 Dec 2026): the Team Lead or the Super Admin approves or rejects it by the end of
// the leave date; one still waiting after that is rejected automatically and cannot be approved later (absent on it = 2 LOP, by the
// payroll's own "rejected" rule).
// Only leave from 16 Dec 2026 that was applied BEFORE it ended: a leave written in afterwards (HR, Daily marking, Pulse) and one whose
// approval was taken back (revoke) are left for a person to decide.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const P27 = require('./policy2027');

const WF = 'leave';
const BY = 'Automatic (not decided by the leave date)';
// the audit lines a revoke writes (routes/leave.js POST /:id/revoke)
const REVOKED_APPROVAL = 'Leave approval revoked';
const REVOKED_REJECTION = 'Leave rejection revoked';
const WHY = 'Not approved or rejected by the leave date, so it is rejected automatically (Leave Policy).';

const todayIst = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const istDay = (d) => new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10);

async function isOverdue(leave, today = todayIst()) {
  if (!leave || leave.status !== 'Pending') return false;
  const last = String(leave.toDate || leave.fromDate || '').slice(0, 10);
  if (!last || last >= today || !(await P27.appliesTo(leave.fromDate))) return false;
  if (leave.createdAt && istDay(leave.createdAt) > last) return false;
  if (/Marked as Leave in attendance|Pulse HRM sync/i.test(String(leave.reason || ''))) return false;
  // a leave HR / Super Admin revoked (the approval, or the automatic rejection) waits for a person: it is not rejected by itself again
  return !(await prisma.auditLog.count({ where: { entityId: leave.id, action: { in: [REVOKED_APPROVAL, REVOKED_REJECTION] } } }));
}

async function reject(leave) {
  const done = await prisma.leaveRequest.updateMany({
    where: { id: leave.id, status: 'Pending' }, data: { status: 'Rejected', decidedAt: new Date(), decidedBy: BY, rejectReason: WHY },
  });
  if (!done.count) return false;
  await prisma.approvalStep.updateMany({ where: { workflow: WF, recordId: leave.id, status: { in: ['Pending', 'Waiting'] } }, data: { status: 'Visibility', note: WHY } });
  require('./payrollLeaveCarry').forget(leave.employeeId); // eslint-disable-line global-require
  await require('./audit').logAudit({ // eslint-disable-line global-require
    actorName: BY, action: 'Leave rejected', entity: 'LeaveRequest', entityId: leave.id, fromValue: 'Pending', toValue: 'Rejected',
  });
  try {
    const employee = await prisma.employee.findUnique({ where: { id: leave.employeeId } });
    const row = await prisma.leaveRequest.findUnique({ where: { id: leave.id } });
    if (employee) await require('./hrmsNotify').leaveDecided({ leave: row, employee, by: { name: BY } }); // eslint-disable-line global-require
  } catch (e) { console.error('[leave] telling about the automatic rejection failed', e.message); }
  require('./payrollLeaveRefresh').afterLeaveChange(leave.id); // eslint-disable-line global-require
  return true;
}

// Every waiting leave whose date has gone. -> how many were rejected
async function run(today = todayIst()) {
  if (!(await P27.isOn())) return 0;
  const rows = await prisma.leaveRequest.findMany({ where: { status: 'Pending', fromDate: { gte: P27.FROM }, toDate: { lt: today } } });
  let n = 0;
  for (const leave of rows) { // eslint-disable-line no-restricted-syntax
    if (await isOverdue(leave, today) && await reject(leave)) n += 1; // eslint-disable-line no-await-in-loop
  }
  return n;
}

let TIMER = null;
function start() {
  if (require('./sandbox').isSandbox() || TIMER) return; // eslint-disable-line global-require
  const tick = () => run().then((n) => { if (n) console.log(`[leave-deadline] ${n} leave request(s) rejected: not decided by the leave date`); }) // eslint-disable-line no-console
    .catch((e) => console.error('[leave-deadline]', e.message)); // eslint-disable-line no-console
  setTimeout(tick, 60000).unref?.();
  TIMER = setInterval(tick, 15 * 60000);
  if (TIMER.unref) TIMER.unref();
}

module.exports = { BY, WHY, REVOKED_APPROVAL, REVOKED_REJECTION, isOverdue, reject, run, start };

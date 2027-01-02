// ---------------------------------------------------------------------------
// AN INTERNAL HIRE WHO LEAVES IS DROPPED IN ATS BY ITSELF (founder 2027-01-02: "ats lo internal hire ... employee exit aithe drop ani
// automatic ga avali").
//
// The other half already works: when an internal hire is marked Joined, the HRMS employee profile is created at once (utils/joining.js
// createHrmsEmployee) and the candidate stays Joined. What had no rule was the END. The "Report a drop" screen refuses an internal hire
// (it is a client drop), so an exit in HRMS left ATS saying Joined for ever and the drop had to be written by a script each time (24 on
// 11 Dec 2026, Pralekya on 18 Dec 2026).
//
// THE RULE. Every 5 minutes (and on demand):
//   * an internal hire whose HRMS employee is Exited / Relieved / Terminated (utils/leftLogin.js LEFT) and whose joining record still says
//     Joined becomes DROPPED: the record (dropped on the exit day = the last working day of the resignation record, never before the
//     joining day and never in the future; when no exit day is on file, today), the Roll status word, one history line, one audit line.
//     The same words as the 24 drops of 11 Dec: reason "Left TeamLink (HRMS exit)", from "HRMS".
//   * NOTHING else happens: no notice to anybody, no invoice (an internal hire has none), no replacement task, no partner payout.
//   * a person whose drop came from this rule and who is then ACTIVE again in HRMS (exit undone, or taken back on the same profile)
//     goes back to Joined (joindrop/core.js reopen, the same withdraw a person would do).
//   * a drop a person withdrew by hand AFTER the day the person left is never put back by this rule (a later second exit is dropped again).
//   * a person on notice / in exit process is still an employee: nothing changes until the exit is done.
//
// run({ dryRun })   one pass; returns { dropped, restored, skipped, items }
// startSweep()      60 seconds after start, then every 5 minutes (INTERNAL_EXIT_SWEEP_MS; 0 = off). The test sandbox runs no timers.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { LEFT } = require('../utils/leftLogin');
const { logAudit } = require('../utils/audit');
const { isInternalHire } = require('../utils/joining');
const V = require('./vocab');

const REASON = 'Left TeamLink (HRMS exit)';
const FROM = 'HRMS';
const BACK_AT_WORK = ['Active', 'On Probation'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const today = () => require('../utils/positions').today(); // eslint-disable-line global-require
const clean = (d) => (d && ISO.test(String(d).slice(0, 10)) ? String(d).slice(0, 10) : null);

// The day the person left: the last working day on the resignation record, else today. Never before the joining day, never in the future.
async function dropDay(employeeId, joinedOn) {
  let day = null;
  try { day = clean(await require('../utils/exitDate').effectiveExitDate(employeeId)); } catch { day = null; } // eslint-disable-line global-require
  const now = clean(today());
  if (!day || (now && day > now)) day = now || clean(new Date().toISOString());
  if (joinedOn && clean(joinedOn) && day < clean(joinedOn)) day = clean(joinedOn);
  return day;
}

// Every internal hire that has an HRMS employee: the application, the employee's status.
async function candidates() {
  const apps = await prisma.application.findMany({
    where: { hrmsEmployeeId: { not: null } },
    select: {
      id: true, hiringType: true, hrmsEmployeeId: true, requirement: { select: { internal: true, hiringType: true } },
    },
  });
  const internal = apps.filter((a) => isInternalHire(a, a.requirement));
  if (!internal.length) return [];
  const ids = [...new Set(internal.map((a) => a.hrmsEmployeeId))];
  const emps = [];
  for (let i = 0; i < ids.length; i += 400) {
    // eslint-disable-next-line no-await-in-loop
    emps.push(...await prisma.employee.findMany({ where: { id: { in: ids.slice(i, i + 400) } }, select: { id: true, employeeCode: true, name: true, employmentStatus: true } }));
  }
  const byId = new Map(emps.map((e) => [e.id, e]));
  return internal.map((a) => ({ applicationId: a.id, employee: byId.get(a.hrmsEmployeeId) || null })).filter((x) => x.employee);
}

// A person withdrew the drop AFTER the day this person left (so they knew the exit was done and decided otherwise): that stays. The rule's own
// withdraw (an employee who is active again) does not count, and a later second exit is dropped again.
async function wasWithdrawnByHand(JD, record, droppedOn) {
  const r = await JD.history(record.id).catch(() => []);
  const last = (r || []).filter((e) => e.kind === 'DROP_REOPENED' && e.fromWhere !== FROM).map((e) => String(e.at || '').slice(0, 10)).sort().pop();
  return !!last && last >= droppedOn;
}

// One person. Returns { did: 'dropped' | 'restored' | null, why }.
async function settle(JD, item, { dryRun }) {
  const { employee } = item;
  const left = LEFT.includes(employee.employmentStatus);
  const back = BACK_AT_WORK.includes(employee.employmentStatus);
  if (!left && !back) return { did: null, why: 'still serving (notice / exit process)' };
  let rec = await JD.byApplication(item.applicationId);
  if (!rec) {
    if (!left) return { did: null, why: 'no joining record' };
    if (dryRun) return { did: 'dropped', why: 'would record the joining first, then the drop', record: null };
    rec = await JD.ensureForApplication(item.applicationId);
    if (!rec) return { did: null, why: 'no joining record could be made' };
  }
  if (left && rec.status === 'Joined') {
    const droppedOn = await dropDay(employee.id, rec.joinedOn);
    if (await wasWithdrawnByHand(JD, rec, droppedOn)) return { did: null, why: 'the drop was withdrawn by a person' };
    if (dryRun) return { did: 'dropped', why: `on ${droppedOn}`, record: rec, droppedOn };
    const patch = {
      status: 'Dropped', droppedOn, lastWorkingDay: droppedOn, dropReason: REASON,
      dropReasonDetail: `${employee.employeeCode || ''} ${employee.employmentStatus} in HRMS`.trim(),
      dropDaysSinceJoining: rec.joinedOn ? V.daysBetween(clean(rec.joinedOn), droppedOn) : null, dropWithinGuarantee: null, dropAfterIncentive: 0,
      dropReportedById: null, dropReportedByName: 'TeamLink (HRMS exit)', dropReportedByRole: 'System', dropReportedFrom: FROM, dropReportedAt: V.nowIso(),
      replacementDecision: null, replacementComment: null, replacementExpectedOn: null, replacementProfileNotes: null, replacementDecidedAt: null,
      replacementDecidedById: null, replacementDecidedByName: null, replacementOnBehalf: 0, replacementStatus: null, replacementApplicationId: null, replacementLinkedAt: null,
    };
    const record = await JD.update(rec.id, patch);
    await prisma.application.update({ where: { id: item.applicationId }, data: { rollStatus: 'Dropped' } });
    await JD.addEvent({
      record, kind: 'DROP_REPORTED', actor: null, from: FROM,
      summary: `Drop recorded by itself: ${employee.name || 'the employee'} (${employee.employeeCode || 'HRMS'}) is ${employee.employmentStatus} in HRMS. Dropped on ${V.dmy(droppedOn)}. Reason: ${REASON}.`,
      newValue: { droppedOn, lastWorkingDay: droppedOn, reason: REASON, employmentStatus: employee.employmentStatus },
    });
    await logAudit({
      userId: null, actorName: 'TeamLink (HRMS exit)', action: 'Drop reported', entity: 'JoiningRecord', entityId: rec.id,
      toValue: `${droppedOn}: ${REASON}`, reason: `The internal hire's HRMS employee ${employee.employeeCode || ''} is ${employee.employmentStatus}`.trim(),
    }).catch(() => {});
    return { did: 'dropped', why: `on ${droppedOn}`, record, droppedOn };
  }
  if (back && rec.status === 'Dropped' && rec.dropReportedFrom === FROM) {
    if (dryRun) return { did: 'restored', why: 'active again in HRMS', record: rec };
    await JD.reopen(rec.id, `${employee.name || 'The employee'} (${employee.employeeCode || 'HRMS'}) is ${employee.employmentStatus} again in HRMS`, { id: null, name: 'TeamLink (HRMS exit)', role: 'System' }, { from: FROM });
    return { did: 'restored', why: 'active again in HRMS', record: rec };
  }
  return { did: null, why: 'nothing to change' };
}

async function run({ dryRun = false } = {}) {
  const JD = require('./core'); // eslint-disable-line global-require
  await JD.ready();
  const out = {
    dropped: 0, restored: 0, skipped: 0, items: [],
  };
  const list = await candidates();
  for (const item of list) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const r = await settle(JD, item, { dryRun });
      if (r.did === 'dropped') out.dropped += 1; else if (r.did === 'restored') out.restored += 1; else out.skipped += 1;
      if (r.did) out.items.push({ applicationId: item.applicationId, code: item.employee.employeeCode, name: item.employee.name, did: r.did, why: r.why });
    } catch (e) {
      out.skipped += 1;
      console.error('[internal-exit]', item.applicationId, e.message); // eslint-disable-line no-console
    }
  }
  return out;
}

let TIMER = null;
function startSweep() {
  if (require('../utils/sandbox').isSandbox() || TIMER) return; // eslint-disable-line global-require
  const raw = process.env.INTERNAL_EXIT_SWEEP_MS;
  const every = raw === undefined || raw === '' ? 5 * 60000 : Number(raw);
  if (!(every > 0)) return;
  const tick = () => run()
    .then((r) => { if (r.dropped || r.restored) console.log(`[internal-exit] ${r.dropped} internal hire(s) now Dropped in ATS (left in HRMS), ${r.restored} back to Joined`); }) // eslint-disable-line no-console
    .catch((e) => console.error('[internal-exit]', e.message)); // eslint-disable-line no-console
  setTimeout(tick, 60000).unref?.();
  TIMER = setInterval(tick, every);
  if (TIMER.unref) TIMER.unref();
}

module.exports = { run, startSweep, REASON, FROM };

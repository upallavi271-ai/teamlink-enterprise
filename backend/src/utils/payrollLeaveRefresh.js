// ---------------------------------------------------------------------------
// A LEAVE DECISION REACHES PAYROLL (founder 2026-12-22, NISH: "when I revoke or reject an already approved leave, the change is not
// properly reflected in the payroll records"; the same for an approved one: B Lavanya's 3 Nov leave was approved and her payroll stayed).
//
// Until now payroll read leave only when somebody pressed Calculate, so a leave approved / rejected / revoked / cancelled afterwards left a
// DRAFT payroll record as it was. From now on, the moment a leave decision lands (routes/leave.js decide, revoke, employee cancel, and the
// automatic rejection of an overdue leave), every payroll month the leave touches is looked at for that person:
//   * no record for the month                       -> nothing (the month has not been calculated for them);
//   * a DRAFT record worked out from attendance     -> recalculated for this person only when the new attendance would change it
//                                                      (same arithmetic as the Calculate button; written to the audit log, one line);
//   * a DRAFT record HR typed the days of (override), a record somebody edited, or one imported from the pay register
//                                                    -> NEVER changed behind HR's back; when attendance now gives different days from
//                                                      the ones on the record, the people who set it are told once (a bell message that
//                                                      opens Payroll). The LOP dates screen already explains the difference;
//   * a record that is no longer a draft (submitted / approved / paid) -> not changed; the same one-time message when the days differ.
// Never throws and never holds up the leave decision: it runs just after the response, one person-month at a time.
// The app setting `payroll.leaveRefresh.off` = '1' switches the whole thing off at once (nothing else to undo).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');

const OFF_KEY = 'payroll.leaveRefresh.off';
const FLAG_PREFIX = 'payroll.leaveflag:';
const SYSTEM = { id: null, name: 'Automatic (leave change)' };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;
const lazyEngine = () => require('./payrollEngine'); // eslint-disable-line global-require
const monthName = (m) => `${PC.MONTH_NAMES ? PC.MONTH_NAMES[Number(m.slice(5, 7)) - 1] : m.slice(5, 7)} ${m.slice(0, 4)}`;

// one person-month at a time, in the order the decisions came
const chains = new Map();
function inLine(key, fn) {
  const prev = chains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next);
  const clear = () => { if (chains.get(key) === next) chains.delete(key); };
  next.then(clear, clear);
  return next;
}

async function isOff() {
  const row = await prisma.appSetting.findUnique({ where: { key: OFF_KEY } }).catch(() => null);
  return !!(row && String(row.value).trim() === '1');
}

// the payroll months a leave's dates fall in (a leave across two pay periods touches both)
async function monthsOf(fromDate, toDate) {
  const from = String(fromDate || '').slice(0, 10);
  const to = String(toDate || fromDate || '').slice(0, 10);
  if (!PC.isDay(from) || !PC.isDay(to)) return [];
  const s = await PC.getSettings();
  const a = PC.monthOfDate(from, s.cycle);
  const b = PC.monthOfDate(to, s.cycle);
  if (!a || !b) return [];
  const last = b.months[b.months.length - 1];
  const out = [];
  for (let m = a.months[0], i = 0; m <= last && i < 14; m = PC.addMonths(m, 1), i += 1) {
    const c = PC.cycleOf(m, s.cycle);
    if (c.from <= to && c.to >= from) out.push(m);
  }
  return out;
}

const verbOf = (status) => ({ Approved: 'approved', Rejected: 'rejected', Cancelled: 'cancelled', Pending: 'taken back to waiting (approval revoked)', 'Cancellation Requested': 'asked to be cancelled' }[status] || String(status || 'changed').toLowerCase());
const spanOf = (l) => {
  const f = String(l.fromDate).slice(0, 10); const t = String(l.toDate || l.fromDate).slice(0, 10);
  const d = (v) => `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}`;
  return f === t ? d(f) : `${d(f)} to ${d(t)}`;
};
const show = (x) => `present ${r2(x.daysPresent)}, LOP ${r2(x.daysLop)}`;

// who to tell: whoever set the days by hand / edited the record; otherwise the Super Admins
async function peopleToTell(rec, typedRow) {
  const ids = new Set();
  if (typedRow && typedRow.overriddenBy) ids.add(typedRow.overriddenBy);
  try { ((await require('./payrollEdit').readState(rec.id)).editors || []).forEach((id) => ids.add(id)); } catch { /* none */ } // eslint-disable-line global-require
  if (!ids.size) (await prisma.user.findMany({ where: { role: 'SUPER_ADMIN' }, select: { id: true } }).catch(() => [])).forEach((u) => ids.add(u.id));
  return [...ids];
}

// Tell them ONCE for the same pair of figures (typed vs attendance); if the two agree again the memory is cleared.
async function flag({ rec, emp, month, leave, typed, auto, typedRow, why }) {
  const key = `${FLAG_PREFIX}${rec.id}`;
  const stored = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null);
  if (same(typed.daysPresent, auto.daysPresent) && same(typed.daysLop, auto.daysLop)) {
    if (stored) await prisma.appSetting.delete({ where: { key } }).catch(() => {});
    return false;
  }
  const signature = `${r2(typed.daysPresent)}|${r2(typed.daysLop)}|${r2(auto.daysPresent)}|${r2(auto.daysLop)}`;
  if (stored && stored.value === signature) return false;
  await prisma.appSetting.upsert({ where: { key }, update: { value: signature }, create: { key, value: signature } });
  const people = await peopleToTell(rec, typedRow);
  await require('./notify').notifyUsers(people, { // eslint-disable-line global-require
    title: `Payroll days need a look: ${emp.name}`,
    message: `${emp.name}'s ${leave.type} leave (${spanOf(leave)}) was ${verbOf(leave.status)}. ${why} The ${monthName(month)} payroll has ${show(typed)}; attendance now gives ${show(auto)}. Payroll was not changed. Open Payroll to update it.`,
    open: '/payroll',
  }).catch((e) => console.error('[payrollLeaveRefresh] notify failed', e.message));
  return true;
}

async function refreshOne({ employeeId, month, leave }) {
  const E = lazyEngine();
  const rec = await prisma.employeePayrollRun.findUnique({ where: { employeeId_month: { employeeId, month } }, include: { employee: true } });
  if (!rec) return { month, did: 'no record' };
  const emp = rec.employee;
  const typedRow = await prisma.payrollAttendance.findUnique({ where: { employeeId_month: { employeeId, month } } }).catch(() => null);
  const PEdit = require('./payrollEdit'); // eslint-disable-line global-require
  const edited = (await PEdit.editedIds([rec.id])).has(rec.id);
  const imported = !!(rec.importNote || rec.importedBreakup);
  const handSet = !!(typedRow || rec.attendanceSource === 'OVERRIDE' || edited || imported);

  if (rec.status !== 'DRAFT' || handSet) {
    // not changed behind anybody's back; tell them once if attendance now gives other days than the record has
    const auto = (await E.attendanceDefaults([emp], month, await E.getPolicy())).map.get(emp.id); // HR's typed days left out
    if (!auto) return { month, did: 'no attendance figures' };
    const typed = typedRow ? { daysPresent: typedRow.daysPresent, daysLop: typedRow.daysLop } : { daysPresent: rec.daysPresent, daysLop: rec.daysLop };
    let why;
    if (rec.status !== 'DRAFT') why = `The ${monthName(month)} payroll is already ${String(E.STATUS_LABEL[rec.status] || rec.status).toLowerCase()}, so it stays as it is.`;
    else if (typedRow || rec.attendanceSource === 'OVERRIDE') why = 'HR set these days by hand.';
    else why = imported ? 'This record was imported from the pay register.' : 'This record was edited by hand.';
    const told = await flag({ rec, emp, month, leave, typed, auto, typedRow, why });
    return { month, did: rec.status !== 'DRAFT' ? 'not a draft' : 'hand-set record kept', status: rec.status, told };
  }

  // a draft worked out from attendance: would a fresh Calculate change it?
  let rows;
  try { rows = (await E.calculateMonth({ month, employeeIds: [employeeId], actor: SYSTEM, dryRun: true })).rows; } catch (e) { return { month, did: 'not calculated', why: e.message }; }
  const row = rows.find((r) => r.employeeId === employeeId);
  if (!row) return { month, did: 'nothing to calculate' };
  if (same(row.daysPresent, rec.daysPresent) && same(row.daysLop, rec.daysLop) && same(row.netPay, rec.netPay)) return { month, did: 'already right' };
  try { await E.calculateMonth({ month, employeeIds: [employeeId], actor: SYSTEM }); } catch (e) { return { month, did: 'not calculated', why: e.message }; }
  const now = await prisma.employeePayrollRun.findUnique({ where: { id: rec.id } });
  await require('./audit').logAudit({ // eslint-disable-line global-require
    userId: null, actorName: SYSTEM.name, action: 'Payroll recalculated after a leave change', entity: 'EmployeePayrollRun', entityId: rec.id,
    field: 'attendance', fieldLabel: `${emp.name} · ${monthName(month)}`,
    fromValue: `${show(rec)}, net ${r2(rec.netPay)}`, toValue: `${show(now)}, net ${r2(now.netPay)}`,
    reason: `${leave.type} leave ${spanOf(leave)} was ${verbOf(leave.status)}`,
  });
  return { month, did: 'recalculated', from: show(rec), to: show(now), netFrom: r2(rec.netPay), netTo: r2(now.netPay) };
}

// -> one result per payroll month the leave touches (the tests read these)
async function refreshLeave(leaveOrId) {
  const leave = await prisma.leaveRequest.findUnique({ where: { id: typeof leaveOrId === 'string' ? leaveOrId : leaveOrId.id } });
  if (!leave || !leave.employeeId) return [];
  if (await isOff()) return [{ did: 'switched off' }];
  const months = await monthsOf(leave.fromDate, leave.toDate);
  const out = [];
  for (const month of months) { // eslint-disable-line no-restricted-syntax
    // eslint-disable-next-line no-await-in-loop
    out.push(await inLine(`${leave.employeeId}|${month}`, () => refreshOne({ employeeId: leave.employeeId, month, leave })));
  }
  return out;
}

// the hook the leave routes call: after the response, never throws
function afterLeaveChange(leaveOrId) {
  if (!leaveOrId) return;
  const t = setTimeout(() => { // a moment later: the response has gone and the leave's marks have been cleaned up
    refreshLeave(leaveOrId).catch((err) => console.error('[payrollLeaveRefresh] could not refresh payroll after a leave change:', err && err.message));
  }, 1500);
  if (t && t.unref) t.unref();
}

module.exports = { afterLeaveChange, refreshLeave, monthsOf, OFF_KEY, FLAG_PREFIX };

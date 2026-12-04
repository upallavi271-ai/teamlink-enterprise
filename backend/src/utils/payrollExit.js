'use strict';
// ---------------------------------------------------------------------------
// EXITED PEOPLE AND THE PAYROLL (founder 2026-12-04: "existed employee stop the
// payroll processing and calculating and when they are zero presents remove that
// employee on the payroll processing when they are updated as exited"; asked
// about those who did come some days: "Pay the days worked").
//
//   * Marked exited and NO day attended in the pay period: not on the payroll.
//     A calculated (Draft) record is removed and Calculate does not make one.
//   * Marked exited but came some days: stays, and is paid up to the last
//     working day (or the last day they attended when none is on file).
//
// Only a Draft record is ever removed, and never one that was edited by hand,
// imported from the pay register, or carries an incentive or arrears (money still
// owed). Submitted / approved records are never touched. The removed record is
// kept whole in the audit trail.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { monthLabel } = require('./attendanceMath');

const GONE = ['Relieved', 'Exited', 'Terminated', 'Exit Process'];
const FROM = '2026-11'; // months before this rule are never touched
const SKIP_REASON = 'Exited and no day attended in this pay period: left out of the payroll.';
const money = (v) => Number(v) || 0;

// -> the records removed: [{ id, employeeId, employeeCode, name, month, netPay }]
async function removeNoShow({ month, employeeWhere = {}, actor = null }) {
  if (!month || month < FROM) return [];
  const drafts = await prisma.employeePayrollRun.findMany({
    where: { month, status: 'DRAFT', importNote: null, importedBreakup: null, employee: { AND: [employeeWhere, { employmentStatus: { in: GONE } }] } },
    include: { employee: true },
  });
  if (!drafts.length) return [];
  const E = require('./payrollEngine'); // eslint-disable-line global-require
  const PEdit = require('./payrollEdit'); // eslint-disable-line global-require
  const policy = E.forMonth(await E.getPolicy(), month);
  const [{ map }, edited, incentives, adjustments] = await Promise.all([
    E.attendanceInputs(drafts.map((d) => d.employee), month, policy),
    PEdit.editedIds(drafts.map((d) => d.id)),
    E.incentivesFor(drafts.map((d) => d.employeeId), month),
    PEdit.adjustmentsFor(month),
  ]);
  const gone = drafts.filter((d) => {
    const att = map.get(d.employeeId);
    if (!att || money(att.daysPresent) > 0) return false;
    if (edited.has(d.id) || money(d.incentive) > 0 || money(d.arrears) > 0) return false;
    return !(money(incentives.get(d.employeeId)) > 0) && !adjustments.get(d.employeeId);
  });
  const removed = [];
  for (const d of gone) {
    const { employee, ...row } = d;
    // still Draft at this moment, else somebody acted on it first and it stays
    // eslint-disable-next-line no-await-in-loop
    const n = await prisma.employeePayrollRun.deleteMany({ where: { id: d.id, status: 'DRAFT' } });
    if (!n.count) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    await logAudit({
      userId: (actor && actor.id) || null, actorName: (actor && actor.name) || 'Payroll (exited employees)',
      action: 'Payroll record removed: exited, no day attended', entity: 'EmployeePayrollRun', entityId: d.id,
      field: 'record', fieldLabel: `${employee.employeeCode || ''} ${employee.name} · ${monthLabel(month)}`.trim(),
      fromValue: JSON.stringify(row), toValue: 'removed', reason: SKIP_REASON,
    });
    removed.push({ id: d.id, employeeId: d.employeeId, employeeCode: employee.employeeCode, name: employee.name, month, netPay: d.netPay });
  }
  if (removed.length) await E.refreshMonthRun(month);
  return removed;
}

// every month that has a calculated record of somebody who has left
async function sweepOnce() {
  const rows = await prisma.employeePayrollRun.findMany({
    where: { status: 'DRAFT', month: { gte: FROM }, importNote: null, importedBreakup: null, employee: { employmentStatus: { in: GONE } } },
    select: { month: true },
  });
  const out = [];
  for (const month of [...new Set(rows.map((r) => r.month))].sort()) {
    // eslint-disable-next-line no-await-in-loop
    out.push(...await removeNoShow({ month }));
  }
  return out;
}

// marked exited in any screen -> taken off within a few minutes (never in the test sandbox)
let timer = null;
function start() {
  if (timer || require('./sandbox').isSandbox()) return; // eslint-disable-line global-require
  const run = () => sweepOnce()
    .then((r) => { if (r.length) console.log(`[payroll-exit] removed ${r.length} record(s): ${r.map((x) => `${x.employeeCode} ${x.month}`).join(', ')}`); }) // eslint-disable-line no-console
    .catch((e) => console.error('[payroll-exit]', e.message)); // eslint-disable-line no-console
  setTimeout(run, 3 * 60000).unref();
  timer = setInterval(run, 5 * 60000);
  timer.unref();
}

module.exports = { GONE, FROM, SKIP_REASON, removeNoShow, sweepOnce, start };

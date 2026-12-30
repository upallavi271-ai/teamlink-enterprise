// ---------------------------------------------------------------------------
// WHICH DATES ARE THE LOP DAYS? (founder 2026-11-19: "when I click the LOP count, like Navya's 2, a screen should
// show which date the LOP is deducted, is it leave or absent, is it approved or not - every detail".)
//
// A payroll record stores only the NUMBER of LOP days (EmployeePayrollRun.daysLop), not the dates. This file rebuilds the
// dates, READ-ONLY, from the very same inputs and the very same arithmetic the payroll engine uses
// (utils/payrollEngine.js attendanceDefaults):
//
//   LOP = absent fractions                      Absent, the unworked half of a Half Day, an unpaid leave type
//       + pending fractions                     leave / correction still waiting: unpaid until it is approved
//       + Missing Check-In days                 (when the policy says unmarked working days are unpaid)
//       + approved paid leave beyond the paid-leave days of the pay period
//       + working days before the joining date, and days after the last working day
//       + half a day per late arrival beyond the free allowance
//       + the extra LOP of "absent without applying leave"
//     capped at the payroll days of the pay period.
//
// Each term is spread over the dates it comes from, so the dates always add up to the engine's number (the cap is shown
// separately). Two terms are allowances over a whole pay period (paid leave, free late arrivals): the engine only knows
// the total, so the allowance is given to the EARLIEST days and the later ones carry the cost - said so on the screen.
//
// What the record stores can differ from what attendance gives today:
//   * HR typed the days (PayrollAttendance override / the imported pay register)   -> shown as such, with reason, who, when
//   * somebody edited the record (payroll edit)                                     -> "Edited by X on D: from a to b"
//   * a leave was decided / a punch uploaded after the payroll was calculated       -> said plainly, never hidden
// Nothing is written here.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const D = require('./attendanceDays');
const E = require('./payrollEngine');
const SD = require('./attendanceSummaryDays');
const PC = require('./payrollCycle');
const ANL = require('./absentNoLeave');
const PEdit = require('./payrollEdit');
const LR = require('./payrollLeaveRule'); // leave that is not approved + carry-forward leave (founder 2026-11-25)
const LC = require('./payrollLeaveCarry'); // the unused monthly free leave day, saved until the leave year ends
const P27 = require('./policy2027'); // the leave policy of 16 Dec 2026
const { monthLabel } = require('./attendanceMath');
const JD = require('./payrollJoinDays'); // joined inside the pay period: days before joining apart from LOP

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekdayOf = (date) => WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];
const NOT_COUNTED_STATUSES = ['Upcoming', 'Not Joined', 'Left'];
const LEVEL_WORD = { TL: 'TL', STL: 'STL', HR: 'HR', ASSISTANT_MANAGER: 'Asst Manager', MANAGER: 'Manager', ADMIN: 'Admin', SUPER_ADMIN: 'Super Admin' };
const dayText = (n) => `${r2(n)} day${r2(n) === 1 ? '' : 's'}`;
const clockText = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
};

// ---- The arithmetic, spread over the dates (pure: rows in, parts out) --------------------------------------------
// rows   one employee's day rows for the pay period (utils/attendanceDays.js loadDays -> days(employee))
// ctx    { policy, workingDays, rule (PC.absentRuleFor), awlCtx ({ withData, rejected } | null), employeeId }
// -> { byDate: Map(date -> parts), total, listed, workingDays, capped, terms }
function explainRows(rows, ctx) {
  const { policy, workingDays, rule } = ctx;
  const offs = D.weeklyOffs(policy);
  const payable = (date) => policy.weekendsPaid || !offs.has(new Date(`${date}T00:00:00Z`).getUTCDay());
  const unmarkedUnpaid = policy.unmarkedDaysUnpaid !== false;
  const freeLate = Number(policy.freeLateArrivalsPerMonth || 0);
  const paidLeave = ctx.policy27 ? 0 : Number(policy.paidLeaveDaysPerMonth || 0); // the policy of 16 Dec 2026 has no free day
  const considered = rows.filter((d) => !NOT_COUNTED_STATUSES.includes(d.status));
  const byDate = new Map();
  const part = (date) => {
    if (!byDate.has(date)) {
      byDate.set(date, {
        date, absent: 0, pending: 0, missingCheckIn: 0, awlExtra: 0, awlKind: null, lateCost: 0, lateNo: 0, leaveCost: 0, leaveFree: 0,
        notJoined: 0, afterExit: 0, rejectedExtra: 0, free: 0, pendingFraction: 0, carryUsed: 0,
      });
    }
    return byDate.get(date);
  };

  // the terms summarise() adds up: only the days that count
  considered.forEach((d) => {
    if (!d.counted) return;
    const p = part(d.date);
    p.absent = r2(d.absent);
    p.pending = r2(d.pending);
    if (d.status === 'Missing Check-In' && unmarkedUnpaid) p.missingCheckIn = 1;
  });
  // working days before the joining date / after the last working day
  rows.forEach((d) => {
    if (d.status === 'Not Joined' && payable(d.date)) part(d.date).notJoined = 1;
    if (d.status === 'Left' && payable(d.date)) part(d.date).afterExit = 1;
  });
  // late arrivals. Old rule: the first `freeLate` of the period are free, each later one costs half a day. Late-coming group rule
  // (Payroll policy, founder 2026-11-25): every `every`-th late arrival closes a group and costs `days` LOP (3 late = 1, 6 = 2).
  const lr = ctx.lateRule && ctx.lateRule.active ? ctx.lateRule : null;
  const lateRows = considered.filter((d) => d.late || d.earlyMark).sort((a, b) => (a.date < b.date ? -1 : 1));
  lateRows.forEach((d, i) => {
    const p = part(d.date);
    p.lateNo = i + 1;
    if (lr) { if ((i + 1) % lr.every === 0) p.lateCost = lr.days; } else if (i + 1 > freeLate) p.lateCost = 0.5;
  });
  // approved paid leave: the paid-leave days of the period cover the earliest leave days, the rest is unpaid
  let allowance = paidLeave;
  considered.filter((d) => d.counted && Number(d.leave) > 0).sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((d) => {
    const p = part(d.date);
    const free = Math.min(Number(d.leave) || 0, allowance);
    allowance = r2(allowance - free);
    p.leaveFree = r2(free);
    p.leaveCost = r2((Number(d.leave) || 0) - free);
  });
  // absent without applying leave: the extra over what the day already counts (same test as utils/absentNoLeave.js detect())
  if (rule.active) {
    const rejected = ctx.awlCtx ? (ctx.awlCtx.rejected.get(ctx.employeeId) || null) : null;
    rows.forEach((r) => {
      const kind = ANL.classify(r, { withData: ctx.awlCtx ? ctx.awlCtx.withData : null, rejected: !!(r && rejected && rejected.has(r.date)) });
      const p = part(r.date);
      if (kind === 'full') {
        const base = r.status === 'Missing Check-In' ? (unmarkedUnpaid ? 1 : 0) : (Number(r.absent) || 1);
        p.awlExtra = r2(Math.max(0, rule.days - base)); p.awlKind = 'full';
      } else if (kind === 'half') {
        const base = Number(r.absent) || 0.5;
        p.awlExtra = r2(Math.max(0, rule.halfDayDays - base)); p.awlKind = 'half';
      }
    });
  }
  // LEAVE NOT APPROVED (Payroll policy, founder 2026-11-25): from the one function the engine uses (utils/payrollLeaveRule.js), replacing the
  // waiting-leave and paid-leave terms above: one free leave day a month (approved or not), approved leave beyond it 1 LOP, a leave day that is
  // not approved (waiting, or rejected while absent) `days` LOP.
  // CARRY-FORWARD LEAVE (founder 2026-11-25): the saved days of the earlier pay periods cover approved leave left over after the free day
  // (same function again). Either rule on = the leave terms below come from it.
  const un = ctx.unRule && ctx.unRule.active ? ctx.unRule : null;
  const carryOn = !!(ctx.carryRule && ctx.carryRule.active);
  if (un || carryOn || ctx.policy27) {
    const alloc = ctx.policy27
      ? P27.allocateRows(rows, ctx.opening, { days: un ? un.days : 2, rejected: ctx.rejectedSet || null, unmarkedUnpaid }) // paid from the balances
      : LR.allocate(rows, { paidLeave, days: un ? un.days : null, carry: carryOn ? (ctx.carryIn || 0) : 0, rejected: un ? (ctx.rejectedSet || null) : null, unmarkedUnpaid });
    byDate.forEach((p) => { p.leaveCost = 0; p.leaveFree = 0; });
    if (un) considered.forEach((d) => { if (d.counted && LR.isLeavePending(d)) part(d.date).pending = 0; }); // their waiting part is priced again below
    alloc.byDate.forEach((a, date) => {
      const p = part(date);
      p.leaveCost = a.leaveCost; p.leaveFree = a.free; p.carryUsed = a.carryUsed;
      if (un) { p.free = a.free; p.pendingFraction = a.pendingFraction; p.pending = r2(p.pending + a.pendingLop); p.rejectedExtra = a.rejectedExtra; }
    });
  }
  let sum = 0;
  byDate.forEach((p) => {
    p.lop = r2(p.absent + p.pending + p.missingCheckIn + p.awlExtra + p.lateCost + p.leaveCost + p.notJoined + p.afterExit + p.rejectedExtra);
    sum += p.lop;
  });
  const listed = r2(sum);
  const total = Math.min(Number(workingDays) || 0, listed);
  const terms = {
    absent: r2([...byDate.values()].reduce((n, p) => n + p.absent, 0)),
    pending: r2([...byDate.values()].reduce((n, p) => n + p.pending, 0)),
    missingCheckIn: [...byDate.values()].reduce((n, p) => n + p.missingCheckIn, 0),
    awlExtra: r2([...byDate.values()].reduce((n, p) => n + p.awlExtra, 0)),
    lateArrivals: r2([...byDate.values()].reduce((n, p) => n + p.lateCost, 0)),
    leaveBeyondAllowance: r2([...byDate.values()].reduce((n, p) => n + p.leaveCost, 0)),
    rejectedLeave: r2([...byDate.values()].reduce((n, p) => n + p.rejectedExtra, 0)),
    carryCovered: r2([...byDate.values()].reduce((n, p) => n + p.carryUsed, 0)),
    beforeJoining: [...byDate.values()].reduce((n, p) => n + p.notJoined, 0),
    afterLeaving: [...byDate.values()].reduce((n, p) => n + p.afterExit, 0),
  };
  return { byDate, listed, total, capped: r2(listed - total), terms, freeLate, paidLeave, lateCount: lateRows.length, lateRule: lr, unapprovedRule: un, carryRule: carryOn ? ctx.carryRule : null };
}

// ---- Words ------------------------------------------------------------------------------------------------------
function absentWhy(row) {
  const lv = row.leaveType ? ` (${row.leaveType})` : '';
  switch (row.status) {
    case 'Absent':
      if (row.note === 'Marked by HR') return 'HR marked this day Absent.';
      if (/^Worked /.test(row.note || '')) return `${row.note}. The old attendance rule counts that as Absent.`;
      if (row.leaveRejected) return 'No check-in, and the leave request for this day was rejected.';
      return 'No check-in on a working day, and no leave or attendance-correction request was made for it.';
    case 'Half Day':
      if (row.shortHours) return `${row.reason}, so half the day (0.5) is unpaid.`;
      return `Only one half of the day was worked${row.session ? ` (${row.session.toLowerCase()})` : ''}, so the other half (0.5) is unpaid. ${row.note === 'Marked by HR' ? 'HR marked this day as a Half Day.' : ''}`.trim();
    case 'Half Leave + Absent':
      return `${row.leaveHalf || 'Half-day'} leave${lv} was approved, but the other half of the day was not worked${Number(row.unpaidLeave) > 0 ? ', and this leave type is unpaid' : ''}.`;
    case 'On Leave':
      return Number(row.unpaidLeave) > 0 ? `Approved leave of an unpaid type${lv}: unpaid days.` : 'Leave day.';
    case 'No device data':
      return 'No attendance has come from the device / import for this date for anyone in the company yet, so the day is unpaid until the data arrives.';
    default:
      return row.reason || `${row.status} is unpaid.`;
  }
}

function unapprovedWhy(row, p, ctx) {
  return `${row.sandwichWaiting ? 'A weekly off or holiday between two leave days counts as leave (sandwich rule), and one of the two leaves is not approved. ' : 'A leave was applied but it is not approved by the time of payroll. '}`
    + `Each such day counts ${ctx.unRule.days} LOP days (the same as absent with no leave applied).${!ctx.policy27 && p.free > 0 ? ` Part of it is the free leave day of the pay period (${ctx.paidLeave} a month), which is not cut.` : ''}`
    + (ctx.policy27 ? ' A leave has to be approved by its date.' : ' When the leave is approved and the payroll is calculated again, an approved leave costs 1 LOP day beyond the free day.');
}

function pendingWhy(row) {
  if (row.sandwichWaiting) return 'A weekly off or holiday between two leave days counts as leave (sandwich rule). One of the two leaves is still waiting for approval, so this day is unpaid until both are approved.';
  if (row.status === 'Informed') return 'An attendance correction was asked for but is still waiting for approval. The day stays unpaid until it is approved.';
  if (row.status === 'Half Day, Under Review') return 'Worked one half; the leave asked for the other half is still waiting for approval. Unpaid until it is approved.';
  if (row.status === 'Leave Under Review') return 'A leave was applied but is still waiting for approval. The day is unpaid until it is approved.';
  return 'Waiting for an approval; unpaid until it is approved.';
}

function usedBefore(row, p, ctx) {
  const list = (kind) => (ctx.leaveUse || []).filter((u) => u.kind === kind && u.date !== row.date).map((u) => u.label).join(', ');
  const out = [];
  if (p.leaveFree > 0) out.push(`${dayWord(p.leaveFree)} of this date is current leave (this month's free day).`);
  else if (list('current')) out.push(`Current leave (this month's free day) was already used on ${list('current')}.`);
  if (ctx.carryApplied) {
    if (p.carryUsed > 0) out.push(`${dayWord(p.carryUsed)} of this date is paid from the carry-forward saved leave.`);
    else if (!(ctx.carryIn > 0)) out.push('There is no carry-forward saved leave.');
    else if (list('saved')) out.push(`The carry-forward saved leave was already used on ${list('saved')}.`);
  }
  return out.length ? ` ${out.join(' ')}` : '';
}

function reasonsOf(row, p, ctx) {
  const out = [];
  if (p.notJoined) out.push({ code: 'before-joining', days: 1, text: `A working day before the joining date${ctx.joinedOn ? ` (${ctx.joinedOn})` : ''}, so it is not paid in this pay period.` });
  if (p.afterExit) out.push({ code: 'after-leaving', days: 1, text: 'A working day after the last working day, so it is not paid.' });
  if (p.absent) out.push({ code: 'absent', days: p.absent, text: absentWhy(row) });
  if (p.pending) out.push({ code: 'pending', days: p.pending, text: ctx.unRule && ctx.unRule.active && LR.isLeavePending(row) ? unapprovedWhy(row, p, ctx) : pendingWhy(row) });
  if (p.rejectedExtra) {
    out.push({
      code: 'rejected-leave', days: p.rejectedExtra,
      text: `A leave was applied for this day but it was rejected (not approved) and the person was absent: it counts ${ctx.unRule.days} LOP days instead of 1 (this is the extra ${p.rejectedExtra}).`,
    });
  }
  if (p.missingCheckIn) {
    out.push({
      code: 'missing-check-in', days: 1,
      text: `${row.checkOut ? `Only a check-out (${clockText(row.checkOut)}) was recorded, no check-in.` : 'No check-in was recorded.'} The policy counts working days with no check-in as unpaid.`,
    });
  }
  if (p.awlExtra) {
    out.push({
      code: 'absent-without-leave', days: p.awlExtra,
      text: p.awlKind === 'half'
        ? `Half day with no leave of any kind applied: the payroll rule counts it as ${ctx.rule.halfDayDays} LOP day(s) instead of 0.5 (this is the extra ${p.awlExtra}).`
        : `Absent without applying for leave: the payroll rule counts such a day as ${ctx.rule.days} LOP days instead of 1 (this is the extra ${p.awlExtra}).`,
    });
  }
  if (p.lateCost) {
    out.push({
      code: 'late', days: p.lateCost,
      text: ctx.lateRule && ctx.lateRule.active
        ? `Late login or early logout no. ${p.lateNo} of the pay period. Every ${ctx.lateRule.every} of them in a pay period count as ${ctx.lateRule.days} LOP day(s); this one completes group ${p.lateNo / ctx.lateRule.every}.`
        : `Late login or early logout no. ${p.lateNo} of the pay period. The first ${ctx.freeLate} are free; each one after that costs half a day.`,
    });
  }
  if (p.leaveCost) {
    out.push({
      code: 'leave-beyond-allowance', days: p.leaveCost,
      text: ctx.policy27
        ? `${row.sandwich ? `${row.note || 'Sandwich leave'} (counted as leave). ` : `Approved ${kindOf(row) || ''} leave. `}No paid leave is left for it: the month's 1 Casual or Sick is used and there is no Earned Leave balance, so it is loss of pay.`
        : `${row.sandwich ? `${row.note || 'Sandwich leave'} (counted as leave). ` : `Approved ${kindOf(row) || 'paid'} leave. `}Only ${ctx.paidLeave} paid leave day(s) are allowed in a pay period. The allowance covers the earliest leave days; later leave days are unpaid.${usedBefore(row, p, ctx)}`,
    });
  }
  return out;
}

// Why a day that looks like an absence was NOT counted.
const kindOf = (row) => String(row.leaveType || '').replace(/\s*leave$/i, ''); // "Casual Leave" + "leave" read twice
// The two kinds of paid leave are NAMED on every date (founder 2026-12-12): this month's free day is "Current leave", a day saved
// from an earlier month is "Carry-forward saved leave".
const dayWord = (n) => `${n} day${Number(n) === 1 ? '' : 's'}`;
const savedFrom = (ctx) => (ctx.savedMonths ? ` (unused leave of ${ctx.savedMonths})` : '');
function notCountedNotes(row, p, ctx) {
  const notes = [];
  if (row.status === 'Holiday') notes.push({ kind: 'holiday', text: `Holiday${row.note ? ` (${row.note})` : ''}: not a working day.` });
  if (row.sandwichWaiting) notes.push({ kind: 'sandwich', text: `${row.note || 'Sandwich leave'}. The sandwich rule treats it as leave.` });
  else if (row.sandwich) notes.push({ kind: 'sandwich', text: `${row.note || 'Sandwich leave'}. The sandwich rule treats it as leave, and that leave is paid.` });
  else if (ctx.policy27 && Number(row.leave) > 0 && p && p.leaveFree > 0) notes.push({ kind: 'leave', text: `Approved ${kindOf(row)} leave, paid from the leave balance (Leave Policy), so it is not cut.`.replace('  ', ' ') });
  else if (Number(row.leave) > 0 && p && p.carryUsed > 0 && p.leaveFree > 0) {
    // part free day, part saved day: both are said (it read as the free day alone before, founder 2026-12-11)
    notes.push({ kind: 'carry', text: `Current leave + Carry-forward saved leave. Approved ${kindOf(row)} leave: ${dayWord(p.leaveFree)} is this month's free leave day (current leave) and ${dayWord(p.carryUsed)} is paid from the carry-forward saved leave${savedFrom(ctx)}, so it is not cut.`.replace('  ', ' ') });
  } else if (Number(row.leave) > 0 && p && p.carryUsed > 0) {
    notes.push({ kind: 'carry', text: `Carry-forward saved leave. Approved ${kindOf(row)} leave: ${dayWord(p.carryUsed)} paid from the carry-forward saved leave of earlier months${savedFrom(ctx)}; ${ctx.carryIn} saved going into this month. So it is not cut.`.replace('  ', ' ') });
  } else if (Number(row.leave) > 0 && p && p.leaveFree > 0) {
    notes.push({ kind: 'leave', text: `Current leave. ${row.status === 'Half Day + Half Leave' ? 'Worked one half and approved leave covers the other half.' : `Approved ${kindOf(row)} leave.`.replace('  ', ' ')} Paid from this month's free leave (${dayWord(ctx.paidLeave)} a month), so it is not cut.`.trim() });
  }
  // a Sunday / holiday that counts as leave can use a saved day too: say it
  if ((row.sandwich || row.sandwichWaiting) && p && p.carryUsed > 0) {
    notes.push({ kind: 'carry', text: `Carry-forward saved leave. This day is paid from it: ${dayWord(p.carryUsed)} of the ${ctx.carryIn} saved from earlier months of this year${savedFrom(ctx)}.` });
  }
  if (ctx.unRule && ctx.unRule.active && p && p.free > 0 && LR.isLeavePending(row)) {
    notes.push({ kind: 'free-day', text: `This is the free leave day of the pay period (${ctx.paidLeave} a month): it is not cut, even though the leave is not approved.` });
  }
  if (row.freeEarly) notes.push({ kind: 'early', text: `Left early: this is the free early logout of the pay period, so the day is paid in full.` });
  if ((row.late || row.earlyMark) && p && p.lateNo && !p.lateCost) {
    notes.push({
      kind: 'late',
      text: (ctx.lateRule && ctx.lateRule.active
        ? `${row.earlyMark ? 'Early logout' : 'Late login'}, no. ${p.lateNo} of the late logins and early logouts: every ${ctx.lateRule.every} count as ${ctx.lateRule.days} LOP day(s), and this one does not complete a group yet (${p.lateNo % ctx.lateRule.every} of ${ctx.lateRule.every}), so no cut.`
        : `${row.earlyMark ? 'Early logout' : 'Late login'}, no. ${p.lateNo} of the late logins and early logouts: within the ${ctx.freeLate} free ones of the pay period, so no cut.`) + (row.lateState === 'approved' ? ' Its late-coming request was approved; it still counts as a late arrival.' : ''),
    });
  }
  if (row.regularization === 'Approved') notes.push({ kind: 'regularized', text: 'An attendance correction (regularization) was approved for this day, so it counts as worked.' });
  return notes;
}

// ---- The requests behind each date -------------------------------------------------------------------------------
const chainOf = (steps) => steps.map((s) => ({
  level: LEVEL_WORD[s.level] || s.level, who: s.actedByName || s.approverName || null, status: s.status, at: s.actedAt || null, direct: !!s.direct,
}));

async function loadRequests(employeeId, from, to) {
  const [leaves, regs, lates] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { employeeId, fromDate: { lte: to }, toDate: { gte: from } }, orderBy: { createdAt: 'asc' } }),
    prisma.attendanceRegularization.findMany({ where: { employeeId, date: { gte: from, lte: to } }, orderBy: { createdAt: 'asc' } }),
    (prisma.latePermission ? prisma.latePermission.findMany({ where: { employeeId, date: { gte: from, lte: to } }, orderBy: { requestedAt: 'asc' } }) : Promise.resolve([])).catch(() => []),
  ]);
  const ids = [...leaves.map((l) => l.id), ...regs.map((r) => r.id), ...lates.map((l) => l.id)];
  const steps = ids.length
    ? await prisma.approvalStep.findMany({
      where: { recordId: { in: ids }, workflow: { in: ['leave', 'regularization', 'latePermission'] }, level: { not: 'EMPLOYEE' }, status: { in: ['Approved', 'Rejected', 'Pending'] } },
      orderBy: { seq: 'asc' },
    }).catch(() => [])
    : [];
  const stepsOf = (workflow, id) => chainOf(steps.filter((s) => s.workflow === workflow && s.recordId === id));
  const halfOf = (l) => require('./leaveText').halfOf(l) || null;
  return {
    leaves: leaves.map((l) => {
      const chain = stepsOf('leave', l.id);
      return {
        id: l.id, type: l.type, from: String(l.fromDate).slice(0, 10), to: String(l.toDate).slice(0, 10), days: l.days, half: halfOf(l),
        status: l.status, reason: l.reason || null, appliedAt: l.createdAt, decidedBy: l.decidedBy || null, decidedAt: l.decidedAt || null,
        note: l.status === 'Rejected' ? (l.rejectReason || null) : (l.approvalReason || null),
        cancelledAt: l.cancelledAt || null, cancelledBy: l.cancelledBy || null, cancelReason: l.cancelReason || null,
        waitingFor: chain.filter((c) => c.status === 'Pending').map((c) => c.who).filter(Boolean).join(' / ') || null,
        chain,
      };
    }),
    regs: regs.map((r) => {
      const chain = stepsOf('regularization', r.id);
      const last = [...chain].reverse().find((c) => c.status === 'Approved' || c.status === 'Rejected');
      return {
        id: r.id, date: r.date, requestedCheckIn: r.requestedCheckIn || null, requestedCheckOut: r.requestedCheckOut || null, reason: r.reason || null,
        status: r.status, appliedAt: r.createdAt, decidedAt: r.decidedAt || null, decidedBy: last ? last.who : null, chain,
      };
    }),
    lates: lates.map((l) => ({
      id: l.id, date: l.date, kind: l.kind || 'Advance', expectedTime: l.expectedTime || null, reason: l.reason || null, note: l.note || null, status: l.status,
      appliedAt: l.requestedAt, appliedBy: l.appliedBy || null, decidedBy: l.decidedBy || null, decidedAt: l.decidedAt || null, decisionNote: l.decisionNote || null,
      chain: stepsOf('latePermission', l.id),
    })),
  };
}

// ---- One date, as the screen shows it ----------------------------------------------------------------------------
function dayOf(row, p, ctx, req) {
  const leaves = req.leaves.filter((l) => l.from <= row.date && l.to >= row.date);
  return {
    date: row.date,
    weekday: weekdayOf(row.date),
    lop: p ? p.lop : 0,
    status: row.status,
    colour: row.colour || '',
    attendance: row.reason || row.note || row.status,
    checkIn: row.checkIn || null,
    checkOut: row.checkOut || null,
    hours: row.hours != null ? row.hours : null,
    source: row.howText || '',
    punches: (row.punchList || []).map((x) => ({ time: x.time, direction: x.direction, source: x.sourceLabel, usedAs: x.usedAs || '' })),
    leaveType: row.leaveType || null,
    reasons: p ? reasonsOf(row, p, ctx) : [],
    leave: leaves,
    regularization: req.regs.filter((r) => r.date === row.date),
    late: req.lates.filter((l) => l.date === row.date),
  };
}

// ---- The whole breakdown for payroll records -----------------------------------------------------------------------
// entry: an EmployeePayrollRun row INCLUDING `employee`, or anything shaped like one ({ id|null, employeeId, employee, month,
// daysLop, daysPresent, workingDays, attendanceSource, ... } - e.g. a payslip of a month without per-employee records).
// desk: true = the payroll desk (may see who edited / the reason HR typed); false = the employee on their own payslip.
async function forEntry(entry, { desk = true } = {}) {
  const month = entry.month;
  const emp = entry.employee;
  const policy = await E.getPolicy();
  const settings = await PC.getSettings();
  const cycle = PC.cycleOf(month, settings.cycle);
  const rule = PC.absentRuleFor(month, settings.absent);
  const leavers = await E.leaversIn([emp], cycle);
  const { days } = await D.loadDays(prisma, { employees: [emp], from: cycle.from, to: cycle.to, cfg: policy, lastDayOf: leavers.size ? leavers : null });
  const rows = days(emp);
  const workingDays = E.payrollWorkingDays(month, policy, cycle);
  const unRule = PC.unapprovedRuleFor(month, settings.unapproved);
  const policy27 = await P27.appliesMonth(month);
  const carryRule = policy27 ? { active: false } : PC.carryRuleFor(month, settings.carry);
  const at = policy27 ? (await P27.ledgers([emp.id], month)).get(emp.id).months.get(month) : null;
  // the saved (carry-forward) leave days brought into this pay period: worked out for the screen whether or not pay uses them yet
  const carryInfo = (await LC.carryIn([emp], month, policy, settings)).get(emp.id) || { saved: 0, months: [] };
  const awlCtx = (rule.active || unRule.active || policy27) ? await E.awlContext([emp], cycle) : null;
  const joinedOn = emp.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().slice(0, 10) : null;
  const ctx = { policy, workingDays, rule, awlCtx, employeeId: emp.id, joinedOn, lateRule: PC.lateRuleFor(month, settings.late), unRule, carryRule, carryIn: carryInfo.saved, rejectedSet: awlCtx ? (awlCtx.rejected.get(emp.id) || null) : null, policy27, opening: at ? at.before : null };
  const x = explainRows(rows, ctx);
  ctx.freeLate = x.freeLate; ctx.paidLeave = x.paidLeave;
  const req = await loadRequests(emp.id, cycle.from, cycle.to);

  // Joined inside the pay period (founder 2026-11-27): the days before joining are not LOP on the screen. Every LOP number below is
  // shown without them; nothing stored changes, and the comparison stored <-> attendance is still made on the full numbers.
  const gaps = (await D.rejoinGapsFor(prisma, [emp.id])).get(emp.id) || [];
  const join = JD.splitOf({ workingDays: Number(entry.workingDays) || workingDays, daysLop: r2(entry.daysLop), dateOfJoining: emp.dateOfJoining, gaps, leftOn: leavers.get(emp.id) || null }, cycle, policy, workingDays);
  const off = join ? join.beforeDays : 0;
  const less = (v) => r2(Math.max(0, Number(v) - off));

  const counted = [];
  const notCounted = [];
  let weeklyOffs = 0;
  // For somebody holding saved days, each date not counted says whether one was used and how many are left after it (2026-12-11)
  const showCarry = carryRule.active && Number(carryInfo.saved) > 0;
  let carryLeft = r2(carryInfo.saved);
  // which dates used the month's free day ("current") and which a saved day, for the whole pay period (founder 2026-12-12)
  const short = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const leaveUse = [];
  rows.forEach((row) => {
    const p = x.byDate.get(row.date);
    if (!p || (join && (row.date < join.joinedOn || (join.leftOn && row.date > join.leftOn)))) return;
    if (p.leaveFree > 0) leaveUse.push({ date: row.date, label: short(row.date), kind: 'current', days: r2(p.leaveFree) });
    if (p.carryUsed > 0) leaveUse.push({ date: row.date, label: short(row.date), kind: 'saved', days: r2(p.carryUsed) });
  });
  ctx.leaveUse = leaveUse;
  ctx.carryApplied = carryRule.active;
  ctx.savedMonths = carryInfo.months.filter((m) => m.saved > 0).map((m) => m.label).join(', ');
  rows.forEach((row) => {
    const p = x.byDate.get(row.date) || null;
    const carryUsed = r2(p ? p.carryUsed || 0 : 0);
    carryLeft = r2(Math.max(0, carryLeft - carryUsed));
    // before joining: said once, in its own line (for somebody who came back these days read 'Left' - they are before joining too)
    if (join && p && (row.date < join.joinedOn || (join.leftOn && row.date > join.leftOn))) return;
    const leaveUsed = p && (p.leaveFree > 0 || p.carryUsed > 0) ? { current: r2(p.leaveFree), saved: carryUsed } : null;
    if (p && p.lop > 0) { const d = dayOf(row, p, ctx, req); if (leaveUsed) d.leaveUsed = leaveUsed; counted.push(d); return; }
    if (row.status === 'Weekly Off' && !row.sandwich) { weeklyOffs += 1; return; }
    const notes = notCountedNotes(row, p, ctx);
    if (notes.length) { const d = dayOf(row, p, ctx, req); d.notes = notes; if (showCarry) d.carry = { used: carryUsed, left: carryLeft }; if (leaveUsed) d.leaveUsed = leaveUsed; notCounted.push(d); }
  });

  // ---- what is stored, and why it may differ from attendance -------------------------------------------------------
  const stored = r2(entry.daysLop);
  const att = r2(x.total);
  const override = entry.attendanceSource === 'OVERRIDE'
    ? await prisma.payrollAttendance.findUnique({ where: { employeeId_month: { employeeId: emp.id, month } } }).catch(() => null)
    : null;
  const state = entry.id ? await PEdit.readState(entry.id) : null;
  const versions = state && state.versions ? state.versions : [];
  const calculatedLop = versions.length && versions[0].after && versions[0].after.fields && versions[0].after.fields.daysLop != null
    ? r2(versions[0].after.fields.daysLop) : stored;
  const edits = [];
  versions.slice(1).forEach((v) => {
    (v.changes || []).filter((c) => c.field === 'daysLop').forEach((c) => edits.push({
      kind: v.kind, at: v.at, by: desk ? v.byName : null, reason: desk ? (v.reason || null) : null, from: less(c.old), to: less(c.new), change: r2(less(c.new) - less(c.old)),
    }));
  });
  const notes = [];
  if (x.capped > 0) notes.push(`The dates add up to ${x.listed} days, but a pay period cannot lose more than its ${workingDays} payroll days, so the payroll counts ${att}.`);
  // only an imported attendance SUMMARY for this pay period (no day marks): payroll took its payable days (utils/attendanceSummaryDays.js)
  const fromSummary = !override && entry.attendanceSource !== 'OVERRIDE' ? (await SD.forPeople([emp.id], cycle, workingDays)).get(emp.id) || null : null;
  const typedByHand = entry.attendanceSource === 'OVERRIDE' || !!(entry.importNote || entry.importedBreakup) || !!fromSummary;
  let status = 'match';
  if (Math.abs(stored - att) > 0.001) {
    if (override || edits.length || typedByHand) status = 'adjusted';
    else if (entry.id || entry.attendanceSource) status = 'attendance-changed';
    else status = 'unknown';
  }
  if (override) {
    notes.push(`HR entered ${less(override.daysLop)} LOP day(s) for this record by hand instead of working it out from attendance (details under "Changed by hand"). The dates below are what the attendance module shows.`);
    if (override.autoDaysLop != null && Math.abs(r2(override.autoDaysLop) - att) > 0.001) {
      notes.push(`Attendance gave ${less(override.autoDaysLop)} LOP day(s) when HR saved this; it gives ${less(att)} now (a leave decision, a punch upload or a correction since).`);
    }
  }
  if (fromSummary) {
    const lateLeave = fromSummary.leaveAdded > 0 ? ` Leave approved after the sheet was imported adds ${less(fromSummary.leaveAdded)} paid day(s), so the payable days count as ${less(fromSummary.present)}.` : '';
    notes.push(`There are no day-by-day marks for this pay period. The payroll uses the attendance summary imported for ${fromSummary.from} to ${fromSummary.to}: ${fromSummary.payable} payable day(s) of ${workingDays}, so ${less(fromSummary.lop)} LOP day(s).${lateLeave} The dates below are what the attendance module shows day by day (there are none).`);
  } else if (!override && typedByHand) {
    notes.push(entry.importNote
      ? `These LOP days were imported from the team's pay register (${String(entry.importNote).slice(0, 160)}), not worked out from attendance. The dates below are what the attendance module shows.`
      : "These LOP days were typed by HR (or imported from the team's attendance / pay register sheet), not worked out from attendance. The entry on file does not say who or when. The dates below are what the attendance module shows.");
  }
  if (!override && !edits.length && status === 'attendance-changed') {
    notes.push(`The payroll was calculated with ${less(stored)} LOP day(s); attendance gives ${less(att)} now. A leave, correction or biometric upload was probably decided or added after the payroll was calculated, so the dates below are today's picture. Recalculating the month (while it is not submitted) brings the payroll up to date.`);
  }
  if (edits.length && Math.abs(calculatedLop - att) > 0.001) {
    notes.push(`When the payroll was first calculated it had ${less(calculatedLop)} LOP day(s); attendance gives ${less(att)} now.`);
  }
  if (Number(entry.workingDays) && Math.abs(Number(entry.workingDays) - workingDays) > 0.001 && !override) {
    notes.push(`This record has ${entry.workingDays} payroll days, the pay period now has ${workingDays} (the pay-period or week-off policy changed since it was calculated).`);
  }

  return {
    employee: { id: emp.id, name: emp.name, code: emp.employeeCode || null, department: emp.department || null },
    month, monthLabel: monthLabel(month),
    cycle: { from: cycle.from, to: cycle.to, days: cycle.days, rangeText: cycle.rangeText, label: cycle.label },
    record: {
      id: entry.id || null, status: entry.status || null, source: entry.attendanceSource || null,
      workingDays: Number(entry.workingDays) || workingDays, daysPresent: Number(entry.daysPresent) || 0, daysLop: less(stored),
      paidDays: r2(Math.max(0, (Number(entry.workingDays) || workingDays) - stored)),
    },
    join,
    attendanceLop: less(att),
    listedLop: less(x.listed),
    status,
    notes,
    adjustments: {
      override: override ? {
        daysLop: less(override.daysLop), autoDaysLop: override.autoDaysLop != null ? less(override.autoDaysLop) : null,
        by: desk ? override.overriddenByName || null : null, at: override.overriddenAt || null, reason: desk ? override.reason || null : null,
      } : null,
      edits,
      calculatedLop: less(calculatedLop),
    },
    policy: {
      freeLateArrivals: x.freeLate, paidLeaveDays: x.paidLeave, unmarkedDaysUnpaid: policy.unmarkedDaysUnpaid !== false,
      weekendsPaid: !!policy.weekendsPaid, sandwichLeave: policy.sandwichLeave !== false,
      absentWithoutLeave: rule.active ? { days: rule.days, halfDayDays: rule.halfDayDays } : null,
      lateRule: ctx.lateRule.active ? { every: ctx.lateRule.every, days: ctx.lateRule.days } : null,
      unapprovedRule: unRule.active ? { days: unRule.days } : null,
      leaveCarry: carryRule.active,
    },
    terms: join
      ? { ...x.terms, beforeJoining: 0, afterLeaving: join.leftOn ? 0 : [...x.byDate.values()].filter((p) => p.date >= join.joinedOn).reduce((n, p) => n + p.afterExit, 0) }
      : x.terms,
    // CARRY-FORWARD LEAVE: the unused free leave days of the earlier pay periods of this year, and how much pay used
    carry: {
      applied: carryRule.active, saved: carryInfo.saved, months: carryInfo.months, until: await LC.endsOn(month, settings),
      used: carryRule.active ? x.terms.carryCovered : 0, left: r2(carryInfo.saved - (carryRule.active ? x.terms.carryCovered : 0)),
    },
    capped: x.capped,
    // the month's two kinds of paid leave, by name, with the dates that used them
    leaveSummary: x.paidLeave > 0 ? {
      current: { allowed: x.paidLeave, used: r2(leaveUse.filter((u) => u.kind === 'current').reduce((n, u) => n + u.days, 0)), dates: leaveUse.filter((u) => u.kind === 'current').map((u) => ({ date: u.date, days: u.days })) },
      saved: {
        applied: carryRule.active, saved: carryInfo.saved, from: ctx.savedMonths, used: carryRule.active ? x.terms.carryCovered : 0,
        left: r2(carryInfo.saved - (carryRule.active ? x.terms.carryCovered : 0)), dates: leaveUse.filter((u) => u.kind === 'saved').map((u) => ({ date: u.date, days: u.days })),
      },
    } : null,
    dates: counted,
    notCounted,
    weeklyOffs,
  };
}

module.exports = { forEntry, explainRows, loadRequests };

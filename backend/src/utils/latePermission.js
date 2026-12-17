// ---------------------------------------------------------------------------
// LATE COMING (user 2026-10-09 "late permission", 2026-10-10 "late coming, approved by higher roles").
//
// ONE request table (LatePermission) carries both ways of asking:
//   kind 'Advance'  "I will come in late on <day>, by <time>"   (before / on the day)
//   kind 'Explain'  "Tell why I was late"                        (after the person actually came late)
// Both are decided by one person: the TL, or the Super Admin for a TL's own (utils/approvalWorkflow.js WORKFLOWS.latePermission).
//
// WHAT AN APPROVED REQUEST DOES TO A DAY (only the day engine reads this, nothing is stored on attendance rows):
//   * the person stays PRESENT; the day is marked "Late (approved)" - and IT IS STILL A LATE ARRIVAL for the policy (payroll
//     lateArrivals, the late-coming LOP rule, counts on every screen). Founder 2026-12-01: "when it is approved, more than 2 late
//     comings cut one LOP". (Until then an approved one was excused under the 2026-10-05 day rule; payroll, which ran on the old
//     rule, was already counting it.) Arrival after the approved time + the grace gap reads "Late beyond the approved time".
//   * PENDING  = counts as Late, chip "Waiting for approval".
//   * REJECTED = counts as Late, chip "Rejected".
//   * no request = counts as Late, "Not explained".
// This file has no database writes and no dependency on attendanceDays.js (which requires it).
// ---------------------------------------------------------------------------
const { toMinutes } = require('./attendanceMath');

// The short plain list the form offers. `other` needs a note.
const REASONS = [
  { code: 'traffic', label: 'Traffic or road block' },
  { code: 'transport', label: 'Bus, train or vehicle problem' },
  { code: 'health', label: 'Not well / doctor visit' },
  { code: 'family', label: 'Family or home emergency' },
  { code: 'weather', label: 'Rain or bad weather' },
  { code: 'work', label: 'On office work or a client visit' },
  { code: 'power', label: 'Power or internet problem' },
  { code: 'other', label: 'Something else (write it below)' },
];
const REASON_LABEL = Object.fromEntries(REASONS.map((r) => [r.code, r.label]));

const STATE_LABEL = { approved: 'Approved', pending: 'Waiting for approval', rejected: 'Rejected', none: 'Not explained' };
const STATE_KEYS = ['approved', 'pending', 'rejected', 'none'];

const key = (employeeId, date) => `${employeeId}|${date}`;
const pad = (n) => String(n).padStart(2, '0');
const clock = (m) => (m == null ? '' : `${(Math.floor(m / 60) % 24) % 12 === 0 ? 12 : (Math.floor(m / 60) % 24) % 12}:${pad(m % 60)} ${Math.floor(m / 60) % 24 >= 12 ? 'PM' : 'AM'}`);

// EARLY LOGOUT REQUESTS (founder 2026-12-17) live in the same table, kind 'EarlyOut': "Tell why I left early" / "I will leave early".
// Every late-coming reader must leave them out (LATE_ONLY). An approved one is only ON RECORD: the day still reads early logout and
// no pay or attendance rule changes.
const EARLY_KIND = 'EarlyOut';
const LATE_ONLY = { kind: { not: EARLY_KIND } };
const isEarly = (r) => !!r && r.kind === EARLY_KIND;
const wordOf = (r) => (isEarly(r) ? 'Early logout' : 'Late coming');

// The non-cancelled request of each person-day in [from, to], as a Map "employeeId|date" -> row.
// Never throws: a missing table (migration not applied) reads as "no requests".
async function loadKind(prisma, ids, from, to, kindWhere) {
  const map = new Map();
  if (!prisma || !prisma.latePermission || !ids || !ids.length) return map;
  try {
    const rows = await prisma.latePermission.findMany({
      where: { employeeId: { in: ids }, date: { gte: from, lte: to }, status: { not: 'Cancelled' }, ...kindWhere },
      orderBy: { requestedAt: 'asc' },
    });
    rows.forEach((r) => map.set(key(r.employeeId, r.date), r));
  } catch { /* table not there yet */ }
  return map;
}
const loadFor = (prisma, ids, from, to) => loadKind(prisma, ids, from, to, LATE_ONLY);
const loadEarlyFor = (prisma, ids, from, to) => loadKind(prisma, ids, from, to, { kind: EARLY_KIND });

// Mark an early-logout day with the state of its request (display only; nothing is counted differently).
const EARLY_TEXT = { Approved: 'Left early (approved)', Pending: 'Left early - waiting for approval', Rejected: 'Left early - rejected' };
function annotateEarly(row, perm) {
  if (!row || !row.earlyLogout || !row.checkOut) return row;
  if (!perm || !EARLY_TEXT[perm.status]) { row.earlyState = 'none'; return row; }
  row.earlyState = perm.status.toLowerCase();
  row.earlyText = EARLY_TEXT[perm.status];
  row.earlyRequest = { id: perm.id, status: perm.status, reason: perm.reason, expectedTime: perm.expectedTime, decidedBy: perm.decidedBy || null, decisionNote: perm.decisionNote || null };
  return row;
}

// Mark ONE day row (from classifyDay) with the state of its late-coming request. Only a row that is late (came after the
// grace time) is touched. `lateGap` = policyTimes(cfg).lateGap (minutes between the start time and the Late-after time).
function annotate(row, perm, lateGap = 0) {
  if (!row || !row.late || !row.checkIn) return row;
  const arrive = toMinutes(row.checkIn);
  row.lateCame = true;
  if (!perm) { row.lateState = 'none'; row.latePermissionText = ''; return row; }
  const upTo = toMinutes(perm.expectedTime);
  const within = arrive != null && upTo != null && arrive <= upTo + lateGap;
  const lp = {
    id: perm.id, status: perm.status, kind: perm.kind || 'Advance', expectedTime: perm.expectedTime, reason: perm.reason,
    reasonCode: perm.reasonCode || null, decidedBy: perm.decidedBy || null, decisionNote: perm.decisionNote || null, within,
  };
  row.latePermission = lp;
  row.latePermissionId = perm.id;
  if (perm.status === 'Approved') {
    if (!within) {
      lp.beyond = true;
      row.lateState = 'none';
      row.latePermissionText = `Late beyond the approved time (${clock(upTo)})`;
      return row;
    }
    row.lateState = 'approved';
    row.latePermissionText = 'Late (approved)';
    // STILL A LATE ARRIVAL (founder 2026-12-01: even when it is approved, more than 2 late comings cut one LOP). The approval is on
    // record and shown; the day keeps counting for payroll and every screen, whatever day rule applies to it.
    if (row.rule === 'new') row.reason = `${row.reason || `Late — came ${clock(arrive)}`} — late coming approved, still counted`;
    return row;
  }
  if (perm.status === 'Pending') { row.lateState = 'pending'; row.latePermissionText = 'Late - waiting for approval'; return row; }
  if (perm.status === 'Rejected') { row.lateState = 'rejected'; row.latePermissionText = 'Late - rejected'; return row; }
  row.lateState = 'none'; row.latePermissionText = '';
  return row;
}

// Counts of the late arrivals by state, from day rows: { late, approved, pending, rejected, none }.
function stateCounts(rows) {
  const c = { late: 0, approved: 0, pending: 0, rejected: 0, none: 0 };
  (rows || []).forEach((r) => {
    if (!r || !r.lateState) return;
    c.late += 1;
    c[r.lateState] += 1;
  });
  return c;
}
// "Late 5 · Approved 3 · Pending 1 · Not explained 1" (a zero Rejected is left out).
function chipsText(c) {
  if (!c || !c.late) return '';
  const bits = [`Late ${c.late}`, `Approved ${c.approved}`, `Pending ${c.pending}`];
  if (c.rejected) bits.push(`Rejected ${c.rejected}`);
  bits.push(`Not explained ${c.none}`);
  return bits.join(' · ');
}

module.exports = { REASONS, REASON_LABEL, STATE_LABEL, STATE_KEYS, loadFor, loadEarlyFor, annotate, annotateEarly, stateCounts, chipsText, key, clock, EARLY_KIND, LATE_ONLY, isEarly, wordOf };

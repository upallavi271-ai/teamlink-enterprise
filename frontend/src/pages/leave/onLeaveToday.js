// WHO IS ON LEAVE TODAY (founder 2026-12-15: "today leave count is wrong"): approved leave AND leave applied for today that is still
// waiting for approval - the person is away either way. The Dashboard card, the Reports summary and the department list all use this,
// so they cannot disagree. Rejected and cancelled leaves, repeats and people who have left are not counted.
import { employeeStatusMatches, DEFAULT_EMPLOYEE_STATUS } from '../../hrStatus';

export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const who = (r) => r.employeeId || r.employee?.id;
const isWaiting = (r) => r.status === 'Pending' && (!r.pendingState || r.pendingState === 'genuine');

export function onLeaveToday(requests, today = localToday()) {
  const rows = (requests || []).filter((r) => r.fromDate <= today && (r.toDate || r.fromDate) >= today
    && (r.status === 'Approved' || r.status === 'Cancellation Requested' || isWaiting(r))
    && employeeStatusMatches(DEFAULT_EMPLOYEE_STATUS, r.employee?.employmentStatus))
    // approved first, then the ones still to be decided
    .sort((a, b) => Number(a.status === 'Pending') - Number(b.status === 'Pending'));
  const approved = new Set(rows.filter((r) => r.status !== 'Pending').map(who));
  const waiting = new Set(rows.filter((r) => r.status === 'Pending' && !approved.has(who(r))).map(who));
  return { rows, people: approved.size + waiting.size, approved: approved.size, waiting: waiting.size };
}

// "3 approved · 4 waiting" - only said when somebody is still waiting.
export const splitText = (t) => (t.waiting ? `${t.approved} approved · ${t.waiting} waiting` : '');

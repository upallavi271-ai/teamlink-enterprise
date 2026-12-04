// WHO COUNTS ON THE "NOTICE PERIOD" CARDS (founder 2026-12-04: "whoever puts in a resignation, all of them must show in the notice
// period card"). A resignation counts from the day it is submitted, not only after the last approval. This only counts: the person's
// status, the approval chain, payroll, seat and login stay as they are until the resignation is decided.
// One place, so the HRMS dashboard, its list, the Resignation screen and the home dashboard cannot disagree.
const prisma = require('../db');

const WAITING = 'Pending Approval';
const APPROVED = ['Notice Period', 'Accepted'];
// People who have gone: a resignation left open on them is not somebody on notice.
const GONE = ['Relieved', 'Exited', 'Terminated'];

// 'waiting' | 'approved' | '' for one resignation record's status.
const openState = (recordStatus) => (recordStatus === WAITING ? 'waiting' : APPROVED.includes(recordStatus) ? 'approved' : '');

// Map(employeeId -> 'waiting' | 'approved') for everybody with a resignation that is still open.
async function openResignations() {
  const rows = await prisma.employeeRecord.findMany({
    where: { type: 'RESIGNATION', status: { in: [WAITING, ...APPROVED] } },
    select: { employeeId: true, status: true },
    orderBy: { createdAt: 'asc' },
  });
  return new Map(rows.map((r) => [r.employeeId, openState(r.status)]));
}

// e = { employmentStatus, openResignation }
function onNotice(e) {
  if (e.employmentStatus === 'Notice Period') return true;
  return !!e.openResignation && !GONE.includes(e.employmentStatus) && e.employmentStatus !== 'Exit Process';
}

// How many people are on notice among resignation records that carry their employee's status.
function countOnNotice(records) {
  return new Set(records
    .filter((r) => openState(r.status) && onNotice({ employmentStatus: r.employee?.employmentStatus, openResignation: openState(r.status) }))
    .map((r) => r.employeeId)).size;
}

// The same rule as database filters, for lists read page by page. openIds = [...(await openResignations()).keys()].
const noticeWhere = (openIds) => ({ OR: [{ employmentStatus: 'Notice Period' }, { id: { in: openIds }, employmentStatus: { notIn: [...GONE, 'Exit Process'] } }] });
const activeWhere = (openIds) => ({ employmentStatus: 'Active', id: { notIn: openIds } });

module.exports = { WAITING, APPROVED, GONE, openState, openResignations, onNotice, countOnNotice, noticeWhere, activeWhere };

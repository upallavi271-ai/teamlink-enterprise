// WHO IS ON LEAVE ON A DAY (founder 2026-12-15: "today leave count is wrong" ... "same everywhere").
// Approved leave AND leave applied for that day that is still waiting, not approved only. A waiting one counts
// only when it is genuine (not a repeat, not a leaver's). One row per person, the decided one first.
// The same rule as the Leave screen: frontend/src/pages/leave/onLeaveToday.js.
const prisma = require('../db');
const genuine = require('./leaveGenuine');

const DECIDED = ['Approved', 'Cancellation Requested']; // a cancellation only asked for: the leave still stands

// where = the caller's own filter (scope, ids). Rows come with `employee`.
async function onLeaveRows(day, where = {}) {
  const rows = await prisma.leaveRequest.findMany({
    where: { AND: [where, { status: { in: [...DECIDED, 'Pending'] }, fromDate: { lte: day }, toDate: { gte: day } }] },
    include: { employee: true },
  });
  const setAside = await genuine.classify(rows.filter((r) => r.status === 'Pending'));
  const seen = new Set();
  return rows
    .filter((r) => !setAside.has(r.id) && !genuine.LEFT_STATUSES.includes(r.employee?.employmentStatus))
    .sort((a, b) => (a.status === 'Pending') - (b.status === 'Pending'))
    .filter((r) => !seen.has(r.employeeId) && !!seen.add(r.employeeId));
}

const waitingIn = (rows) => rows.filter((r) => r.status === 'Pending').length;

module.exports = { onLeaveRows, waitingIn };

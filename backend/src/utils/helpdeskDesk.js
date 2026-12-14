// Who a Help Desk ticket may be assigned to, and who gets a new one (founder 2026-12-14):
// active Team Leaders, HR and the HR Team Leader, and the developer team. Nobody else.
const prisma = require('../db');
const { hasLeft } = require('./positions');

const HR_DEPT = /^\s*(hr|human resources?)\s*$/i;
const DEV_DEPT = /^\s*(it|developers?|development|software)\s*$/i;
const TL_ROLE = /^(STL|TL|BDE_TL|TEAM_LEADER)$/i;
const TL_TITLE = /\b(s?tl|team lead(er)?)\b/i;
const DEPT_FIRST = (d) => (HR_DEPT.test(d) ? 0 : DEV_DEPT.test(d) ? 1 : 2);

function groupOf(e) {
  const isTL = TL_ROLE.test(e.user?.role || '') || TL_ROLE.test(e.user?.hrmsRole || '') || TL_TITLE.test(e.designation || '');
  if (HR_DEPT.test(e.department || '')) return isTL ? 'HR TL' : 'HR';
  if (DEV_DEPT.test(e.department || '')) return 'Developer';
  return isTL ? 'TL' : null;
}

// Still working here, with a login that is on (a ticket nobody can open helps no one).
async function assignees() {
  const rows = await prisma.employee.findMany({
    where: { user: { is: { status: 'Active' } } },
    select: { id: true, name: true, department: true, designation: true, employmentStatus: true, user: { select: { role: true, hrmsRole: true } } },
  });
  return rows
    .filter((e) => !hasLeft(e.employmentStatus))
    .map((e) => ({ id: e.id, name: e.name, department: e.department || 'No department', group: groupOf(e) }))
    .filter((e) => e.group)
    .sort((a, b) => DEPT_FIRST(a.department) - DEPT_FIRST(b.department)
      || a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
}

async function mayBeAssigned(employeeId) {
  return (await assignees()).some((a) => a.id === employeeId);
}

// A new ticket with nobody chosen goes to HR; the HR Team Leader only when there is no HR person
// (or HR raised it). Two or more: the one with the fewest open tickets.
async function defaultAssignee(raiserId) {
  const pool = (await assignees()).filter((a) => a.id !== raiserId);
  let pick = pool.filter((a) => a.group === 'HR');
  if (!pick.length) pick = pool.filter((a) => a.group === 'HR TL');
  if (!pick.length) return null;
  if (pick.length === 1) return pick[0].id;
  const open = await prisma.employeeRecord.findMany({
    where: { type: 'HELPDESK', status: { notIn: ['Resolved', 'Closed'] }, assignedTo: { in: pick.map((a) => a.id) } },
    select: { assignedTo: true },
  });
  const load = (id) => open.filter((t) => t.assignedTo === id).length;
  return pick.sort((a, b) => load(a.id) - load(b.id))[0].id;
}

module.exports = { assignees, mayBeAssigned, defaultAssignee };

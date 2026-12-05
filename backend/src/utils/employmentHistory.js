// EMPLOYMENT HISTORY (HRMS-DOC-01 section 6, 2026-12-05): how the person joined and every designation / department change since.
// Read from the field-level audit trail, so nothing new is typed and earlier rows are never overwritten. The date of a change is the
// day it was recorded in TeamLink. Pay is never part of it.
const prisma = require('../db');

const LABELS = { designation: 'Designation change', department: 'Department change' };
const day = (d) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
const text = (v) => String(v == null ? '' : v).trim();

async function historyOf(employee) {
  const [rows, docs] = await Promise.all([
    prisma.auditLog.findMany({
      where: { entity: 'Employee', entityId: employee.id, field: { in: Object.keys(LABELS) } },
      orderBy: { createdAt: 'asc' },
      select: { field: true, fromValue: true, toValue: true, createdAt: true, actorName: true, approvedByName: true, approvalStatus: true, reason: true, user: { select: { name: true } } },
    }),
    prisma.employeeDocument.findMany({ where: { employeeId: employee.id, docType: { in: ['Offer Letter', 'TL Appointment Letter'] } }, select: { docType: true } }),
  ]);
  const onFile = new Set(docs.map((d) => d.docType));
  const applied = rows.filter((r) => !['Pending', 'Rejected'].includes(r.approvalStatus) && text(r.fromValue) !== text(r.toValue));
  const first = (field) => applied.find((r) => r.field === field && text(r.fromValue));
  const joining = {
    date: day(employee.dateOfJoining),
    designation: text(employee.joiningDesignation) || text(first('designation') && first('designation').fromValue) || text(employee.designation),
    department: text(first('department') && first('department').fromValue) || text(employee.department),
  };
  const changes = applied.map((r) => ({
    date: day(r.createdAt),
    type: LABELS[r.field],
    from: text(r.fromValue),
    to: text(r.toValue),
    by: r.approvedByName || r.actorName || (r.user && r.user.name) || '',
    reason: text(r.reason),
    letter: r.field === 'designation' && /\b(tl|team lead(er)?)\b/i.test(text(r.toValue)) && onFile.has('TL Appointment Letter') ? 'TL Appointment Letter' : '',
  }));
  const designationChanges = changes.filter((c) => c.type === LABELS.designation);
  return {
    joining: { ...joining, letter: onFile.has('Offer Letter') ? 'Offer Letter' : '' },
    current: { designation: text(employee.designation), department: text(employee.department), status: text(employee.employmentStatus) },
    lastDesignationChange: designationChanges.length ? designationChanges[designationChanges.length - 1].date : null,
    changes,
  };
}

module.exports = { historyOf };

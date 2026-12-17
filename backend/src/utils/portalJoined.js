// JOINED THIS MONTH, FOR THE JOB PORTAL'S RECRUITERS PAGE (2026-12-17: "ee month antha mandi join ayyaru ani kanipinchali").
// Who joined in the month, and the recruiter each joining is credited to: the same rule the ATS uses (recruiterJoinings.creditedJoinings),
// so the portal's number matches the ATS. Read-only.
const prisma = require('../db');

async function joinedThisMonth(month) {
  const RJ = require('./recruiterJoinings'); // eslint-disable-line global-require
  const m = RJ.isMonth(month) ? month : RJ.thisMonth();
  const out = await RJ.creditedJoinings({ id: 'job-portal' }, { month: m, level: 'sa' });
  const ids = [...new Set(out.list.map((x) => x.creditedTo.employeeId).filter(Boolean))];
  const staff = ids.length ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, user: { select: { email: true } } } }) : [];
  // Both addresses: the portal's recruiter row may carry either the work e-mail or the sign-in e-mail.
  const emails = new Map(staff.map((e) => [e.id, [e.user && e.user.email, e.email].filter(Boolean).map((s) => String(s).trim().toLowerCase())]));
  return {
    month: m,
    label: RJ.monthLabel(m),
    total: out.count,
    people: out.list.map((x) => ({
      candidate: x.candidate, job: x.job, client: x.client, joiningDate: x.joiningDate,
      recruiter: x.creditedTo.name || null, department: x.creditedTo.department || null,
      emails: emails.get(x.creditedTo.employeeId) || [],
    })),
  };
}

module.exports = { joinedThisMonth };

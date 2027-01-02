// A candidate applied on the Job Portal: the requirement's recruiter and TL get a MAIL saying who applied for what (2027-01-02), beside the bell.
// Only for people who applied themselves - never for a response read from a job-board mailbox or an import (the founder's rule for those).
const base = () => String(process.env.APP_BASE_URL || '').replace(/\/+$/, '');

async function mailApplied({ candidate, requirement, applicationId }, deps = {}) {
  const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
  const send = deps.send || ((to, subject, text) => require('./messaging').send('Email', { to, subject, text, fromName: '' })); // eslint-disable-line global-require
  const ids = [...new Set([requirement.recruiterId, requirement.tlId].filter(Boolean))];
  if (!ids.length) return { sent: 0, reason: 'the requirement has no recruiter or TL' };
  const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'Active' }, select: { email: true, name: true } });
  const subject = `New application: ${candidate.name} - ${requirement.title}`;
  let sent = 0;
  for (const u of users.filter((x) => x.email)) { // eslint-disable-line no-restricted-syntax
    const text = [`Hi ${u.name || ''},`, '', `${candidate.name} applied on the Job Portal for ${requirement.title}.`, '',
      candidate.phone ? `Phone: ${candidate.phone}` : null, candidate.email ? `Email: ${candidate.email}` : null,
      base() ? `\nOpen: ${base()}/candidates/${candidate.id}` : null, '', '- TeamLink'].filter((l) => l !== null).join('\n');
    const r = await send(u.email, subject, text); // eslint-disable-line no-await-in-loop
    if (r && r.ok !== false) sent += 1; else console.error(`[job-portal] apply mail not sent for ${applicationId}: ${(r && r.error) || 'no answer'}`);
  }
  return { sent };
}

module.exports = { mailApplied };

// ---------------------------------------------------------------------------
// A NEW APPLICATION THAT NAMES NO RECRUITER takes the recruiter who already holds the candidate (founder 2026-12-02: "arjun sagar - sai kumar
// dhi, kaani ee excel lo dhatri ani vundhi. ilaa chaala repeat avuthunnai"). An import or "Send to ATS" that names nobody made the person
// show under the requirement's seat (another recruiter) on every list and export.
//
// Only when the candidate's other applications are held by exactly ONE recruiter who is still active. Several holders, or none: nothing
// is set (the screens fall back as before). The job-portal screening pool (not yet sent to the ATS) is never touched - that is the open pool.
// Called by the db.js hook before an Application create / createMany; never throws, never blocks a save.
// ---------------------------------------------------------------------------
const PRE = ['TeamLink Job Portal', 'Job Portal', 'HR Sourcing'];

function candidateIdOf(d) {
  if (!d || typeof d !== 'object') return null;
  if (typeof d.candidateId === 'string') return d.candidateId;
  const c = d.candidate && d.candidate.connect;
  return c && typeof c.id === 'string' ? c.id : null;
}
function wantsOwner(d) {
  if (!d || typeof d !== 'object') return false;
  if (d.ownerRecruiterId) return false;
  if (PRE.includes(d.source) && !d.portalImportedAt) return false;
  return !!candidateIdOf(d);
}

async function holderOf(prisma, candidateId) {
  const rows = await prisma.application.findMany({ where: { candidateId, ownerRecruiterId: { not: null } }, select: { ownerRecruiterId: true } });
  const ids = [...new Set(rows.map((r) => r.ownerRecruiterId))];
  if (ids.length !== 1) return null;
  const u = await prisma.user.findUnique({ where: { id: ids[0] }, select: { id: true, status: true } });
  return u && u.status === 'Active' ? u.id : null;
}

async function fill(prisma, params) {
  try {
    if (params.model !== 'Application' || !['create', 'createMany'].includes(params.action)) return;
    const a = params.args || {};
    const list = Array.isArray(a.data) ? a.data : [a.data];
    for (const d of list) {
      if (!wantsOwner(d)) continue; // eslint-disable-line no-continue
      const who = await holderOf(prisma, candidateIdOf(d)); // eslint-disable-line no-await-in-loop
      if (!who) continue; // eslint-disable-line no-continue
      d.ownerRecruiterId = who; // a plain field (no relation), allowed next to candidate: { connect }
    }
  } catch { /* saved as it came */ }
}

module.exports = { fill, holderOf, wantsOwner };

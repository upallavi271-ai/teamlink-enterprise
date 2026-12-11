// ---------------------------------------------------------------------------
// "THIS PERSON IS ALREADY ON THIS JOB" - one place that says WHERE.
//
// Before: a second "Add application" for the same person + job was refused with
// one tiny line ("already in the pipeline") and the search boxes hid the person
// completely, so nobody could tell where the existing application was.
//
// Now every door answers the same way (409, code ALREADY_APPLIED):
//   { error, code, candidate:{id,name}, application:{...}, others:[...] }
// application / others carry ONLY what the caller may see:
//   * job title + code, client name, the step, when it was added  - the job is
//     already visible to the caller (the scope check runs first)
//   * the job's recruiter / TL names and "added by" - only when the application
//     itself is in the caller's scope (a BDE does not see the recruiters' desk)
//   * NEVER phone, email, salary or documents (the BDE privacy rule)
// `others` = the person's applications on OTHER jobs the caller may see (the same
// rule GET /candidates/:id/limited uses: jobs inside requirementWhere).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { stageLabelFor, stepShown, isPreAtsApplication, HR_SOURCING_SOURCE } = require('./atsVocab');
const { requirementWhere, applicationInScope } = require('./scope');

const ADDED_STATES = {
  REJECTED: 'Rejected',
  HOLD: 'On hold',
  JOINED: 'Joined',
  HIRED: 'Hired',
};

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => { const x = new Date(new Date(d).getTime() + 330 * 60000); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };

function stateOf(app, requirement) {
  if (ADDED_STATES[app.stage]) return ADDED_STATES[app.stage];
  if (requirement && requirement.status === 'CLOSED') return 'Job closed';
  if (requirement && requirement.status === 'ON_HOLD') return 'Job paused';
  return 'Active';
}

// The row the screens show. `full` = the caller may see the desk details too.
function shape(app, requirement, { full, addedBy, ownerName = null }) {
  const internal = !!requirement.internal;
  return {
    id: app.id,
    candidateId: app.candidateId,
    requirementId: requirement.id,
    requirementTitle: requirement.title,
    requirementCode: requirement.reqCode || null,
    clientName: internal ? 'TeamLink Internal' : (requirement.client && requirement.client.name) || null,
    stage: app.stage,
    step: stepShown(app, stageLabelFor(app.stage, { internal })), // a person who joined and then left reads Dropped
    status: stateOf(app, requirement),
    addedOn: app.createdAt,
    addedOnText: ymd(app.createdAt),
    ...(full ? {
      addedBy: addedBy || null,
      // the profile's own recruiter (the application's owner) first - the one the profile page shows - else the job's recruiter (2026-12-01)
      recruiterName: ownerName || (requirement.recruiter && requirement.recruiter.name) || null,
      tlName: requirement.tl || null,
    } : {}),
    // One screen opens it for everyone: the candidate's page on that application (a BDE gets the limited card there).
    link: `/candidates/${app.candidateId}?application=${app.id}`,
  };
}

const APP_INCLUDE = { requirement: { include: { client: { select: { id: true, name: true } }, recruiter: { select: { id: true, name: true } } } } };

async function firstActor(applicationId) {
  const ev = await prisma.applicationStageEvent.findFirst({ where: { applicationId, fromStage: null }, orderBy: { createdAt: 'asc' }, select: { actorName: true } });
  return ev ? ev.actorName : null;
}

// The person's applications on OTHER jobs that the caller may see.
async function otherApplications(user, candidateId, excludeRequirementId) {
  const seeIds = new Set((await prisma.requirement.findMany({ where: requirementWhere(user), select: { id: true } })).map((r) => r.id));
  const rows = await prisma.application.findMany({
    where: { candidateId, ...(excludeRequirementId ? { requirementId: { not: excludeRequirementId } } : {}) },
    include: APP_INCLUDE,
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
  return rows.filter((a) => a.requirement && seeIds.has(a.requirement.id)).map((a) => shape(a, a.requirement, { full: false }));
}

// The existing application of this pair, shaped for this caller (null when none).
async function existingFor(user, candidateId, requirementId) {
  const app = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId, requirementId } }, include: APP_INCLUDE });
  if (!app) return null;
  let full = false;
  try { full = !!applicationInScope(user, app); } catch { full = false; }
  const owner = full && app.ownerRecruiterId ? await prisma.user.findUnique({ where: { id: app.ownerRecruiterId }, select: { name: true } }).catch(() => null) : null;
  return shape(app, app.requirement, { full, addedBy: full ? await firstActor(app.id) : null, ownerName: owner ? owner.name : null });
}

// STILL ONLY ON THE JOB PORTAL (founder 2026-12-11, GADAMROHITH KUMAR: "he was not at that application, even though it was showing like
// that"). A person who applied on the Job Portal has an application row, but nobody sees it in the ATS lists until it is sent to the ATS.
// Such a row must not stop a recruiter with "Already on this requirement": adding the person brings that row into the ATS instead.
// Not for our own openings (HR's screening), a rejected / held one, or one that another recruiter holds (theirs stays theirs).
const PORTAL_STEPS = ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW'];
function waitsOnPortal(app, user) {
  if (!isPreAtsApplication(app) || app.source === HR_SOURCING_SOURCE || !PORTAL_STEPS.includes(app.stage)) return false;
  if (app.requirement && app.requirement.internal) return false;
  return !(user && user.atsRole === 'RECRUITER' && app.ownerRecruiterId && app.ownerRecruiterId !== user.id);
}
async function portalWaiting(user, candidateId, requirementId) {
  const app = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId, requirementId } }, include: { requirement: { select: { internal: true } } } });
  return app && waitsOnPortal(app, user) ? app : null;
}

// The 409 body. `candidate` = { id, name }.
async function alreadyAppliedBody(user, candidate, requirement, existing) {
  // THE RECRUITER WHO HAD THEM LEFT (founder 2026-11-04): hand the application over first (utils/leaverHandover.js) - to the
  // recruiter on the job who follows the person up now - so the answer names who has them NOW, and may be "it is yours".
  let leftName = null;
  try {
    const raw = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId: requirement.id } }, select: { id: true, ownerRecruiterId: true } });
    if (raw && raw.ownerRecruiterId) {
      const HO = require('./leaverHandover'); // eslint-disable-line global-require
      const gone = await HO.leaverIds();
      if (gone.has(raw.ownerRecruiterId) && (await HO.run({ applicationIds: [raw.id] })).moved) { leftName = gone.get(raw.ownerRecruiterId); existing = null; } // eslint-disable-line no-param-reassign
    }
  } catch { /* the answer below still holds */ }
  if (await portalWaiting(user, candidate.id, requirement.id)) return null; // not in the ATS yet: adding brings it in
  const owner = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId: requirement.id } }, select: { ownerRecruiterId: true } }).catch(() => null);
  const yours = !!(owner && user && owner.ownerRecruiterId === user.id);
  const application = existing || await existingFor(user, candidate.id, requirement.id);
  if (!application) return null;
  const others = await otherApplications(user, candidate.id, requirement.id);
  const where = [application.requirementTitle, application.clientName].filter(Boolean).join(' at ');
  const by = application.addedBy ? ` by ${application.addedBy}` : '';
  let already = `${candidate.name} is already on ${where}: step ${application.step}, added ${application.addedOnText}${by}.`;
  // NISH (IT staffing, founder 2026-11-26: "aa req ki, aa candidate already vuntey - this profile is with (recruiter name) ilaa raavali"): say
  // WHOSE it is - the recruiter of that application (its owner), else the job's recruiter, else who added it. TeamLink: the sentence above.
  // TEAMLINK TOO (founder 2026-12-01: "ee profile dhatri daggara vundhi, kaani verey sumanth aney recruiter add chesthuntey, janathri daggara
  // vundhi ani vasthundhi"): "added by" named who FIRST added it, read as whose it is. The sentence now says whose it is now (the
  // application's owner), and who added it stays as its own words.
  let withName = null;
  {
    const own = owner && owner.ownerRecruiterId ? await prisma.user.findUnique({ where: { id: owner.ownerRecruiterId }, select: { name: true } }).catch(() => null) : null;
    withName = (own && own.name) || application.recruiterName || application.addedBy || null;
    if (withName) already = `This profile is with ${withName}: ${candidate.name} is already on ${where} (step ${application.step}, added ${application.addedOnText}${application.addedBy && application.addedBy !== withName ? ` by ${application.addedBy}` : ''}).`;
  }
  return {
    ...(withName ? { withRecruiter: withName } : {}),
    error: yours ? `${already} ${leftName ? `${leftName} had them and has left, so they are yours now` : 'They are yours'}: open the profile and carry on.` : already,
    code: 'ALREADY_APPLIED',
    yours,
    handedFrom: leftName,
    candidate: { id: candidate.id, name: candidate.name },
    application,
    others,
  };
}

module.exports = { alreadyAppliedBody, existingFor, otherApplications, shape, portalWaiting, waitsOnPortal, dayText: ymd };

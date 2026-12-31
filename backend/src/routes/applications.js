const express = require('express');
const prisma = require('../db');
const { stampFor } = require('../utils/positions');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
// The pipeline's workflow-action guard. Stage ownership is part of THE
// permission engine now, not a role list in this file.
const { canMoveToStage } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const { computeMatch } = require('../utils/matching');
const { stageLabel, STAGE_OWNER_ACTION } = require('../utils/atsVocab');
const { applicationWhere, atsScopeOf: scopeOf, CLIENT_SHARED_STAGES } = require('../utils/scope');
const { raiseAutoFollowUp } = require('../utils/followups');
const { groupLabelOfStage } = require('../utils/pipelineView');
const { recordStageCommunications } = require('../utils/candidateComms');
// Hiring Type, the invoice-on-joining path and the internal-hire path all live
// in ONE place so the pipeline and the Joining workspace cannot drift apart.
const {
  hiringTypeOf, onApplicationJoined, stageAllowedForHiringType, feeOverrideFor,
} = require('../utils/joining');
const { REJECTED_BY, REJECTED_BY_LABEL, stageMoveProblem } = require('../utils/atsVocab');
// §12 stage chain + §32 who hears about a move (utils/stageEvents.js).
const { stageGlobal, stepFree } = require('../utils/permissions');
const { applicationInScope, OUT_OF_SCOPE } = require('../utils/scope');
const { stageMoveAudience, stageMoveNotice } = require('../utils/stageEvents');
const { hasPersonQuery, attributedApplications } = require('../utils/workers');
// THE ACTUAL WORKFLOW (2026-09-29): Job Portal screening before the ATS, and
// the internal chain's Dept Head / TL approval.
const {
  isPreAtsApplication, HR_SOURCING_SOURCE, STAGE_PHASE, stageLabelFor,
} = require('../utils/atsVocab');
const { stageRoleOf } = require('../utils/permissions');

// The moves an application may make while it is still in the Job Portal
// screening (portal / HR-sourced and not yet Sent to ATS): the screening steps
// themselves, or out of the process (Hold / Reject).
const PRE_ATS_MOVES = ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED',
  'RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'HOLD', 'REJECTED'];
// Who approves an INTERNAL candidate out of TL Review: the Dept Head / TL.
const DEPT_HEAD_ROLES = ['TL', 'STL'];

const router = express.Router();
router.use(requireAuth);
// The whole router belongs to ATS: a login without ATS access, or without
// view permission on this module, is refused at the door rather than handed
// an empty list.
router.use(requireProduct('ats'));
router.use(requirePerm('ats', 'candidates', 'Applications', 'view'));

// Who is allowed to move an application INTO each stage. Admins/Super Admins always allowed.
// The three AI_INTERVIEW_* stages sit between NEW and RECRUITER_REVIEW: a
// recruiter flags that an AI screening interview is needed, schedules it, then
// records it as completed before the human review starts.
// The 20 keys and their order match STAGE_CODES + EXTRA_STAGE_CODES in
// backend/src/utils/atsVocab.js. Labels are never derived from these codes.
// STAGE_OWNERS MOVED to backend/src/utils/permissions.js.
//
// It was a SECOND permission system: a role list, inside a route handler,
// deciding who may act — exactly what this app does not do anywhere else.
// It is now part of the engine (permissions.js STAGE_OWNERS /
// STAGE_WORKFLOW_ACTIONS / canMoveToStage), resolved against the ATS
// PRODUCT ROLE like every other ATS decision, and the frontend reads the
// resolved form of it from /auth/me instead of re-deciding it.

router.get('/', async (req, res) => {
  // STEP 6 OF THE ENGINE — DATA SCOPE. This list had the module guard above
  // but no scope fragment, so it answered every signed-in login with the whole
  // pipeline: a Candidate calling GET /api/applications got all nineteen
  // applications, other people's names included, while GET /api/candidates
  // correctly returned only their own. Same helper every other list spreads.
  const where = { ...applicationWhere(req.user) };
  // Reaching a client's requirement is not enough for a CLIENT login: the
  // profile must actually have been SHARED with them. Same second gate
  // routes/candidates.js applies — without it a client sees everyone a
  // recruiter is still screening for their role.
  const scope = scopeOf(req.user);
  if (scope.role === 'CLIENT' || scope.atsRole === 'CLIENT') {
    where.stage = { in: CLIENT_SHARED_STAGES };
  }
  if (req.query.requirementId) where.requirementId = req.query.requirementId;
  if (req.query.candidateId) where.candidateId = req.query.candidateId;
  if (req.query.stage && !where.stage) where.stage = req.query.stage;
  // ?stages=A,B — several stages at once (the client dashboard's "awaiting
  // your review"). Only ever narrows: a CLIENT login keeps the shared-stage gate.
  if (req.query.stages) {
    const want = String(req.query.stages).split(',').map((x) => x.trim()).filter(Boolean);
    if (want.length) {
      if (typeof where.stage === 'string') where.stage = want.includes(where.stage) ? where.stage : '__none__';
      else where.stage = { in: where.stage && where.stage.in ? where.stage.in.filter((x) => want.includes(x)) : want };
    }
  }
  // ?recruiter= / ?tl= / ?bde= ("id:<userId>" or "name:<name>") and
  // ?positionCode= — the work attributed to that person or seat
  // (utils/workers.js), former people included.
  if (hasPersonQuery(req.query)) {
    const att = await attributedApplications(req.user, req.query, { scope: applicationWhere(req.user) });
    where.id = { in: [...att.ids] };
  }
  // ?subStatus=<id> — the people whose CURRENT sub-status is this one (Company Setup -> Pipeline & checks; utils/atsFlowConfig.js).
  const isExt = scope.role === 'CLIENT' || scope.atsRole === 'CLIENT' || scope.role === 'CANDIDATE';
  if (req.query.subStatus && !isExt) {
    const ids = await require('../utils/atsFlowConfig').applicationIdsWithSub(String(req.query.subStatus)); // eslint-disable-line global-require
    where.id = where.id && where.id.in ? { in: where.id.in.filter((x) => ids.includes(x)) } : { in: ids };
  }
  // SERVER PAGING. The whole pipeline is 130-190 MB and over a minute, so a
  // call that does not name ONE job or ONE candidate (both naturally small) is
  // paged: { rows, total, page, pageSize, pages }, newest change first, page
  // size 50 (max 200), with only what screens read — the person's id and name
  // and the job's id, title, code and client.
  if (!req.query.requirementId && !req.query.candidateId) {
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || req.query.limit) || 50));
    const total = await prisma.application.count({ where });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, Math.max(1, Number(req.query.page) || 1));
    const rows = await prisma.application.findMany({
      where,
      include: {
        candidate: { select: { id: true, name: true } },
        requirement: {
          select: {
            id: true, title: true, reqCode: true, clientId: true, internal: true, department: true, status: true,
            client: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    if (!isExt) await require('../utils/atsFlowConfig').attachSubStatus(rows); // eslint-disable-line global-require
    return res.json({ rows, total, page, pageSize, pages });
  }
  const applications = await prisma.application.findMany({
    where,
    // recruiter and bde come along because utils/followups.js ownerOf() names
    // the follow-up owner from them — without them every automatic follow-up
    // was raised ownerless.
    include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  if (!isExt) await require('../utils/atsFlowConfig').attachSubStatus(applications); // eslint-disable-line global-require
  res.json(applications);
});

// Adding someone to a pipeline is a recruiting action — the prototype gates it
// on the "candidates: create" permission, so a CLIENT or EMPLOYEE cannot do it.

// PAIR CHECK (before submit): is this person already on this job? Answers
// { exists, application, others, blocked } for the "Add application" dialogs so
// nobody has to click and fail. Same visibility rules as the 409 body.
router.get('/pair-check', async (req, res, next) => {
  try {
    const candidateId = String(req.query.candidateId || '');
    const requirementId = String(req.query.requirementId || '');
    const D = require('../utils/applicationDup'); // eslint-disable-line global-require
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });
    const candidate = await prisma.candidate.findUnique({ where: { id: candidateId }, select: { id: true, name: true, profileStatus: true } });
    if (!candidate) return res.status(404).json({ error: 'Candidate not found' });
    if (!requirementId) return res.json({ exists: false, application: null, others: await D.otherApplications(req.user, candidate.id, null), blocked: null });
    const requirement = await prisma.requirement.findUnique({ where: { id: requirementId } });
    if (!requirement) return res.status(404).json({ error: 'Requirement not found' });
    const reqInScope = await prisma.requirement.count({ where: { AND: [{ id: requirementId }, require('../utils/scope').requirementWhere(req.user)] } }); // eslint-disable-line global-require
    if (!reqInScope) return res.status(403).json(OUT_OF_SCOPE);
    const body = await D.alreadyAppliedBody(req.user, candidate, requirement, null);
    if (body) return res.json({ exists: true, application: body.application, others: body.others, message: body.error, blocked: null });
    // Not on it yet: say now whether the job / person would refuse (closed, paused, Do not use).
    let blocked = null;
    const rcv = parseReceivedDay(req.query.receivedOn);
    const no = await jobRefusalFor(requirement, { receivedDay: rcv && rcv.day ? rcv.day : null });
    if (no) blocked = { code: no.body.code || null, error: no.body.error };
    else if (candidate.profileStatus === require('../utils/rejections').DNU_STATUS) blocked = { code: 'DO_NOT_USE', error: `${candidate.name} is marked "Do not use" and cannot be added to any requirement.` }; // eslint-disable-line global-require
    const waiting = await D.portalWaiting(req.user, candidate.id, requirement.id);
    return res.json({
      exists: false, application: null, others: await D.otherApplications(req.user, candidate.id, requirement.id), blocked,
      ...(waiting ? { fromPortal: { addedOnText: D.dayText(waiting.createdAt) } } : {}),
    });
  } catch (err) { return next(err); }
});

router.post('/', requirePerm('ats', 'candidates', 'Applications', 'create'), async (req, res, next) => {
  try {
  const { candidateId, requirementId } = req.body || {};
  if (!candidateId || !requirementId) return res.status(400).json({ error: 'Pick the person and the requirement first.' });

  // The match score is frozen onto the application at the moment the candidate
  // enters the pipeline — the prototype's addCandidateToRequirement().
  const [candidate, requirement] = await Promise.all([
    prisma.candidate.findUnique({ where: { id: candidateId } }),
    prisma.requirement.findUnique({ where: { id: requirementId } }),
  ]);
  if (!candidate || !requirement) return res.status(404).json({ error: 'Candidate or requirement not found' });
  // Only onto a requirement this login may work (the same rule as the list).
  const reqInScope = await prisma.requirement.count({ where: { AND: [{ id: requirementId }, require('../utils/scope').requirementWhere(req.user)] } });
  if (!reqInScope) return res.status(403).json(OUT_OF_SCOPE);
  // ALREADY THERE -> say WHERE (after the scope check, so a login never learns of jobs it cannot see).
  const dupBody = await require('../utils/applicationDup').alreadyAppliedBody(req.user, candidate, requirement, null); // eslint-disable-line global-require
  if (dupBody) return res.status(409).json(dupBody);
  // NOT FOR THIS CLIENT AGAIN (utils/clientNo.js): said before any other question (fit reason, same-client confirm)
  if (!requirement.internal && requirement.clientId) {
    const CN = require('../utils/clientNo'); // eslint-disable-line global-require
    const no = await CN.blockFor(candidate.id, requirement.clientId);
    if (no) return res.status(409).json({ error: CN.message(no, candidate.name), code: 'NOT_FOR_THIS_CLIENT' });
  }
  // A job that is not live, paused or closed takes no new candidates, and
  // neither does a job of a paused / archived client (jobRefusalFor below).
  // "PROFILE RECEIVED ON" (owner 2026-12-30): on a CLOSED job a person who reached us while it was open can still be recorded, with that day
  const rcv = parseReceivedDay(req.body.receivedOn);
  if (rcv && rcv.error) return res.status(400).json({ error: rcv.error, field: 'receivedOn' });
  const receivedDay = rcv ? rcv.day : null;
  const jobNo = await jobRefusalFor(requirement, { receivedDay });
  if (jobNo) return res.status(jobNo.status).json(jobNo.body);
  // REJECTIONS (spec 2026-10-03 §A, utils/rejections.js). A "Do not use"
  // candidate (approved by the TL) goes into no pipeline, by any button. A
  // RE-CONSIDER (reconsider: true) starts with the earlier rejection as its
  // note, and when THIS client rejected them before it must be confirmed.
  // eslint-disable-next-line global-require
  const rj = require('../utils/rejections');
  if (candidate.profileStatus === rj.DNU_STATUS) {
    return res.status(409).json({ error: `${candidate.name} is marked "Do not use" (approved by the TL) and cannot be added to any requirement.`, code: 'DO_NOT_USE' });
  }
  if (req.body.reconsider === true) {
    const chk = await rj.checkCandidateFor(candidateId, requirement);
    if (chk.sameClient.length && req.body.confirmSameClient !== true) {
      return res.status(409).json({ error: `${chk.warning}. Confirm to re-consider anyway.`, code: 'SAME_CLIENT_REJECTED', warning: chk.warning });
    }
    req.body.comment = rj.reconsiderNote(chk.sameClient[0] || chk.others[0]);
  }
  // B8 OVERRIDE. The Fit the recruiter saw on the lists (resume-aware, the
  // job's own minimum). A person who fails a must-have skill, the minimum
  // Fit, the notice period or the location goes in only WITH a reason — and
  // that is recorded as an override (column + audit row + badge).
  const fit = await fitAtAdd(req.user, candidate, requirement);
  // SAME CLIENT, ANOTHER JOB (utils/sameClientConflict.js): the person is already live with this client -> say why, like a rule miss
  try {
    // NISH (IT staffing): one person on several jobs of the same client, by different recruiters, is normal work - no reason asked
    const clash = require('../utils/atsProfile').itStaffing() ? [] : await require('../utils/sameClientConflict').reasons(candidate.id, requirement); // eslint-disable-line global-require
    if (clash.length) fit.overrideWhy = [...(fit.overrideWhy || []), ...clash];
  } catch { /* the add goes on as before */ }
  let override = null;
  if (fit.overrideWhy.length) {
    const reason = String(req.body.overrideReason || '').trim().slice(0, 300);
    if (reason.length < 5) {
      return res.status(409).json({
        error: `${candidate.name} does not meet this requirement's rules: ${fit.overrideWhy.join('; ')}. To add them anyway, say why.`,
        code: 'NEEDS_OVERRIDE',
        why: fit.overrideWhy,
        fit: fit.match.overall,
        minFit: fit.match.minFit,
        candidateName: candidate.name,
        requirementTitle: requirement.title,
      });
    }
    override = { reason, why: fit.overrideWhy };
  }
  let application;
  try {
    const waiting = await require('../utils/applicationDup').portalWaiting(req.user, candidate.id, requirement.id); // eslint-disable-line global-require
    if (waiting) {
      const dupHold = await portalDupHold(waiting, candidate);
      if (dupHold) return res.status(dupHold.status).json(dupHold.body);
    }
    application = waiting
      ? await takeInFromPortal(req.user, waiting, { candidate, requirement, comment: req.body.comment, override })
      : await addApplication(req.user, {
        candidate, requirement, comment: req.body.comment, fit, override, receivedDay,
      });
  } catch (err) {
    // Two clicks at the same moment: the database's one-per-pair rule stopped the second. Answer it like any duplicate.
    if (err && err.alreadyApplied) {
      const body = await require('../utils/applicationDup').alreadyAppliedBody(req.user, candidate, requirement, null); // eslint-disable-line global-require
      if (body) return res.status(409).json(body);
    }
    throw err;
  }
  // JOINING & DROP: this job has a dropped candidate waiting for a replacement -> offer to link the new person (a bell + the list in the answer).
  let replacementOffer = [];
  try {
    const S = require('../joindrop/schema'); // eslint-disable-line global-require
    if (await S.ensure()) {
      replacementOffer = (await S.rows('SELECT "id","candidateName","droppedOn" FROM "JoiningRecord" WHERE "requirementId" = ? AND "status" = ? AND "replacementDecision" = ? AND COALESCE("replacementStatus", \'\') NOT IN (?, ?)', requirement.id, 'Dropped', 'NEEDED', 'Closed', 'New candidate added'));
      if (replacementOffer.length) {
        await require('../utils/notify').pushNotification({ // eslint-disable-line global-require
          userId: req.user.id,
          title: `Is ${candidate.name} the replacement for ${replacementOffer[0].candidateName}?`,
          message: `${requirement.title} has a candidate who dropped and the client wants a replacement. If ${candidate.name} is the replacement, link them on the Joining and drop screen.\nOpen: /ats/joining?view=joindrop&record=${replacementOffer[0].id}`,
        });
      }
    }
  } catch { /* the offer is a bonus: the candidate is already added */ }
  return res.status(201).json(replacementOffer.length ? { ...application, replacementOffer } : application);
  } catch (err) { return next(err); }
});

// ---------------------------------------------------------------------------
// ADD TO A JOB — shared by POST /applications and the Add Candidate form's
// "Apply to job" (routes/candidates.js), so the two can't drift (e2e gaps 5/6).
//
// jobRefusalFor(requirement) → { status, body } | null
//   * a CLIENT job that is not live yet (Draft / Agreement Check) takes no
//     candidates — it isn't open for work until the agreement is Active
//   * a paused or closed job takes no new candidates (change list §5)
//   * neither does a job of a paused / archived client (§6)
// addApplication(user, { candidate, requirement, comment, from })
//   creates the application at New + its first history row + the audit row.
//   INTERNAL REQUIREMENT → HR SOURCING → JOB PORTAL (the actual workflow): a
//   candidate added to one of TeamLink's own openings lands in the Job Portal
//   screening (source "HR Sourcing", not yet Sent to ATS). `from` (the Add
//   Candidate form) keeps the form's own source for a client job.
// ---------------------------------------------------------------------------
// "Profile received on": 'YYYY-MM-DD' -> { day } | { error } (a day in the future) | null (empty or odd = no date)
function parseReceivedDay(v) {
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number(s.slice(0, 4)) < 2000 || Number.isNaN(new Date(`${s}T09:00:00+05:30`).getTime())) return null;
  if (s > new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)) return { error: 'Profile received on cannot be a future date.' };
  return { day: s };
}

async function jobRefusalFor(requirement, { receivedDay = null } = {}) {
  if (!requirement) return { status: 404, body: { error: 'Requirement not found' } };
  if (!requirement.internal && ['DRAFT', 'AGREEMENT_CHECK'].includes(requirement.status)) {
    return {
      status: 409,
      body: {
        error: requirement.status === 'DRAFT'
          ? 'This requirement is still a draft, so no candidates can be added. Make the requirement live first.'
          : "This requirement is not live yet — it is waiting for the client's agreement (Agreement Check). Candidates can be added once the requirement is live.",
        code: 'JOB_NOT_LIVE',
      },
    };
  }
  if (['ON_HOLD', 'CLOSED'].includes(requirement.status)) {
    // A CLOSED job still takes a person who reached us on a day it was open (utils/reqOpenClose.js has the open days)
    const OC = require('../utils/reqOpenClose'); // eslint-disable-line global-require
    let openThen = false;
    let spans = '';
    if (requirement.status === 'CLOSED' && receivedDay) {
      const h = (await OC.historyOf([requirement])).get(requirement.id);
      openThen = !!h && OC.wasOpenOn(h, receivedDay);
      spans = h ? OC.describeSpells(h) : '';
    }
    if (!openThen) {
      return {
        status: 409,
        body: {
          // eslint-disable-next-line no-nested-ternary
          error: requirement.status === 'ON_HOLD'
            ? 'This requirement is paused, so no new candidates can be added. Resume the requirement first.'
            : (receivedDay
              ? `This requirement was not open on ${OC.showDay(receivedDay)}${spans ? ` (it was open ${spans})` : ''}, so nobody received that day can be added. Pick a day it was open, or reopen the requirement first.`
              : 'This requirement is closed, so no new candidates can be added. If the person reached us while it was open, pick that day in "Profile received on". Or reopen the requirement.'),
          code: requirement.status === 'ON_HOLD' ? 'JOB_PAUSED' : 'JOB_CLOSED',
        },
      };
    }
  }
  if (!requirement.internal) {
    // eslint-disable-next-line global-require
    const paused = await require('../utils/clientLifecycle').newWorkRefusalFor(requirement.clientId, 'new candidates');
    if (paused) return { status: 409, body: paused };
  }
  return null;
}

// B8: the Fit at the moment someone is added — what the lists show (resume
// when on file, the job's minimum, the meaning-based part when it is on).
async function fitAtAdd(user, candidate, requirement) {
  // eslint-disable-next-line global-require
  const rm = require('../utils/resumeMatch');
  const evidence = (await rm.currentResumeEvidence([candidate.id])).get(candidate.id);
  let sim;
  let engine = 'off';
  if (rm.semanticOn()) {
    // eslint-disable-next-line global-require
    const sims = await require('../utils/semanticMatch').similarities(requirement, [candidate], evidence ? new Map([[candidate.id, evidence]]) : new Map(), { user, settings: await rm.loadFitSettings() });
    sim = sims.map.get(candidate.id);
    engine = sims.engine;
  }
  const match = rm.threeNumbers(candidate, requirement, evidence, undefined, sim);
  return {
    match, sim, engine, overrideWhy: (match.notEligibleBecause || []).filter((w) => !/lists no must-have skills/.test(w)),
  };
}

async function addApplication(user, {
  candidate, requirement, comment = null, from = null, fit = null, override = null, owner = undefined, receivedDay = null,
}) {
  // A person recorded on a CLOSED job by the day they reached us (the job was open then): the application carries that day as its added-on date
  const backdated = !!(receivedDay && requirement.status === 'CLOSED');
  const at = backdated && new Date(`${receivedDay}T09:00:00+05:30`).getTime() < Date.now() ? new Date(`${receivedDay}T09:00:00+05:30`) : null;
  // NOT FOR THIS CLIENT AGAIN (utils/clientNo.js): every button that adds a person to a requirement comes through here
  if (requirement && !requirement.internal && requirement.clientId && candidate && candidate.id) {
    const CN = require('../utils/clientNo'); // eslint-disable-line global-require
    const no = await CN.blockFor(candidate.id, requirement.clientId);
    if (no) { const e = new Error(CN.message(no, candidate.name)); e.userFacing = true; e.status = 409; e.code = 'NOT_FOR_THIS_CLIENT'; throw e; }
  }
  // eslint-disable-next-line global-require
  const rm = require('../utils/resumeMatch');
  // B8: the stored number is the same profile reading as before (so no Fit
  // moves while "Match by meaning" is off), plus the meaning-based part when on.
  const fitNow = fit || await fitAtAdd(user, candidate, requirement).catch(() => null);
  const so = rm.semanticOpts(fitNow && fitNow.sim);
  const match = computeMatch(candidate, requirement, so ? { semantic: so } : {});
  const versioned = rm.versionFields();
  const detail = versioned ? JSON.stringify(rm.scoreSnapshot({
    ...match,
    eligible: fitNow ? fitNow.match.eligible : null,
    notEligibleBecause: fitNow ? fitNow.match.notEligibleBecause : [],
    minFit: fitNow ? fitNow.match.minFit : rm.thresholdFor(requirement),
  }, {
    engine: fitNow ? fitNow.engine : 'off',
    // What the Fit lists showed when the person was added (resume-aware).
    listView: fitNow ? { overall: fitNow.match.overall, resumeSource: fitNow.match.resumeSource } : null,
  })) : null;
  const hrSourced = hiringTypeOf(null, requirement) === 'TeamLink Internal Hire';
  // eslint-disable-next-line no-nested-ternary
  const source = hrSourced ? HR_SOURCING_SOURCE : (from ? (candidate.source || null) : 'ATS Match');
  // ONE application per person + job, even on a double click or two people clicking together:
  // the database's unique pair is the last guard; the loser gets err.alreadyApplied (no stage event, no audit row).
  const application = await prisma.application.create({
    data: {
      candidateId: candidate.id,
      requirementId: requirement.id,
      stage: 'NEW',
      ...(at ? { createdAt: at } : {}),
      // a recruiter's own candidate (founder 2026-10-26): only they (and the TL and above) see it.
      // A TEAM LEAD'S OWN CANDIDATE TOO (founder 2026-11-28: "TLs kuda joinings istharu ... vallaki kuda konni joinings vuntai"):
      // a TL / STL who adds a person owns them like a recruiter, so the follow-ups name them and the joining counts for them.
      // `owner` (a move to another requirement): the person stays with whoever owned them; null = the job's default owner.
      ...(owner !== undefined
        ? (owner ? { ownerRecruiterId: owner } : {})
        : (user && ['RECRUITER', 'TL', 'STL'].includes(user.atsRole) ? { ownerRecruiterId: user.id } : {})),
      matchScore: match.overall,
      // B8: the scoring version + explanation + (when ineligible) the override.
      ...(versioned ? {
        matchVersion: match.fitVersion,
        matchDetail: detail,
        ...(override ? {
          overrideReason: override.reason, overrideAt: new Date(), overrideById: user.id, overrideByName: user.name,
        } : {}),
      } : {}),
      resumeScore: candidate.resumeScore ?? null,
      source,
      ...(from ? { firstSource: candidate.firstSource || null, sourceCampaign: candidate.sourceCampaign || null } : {}),
      applicationMethod: (from && from.applicationMethod) || 'Manual',
      aiInterviewStatus: 'Required',
      // Client Placement vs TeamLink Internal Hire, decided once, here, from
      // the requirement it is raised against — and stored, not re-guessed.
      hiringType: hiringTypeOf(null, requirement),
    },
  }).catch((err) => {
    if (err && err.code === 'P2002') { const e = new Error('ALREADY_APPLIED'); e.alreadyApplied = true; throw e; }
    throw err;
  });
  // The first link in the pipeline chain the Candidate Detail screen renders.
  // eslint-disable-next-line no-nested-ternary
  const action = hrSourced ? 'HR sourcing — added to the Job Portal screening' : (from ? 'Application created (manual add)' : 'Added to pipeline');
  await prisma.applicationStageEvent.create({
    data: {
      applicationId: application.id,
      candidateId: candidate.id,
      fromStage: null,
      toStage: 'NEW',
      action,
      // the step time starts now (a person added after the fact is not late from the old day); the day the profile reached us is said in words
      comment: comment || (backdated ? `Profile received on ${receivedDay}. Added after the requirement closed (it was open that day).` : null),
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.atsRole || user.role,
      // THE SEAT, beside the person — so this stays MED-1 work after the
      // person in MED-1 changes. Contributes nothing where no seat is held.
      ...(await stampFor(user, 'actor')),
    },
  });
  await logAudit({
    userId: user.id, action: from ? 'Application created (manual add)' : 'Candidate added to pipeline', entity: 'Application', entityId: application.id, toValue: 'New',
  });
  if (backdated) {
    await logAudit({
      userId: user.id, actorName: user.name, action: 'Added to a closed requirement (it was open on the day the profile was received)', entity: 'Application', entityId: application.id, toValue: receivedDay,
    }).catch(() => {});
  }
  // B8: an override is its own audit row — who, why, and what the person failed.
  if (override) {
    await logAudit({
      userId: user.id,
      actorName: user.name,
      action: 'Added by override',
      entity: 'Application',
      entityId: application.id,
      field: 'fit',
      fieldLabel: `${candidate.name} → ${requirement.title}`,
      fromValue: override.why.join('; '),
      toValue: `Fit ${fitNow ? fitNow.match.overall : match.overall}% (${rm.versionLabel()})`,
      reason: override.reason,
    });
  }
  // SCHEDULED MESSAGES: the "Application received" / "Initial follow-up" triggers (utils/messageSchedules.js, OFF until an Admin switches them on)
  // a record made after the fact (a closed job, by the day the profile was received) tells the candidate nothing
  try { if (!backdated) await require('../utils/messageSchedules').onApplicationCreated(application, user); } catch (err) { console.error('[message-schedules] application:', err && err.message); } // eslint-disable-line global-require, no-console
  return application;
}

// THE PERSON APPLIED ON THE JOB PORTAL AND IS NOT IN THE ATS YET (utils/applicationDup.js portalWaiting): adding them brings that same
// application in, at Verify, like Send to ATS. No second application, and no message to the candidate. The recruiter who adds them owns
// it when nobody does yet.
function portalDupHold(app, candidate) {
  return require('../utils/candidateDupes').gateCheck({ ...app, candidate }, 'TL_REVIEW').catch(() => null); // eslint-disable-line global-require
}
async function takeInFromPortal(user, app, {
  candidate, requirement, comment = null, override = null,
}) {
  const mine = !app.ownerRecruiterId && user && ['RECRUITER', 'TL', 'STL'].includes(user.atsRole);
  const took = await prisma.application.updateMany({
    where: { id: app.id, portalImportedAt: null },
    data: {
      portalImportedAt: new Date(),
      portalImportedBy: user.id,
      stage: 'RECRUITER_REVIEW',
      hiringType: hiringTypeOf(app, requirement),
      firstSource: app.firstSource || app.source,
      ...(mine ? { ownerRecruiterId: user.id } : {}),
      ...(override ? {
        overrideReason: override.reason, overrideAt: new Date(), overrideById: user.id, overrideByName: user.name,
      } : {}),
    },
  });
  if (!took.count) { const e = new Error('ALREADY_APPLIED'); e.alreadyApplied = true; throw e; } // two clicks together: the first one won
  await prisma.applicationStageEvent.create({
    data: {
      applicationId: app.id,
      candidateId: candidate.id,
      fromStage: app.stage,
      toStage: 'RECRUITER_REVIEW',
      action: 'Sent to ATS — Recruiter Review',
      comment: comment || 'Applied on the Job Portal; added to the requirement here.',
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.atsRole || user.role,
      ...(await stampFor(user, 'actor')),
    },
  });
  await logAudit({
    userId: user.id, action: 'Job Portal application sent to ATS', entity: 'Application', entityId: app.id, fromValue: 'Job Portal screening', toValue: 'Recruiter Review', reason: override ? override.reason : null,
  });
  if (override) {
    await logAudit({
      userId: user.id, actorName: user.name, action: 'Added by override', entity: 'Application', entityId: app.id, field: 'fit', fieldLabel: `${candidate.name} → ${requirement.title}`, fromValue: override.why.join('; '), reason: override.reason,
    });
  }
  return prisma.application.findUnique({ where: { id: app.id } });
}

// ---------------------------------------------------------------------------
// THE stage move. Extracted from the PATCH handler so that the route and the
// AI assistant's confirmed "move this candidate on" action run the SAME code:
// one permission check, one pipeline-ownership check, one set of side effects
// (stage event, candidate communications, audit row, notifications). There is
// no second stage-move implementation anywhere in this app.
//
// Returns { status, body } rather than writing to a response, because one of
// its two callers is not an HTTP handler.
// ---------------------------------------------------------------------------
// opts (server callers only, never the request body):
//   sendBackFrom  ATS layout v3 "Send back" by the BDE (routes/candidatesBoard.js):
//                 a move BACK into TL check that the BDE does not own. The
//                 product permission is still checked; the move is allowed
//                 only from the stages listed here.
//   viaFlow       the Offers / Joining flows: may set Offer, Offer accepted,
//                 Joined, Hired (refused to everyone else but Admins).
//   skipNotice    the caller tells the same people itself (interview booking).
async function applyStageMove(user, applicationId, body = {}, opts = {}) {
  const { stage, interviewAt, comment } = body;
  if (!stage) return { status: 400, body: { error: 'stage is required' } };
  // BLUEPRINT (market wave 13.03, utils/atsPlus/admin.js): what a department requires before a person ENTERS this step - none saved = nothing changes.
  { const bp = await require('../utils/atsPlus/admin').blueprintCheck(applicationId, stage, body).catch(() => null); if (bp) return { status: 409, body: bp }; } // eslint-disable-line global-require

  // A REJECTION MUST SAY WHY, AND WHOSE DECISION IT WAS.
  //
  // Both used to be optional, on the grounds that the stage dropdowns and the
  // AI assistant share this function with the Reject dialog. The result was
  // 13,897 rejections that could not answer "why" or "who", which is the only
  // thing anybody opens a rejected record to find out. So every caller now
  // supplies them — the dialog asks, and the AI assistant has to ask the user
  // rather than inventing one.
  //
  // The side is ASKED, not inferred from the actor's role: a BDE recording a
  // client's "no" is recording the CLIENT's decision. A client login is the
  // one case where the side is a fact about who is acting.
  let rejectionSide = null;
  if (stage === 'REJECTED') {
    const clientLogin = [user.atsRole, user.role].includes('CLIENT');
    rejectionSide = clientLogin ? 'Client' : String(body.rejectedBy || '').trim();
    if (!REJECTED_BY.includes(rejectionSide)) {
      return {
        status: 400,
        body: {
          error: `Say whose decision the rejection was: ${REJECTED_BY.map((s) => REJECTED_BY_LABEL[s]).join(', ')}.`,
        },
      };
    }
    if (!String(body.reasonCategory || '').trim() && !String(body.reasonDetail || '').trim()) {
      return { status: 400, body: { error: 'Give a reason for the rejection.' } };
    }
    // A reason CATEGORY is always stored (spec §10 "category + short note"):
    // free text alone files under "Other", so the report can count it. The
    // dialogs ask for both; "Other" and "Do not use" cannot go without a note.
    if (!String(body.reasonCategory || '').trim()) body.reasonCategory = 'Other';
    const rejectNote = String(body.reasonDetail || '').trim() || String(body.comment || '').trim();
    if (!rejectNote && (body.reasonCategory === 'Other' || body.rejectKind === 'do_not_use')) {
      return { status: 400, body: { error: 'Add a short note saying what happened.' } };
    }
    // Two kinds (spec 2026-10-03 §A1): "not_suitable" (default, this job
    // only) or "do_not_use" (fake resume / abuse / absconded), which waits
    // for the TL's approval. A client login never raises the second kind.
    if (body.rejectKind && !['not_suitable', 'do_not_use'].includes(body.rejectKind)) {
      return { status: 400, body: { error: 'Reject kind must be "Not suitable for this requirement" or "Do not use".' } };
    }
    if (body.rejectKind === 'do_not_use' && clientLogin) {
      return { status: 403, body: { error: 'Only TeamLink can mark a candidate "Do not use".' } };
    }
  }

  // CONSENT BEFORE A CLIENT SEES THE PROFILE (ATS audit 741, DPDP, founder 2026-11-17): a person who said no, withdrew consent
  // or asked not to be contacted is never sent to a client. ("Not recorded" still goes: most of the database predates consent.)
  if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage)) {
    const a0 = await prisma.application.findUnique({ where: { id: applicationId }, select: { candidate: { select: { name: true, consentStatus: true, doNotContact: true } } } }).catch(() => null);
    const c0 = a0 && a0.candidate;
    if (c0 && (c0.doNotContact || ['WITHDRAWN', 'NOT_GIVEN'].includes(c0.consentStatus))) {
      return { status: 409, body: { error: `${c0.name} has ${c0.consentStatus === 'NOT_GIVEN' ? 'not given consent' : 'withdrawn consent / asked not to be contacted'}, so the profile cannot be sent to a client. Record their consent on the profile first.`, code: 'NO_CONSENT' } };
    }
  }

  // cand7_ HOLD (Candidates §10): a TeamLink login says WHY, and WHEN to look
  // again ("review again on", default a week). That date comes back as a task
  // (a follow-up, purpose 'Hold review') — raised below, after the move.
  let holdReviewOn = null;
  if (stage === 'HOLD' && ![user.atsRole, user.role].includes('CLIENT')) {
    if (!String(body.reasonCategory || '').trim() && !String(body.reasonDetail || '').trim() && !String(comment || '').trim()) {
      return { status: 400, body: { error: 'Say why this person is on hold.' } };
    }
    const ist = Date.now() + 330 * 60000;
    const todayYmd = new Date(ist).toISOString().slice(0, 10);
    const maxYmd = new Date(ist + 366 * 86400000).toISOString().slice(0, 10);
    if (body.reviewOn) {
      const d = String(body.reviewOn).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < todayYmd || d > maxYmd) {
        return { status: 400, body: { error: 'Pick a "review again on" date from today up to one year ahead.' } };
      }
      holdReviewOn = d;
    } else {
      holdReviewOn = new Date(ist + 7 * 86400000).toISOString().slice(0, 10);
    }
  }

  // BOTH HALVES, in the engine. Access first (may this login act on the
  // pipeline at all, resolved against its ATS product role), then WORKFLOW
  // OWNERSHIP (does its ATS role own this stage) — seeing a record has never
  // implied acting on it and neither does being able to edit one.
  // ATS layout v3 — the Joined popup: final CTC + commission %. The
  // commission is a commercial term, so only a login that may see the
  // client's terms can set it (utils/joining.js feeOverrideFor); otherwise
  // the agreement's fee % applies, exactly as before.
  let feeOverride = null;
  if (stage === 'JOINED' && body.feePercent !== undefined && body.feePercent !== null && body.feePercent !== '') {
    const n = Number(body.feePercent);
    if (!Number.isFinite(n) || n <= 0 || n > 50) return { status: 400, body: { error: 'Commission must be a number between 0 and 50 %.' } };
    feeOverride = feeOverrideFor(user, n);
  }
  // Any stage that carries a CTC is checked (a zero on a non-Joined move is "none", as before; "abc" or -5 is refused).
  if ((stage === 'JOINED' || Number(body.offeredCtc) !== 0) && body.offeredCtc !== undefined && body.offeredCtc !== null && body.offeredCtc !== '') {
    // CTC sanity (utils/ctcCheck.js): a nonsense figure is refused, an odd one needs body.confirmCtc.
    const ctcProblem = await require('../utils/ctcCheck').check(body.offeredCtc, body.confirmCtc); // eslint-disable-line global-require
    if (ctcProblem) return { status: ctcProblem.status, body: ctcProblem.body };
  }

  let refusal;
  if (Array.isArray(opts.sendBackFrom) && opts.sendBackFrom.length) {
    // eslint-disable-next-line global-require
    const okPerm = await require('../utils/permissions').can(user, 'ats', 'candidates', 'Pipeline Stages', 'edit');
    refusal = okPerm ? null : { status: 403, body: { error: "This action isn't included in your role's permissions" } };
  } else {
    // INTERNAL HIRING: the Dept Head / TL's approval out of TL Review is the interview booking (no BDE on TeamLink's own jobs).
    let ctx = {};
    {
      const pre = await prisma.application.findUnique({ where: { id: applicationId }, select: { stage: true, hiringType: true, requirement: { select: { internal: true, hiringType: true } } } });
      // where the candidate stands now: past the client, Reject and Hold are the BDE TL's (permissions.js lateForRole)
      if (pre) ctx = { fromStage: pre.stage, internal: hiringTypeOf(pre, pre.requirement) === 'TeamLink Internal Hire' };
      if (stage === 'INTERVIEW_SCHEDULED' && pre && pre.stage === 'TL_REVIEW' && ctx.internal) ctx.internalFromTlReview = true;
    }
    refusal = await canMoveToStage(user, stage, ctx);
  }
  // a reject that follows saved interview feedback (utils/feedbackSelect.js rejectFromFeedback) is the feedback-giver's to make, as Selected is
  // opts.correction: a wrong interview result being put right (utils/outcomeCorrection.js has already checked who may, and the scope)
  if (refusal && !(opts.fromFeedback && stage === 'REJECTED') && !opts.correction) return refusal;

  const existing = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
  });
  if (!existing) return { status: 404, body: { error: 'Application not found' } };
  if (Array.isArray(opts.sendBackFrom) && opts.sendBackFrom.length && !opts.sendBackFrom.includes(existing.stage)) {
    return { status: 409, body: { error: `Only a person at ${opts.sendBackFrom.map((s) => stageLabel(s)).join(' / ')} can be sent back from here — this one is at ${stageLabel(existing.stage)}.` } };
  }

  // SCOPE FIRST: seeing the stage in your role is not reaching THIS candidate.
  // The record was loaded by id alone, so a recruiter could move another
  // team's candidate by id. Same rule as every list (utils/scope.js). Checked
  // before anything else so an outsider learns nothing about the record.
  if (!applicationInScope(user, existing)) return { status: 403, body: OUT_OF_SCOPE };

  // ALREADY THERE → nothing to do (e2e gap 13). A move to the step the person
  // is already at used to write a second history row, audit row and notices.
  // (A Rejected person can still be raised to "Do not use".)
  // NOT FOR THIS CLIENT AGAIN (utils/clientNo.js, founder 2026-12-09): a profile our recruiter closed for this client does not come back into its pipeline
  if (existing.stage === 'REJECTED' && stage !== 'REJECTED' && existing.requirement && !existing.requirement.internal && existing.requirement.clientId) {
    const CN = require('../utils/clientNo'); // eslint-disable-line global-require
    const no = await CN.blockFor(existing.candidateId, existing.requirement.clientId);
    if (no) return { status: 409, body: { error: CN.message(no, existing.candidate ? existing.candidate.name : undefined), code: 'NOT_FOR_THIS_CLIENT' } };
  }
  if (existing.stage === stage && !(stage === 'REJECTED' && body.rejectKind === 'do_not_use')) {
    // eslint-disable-next-line no-unused-vars
    const { candidate: _c, requirement: _r, ...plain } = existing;
    return { status: 200, body: { ...plain, unchanged: true } };
  }

  // ONE PIPELINE PER INDUSTRY (utils/deptPipelines.js, ATS audit 2026-11-18): a step the candidate's department does not use is refused, and a
  // step that needs a TL / STL / Manager approval tells the approvers. Hold and Reject are never gated; the offer / joining flows pass viaFlow.
  const pipelineHold = opts.correction ? null : await require('../utils/deptPipelines').gate(existing, stage, user, { viaFlow: !!opts.viaFlow }); // eslint-disable-line global-require
  if (pipelineHold) return pipelineHold;

  // DUPLICATES ARE CHECKED AT THE FIRST STEP (user, 2026-10-10: "Duplicate profiles anni first stage lone verify avvali").
  // A person with an open CERTAIN / LIKELY duplicate flag cannot leave New / Recruiter review for a later step until the
  // flag is resolved (Merge · Not a duplicate · Same person, different job · Reject). Hold and Reject stay possible.
  // Every move path ends here (board, popup, bulk, portal, API, AI assistant) — so this is the one place it is enforced.
  // Only flags that exist count: with no flags nothing is held. utils/candidateDupes.js.
  const dupHold = opts.correction ? null : await require('../utils/candidateDupes').gateCheck(existing, stage); // eslint-disable-line global-require
  if (dupHold) return dupHold;

  // SALARY IS NEEDED BEFORE A PERSON GOES TO THE CLIENT (user note 2026-10-10: current + expected salary "must & should").
  // The first step into TL check and the step that shares with the client both need both salaries on file, on a CLIENT job.
  // Old records with no salary are not blocked from being EDITED; they are asked to add it (inline, in the step popup) here.
  // The BDE team is never asked at the share step (they cannot see or type a candidate's salary); Admins stay exempt.
  // utils/salaryFit.js missingOf(): a "Fresher" current salary counts as given.
  {
    // (a team lead's own check goes straight to the BDE - founder 2026-11-30 - and needs the salaries just the same)
    const toTl = ['TL_REVIEW', 'WITH_BDE'].includes(stage) && ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED'].includes(existing.stage);
    const toShare = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage) && !['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(existing.stage);
    if ((toTl || toShare) && existing.requirement && !existing.requirement.internal && !stageGlobal(user)) {
      // eslint-disable-next-line global-require
      const privacy = require('../utils/clientRedact').privacyFlagsFor(user);
      const SAL = require('../utils/salaryFit'); // eslint-disable-line global-require
      const missing = SAL.missingOf(existing.candidate);
      if (missing && !(toShare && privacy && privacy.bde)) {
        const who = existing.candidate ? existing.candidate.name : 'This person';
        const what = missing === 'both' ? 'current and expected salary' : `${missing} salary`;
        return {
          status: 409,
          body: {
            error: `Add ${what} for ${who} first (0 if fresher). Then send to the client.`,
            code: 'SALARY_NEEDED', missing, candidateId: existing.candidateId, applicationId: existing.id,
          },
        };
      }
    }
  }

  // OFFER / OFFER ACCEPTED / JOINED / HIRED HAVE THEIR OWN FLOWS (e2e gap 2).
  // "Move step" (and the board) used to walk a recruiter Selected → Offer →
  // Offer accepted → Joined — skipping the TL's offer approval and the joining
  // checklist, and raising a client invoice. Those steps are set by the Offers
  // flow (Prepare offer → TL Approve & send → the candidate's answer) and the
  // Joining checklist (documents → joining date → call → Joined), which write
  // the stage themselves. A server caller that IS such a flow passes
  // opts.viaFlow. Super Admin / Admin stay exempt (data correction).
  // Only a FORWARD move into them is refused: going back to where the person
  // already was (resuming from Hold, an Undo, a step back) still works.
  const FLOW_RANK = {
    OFFER: 1, OFFER_ACCEPTED: 2, JOINED: 3, HIRED: 4,
  };
  let flowBase = existing.stage;
  if (FLOW_RANK[stage] && ['HOLD', 'REJECTED'].includes(existing.stage)) {
    const parkedAt = await prisma.applicationStageEvent.findFirst({
      where: { applicationId: existing.id, toStage: existing.stage },
      orderBy: { createdAt: 'desc' },
      select: { fromStage: true },
    });
    flowBase = (parkedAt && parkedAt.fromStage) || 'RECRUITER_REVIEW';
  }
  if (FLOW_RANK[stage] && FLOW_RANK[stage] > (FLOW_RANK[flowBase] || 0) && !opts.viaFlow && !opts.correction && !stepFree(user)) {
    const who = existing.candidate ? existing.candidate.name : 'This person';
    const why = {
      OFFER: `An offer is made with "Prepare offer" on ${who}'s profile (or the Offers screen). The TL approves it and it is sent to the candidate — "Move step" can't skip that.`,
      OFFER_ACCEPTED: `Record ${who}'s answer to the offer on the Offers screen ("Offer accepted"), or the candidate presses Accept on their own page.`,
      JOINED: `Mark the joining on the Joining checklist: documents, joining date, the call, then "Joined". "Move step" can't skip it.`,
      HIRED: `Mark the joining on the Joining checklist; the HRMS employee is then made from there.`,
    }[stage];
    return { status: 409, body: { error: why, code: 'USE_OFFER_OR_JOINING_FLOW' } };
  }
  // A "did not join" person is never moved to Joined (it raised an invoice).
  // Setting a new joining date on the Joining checklist re-opens the joining.
  if (stage === 'JOINED' && existing.joiningStatus === 'Dropped' && !opts.correction) {
    return {
      status: 409,
      body: { error: `${existing.candidate ? existing.candidate.name : 'This person'} is marked "Did not join", so they can't be moved to Joined. If they are joining after all, set a new joining date on the Joining checklist first.`, code: 'DID_NOT_JOIN' },
    };
  }
  // A CLIENT JOB THAT IS NOT LIVE YET (Draft / Agreement Check) is not open
  // for work (e2e gap 5): people already on it can only be put on hold or
  // rejected until it goes live. Super Admin / Admin stay exempt.
  if (existing.requirement && !existing.requirement.internal
    && ['DRAFT', 'AGREEMENT_CHECK'].includes(existing.requirement.status)
    && !['HOLD', 'REJECTED'].includes(stage) && !stageGlobal(user)) {
    return {
      status: 409,
      body: { error: `${existing.requirement.title || 'This requirement'} is not live yet (${existing.requirement.status === 'DRAFT' ? 'waiting to be opened' : "waiting for the client's agreement"}). People on it move on once the requirement is live.`, code: 'JOB_NOT_LIVE' },
    };
  }

  // THE HIRING-TYPE BRANCH. Checked here rather than in canMoveToStage()
  // because that one is handed a user and a stage and nothing else, and this
  // question cannot be answered without the requirement: the same move is
  // right for an internal hire and wrong for a client placement.
  const wrongBranch = stageAllowedForHiringType(stage, existing, existing.requirement);
  if (wrongBranch) return { status: 409, body: { error: wrongBranch } };
  // THE JOB PORTAL COMES FIRST. Still in the screening → only the screening
  // steps, Hold or Reject. Send to ATS is the one way into the hiring chain.
  if (isPreAtsApplication(existing) && !PRE_ATS_MOVES.includes(stage)) {
    return {
      status: 409,
      body: { error: `${existing.candidate ? existing.candidate.name : 'This candidate'} is still in the Job Portal screening. Finish Duplicate Check → Resume Score → AI Interview → Recruiter Review and press Send to ATS first.` },
    };
  }
  // THE AGREEMENT GATE, for sharing too. A requirement cannot go live until
  // the client's agreement is Active (routes/requirements.js); a profile must
  // not reach the client while it is not Active either (e.g. it expired, or
  // was voided after the requirement opened). Internal hiring has no client.
  if (stage === 'SHARED_WITH_CLIENT' && existing.stage !== 'SHARED_WITH_CLIENT' && existing.requirement
    && !existing.requirement.internal && existing.requirement.client
    && existing.requirement.client.clientType !== 'Internal'
    // eslint-disable-next-line global-require
    && !require('../utils/atsVocab').agreementIsActive(existing.requirement.client.agreementStatus)
    // the BDE TL approved opening this job without a signed agreement (utils/unsignedOpen.js)
    // eslint-disable-next-line global-require
    && !require('../utils/unsignedOpen').covered(existing.requirement)) {
    // THE BDE TL / ADMIN IS ASKED, not only refused (owner 2026-12-30, Trr Medical College: "the client is Active, why can I not approve?"):
    // jobs opened before the 5 Nov approval rule never meet the question at an "open" button, so it comes here, at the Share step. Yes records the
    // job's own approval (utils/unsignedOpen.js, the same one an "open" door records) and every profile on it can go. TL / Recruiter / HR keep the plain line.
    // eslint-disable-next-line global-require
    if (require('../utils/unsignedOpen').mayApprove(user) && !require('../utils/agreementPrivacy').blindTo(user)) {
      // eslint-disable-next-line global-require
      return { status: 409, body: await require('../utils/unsignedOpen').askFor(user, existing.requirement, existing.requirement.client, { sharing: true }) };
    }
    // eslint-disable-next-line global-require
    const label = require('../utils/atsVocab').agreementStatusLabel(existing.requirement.client.agreementStatus);
    return {
      status: 409,
      body: { error: `Held at Agreement Check — the service agreement with ${existing.requirement.client.name} is ${label}, not Active. Profiles can be shared once it is Active.` },
    };
  }
  // THE BDE TL CHECK (founder 2026-10-29: "bde review chesaka, bde tl kuda review cheyyali. tl review chesaka, client ki send
  // chestharu"): a profile goes to the client only from "BDE approved" (the BDE's own check) and only the BDE team lead sends it
  // (an Admin may too). A profile that was already in front of the client once (back from hold, a re-share) is not asked again.
  // TeamLink's own openings have no client and no BDE.
  if (stage === 'SHARED_WITH_CLIENT' && existing.stage !== 'SHARED_WITH_CLIENT' && existing.requirement && !existing.requirement.internal
    && !(existing.requirement.client && existing.requirement.client.clientType === 'Internal')
    && !require('../utils/scope').scopeOf(user).global) { // eslint-disable-line global-require
    const sharedBefore = await prisma.applicationStageEvent.count({ where: { applicationId: existing.id, toStage: { in: ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'] } } });
    if (!sharedBefore) {
      if (existing.stage !== 'BDE_APPROVED' && !require('../utils/scope').isBdeTl(user)) { // eslint-disable-line global-require
        return { status: 409, body: { code: 'BDE_TL_CHECK', error: 'Every profile is checked by the BDE TL before it goes to the client. Approve it in BDE review: it goes to the BDE TL, who sends it to the client.' } };
      }
      if (!require('../utils/scope').isBdeTl(user)) { // eslint-disable-line global-require
        return { status: 403, body: { code: 'BDE_TL_CHECK', error: 'Waiting for the BDE TL: only the BDE team lead (or an Admin) sends this profile to the client.' } };
      }
    }
  }
  // A PAUSED / ARCHIVED CLIENT takes no NEW submission (spec 2026-10-03 §A):
  // a profile not yet in front of the client cannot be shared now. Profiles
  // already shared keep moving (feedback, interviews, joining) untouched.
  if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage) && existing.requirement
    && !existing.requirement.internal
    && !['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED',
      'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(existing.stage)) {
    // eslint-disable-next-line global-require
    const paused = require('../utils/clientLifecycle').newWorkRefusal(existing.requirement.client, 'a new candidate submission');
    if (paused) return { status: 409, body: paused };
  }
  // THE CHECKLIST BEFORE A PROFILE GOES TO THE CLIENT (founder ATS audit 2026-11-17, utils/atsFlowConfig.js): the first share
  // needs every item ticked (body.shareChecklist { resume, ctc, notice, consent, contact, 'tpl:<key>' }) and the facts the app
  // can check on file (a resume, both salaries, a notice period). Missing items block the move with the list. An Admin switches
  // items off in Company Setup -> Pipeline & checks. Re-shares and TeamLink's own openings are not asked.
  if (require('../utils/atsFlowConfig').needsShareChecklist(existing, stage) && ![user.atsRole, user.role].includes('CLIENT')) { // eslint-disable-line global-require
    const chk = await require('../utils/atsFlowConfig').shareChecklistProblem(existing, body.shareChecklist, user); // eslint-disable-line global-require
    if (chk) return chk;
  }
  // A client acts only on profiles that have actually been shared with them.
  if ([user.atsRole, user.role].includes('CLIENT') && !CLIENT_SHARED_STAGES.includes(existing.stage)) {
    return { status: 403, body: OUT_OF_SCOPE };
  }
  // REJECTIONS (spec 2026-10-03 §A1, utils/rejections.js).
  //  * "Do not use" (approved by the TL) blocks the person everywhere: only a
  //    Reject or a Hold is still recorded on their open applications.
  //  * SAME CLIENT AGAIN: sending someone to a client that already rejected
  //    them warns and needs { confirmSameClient: true } — or is refused, when
  //    the rule (Rejection reasons → Same-client rule) is set to Block.
  if (!['REJECTED', 'HOLD'].includes(stage)) {
    // eslint-disable-next-line global-require
    const rj = require('../utils/rejections');
    if (existing.candidate && existing.candidate.profileStatus === rj.DNU_STATUS) {
      return { status: 409, body: { error: `${existing.candidate.name} is marked "Do not use" (approved by the TL). They cannot be moved forward on any requirement.`, code: 'DO_NOT_USE' } };
    }
    const toClient = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage)
      && !['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(existing.stage)
      && existing.requirement && !existing.requirement.internal;
    if (toClient) {
      const chk = await rj.checkCandidateFor(existing.candidateId, existing.requirement);
      if (chk.sameClient.length) {
        const rule = (await rj.rejectionRules()).sameClient;
        if (rule === 'block') {
          return { status: 409, body: { error: `${chk.warning}. Sending to the same client again is blocked by the company rule.`, code: 'SAME_CLIENT_BLOCKED', warning: chk.warning } };
        }
        if (body.confirmSameClient !== true) {
          return { status: 409, body: { error: `${chk.warning}. Send again anyway?`, code: 'SAME_CLIENT_REJECTED', warning: chk.warning } };
        }
      }
    }
  }

  // §12 THE CHAIN: forward at most one phase (utils/atsVocab.js
  // stageMoveProblem). Super Admin / Admin are exempt, for data correction.
  if (!stepFree(user) && !opts.correction) { // the BDE TL too (any step, any time: 2026-11-11)
    let resumeFrom = null;
    if (['HOLD', 'REJECTED'].includes(existing.stage)) {
      const parked = await prisma.applicationStageEvent.findFirst({
        where: { applicationId: existing.id, toStage: existing.stage },
        orderBy: { createdAt: 'desc' },
        select: { fromStage: true },
      });
      resumeFrom = parked ? parked.fromStage : null;
    }
    const internal = hiringTypeOf(existing, existing.requirement) === 'TeamLink Internal Hire';
    const lead = DEPT_HEAD_ROLES.includes(stageRoleOf(user)) && !require('../utils/scope').isBdeTl(user); // eslint-disable-line global-require
    const chain = stageMoveProblem(existing.stage, stage, { internal, resumeFrom, lead });
    if (chain) return { status: 409, body: { error: chain } };
    // INTERNAL HIRING: the Dept Head / TL approves (HR Review → Dept Head / TL
    // → Interview). HR owns the other internal stages, but an internal
    // candidate leaves TL Review forward only on a TL / STL's say-so.
    // (2026-11-03) HR runs internal hiring start to end, so HR may move it on too.
    if (internal && existing.stage === 'TL_REVIEW' && (STAGE_PHASE[stage] || 0) > STAGE_PHASE.TL_REVIEW
      && !DEPT_HEAD_ROLES.includes(stageRoleOf(user)) && stageRoleOf(user) !== 'HR') {
      return { status: 403, body: { error: `Only the Dept Head / TL approves an internal candidate out of ${stageLabelFor('TL_REVIEW', { internal: true })}.` } };
    }
  }

  // AN INTERVIEW NEEDS ITS DATE AND TIME (founder 2026-11-26: "make it compulsory"). The day-before pop-ups and mails to the recruiter,
  // TL and BDE (utils/interviewHourly.js) run off Application.interviewAt: 61 interviews had none and 176 a date long gone, so nobody
  // was reminded. Moving a person INTO Interview scheduled now needs a date and time that is not already over (30 minutes of grace for
  // an interview being recorded as it starts). A person already in the step is not blocked by this. opts.allowNoInterviewDate: old-data imports.
  if (stage === 'INTERVIEW_SCHEDULED' && existing.stage !== 'INTERVIEW_SCHEDULED' && !opts.allowNoInterviewDate) {
    const when = interviewAt ? new Date(interviewAt) : (existing.interviewAt ? new Date(existing.interviewAt) : null);
    if (!when || Number.isNaN(when.getTime())) {
      // TeamLink's own hiring is HR alone: no team lead or client manager to speak of (owner 2026-12-30)
      const error = hiringTypeOf(existing, existing.requirement) === 'TeamLink Internal Hire'
        ? 'Pick the interview date and time first. If they are already interviewed, press Selected / Rejected instead.'
        : 'Pick the interview date and time first. The recruiter, TL and BDE are reminded from the day before, so an interview cannot be saved without it.';
      return { status: 400, body: { error, code: 'INTERVIEW_DATE_REQUIRED' } };
    }
    if (when.getTime() < Date.now() - 30 * 60000) {
      return { status: 400, body: { error: 'That interview date and time is already over. Pick the new date and time, or move the person to Interview completed.', code: 'INTERVIEW_DATE_PAST' } };
    }
  }

  // THE SAME STAGE EVENT TWICE DOES NOTHING (Audit 619): a double click or a retried request carries the same "from" state, so the second one is
  // answered with the application as it is and no second history row, mail, follow-up or invoice (utils/atsWork/core.js claimEvent).
  const dedupeKey = `${applicationId}:${existing.stage}>${stage}:${existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0}`;
  if (!opts.silent && !(await require('../utils/atsWork/core').claimEvent('stage', dedupeKey))) { // eslint-disable-line global-require
    const current = await prisma.application.findUnique({ where: { id: applicationId } });
    return { status: 200, body: { ...current, duplicate: true, message: 'This move was already done.' } };
  }
  const application = await prisma.application.update({
    where: { id: applicationId },
    data: {
      stage,
      // the first recruiter to work an unowned application (a portal one) makes it theirs
      ...(!existing.ownerRecruiterId && user && user.atsRole === 'RECRUITER' ? { ownerRecruiterId: user.id } : {}),
      interviewStatus: stage === 'INTERVIEW_SCHEDULED' ? 'SCHEDULED' : stage === 'INTERVIEW_COMPLETED' ? 'COMPLETED' : existing.interviewStatus,
      // §34 — the AI interview's own status follows the AI stages, so the
      // calendar's AI list does not keep saying "Required" after it was taken.
      ...(stage === 'AI_INTERVIEW_SCHEDULED' && existing.aiInterviewStatus !== 'Completed' ? { aiInterviewStatus: 'Scheduled' } : {}),
      ...(stage === 'AI_INTERVIEW_COMPLETED' ? { aiInterviewStatus: 'Completed' } : {}),
      interviewAt: interviewAt ? new Date(interviewAt) : existing.interviewAt,
      // Scheduling an interview stamps the calendar columns the Interview
      // Calendar reads (interview ID, type, who booked it) if they aren't set yet.
      ...(stage === 'INTERVIEW_SCHEDULED'
        ? {
          interviewCode: existing.interviewCode || `INT-${existing.id.slice(-6).toUpperCase()}`,
          interviewType: existing.interviewType || (existing.requirement.internal ? 'Internal Panel' : 'Client Interview'),
          interviewCreatedBy: existing.interviewCreatedBy || user.name,
          ...(body.interviewer ? { interviewer: body.interviewer } : {}),
          ...(body.interviewMode ? { interviewMode: body.interviewMode } : {}),
          ...(body.interviewMeetingLink ? { interviewMeetingLink: body.interviewMeetingLink } : {}),
        }
        : {}),
      ...(body.offeredCtc != null && body.offeredCtc !== '' ? { offeredCtc: Number(body.offeredCtc) } : {}),
      ...(body.joiningDate ? { joiningDate: body.joiningDate } : {}),
    },
  });

  // ATS -> Accounts hand-off. Joining raises the placement invoice exactly
  // once, keyed on candidate + requirement, and every figure comes from the
  // client's agreed commercial terms — the prototype's confirmClientJoining()
  // (line 9099): fee = CTC x agreed fee %, GST 18%, TDS at the client's rate,
  // invoice 6 days after joining, payment due 6 days after that.
  // OUTGOING WEBHOOK (utils/webhooks.js): every stage move, for the systems subscribed to it
  require('../utils/webhooks').emit('application.stage_changed', { applicationId: application.id, candidateId: application.candidateId, requirementId: application.requirementId, fromStage: existing.stage, toStage: stage }); // eslint-disable-line global-require
  if (stage === 'JOINED') {
    await onApplicationJoined({
      application, existing, userId: user.id, ...(feeOverride != null ? { feePercent: feeOverride } : {}),
    });
  }
  // B7: a partner-sourced application tells its partner the new step (in-portal
  // notice; email only behind the Partner emails switch). Never fatal.
  try { await require('../utils/partners').syncSubmission(application.id, { userId: user.id, note: body.comment || body.reason || null }); } catch { /* optional */ } // eslint-disable-line global-require

  // §18-§20 — THE CHASE IS RAISED BY THE MOVE, not by somebody remembering.
  // Sharing with a client owes a decision chase, scheduling an interview owes
  // a confirmation, and so on. Never fatal: a follow-up that could not be
  // written must not lose a stage move that already happened.
  try {
    await raiseAutoFollowUp({
      application, requirement: existing.requirement, user, stage,
    });
    // The client answered → the "Chase the client" task is done (e2e gap 8).
    // eslint-disable-next-line global-require
    await require('../utils/followups').closeClientChaseOnLeave({
      applicationId: application.id, fromStage: existing.stage, toStage: stage, user,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[followups] could not raise the automatic follow-up:', err.message);
  }

  // --- Pipeline History ----------------------------------------------------
  // One row per transition, carrying Who / When / Action / Comment. This is
  // what the candidate's Pipeline History tab renders; the stage column on the
  // application stays the single source of truth for WHERE they are now.
  //
  // followup_: REJECTED and HOLD keep their FULL record. Everything the user
  // listed is on this one row — candidate, requirement, client, previous
  // stage, who, their role, their SIDE, reason category, detailed reason,
  // comment, timestamp. The requirement title and client name are snapshotted
  // rather than only joined, because a rename must not rewrite history, and
  // `actorSide` is recorded rather than inferred from the role later: an
  // internal reject and a client reject mean two different things and the
  // record has to say which it was.
  //
  // Nothing is required here, because the same function serves the stage
  // dropdowns and the AI assistant's confirmed move as well as the Reject /
  // Hold dialog — a missing reason must not lose a move that already happened.
  // The dialog on the Candidate Detail screen is what actually asks for them.
  const clientOfRequirement = existing.requirement && existing.requirement.client;
  const stageEvent = await prisma.applicationStageEvent.create({
    data: {
      applicationId: application.id,
      candidateId: existing.candidateId,
      fromStage: existing.stage,
      toStage: stage,
      // Internal hires read in their own words ("Check by HR", "Dept head /
      // team lead") — e2e gap 14.
      action: hiringTypeOf(existing, existing.requirement) === 'TeamLink Internal Hire'
        ? `Moved to ${stageLabelFor(stage, { internal: true })}`
        : `Moved to ${groupLabelOfStage(stage)} — ${stageLabel(stage)}`,
      comment: comment || null,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.atsRole || user.role,
      ...(await stampFor(user, 'actor')),
      // For a rejection, whose decision it was (asked above). For any other
      // move, which side of the table the person moving it sits on.
      actorSide: rejectionSide || (['CLIENT'].includes(user.atsRole || user.role) ? 'Client' : 'Internal'),
      requirementId: existing.requirementId,
      requirementTitle: existing.requirement ? existing.requirement.title : null,
      clientId: existing.requirement ? existing.requirement.clientId : null,
      clientName: existing.requirement && existing.requirement.internal
        ? 'TeamLink Internal'
        : (clientOfRequirement && clientOfRequirement.name) || null,
      reasonCategory: body.reasonCategory || null,
      reasonDetail: body.reasonDetail || null,
    },
  });

  // REJECTIONS (utils/rejections.js): the read-back index is refreshed, and a
  // "Do not use" reject raises its approval request for the TL of this
  // requirement's team. Never fatal: the reject itself is already recorded.
  if (stage === 'REJECTED') {
    try {
      // eslint-disable-next-line global-require
      const rj = require('../utils/rejections');
      rj.invalidate();
      // "Not for this client again" - only when OUR TEAM's reject ticks it (founder: "only recruiter ... inka ee profile vaddhu ani chepthey ney")
      if (body.notForClient === true && rejectionSide === 'Internal' && existing.requirement && !existing.requirement.internal && existing.requirement.clientId) {
        await require('../utils/clientNo').add({ // eslint-disable-line global-require
          candidateId: existing.candidateId, clientId: existing.requirement.clientId, clientName: existing.requirement.client ? existing.requirement.client.name : null,
          requirementId: existing.requirementId, reqCode: existing.requirement.reqCode || null, applicationId: existing.id, user,
          reason: [body.reasonCategory, body.reasonDetail].filter(Boolean).join(': ') || null,
        });
      }
      if (body.rejectKind === 'do_not_use') {
        await rj.requestDoNotUse({ user, eventId: stageEvent.id, requirement: existing.requirement, candidate: existing.candidate });
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[rejections] could not raise the do-not-use request:', err.message);
    }
  }

  // --- Candidate communication ---------------------------------------------
  // Stage changes trigger the candidate-facing Email / SMS / WhatsApp records
  // (AI Interview Scheduled, Interview Scheduled, Selected, and the rest — see
  // utils/candidateComms.js for the template set). NOTHING IS TRANSMITTED: no
  // provider is configured in this app, so each row is written with status
  // NOT_SENT_NO_PROVIDER and shows up in the Communications tab labelled that
  // way. The trigger and the record are real; the delivery is not.
  //
  // The from-address on each row is the acting EMPLOYEE's own email, taken
  // from the employee record captured when they were added.
  try {
    await recordStageCommunications({
      application,
      candidate: existing.candidate,
      requirement: existing.requirement,
      fromStage: existing.stage,
      toStage: stage,
      user: user,
      comment,
      stageEventId: stageEvent.id,
      silent: opts.silent === true, // imports / historical loads: no message at all
    });
  } catch (err) {
    // A communication record must never roll back a stage change that already
    // happened — the move is the business event, the message is a side effect.
    // eslint-disable-next-line no-console
    console.error('Could not record candidate communication:', err.message);
  }

  // followup_: a closed application stops owing a follow-up. Without this an
  // overdue follow-up on somebody who was rejected last week keeps escalating
  // to the TL and then to the Super Admin forever. Completing it preserves the
  // record — it is not deleted — and never rolls back the move.
  if (['JOINED', 'HIRED', 'REJECTED'].includes(stage)) {
    try {
      await prisma.applicationFollowUp.updateMany({
        where: { applicationId: application.id, completedAt: null },
        data: {
          completedAt: new Date(),
          completedById: user.id,
          completedNote: `Closed automatically — application moved to ${stageLabel(stage)}.`,
        },
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Could not close follow-ups on stage move:', err.message);
    }
  }

  // Leaving Hold closes its review task.
  if (existing.stage === 'HOLD' && stage !== 'HOLD') {
    try {
      await prisma.applicationFollowUp.updateMany({
        where: { applicationId: application.id, completedAt: null, purpose: 'Hold review' },
        data: { completedAt: new Date(), completedById: user.id, completedNote: `Hold reviewed — moved to ${stageLabel(stage)}.` },
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[hold] could not close the hold review task:', err.message);
    }
  }
  // cand7_ HOLD → "review again on" comes back as a task for whoever put it
  // on hold. The open chase is closed (the hold replaces it). Never fatal.
  if (stage === 'HOLD' && holdReviewOn) {
    try {
      // eslint-disable-next-line global-require
      const { chainSnapshot, resolveNames } = require('../utils/followups');
      // eslint-disable-next-line global-require
      const { atsRoleLabel } = require('../utils/atsVocab');
      await prisma.applicationFollowUp.updateMany({
        where: { applicationId: application.id, completedAt: null },
        data: { completedAt: new Date(), completedById: user.id, completedNote: 'Closed — put on hold; a hold review replaces it.' },
      });
      const names = await resolveNames([existing.requirement]);
      const snap = chainSnapshot(application, existing.requirement, names);
      const why = [body.reasonCategory, body.reasonDetail || comment].filter((x) => String(x || '').trim()).join(' — ').slice(0, 300);
      await prisma.applicationFollowUp.create({
        data: {
          applicationId: application.id,
          candidateId: existing.candidateId,
          requirementId: existing.requirementId,
          ...snap,
          ownerUserId: user.id,
          ownerName: user.name,
          ownerRole: atsRoleLabel(user.atsRole || user.role) || snap.ownerRole || null,
          ...(await stampFor(user, 'owner')),
          nextAction: `Review the hold${why ? ` — ${why}` : ''}`,
          purpose: 'Hold review',
          dueDate: holdReviewOn,
          notes: why || null,
          createdById: user.id,
          createdByName: user.name,
        },
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[hold] could not raise the hold review task:', err.message);
    }
  }

  await logAudit({
    userId: user.id,
    action: 'Application stage changed',
    entity: 'Application',
    entityId: application.id,
    fromValue: existing.stage,
    toValue: stage,
    reason: body.reasonCategory
      ? [body.reasonCategory, body.reasonDetail].filter(Boolean).join(' — ')
      : undefined,
  });

  // EXOTEL AI CALLING (2026-10-22): a move to a Shortlisted step OFFERS an AI notification call (only a question: nothing is called
  // until a person confirms). Never fatal, never changes the move. calling/hooks.js
  if (!opts.silent) { try { await require('../calling/hooks').onStageMoved({ application, existing, stage, user }); } catch { /* the move already happened */ } } // eslint-disable-line global-require

  // Tell whoever owns this requirement that the pipeline moved — the
  // prototype's pushNotification() on every stage transition. Stages the
  // client acts on also notify that client's users.
  // The TL is in the audience too: a move INTO TL Review is the TL's work.
  const audience = await require('../utils/stageEvents').withClientBdesForMove(stageMoveAudience(existing.requirement), existing.requirement, existing.stage, stage); // eslint-disable-line global-require
  if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage)) {
    const clientUsers = await prisma.user.findMany({
      where: { clientId: existing.requirement.clientId, role: 'CLIENT' },
      select: { id: true },
    });
    audience.push(...clientUsers.map((u) => u.id));
  }
  // approved by the BDE: the BDE team lead checks it next (and sends it to the client)
  if (stage === 'BDE_APPROVED') {
    const bdeTls = await prisma.user.findMany({
      where: { status: { not: 'Inactive' }, atsRole: 'TL', OR: [{ atsDepartment: 'BDE' }, { atsScopeDepartments: { contains: 'BDE' } }] },
      select: { id: true },
    }).catch(() => []);
    audience.push(...bdeTls.map((u) => u.id));
  }
  // opts.skipNotice: the caller sends its own, fuller notice to the same
  // people (the interview booking — utils/interviewNotices.js), so they are
  // not told twice (e2e gap 12).
  if (!opts.skipNotice) {
    await notifyUsers(audience, {
      ...stageMoveNotice(existing.candidate.name, stage, existing.requirement),
      exceptUserId: user.id,
    });
  }

  // Experience surveys (interview done / offer / joining; utils/atsExperience.js): one per event, never fatal.
  await require('../utils/atsExperience').onStage({ applicationId: application.id, fromStage: existing.stage, toStage: stage, user }).catch(() => {}); // eslint-disable-line global-require

  // An internal hire whose HRMS employee was just made goes on to Hired
  // (e2e gap 9) — after the Joined history row above, so it reads in order.
  if (stage === 'JOINED' && hiringTypeOf(existing, existing.requirement) === 'TeamLink Internal Hire') {
    // eslint-disable-next-line global-require
    const hired = await require('../utils/joining').finishInternalHire(application.id, user);
    if (hired) return { status: 200, body: hired };
  }
  return { status: 200, body: application };
}

// ---------------------------------------------------------------------------
// BULK ACTIONS — POST /applications/bulk  (spec §25)
//
// The "N selected" bar on Candidates & Pipeline. Nothing here is a second
// rule set:
//   action 'stage'   every row goes through applyStageMove() above — the same
//                    permission check, stage ownership, scope, chain rule,
//                    reason requirement and side effects as a single move
//                    (Change Stage, Put on Hold, Reject, Schedule Interview).
//   action 'assign'  hands the application's current follow-up to a recruiter
//                    (closes the open one, opens one owned by them, stamped
//                    with their seat). Needs recruiterbde / Team View /
//                    assign — the leads' assign right; a recruiter is refused.
// Each row is checked on its own and reported on its own: one out-of-scope or
// wrong-stage row never blocks the rest, and never passes silently.
// Rows: applicationIds, or candidateIds (their CURRENT application — the one
// the list shows). At most BULK_ROW_LIMIT per call; the screen sends batches.
// ---------------------------------------------------------------------------
const BULK_ROW_LIMIT = 100;

// GET /applications/:id/team-lead-options - "Change team lead" on Who is on this (utils/teamLeadChange.js): the team leads of the job's
// department(s) this candidate may move to, each with their recruiters. Same permission and reach as the assign action.
router.get('/:id/team-lead-options', async (req, res, next) => {
  try {
    // eslint-disable-next-line global-require
    const { can: canDo } = require('../utils/permissions');
    const s = scopeOf(req.user);
    if ([s.role, s.atsRole].some((r) => ['CLIENT', 'CANDIDATE'].includes(r)) || !(await canDo(req.user, 'ats', 'recruiterbde', 'Team View', 'assign'))) {
      return res.status(403).json({ error: "Changing the team lead isn't included in your role's permissions" });
    }
    const app = await prisma.application.findUnique({ where: { id: req.params.id }, include: { requirement: true } });
    if (!app) return res.status(404).json({ error: 'Application not found' });
    if (!applicationInScope(req.user, app)) return res.status(403).json({ error: 'Outside your access' });
    const TLC = require('../utils/teamLeadChange'); // eslint-disable-line global-require
    if (!TLC.allowedFor(app)) return res.status(403).json({ error: TLC.REFUSAL });
    const cur = await TLC.currentLeads(app, { positionCode: req.query.positionCode ? String(req.query.positionCode) : null });
    return res.json({
      now: { tlUserId: cur.leads.tlUserId, tlName: cur.leads.tlName, source: cur.source, recruiterId: cur.owner.userId, recruiterName: cur.owner.name, seatCode: cur.seatCode },
      options: await TLC.optionsFor(req.user, app, s, cur),
    });
  } catch (err) { return next(err); }
});

router.post('/bulk', async (req, res, next) => {
  try {
    // eslint-disable-next-line global-require
    const { can: canDo } = require('../utils/permissions');
    // eslint-disable-next-line global-require
    const { chainSnapshot, resolveNames, defaultNextAction, defaultDueDate } = require('../utils/followups');
    // eslint-disable-next-line global-require
    const { atsRoleLabel } = require('../utils/atsVocab');
    const user = req.user;
    const b = req.body || {};
    const s = scopeOf(user);
    if ([s.role, s.atsRole].some((r) => ['CLIENT', 'CANDIDATE'].includes(r))) {
      return res.status(403).json({ error: 'Bulk actions are not available to this login' });
    }
    const action = String(b.action || '');
    if (!['stage', 'assign'].includes(action)) return res.status(400).json({ error: 'action must be stage or assign' });
    const appIds = [...new Set((Array.isArray(b.applicationIds) ? b.applicationIds : []).map(String).filter(Boolean))];
    const candIds = [...new Set((Array.isArray(b.candidateIds) ? b.candidateIds : []).map(String).filter(Boolean))];
    if (!appIds.length && !candIds.length) return res.status(400).json({ error: 'Select at least one candidate.' });
    if (appIds.length + candIds.length > BULK_ROW_LIMIT) {
      return res.status(400).json({ error: `At most ${BULK_ROW_LIMIT} rows per request — send them in batches.` });
    }

    // THE PERMISSION, ONCE, BEFORE ANY ROW: a login that may not do this at
    // all is refused outright rather than handed N identical failures.
    let target = null;
    let targetSeat = {};
    if (action === 'stage') {
      if (!b.stage) return res.status(400).json({ error: 'Choose the stage.' });
      const refusal = await canMoveToStage(user, b.stage);
      if (refusal) return res.status(refusal.status).json(refusal.body);
    } else {
      if (!(await canDo(user, 'ats', 'recruiterbde', 'Team View', 'assign'))) {
        return res.status(403).json({ error: "Assigning candidates isn't included in your role's permissions" });
      }
      target = b.recruiterId ? await prisma.user.findUnique({
        where: { id: String(b.recruiterId) },
        select: { id: true, name: true, status: true, atsAccess: true, atsRole: true, atsDepartment: true, atsScopeDepartments: true },
      }) : null;
      if (!target || target.status !== 'Active' || !target.atsAccess || !['RECRUITER', 'TL', 'STL'].includes(target.atsRole)) {
        return res.status(400).json({ error: 'Choose an active recruiter.' });
      }
      // Only someone inside the assigner's own reach — the same bench the
      // assign picker offers (a Medical TL cannot hand work to Education).
      if (!s.global) {
        const depts = [target.atsDepartment, ...String(target.atsScopeDepartments || '').split(',')].map((d) => String(d || '').trim()).filter(Boolean);
        const inTeam = (s.teamUserIds || []).includes(target.id)
          || (s.positions && (s.positions.holderUserIds || []).includes(target.id));
        if (!inTeam && !depts.some((d) => s.departments.includes(d))) {
          return res.status(403).json({ error: `${target.name} is outside your team, so work cannot be assigned to them.` });
        }
        // Education Team A / Team B (utils/eduTeams.js, 2026-11-11): never to the other team
        const isTlChange = b.correct === true && b.teamLeadChange && typeof b.teamLeadChange === 'object'; // Change team lead is how the two teams are corrected
        if (!isTlChange && s.eduTeam && (s.eduTeam.otherUserIds || []).includes(target.id)) {
          return res.status(403).json({ error: `${target.name} is in the other Education team, so work cannot be assigned to them.` });
        }
      }
      targetSeat = await stampFor(target, 'owner');
    }
    // CHANGE TEAM LEAD (utils/teamLeadChange.js): the same correction, plus the new team lead named. The team lead follows the recruiter's
    // seat, so the recruiter chosen must sit under that team lead; the reason is required; one candidate at a time.
    const tlChange = action === 'assign' && b.correct === true && b.teamLeadChange && typeof b.teamLeadChange === 'object' ? b.teamLeadChange : null;
    let newTl = null;
    if (tlChange) {
      if (appIds.length + candIds.length !== 1) return res.status(400).json({ error: 'Change the team lead of one candidate at a time.' });
      if (String(b.comment || '').trim().length < 3) return res.status(400).json({ error: 'Say in a few words why the team lead is changed.' });
      if (appIds.length === 1) { // Change team lead is for the Education teams only: refuse before anything else
        const one = await prisma.application.findUnique({ where: { id: appIds[0] }, include: { requirement: true } });
        if (one && !require('../utils/teamLeadChange').allowedFor(one)) return res.status(403).json({ error: require('../utils/teamLeadChange').REFUSAL }); // eslint-disable-line global-require
      }
      const leadOfTarget = targetSeat.ownerPositionId || targetSeat.ownerPositionCode
        ? await require('../utils/positionScope').leadsOfPosition({ positionId: targetSeat.ownerPositionId, positionCode: targetSeat.ownerPositionId ? undefined : targetSeat.ownerPositionCode }).catch(() => null) // eslint-disable-line global-require
        : null;
      if (!leadOfTarget || !leadOfTarget.tlUserId || leadOfTarget.tlUserId !== String(tlChange.toTlUserId || '')) {
        return res.status(400).json({ error: `${target.name} does not sit in that team lead's team, so the candidate cannot move there with them. Choose a recruiter of the new team lead.` });
      }
      newTl = { id: leadOfTarget.tlUserId, name: leadOfTarget.tlName };
    }

    // RESOLVE THE ROWS. A candidate id means their current application —
    // the most recent one THIS login can see (the list's rule).
    const results = [];
    const rows = [];
    if (appIds.length) rows.push(...appIds.map((id) => ({ applicationId: id })));
    if (candIds.length) {
      const cands = await prisma.candidate.findMany({
        where: { id: { in: candIds } },
        select: { id: true, name: true, applications: { include: { requirement: true } } },
      });
      const byId = new Map(cands.map((c) => [c.id, c]));
      candIds.forEach((cid) => {
        const c = byId.get(cid);
        const visible = c ? c.applications.filter((a) => applicationInScope(user, a)) : [];
        const latest = visible.sort((x, y) => String(y.id).localeCompare(String(x.id)))[0];
        if (!c) results.push({ candidateId: cid, ok: false, error: 'Candidate not found' });
        else if (!latest) {
          results.push({
            candidateId: cid,
            candidateName: c.name,
            ok: false,
            error: c.applications.length ? 'Outside your access' : 'No application — nothing to act on',
          });
        } else rows.push({ applicationId: latest.id });
      });
    }

    for (const row of rows) {
      // eslint-disable-next-line no-await-in-loop
      const app = await prisma.application.findUnique({
        where: { id: row.applicationId },
        include: { candidate: { select: { id: true, name: true } }, requirement: { include: { client: true, recruiter: true, bde: true } } },
      });
      const base = {
        applicationId: row.applicationId,
        candidateId: app ? app.candidateId : null,
        candidateName: app && app.candidate ? app.candidate.name : null,
        fromStage: app ? app.stage : null,
      };
      if (!app) { results.push({ ...base, ok: false, error: 'Application not found' }); continue; }
      if (!applicationInScope(user, app)) { results.push({ ...base, ok: false, error: 'Outside your access' }); continue; }

      if (action === 'stage') {
        if (app.stage === b.stage) { results.push({ ...base, ok: false, skipped: true, error: `Already at ${stageLabel(b.stage)}` }); continue; }
        const V = require('../utils/atsVocab'); // eslint-disable-line global-require
        if (V.isBulkTlCheck(b) && !V.BEFORE_BDE_STAGES.includes(app.stage)) { results.push({ ...base, ok: false, skipped: true, error: `Already past TL check (${stageLabel(app.stage)})` }); continue; }
        // eslint-disable-next-line no-await-in-loop
        const out = await applyStageMove(user, app.id, {
          stage: b.stage,
          comment: b.comment,
          rejectedBy: b.rejectedBy,
          reasonCategory: b.reasonCategory,
          reasonDetail: b.reasonDetail,
          rejectKind: b.rejectKind,
          notForClient: b.notForClient === true, // "not for this client again" (utils/clientNo.js)
          reviewOn: b.reviewOn, // cand7_: Hold → "review again on"
          shareChecklist: b.shareChecklist, // the checklist before a profile goes to the client (utils/atsFlowConfig.js)
          interviewAt: b.interviewAt,
          interviewer: b.interviewer,
          interviewMode: b.interviewMode,
          interviewMeetingLink: b.interviewMeetingLink,
        });
        if (out.status === 200) results.push({ ...base, ok: true, toStage: b.stage });
        else results.push({ ...base, ok: false, error: (out.body && out.body.error) || `Refused (${out.status})` });
        continue;
      }

      // --- assign -----------------------------------------------------------
      // A CORRECTION (founder 2026-11-11, the TL's Edit on "Who is on this": "okari profiles okariki shift avuthunnayi"): the
      // recruiter on file was wrong. The right one becomes the owner even of a Joined / Hired candidate, the wrong one keeps no
      // credit (no handover), and a joined person gets no new task - only a closed note saying who corrected it.
      const correct = b.correct === true;
      const settled = ['JOINED', 'HIRED'].includes(app.stage);
      if (tlChange && !require('../utils/teamLeadChange').allowedFor(app)) { // eslint-disable-line global-require
        results.push({ ...base, ok: false, error: require('../utils/teamLeadChange').REFUSAL }); // eslint-disable-line global-require
        continue;
      }
      // a correction stays inside the job's department (founder 2026-11-11: "ey dep vallaki ahh dept valaley"), for every login
      if (correct && app.requirement) {
        const jobDepts = require('../utils/reqDepartments').departmentsOf(app.requirement).map((d) => String(d).trim().toLowerCase()); // eslint-disable-line global-require
        const theirs = [target.atsDepartment, ...String(target.atsScopeDepartments || '').split(',')].map((d) => String(d || '').trim().toLowerCase()).filter(Boolean);
        if (jobDepts.length && !theirs.some((d) => jobDepts.includes(d))) {
          results.push({ ...base, ok: false, error: `${target.name} works in ${target.atsDepartment || 'another department'}; this candidate is on an ${app.requirement.department} job, so only ${app.requirement.department} people can take it.` });
          continue;
        }
      }
      let oldLeads = null;
      if (tlChange) {
        // eslint-disable-next-line no-await-in-loop, global-require
        oldLeads = (await require('../utils/teamLeadChange').currentLeads(app)).leads;
        if (oldLeads.tlUserId && oldLeads.tlUserId === newTl.id) {
          results.push({ ...base, ok: false, error: `This candidate is already in ${newTl.name}'s team.` });
          continue;
        }
      }
      // eslint-disable-next-line no-await-in-loop
      const open = await prisma.applicationFollowUp.findFirst({
        where: { applicationId: app.id, completedAt: null }, orderBy: { createdAt: 'desc' },
      });
      if (open && open.ownerUserId === target.id && (!correct || app.ownerRecruiterId === target.id)) {
        results.push({ ...base, ok: false, skipped: true, error: `Already with ${target.name}` });
        continue;
      }
      if (open) {
        // eslint-disable-next-line no-await-in-loop
        await prisma.applicationFollowUp.update({
          where: { id: open.id },
          data: { completedAt: new Date(), completedById: user.id, completedNote: `${correct ? 'Recruiter corrected' : 'Reassigned'} to ${target.name} by ${user.name}.` },
        });
      }
      // eslint-disable-next-line no-await-in-loop
      const names = await resolveNames([app.requirement]);
      // the team lead is stamped from the NEW recruiter's seat (not the old owner's, not the requirement's)
      const snap = chainSnapshot({ ...app, ownerRecruiterId: target.atsRole === 'RECRUITER' ? target.id : app.ownerRecruiterId }, app.requirement, names);
      // eslint-disable-next-line no-await-in-loop
      await prisma.applicationFollowUp.create({
        data: {
          applicationId: app.id,
          candidateId: app.candidateId,
          requirementId: app.requirementId,
          ...snap,
          ownerUserId: target.id,
          ownerName: target.name,
          ownerRole: atsRoleLabel(target.atsRole),
          ...targetSeat,
          nextAction: (open && open.nextAction) || defaultNextAction(app),
          dueDate: (open && open.dueDate) || defaultDueDate(app),
          dueTime: (open && open.dueTime) || null,
          purpose: (open && open.purpose) || null,
          notes: `${correct ? 'Recruiter corrected' : 'Assigned'} to ${target.name} by ${user.name}${b.comment ? ` — ${String(b.comment).slice(0, 500)}` : ''}`,
          createdById: user.id,
          createdByName: user.name,
          ...(correct && settled ? { completedAt: new Date(), completedById: user.id, completedNote: 'Recruiter corrected (the candidate has joined: nothing to do)' } : {}),
        },
      });
      // eslint-disable-next-line no-await-in-loop
      await logAudit({
        userId: user.id,
        action: correct ? 'Candidate recruiter corrected' : 'Candidate assigned to recruiter',
        entity: 'Application',
        entityId: app.id,
        fromValue: open ? open.ownerName || '—' : '—',
        toValue: target.name,
      });
      // THE RESPONSE BECOMES THE RECRUITER'S (founder 2026-11-03: "avaati nunchi vachey responses evariki kanipinchalo, valla
      // ahh recruiters assign chestharu, appudu avi valla dhaanlo kanipinchali"): a recruiter sees only the responses they own
      // (utils/scope.js), so the owner moves to them, and they are put on the requirement's team when they are not on it yet.
      const r = app.requirement || {};
      let onRequirement = r.recruiterId === target.id || String(r.recruiterIds || '').split(',').includes(target.id)
        || r.tlId === target.id || r.stlId === target.id;
      if (target.atsRole === 'RECRUITER' && (correct || !settled)) {
        // a change of owner is a handover: who had them before is recorded, so their earlier work keeps its credit (utils/handover.js);
        // a Joined / Hired candidate stays with who placed them
        if (!correct && app.ownerRecruiterId && app.ownerRecruiterId !== target.id) {
          // eslint-disable-next-line no-await-in-loop
          const was = await prisma.user.findUnique({ where: { id: app.ownerRecruiterId }, select: { name: true } }).catch(() => null);
          // eslint-disable-next-line no-await-in-loop, global-require
          await require('../utils/handover').recordOnly({ appId: app.id, from: was && was.name, to: target.name, by: { id: user.id, name: user.name }, kind: 'assigned', reason: b.comment ? String(b.comment).slice(0, 300) : null });
        }
        // eslint-disable-next-line no-await-in-loop
        await prisma.application.update({ where: { id: app.id }, data: { ownerRecruiterId: target.id } });
        if (!onRequirement && r.id) {
          const ids = [...new Set([...String(r.recruiterIds || '').split(',').map((x) => x.trim()).filter(Boolean), target.id])];
          // eslint-disable-next-line no-await-in-loop
          await prisma.requirement.update({ where: { id: r.id }, data: { recruiterIds: ids.join(','), ...(r.recruiterId ? {} : { recruiterId: target.id }) } });
          r.recruiterIds = ids.join(',');
          onRequirement = true;
        }
      }
      let tlNote = null;
      if (tlChange) {
        // eslint-disable-next-line no-await-in-loop, global-require
        tlNote = await require('../utils/teamLeadChange').recordAndNotify({
          app, by: user, reason: String(b.comment).trim(), oldLeads, newTl, newRecruiter: { id: target.id, name: target.name, seatId: targetSeat.ownerPositionId, seatCode: targetSeat.ownerPositionCode },
        }).catch((e) => { console.error('[team-lead-change] notice failed:', e.message); return null; }); // eslint-disable-line no-console
      }
      results.push({
        ...base,
        ok: true,
        note: tlNote || (onRequirement || targetSeat.ownerPositionCode ? null
          : `${target.name} holds no seat and is not on this requirement, so it will not appear in their list until the requirement is assigned to them.`),
      });
    }

    if (action === 'assign') {
      const assigned = results.filter((x) => x.ok).map((x) => x.candidateName).filter(Boolean);
      if (assigned.length) {
        await notifyUsers([target.id], {
          title: `${assigned.length} candidate(s) assigned to you`,
          message: `${assigned.slice(0, 5).join(', ')}${assigned.length > 5 ? ` +${assigned.length - 5} more` : ''} — assigned by ${user.name}`,
          exceptUserId: user.id,
        });
      }
    }

    const okCount = results.filter((x) => x.ok).length;
    return res.json({
      action,
      stage: action === 'stage' ? b.stage : undefined,
      recruiter: target ? { id: target.id, name: target.name } : undefined,
      total: results.length,
      ok: okCount,
      failed: results.length - okCount,
      results,
    });
  } catch (err) {
    return next(err);
  }
});

// MOVE TO ANOTHER REQUIREMENT (audit P3.7, founder 2026-11-17 "build what is not built"): the person fits another job better. The
// person is added to the new job as a NEW application (its own history, Fit, override reason, same-client check - the same rules as
// any add), and the old application is closed as "Moved to <new job>" with the reason, so both histories stay and the reports
// count it as a move, not a silent disappearance. A placed person (offer accepted / joined) is never moved.
router.post('/:id/move', async (req, res, next) => {
  try {
    const b = req.body || {};
    const reason = String(b.reason || '').trim();
    if (reason.length < 5) return res.status(400).json({ error: 'Say why the person moves to the other requirement.' });
    const old = await prisma.application.findUnique({ where: { id: req.params.id }, include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } } });
    if (!old) return res.status(404).json({ error: 'Application not found' });
    if (!applicationInScope(req.user, old)) return res.status(403).json(OUT_OF_SCOPE);
    if (['OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(old.stage)) return res.status(409).json({ error: `${old.candidate.name} is already placed on this job (${stageLabel(old.stage)}); they cannot be moved.` });
    if (String(b.requirementId || '') === old.requirementId) return res.status(400).json({ error: 'Pick a different requirement.' });
    const target = await prisma.requirement.findUnique({ where: { id: String(b.requirementId || '') } });
    if (!target) return res.status(404).json({ error: 'Pick the requirement to move to.' });
    const reqInScope = await prisma.requirement.count({ where: { AND: [{ id: target.id }, require('../utils/scope').requirementWhere(req.user)] } }); // eslint-disable-line global-require
    if (!reqInScope) return res.status(403).json(OUT_OF_SCOPE);
    const dupBody = await require('../utils/applicationDup').alreadyAppliedBody(req.user, old.candidate, target, null); // eslint-disable-line global-require
    if (dupBody) return res.status(409).json(dupBody);
    const jobNo = await jobRefusalFor(target);
    if (jobNo) return res.status(jobNo.status).json(jobNo.body);
    const fit = await fitAtAdd(req.user, old.candidate, target);
    const override = fit.overrideWhy && fit.overrideWhy.length ? { reason: `Moved from ${old.requirement.reqCode || old.requirement.title}: ${reason}`.slice(0, 300), why: fit.overrideWhy } : null;
    const targetName = target.reqCode || target.title;
    const waiting = await require('../utils/applicationDup').portalWaiting(req.user, old.candidateId, target.id); // eslint-disable-line global-require
    if (waiting) {
      const dupHold = await portalDupHold(waiting, old.candidate);
      if (dupHold) return res.status(dupHold.status).json(dupHold.body);
      const no = target.internal || !target.clientId ? null : await require('../utils/clientNo').blockFor(old.candidateId, target.clientId); // eslint-disable-line global-require
      if (no) return res.status(409).json({ error: require('../utils/clientNo').message(no, old.candidate.name), code: 'NOT_FOR_THIS_CLIENT' }); // eslint-disable-line global-require
    }
    // 1. close the old one (the same stage rules as any reject: whose step it is now)
    if (old.stage !== 'REJECTED') {
      const closed = await applyStageMove(req.user, old.id, {
        stage: 'REJECTED', rejectedBy: 'Internal', reasonCategory: 'Moved to another requirement', reasonDetail: `Moved to ${targetName}: ${reason}`, rejectKind: 'not_suitable',
      });
      if (closed.status >= 300) return res.status(closed.status).json(closed.body);
    }
    // 2. the new application
    const cameFrom = `Moved from ${old.requirement.reqCode || old.requirement.title}: ${reason}`;
    const created = waiting
      ? await takeInFromPortal(req.user, waiting, { candidate: old.candidate, requirement: target, comment: cameFrom, override })
      : await addApplication(req.user, { candidate: old.candidate, requirement: target, comment: cameFrom, fit, override, owner: old.ownerRecruiterId || null });
    await logAudit({ userId: req.user.id, action: 'Candidate moved to another requirement', entity: 'Application', entityId: created.id, fromValue: old.requirement.reqCode || old.requirement.title, toValue: targetName, reason });
    return res.status(201).json({ ok: true, from: old.id, to: created.id, message: `${old.candidate.name} is moved to ${targetName}. The old application is closed as "Moved".` });
  } catch (err) { return next(err); }
});

// REMOVE A WRONG APPLICATION (owner 2026-12-29): Super Admin only; kept 90 days in the Recycle bin, then gone. See utils/removeApplication.js.
router.post('/:id/remove-wrong', async (req, res, next) => {
  try {
    const out = await require('../utils/removeApplication').removeWrong(req.user, req.params.id, req.body); // eslint-disable-line global-require
    return res.status(out.status).json(out.body);
  } catch (err) { return next(err); }
});

router.patch('/:id/stage', async (req, res, next) => {
  try {
    // OUTSIDE YOUR AREA FIRST (lifecycle test 2026-11-17): somebody who cannot see this candidate is told so before any form check
    // ("say whose decision the rejection was") - the answer must not depend on how complete their request was.
    // (the SAME rule and record shape applyStageMove checks below - applicationInScope - only earlier)
    const pre = await prisma.application.findUnique({
      where: { id: req.params.id },
      include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
    });
    if (!pre) return res.status(404).json({ error: 'Application not found' });
    if (!applicationInScope(req.user, pre)) return res.status(403).json(OUT_OF_SCOPE);
    const out = await applyStageMove(req.user, req.params.id, req.body);
    return res.status(out.status).json(out.body);
  } catch (err) {
    return next(err);
  }
});

// EDIT THE REASON OF A REJECTION (user 2026-12-23: a recruiter rejected someone and then had no way to put the right words on it).
// The same rejection, not a second one: the latest history entry into REJECTED takes the new decision and words (filed under "Other",
// as "Write my own reason" does). What it said before is kept in the audit log. Nothing is sent to anyone and the step does not change.
router.patch('/:id/rejection', async (req, res, next) => {
  try {
    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
    });
    if (!app) return res.status(404).json({ error: 'Application not found' });
    if (!applicationInScope(req.user, app)) return res.status(403).json(OUT_OF_SCOPE);
    if (app.stage !== 'REJECTED') return res.status(409).json({ error: 'This person is not rejected here, so there is no rejection reason to edit.' });
    const ev = await prisma.applicationStageEvent.findFirst({ where: { applicationId: app.id, toStage: 'REJECTED' }, orderBy: { createdAt: 'desc' } });
    if (!ev) return res.status(404).json({ error: 'No rejection record was found to edit.' });
    const rj = require('../utils/rejections'); // eslint-disable-line global-require
    if (!rj.mayEditReason(req.user, { byUserId: ev.actorUserId })) return res.status(403).json({ error: 'Only the person who rejected, or a team lead, can edit this reason.' });
    // the same rule as rejecting at the step the person was at (after the client, that is the BDE TL's)
    const refusal = await canMoveToStage(req.user, 'REJECTED', { fromStage: ev.fromStage, internal: hiringTypeOf(app, app.requirement) === 'TeamLink Internal Hire' });
    if (refusal) return res.status(refusal.status).json(refusal.body);
    const side = String((req.body && req.body.rejectedBy) || '').trim();
    if (!REJECTED_BY.includes(side)) return res.status(400).json({ error: `Say whose decision the rejection was: ${REJECTED_BY.map((s) => REJECTED_BY_LABEL[s]).join(', ')}.` });
    const why = String((req.body && req.body.reason) || '').trim().slice(0, 500);
    if (!why) return res.status(400).json({ error: 'Write the reason.' });
    const words = (s, c, d, m) => [REJECTED_BY_LABEL[s] || s, c, d, m && m !== d ? m : null].filter(Boolean).join(' · ').slice(0, 600);
    // what the client said (the event's comment) stays; a comment that only repeated the old reason goes with it
    const kept = ev.comment && ev.comment !== ev.reasonDetail ? ev.comment : null;
    await prisma.applicationStageEvent.update({ where: { id: ev.id }, data: { actorSide: side, reasonCategory: 'Other', reasonDetail: why, comment: kept } });
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Rejection reason edited', entity: 'Application', entityId: app.id,
      fromValue: words(ev.actorSide, ev.reasonCategory, ev.reasonDetail, ev.comment), toValue: words(side, 'Other', why),
    });
    rj.invalidate();
    return res.json({ ok: true, message: 'Reason updated.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
// Re-exported from the engine so any older importer of this name keeps
// working and there is still only ONE table.
module.exports.STAGE_OWNERS = require('../utils/permissions').STAGE_OWNERS;
module.exports.applyStageMove = applyStageMove;
module.exports.jobRefusalFor = jobRefusalFor;
module.exports.parseReceivedDay = parseReceivedDay;
module.exports.addApplication = addApplication;
module.exports.fitAtAdd = fitAtAdd; // B9.11: Add Candidate → "Apply to job" asks the same override reason

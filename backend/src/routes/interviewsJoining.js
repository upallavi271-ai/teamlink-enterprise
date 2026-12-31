// ---------------------------------------------------------------------------
// Interviews & Joining — Interview Feedback, Offers, Joining, Internal Hiring.
//
// Mounted alongside routes/atsExtras.js on /api/ats (the Interview Calendar
// itself lives there). The three things this file is careful about:
//
//   1. STATUS vs RESULT. Where the interview IS (Scheduled … Feedback
//      Submitted … Cancelled) is not what it DECIDED (Selected / Rejected /
//      Hold). They are separate columns and nothing here mixes them.
//
//   2. INTERNAL feedback vs CLIENT feedback. Two rows in InterviewFeedback on
//      the same interview, never merged — and neither is ever merged with the
//      AI interview score, which stays on Application.aiInterviewScore and is
//      shown only on the calendar's AI tab.
//
//   3. CLIENT PLACEMENT vs TEAMLINK INTERNAL HIRE. A client placement joins
//      the client and hands off to Accounts (invoice -> receivable). An
//      internal hire becomes a TeamLink employee in HRMS. NEITHER path ever
//      runs the other's step: a placed candidate is never pushed into HRMS,
//      and an internal hire never raises an invoice.
//
// Permissions come from THE engine (utils/permissions.js) and data scope from
// utils/scope.js — a recruiter sees their own, a TL their department's, a BDE
// their clients', a client their own company's, a candidate their own.
// ---------------------------------------------------------------------------

const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct } = require('../middleware/auth');
const { applicationWhere, atsScopeOf: scopeOf, OUT_OF_SCOPE } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const JRULE = require('../utils/joinedRule');
const { notifyUsers } = require('../utils/notify');
const { withClientBdes } = require('../utils/clientBdes');
const {
  interviewStatusLabel, stageLabel, INTERVIEW_RECOMMENDATIONS, normalizeRecommendation,
} = require('../utils/atsVocab');
const {
  INTERNAL_HIRE, HIRING_TYPES, OFFER_STATUSES, DOCUMENT_STATUSES,
  hiringTypeOf, isInternalHire, createHrmsEmployee, onApplicationJoined,
  stageAllowedForHiringType, dateYearProblem,
} = require('../utils/joining');
const { REJECTED_BY, REJECTED_BY_LABEL } = require('../utils/atsVocab');
const { stepShown, leftAfterJoining: leftAfterJoiningApp, dropWords } = require('../utils/atsVocab'); // the Dropped step (one helper for every list)
const RPL = require('../joindrop/replacement'); // who replaced whom
// §32 — every stage these routes move writes Pipeline History, candidate
// communications, follow-ups and the next person's notification.
const { recordWorkflowMove } = require('../utils/stageEvents');
// Guarantee / replacement after a client joining (the actual workflow,
// 2026-09-29): guarantee days from the client's agreed terms; a placement who
// leaves inside them is flagged "Replacement Due" on Application.joiningStatus.
const { guaranteeDaysOf } = require('../utils/workflowFlow');
const {
  guaranteeEndOf, JOINING_REPLACEMENT_DUE, JOINING_REPLACED, JOINING_LEFT_AFTER_GUARANTEE,
} = require('../utils/atsVocab');

const router = express.Router();
router.use(requireAuth);
router.use(require('../utils/applicationOwner').warmMiddleware); // eslint-disable-line global-require
router.use(requireProduct('ats'));

const FULL_INCLUDE = {
  candidate: true,
  requirement: { include: { client: true, recruiter: true, bde: true } },
  interviewFeedbacks: true,
};

// Every list and every single-record action runs through the same scope
// fragment as the rest of ATS. A record outside it is not "hidden" — the query
// never returns it, and the action is refused.
async function loadScoped(req, res) {
  const app = await prisma.application.findFirst({
    where: { id: req.params.id, ...applicationWhere(req.user) },
    include: FULL_INCLUDE,
  });
  if (!app) {
    const exists = await prisma.application.findUnique({ where: { id: req.params.id } });
    if (exists) res.status(403).json(OUT_OF_SCOPE);
    else res.status(404).json({ error: 'Application not found' });
    return null;
  }
  return app;
}

function ownerOf(app) {
  const r = app.requirement || {};
  const own = require('../utils/applicationOwner').ownerRecruiter(app); // eslint-disable-line global-require
  return (own && own.name) || (r.bde && r.bde.name) || r.tl || '—';
}

function feedbackOf(app, kind) {
  return (app.interviewFeedbacks || []).find((f) => f.kind === kind) || null;
}

// The Result of an interview: what the feedback recommended, else what the
// pipeline already decided. Legacy wording is read back as the current three.
function decisionOf(app) {
  const internal = feedbackOf(app, 'Internal');
  if (internal) return internal.recommendation;
  const legacy = normalizeRecommendation(app.interviewResult);
  if (legacy) return legacy;
  if (['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(app.stage)) return 'Selected';
  if (app.stage === 'REJECTED') return 'Rejected';
  if (app.stage === 'HOLD') return 'Hold';
  return '—';
}

function shapeFeedback(f) {
  if (!f) return null;
  return {
    id: f.id,
    kind: f.kind,
    technical: f.technical,
    communication: f.communication,
    experience: f.experience,
    roleFit: f.roleFit,
    overall: f.overall,
    recommendation: f.recommendation,
    submittedBy: f.submittedBy,
    createdAt: f.createdAt,
  };
}

// P2 (user, 2026-10-09): the BDE team never receives the internal panel's score,
// feedback or panel, nor the AI score. Outcome, status and CLIENT feedback stay.
function shapeRow(app, bdeView = false) {
  const row = shapeRowFull(app);
  if (bdeView) { delete row.score; delete row.internalFeedback; delete row.aiScore; delete row.panel; }
  return row;
}
const bdeViewOf = (user) => { const f = require('../utils/clientRedact').privacyFlagsFor(user); return !!(f && f.bde); }; // eslint-disable-line global-require

function shapeRowFull(app) {
  const req = app.requirement || {};
  return {
    id: app.id,
    interviewCode: app.interviewCode || `INT-${app.id.slice(-6).toUpperCase()}`,
    candidate: { id: app.candidate.id, name: app.candidate.name, email: app.candidate.email },
    // the four person filters on the Interview Calendar (2026-11-17): Specialization · Qualification · Designation · Experience band
    person: require('../utils/candidateFields').fieldsOf(app.candidate, require('../utils/candidateFields').labelsSync()), // eslint-disable-line global-require
    requirement: {
      id: req.id,
      title: req.title,
      department: req.department,
      tl: req.tl,
      internal: !!req.internal,
      salary: req.salary,
      client: req.client ? { id: req.client.id, name: req.client.name } : null,
      recruiter: require('../utils/applicationOwner').ownerRecruiter(app), // this candidate's recruiter = the owner (2026-10-29) // eslint-disable-line global-require
      bde: req.bde ? { id: req.bde.id, name: req.bde.name } : null,
    },
    hiringType: hiringTypeOf(app, req),
    stage: app.stage,
    // a person who joined and then left: every Interviews / Offers / Joining list and the calendar window say Dropped (the stage code stays Joined)
    stageLabel: stepShown(app, stageLabel(app.stage)),
    ...(leftAfterJoiningApp(app) ? { left: true, dropNote: dropWords(app.id) } : {}),
    interviewAt: app.interviewAt,
    interviewType: app.interviewType,
    interviewer: app.interviewer,
    round: app.interviewRound || 1,
    status: app.interviewStatus,
    statusLabel: interviewStatusLabel(app.interviewStatus, app.stage),
    score: app.interviewScore,
    result: decisionOf(app),
    internalFeedback: shapeFeedback(feedbackOf(app, 'Internal')),
    clientFeedback: shapeFeedback(feedbackOf(app, 'Client')),
    // The AI score travels as its own field and is never folded into either
    // feedback record — the calendar's AI tab is the only place it is acted on.
    aiScore: app.aiInterviewScore,
    offerStatus: app.offerStatus || 'Not Issued',
    offerDate: app.offerDate,
    offerNotes: app.offerNotes,
    offeredCtc: app.offeredCtc,
    documentsStatus: app.documentsStatus || 'Pending',
    joiningDate: app.joiningDate,
    joiningStatus: app.joiningStatus || 'Not Scheduled',
    billingStatus: app.billingStatus || (isInternalHire(app, req) ? 'Not Applicable' : 'Billing Pending'),
    hrmsEmployeeId: app.hrmsEmployeeId,
    offerAcceptedAt: app.offerAcceptedAt || null,
    joinedAt: app.joinedAt || null,
    owner: ownerOf(app),
  };
}

const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();
function filterOptionsFor(rows) {
  return {
    departments: uniq(rows.map((r) => r.requirement.department)),
    clients: uniq(rows.map((r) => r.requirement.client?.name)),
    requirements: uniq(rows.map((r) => r.requirement.title)),
    candidates: uniq(rows.map((r) => r.candidate.name)),
    recruiters: uniq(rows.map((r) => r.requirement.recruiter?.name)),
    tls: uniq(rows.map((r) => r.requirement.tl)),
    bdes: uniq(rows.map((r) => r.requirement.bde?.name)),
    hiringTypes: HIRING_TYPES,
  };
}

async function listScoped(req, where) {
  await JRULE.refresh().catch(() => null); // who left after joining (the Dropped step)
  const bdeView = bdeViewOf(req.user);
  const rows = await prisma.application.findMany({
    // AND, never a spread: a scope that is itself an OR (a seat-scoped lead)
    // must not be overwritten by a list's own OR.
    where: { AND: [applicationWhere(req.user), where] },
    include: FULL_INCLUDE,
    orderBy: { updatedAt: 'desc' },
  });
  return rows.map((a) => shapeRow(a, bdeView));
}

// SERVER PAGING (utils/intJoinList.js). The rows of ONE page, shaped exactly as
// listScoped() shapes them, in the order the list asked for. Scope is applied
// again, so an id outside the caller's area can never come back.
const IJ = require('../utils/intJoinList'); // eslint-disable-line import/order
async function rowsByIds(req, ids) {
  if (!ids.length) return [];
  await JRULE.refresh().catch(() => null);
  const bdeView = bdeViewOf(req.user);
  const apps = await prisma.application.findMany({
    where: { AND: [applicationWhere(req.user), { id: { in: ids } }] },
    include: FULL_INCLUDE,
  });
  const byId = new Map(apps.map((a) => [a.id, a]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((a) => shapeRow(a, bdeView));
}
// The list's rows: the whole array (no `page` in the query: the old answer, which
// the Excel export still uses), or one page + its counts. `done` = already answered.
async function listOrPage(req, res, where, kind) {
  const a = IJ.ask(req.query, req.user);
  if (!a) return { rows: await listScoped(req, where), paging: null, done: false };
  const pg = await IJ.pageOf(req, where, kind, a);
  if (a.idsOnly) { res.json({ ids: pg.ids }); return { done: true }; }
  return { rows: await rowsByIds(req, pg.ids), paging: pg.meta, done: false };
}

// ---------------------------------------------------------------------------
// Interview Feedback
//   Completed -> Feedback Pending -> Feedback Submitted -> Decision
// Internal feedback is submitted on the calendar or here; client feedback is
// submitted by the client, separately, and sits beside it.
// ---------------------------------------------------------------------------
router.get('/feedback', requirePerm('ats', 'interviews', 'Interview Feedback', 'view'), async (req, res) => {
  const got = await listOrPage(req, res, {
    OR: [
      { interviewStatus: { in: ['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED'] } },
      // A booked slot whose time has passed is owed feedback too, even when
      // nobody pressed Start / Complete (change list §11: "required after the
      // interview").
      { interviewStatus: { in: ['SCHEDULED', 'CONFIRMED', 'STARTED', 'RESCHEDULED'] }, interviewAt: { lt: new Date() } },
    ],
  }, 'feedback');
  if (got.done) return;
  const { rows, paging } = got;
  // B4: each row's panel (current round) with every person's own scorecard.
  // eslint-disable-next-line global-require
  const panels = await require('../utils/interviewPanel').panelsFor(rows.map((r) => ({ id: r.id, interviewRound: r.round, interviewer: r.interviewer, interviewFeedbacks: r.internalFeedback ? [{ ...r.internalFeedback, updatedAt: r.internalFeedback.createdAt }] : [] })));
  rows.forEach((r) => { r.panel = bdeViewOf(req.user) ? [] : (panels.get(r.id) || []); });
  if (paging) return res.json({ rows, ...paging, recommendations: INTERVIEW_RECOMMENDATIONS });
  res.json({ rows, filterOptions: filterOptionsFor(rows), recommendations: INTERVIEW_RECOMMENDATIONS });
});

function readRatings(body) {
  const out = {};
  ['technical', 'communication', 'experience', 'roleFit'].forEach((k) => {
    const v = body[k];
    if (v === '' || v == null) { out[k] = null; return; }
    const n = Math.round(Number(v));
    out[k] = Number.isNaN(n) ? null : Math.max(1, Math.min(5, n));
  });
  return out;
}

// CLIENT feedback. A client may only ever reach their own company's interview,
// and what they write is stored as its own record — it never overwrites, and
// is never averaged into, the internal panel's feedback.
router.post('/interviews/:id/client-feedback', requirePerm('ats', 'interviews', 'Client Feedback', 'create'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const s = scopeOf(req.user);
  if (s.role === 'CLIENT' && app.requirement.clientId !== s.clientId) {
    return res.status(403).json(OUT_OF_SCOPE);
  }
  if (!app.interviewStatus && app.interviewAt) app.interviewStatus = new Date(app.interviewAt).getTime() > Date.now() ? 'SCHEDULED' : 'COMPLETED'; // a date with no status acts as an interview (2026-12-07)
  if (!app.interviewStatus) return res.status(400).json({ error: 'No interview on this application' });
  // The short form (rating · strengths · concerns · decision), folded into
  // the same record — utils/shortFeedback.js.
  // eslint-disable-next-line global-require
  const SF = require('../utils/shortFeedback');
  const short = SF.fromShortForm(req.body);
  const shortProblem = SF.shortFormProblem(short);
  if (shortProblem) return res.status(400).json({ error: shortProblem });
  if (short) { req.body.overall = short.overall; Object.assign(req.body, short.ratings); }
  const overall = (req.body.overall || '').trim();
  if (!overall) return res.status(400).json({ error: 'Overall feedback is required' });
  const nextRound = req.body.nextRound === true; // the client wants another round (utils/feedbackSelect.js NEXT_ROUND)
  const recommendation = nextRound ? 'Next round' : normalizeRecommendation(req.body.recommendation);
  if (!recommendation) return res.status(400).json({ error: 'Recommendation must be Selected, Next round, Rejected or Hold' });

  {
    const OC = require('../utils/outcomeCorrection'); // eslint-disable-line global-require
    if (!nextRound && OC.contradicts(app.stage, recommendation)) return res.status(409).json({ error: OC.mayCorrect(req.user) ? `This person is at ${stageLabel(app.stage)}. To change the result, press "Correct result".` : OC.WHO, code: 'USE_CORRECT_RESULT' });
  }

  const data = {
    ...readRatings(req.body),
    overall,
    recommendation,
    submittedById: req.user.id,
    submittedBy: req.user.name,
    clientId: app.requirement.clientId,
  };
  await prisma.interviewFeedback.upsert({
    where: { applicationId_kind: { applicationId: app.id, kind: 'Client' } },
    create: { applicationId: app.id, kind: 'Client', ...data },
    update: data,
  });
  // every round and every edit kept (utils/feedbackHistory.js)
  await require('../utils/feedbackHistory').record(app.id, 'Client', app.interviewRound || 1, data, req.user).catch(() => {}); // eslint-disable-line global-require
  if (nextRound) await require('../utils/feedbackSelect').nextRoundFromFeedback(req.user, app.id, { kind: 'Client' }); // eslint-disable-line global-require
  else await require('../utils/feedbackSelect').selectFromFeedback(req.user, app.id, { kind: 'Client', recommendation }); // eslint-disable-line global-require
  if (!nextRound) await require('../calling/hooks').onInterviewFeedback({ applicationId: app.id, user: req.user }); // AI result call // eslint-disable-line global-require
  await logAudit({
    userId: req.user.id, action: `Client interview feedback submitted — ${recommendation}`,
    entity: 'Application', entityId: app.id, toValue: recommendation,
  });
  // The client's answer reaches everyone on the job, and the client's own BDE even when the job names none.
  try {
    const rq = app.requirement || {};
    // founder 2026-10-26: the client's feedback shows to the BDE, the BDE TL, the recruiter(s) and the TL; then the recruiter sends it to the candidate
    const bdeTls = rq.internal ? [] : await require('../utils/clientBdes').bdeTlIds().catch(() => []); // eslint-disable-line global-require
    await notifyUsers([...(await withClientBdes([rq.recruiterId, ...String(rq.recruiterIds || '').split(',').map((x) => x.trim()), rq.tlId, rq.bdeId], rq)), ...bdeTls], {
      title: `Client feedback: ${app.candidate ? app.candidate.name : 'Candidate'} — ${recommendation}`,
      message: `${rq.title || 'Requirement'}${rq.client ? ` — ${rq.client.name}` : ''}. Open Interview Feedback to see it. Recruiter: send it to the candidate from there.`,
      exceptUserId: req.user.id,
    });
  } catch (err) { console.error('[client-feedback] could not notify:', err.message); } // eslint-disable-line no-console
  // SECURITY (2026-10-13): a client / outside login gets a minimal acknowledgement, never the staff row
  // (internal panel note, interview score, candidate e-mail, salary, recruiter / TL names).
  if (s.role === 'CLIENT' || req.user.role === 'CLIENT' || req.user.atsRole === 'CLIENT') {
    return res.json({ ok: true, id: app.id, status: recommendation });
  }
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh, bdeViewOf(req.user)));
});

// The decision that closes the feedback loop. It moves the PIPELINE; it does
// not touch the interview's status, which stays Feedback Submitted.
const DECISION_STAGE = { Selected: 'SELECTED', Rejected: 'REJECTED', Hold: 'HOLD' };
// WHO MAY TAKE THE DECISION: Interview Feedback / approve as before, OR the person who OWNS that step of the pipeline (the BDE TL
// owns Selected on a client job - lifecycle test 2026-11-17: the BDE TL could mark Selected on the pipeline but got 403 here).
// The stage-owner rule itself (canMoveToStage) is checked again inside, with the real from-step.
async function decisionGate(req, res, next) {
  try {
    const P = require('../utils/permissions'); // eslint-disable-line global-require
    if (await P.can(req.user, 'ats', 'interviews', 'Interview Feedback', 'approve')) return next();
    const stage = DECISION_STAGE[normalizeRecommendation(req.body && req.body.decision)];
    if (stage && !(await P.canMoveToStage(req.user, stage, {}))) return next();
    return res.status(403).json({ error: "This action isn't included in your role's permissions" });
  } catch (e) { return next(e); }
}
router.post('/interviews/:id/decision', decisionGate, async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const decision = normalizeRecommendation(req.body.decision);
  if (!decision) return res.status(400).json({ error: 'Decision must be Selected, Rejected or Hold' });
  if (!feedbackOf(app, 'Internal') && !feedbackOf(app, 'Client') && app.interviewStatus !== 'FEEDBACK_SUBMITTED') {
    return res.status(409).json({ error: 'Record interview feedback before taking the decision' });
  }
  // The decision closes an INTERVIEW. Without this a stale Decision button
  // could pull a Joined (invoiced) candidate back to Selected.
  if (!['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'HOLD'].includes(app.stage)) {
    return res.status(409).json({ error: `The interview decision was already taken — this candidate is at ${stageLabel(app.stage)}` });
  }
  // STAGE OWNERSHIP — the same rule as the pipeline's own moves
  // (routes/applications.js applyStageMove -> permissions.js canMoveToStage):
  // Selected belongs to the client side / the leads, so a Recruiter or a BDE
  // cannot mark someone Selected from here either.
  // eslint-disable-next-line global-require
  const stageRefusal = await require('../utils/permissions').canMoveToStage(req.user, DECISION_STAGE[decision], { fromStage: app.stage, internal: isInternalHire(app, app.requirement) });
  if (stageRefusal) return res.status(stageRefusal.status).json(stageRefusal.body);
  // FROM HOLD the decision follows the same step-order rule as every other
  // move (e2e gap 15): someone put on hold at "Check by team lead" can't be
  // marked Selected from here. Super Admin / Admin stay exempt.
  // eslint-disable-next-line global-require
  if (app.stage === 'HOLD' && decision !== 'Rejected' && !require('../utils/permissions').stepFree(req.user)) {
    const parked = await prisma.applicationStageEvent.findFirst({
      where: { applicationId: app.id, toStage: 'HOLD' }, orderBy: { createdAt: 'desc' }, select: { fromStage: true },
    });
    // eslint-disable-next-line global-require
    const chain = require('../utils/atsVocab').stageMoveProblem('HOLD', DECISION_STAGE[decision], {
      internal: isInternalHire(app, app.requirement), resumeFrom: parked ? parked.fromStage : null,
    });
    if (chain) return res.status(409).json({ error: chain });
  }
  // A rejection says why and whose decision it was — the same rule as the
  // pipeline's own Reject (routes/applications.js applyStageMove).
  let rejectionSide = null;
  if (decision === 'Rejected') {
    rejectionSide = String(req.body.rejectedBy || '').trim();
    if (!REJECTED_BY.includes(rejectionSide)) {
      return res.status(400).json({ error: `Say whose decision the rejection was: ${REJECTED_BY.map((s) => REJECTED_BY_LABEL[s]).join(', ')}.` });
    }
    if (!String(req.body.reasonCategory || '').trim() && !String(req.body.reasonDetail || '').trim()) {
      return res.status(400).json({ error: 'Give a reason for the rejection.' });
    }
    // Change list §10/§11 (2026-10-03): the reject from Interview Feedback is
    // the SAME reject as everywhere else — the shared dialog's body (whose
    // decision · Not suitable / Do not use · reason · note · the client's own
    // words) goes through the pipeline's own reject (routes/applications.js
    // applyStageMove), which writes the rejection record, the "Do not use"
    // approval request and the candidate message. A note is required here too.
    if (!String(req.body.reasonDetail || '').trim()) {
      return res.status(400).json({ error: 'Add a short note saying what happened.' });
    }
    // eslint-disable-next-line global-require
    const { applyStageMove } = require('./applications');
    const out = await applyStageMove(req.user, app.id, {
      stage: 'REJECTED',
      rejectedBy: rejectionSide,
      rejectKind: req.body.rejectKind === 'do_not_use' ? 'do_not_use' : 'not_suitable',
      notForClient: req.body.notForClient === true, // "not for this client again" (utils/clientNo.js)
      reasonCategory: String(req.body.reasonCategory || '').trim(),
      reasonDetail: String(req.body.reasonDetail || '').trim(),
      comment: String(req.body.comment || '').trim() || undefined,
    });
    if (out.status !== 200) return res.status(out.status).json(out.body);
    await logAudit({
      userId: req.user.id, action: 'Interview decision — Rejected', entity: 'Application',
      entityId: app.id, fromValue: stageLabel(app.stage), toValue: stageLabel('REJECTED'),
    });
    const rejected = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
    return res.json(shapeRow(rejected));
  }
  // The stage and its history row are written TOGETHER (e2e gap 16): a crash
  // between the two used to leave Selected with no history row.
  const toStage = DECISION_STAGE[decision];
  const moveInfo = {
    user: req.user,
    existing: app,
    toStage,
    action: `Interview decision — ${decision}`,
    comment: req.body.comment,
    reasonCategory: req.body.reasonCategory,
    reasonDetail: req.body.reasonDetail,
    rejectionSide,
  };
  const changesStage = app.stage !== toStage;
  // eslint-disable-next-line global-require
  const eventData = changesStage ? await require('../utils/stageEvents').stageEventData(moveInfo) : null;
  const writes = [
    prisma.application.update({
      where: { id: app.id },
      data: {
        stage: toStage,
        hiringType: hiringTypeOf(app, app.requirement),
        ...(decision === 'Selected' ? { offerStatus: app.offerStatus || 'Not Issued' } : {}),
      },
    }),
  ];
  if (eventData) writes.push(prisma.applicationStageEvent.create({ data: eventData }));
  const [updated] = await prisma.$transaction(writes);
  await logAudit({
    userId: req.user.id, action: `Interview decision — ${decision}`, entity: 'Application',
    entityId: app.id, fromValue: stageLabel(app.stage), toValue: stageLabel(updated.stage),
  });
  await recordWorkflowMove({ ...moveInfo, application: updated, skipEvent: true });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

// ---------------------------------------------------------------------------
// Offers
//   Selected -> Offer (released) -> Offer Accepted -> Documents
// The offer is an "Internal Offer" when the hiring type says so; it is the
// same record, and the UI says which it is.
// ---------------------------------------------------------------------------
const OFFER_STAGES = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];

router.get('/offers', requirePerm('ats', 'interviews', 'Offers', 'view'), async (req, res) => {
  // §35 — an offer is a TeamLink INTERNAL-hire step. A selected client
  // placement goes to Joining (Client Joining) instead; client rows already
  // at an offer stage (written before this rule) still show, so nobody is
  // stranded.
  // THE ACTUAL WORKFLOW (2026-09-29): BOTH kinds of hire go Selected → Offer
  // → Offer Accepted → Joining. A client placement's offer is the client's,
  // RECORDED here (with the CTC the placement fee is worked out on); an
  // internal hire's is TeamLink's own. The row says which (hiringType).
  // B3: an offer whose time is up is Expired before the list is read.
  // eslint-disable-next-line global-require
  const OL = require('../utils/offerLink');
  await OL.expireDue().catch(() => 0);
  const got = await listOrPage(req, res, { stage: { in: OFFER_STAGES } }, 'offers');
  if (got.done) return;
  const { rows, paging } = got;
  // The current letter version per row (v2, expires, opened, signed).
  // Only rows that ever had a letter sent can have a version.
  const offered = rows.filter((r) => r.offerStatus && r.offerStatus !== 'Not Issued').map((r) => r.id);
  // (A page whose rows were never offered still carries offerVersion: null, as in the full list.)
  if (OL.ready() && (offered.length || paging)) {
    const vs = !offered.length ? [] : await prisma.offerVersion.findMany({
      where: { applicationId: { in: offered } },
      select: { applicationId: true, version: true, status: true, expiresAt: true, viewedAt: true, signedAt: true, pdfFile: true },
      orderBy: { version: 'desc' },
    });
    const cur = new Map();
    vs.forEach((v) => { if (!cur.has(v.applicationId)) cur.set(v.applicationId, v); });
    rows.forEach((r) => {
      const v = cur.get(r.id);
      r.offerVersion = v ? { version: v.version, status: v.status, expiresAt: v.expiresAt, viewedAt: v.viewedAt, signedAt: v.signedAt, hasPdf: !!v.pdfFile } : null;
    });
  }
  await require('../utils/clientTrack').attachTo(req.user, rows); // eslint-disable-line global-require
  // an offer put ON HOLD (utils/offerHold.js) carries the reason, who and when
  try { const holds = await require('../utils/offerHold').mapOf(rows.map((r) => r.id)); rows.forEach((r) => { if (holds.has(r.id)) r.offerHold = holds.get(r.id); }); } catch { /* shown without */ } // eslint-disable-line global-require
  // the latest counter-offer and the BGV overall per row (utils/atsOfferBgv.js)
  try {
    const XB = require('../utils/atsOfferBgv'); // eslint-disable-line global-require
    const ids = rows.map((r) => r.id);
    const [cts, bgv, need] = await Promise.all([XB.latestCounterMap(ids), XB.bgvMap(ids), XB.bgvNeededMap(rows.map((r) => r.requirement && r.requirement.id))]);
    rows.forEach((r) => {
      if (cts.has(r.id)) r.counterOffer = cts.get(r.id);
      const b = bgv.get(r.id);
      const needed = need.has(r.requirement && r.requirement.id);
      if (b || needed) r.bgv = { overall: b ? b.overall : 'Not started', needed };
    });
  } catch { /* shown without */ }
  const offerSettings = await OL.loadSettings();
  // eslint-disable-next-line global-require
  const candidateEmailsOn = await require('../utils/interviewNotices').candidateEmailsOn();
  if (paging) return res.json({ rows, ...paging, offerStatuses: [...OFFER_STATUSES, OL.OFFER_EXPIRED], documentStatuses: DOCUMENT_STATUSES, offerSettings, candidateEmailsOn });
  res.json({ rows, filterOptions: filterOptionsFor(rows), offerStatuses: [...OFFER_STATUSES, OL.OFFER_EXPIRED], documentStatuses: DOCUMENT_STATUSES, offerSettings, candidateEmailsOn });
});

// B3 (2026-10-06): offer versions, expiry and the candidate's signing link —
// the routes live in routes/offerStaffRoutes.js (mounted here, same scope).
require('./offerStaffRoutes')(router, { loadScoped });
// 2026-10-13: a CLIENT job's offer / joining letters come from the client (utils/clientTrack.js).
require('./clientTrackRoutes')(router, { loadScoped });
// Counter-offers, BGV, the industry checklist and its templates (routes/atsOfferBgvRoutes.js, utils/atsOfferBgv.js).
require('./atsOfferBgvRoutes')(router, { loadScoped });
// The offer letter that is mailed with the joining date: template, switch, preview, PDF, Send / Send again (utils/offerLetterMail.js).
require('./offerLetterMailRoutes')(router, { loadScoped });

// ---------------------------------------------------------------------------
// OFFER LETTER — template → approval → sent → the candidate accepts / declines
// (change list §12, 2026-10-03). No schema change:
//   Prepare     (Offers / edit)     offerStatus "Offer being prepared", the CTC,
//                                   offer date and proposed joining date saved;
//                                   the job's TL / STL is asked to approve.
//                                   (The candidate portal already reads
//                                   "Offer being prepared" for a Selected row.)
//   Approve & send (Offers / approve) the letter is filled from the template,
//                                   emailed through the candidate message queue
//                                   and shown on the candidate's portal page,
//                                   whose existing Accept / Decline buttons
//                                   answer it (routes/portal.js).
//   Send back   (Offers / approve)  back to "Not Issued" with the reason.
// The template is one AppSetting row ("offer-letter-template"), Admin-edited.
// ---------------------------------------------------------------------------
const OFFER_PREPARED = 'Offer being prepared';
const TEMPLATE_KEY = 'offer-letter-template';
const DEFAULT_TEMPLATE = [
  'Dear {{name}},',
  '',
  'We are happy to offer you the job of {{job}} at {{company}}.',
  '',
  'Annual CTC: {{ctc}}',
  'Joining date: {{joiningDate}}',
  'Place of work: {{location}}',
  '',
  '{{notes}}',
  '',
  'Please accept (sign on the offer link) or decline this offer, or tell your recruiter, by {{replyBy}}. After that date the offer expires.',
  '',
  'Best wishes,',
  '{{sender}}',
  'TeamLink',
].join('\n');

async function offerTemplate() {
  const row = await prisma.appSetting.findUnique({ where: { key: TEMPLATE_KEY } }).catch(() => null);
  try {
    const v = row ? JSON.parse(row.value) : null;
    if (v && typeof v.text === 'string' && v.text.trim()) return { text: v.text, updatedByName: row.updatedByName, updatedAt: row.updatedAt, custom: true };
  } catch { /* fall through to the default */ }
  return { text: DEFAULT_TEMPLATE, custom: false };
}

const inr = (n) => (Number(n) > 0 ? `₹${Math.round(Number(n)).toLocaleString('en-IN')}` : 'to be confirmed');
function fillLetter(text, app, sender, extra = {}) {
  const r = app.requirement || {};
  const plusDays = (d, n) => { const x = d ? new Date(d) : new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const tokens = {
    name: app.candidate ? app.candidate.name : '',
    job: r.title || '',
    company: r.internal ? 'TeamLink' : ((r.client && r.client.name) || ''),
    ctc: inr(app.offeredCtc),
    joiningDate: app.joiningDate || 'to be confirmed',
    location: r.location || (app.candidate && app.candidate.location) || 'to be confirmed',
    notes: app.offerNotes || '',
    offerDate: app.offerDate || new Date().toISOString().slice(0, 10),
    replyBy: extra.replyBy || plusDays(app.offerDate, 3),
    sender: (sender && sender.name) || 'Your recruiter',
    breakup: extra.breakup || '',
  };
  return String(text || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (tokens[k] == null ? '' : String(tokens[k])))
    .replace(/\n{3,}/g, '\n\n').trim();
}

router.get('/offers/letter-template', requirePerm('ats', 'interviews', 'Offers', 'view'), async (req, res) => {
  const t = await offerTemplate();
  res.json({ ...t, tokens: ['name', 'job', 'company', 'ctc', 'joiningDate', 'location', 'notes', 'offerDate', 'replyBy', 'sender'], canEdit: ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role) });
});

router.put('/offers/letter-template', requirePerm('ats', 'interviews', 'Offers', 'approve'), async (req, res) => {
  if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) return res.status(403).json({ error: 'Only an Admin can change the offer letter template.' });
  const text = String(req.body.text || '').trim();
  if (text.length < 20) return res.status(400).json({ error: 'The letter is too short — write at least a couple of lines.' });
  if (text.length > 8000) return res.status(400).json({ error: 'The letter is too long (8,000 characters at most).' });
  const before = await offerTemplate();
  await prisma.appSetting.upsert({
    where: { key: TEMPLATE_KEY },
    create: { key: TEMPLATE_KEY, value: JSON.stringify({ text }), updatedById: req.user.id, updatedByName: req.user.name },
    update: { value: JSON.stringify({ text }), updatedById: req.user.id, updatedByName: req.user.name },
  });
  await logAudit({ userId: req.user.id, action: 'Offer letter template changed', entity: 'AppSetting', entityId: TEMPLATE_KEY, fromValue: before.text.slice(0, 500), toValue: text.slice(0, 500) });
  res.json({ ...(await offerTemplate()), message: 'Saved. New offer letters use this text.' });
});

// The letter: the one that was sent, else a preview from the template.
router.get('/offers/:id/letter', requirePerm('ats', 'interviews', 'Offers', 'view'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const sent = await prisma.candidateMessage.findFirst({
    where: { applicationId: app.id, template: 'OFFER_LETTER' }, orderBy: { createdAt: 'desc' },
  });
  if (sent && app.offerStatus !== OFFER_PREPARED && app.stage !== 'SELECTED') {
    return res.json({ text: sent.body, sent: true, sentAt: sent.createdAt, status: sent.status, recipient: sent.recipient });
  }
  const t = await offerTemplate();
  const OTm = require('../utils/offerTemplates'); // eslint-disable-line global-require
  const picked = await OTm.pick(app, t.text); // several templates: the offer's own, the client's, the industry's, the default (audit 252)
  const block = await OTm.breakupText(app); // the salary breakup, when one was saved (audit 253)
  const withClauses = await require('../utils/atsPlus/offers').appendClauses(app, OTm.injectBreakup(fillLetter(picked.text, app, req.user, { breakup: block }), block, picked.text)); // the clause library (market wave 11.06)
  res.json({ text: withClauses.text, clauses: withClauses.used, sent: false, template: { id: picked.templateId, name: picked.templateName, why: picked.why }, hasBreakup: !!block });
});

router.post('/offers/:id/prepare', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  // B3: "Offer again" after an expired offer, or "Change offer" on one still
  // waiting for the candidate (it becomes the next version on approval).
  const reissue = app.stage === 'OFFER' && ['Offer Released', 'Offer Expired'].includes(app.offerStatus);
  if (app.stage !== 'SELECTED' && app.offerStatus !== 'Offer Declined' && !reissue) {
    return res.status(409).json({ error: `An offer comes after Selected — this candidate is at ${stageLabel(app.stage)}.` });
  }
  // CLIENT JOB: the CLIENT makes the offer letter (utils/clientTrack.js) - TeamLink does not prepare or send one.
  if (require('../utils/clientTrack').isClientJob(app) && !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) { // eslint-disable-line global-require
    return res.status(409).json({ error: "For a client requirement the client makes the offer letter. Ask the client's BDE to record it (Offers > Record the client's offer); then you share it with the candidate.", code: 'CLIENT_OFFER' });
  }
  const wrongBranch = stageAllowedForHiringType('OFFER', app, app.requirement);
  if (wrongBranch) return res.status(409).json({ error: wrongBranch });
  // CTC sanity (utils/ctcCheck.js): blocks a nonsense figure, asks "is this right?" for an odd one.
  const ctc = Number(req.body.offeredCtc);
  const ctcProblem = await require('../utils/ctcCheck').check(req.body.offeredCtc, req.body.confirmCtc); // eslint-disable-line global-require
  if (ctcProblem) return res.status(ctcProblem.status).json(ctcProblem.body);
  const offerDate = String(req.body.offerDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const joiningDate = req.body.joiningDate ? String(req.body.joiningDate).slice(0, 10) : null;
  if (joiningDate && Number.isNaN(new Date(joiningDate).getTime())) return res.status(400).json({ error: 'The joining date is not a date.' });
  // B9.10: a year like 2203 or 1954 is a slip, not a plan.
  const yearNo = dateYearProblem(joiningDate, 'joining date') || dateYearProblem(offerDate, 'offer date');
  if (yearNo) return res.status(400).json({ error: yearNo });
  await prisma.application.update({
    where: { id: app.id },
    data: {
      offerStatus: OFFER_PREPARED,
      offeredCtc: ctc,
      offerDate,
      offerNotes: String(req.body.offerNotes || '').trim().slice(0, 2000) || null,
      ...(joiningDate ? { joiningDate } : {}),
      hiringType: hiringTypeOf(app, app.requirement),
    },
  });
  await logAudit({ userId: req.user.id, action: 'Offer prepared — waiting for approval', entity: 'Application', entityId: app.id, fromValue: app.offerStatus || 'Not Issued', toValue: OFFER_PREPARED });
  // A changed offer withdraws the one the candidate holds: its link stops now.
  if (app.offerStatus === 'Offer Released') {
    // eslint-disable-next-line global-require
    const OL = require('../utils/offerLink');
    const cur = await OL.currentVersion(app.id);
    if (cur && cur.status === 'Sent') {
      await prisma.offerVersion.update({ where: { id: cur.id }, data: { status: 'Replaced', linkStoppedAt: new Date() } });
      await logAudit({ userId: req.user.id, action: `Offer v${cur.version} withdrawn — a changed offer is being prepared`, entity: 'OfferVersion', entityId: cur.id, fromValue: 'Sent', toValue: 'Replaced' });
    }
  }
  await guaranteeEvent(req.user, app, 'Offer prepared — waiting for approval', `CTC ${inr(ctc)}${joiningDate ? `, joining ${joiningDate}` : ''}`);
  // Who approves: the job's TL / STL (the same people the permission matrix
  // gives "approve" to). Without a TL on the job, nobody is guessed — the
  // offer waits on the Offers screen for any approver.
  const r = app.requirement || {};
  // An internal job's offer is HR's to approve and send (2026-11-03: HR runs internal hiring start to end) - no TL is asked.
  if (!r.internal) await notifyUsers([r.tlId, r.stlId], {
    title: `✍️ Offer to approve: ${app.candidate.name}`,
    message: `${r.title} — ${r.internal ? 'TeamLink' : (r.client && r.client.name) || ''}. CTC ${inr(ctc)}. Open Offers → Approve & send.`,
    exceptUserId: req.user.id,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({ ...shapeRow(fresh), message: r.internal ? `Offer for ${app.candidate.name} is ready. Approve & send it from Offers.` : `Offer for ${app.candidate.name} is ready. Waiting for approval.` });
});

router.post('/offers/:id/send-back', requirePerm('ats', 'interviews', 'Offers', 'approve'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (app.offerStatus !== OFFER_PREPARED) return res.status(409).json({ error: 'This offer is not waiting for approval.' });
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Say what to change before it can be approved.' });
  await prisma.application.update({ where: { id: app.id }, data: { offerStatus: 'Not Issued' } });
  await logAudit({ userId: req.user.id, action: `Offer sent back — ${reason}`, entity: 'Application', entityId: app.id, fromValue: OFFER_PREPARED, toValue: 'Not Issued', reason });
  await guaranteeEvent(req.user, app, 'Offer sent back for changes', reason);
  const r = app.requirement || {};
  await notifyUsers([r.recruiterId, ...String(r.recruiterIds || '').split(',').map((s) => s.trim())], {
    title: `Offer sent back: ${app.candidate.name}`, message: `${req.user.name}: ${reason}`, exceptUserId: req.user.id,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({ ...shapeRow(fresh), message: 'Sent back to the recruiter with your note.' });
});

// Approve & send. Also the old "Release offer" call, which now needs the
// approver's right too — an offer never reaches a candidate unapproved.
async function approveAndSend(req, res) {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (app.stage !== 'SELECTED' && app.offerStatus !== 'Offer Declined' && !(app.stage === 'OFFER' && [OFFER_PREPARED, 'Offer Expired'].includes(app.offerStatus))) {
    return res.status(409).json({ error: `An offer follows Selected — this candidate is at ${stageLabel(app.stage)}` });
  }
  // §35 — the same hiring-type rule the pipeline enforces. This route used to
  // skip it, so a client placement could be walked through Offer here.
  // CLIENT JOB: the CLIENT makes the offer letter (utils/clientTrack.js) - TeamLink does not prepare or send one.
  if (require('../utils/clientTrack').isClientJob(app) && !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) { // eslint-disable-line global-require
    return res.status(409).json({ error: "For a client requirement the client makes the offer letter. Ask the client's BDE to record it (Offers > Record the client's offer); then you share it with the candidate.", code: 'CLIENT_OFFER' });
  }
  const wrongBranch = stageAllowedForHiringType('OFFER', app, app.requirement);
  if (wrongBranch) return res.status(409).json({ error: wrongBranch });
  const ctc = Number(req.body.offeredCtc != null && req.body.offeredCtc !== '' ? req.body.offeredCtc : app.offeredCtc);
  if (!(ctc > 0)) return res.status(400).json({ error: 'An offered CTC is required' });
  // A CTC typed here (not the one already saved on the offer) gets the same sanity check as "Prepare offer".
  if (!require('../utils/ctcCheck').isBlank(req.body.offeredCtc)) { // eslint-disable-line global-require
    const ctcProblem = await require('../utils/ctcCheck').check(req.body.offeredCtc, req.body.confirmCtc); // eslint-disable-line global-require
    if (ctcProblem) return res.status(ctcProblem.status).json(ctcProblem.body);
  }
  const offerDate = req.body.offerDate || app.offerDate || new Date().toISOString().slice(0, 10);
  const offerNotes = req.body.offerNotes != null ? (String(req.body.offerNotes).trim() || null) : (app.offerNotes || null);
  const hiringType = hiringTypeOf(app, app.requirement);
  // B9.10: a year like 2203 or 1954 is a slip, not a plan.
  const relYearNo = dateYearProblem(req.body.joiningDate ? String(req.body.joiningDate).slice(0, 10) : null, 'joining date') || dateYearProblem(offerDate, 'offer date');
  if (relYearNo) return res.status(400).json({ error: relYearNo });
  await prisma.application.update({
    where: { id: app.id },
    data: {
      stage: 'OFFER',
      hiringType,
      offerStatus: 'Offer Released',
      offerDate,
      offeredCtc: ctc,
      offerNotes,
      ...(req.body.joiningDate ? { joiningDate: String(req.body.joiningDate).slice(0, 10) } : {}),
      documentsStatus: app.documentsStatus || 'Pending',
      joiningStatus: app.joiningStatus || 'Not Scheduled',
      billingStatus: hiringType === INTERNAL_HIRE ? 'Not Applicable' : 'Billing Pending',
    },
  });
  // The letter, filled from the template and sent to the candidate.
  let letter = null;
  let offerLinkInfo = null;
  try {
    const sentApp = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
    const t = await offerTemplate();
    // B3: the letter is version N of this offer, with an expiry and the
    // candidate's own signing link (utils/offerLink.js).
    // eslint-disable-next-line global-require
    const OL = require('../utils/offerLink');
    const { expiryDays } = await OL.loadSettings();
    const replyBy = new Date(Date.now() + expiryDays * 86400000 + 330 * 60000).toISOString().slice(0, 10);
    const OTm = require('../utils/offerTemplates'); // eslint-disable-line global-require
    const picked = await OTm.pick(sentApp, t.text);
    const block = await OTm.breakupText(sentApp);
    const text = (await require('../utils/atsPlus/offers').appendClauses(sentApp, OTm.injectBreakup(fillLetter(picked.text, sentApp, req.user, { replyBy, breakup: block }), block, picked.text))).text; // + the matching clauses (market wave 11.06)
    const made = await OL.createVersion(sentApp, { letterText: text, actor: req.user }).catch((e) => { console.error('[offers] version:', e.message); return null; }); // eslint-disable-line no-console
    offerLinkInfo = made ? { version: made.version.version, expiresAt: made.version.expiresAt, url: made.token ? OL.linkUrl(req, made.token) : null } : null;
    const body = offerLinkInfo && offerLinkInfo.url ? `${text}\n\nRead and sign your offer here: ${offerLinkInfo.url}` : text;
    // eslint-disable-next-line global-require
    const IN = require('../utils/interviewNotices');
    letter = await IN.queueCandidateEmail(sentApp, {
      template: 'OFFER_LETTER', label: 'Offer letter', subject: `Your offer — ${sentApp.requirement.title}`, body, actor: req.user,
    });
    const candUsers = await prisma.user.findMany({ where: { candidateId: app.candidateId, status: 'Active' }, select: { id: true } });
    await notifyUsers(candUsers.map((u) => u.id), {
      title: `🎉 You have an offer: ${sentApp.requirement.title}`,
      message: 'Open your TeamLink page to read it and press Accept or Decline.',
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[offers] could not send the letter:', err.message);
  }
  await logAudit({
    userId: req.user.id,
    action: hiringType === INTERNAL_HIRE ? 'Internal offer released' : 'Offer released',
    entity: 'Application', entityId: app.id, fromValue: stageLabel(app.stage), toValue: 'Offer',
  });
  await recordWorkflowMove({
    user: req.user, existing: app, toStage: 'OFFER',
    action: hiringType === INTERNAL_HIRE ? 'Internal offer approved and sent' : 'Offer approved and sent',
    comment: offerNotes,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({
    ...shapeRow(fresh),
    letterId: letter ? letter.id : null,
    offerLink: offerLinkInfo,
    message: letter && letter.status === 'QUEUED'
      ? `Offer approved and sent to ${app.candidate.name}. Waiting for their answer.`
      // eslint-disable-next-line no-nested-ternary
      : `Offer approved. ${app.candidate.name} sees it on their TeamLink page${letter && letter.status === 'NOT_SENT_SWITCHED_OFF' ? ' (candidate emails are switched off, so no mail went out)' : letter && letter.recipient ? ' (email is not set up, so no mail went out)' : ' — there is no email on their record'}.`,
  });
}
router.post('/offers/:id/approve', requirePerm('ats', 'interviews', 'Offers', 'approve'), approveAndSend);
router.post('/offers/:id/release', requirePerm('ats', 'interviews', 'Offers', 'approve'), approveAndSend);
// OFFER ON HOLD (utils/offerHold.js, audit 126): the candidate / client asks to wait. The offer keeps its status; the reason shows.
router.post('/offers/:id/hold', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return undefined;
  const reason = String((req.body || {}).reason || '').trim();
  if (reason.length < 5) return res.status(400).json({ error: 'Say why the offer is on hold (for example, "Candidate asked for 2 weeks to decide").' });
  if (['OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(app.stage)) return res.status(409).json({ error: 'This offer is already accepted.' });
  const H = require('../utils/offerHold'); // eslint-disable-line global-require
  await H.put(app.id, reason, req.user.name);
  await logAudit({ userId: req.user.id, action: 'Offer put on hold', entity: 'Application', entityId: app.id, toValue: app.offerStatus || null, reason });
  return res.json({ ok: true, offerHold: await H.of(app.id) });
});
router.post('/offers/:id/release-hold', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return undefined;
  const H = require('../utils/offerHold'); // eslint-disable-line global-require
  const h = await H.of(app.id);
  if (!h) return res.status(400).json({ error: 'This offer is not on hold.' });
  await H.release(app.id);
  await logAudit({ userId: req.user.id, action: 'Offer hold released', entity: 'Application', entityId: app.id, fromValue: h.reason });
  return res.json({ ok: true });
});

router.post('/offers/:id/accept', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (app.offerStatus !== 'Offer Released') {
    return res.status(409).json({ error: `Only a released offer can be accepted — this one is ${app.offerStatus || 'Not Issued'}` });
  }
  // eslint-disable-next-line global-require
  const OLa = require('../utils/offerLink');
  if (await OLa.isExpired(app.id)) {
    return res.status(409).json({ error: 'This offer has expired, so it cannot be accepted. Use "Offer again" to send a new version.' });
  }
  await prisma.application.update({
    where: { id: app.id },
    data: {
      stage: 'OFFER_ACCEPTED',
      offerStatus: 'Offer Accepted',
      offerAcceptedAt: new Date(),
      documentsStatus: app.documentsStatus === 'Verified' ? 'Verified' : (app.documentsStatus || 'Pending'),
    },
  });
  await logAudit({
    userId: req.user.id, action: 'Offer accepted', entity: 'Application', entityId: app.id,
    fromValue: 'Offer Released', toValue: 'Offer Accepted',
  });
  await OLa.markCurrent(app.id, 'Accepted', { via: `recorded by ${req.user.name}` });
  await require('../utils/clientTrack').onCandidateAnswer(app.id, 'Accepted', { via: `recorded by ${req.user.name}`, actor: req.user }); // eslint-disable-line global-require
  await recordWorkflowMove({ user: req.user, existing: app, toStage: 'OFFER_ACCEPTED', action: 'Offer accepted' });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

// Declining an offer does NOT silently reject the candidate — it records the
// decline and leaves the pipeline where a human can decide what happens next.
router.post('/offers/:id/decline', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const reason = (req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'A reason is required' });
  await prisma.application.update({
    where: { id: app.id },
    data: { offerStatus: 'Offer Declined', offerNotes: reason },
  });
  await logAudit({
    userId: req.user.id, action: `Offer declined — ${reason}`, entity: 'Application',
    entityId: app.id, fromValue: app.offerStatus || 'Not Issued', toValue: 'Offer Declined',
  });
  // eslint-disable-next-line global-require
  await require('../utils/offerLink').markCurrent(app.id, 'Declined', { via: `recorded by ${req.user.name}`, reason });
  await require('../utils/clientTrack').onCandidateAnswer(app.id, 'Declined', { via: `recorded by ${req.user.name}`, reason, actor: req.user }); // eslint-disable-line global-require
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

router.post('/offers/:id/documents', requirePerm('ats', 'interviews', 'Offers', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const status = req.body.documentsStatus;
  if (!DOCUMENT_STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown document status' });
  if (app.offerStatus !== 'Offer Accepted' && status !== 'Pending') {
    return res.status(409).json({ error: 'Documents are collected after the offer is accepted' });
  }
  await prisma.application.update({ where: { id: app.id }, data: { documentsStatus: status } });
  await logAudit({
    userId: req.user.id, action: `Joining documents ${status.toLowerCase()}`, entity: 'Application',
    entityId: app.id, fromValue: app.documentsStatus || 'Pending', toValue: status,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

// ---------------------------------------------------------------------------
// Joining
//   Documents -> Joining Scheduled -> Joined
// and, for a client placement only, straight on into Accounts:
//   Candidate Joined -> Billing Pending -> Invoice -> Receivable
// ---------------------------------------------------------------------------
async function mayInvoiceAmounts(user) {
  // eslint-disable-next-line global-require
  const P = require('../utils/permissions');
  if (['SUPER_ADMIN', 'ADMIN'].includes(user.role)) return true;
  if (['MANAGER', 'ASSISTANT_MANAGER'].includes(P.roleForProduct(user, 'ats'))) return true;
  if (await P.can(user, 'accounts', 'accounts', 'Invoices', 'view').catch(() => false)) return true;
  return !!(await P.can(user, 'ats', 'clients', 'Client Invoice Amount', 'view').catch(() => false));
}
router.get('/joining', requirePerm('ats', 'interviews', 'Joining', 'view'), async (req, res) => {
  // §35 — two ways in. A CLIENT PLACEMENT comes straight from Selected (Client
  // Joining: the client confirms the date, then Accounts invoices). A TeamLink
  // INTERNAL HIRE comes from Offer Accepted (its offer lives on Offers).
  // Both kinds of hire reach Joining from Offer Accepted (the actual
  // workflow). A client placement then runs its guarantee period and hands
  // over to Accounts; an internal hire goes on to HRMS.
  const got = await listOrPage(req, res, { stage: { in: ['OFFER_ACCEPTED', 'JOINED', 'HIRED'] } }, 'joining');
  if (got.done) return;
  await JRULE.refresh();
  const { rows, paging } = got;
  const clientIds = [...new Set(rows.map((r) => r.requirement.client && r.requirement.client.id).filter(Boolean))];
  const terms = clientIds.length
    ? await prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, guaranteePeriod: true } })
    : [];
  const periodOf = new Map(terms.map((c) => [c.id, c.guaranteePeriod]));
  // The invoice raised on joining, so the Joining table can show the Accounts
  // hand-off rather than claiming it happened.
  const invoices = await prisma.invoice.findMany({
    where: { candidateId: { in: rows.map((r) => r.candidate.id) } },
  });
  // Joining checklist (change list §12): the confirmation call is a Pipeline
  // History row ("Joining confirmation call — …"), read back here.
  const calls = rows.length
    ? await prisma.applicationStageEvent.findMany({
      where: { applicationId: { in: rows.map((r) => r.id) }, action: { startsWith: 'Joining confirmation call' } },
      select: { applicationId: true, createdAt: true, comment: true, actorName: true },
      orderBy: { createdAt: 'desc' },
    })
    : [];
  const callOf = new Map();
  calls.forEach((c) => { if (!callOf.has(c.applicationId)) callOf.set(c.applicationId, c); });
  const DAYMS = 86400000;
  const replTags = await RPL.tags(req.user, rows.map((r) => r.id)).catch(() => new Map()); // "Replacement for ..." / "Replaced by ..."
  const withInvoice = rows.map((r) => {
    const inv = invoices.find((i) => i.candidateId === r.candidate.id && i.requirementId === r.requirement.id);
    const period = r.requirement.client ? periodOf.get(r.requirement.client.id) : null;
    const gDays = r.hiringType === INTERNAL_HIRE ? null : guaranteeDaysOf(period);
    const gEnd = ['JOINED', 'HIRED'].includes(r.stage) ? guaranteeEndOf(r, gDays) : null;
    const call = callOf.get(r.id);
    const waitingSince = r.offerAcceptedAt || null;
    return {
      ...r,
      // "Waiting to join": accepted, not joined, not dropped — oldest first.
      waitingToJoin: r.stage === 'OFFER_ACCEPTED' && !['Joined', 'Dropped'].includes(r.joiningStatus),
      // joined, then left (the record says Dropped): shown under "Left / did not join", not Joined (utils/joinedRule.js)
      leftAfterJoining: ['JOINED', 'HIRED'].includes(r.stage) && JRULE.excluded(r.id),
      ...RPL.put({}, replTags.get(r.id)),
      waitingSince,
      daysWaiting: waitingSince ? Math.max(0, Math.floor((Date.now() - new Date(waitingSince).getTime()) / DAYMS)) : null,
      call: call ? { at: call.createdAt, note: call.comment, by: call.actorName } : null,
      guaranteeDaysLeft: gEnd ? Math.ceil((gEnd.getTime() - Date.now()) / DAYMS) : null,
      // NOT "guaranteePeriod": that key marks a CLIENT row for
      // utils/clientRedact.js, which then cut this whole joining row down to
      // { id, status } for every login outside the client desk (recruiters
      // saw an empty Joining screen).
      guaranteeTerm: r.hiringType === INTERNAL_HIRE ? null : (period || null),
      guaranteeDays: gDays,
      guaranteeEnds: gEnd ? gEnd.toISOString().slice(0, 10) : null,
      inGuarantee: !!gEnd && gEnd >= new Date() && ![JOINING_REPLACEMENT_DUE, JOINING_REPLACED, JOINING_LEFT_AFTER_GUARANTEE].includes(r.joiningStatus),
      invoice: inv
        ? {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          amount: inv.amount,
          gst: inv.gst,
          tds: inv.tds,
          // amount + GST - TDS — utils/accounts.js invoiceTotal, the one
          // definition of what the client actually transfers.
          total: Math.round((Number(inv.amount) + Number(inv.gst) - Number(inv.tds)) * 100) / 100,
          feePercent: inv.feePercent,
          gstPercent: inv.gstPercent,
          tdsPercent: inv.tdsPercent,
          offeredCtc: inv.offeredCtc,
          invoiceDate: inv.invoiceDate,
          dueDate: inv.dueDate,
          status: inv.status,
        }
        : null,
    };
  });
  // 2026-10-13: the client-hiring steps on each row, and the invoice AMOUNTS only for the people who may see them
  // (Admin, Accounts, Manager, a BDE with the 'Client Invoice Amount' tick); everyone else sees the status.
  await require('../utils/clientTrack').attachTo(req.user, withInvoice); // eslint-disable-line global-require
  // BGV overall per row: a joining WARNS when the job needs BGV and it is not Clear (never a block; utils/atsOfferBgv.js)
  try {
    const XB = require('../utils/atsOfferBgv'); // eslint-disable-line global-require
    const [bgv, need] = await Promise.all([XB.bgvMap(withInvoice.map((r) => r.id)), XB.bgvNeededMap(withInvoice.map((r) => r.requirement && r.requirement.id))]);
    withInvoice.forEach((r) => {
      const b = bgv.get(r.id);
      const needed = need.has(r.requirement && r.requirement.id);
      if (b || needed) r.bgv = { overall: b ? b.overall : 'Not started', needed, warn: needed && (!b || b.overall !== 'Clear') };
    });
  } catch { /* shown without */ }
  if (!(await mayInvoiceAmounts(req.user))) {
    withInvoice.forEach((r) => { if (r.invoice) r.invoice = { id: r.invoice.id, invoiceNumber: r.invoice.invoiceNumber, status: r.invoice.status }; });
  }
  if (paging) return res.json({ rows: withInvoice, ...paging });
  res.json({ rows: withInvoice, filterOptions: filterOptionsFor(rows) });
});

// The steps a CLIENT placement may be marked Joined from (founder 2026-11-04).
const CLIENT_JOIN_FROM = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];

// Joined and Dropped on a client job are the BDE TL's (founder 2026-11-06; permissions.js STAGE_OWNERS). The Joining checklist's documents and call stay open to the team.
async function joiningRefusal(req, app) {
  if (isInternalHire(app, app.requirement)) return null;
  return require('../utils/permissions').canMoveToStage(req.user, 'JOINED', { fromStage: app.stage }); // eslint-disable-line global-require
}

router.post('/joining/:id/schedule', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  {
    const no = await joiningRefusal(req, app);
    if (no) return res.status(no.status).json(no.body);
  }
  const internal = isInternalHire(app, app.requirement);
  if (internal) {
    // Internal hire: our own offer, accepted, documents verified.
    if (app.offerStatus !== 'Offer Accepted') {
      return res.status(409).json({ error: 'A joining date is set once the offer is accepted' });
    }
    if (app.documentsStatus !== 'Verified') {
      return res.status(409).json({ error: 'Documents must be verified before a joining date is set' });
    }
  } else if (!CLIENT_JOIN_FROM.includes(app.stage)) {
    // Client placement: Selected → Offer (the client's, recorded) → Offer
    // Accepted → Joining (the actual workflow, 2026-09-29). Founder 2026-11-04: "move step daggara
    // joined aney button kuda vundali" - a client often sends the offer itself, so Joined may be
    // marked straight from Selected or Offer too (the joining date, CTC and commission still asked).
    return res.status(409).json({ error: `A joining is marked once the candidate is Selected — this candidate is at ${stageLabel(app.stage)}.` });
  }
  const joiningDate = req.body.joiningDate;
  if (!joiningDate || Number.isNaN(new Date(joiningDate).getTime())) {
    return res.status(400).json({ error: 'A valid joining date is required' });
  }
  // B9.10: a year like 2203 or 1954 is a slip, not a plan.
  const joinYearNo = dateYearProblem(joiningDate, 'joining date');
  if (joinYearNo) return res.status(400).json({ error: joinYearNo });
  // The CTC the placement fee is worked out on (client placement, optional): same sanity check as the offer.
  if (!internal && !require('../utils/ctcCheck').isBlank(req.body.offeredCtc) && Number(req.body.offeredCtc) !== 0) { // eslint-disable-line global-require
    const ctcProblem = await require('../utils/ctcCheck').check(req.body.offeredCtc, req.body.confirmCtc); // eslint-disable-line global-require
    if (ctcProblem) return res.status(ctcProblem.status).json(ctcProblem.body);
  }
  await prisma.application.update({
    where: { id: app.id },
    data: {
      joiningDate,
      joiningStatus: 'Joining Scheduled',
      hiringType: hiringTypeOf(app, app.requirement),
      // The CTC the placement fee is calculated on (optional for a client
      // placement; the requirement's salary band is used when absent).
      ...(!internal && Number(req.body.offeredCtc) > 0 ? { offeredCtc: Number(req.body.offeredCtc) } : {}),
    },
  });
  await logAudit({
    userId: req.user.id, action: internal ? 'Joining scheduled' : 'Client joining scheduled', entity: 'Application', entityId: app.id,
    fromValue: app.joiningStatus || 'Not Scheduled', toValue: `Joining Scheduled — ${joiningDate}`,
  });
  // SCHEDULED REMINDERS to the candidate (utils/scheduledReminders.js): the plan chosen in the joining window (or the default one), with the reporting time / place / contacts.
  let reminders = null;
  try {
    const SR = require('../utils/scheduledReminders'); // eslint-disable-line global-require
    const rb = req.body.reminders && typeof req.body.reminders === 'object' ? req.body.reminders : null;
    const explicit = rb && Array.isArray(rb.steps);
    const details = req.body.details && typeof req.body.details === 'object' ? req.body.details : undefined;
    await SR.sync(app.id, {
      actor: req.user, event: 'booked', kind: 'joining', ...(explicit ? { steps: rb.steps.filter((s) => s && s.checked !== false && s.sendAt) } : {}), ...(details ? { details } : {}),
    });
    reminders = await SR.summaryOf(app.id, 'joining');
  } catch { reminders = null; }
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  // BGV / joining checklist: a WARNING with the answer, never a block (utils/atsOfferBgv.js).
  const warnings = await require('../utils/atsOfferBgv').joiningWarnings(app); // eslint-disable-line global-require
  // The joining date is now set: the offer letter goes to a TeamLink internal hire by email, once (utils/offerLetterMail.js).
  // It never fails the save - the answer rides along so the screen can say what happened.
  const offerLetter = await require('../utils/offerLetterMail').maybeSendAuto(app.id, { trigger: `Joining date set to ${joiningDate}`, actor: req.user }); // eslint-disable-line global-require
  res.json({ ...shapeRow(fresh), warnings, offerLetter, reminders });
});

router.post('/joining/:id/joined', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  {
    const no = await joiningRefusal(req, app);
    if (no) return res.status(no.status).json(no.body);
  }
  if (app.joiningStatus !== 'Joining Scheduled') {
    return res.status(409).json({ error: 'Schedule the joining date before marking the candidate joined' });
  }
  const joinFrom = isInternalHire(app, app.requirement) ? ['OFFER_ACCEPTED'] : CLIENT_JOIN_FROM;
  if (!joinFrom.includes(app.stage)) {
    return res.status(409).json({ error: `This candidate is at ${stageLabel(app.stage)} — they can't be marked joined from here` });
  }
  // The Joined popup (ATS layout v3) now marks the joining HERE, through the
  // checklist (e2e gap 2): it may carry the final CTC and — for a login that
  // may see the client's terms — the commission % (utils/joining.js).
  let feeOverride = null;
  if (req.body && req.body.feePercent !== undefined && req.body.feePercent !== null && req.body.feePercent !== '') {
    const n = Number(req.body.feePercent);
    if (!Number.isFinite(n) || n <= 0 || n > 50) return res.status(400).json({ error: 'Commission must be a number between 0 and 50 %.' });
    // eslint-disable-next-line global-require
    feeOverride = require('../utils/joining').feeOverrideFor(req.user, n);
  }
  // The final CTC (optional here): written -> checked like the offer's (utils/ctcCheck.js) BEFORE anything is saved.
  let finalCtc = null;
  if (req.body && !require('../utils/ctcCheck').isBlank(req.body.offeredCtc) && Number(req.body.offeredCtc) !== 0) { // eslint-disable-line global-require
    const ctcProblem = await require('../utils/ctcCheck').check(req.body.offeredCtc, req.body.confirmCtc); // eslint-disable-line global-require
    if (ctcProblem) return res.status(ctcProblem.status).json(ctcProblem.body);
    finalCtc = Number(req.body.offeredCtc);
  }
  // JOINING & DROP: the day and the place the candidate joined (the popup prefills both; the job's place is the default).
  const joinInfo = {};
  ['joinedOn', 'location', 'designation', 'employmentType', 'reportingPerson', 'reportingContact'].forEach((k) => {
    if (req.body && req.body[k] !== undefined && String(req.body[k]).trim() !== '') joinInfo[k] = String(req.body[k]).trim();
  });
  if (req.body && req.body.location !== undefined && !String(req.body.location).trim()) return res.status(400).json({ error: 'Enter the place (city or branch) where the candidate joined.' });
  if (joinInfo.joinedOn) {
    const jv = require('../utils/joining'); // eslint-disable-line global-require
    const vv = require('../joindrop/vocab'); // eslint-disable-line global-require
    if (!vv.isDay(joinInfo.joinedOn)) return res.status(400).json({ error: 'Enter the day the candidate joined.' });
    const yr = jv.dateYearProblem(joinInfo.joinedOn, 'joining day');
    if (yr) return res.status(400).json({ error: yr });
    if (joinInfo.joinedOn > vv.todayIst()) return res.status(400).json({ error: 'The joining day cannot be a day that has not come yet.' });
  }
  const application = await prisma.application.update({
    where: { id: app.id },
    // ONE JOINED DAY (audit 2026-12-07): the day typed in the Joined popup is the joining day everywhere - joiningDate and joinedAt too, not
    // today's date (T. Manjula: joined 24 Oct, typed in on 3 Dec, counted in December). Midday IST keeps the same calendar day in every zone.
    data: {
      stage: 'JOINED',
      joinedAt: joinInfo.joinedOn ? new Date(`${joinInfo.joinedOn}T12:00:00+05:30`) : new Date(),
      ...(joinInfo.joinedOn ? { joiningDate: joinInfo.joinedOn } : {}),
      ...(finalCtc ? { offeredCtc: finalCtc } : {}),
    },
  });
  // ONE joining path, shared with the pipeline's own stage move: it forks on
  // hiring type and raises an invoice for a client placement only.
  const invoice = await onApplicationJoined({
    application, existing: app, userId: req.user.id, actor: req.user, joinInfo, via: 'Joining screen', ...(feeOverride != null ? { feePercent: feeOverride } : {}),
  });
  await logAudit({
    userId: req.user.id,
    action: isInternalHire(app, app.requirement)
      ? 'Internal hire joined TeamLink'
      : 'Candidate joined client — billing raised',
    entity: 'Application', entityId: app.id, fromValue: stageLabel(app.stage), toValue: 'Joined',
  });
  await recordWorkflowMove({
    user: req.user, existing: app, application, toStage: 'JOINED',
    action: isInternalHire(app, app.requirement) ? 'Joined TeamLink (internal hire)' : 'Client joining confirmed — handed to Accounts',
  });
  // Internal hire with its HRMS employee made → Hired (e2e gap 9).
  // eslint-disable-next-line global-require
  if (isInternalHire(app, app.requirement)) await require('../utils/joining').finishInternalHire(app.id, req.user);
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  // "Rahul joined" — the small success message (change list §12), then what
  // happened next in one plain line.
  const first = String(app.candidate.name || 'The candidate').trim().split(/\s+/)[0];
  const internalHire = isInternalHire(app, app.requirement);
  const employee = internalHire && fresh.hrmsEmployeeId
    ? await prisma.employee.findUnique({ where: { id: fresh.hrmsEmployeeId }, select: { id: true, employeeCode: true } })
    : null;
  const warnings = await require('../utils/atsOfferBgv').joiningWarnings(app); // eslint-disable-line global-require
  res.json({
    ...shapeRow(fresh),
    warnings,
    invoiceId: invoice ? invoice.id : null,
    employeeId: employee ? employee.id : null,
    joinedName: first,
    message: invoice
      ? `🎉 ${first} joined. The invoice for ${app.requirement.client ? app.requirement.client.name : 'the client'} is ready for Accounts.`
      : internalHire
        ? (employee ? `🎉 ${first} joined. HRMS employee ${employee.employeeCode} was created.` : `🎉 ${first} joined. The HRMS employee record could not be made — press "Create HRMS Employee".`)
        : `🎉 ${first} joined.`,
  });
});

// Joining checklist — the confirmation call (a Pipeline History row).
// CHANGE THE JOINING DATE OF SOMEONE WHO JOINED (founder 2026-11-30: "joining date thappu - 21 nov, adhi yela edit cheyyali"): the
// Joined button saves the day it was pressed when no date was typed. The date (and the joined day) are corrected here, with the old
// one in the audit. The invoice is Accounts' and is not touched; the answer says so when there is one.
router.post('/joining/:id/joined-date', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (!['JOINED', 'HIRED'].includes(app.stage)) return res.status(409).json({ error: 'Only the date of someone who has joined is changed here. For a planned joining, use Save date.' });
  const d = String((req.body && req.body.joiningDate) || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ error: 'Pick the joining date.' });
  const at = new Date(`${d}T09:30:00+05:30`);
  if (Number.isNaN(at.getTime())) return res.status(400).json({ error: 'That date is not valid.' });
  const yearNo = dateYearProblem(at, 'joining date');
  if (yearNo) return res.status(400).json({ error: yearNo });
  if (at.getTime() > Date.now() + 86400000) return res.status(400).json({ error: 'A joining that already happened cannot be in the future.' });
  const was = app.joiningDate || (app.joinedAt ? new Date(new Date(app.joinedAt).getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
  if (was === d) return res.json({ message: 'That is already the joining date.' });
  await prisma.application.update({ where: { id: app.id }, data: { joiningDate: d, joinedAt: at } });
  await logAudit({ userId: req.user.id, action: 'Joining date corrected', entity: 'Application', entityId: app.id, fromValue: was || '—', toValue: d });
  const inv = await prisma.invoice.findFirst({ where: { candidateId: app.candidateId, status: { not: 'Cancelled' } }, select: { invoiceNumber: true } }).catch(() => null);
  return res.json({ message: `Saved. ${app.candidate ? app.candidate.name : 'The candidate'} joined on ${d.split('-').reverse().join('/')}.${inv ? ` Invoice ${inv.invoiceNumber} keeps its own date: Accounts can change it.` : ''}` });
});

router.post('/joining/:id/call', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (app.stage !== 'OFFER_ACCEPTED') {
    return res.status(409).json({ error: `The joining call is made while the person is waiting to join — they are at ${stageLabel(app.stage)}.` });
  }
  const outcome = String(req.body.outcome || 'Will join').trim();
  if (!['Will join', 'Not sure', 'Will not join'].includes(outcome)) return res.status(400).json({ error: 'Pick what the candidate said: Will join, Not sure or Will not join.' });
  const note = String(req.body.note || '').trim().slice(0, 1000);
  await guaranteeEvent(req.user, app, `Joining confirmation call — ${outcome}`, note || null);
  await logAudit({ userId: req.user.id, action: `Joining confirmation call — ${outcome}`, entity: 'Application', entityId: app.id, toValue: outcome, reason: note || undefined });
  if (outcome !== 'Will join') {
    const r = app.requirement || {};
    await notifyUsers(await withClientBdes([r.tlId, r.bdeId, r.recruiterId], r), {
      title: `🟠 Joining at risk: ${app.candidate.name}`,
      message: `${r.title} — confirmation call says "${outcome}"${note ? `: ${note}` : ''}.`,
      exceptUserId: req.user.id,
    });
  }
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({ ...shapeRow(fresh), message: `Call saved — ${outcome}.` });
});

// Not joined: the person did not turn up / said no. Recorded as joiningStatus
// "Dropped" — not silently rejected; the row stays visible under "Did not join".
router.post('/joining/:id/not-joined', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  {
    const no = await joiningRefusal(req, app);
    if (no) return res.status(no.status).json(no.body);
  }
  if (app.stage !== 'OFFER_ACCEPTED') {
    return res.status(409).json({ error: `Only someone waiting to join can be marked "did not join" — they are at ${stageLabel(app.stage)}.` });
  }
  if (app.joiningStatus === 'Dropped') return res.status(409).json({ error: 'Already marked as did not join.' });
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Say why they did not join.' });
  // THE DAY THEY DROPPED (audit 2026-12-07: "did not join" had no day, so the counts fell back to the day it was typed in): the day picked,
  // not in the future; it dates the history row every report reads
  const day = String(req.body.droppedOn || '').trim();
  let at = null;
  if (day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00+05:30`))) return res.status(400).json({ error: 'Pick the day they dropped.' });
    at = new Date(`${day}T12:00:00+05:30`);
    if (at.getTime() > Date.now() + 12 * 3600e3) return res.status(400).json({ error: 'The drop day cannot be a day that has not come yet.' });
  }
  await prisma.application.update({ where: { id: app.id }, data: { joiningStatus: 'Dropped' } });
  await guaranteeEvent(req.user, app, 'Did not join', day ? `${reason} (dropped on ${day})` : reason, at);
  // Accounts: an unpaid invoice raised for this placement is cancelled at once (utils/dropCancel.js).
  await require('../utils/dropCancel').onDrop({ applicationId: app.id, userId: req.user.id, why: reason }); // eslint-disable-line global-require
  // B7: a partner-sourced "did not join" cancels any payout draft and tells the partner.
  try { const PT = require('../utils/partners'); await PT.onLeft({ applicationId: app.id, inside: true, reason, user: req.user }); await PT.syncSubmission(app.id, { userId: req.user.id, note: reason }); } catch { /* optional */ } // eslint-disable-line global-require
  await logAudit({ userId: req.user.id, action: 'Did not join', entity: 'Application', entityId: app.id, fromValue: app.joiningStatus || 'Not Scheduled', toValue: 'Dropped', reason });
  const r = app.requirement || {};
  await notifyUsers(await withClientBdes([r.tlId, r.bdeId, r.recruiterId], r), {
    title: `🔴 Did not join: ${app.candidate.name}`,
    message: `${r.title} — ${r.internal ? 'TeamLink' : (r.client && r.client.name) || ''}. ${reason}`,
    exceptUserId: req.user.id,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({ ...shapeRow(fresh), message: `Saved — ${app.candidate.name} did not join.` });
});

// ---------------------------------------------------------------------------
// Guarantee / Replacement (the actual workflow, 2026-09-29)
//   Joining -> Guarantee period (the client's agreed terms, e.g. "3 Months")
//   -> left INSIDE it: Replacement Due -> Replaced
//   -> left AFTER it:  Left after Guarantee (no replacement owed)
// Stored on the existing Application.joiningStatus string; the move is also a
// Pipeline History row and an audit row. Client placements only.
// ---------------------------------------------------------------------------
// A Pipeline History row that records a guarantee event without a stage move
// (utils/stageEvents recordWorkflowMove only writes on a stage CHANGE).
async function guaranteeEvent(user, app, action, comment, at = null) {
  const r = app.requirement || {};
  await prisma.applicationStageEvent.create({
    data: {
      applicationId: app.id,
      candidateId: app.candidateId,
      fromStage: app.stage,
      toStage: app.stage,
      action,
      comment: comment ? String(comment).slice(0, 2000) : null,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.atsRole || user.role,
      actorSide: 'Internal',
      requirementId: app.requirementId,
      requirementTitle: r.title || null,
      clientId: r.clientId || null,
      clientName: r.internal ? 'TeamLink Internal' : (r.client && r.client.name) || null,
      ...(at ? { createdAt: at } : {}),
    },
  });
}

router.post('/joining/:id/left', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (isInternalHire(app, app.requirement)) {
    return res.status(409).json({ error: 'An internal hire who leaves is an HRMS exit (resignation), not a client replacement.' });
  }
  if (!['JOINED', 'HIRED'].includes(app.stage)) {
    return res.status(409).json({ error: `Only a joined placement can leave — this candidate is at ${stageLabel(app.stage)}` });
  }
  if ([JOINING_REPLACEMENT_DUE, JOINING_REPLACED, JOINING_LEFT_AFTER_GUARANTEE].includes(app.joiningStatus)) {
    return res.status(409).json({ error: `Already recorded: ${app.joiningStatus}` });
  }
  const leftOn = String(req.body.leftOn || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (Number.isNaN(new Date(leftOn).getTime())) return res.status(400).json({ error: 'The date the candidate left is not a date' });
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Say why the candidate left' });
  // JOINING & DROP (2026-10-17): the same rules as the new Report-a-drop dialog (history, the people told, the replacement task inside the period),
  // and the older fields (Replacement due, the Pipeline history row, the partner payout) are written by it too.
  const JD = require('../joindrop/core'); // eslint-disable-line global-require
  let outcome;
  try {
    const rec = await JD.ensureForApplication(app.id);
    outcome = await JD.reportDrop(rec.id, { droppedOn: leftOn, reason }, req.user, { from: 'Recruiter' });
  } catch (e) {
    if (e && e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  const inside = outcome.record.dropWithinGuarantee === 1;
  res.json({ ...shapeRow(fresh), guaranteeEnds: outcome.record.guaranteeEndsOn || null, replacementDue: inside });
});

router.post('/joining/:id/replaced', requirePerm('ats', 'interviews', 'Joining', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (app.joiningStatus !== JOINING_REPLACEMENT_DUE) {
    return res.status(409).json({ error: 'Only a placement marked Replacement Due can be closed as replaced' });
  }
  const note = String(req.body.note || '').trim();
  await prisma.application.update({ where: { id: app.id }, data: { joiningStatus: JOINING_REPLACED } });
  await guaranteeEvent(req.user, app, 'Replacement provided', note || null);
  await logAudit({
    userId: req.user.id, action: 'Replacement provided', entity: 'Application', entityId: app.id,
    fromValue: JOINING_REPLACEMENT_DUE, toValue: JOINING_REPLACED, reason: note || undefined,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

// ---------------------------------------------------------------------------
// Internal Hiring
//   Selected -> Internal Offer -> Accepted -> Hired -> HRMS Employee Creation
// This is the ONLY route in the app that turns an ATS candidate into an HRMS
// employee, and it refuses anything that is not a TeamLink internal hire.
// ---------------------------------------------------------------------------
router.get('/internal-hiring', requirePerm('ats', 'interviews', 'Internal Hiring', 'view'), async (req, res) => {
  const all = await listScoped(req, {});
  const rows = all.filter((r) => r.hiringType === INTERNAL_HIRE);
  const employees = await prisma.employee.findMany({
    where: { id: { in: rows.map((r) => r.hrmsEmployeeId).filter(Boolean) } },
  });
  res.json({
    rows: rows.map((r) => {
      const emp = employees.find((e) => e.id === r.hrmsEmployeeId);
      return { ...r, employee: emp ? { id: emp.id, employeeCode: emp.employeeCode, name: emp.name, department: emp.department, designation: emp.designation, employmentStatus: emp.employmentStatus } : null };
    }),
    filterOptions: filterOptionsFor(rows),
  });
});

router.post('/internal-hiring/:id/create-employee', requirePerm('ats', 'interviews', 'Internal Hiring', 'approve'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (!isInternalHire(app, app.requirement)) {
    return res.status(409).json({
      error: 'This is a client placement — a placed candidate joins the CLIENT and never becomes a TeamLink employee.',
    });
  }
  if (app.stage !== 'JOINED' && app.stage !== 'HIRED') {
    return res.status(409).json({ error: 'An internal hire becomes an employee once they have joined' });
  }
  const employee = await createHrmsEmployee({
    application: app, candidate: app.candidate, requirement: app.requirement, userId: req.user.id,
  });
  const hired = await prisma.application.update({ where: { id: app.id }, data: { stage: 'HIRED' } });
  await recordWorkflowMove({
    user: req.user, existing: app, application: hired, toStage: 'HIRED',
    action: `Hired — HRMS employee ${employee ? employee.employeeCode : ''} created`.trim(),
  });
  await logAudit({
    userId: req.user.id, action: 'Internal hire moved to Hired (HRMS)', entity: 'Application',
    entityId: app.id, fromValue: stageLabel(app.stage), toValue: 'Hired',
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json({
    ...shapeRow(fresh),
    employee: employee
      ? { id: employee.id, employeeCode: employee.employeeCode, name: employee.name, department: employee.department, designation: employee.designation }
      : null,
    joiningPack: employee ? employee.joiningPack || null : null,
    message: employee ? `HRMS employee ${employee.employeeCode} created. No invoice — an internal hire is not billable.` : 'No employee created.',
  });
});

// "Send joining pack" (2026-11-03): login (or the sign-in link again), the joining letter, the welcome email - for an internal
// hire who is an employee already (a retry, or after HR fixed the email). utils/internalOnboarding.js
router.post('/internal-hiring/:id/joining-pack', requirePerm('ats', 'interviews', 'Internal Hiring', 'approve'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (!isInternalHire(app, app.requirement)) return res.status(409).json({ error: 'A client placement joins the client; there is no TeamLink joining pack.' });
  if (!app.hrmsEmployeeId) return res.status(409).json({ error: 'Make the employee first (Add as employee), then send the joining pack.' });
  // eslint-disable-next-line global-require
  const pack = await require('../utils/internalOnboarding').sendJoiningPack({ employeeId: app.hrmsEmployeeId, applicationId: app.id, actorId: req.user.id, resend: true });
  if (pack.error) return res.status(404).json({ error: pack.error });
  res.json({ ok: true, joiningPack: pack });
});

// The joining letter as a PDF (HR / the employee's managers): GET /ats/internal-hiring/:id/joining-letter
router.get('/internal-hiring/:id/joining-letter', requirePerm('ats', 'interviews', 'Internal Hiring', 'view'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  if (!app.hrmsEmployeeId) return res.status(409).json({ error: 'There is no employee yet for this candidate.' });
  const employee = await prisma.employee.findUnique({ where: { id: app.hrmsEmployeeId } });
  // eslint-disable-next-line global-require
  const pdf = await require('../utils/internalOnboarding').joiningLetterPdf({ employee, application: app });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename="Joining-letter-${employee.employeeCode}.pdf"`);
  res.send(pdf);
});

// Hiring type is normally inherited from the requirement. A lead can correct
// it while the candidate is still pre-offer; after an offer is out, the
// downstream (invoice vs HRMS) is already committed and it is frozen.
router.patch('/applications/:id/hiring-type', requirePerm('ats', 'interviews', 'Internal Hiring', 'edit'), async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const hiringType = req.body.hiringType;
  if (!HIRING_TYPES.includes(hiringType)) return res.status(400).json({ error: 'Unknown hiring type' });
  if (['OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(app.stage)) {
    return res.status(409).json({ error: 'Hiring type is fixed once an offer has been released' });
  }
  await prisma.application.update({
    where: { id: app.id },
    data: {
      hiringType,
      billingStatus: hiringType === INTERNAL_HIRE ? 'Not Applicable' : 'Billing Pending',
    },
  });
  await logAudit({
    userId: req.user.id, action: `Hiring type set to ${hiringType}`, entity: 'Application',
    entityId: app.id, fromValue: hiringTypeOf(app, app.requirement), toValue: hiringType,
  });
  const fresh = await prisma.application.findUnique({ where: { id: app.id }, include: FULL_INCLUDE });
  res.json(shapeRow(fresh));
});

// Roll status on a joined candidate — set it straight from the joined list
// (founder 2026-11-13): how the person sits (dropped, full time, part time, on
// roll or a replacement). Shows in the joinings drill and exports.
// WILL JOIN (founder 2026-12-10: "select ayina tharvatha will joins vuntaru ... appudu join avutham ippudu join avutham ani ... adhi recruiter
// ledha tls enter chestharu"): the day a selected person says they will join, or "will join, date not fixed", typed on the dashboard's
// Will join list by the recruiter or the team lead. A note of what the candidate said: no message goes to the candidate, it is not the
// BDE TL's fixed joining ("Joining Scheduled") and it never marks anyone Joined.
router.patch('/applications/:id/will-join', async (req, res, next) => {
  try {
    const WJ = require('../utils/willJoin'); // eslint-disable-line global-require
    if (!(await WJ.mayEnter(req.user))) return res.status(403).json({ error: 'The recruiter or the team lead enters Will join.' });
    const app = await loadScoped(req, res);
    if (!app) return undefined;
    const out = await WJ.save(app, req.body || {}, req.user);
    if (out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json({ ok: true, ...out });
  } catch (err) { return next(err); }
});

const ROLL_STATUSES = ['Dropped', 'Full time', 'Part time', 'On Roll', 'Replacement'];
// Both recruiters and team leads set this on their own candidates (founder 2026-11-13: "recruiters ki
// vundali, tls ki vundali"), so it accepts EITHER the Applications-edit right recruiters hold OR the
// Joining-edit right TLs / onboarding hold; loadScoped keeps everyone to their own area's candidates.
// Is this joined application one of the user's OWN joinings? A joining credited
// to a recruiter BY NAME (utils/workers CONFIRMED_NAMES) sits outside their seat
// scope (utils/scope seatApplicationWhere), yet it is shown in their joinings
// drill and is theirs to mark. ownFigure(appIds) is the exact same source the
// drill uses, so "it's in your joinings" is the rule here too.
async function ownsJoining(user, raw) {
  if (!user || !user.id || !raw) return false;
  const RJ = require('../utils/recruiterJoinings'); // eslint-disable-line global-require
  const d = /^\d{4}-\d{2}/.test(String(raw.joiningDate || '')) ? String(raw.joiningDate) : String(raw.joinedAt || '');
  const m = /^(\d{4})-(\d{2})/.exec(d);
  const months = [...new Set([RJ.thisMonth(), ...(m ? [`${m[1]}-${m[2]}`] : [])])];
  for (const month of months) {
    // eslint-disable-next-line no-await-in-loop
    const own = await RJ.ownFigure(user, month).catch(() => null);
    if (own && own.appIds.includes(raw.id)) return true;
  }
  return false;
}
router.patch('/applications/:id/roll-status', async (req, res) => {
  const P = require('../utils/permissions'); // eslint-disable-line global-require
  const may = (await P.can(req.user, 'ats', 'candidates', 'Applications', 'edit'))
    || (await P.can(req.user, 'ats', 'interviews', 'Joining', 'edit'));
  if (!may) return res.status(403).json({ error: 'You can see this candidate but not change the roll status. Ask your team lead.' });
  // Strict seat scope first; then the own-joinings fallback for name-credited joinings.
  let app = await prisma.application.findFirst({ where: { id: req.params.id, ...applicationWhere(req.user) }, select: { id: true, rollStatus: true } });
  if (!app) {
    const raw = await prisma.application.findUnique({ where: { id: req.params.id }, select: { id: true, rollStatus: true, joiningDate: true, joinedAt: true } });
    if (!raw) return res.status(404).json({ error: 'Application not found' });
    if (!(await ownsJoining(req.user, raw))) return res.status(403).json(OUT_OF_SCOPE);
    app = raw;
  }
  const rollStatus = String((req.body || {}).rollStatus == null ? '' : req.body.rollStatus).trim();
  if (rollStatus && !ROLL_STATUSES.includes(rollStatus)) return res.status(400).json({ error: `Pick one of: ${ROLL_STATUSES.join(', ')}.` });
  // "Dropped" is not just a label: the Joined badge, the month counts, the guarantee and the replacement task all read the Joining & Drop record.
  // So the label may only say Dropped when that record says so (the screens open the drop window, which records the day and the reason).
  {
    const JD = require('../joindrop/core'); // eslint-disable-line global-require
    await JD.ready();
    const rec = await JD.byApplication(app.id).catch(() => null);
    if (rollStatus === 'Dropped' && !(rec && rec.status === 'Dropped')) {
      return res.status(409).json({ error: 'A drop needs the day and the reason, so it is saved in the Joining & Drop record (that is what moves the Joined and Dropped counts). Use "Report a drop" for this candidate.', needsDrop: true, applicationId: app.id, recorded: !!rec });
    }
    if (rec && rec.status === 'Dropped' && rollStatus !== 'Dropped') {
      return res.status(409).json({ error: 'This drop is recorded. If it was reported by mistake, open the drop window and use "Withdraw the drop" (a reason is kept in the history).', needsReopen: true, applicationId: app.id });
    }
    // "Replacement" is not a bare label either: it must say WHO this person replaces (the dialog "Who is this a replacement for?" links them first).
    if (rollStatus === 'Replacement') {
      const S = require('../joindrop/schema'); // eslint-disable-line global-require
      const linked = await S.one('SELECT "id" FROM "JoiningRecord" WHERE "replacementApplicationId" = ?', app.id);
      if (!linked) {
        const RP = require('../joindrop/replacement'); // eslint-disable-line global-require
        const A = require('../joindrop/access'); // eslint-disable-line global-require
        const w = await RP.waitingFor(req.user, await A.rights(req.user), app.id).catch(() => null);
        if (!w || !w.records.length) return res.status(409).json({ error: 'No dropped candidate of this client is waiting for a replacement.', nobodyWaiting: true, applicationId: app.id });
        return res.status(409).json({ error: 'Say who this person replaces first: choose the dropped candidate in the window that opens.', needsReplacementLink: true, applicationId: app.id, waiting: w.records.length });
      }
    }
  }
  await prisma.application.update({ where: { id: app.id }, data: { rollStatus: rollStatus || null } });
  require('../utils/atsMoreFilters').touch(); // eslint-disable-line global-require -- the dashboard's Employment type follows it
  await logAudit({
    userId: req.user.id, action: rollStatus ? `Marked ${rollStatus}` : 'Cleared on roll / off roll',
    entity: 'Application', entityId: app.id, fromValue: app.rollStatus || '', toValue: rollStatus || '',
  });
  res.json({ ok: true, rollStatus: rollStatus || null });
});

// ---------------------------------------------------------------------------
// BOOK AN INTERVIEW — "like booking a cab" (change list §11, 2026-10-03).
//   POST /ats/interviews/:id/book   (:id = the application)
//   { date: 'yyyy-mm-dd', time: 'hh:mm', mode: 'Online' | 'In Person',
//     meetingLink, location, interviewer }
// The first booking is the pipeline's own move to Interview Scheduled
// (routes/applications.js applyStageMove: permission, step order, history,
// follow-up and the candidate's message). A next round after feedback, a
// cancel or a no-show books a new slot on the same application. Then the
// candidate, the recruiter / TL / client manager and the client are told
// (utils/interviewNotices.js announceInterview).
// ---------------------------------------------------------------------------
const BOOK_MODES = { online: 'Online', 'in person': 'In Person', inperson: 'In Person', 'in-person': 'In Person', telephonic: 'Telephonic', 'conference call': 'Telephonic', conference: 'Telephonic', phone: 'Telephonic' };

// Who can be booked: in your area, not decided, no live slot. Shortlisted by
// the client first (that is who an interview is for); ?q= finds anyone else
// by name, phone, email, job or client (the college: several people of one client are booked together, 2026-11-28).
// At most 50 — the dialog is a picker, not a list.
router.get('/interviews/bookable', requirePerm('ats', 'interviews', 'Schedule Interview', 'create'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const base = {
    stage: { notIn: ['REJECTED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'HOLD'] },
    OR: [{ interviewStatus: null }, { interviewStatus: { notIn: ['SCHEDULED', 'CONFIRMED', 'STARTED', 'RESCHEDULED'] } }],
  };
  // SECURITY (2026-10-13): a login that may not see candidate contact details cannot FIND a candidate by phone or e-mail either
  // (that would let it confirm a number it was never given).
  const maskedFinder = await require('../utils/contactAccess').ruleFor(req.user, 'candidates').then((r) => r.mode === 'masked' || !r.allowed).catch(() => true); // eslint-disable-line global-require
  const digits = maskedFinder ? '' : q.replace(/\D/g, '');
  const match = req.query.id
    ? { id: String(req.query.id) }
    : q
    ? {
      OR: [
        { candidate: { name: { contains: q } } },
        ...(maskedFinder ? [] : [{ candidate: { email: { contains: q } } }]),
        ...(digits.length >= 4 ? [{ candidate: { phone: { contains: digits } } }] : []),
        { requirement: { title: { contains: q } } },
        { requirement: { client: { name: { contains: q } } } },
      ],
    }
    // with no search: everyone ready for an interview - shortlisted by the client, in front of the client, and the profiles still with
    // the BDE (founder 2026-11-30: "interview conduct cheyyalsindhi bde kadha?" - the BDE books from their own check, the BDE TL's send
    // to the client is not needed first; the booking itself moves the profile to Interview)
    : { stage: { in: ['CLIENT_SHORTLISTED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'BDE_APPROVED', 'WITH_BDE', 'INTERVIEW_COMPLETED', 'INTERVIEW_SCHEDULED'] } };
  const rows = await prisma.application.findMany({
    where: { AND: [applicationWhere(req.user), base, match] },
    select: {
      id: true, stage: true, interviewStatus: true, interviewRound: true, updatedAt: true,
      candidate: { select: { id: true, name: true, phone: true } },
      requirement: { select: { id: true, title: true, internal: true, client: { select: { name: true } } } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 800, // founder 2026-11-30: book as many as needed at once (the picker can tick them all)
  });
  const rank = (a) => ({ CLIENT_SHORTLISTED: 0, WITH_BDE: 1, BDE_APPROVED: 1, INTERVIEW_COMPLETED: 2, INTERVIEW_SCHEDULED: 2, SHARED_WITH_CLIENT: 3, CLIENT_REVIEW: 3 }[a.stage] ?? 4);
  res.json({
    rows: rows.sort((a, b) => rank(a) - rank(b)).slice(0, 300).map((a) => ({
      id: a.id,
      candidate: { id: a.candidate.id, name: a.candidate.name },
      job: a.requirement.title,
      client: a.requirement.internal ? 'TeamLink' : (a.requirement.client && a.requirement.client.name) || '',
      stage: a.stage,
      stageLabel: stageLabel(a.stage),
      shortlisted: a.stage === 'CLIENT_SHORTLISTED',
      nextRound: ['FEEDBACK_SUBMITTED', 'CANCELLED', 'NO_SHOW'].includes(a.interviewStatus),
      // ROUND (layout v3): the round on record, and the round this booking
      // would be — +1 after feedback, the same round again after a cancel /
      // did-not-attend, 1 for a first interview.
      round: a.interviewStatus ? (a.interviewRound || 1) : null,
      suggestedRound: suggestedRoundOf(a),
    })),
  });
});
function suggestedRoundOf(a) {
  if (!a.interviewStatus) return 1;
  return (a.interviewRound || 1) + (a.interviewStatus === 'FEEDBACK_SUBMITTED' ? 1 : 0);
}
// ONLY THE BDE BOOKS (user, 2026-10-12): the BDE, the BDE TL, HR (internal jobs) and Admin pass the engine's Schedule Interview / create.
// The ONE other way in: TeamLink's own (internal) job at "Dept head / TL" - the TL's approval there IS the interview booking,
// because TeamLink's own jobs have no BDE (otherwise the internal chain would stall).
async function mayBookHere(req, res, next) {
  try {
    const { can, stageRoleOf, BOOKED_BY_BDE } = require('../utils/permissions'); // eslint-disable-line global-require
    if (await can(req.user, 'ats', 'interviews', 'Schedule Interview', 'create')) return next();
    if (['TL', 'STL'].includes(stageRoleOf(req.user))) {
      const a = await prisma.application.findFirst({
        where: { id: req.params.id, ...applicationWhere(req.user) },
        select: { stage: true, hiringType: true, requirement: { select: { internal: true, hiringType: true } } },
      });
      if (a && a.stage === 'TL_REVIEW' && hiringTypeOf(a, a.requirement) === INTERNAL_HIRE) return next();
    }
    return res.status(403).json({ error: BOOKED_BY_BDE, code: 'BDE_BOOKS' });
  } catch (err) { return next(err); }
}
router.post('/interviews/:id/book', mayBookHere, async (req, res) => {
  // (Schedule Interview / create, or the internal Dept head / TL approval: see mayBookHere above)
  const app = await loadScoped(req, res);
  if (!app) return;
  const b = req.body || {};
  const date = String(b.date || '').slice(0, 10);
  const time = String(b.time || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Pick the interview date.' });
  if (!/^\d{2}:\d{2}$/.test(time)) return res.status(400).json({ error: 'Pick the interview time.' });
  const mode = BOOK_MODES[String(b.mode || '').trim().toLowerCase()];
  if (!mode) return res.status(400).json({ error: 'Pick Online, In person or Conference call.' });
  // India time, written out, so the slot never depends on the server's zone.
  const interviewAt = new Date(`${date}T${time}:00+05:30`);
  if (Number.isNaN(interviewAt.getTime())) return res.status(400).json({ error: 'That date or time is not valid.' });
  // B9.10: a year like 2203 is a slip, not a plan.
  const ivYearNo = dateYearProblem(interviewAt, 'interview date');
  if (ivYearNo) return res.status(400).json({ error: ivYearNo });
  if (interviewAt.getTime() < Date.now() - 5 * 60000) return res.status(400).json({ error: 'That time has already passed — pick a later time.' });
  let meetingLink = String(b.meetingLink || '').trim().slice(0, 500);
  const IMEET = require('../utils/interviewMeet'); // eslint-disable-line global-require
  let linkWarning = null;
  const location = String(b.location || '').trim().slice(0, 300);
  // B4: a PANEL — several interviewers (staff logins and / or outside people).
  // The old single "interviewer" text still works on its own.
  // eslint-disable-next-line global-require
  const PANEL = require('../utils/interviewPanel');
  const parsedPanel = await PANEL.parsePanel(b.panel);
  if (parsedPanel.error) return res.status(400).json({ error: parsedPanel.error });
  const panelEntries = parsedPanel.entries && parsedPanel.entries.length ? parsedPanel.entries : null;
  const interviewer = (String(b.interviewer || '').trim() || (panelEntries ? PANEL.namesOf(panelEntries) : '')).slice(0, 120);
  // Meeting link provider (audit 235): Google Meet / Zoom / Teams / Other, the link checked against that provider's pattern.
  let linkProvider = null;
  if (mode === 'Online' && (meetingLink || b.linkProvider)) {
    const pv = require('../utils/interviewRounds').checkMeetingLink(meetingLink, b.linkProvider); // eslint-disable-line global-require
    if (!pv.ok) return res.status(400).json({ error: pv.error });
    linkProvider = pv.provider;
  }
  if (mode === 'Online' && meetingLink && linkProvider !== 'Zoom' && linkProvider !== 'Teams') {
    const chk = IMEET.checkLink(meetingLink);
    if (!chk.ok) return res.status(400).json({ error: chk.error });
    meetingLink = chk.url;
    linkWarning = chk.warning || null;
  }
  // an online interview needs its meeting link at booking (founder 2026-12-04) - unless an Admin set the company Meet link or the Google
  // Calendar auto-link
  if (mode === 'Online' && !meetingLink) {
    const ms = await IMEET.loadSettings().catch(() => ({}));
    if (!ms.defaultMeetLink && !ms.calendarAutoLink) return res.status(400).json({ error: IMEET.PASTE_LINK, field: 'meetingLink' });
  }
  if (!interviewer) return res.status(400).json({ error: 'Add who will take the interview (one or more people).' });
  // CLASHES (ATS audit 2026-11-17): the panel or the candidate already booked within the hour. A warning in the reply, never a block
  // (the booking window checks the same thing first, utils/interviewClash.js, and shows the panel's day).
  const clash = await require('../utils/interviewClash').check({ user: req.user, applicationId: app.id, date, time, panel: panelEntries || [], interviewer: b.interviewer || '' }).catch(() => null); // eslint-disable-line global-require
  // ROUND (layout v3, the user brought it back): the popup sends the round;
  // left out, it is the next round after feedback, else the same round.
  let round = suggestedRoundOf(app);
  if (b.round !== undefined && b.round !== null && b.round !== '') {
    const n = Number(b.round);
    if (!Number.isInteger(n) || n < 1 || n > 20) return res.status(400).json({ error: 'Round should be a number from 1 to 20.' });
    round = n;
  }

  const LIVE_SLOT = ['SCHEDULED', 'CONFIRMED', 'STARTED', 'RESCHEDULED'];
  let movedStage = false;
  if (!['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(app.stage)) {
    // eslint-disable-next-line global-require
    const { applyStageMove } = require('./applications');
    // skipNotice: announceInterview below tells the recruiter / TL / BDE with
    // the full slot, so the plain "moved to Interview" notice is not sent too.
    // viaPopup: the booking window ("Booked - now tell them") tells the candidate itself, on every channel, so the
    // automatic step message is not sent too (silent). If nobody tells the candidate, the reminder job sends the
    // booked message by itself after a few minutes (utils/interviewEngine.js, "safety net").
    const out = await applyStageMove(req.user, app.id, {
      stage: 'INTERVIEW_SCHEDULED', interviewAt: interviewAt.toISOString(), interviewer, interviewMode: mode, interviewMeetingLink: meetingLink || undefined,
    }, { skipNotice: true, silent: true }); // silent: the interview e-mail below (utils/interviewMeet.js) is the candidate's booking message
    if (out.status !== 200) return res.status(out.status).json(out.body);
    movedStage = true;
  } else if (LIVE_SLOT.includes(app.interviewStatus)) {
    // Pressed again after a slow answer: the very same booking is already there, so it is a success, not an error.
    if (app.interviewAt && new Date(app.interviewAt).getTime() === interviewAt.getTime() && app.interviewMode === mode) {
      return res.json({
        ok: true, already: true, applicationId: app.id, interviewAt, round: app.interviewRound || round, kind: 'scheduled',
        message: `${app.candidate.name}'s interview was already booked for ${require('../utils/interviewNotices').when(interviewAt)}. Nothing was changed.`, // eslint-disable-line global-require
      });
    }
    return res.status(409).json({ error: `${app.candidate.name} already has an interview booked. Use Reschedule on that row to change the time.` });
  }
  const nextRound = !movedStage && app.interviewStatus === 'FEEDBACK_SUBMITTED';
  // Optional Admin switch: make a real Meet link through Integrations > Calendar Sync when none was pasted (never without an account).
  let autoLinkNote = null;
  if (mode === 'Online' && !meetingLink && (await IMEET.loadSettings()).calendarAutoLink) {
    try {
      const made = await require('../utils/meetingLinks').createMeeting({ title: `Interview: ${app.candidate.name}`, description: `Round ${round}. Booked in TeamLink.`, start: interviewAt }); // eslint-disable-line global-require
      if (made.ok) meetingLink = made.url; else autoLinkNote = made.needsAccount ? 'Google Calendar auto-link is on but not connected (Administration > Integrations > Calendar Sync), so no link was made.' : made.error;
    } catch { autoLinkNote = 'The Meet link could not be made automatically.'; }
  }
  if (mode === 'Online' && !meetingLink) {
    const fb = await IMEET.fallbackLink(app);
    if (fb) { meetingLink = fb.url; autoLinkNote = `No link was given, so ${fb.provider} is used: ${fb.url}`; }
    else autoLinkNote = `${autoLinkNote ? `${autoLinkNote} ` : ''}Add the meeting link on the interview before it starts.`;
  }
  await prisma.application.update({
    where: { id: app.id },
    data: {
      interviewAt,
      interviewStatus: 'SCHEDULED',
      interviewMode: mode,
      interviewMeetingLink: mode === 'Online' ? (meetingLink || null) : null,
      interviewLocation: mode === 'In Person' ? (location || null) : null,
      interviewer,
      interviewCode: app.interviewCode || `INT-${app.id.slice(-6).toUpperCase()}`,
      interviewCreatedBy: movedStage ? undefined : req.user.name,
      interviewCancelReason: null,
      interviewRound: round,
    },
  });
  await prisma.interviewEvent.create({
    data: { applicationId: app.id, status: 'SCHEDULED', toSlot: interviewAt.toISOString(), by: req.user.name, reason: nextRound || round > 1 ? `Round ${round} booked` : 'Interview booked' },
  });
  // SCHEDULED REMINDERS to the candidate (utils/scheduledReminders.js): the plan chosen in the booking window (or the default one when the caller sent none), with the
  // venue / contact details for an offline interview. Never blocks the booking.
  let reminders = null;
  try {
    const SR = require('../utils/scheduledReminders'); // eslint-disable-line global-require
    const rb = b.reminders && typeof b.reminders === 'object' ? b.reminders : null;
    const explicit = rb && Array.isArray(rb.steps);
    const details = b.details && typeof b.details === 'object' ? { ...b.details, address: b.details.address || location } : (location ? { address: location } : undefined);
    await SR.sync(app.id, {
      actor: req.user, event: 'booked', kind: 'interview', ...(explicit ? { steps: rb.steps.filter((s) => s && s.checked !== false && s.sendAt) } : {}), ...(details ? { details } : {}),
    });
    reminders = await SR.summaryOf(app.id, 'interview');
  } catch { reminders = null; }
  if (panelEntries) await PANEL.setPanel(app.id, round, panelEntries);
  // Round type, link provider and slot of this round (utils/interviewRounds.js). Never blocks the booking.
  await require('../utils/interviewRounds').noteBooking(app.id, round, { // eslint-disable-line global-require
    roundType: b.roundType, scheduledAt: interviewAt, mode, location: mode === 'In Person' ? location : null, meetingLink: mode === 'Online' ? meetingLink : null,
    linkProvider: mode === 'Online' ? (linkProvider || (meetingLink && /meet\.google\.com/i.test(meetingLink) ? 'Google Meet' : null)) : null, panel: interviewer, status: 'SCHEDULED',
  }).catch(() => null);
  if (!movedStage) {
    await logAudit({
      userId: req.user.id, action: 'Interview booked', entity: 'Application', entityId: app.id,
      fromValue: app.interviewStatus || '—', toValue: interviewAt.toISOString(),
    });
  }
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  // On the first booking the pipeline move already emailed the candidate
  // ("Interview scheduled"); they still get the in-app notice with the link.
  // EMAIL stays behind the Admin switch (announceInterview + candidateComms);
  // while it is off nothing is emailed. WhatsApp is never sent from here: the
  // reply carries ready wa.me links the user opens on their own device.
  // The e-mail with the calendar invite (utils/interviewMeet.js) is the candidate's booking e-mail now; the older queued
  // candidate message is not written twice. It never blocks the booking.
  const invites = await IMEET.sendInvites(app.id, 'scheduled', { actor: req.user });
  const told = await IN.announceInterview(app.id, 'scheduled', { actor: req.user, candidateEmail: false });
  let whatsapp = await IN.whatsappLinks(app.id, req.user).catch(() => []);
  // A role that may not see the candidate's number (the BDE team, or Candidate Contact & Salary OFF) never receives it
  // here: the wa.me link and the number are cut from the candidate's entry (contact goes through TeamLink instead).
  try {
    const rule = await require('../utils/contactAccess').ruleFor(req.user, 'candidates'); // eslint-disable-line global-require
    if (rule.mode === 'masked' || !rule.allowed) whatsapp = whatsapp.map((l) => (l.to === 'candidate' ? { ...l, phone: null, url: null, masked: true } : l));
  } catch { /* the cut is applied on failure below */ whatsapp = whatsapp.map((l) => (l.to === 'candidate' ? { ...l, phone: null, url: null, masked: true } : l)); }
  const parts = [`Booked: Round ${round}, ${IN.when(interviewAt)}.`];
  if (clash && clash.warning) parts.push(clash.warning);
  if (told.people.length) parts.push(`App notice sent to ${told.people.join(', ')}.`);
  parts.push(invites.message);
  if (linkWarning) parts.push(linkWarning);
  if (autoLinkNote) parts.push(autoLinkNote);
  if (mode === 'Online' && !meetingLink) parts.push('No meeting link yet: press "Create meeting link", or add it later (Reschedule → same time).');
  res.json({
    ok: true,
    applicationId: app.id,
    interviewAt,
    round,
    kind: 'scheduled',
    told,
    emailsOff: !!told.emailsOff,
    invites: { sent: invites.sent, failed: invites.failed, notConfigured: invites.notConfigured, rows: invites.rows, message: invites.message },
    meetingLink: meetingLink || null,
    linkWarning,
    whatsapp,
    clashes: clash && clash.clashes ? clash.clashes : [],
    reminders,
    message: parts.join(' '),
  });
});

// RECORD A PAST INTERVIEW (founder 2026-12-21): an interview that already happened and was never booked here is written down today
// with its real date. Nothing is sent to anybody (utils/interviewRecordPast.js says why). Same people as /book: the BDE side, HR, Admin.
router.post('/interviews/:id/record-past', mayBookHere, async (req, res) => {
  const app = await loadScoped(req, res);
  if (!app) return;
  const out = await require('../utils/interviewRecordPast').record(req.user, app, req.body || {}); // eslint-disable-line global-require
  return res.status(out.status).json(out.body);
});

// "Send on WhatsApp" was pressed (layout v3). The message was opened in the
// user's OWN WhatsApp through a wa.me link — the server sends nothing and
// cannot see whether it was sent. This logs it as a follow-up: the open
// follow-up on this interview gets the contact (WhatsApp, now); without one,
// an "Interview confirmation" follow-up is written. The candidate's message
// also lands on Candidate 360 → Communications as "opened on device".
//   body: { to: 'candidate' | 'bde' }
router.post('/interviews/:id/whatsapp-log', requirePerm('ats', 'interviews', 'Schedule Interview', 'create'), async (req, res) => {
  // (the route's own requirePerm asks Schedule Interview / create: P5, 2026-10-09)
  const app = await loadScoped(req, res);
  if (!app) return;
  const to = String((req.body && req.body.to) || '').trim();
  if (!['candidate', 'bde'].includes(to)) return res.status(400).json({ error: 'Say who the message is for: candidate or bde.' });
  if (!app.interviewStatus) return res.status(400).json({ error: 'Book the interview first.' });
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  const link = (await IN.whatsappLinks(app.id, req.user)).find((l) => l.to === to);
  if (!link) return res.status(400).json({ error: 'This requirement has no client manager (BDE).' });
  // SECURITY (2026-10-13): a login that may not see the candidate's number never opened the candidate's WhatsApp
  // and must not cause the number to be written into the message log either.
  if (to === 'candidate' && (await require('../utils/contactAccess').ruleFor(req.user, 'candidates').then((r) => r.mode === 'masked' || !r.allowed).catch(() => true))) { // eslint-disable-line global-require
    return res.status(403).json({ error: 'You do not contact candidates directly. TeamLink sends the message for you.' });
  }
  const who = to === 'candidate' ? `the candidate (${link.name})` : `the client manager (BDE) ${link.name}`;
  const note = `Interview message (round ${app.interviewRound || 1}) opened in WhatsApp for ${who} — sent from the user's own WhatsApp.`;
  if (to === 'candidate') {
    // eslint-disable-next-line global-require
    const { senderIdentity } = require('../utils/candidateComms');
    await prisma.candidateMessage.create({
      data: {
        candidateId: app.candidateId,
        applicationId: app.id,
        channel: 'WhatsApp',
        template: 'INTERVIEW_WHATSAPP',
        templateLabel: 'Interview booked (WhatsApp)',
        trigger: 'Manual',
        recipient: link.phone || '',
        body: link.text,
        // Never QUEUED: the mail worker only sends QUEUED / RETRY WhatsApp rows.
        status: 'OPENED_ON_DEVICE',
        statusDetail: "Opened in the sender's own WhatsApp (wa.me link) — the app cannot see whether it was sent",
        ...(await senderIdentity(req.user)),
      },
    });
  }
  // eslint-disable-next-line global-require
  const { chainSnapshot, resolveNames } = require('../utils/followups');
  const open = await prisma.applicationFollowUp.findFirst({
    where: { applicationId: app.id, completedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  let followUp;
  if (open) {
    followUp = await prisma.applicationFollowUp.update({
      where: { id: open.id },
      data: { lastContactedAt: new Date(), contactMode: 'WhatsApp', notes: [open.notes, note].filter(Boolean).join('\n').slice(0, 4000) },
    });
  } else {
    const names = await resolveNames([app.requirement]);
    const snap = chainSnapshot(app, app.requirement, names);
    if (!snap.ownerUserId) Object.assign(snap, { ownerUserId: req.user.id, ownerName: req.user.name, ownerRole: req.user.atsRole || req.user.role });
    const slotDay = app.interviewAt ? new Date(app.interviewAt.getTime() + 330 * 60000).toISOString().slice(0, 10) : null;
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    followUp = await prisma.applicationFollowUp.create({
      data: {
        applicationId: app.id,
        candidateId: app.candidateId,
        requirementId: app.requirementId,
        ...snap,
        lastContactedAt: new Date(),
        contactMode: 'WhatsApp',
        purpose: 'Interview confirmation',
        nextAction: 'Confirm the candidate is attending',
        dueDate: slotDay && slotDay > today ? slotDay : today,
        notes: note,
        createdById: req.user.id,
        createdByName: req.user.name,
      },
    });
  }
  await logAudit({
    userId: req.user.id, actorName: req.user.name, action: `Interview WhatsApp opened for ${to === 'candidate' ? 'candidate' : 'BDE'}`,
    entity: 'Application', entityId: app.id, toValue: 'Opened on device',
  });
  res.status(201).json({ ok: true, followUpId: followUp.id, message: `Logged as a follow-up: WhatsApp to ${who}.` });
});

// ---------------------------------------------------------------------------
// Interview reminders — the Admin switch, and "Run now" (change list §11).
// OFF until an Admin turns it on. The test sandbox never runs the timer.
// ---------------------------------------------------------------------------
const isAdminLogin = (u) => ['SUPER_ADMIN', 'ADMIN'].includes(u.role);
router.get('/interview-reminders', async (req, res) => {
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  const s = await IN.loadSettings();
  // eslint-disable-next-line global-require
  const sandboxOn = require('../utils/sandbox').isSandbox();
  const staff = await IN.loadStaffSettings();
  res.json({ ...s, staff, canEdit: isAdminLogin(req.user), timerRuns: !sandboxOn && (s.enabled || staff.enabled), sandbox: sandboxOn });
});
// B4: staff (interviewers, recruiter, TL) in-app reminders — ON by default,
// separate from the "Candidate emails" switch.
router.put('/interview-staff-reminders', async (req, res) => {
  if (!isAdminLogin(req.user)) return res.status(403).json({ error: 'Only an Admin can change staff reminders.' });
  const b = req.body || {};
  if (['enabled', 'dayBefore', 'hourBefore'].some((k) => b[k] !== undefined && typeof b[k] !== 'boolean')) return res.status(400).json({ error: 'Say on or off.' });
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  const before = await IN.loadStaffSettings();
  const staff = await IN.saveStaffSettings(b, req.user);
  await logAudit({ userId: req.user.id, action: 'Staff interview reminders changed', entity: 'AppSetting', entityId: IN.STAFF_SETTINGS_KEY, fromValue: JSON.stringify(before), toValue: JSON.stringify(staff) });
  res.json({ staff, message: staff.enabled ? 'Saved. Staff get a bell reminder before each interview.' : 'Saved. Staff reminders are off.' });
});
router.put('/interview-reminders', async (req, res) => {
  if (!isAdminLogin(req.user)) return res.status(403).json({ error: 'Only an Admin can switch candidate emails on or off.' });
  if (typeof req.body.enabled !== 'boolean') return res.status(400).json({ error: 'Say on or off.' });
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  const before = await IN.loadSettings();
  const s = await IN.saveSettings({ enabled: req.body.enabled }, req.user);
  await logAudit({ userId: req.user.id, action: `Candidate emails (and interview reminders) switched ${s.enabled ? 'on' : 'off'}`, entity: 'AppSetting', entityId: IN.SETTINGS_KEY, fromValue: before.enabled ? 'On' : 'Off', toValue: s.enabled ? 'On' : 'Off' });
  res.json({ ...s, canEdit: true, message: s.enabled ? 'Candidate emails are on. Step messages, interview messages, offer letters and reminders now go out (reminders every 15 minutes).' : 'Candidate emails are off. Messages are still recorded on Communications, but nothing is sent.' });
});
router.post('/interview-reminders/run', async (req, res) => {
  if (!isAdminLogin(req.user)) return res.status(403).json({ error: 'Only an Admin can run the reminders by hand.' });
  // eslint-disable-next-line global-require
  const IN = require('../utils/interviewNotices');
  // The TEST SANDBOX may simulate the clock (body.now); the real server never.
  // eslint-disable-next-line global-require
  const simNow = require('../utils/sandbox').isSandbox() && req.body.now ? new Date(req.body.now) : null;
  if (simNow && Number.isNaN(simNow.getTime())) return res.status(400).json({ error: 'now is not a date' });
  const out = await IN.runInterviewReminders({
    force: req.body.asTimer !== true, dryRun: req.body.dryRun === true, ...(simNow ? { now: simNow, record: false } : {}),
    // eslint-disable-next-line global-require
    ...(require('../utils/sandbox').isSandbox() && Array.isArray(req.body.onlyIds) ? { onlyIds: req.body.onlyIds.map(String) } : {}),
  });
  await logAudit({ userId: req.user.id, action: `Interview reminders run by hand${out.dryRun ? ' (preview)' : ''}`, entity: 'AppSetting', entityId: IN.SETTINGS_KEY, toValue: JSON.stringify({ d: out.dayBefore, h: out.hourBefore, f: out.feedbackMissing, g: out.guaranteeEnding }) });
  res.json(out);
});

module.exports = router;

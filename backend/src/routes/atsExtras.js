const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm, requireProduct, can } = require('../middleware/auth');
const {
  applicationWhere, requirementWhere, candidateWhere, clientWhere, atsScopeOf: scopeOf, CLIENT_SHARED_STAGES,
} = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const {
  INTERVIEW_STATUS_CODES, INTERVIEW_NEXT, INTERVIEW_TERMINAL,
  INTERVIEW_MODES, INTERVIEW_TYPES, INTERVIEW_RESULTS, INTERVIEW_KINDS, INTERVIEW_SLOT_TYPES,
  INTERVIEW_RECOMMENDATIONS, normalizeRecommendation,
  interviewStatusLabel, REQUIREMENT_LIVE_STATUSES, stageLabel,
} = require('../utils/atsVocab');
const { hiringTypeOf, HIRING_TYPES } = require('../utils/joining');
const { recordWorkflowMove } = require('../utils/stageEvents');
const {
  hasPersonQuery, attributedApplications, listWorkers, attributedCounts,
} = require('../utils/workers');
const {
  teamWorkloadRows, isAdminViewer, formerWorkloadRows, teamAccess,
  teamMemberDetail, memberMetricList, assignmentRows, pendingActionRows, forBdeTeam, dropNonBdeOwners,
} = require('../utils/teamWorkload');
// Former people (user, 2026-10-05): leavers from HRMS and their whole work
// history, under the departments they worked in. utils/formerPeople.js.
const { formerPeopleRows, formerPersonHistory } = require('../utils/formerPeople');
const clientSearch = require('../utils/clientSearch');

const router = express.Router();
router.use(requireAuth);
router.use(require('../utils/applicationOwner').warmMiddleware); // eslint-disable-line global-require
// The whole router belongs to ATS: a login without ATS access, or without
// view permission on this module, is refused at the door rather than handed
// an empty list.
router.use(requireProduct('ats'));
// The ONE route in /api/ats a client login may call is its own interview
// feedback (routes/interviewsJoining.js guards it with 'Client Feedback' — the
// "Give feedback" tick, 2026-10-09). Every other path still needs Calendar View.
const calendarGuard = requirePerm('ats', 'interviews', 'Calendar View', 'view');
// The Team pages (/team...) have their own door (teamGate: Recruiter & BDE - Team View): the BDE TL, who has no
// interviews any more (BDE work only, 2026-10-29), still leads her team there.
const teamPath = (p) => p === '/team' || p.startsWith('/team/');
router.use((req, res, next) => ((req.method === 'POST' && /^\/interviews\/[^/]+\/client-feedback$/.test(req.path)) || teamPath(req.path) ? next() : calendarGuard(req, res, next)));

// RECRUITER & BDE (the user's spec 2026-09-29) — People & Workload,
// Assignments, Pending Actions, the 360s and the list behind every number.
// Rows, scope and what every number means: utils/teamWorkload.js.
//   GET /team                     People & Workload rows (an array — the
//                                 export reads this shape)
//   GET /team?shape=v2            { rows, helperReady }
//   GET /team?view=assignments    one row per requirement in scope
//   GET /team?view=pending        one row per active ATS application
//   GET /team/:userId             Recruiter / BDE / TL 360
//   GET /team/:userId?metric=m    the exact rows behind one number
// Accounts / client / candidate / roleless logins are refused (spec: hide).
// HR reaches it only where the role matrix grants Recruiter & BDE (then:
// internal hiring only — utils/teamWorkload.js).
async function teamGate(req, res) {
  const access = teamAccess(req.user);
  if (!access.ok || !(await can(req.user, 'ats', 'recruiterbde', 'Team View', 'view'))) {
    res.status(403).json({ error: access.error || 'Recruiter & BDE is not part of your role.' });
    return false;
  }
  return true;
}
// The BDE team (the client managers and their lead) never receives a recruiter or team lead in a Team
// payload (user, 2026-10-10): see utils/teamWorkload.js forBdeTeam.
router.use('/team', (req, res, next) => {
  const flags = require('../utils/clientRedact').privacyFlagsFor(req.user); // eslint-disable-line global-require
  if (flags && flags.bde) {
    const json = res.json.bind(res);
    res.json = (body) => json(forBdeTeam(body));
  }
  next();
});
// A Recruiter reads only their own people on the Team page (utils/ownOnly.js): co-recruiters' names and colleagues' rows are taken out.
router.use('/team', require('../utils/ownOnly').scrubTeamMiddleware);
router.get('/team', async (req, res, next) => {
  try {
    if (!(await teamGate(req, res))) return undefined;
    const fresh = req.query.fresh === '1';
    if (req.query.view === 'assignments') return res.json({ rows: await assignmentRows(req.user, { fresh }) });
    if (req.query.view === 'pending') {
      const out = await pendingActionRows(req.user, { fresh });
      const flags = require('../utils/clientRedact').privacyFlagsFor(req.user); // eslint-disable-line global-require
      if (flags && flags.bde) { out.rows = out.rows.map((x) => ({ ...x })); await dropNonBdeOwners(out.rows); }
      return res.json(out);
    }
    // GET /team?view=former — former Recruiters / TLs / STLs / BDEs in the
    // caller's area (Admin all; Manager / STL / TL their departments / team;
    // a Recruiter / BDE nobody).
    if (req.query.view === 'former') {
      const out = await formerPeopleRows(req.user, { fresh });
      // The BDE TL leads the client managers only: no former recruiter in her list.
      if (require('../utils/scope').isBdeTl(req.user)) out.rows = (out.rows || []).filter((r) => r.roleGroup === 'BDE'); // eslint-disable-line global-require
      return res.json(out);
    }
    // Active logins only, as always; ?includeLeft=1 (and the screen's v2
    // shape, for its Status filter) also returns people who have left.
    const includeLeft = req.query.includeLeft === '1' || req.query.shape === 'v2';
    const { rows, helperReady, bdeTl } = await teamWorkloadRows(req.user, { includeLeft, fresh });
    // ?former=1 — former seat holders with their HISTORICAL counts. Super
    // Admin / Admin only; anyone else asking gets the current rows alone.
    if ((req.query.former === '1' || req.query.former === 'true') && isAdminViewer(req.user)) {
      const currentIds = new Set(rows.map((r) => r.id));
      rows.push(...await formerWorkloadRows(req.user, currentIds));
    }
    if (req.query.shape === 'v2') return res.json({ rows, helperReady, bdeTl });
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
});

// GET /team/former/:id — one former person's work history (fp:<employeeId>).
router.get('/team/former/:id', async (req, res, next) => {
  try {
    if (!(await teamGate(req, res))) return undefined;
    const out = await formerPersonHistory(req.user, req.params.id, { fresh: req.query.fresh === '1' });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return next(err);
  }
});

// GET /team/period - what each listed person did in a date range (utils/teamPeriod.js). Before /team/:userId.
router.get('/team/period', async (req, res, next) => {
  try {
    if (!(await teamGate(req, res))) return undefined;
    return res.json(await require('../utils/teamPeriod').teamPeriod(req.user, req.query)); // eslint-disable-line global-require
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

router.get('/team/:userId', async (req, res, next) => {
  try {
    if (!(await teamGate(req, res))) return undefined;
    const clientDesk = await can(req.user, 'ats', 'clients', 'Client List', 'view');
    const fresh = req.query.fresh === '1';
    const out = req.query.metric
      ? await memberMetricList(req.user, req.params.userId, String(req.query.metric), { clientDesk, fresh })
      : await teamMemberDetail(req.user, req.params.userId, { clientDesk, fresh });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// Interview Calendar
//
// Two tabs, kept deliberately apart (the prototype's calendarView, line 9184):
// the recruitment / client interview and the AI interview are separate things
// and an AI score is never mixed into client interview feedback.
// ---------------------------------------------------------------------------

// ONLY WHAT THE CALENDAR READS (list speed, 2026-11-17): it used to load whole candidate rows, whole requirements (with the job
// description), whole client records and the recruiter's / BDE's full login rows for every interview - ~0.9 s and 1.3 MB per open.
// The fields below are every one shapeRecruitmentFull, interviewTypeOf, hiringTypeOf, ownerRecruiter, the person filters
// (utils/candidateFields.js) and the Start button (utils/interviewMeet.js startState) use.
const CALENDAR_INCLUDE = {
  candidate: { select: { id: true, name: true, specialization: true, specialisationId: true, education: true, qualificationId: true, currentDesignation: true, experienceYears: true } },
  requirement: {
    select: {
      id: true, title: true, department: true, tl: true, tlId: true, bdeId: true, recruiterId: true, recruiterIds: true, clientId: true, internal: true, hiringType: true, positionCode: true,
      client: { select: { id: true, name: true, contactName: true, contactEmail: true, recruitmentContactName: true, recruitmentContactEmail: true } },
      recruiter: { select: { id: true, name: true } },
      bde: { select: { id: true, name: true } },
    },
  },
  interviewEvents: { orderBy: { createdAt: 'asc' } },
  interviewFeedbacks: true,
};

// Clients only ever see their own company's interviews. Everyone else sees all.
function calendarScope(user) {
  // The same scope as every other ATS list: a client sees their own company's
  // interviews, a recruiter their own assignments, a TL their department's.
  return applicationWhere(user);
}

function interviewCode(app) {
  return app.interviewCode || `INT-${app.id.slice(-6).toUpperCase()}`;
}

// The "Result" column: the interview's own recommendation if one was recorded,
// otherwise derived from where the application sits in the pipeline.
function derivedResult(app) {
  const internal = (app.interviewFeedbacks || []).find((f) => f.kind === 'Internal');
  if (internal) return internal.recommendation;
  const legacy = normalizeRecommendation(app.interviewResult);
  if (legacy) return legacy;
  if (['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(app.stage)) return 'Selected';
  if (app.stage === 'REJECTED') return 'Rejected';
  if (app.stage === 'HOLD') return 'Hold';
  return '—';
}

// Review #2 §16 — the interview TYPE: AI Interview (its own tab) · Recruiter
// Interview · TL Interview · Client Interview, stored in the existing
// interviewType string (no schema change). Older rows carry "Client Interview",
// "Internal Panel" or nothing: nothing on a client requirement is a Client
// Interview; an internal panel is a Recruiter / TL Interview only when the
// interviewer IS the requirement's recruiter / TL — otherwise it stays
// "Internal Panel", because guessing would be worse than saying so.
function interviewTypeOf(app) {
  const t = String(app.interviewType || '').trim();
  if (INTERVIEW_SLOT_TYPES.includes(t)) return t;
  const r = app.requirement || {};
  if (t && t !== 'Internal Panel') return t;
  if (!t && !r.internal && r.client) return 'Client Interview';
  const who = String(app.interviewer || '').trim().toLowerCase();
  if (who) {
    if (r.recruiter && String(r.recruiter.name || '').trim().toLowerCase() === who) return 'Recruiter Interview';
    if (r.tl && String(r.tl).trim().toLowerCase() === who) return 'TL Interview';
  }
  return 'Internal Panel';
}

// P2 (user, 2026-10-09): the BDE team never receives the internal panel's score or
// feedback, nor the AI interview. They keep the outcome (result), the status and
// the CLIENT's feedback.
const isBdeView = (user) => { const f = require('../utils/clientRedact').privacyFlagsFor(user); return !!(f && f.bde); }; // eslint-disable-line global-require

function shapeRecruitment(app, bdeView = false) {
  const row = shapeRecruitmentFull(app);
  if (bdeView) {
    delete row.score; delete row.feedback; delete row.internalFeedback; delete row.panel;
    row.history = (row.history || []).map((h) => (h && h.status === 'FEEDBACK_SUBMITTED' ? { ...h, reason: null } : h));
  }
  return row;
}

function shapeRecruitmentFull(app) {
  return {
    id: app.id,
    interviewCode: interviewCode(app),
    candidate: { id: app.candidate.id, name: app.candidate.name },
    // the four person filters on the Interview Calendar (2026-11-17): Specialization · Qualification · Designation · Experience band
    person: require('../utils/candidateFields').fieldsOf(app.candidate, require('../utils/candidateFields').labelsSync()), // eslint-disable-line global-require
    requirement: {
      id: app.requirement.id,
      title: app.requirement.title,
      reqCode: app.requirement.reqCode || null, // REQ-0015 beside the INT id (founder 2026-12-03, the calendar audit)
      department: app.requirement.department,
      // EDUCATION TEAM A / TEAM B (founder 2026-12-04): by the profile's seat (utils/applicationSeat.js; the seats are read before the rows)
      eduTeam: /^education$/i.test(app.requirement.department || '') ? require('../utils/applicationSeat').eduTeamOfApp(app.id, app.ownerRecruiterId) : null, // eslint-disable-line global-require
      tl: app.requirement.tl,
      client: app.requirement.client ? { id: app.requirement.client.id, name: app.requirement.client.name } : null,
      recruiter: require('../utils/applicationOwner').ownerRecruiter(app), // this candidate's recruiter = the owner (2026-10-29) // eslint-disable-line global-require
      bde: app.requirement.bde ? { id: app.requirement.bde.id, name: app.requirement.bde.name } : null,
    },
    round: app.interviewRound,
    type: interviewTypeOf(app),
    // What is actually stored (null on older rows), so the calendar can offer
    // "set the type" only where it was never recorded.
    storedType: app.interviewType || null,
    interviewer: app.interviewer,
    interviewAt: app.interviewAt,
    mode: app.interviewMode,
    meeting: app.interviewMeetingLink || app.interviewLocation || null,
    meetingLink: app.interviewMeetingLink || null,
    location: app.interviewLocation || null,
    // When the slot ended (for "feedback is late" in red on the calendar).
    completedAt: app.interviewCompletedAt || null,
    status: app.interviewStatus || (app.interviewAt && new Date(app.interviewAt).getTime() > Date.now() ? 'SCHEDULED' : 'COMPLETED'),
    statusLabel: interviewStatusLabel(app.interviewStatus || (app.interviewAt && new Date(app.interviewAt).getTime() > Date.now() ? 'SCHEDULED' : 'COMPLETED'), app.stage),
    score: app.interviewScore,
    result: derivedResult(app),
    createdBy: app.interviewCreatedBy,
    cancelReason: app.interviewCancelReason,
    feedback: app.interviewFeedback,
    rescheduleCount: app.interviewRescheduleCount,
    stage: app.stage,
    // Client Placement vs TeamLink Internal Hire, visible on the calendar
    // itself: the two go to completely different places after Selected.
    hiringType: hiringTypeOf(app, app.requirement),
    // Internal and client feedback are two separate records and are shown as
    // two separate things. Neither is ever mixed with the AI score.
    internalFeedback: (app.interviewFeedbacks || []).find((f) => f.kind === 'Internal') || null,
    clientFeedback: (app.interviewFeedbacks || []).find((f) => f.kind === 'Client') || null,
    history: app.interviewEvents,
  };
}

function shapeAi(app) {
  return {
    id: app.id,
    aiCode: `AI-${app.id.slice(-6).toUpperCase()}`,
    candidate: { id: app.candidate.id, name: app.candidate.name },
    requirement: { id: app.requirement.id, title: app.requirement.title },
    status: app.aiInterviewStatus || 'Required',
    deadline: app.aiInterviewDeadline,
    score: app.aiInterviewScore,
    feedback: app.aiInterviewFeedback,
    // Where the candidate is, so the calendar can tell 'AI done, awaiting
    // Recruiter Review' from 'AI done, already moved on'.
    stage: app.stage,
  };
}

// An AI interview past its deadline reads as Expired — but it is never stored
// that way and it never rejects the candidate.
function withExpiry(row) {
  if (row.status === 'Completed' || row.score != null) return { ...row, status: 'Completed' };
  if (row.status === 'Manual Review Requested') return row;
  if (row.deadline && new Date(row.deadline) < new Date(new Date().toDateString())) {
    return { ...row, status: 'Expired' };
  }
  return row;
}

router.get('/calendar', async (req, res) => {
  let scope = calendarScope(req.user);
  // ?recruiter= / ?tl= / ?bde= ("id:<userId>" or "name:<name>") and
  // ?positionCode=: the interviews on work attributed to that person or seat
  // (utils/workers.js) — a recruiter who has left is found by name.
  if (hasPersonQuery(req.query)) {
    const att = await attributedApplications(req.user, req.query, { scope });
    scope = { AND: [scope, { id: { in: [...att.ids] } }] };
  }
  const fullAi = req.query.fullAi === '1' || req.query.fullAi === 'true';
  // AND, never a spread: a seat-scoped lead's scope is itself an `OR`, and
  // spreading the AI list's own OR over it dropped the scope entirely.
  const [recruitmentApps, aiApps, shortlistedApps] = await Promise.all([
    prisma.application.findMany({
      // EVERY INTERVIEW WITH A DATE (founder 2026-11-30: "ikkada interviews count kaavali"): an interview recorded by an import or an old sheet
      // often has its date but no status - 887 of Medical's were missing from the calendar and its counts. Such a row reads Booked (date to
      // come) or Done (date gone) - see shapeRecruitmentFull; nothing is written to the record.
      where: { AND: [scope, { OR: [{ interviewStatus: { not: null } }, { interviewAt: { not: null } }] }, ...require('../utils/atsListFilters').calendarTerms(req.query)] }, // eslint-disable-line global-require
      include: CALENDAR_INCLUDE,
      orderBy: { interviewAt: 'asc' },
    }),
    prisma.application.findMany({
      // utils/calendarAi.js: unless ?fullAi=1 (the AI tab's Excel export), leave
      // out the unscored "Required" rows — the bulk of the 23k — which the AI tab
      // now asks for page by page (GET /calendar/ai) and the badge counts in aiCounts.
      where: { AND: [scope, fullAi
        ? { OR: [{ aiInterviewStatus: { not: null } }, { aiInterviewScore: { not: null } }] }
        : { AND: [{ OR: [{ aiInterviewStatus: { not: null } }, { aiInterviewScore: { not: null } }] }, { OR: [{ aiInterviewStatus: { not: 'Required' } }, { aiInterviewScore: { not: null } }, { aiInterviewDeadline: { not: null } }] }] }] },
      // Only what shapeAi() reads — every application carries an AI status
      // ("Required" by default), so this list is the whole scope (23k rows for
      // a global login) and whole candidate / requirement rows made it slow.
      select: {
        id: true, stage: true, aiInterviewStatus: true, aiInterviewDeadline: true, aiInterviewScore: true, aiInterviewFeedback: true,
        candidate: { select: { id: true, name: true } },
        requirement: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    // Review #2 §17 — the lifecycle starts at CLIENT SHORTLISTED: shortlisted
    // by the client, no interview booked yet.
    prisma.application.findMany({
      where: { AND: [scope, { stage: 'CLIENT_SHORTLISTED', interviewStatus: null }] },
      select: {
        id: true, updatedAt: true, stage: true,
        candidate: { select: { id: true, name: true } },
        requirement: { select: { id: true, title: true, department: true, internal: true, hiringType: true, client: { select: { id: true, name: true } } } },
      },
      orderBy: { updatedAt: 'asc' },
    }),
  ]);

  const bdeView = isBdeView(req.user);
  await require('../utils/applicationSeat').seatMap().catch(() => null); // eslint-disable-line global-require -- Team A / B on Education rows
  const recruitment = recruitmentApps.map((a) => shapeRecruitment(a, bdeView));
  // B4: the panel of each interview (current round), migrated on read for old rows.
  // eslint-disable-next-line global-require
  const panels = bdeView ? new Map() : await require('../utils/interviewPanel').panelsFor(recruitmentApps);
  recruitment.forEach((r) => { r.panel = bdeView ? [] : (panels.get(r.id) || []); });
  await decorateStart(req.user, recruitment, recruitmentApps);
  // WHY REJECTED (founder 2026-12-05: "rejected reason kuda display avvali"): who rejected, the reason and what the client said, from the
  // rejection record (utils/rejections.js) - on the rejected rows, as the dashboard lists show it
  if (recruitment.some((r) => r.stage === 'REJECTED')) {
    const ix = await require('../utils/rejections').index().catch(() => null); // eslint-disable-line global-require
    if (ix && ix.byApplication) recruitment.forEach((r) => { if (r.stage !== 'REJECTED') return; const rec = ix.byApplication.get(r.id); if (rec) { r.rejectWhy = { by: rec.byLabel || null, reason: rec.reason || null, detail: rec.detail || null, clientSaid: rec.clientSaid || null }; if (rec.at) r.rejectedOn = new Date(rec.at).toISOString(); } });
  }
  // THE SAME SELECTED / JOINED DAYS AS THE DASHBOARD (founder 2026-12-03: "ikkada 2 ey vunnaru ee month lo selected, mari dashboard lo endhuku
  // antha mandhi"): selectedOn = the day the selection was decided (utils/selectedOn.js); joinedOn = the typed joining date, else the
  // joined stamp, for someone at Joined
  {
    const SO = await require('../utils/selectedOn').map(); // eslint-disable-line global-require
    const byId = new Map(recruitmentApps.map((a) => [a.id, a]));
    recruitment.forEach((r) => {
      const t = SO.get(r.id);
      r.selectedOn = t != null ? new Date(t).toISOString() : null;
      const a = byId.get(r.id);
      const typed = a && /^(\d{4})-\d{2}-\d{2}/.exec(String(a.joiningDate || '').trim());
      const joinedDay = a && ['JOINED', 'HIRED'].includes(a.stage)
        ? (typed && +typed[1] >= 2015 && +typed[1] <= 2100 ? typed[0] : (a.joinedAt ? new Date(new Date(a.joinedAt).getTime() + 330 * 60000).toISOString().slice(0, 10) : null))
        : null;
      r.joinedOn = joinedDay;
    });
    // DROPPED (founder 2026-12-07: "ikkada dropped kuda display avvali"): joined and then left (the Joining & Drop record's drop day; an old sheet
    // joining marked Dropped with the day it was marked has no day, as on the dashboard) or selected and did not join (the day the step closed)
    try {
      const ids = recruitment.map((r) => r.id);
      const S = require('../joindrop/schema'); // eslint-disable-line global-require
      const ist = (v) => new Date(new Date(v).getTime() + 330 * 60000).toISOString().slice(0, 10);
      const recs = ids.length && await S.ensure() ? (await S.rows('SELECT "applicationId", "droppedOn", "backfilled", "dropReportedAt", "dropReason" FROM "JoiningRecord" WHERE "status" = \'Dropped\'')).filter((x) => byId.has(x.applicationId)) : [];
      const recBy = new Map(recs.map((x) => [x.applicationId, x]));
      const inRows = new Set(ids);
      const noJoin = (ids.length ? await prisma.application.findMany({ where: { joiningStatus: 'Dropped', stage: { notIn: ['JOINED', 'HIRED'] } }, select: { id: true, updatedAt: true, stageEvents: { where: { toStage: 'REJECTED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } } }) : []).filter((a) => inRows.has(a.id) && !recBy.has(a.id));
      const njBy = new Map(noJoin.map((a) => [a.id, a]));
      recruitment.forEach((r) => {
        const x = recBy.get(r.id);
        if (x) {
          let d = x.droppedOn ? String(x.droppedOn).slice(0, 10) : null;
          if (d && Number(x.backfilled) && x.dropReportedAt && d === ist(x.dropReportedAt)) d = null;
          r.dropKind = 'left'; r.droppedOn = d; r.dropReason = x.dropReason || null;
        } else if (njBy.has(r.id)) {
          const a = njBy.get(r.id);
          r.dropKind = 'nojoin'; r.droppedOn = ist(a.stageEvents[0] ? a.stageEvents[0].createdAt : a.updatedAt);
        }
      });
    } catch (e) { console.error('[calendar] drops:', e && (e.stack || e)); } // eslint-disable-line no-console
  }
  // The BDE filter reads "Name · BDE MED" (the position), like the Add Client form.
  if (recruitment.some((r) => r.requirement.bde)) {
    const bdeDir = await require('../utils/bdeSeats').bdeDirectory(); // eslint-disable-line global-require
    recruitment.forEach((r) => { if (r.requirement.bde) r.requirement.bde.label = bdeDir.pickerLabelFor(r.requirement.bde.name); });
  }
  const CAI = require('../utils/calendarAi'); // eslint-disable-line global-require
  const ai = bdeView ? [] : aiApps.map(shapeAi).map(withExpiry).filter((r) => fullAi || CAI.worthSending(r));
  // The real totals behind the AI tab's badge (the unscored "Required" rows are not sent).
  const aiCounts = bdeView ? { total: 0, byStatus: {} } : await CAI.totals(scope);
  // Review #3 §11 — "AI Interview · Score 82% · Completed 27 Sep": WHEN the AI
  // interview was completed, from the pipeline history (the move into AI
  // Interview Completed). No new column: the stage event is the record.
  const aiDoneIds = ai.filter((r) => r.status === 'Completed').map((r) => r.id);
  if (aiDoneIds.length) {
    const doneAt = new Map();
    for (let i = 0; i < aiDoneIds.length; i += 500) {
      // eslint-disable-next-line no-await-in-loop
      const evs = await prisma.applicationStageEvent.findMany({
        where: { applicationId: { in: aiDoneIds.slice(i, i + 500) }, toStage: 'AI_INTERVIEW_COMPLETED' },
        select: { applicationId: true, createdAt: true },
      });
      evs.forEach((e) => {
        const prev = doneAt.get(e.applicationId);
        if (!prev || e.createdAt > prev) doneAt.set(e.applicationId, e.createdAt);
      });
    }
    ai.forEach((r) => { r.completedAt = doneAt.get(r.id) || null; });
  }

  // Filter option lists, built from what is actually on the calendar — the
  // prototype derives its client/date dropdowns the same way.
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();
  const shortlisted = shortlistedApps.map((a) => ({
    id: a.id,
    candidate: a.candidate,
    requirement: {
      id: a.requirement.id, title: a.requirement.title, department: a.requirement.department,
      client: a.requirement.client ? { id: a.requirement.client.id, name: a.requirement.client.name } : null,
    },
    shortlistedAt: a.updatedAt,
    hiringType: hiringTypeOf(a, a.requirement),
  }));
  // "Interview requested by <recruiter>" (utils/interviewRequest.js)
  await require('../utils/interviewRequest').attachTo(shortlisted); // eslint-disable-line global-require
  // RESCHEDULED THIS MONTH TALLIES WITH THE DASHBOARD (founder 2026-12-17): the dashboard counts a moved interview even after it is held;
  // movedOn = the latest day it was moved, so the calendar can count the same ones
  {
    const moved = recruitment.filter((r) => r.rescheduleCount > 0 || r.status === 'RESCHEDULED').map((r) => r.id);
    const last = new Map();
    for (let i = 0; i < moved.length; i += 500) {
      // eslint-disable-next-line no-await-in-loop
      const evs = await prisma.interviewEvent.findMany({ where: { applicationId: { in: moved.slice(i, i + 500) }, status: 'RESCHEDULED' }, select: { applicationId: true, createdAt: true } });
      evs.forEach((e) => { if (!last.has(e.applicationId) || e.createdAt > last.get(e.applicationId)) last.set(e.applicationId, e.createdAt); });
    }
    recruitment.forEach((r) => { r.movedOn = last.get(r.id) || null; });
  }
  res.json({
    canCorrect: require('../utils/outcomeCorrection').mayCorrect(req.user), // eslint-disable-line global-require
    recruitment,
    ai,
    aiCounts,
    shortlisted,
    statuses: INTERVIEW_STATUS_CODES,
    types: INTERVIEW_TYPES,
    kinds: INTERVIEW_KINDS,
    slotTypes: INTERVIEW_SLOT_TYPES,
    modes: INTERVIEW_MODES,
    recommendations: INTERVIEW_RECOMMENDATIONS,
    hiringTypes: HIRING_TYPES,
    filterOptions: {
      departments: uniq(recruitment.map((r) => r.requirement.department)),
      requirements: uniq(recruitment.map((r) => r.requirement.title)),
      candidates: uniq(recruitment.map((r) => r.candidate.name)),
      clients: uniq(recruitment.map((r) => r.requirement.client?.name)),
      recruiters: uniq(recruitment.map((r) => r.requirement.recruiter?.name)),
      tls: uniq(recruitment.map((r) => r.requirement.tl)),
      bdes: uniq(recruitment.map((r) => r.requirement.bde?.name)),
      dates: uniq(recruitment.map((r) => (r.interviewAt ? new Date(r.interviewAt).toISOString().slice(0, 10) : null))),
    },
  });
});

// Every round's / every edit's feedback of one interview (utils/feedbackHistory.js), inside the caller's scope.
// The BDE team never reads the internal panel's feedback (P2); a client only its own side.
// ONE INTERVIEW, for the Reschedule / Edit window opened from a candidate row or profile (founder 2026-12-02: "reschedule button??")
router.get('/interviews/:id/one', async (req, res) => {
  const app = await loadInterview(req, res, 'either');
  if (!app) return;
  await respondWith(res, app.id);
});

router.get('/interviews/:id/feedback-history', async (req, res, next) => {
  try {
    const app = await prisma.application.findFirst({ where: { AND: [{ id: req.params.id }, calendarScope(req.user)] }, select: { id: true } });
    if (!app) return res.status(404).json({ error: 'Interview not found' });
    const clientLogin = [req.user.role, req.user.atsRole].includes('CLIENT');
    let rows = await require('../utils/feedbackHistory').forApplication(app.id, { client: clientLogin }); // eslint-disable-line global-require
    if (isBdeView(req.user)) rows = rows.filter((r) => r.kind === 'Client');
    return res.json({ rows });
  } catch (e) { return next(e); }
});

// The AI tab, one page at a time (utils/calendarAi.js has the contract).
router.get('/calendar/ai', async (req, res) => {
  let scope = calendarScope(req.user);
  if (hasPersonQuery(req.query)) {
    const att = await attributedApplications(req.user, req.query, { scope });
    scope = { AND: [scope, { id: { in: [...att.ids] } }] };
  }
  const CAI = require('../utils/calendarAi'); // eslint-disable-line global-require
  // The BDE team never receives the AI interview (P2, 2026-10-09).
  if (isBdeView(req.user)) {
    return res.json({ rows: [], total: 0, page: 1, pageSize: CAI.parseAsk(req.query).pageSize, pages: 1, counts: Object.fromEntries(CAI.VIEWS.map((v) => [v, 0])), facets: { status: [] } });
  }
  return res.json(await CAI.page(scope, req.query, (a) => withExpiry(shapeAi(a))));
});

// Interviews are moved by the people who run them. Clients watch only. Who
// that is comes from the permission engine (caps.atsAct), not a role list.

// P5 (user, 2026-10-09): each interview action asks the Role Catalog cell it
// belongs to, not the general pipeline switch:
//   schedule  (reschedule, cancel, advance, type, panel, meeting link)
//             Schedule Interview / edit
//   feedback  (record the internal feedback)  Interview Feedback / create
//   either    (did not attend: asked from the feedback form)  either one
//   reschedule (a new day and time only)  Schedule Interview / edit, OR a Recruiter (owner 2026-12-21: "recruiters ki kuda reschedule
//             option evvu" - the interview date had passed and the recruiter could not fix a new day). Booking, cancelling, the panel, the
//             meeting link, the type and the place stay with the BDE (Schedule Interview / edit); a Recruiter's reach is the calendar
//             scope, so only their own candidates.
const isRecruiterLogin = (user) => require('../utils/permissions').stageRoleOf(user) === 'RECRUITER'; // eslint-disable-line global-require
const canMoveInterview = async (user) => (await can(user, 'ats', 'interviews', 'Schedule Interview', 'edit')) || isRecruiterLogin(user);
// the interview is already done: its time is not "moved" any more (the BDE records the time it was held)
const RESCHEDULE_DONE = 'This interview is already done, so its date cannot be moved. The client manager (BDE) can book the next round.';
const SCHEDULE_BY_BDE = 'Interviews are booked, moved and cancelled by the client manager (BDE). Press "Ask the client manager to book" on the candidate and they will do it.';
async function loadInterview(req, res, need = 'schedule') {
  const asks = {
    schedule: [['Schedule Interview', 'edit']],
    feedback: [['Interview Feedback', 'create']],
    either: [['Schedule Interview', 'edit'], ['Interview Feedback', 'create']],
    reschedule: [['Schedule Interview', 'edit']],
  }[need];
  let allowed = false;
  for (const [feature, action] of asks) {
    // eslint-disable-next-line no-await-in-loop
    if (await can(req.user, 'ats', 'interviews', feature, action)) { allowed = true; break; }
  }
  if (!allowed && need === 'reschedule' && isRecruiterLogin(req.user)) allowed = true;
  if (!allowed) {
    // BOOKING IS THE BDE'S (user, 2026-10-12): say it in plain words, and point to the way forward.
    const bdeOnly = need === 'schedule' || need === 'reschedule';
    res.status(403).json({
      error: bdeOnly ? SCHEDULE_BY_BDE : "This action isn't included in your role's permissions",
      ...(bdeOnly ? { code: 'BDE_BOOKS' } : {}),
    });
    return null;
  }
  // SCOPE: acting needs the record to be in YOUR scope, the same fragment the
  // calendar list uses — loading by id alone let any recruiter cancel or
  // reschedule another team's interview.
  const app = await prisma.application.findFirst({
    where: { AND: [{ id: req.params.id }, calendarScope(req.user)] },
    include: { candidate: true, requirement: { include: { client: true } } },
  });
  if (!app) { await notFoundOrOutOfScope(req, res); return null; }
  // A DATE WITH NO STATUS (old imports, about 1,020 rows; audit 2026-12-07): the Calendar shows them as interviews, so they act as one - booked
  // while the date is ahead, done once it has passed - instead of "No interview on this application"
  if (!app.interviewStatus && app.interviewAt) app.interviewStatus = new Date(app.interviewAt).getTime() > Date.now() ? 'SCHEDULED' : 'COMPLETED';
  if (!app.interviewStatus) { res.status(400).json({ error: 'No interview on this application' }); return null; }
  return app;
}

async function notFoundOrOutOfScope(req, res) {
  const exists = await prisma.application.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (exists) res.status(403).json({ error: 'This record is outside your access scope' });
  else res.status(404).json({ error: 'Application not found' });
}

async function recordEvent(applicationId, status, extra = {}) {
  await prisma.interviewEvent.create({ data: { applicationId, status, ...extra } });
}

// "Start interview": for each row, what THIS login may do (utils/interviewMeet.js startState). The panel's user ids are
// read from the application's own panel rows (the BDE team's rows carry no panel, so they are read separately).
async function decorateStart(user, rows, apps) {
  try {
    if (!user) return;
    const IM = require('../utils/interviewMeet'); // eslint-disable-line global-require
    const ctx = await IM.startCtx(user);
    const ids = apps.map((a) => a.id);
    let pan = [];
    for (let i = 0; i < ids.length; i += 500) {
      // eslint-disable-next-line no-await-in-loop
      pan = pan.concat(await prisma.interviewPanelist.findMany({ where: { applicationId: { in: ids.slice(i, i + 500) }, userId: { not: null } }, select: { applicationId: true, round: true, userId: true } }).catch(() => []));
    }
    const byId = new Map(apps.map((a) => [a.id, a]));
    rows.forEach((r) => {
      const a = byId.get(r.id);
      if (!a) return;
      const pu = pan.filter((p) => p.applicationId === a.id && p.round === (a.interviewRound || 1)).map((p) => p.userId);
      r.start = IM.startState(ctx, user, a, pu);
      r.startedAt = a.interviewStartedAt || null;
      r.canSetLink = IM.mayStart(ctx, user, a, pu) && IM.STARTABLE.includes(a.interviewStatus) && IM.isOnline(a);
    });
  } catch { /* the button is a convenience: the list still loads */ }
}

async function respondWith(res, id, extra = {}) {
  const app = await prisma.application.findUnique({ where: { id }, include: CALENDAR_INCLUDE });
  const bdeView = isBdeView(res.req && res.req.user);
  await require('../utils/applicationSeat').seatMap().catch(() => null); // eslint-disable-line global-require
  const row = shapeRecruitment(app, bdeView);
  // eslint-disable-next-line global-require
  row.panel = bdeView ? [] : ((await require('../utils/interviewPanel').panelsFor([app])).get(app.id) || []);
  await decorateStart(res.req && res.req.user, [row], [app]);
  res.json({ ...row, ...extra });
}

// ---------------------------------------------------------------------------
// B4 (2026-10-06): THE INTERVIEW PANEL, AND "CREATE MEETING LINK".
//   GET  /interviews/panel-options?q=        staff logins to pick from
//   PUT  /interviews/:id/panel               { panel: [{userId} | {name, email}] }
//   POST /interviews/:id/panel/:pid/feedback one panelist's own scorecard
//   GET  /interviews/meeting-link/setup      is Calendar Sync set up? (+ steps)
//   POST /interviews/:id/meeting-link        a REAL Meet / Teams link, or
//                                            "built, needs an account"
// The overall decision is still ONE (the Internal feedback + Decide).
// ---------------------------------------------------------------------------
router.get('/interviews/panel-options', async (req, res) => {
  // eslint-disable-next-line global-require
  res.json({ rows: await require('../utils/interviewPanel').staffOptions(req.query.q) });
});

router.put('/interviews/:id/panel', async (req, res) => {
  const app = await loadInterview(req, res);
  if (!app) return undefined;
  // eslint-disable-next-line global-require
  const PANEL = require('../utils/interviewPanel');
  if (!PANEL.ready()) return res.status(503).json({ error: 'The panel is being set up (database update pending). Please try again later.' });
  const parsed = await PANEL.parsePanel((req.body || {}).panel);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  if (!parsed.entries || !parsed.entries.length) return res.status(400).json({ error: 'Add at least one interviewer.' });
  const round = app.interviewRound || 1;
  await PANEL.setPanel(app.id, round, parsed.entries);
  const names = PANEL.namesOf(parsed.entries);
  await prisma.application.update({ where: { id: app.id }, data: { interviewer: names } });
  await logAudit({ userId: req.user.id, action: `Interview panel set — round ${round}`, entity: 'Application', entityId: app.id, fromValue: app.interviewer || '—', toValue: names });
  return respondWith(res, app.id, { message: `Saved. Panel: ${names}.` });
});

router.post('/interviews/:id/panel/:pid/feedback', async (req, res) => {
  // eslint-disable-next-line global-require
  const PANEL = require('../utils/interviewPanel');
  if (!PANEL.ready()) return res.status(503).json({ error: 'The panel is being set up. Please try again later.' });
  const member = await prisma.interviewPanelist.findUnique({ where: { id: req.params.pid } });
  if (!member || member.applicationId !== req.params.id) return res.status(404).json({ error: 'That panel member was not found on this interview.' });
  // The panelist themself, or anyone who runs this interview (for an outside
  // interviewer whose feedback came by phone / email).
  const own = !!member.userId && member.userId === req.user.id;
  let app;
  if (own) {
    app = await prisma.application.findUnique({ where: { id: member.applicationId }, include: { candidate: true, requirement: { include: { client: true } } } });
    if (app && !app.interviewStatus && app.interviewAt) app.interviewStatus = new Date(app.interviewAt).getTime() > Date.now() ? 'SCHEDULED' : 'COMPLETED'; // a date with no status acts as an interview (2026-12-07)
    if (!app || !app.interviewStatus) return res.status(400).json({ error: 'No interview on this application' });
  } else {
    app = await loadInterview(req, res, 'feedback');
    if (!app) return undefined;
  }
  if (['CANCELLED', 'NO_SHOW'].includes(app.interviewStatus)) {
    return res.status(409).json({ error: `This interview is ${interviewStatusLabel(app.interviewStatus)} — no feedback is due.` });
  }
  const card = PANEL.readScorecard(req.body);
  if (card.error) return res.status(400).json({ error: card.error });
  await prisma.interviewPanelist.update({
    where: { id: member.id },
    data: { ...card.data, feedbackAt: new Date(), feedbackById: req.user.id, feedbackByName: own ? req.user.name : `${req.user.name} (for ${member.name})` },
  });
  await logAudit({ userId: req.user.id, action: `Panel feedback — ${member.name}: ${card.data.recommendation}`, entity: 'Application', entityId: app.id, toValue: card.data.recommendation });
  const r = app.requirement || {};
  // eslint-disable-next-line global-require
  await require('../utils/notify').notifyUsers([r.recruiterId, r.tlId], {
    title: `Panel feedback: ${app.candidate.name}`,
    message: `${member.name} — ${card.data.recommendation}. Open Interviews → Waiting for feedback to see the whole panel and decide.`,
    exceptUserId: req.user.id,
  });
  return respondWith(res, app.id, { message: `Saved. ${member.name}: ${card.data.recommendation}.` });
});

// CLIENT MEET LINKS (founder 2026-12-07, utils/clientMeet.js): one standing interview link per client, listed on the Interview Calendar's
// "Client Meet links" tab for the BDE to copy. The list = the clients this login sees; whoever may book interviews sets or changes a link.
router.get('/client-meet-links', async (req, res) => {
  try {
    const CM = require('../utils/clientMeet'); // eslint-disable-line global-require
    const [clients, links, mayEdit] = await Promise.all([
      prisma.client.findMany({
        where: { AND: [clientWhere(req.user), { OR: [{ clientType: null }, { clientType: { not: 'Internal' } }] }, { OR: [{ status: null }, { status: { notIn: ['Archived'] } }] }] },
        select: { id: true, name: true, ownerDepartment: true, status: true },
        orderBy: { name: 'asc' },
      }),
      CM.all(),
      can(req.user, 'ats', 'interviews', 'Schedule Interview', 'edit'),
    ]);
    // the link the client's interviews used last, offered as "Keep this link" where no standing link is saved yet (nothing is written by itself)
    const lastUsed = new Map();
    const noLink = clients.filter((c) => !links.has(c.id)).map((c) => c.id);
    for (let i = 0; i < noLink.length; i += 400) {
      // eslint-disable-next-line no-await-in-loop
      const got = await prisma.application.findMany({
        where: { interviewMeetingLink: { startsWith: 'https://' }, requirement: { clientId: { in: noLink.slice(i, i + 400) }, internal: false } },
        select: { interviewMeetingLink: true, interviewAt: true, requirement: { select: { clientId: true } } },
        orderBy: { interviewAt: 'desc' },
      });
      got.forEach((a) => { const k = a.requirement.clientId; if (!lastUsed.has(k)) lastUsed.set(k, { url: a.interviewMeetingLink, at: a.interviewAt }); });
    }
    const rows = clients.map((c) => { const l = links.get(c.id); const lu = lastUsed.get(c.id); return { clientId: c.id, client: c.name, department: c.ownerDepartment || null, inactive: c.status === 'Inactive', url: l ? l.url : null, byName: l ? l.byName : null, at: l ? l.at : null, how: l ? l.how : null, lastUsed: lu ? lu.url : null, lastUsedAt: lu ? lu.at : null }; });
    res.json({ rows, mayEdit, withLink: rows.filter((r) => r.url).length });
  } catch (e) { res.status(500).json({ error: 'Could not load the client links.' }); }
});
router.put('/client-meet-links/:clientId', async (req, res) => {
  if (!(await can(req.user, 'ats', 'interviews', 'Schedule Interview', 'edit'))) return res.status(403).json({ error: SCHEDULE_BY_BDE, code: 'BDE_BOOKS' });
  const client = await prisma.client.findFirst({ where: { AND: [{ id: String(req.params.clientId || '') }, clientWhere(req.user)] }, select: { id: true, name: true } });
  if (!client) return res.status(404).json({ error: 'Client not found.' });
  const CM = require('../utils/clientMeet'); // eslint-disable-line global-require
  const raw = String((req.body && req.body.url) || '').trim();
  const before = await CM.get(client.id);
  if (!raw) {
    await CM.set(client.id, '', req.user);
    await logAudit({ userId: req.user.id, action: 'Client meeting link removed', entity: 'Client', entityId: client.id, fromValue: before ? before.url : '—', toValue: '—' });
    return res.json({ ok: true, url: null, message: `${client.name} has no standing link now.` });
  }
  const chk = require('../utils/interviewMeet').checkLink(raw); // eslint-disable-line global-require
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  const v = await CM.set(client.id, chk.url, req.user);
  await logAudit({ userId: req.user.id, action: 'Client meeting link set', entity: 'Client', entityId: client.id, fromValue: before ? before.url : '—', toValue: chk.url });
  return res.json({ ok: true, url: v.url, warning: chk.warning || null, message: `Saved. Every online interview of ${client.name} uses this link.` });
});

router.get('/interviews/meeting-link/setup', async (req, res) => {
  // eslint-disable-next-line global-require
  res.json(await require('../utils/meetingLinks').setupReport());
});

router.post('/interviews/:id/meeting-link', async (req, res) => {
  const app = await loadInterview(req, res);
  if (!app) return undefined;
  if (!app.interviewAt) return res.status(409).json({ error: 'Book the date and time first.' });
  const IMM = require('../utils/interviewMeet'); // eslint-disable-line global-require
  if (!IMM.isOnline(app)) return res.status(409).json({ error: IMM.isPhone(app) ? 'This interview is a conference call, so it needs no meeting link.' : 'This interview is in person, so it needs no meeting link.' });
  const r = app.requirement || {};
  // THE CLIENT'S OWN LINK FIRST (founder 2026-12-07): no new meeting each time - the client's standing link is put on the interview
  if (!r.internal && r.clientId) {
    const cl = await require('../utils/clientMeet').get(r.clientId); // eslint-disable-line global-require
    if (cl) {
      await prisma.application.update({ where: { id: app.id }, data: { interviewMeetingLink: cl.url } });
      await logAudit({ userId: req.user.id, action: "Meeting link set — the client's standing link", entity: 'Application', entityId: app.id, fromValue: app.interviewMeetingLink || '—', toValue: cl.url });
      await require('../utils/interviewMeet').sendInvites(app.id, 'rescheduled', { actor: req.user, reason: 'The meeting link is added' }).catch(() => null); // eslint-disable-line global-require
      return respondWith(res, app.id, { message: `${(r.client && r.client.name) || 'The client'}'s meeting link is on the interview and sent to the candidate.`, meetingLink: cl.url });
    }
  }
  // eslint-disable-next-line global-require
  const ML = require('../utils/meetingLinks');
  const company = r.internal ? 'TeamLink' : (r.client && r.client.name) || '';
  const made = await ML.createMeeting({
    title: `Interview: ${app.candidate.name} — ${r.title || 'Requirement'}${company ? ` (${company})` : ''}`,
    description: `Round ${app.interviewRound || 1}. Interviewer(s): ${app.interviewer || 'to be confirmed'}. Booked in TeamLink.`,
    start: app.interviewAt,
  });
  if (made.needsAccount || !made.ok) {
    // no Google / Teams account: the company Meet link, else a Jitsi room - saved and mailed to the candidate at once (2026-11-03)
    const fb = await require('../utils/interviewMeet').fallbackLink(app); // eslint-disable-line global-require
    if (!fb) return res.status(409).json({ needsAccount: true, error: require('../utils/interviewMeet').PASTE_LINK }); // eslint-disable-line global-require
    await prisma.application.update({ where: { id: app.id }, data: { interviewMeetingLink: fb.url } });
    await logAudit({ userId: req.user.id, action: `Meeting link created — ${fb.provider}`, entity: 'Application', entityId: app.id, fromValue: app.interviewMeetingLink || '—', toValue: fb.url });
    await require('../utils/interviewMeet').sendInvites(app.id, 'rescheduled', { actor: req.user, reason: 'The meeting link is added' }).catch(() => null); // eslint-disable-line global-require
    return respondWith(res, app.id, { message: `${fb.provider} link created, saved and sent to the candidate.`, meetingLink: fb.url });
  }
  if (made.needsAccount) {
    return res.status(409).json({
      needsAccount: true,
      error: 'Built — needs an account. Ask your Admin to connect Google Meet or Microsoft Teams in Administration → Integrations → Calendar Sync. Until then, paste the meeting link by hand.',
      setup: made.report,
    });
  }
  if (!made.ok) return res.status(502).json({ error: made.error });
  await prisma.application.update({ where: { id: app.id }, data: { interviewMeetingLink: made.url } });
  await logAudit({ userId: req.user.id, action: `Meeting link created — ${made.provider}`, entity: 'Application', entityId: app.id, fromValue: app.interviewMeetingLink || '—', toValue: made.url, reason: made.eventId ? `calendar event ${made.eventId}` : null });
  return respondWith(res, app.id, { message: `${made.provider} link created and saved on the interview.`, meetingLink: made.url });
});

// Scheduled -> Confirmed -> Started -> Completed -> Pending Feedback. A step FORWARD may be skipped (founder 2026-11-30: "bde interview
// book chesthey adhi ipovali" - a booked interview is marked done in one click); each skipped step is still written to the history.
// Confirm / start / complete is RUNNING the interview, not booking it: whoever may book OR give feedback may do it.
router.patch('/interviews/:id/advance', async (req, res) => {
  const app = await loadInterview(req, res, 'either');
  if (!app) return;
  const { to } = req.body;
  if (INTERVIEW_TERMINAL.includes(app.interviewStatus)) {
    return res.status(409).json({ error: `This interview is ${interviewStatusLabel(app.interviewStatus)} — reschedule it instead` });
  }
  const expected = INTERVIEW_NEXT[app.interviewStatus];
  if (!expected) return res.status(409).json({ error: `An interview cannot be advanced from ${interviewStatusLabel(app.interviewStatus)}` });
  const CHAIN = ['SCHEDULED', 'CONFIRMED', 'STARTED', 'COMPLETED'];
  const fromAt = CHAIN.indexOf(app.interviewStatus === 'RESCHEDULED' ? 'SCHEDULED' : app.interviewStatus);
  const toAt = CHAIN.indexOf(to);
  if (to !== expected && !(fromAt >= 0 && toAt > fromAt)) {
    return res.status(400).json({ error: `Interview must go ${interviewStatusLabel(app.interviewStatus)} → ${interviewStatusLabel(expected)}` });
  }
  const skipped = to === expected ? [] : CHAIN.slice(fromAt + 1, toAt); // the steps jumped over, in order

  const data = { interviewStatus: to };
  if (to === 'STARTED' || (to === 'COMPLETED' && !app.interviewStartedAt)) data.interviewStartedAt = new Date();
  // Completing an interview lands it in Pending Feedback straight away: the
  // feedback is what actually closes it out.
  if (to === 'COMPLETED') { data.interviewCompletedAt = new Date(); data.interviewStatus = 'PENDING_FEEDBACK'; }

  const updated = await prisma.application.update({ where: { id: app.id }, data });
  for (const step of skipped) await recordEvent(app.id, step, { by: req.user.name }); // eslint-disable-line no-await-in-loop
  await recordEvent(app.id, to, { by: req.user.name });
  if (to === 'COMPLETED') await recordEvent(app.id, 'PENDING_FEEDBACK', { by: 'System' });
  await logAudit({
    userId: req.user.id, action: `Interview ${interviewStatusLabel(updated.interviewStatus)}`,
    entity: 'Application', entityId: app.id,
    fromValue: interviewStatusLabel(app.interviewStatus), toValue: interviewStatusLabel(updated.interviewStatus),
  });
  await respondWith(res, app.id);
});

// Review #2 §16 — record which kind of interview this is (Recruiter / TL /
// Client Interview) in the existing interviewType column. The AI interview is
// its own record and is never set here.
router.patch('/interviews/:id/type', async (req, res) => {
  const app = await loadInterview(req, res);
  if (!app) return;
  const type = String(req.body.interviewType || req.body.type || '').trim();
  if (!INTERVIEW_SLOT_TYPES.includes(type)) {
    return res.status(400).json({ error: `Interview type must be one of: ${INTERVIEW_SLOT_TYPES.join(', ')}` });
  }
  if (app.interviewType !== type) {
    await prisma.application.update({ where: { id: app.id }, data: { interviewType: type } });
    await logAudit({
      userId: req.user.id, action: `Interview type set — ${type}`, entity: 'Application',
      entityId: app.id, fromValue: app.interviewType || '—', toValue: type,
    });
  }
  await respondWith(res, app.id);
});

// An old interview is closed quietly (2026-12-23): tidying up an August entry must not mail the candidate or the client
// "cancelled" / "we missed you". Our own people still get the in-app notice.
const QUIET_AFTER_MS = 2 * 24 * 60 * 60 * 1000;
const isOldInterview = (app) => !!app.interviewAt && Date.now() - app.interviewAt.getTime() > QUIET_AFTER_MS;

// A cancelled interview is NOT a rejection — the candidate stays where they were.
router.post('/interviews/:id/cancel', async (req, res) => {
  const app = await loadInterview(req, res);
  if (!app) return;
  const reason = (req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'A cancellation reason is required' });
  await prisma.application.update({
    where: { id: app.id },
    data: { interviewStatus: 'CANCELLED', interviewCancelReason: reason },
  });
  await recordEvent(app.id, 'CANCELLED', { reason, by: req.user.name });
  await logAudit({
    userId: req.user.id, action: `Interview cancelled — ${reason}`, entity: 'Application',
    entityId: app.id, fromValue: interviewStatusLabel(app.interviewStatus), toValue: 'Cancelled',
  });
  // Everyone who was told about the booking is told it is off (§11) - except for an old interview, see isOldInterview.
  const quiet = isOldInterview(app);
  await require('../utils/interviewNotices').announceInterview(app.id, 'cancelled', { actor: req.user, reason, candidateEmail: false, staffOnly: quiet }); // eslint-disable-line global-require
  // The e-mail with the calendar CANCEL (same entry in the calendar). Never blocks the cancel.
  const mailOut = quiet
    ? { sent: 0, failed: 0, notConfigured: false, message: 'This interview was more than 2 days ago, so nobody was emailed.' }
    : await require('../utils/interviewMeet').sendInvites(app.id, 'cancelled', { actor: req.user, reason }); // eslint-disable-line global-require
  await respondWith(res, app.id, { invites: { sent: mailOut.sent, failed: mailOut.failed, notConfigured: mailOut.notConfigured, message: mailOut.message } });
});

// "Did not attend" (change list §11, 2026-10-03) — asked from the interview's
// feedback form only (the calendar row has no No Show button). A reason is
// required, and a new time may be offered in the same step: the slot is then
// rescheduled (history keeps both) and everyone is told.
router.post('/interviews/:id/no-show', async (req, res) => {
  const app = await loadInterview(req, res, 'either');
  if (!app) return;
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Say why the candidate did not attend.' });
  if (['CANCELLED', 'FEEDBACK_SUBMITTED'].includes(app.interviewStatus)) {
    return res.status(409).json({ error: `This interview is ${interviewStatusLabel(app.interviewStatus)} — it cannot be marked "did not attend".` });
  }
  let when = null;
  if (req.body.rescheduleAt) {
    // A NEW TIME is a booking: the BDE's, and the recruiter's own candidate (owner 2026-12-21; the plain "did not attend" stays with the feedback holders).
    if (!(await canMoveInterview(req.user))) {
      return res.status(403).json({ error: SCHEDULE_BY_BDE, code: 'BDE_BOOKS' });
    }
    when = new Date(req.body.rescheduleAt);
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'The new time is not valid.' });
    if (when.getTime() < Date.now() - 5 * 60000) return res.status(400).json({ error: 'The new time has already passed — pick a later time.' });
  }
  await prisma.application.update({ where: { id: app.id }, data: { interviewStatus: 'NO_SHOW', interviewCancelReason: `Did not attend — ${reason}` } });
  await recordEvent(app.id, 'NO_SHOW', { reason: `Did not attend — ${reason}`, by: req.user.name });
  await logAudit({
    userId: req.user.id, action: `Interview — did not attend (${reason})`, entity: 'Application',
    entityId: app.id, fromValue: interviewStatusLabel(app.interviewStatus), toValue: 'No Show', reason,
  });
  const IN = require('../utils/interviewNotices'); // eslint-disable-line global-require
  if (when) {
    const fromSlot = app.interviewAt ? app.interviewAt.toISOString() : '—';
    await prisma.application.update({
      where: { id: app.id },
      data: { interviewStatus: 'RESCHEDULED', interviewAt: when, interviewRescheduleCount: app.interviewRescheduleCount + 1, interviewCancelReason: null },
    });
    await recordEvent(app.id, 'RESCHEDULED', { reason: `New time after did not attend — ${reason}`, by: req.user.name, fromSlot, toSlot: when.toISOString() });
    await IN.announceInterview(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason: 'The candidate did not attend — a new time is booked', candidateEmail: false });
    await require('../utils/interviewMeet').sendInvites(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason: 'The candidate did not attend - a new time is booked' }); // eslint-disable-line global-require
  } else {
    await IN.announceInterview(app.id, 'no_show', { actor: req.user, reason, candidateEmail: true, staffOnly: require('../utils/tellChoice').quiet(app) });
  }
  await respondWith(res, app.id);
});

// EDIT AN INTERVIEW (founder 2026-12-02: "if i need to edit the timings how can i do?" - "not only timings, how anything i want to
// edit"): one window changes the day and time, type, mode, interviewer, round, place and meeting link. A new day / time is a reschedule
// (history kept, count + 1, everyone told, invite re-sent); a time between 9 PM and 7 AM asks once more (2:45 AM was saved for a
// 2:45 PM interview); saving the same thing twice changes nothing.
// an interview already held: a time given now is the time it was held, and nobody is sent a new invite for it
const DONE_NO_TIME = ['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED'];
router.put('/interviews/:id/details', async (req, res) => {
  const app = await loadInterview(req, res, 'reschedule');
  if (!app) return;
  const b = req.body || {};
  // A RECRUITER (owner 2026-12-21) moves the date and time only: the type, mode, interviewer, place, link and round stay with the BDE
  // (a Recruiter's own window sends just the date, the time and the reason), and a finished interview is not moved.
  if (!(await can(req.user, 'ats', 'interviews', 'Schedule Interview', 'edit'))) {
    if (['interviewType', 'interviewMode', 'interviewer', 'interviewLocation', 'interviewMeetingLink', 'interviewRound'].some((k) => b[k] !== undefined && b[k] !== '')) {
      return res.status(403).json({ error: 'The type, mode, interviewer, place, link and round are changed by the client manager (BDE). You can move the date and time.', code: 'BDE_BOOKS' });
    }
    if (!(b.date && b.time)) return res.status(400).json({ error: 'Pick the new date and time.' });
    if (DONE_NO_TIME.includes(app.interviewStatus)) return res.status(409).json({ error: RESCHEDULE_DONE });
  }
  const data = {};
  const changes = [];
  const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
  if (b.interviewType !== undefined) {
    const t = str(b.interviewType, 60);
    if (t && !INTERVIEW_SLOT_TYPES.includes(t)) return res.status(400).json({ error: `Interview type must be one of: ${INTERVIEW_SLOT_TYPES.join(', ')}` });
    if (t && t !== (app.interviewType || '')) { data.interviewType = t; changes.push(['Interview type', app.interviewType || '—', t]); }
  }
  if (b.interviewMode !== undefined) {
    const m = INTERVIEW_MODES.find((x) => x.toLowerCase() === str(b.interviewMode, 30).toLowerCase());
    if (b.interviewMode && !m) return res.status(400).json({ error: `Mode must be one of: ${INTERVIEW_MODES.join(', ')}` });
    if (m && m !== (app.interviewMode || '')) { data.interviewMode = m; changes.push(['Mode', app.interviewMode || '—', m]); }
  }
  [['interviewer', 'Interviewer', 160], ['interviewLocation', 'Location', 300], ['interviewMeetingLink', 'Meeting link', 500]].forEach(([k, label, max]) => {
    if (b[k] === undefined) return;
    const v = str(b[k], max) || null;
    if ((v || '') !== (app[k] || '')) { data[k] = v; changes.push([label, app[k] || '—', v || '—']); }
  });
  if (data.interviewMeetingLink && !/^https?:\/\//i.test(data.interviewMeetingLink)) return res.status(400).json({ error: 'The meeting link must start with http:// or https://' });
  // changed to Conference call / In person: the old Meet link goes, the same as at booking (only an online interview has one)
  if (data.interviewMode && data.interviewMode !== 'Online' && (data.interviewMeetingLink !== undefined ? data.interviewMeetingLink : app.interviewMeetingLink)) {
    const at = changes.findIndex((c) => c[0] === 'Meeting link'); if (at >= 0) changes.splice(at, 1);
    data.interviewMeetingLink = null; if (app.interviewMeetingLink) changes.push(['Meeting link', app.interviewMeetingLink, '—']);
  }
  // the same for the address: only an in person interview has one
  if (data.interviewMode && data.interviewMode !== 'In Person' && (data.interviewLocation !== undefined ? data.interviewLocation : app.interviewLocation)) {
    const at = changes.findIndex((c) => c[0] === 'Location'); if (at >= 0) changes.splice(at, 1);
    data.interviewLocation = null; if (app.interviewLocation) changes.push(['Location', app.interviewLocation, '—']);
  }
  if (b.interviewRound !== undefined && b.interviewRound !== '') {
    const r = Math.round(Number(b.interviewRound));
    if (!(r >= 1 && r <= 10)) return res.status(400).json({ error: 'The round is a number from 1 to 10.' });
    if (r !== (app.interviewRound || 1)) { data.interviewRound = r; changes.push(['Round', String(app.interviewRound || 1), String(r)]); }
  }
  let when = null;
  let pastTime = false;
  if (b.date || b.time) {
    const date = str(b.date, 10); const time = str(b.time, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return res.status(400).json({ error: 'Pick the date and the time.' });
    when = new Date(`${date}T${time}:00+05:30`); // India time, written out
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'That date or time is not valid.' });
    if (app.interviewAt && Math.abs(new Date(app.interviewAt).getTime() - when.getTime()) < 60000) when = null; // the same time: not a move
    else if (when.getTime() < Date.now() - 5 * 60000 && DONE_NO_TIME.includes(app.interviewStatus)) {
      // AN INTERVIEW THAT IS ALREADY DONE GETS THE TIME IT WAS HELD (founder 2026-12-08: Divya's round 1 conference call was held on
      // 7 Dec 4 PM, but she was moved to Interview done with no time, so no month counted her): the past day is recorded as it was -
      // not a reschedule, the status stays, nobody is told and no invite goes.
      pastTime = true;
    } else {
      if (when.getTime() < Date.now() - 5 * 60000) return res.status(400).json({ error: 'That time has already passed - pick a later time.' });
      const hh = Number(time.slice(0, 2));
      if ((hh >= 21 || hh < 7) && !b.nightOk) {
        const h12 = `${((hh + 11) % 12) + 1}:${time.slice(3)} ${hh < 12 ? 'AM' : 'PM'}`;
        return res.status(409).json({ error: `${h12} is at night. If you meant the daytime, change AM / PM; if the night time is right, tick "Yes, this time is right".`, code: 'NIGHT_TIME' });
      }
    }
  }
  if (!when && !changes.length) return res.status(200).json({ ok: true, unchanged: true, message: 'Nothing changed.' });
  const reason = str(b.reason, 300) || 'Interview details edited';
  if (when && pastTime) data.interviewAt = when;
  else if (when) {
    data.interviewAt = when; data.interviewStatus = 'RESCHEDULED'; data.interviewRescheduleCount = (app.interviewRescheduleCount || 0) + 1; data.interviewCancelReason = null;
  }
  await prisma.application.update({ where: { id: app.id }, data });
  if (when && pastTime) {
    const fromSlot = app.interviewAt ? app.interviewAt.toISOString() : '—';
    await recordEvent(app.id, app.interviewStatus, { reason: `Interview time recorded (it was held then) — ${reason}`, by: req.user.name, fromSlot: app.interviewAt ? fromSlot : null, toSlot: when.toISOString() });
    await logAudit({ userId: req.user.id, action: `Interview time recorded — ${reason}`, entity: 'Application', entityId: app.id, fromValue: fromSlot, toValue: when.toISOString() });
  } else if (when) {
    const fromSlot = app.interviewAt ? app.interviewAt.toISOString() : '—';
    await recordEvent(app.id, 'RESCHEDULED', { reason, by: req.user.name, fromSlot, toSlot: when.toISOString() });
    await logAudit({ userId: req.user.id, action: `Interview rescheduled — ${reason}`, entity: 'Application', entityId: app.id, fromValue: fromSlot, toValue: when.toISOString() });
  }
  for (const [label, from, to] of changes) { // eslint-disable-line no-restricted-syntax
    await logAudit({ userId: req.user.id, action: `Interview ${label.toLowerCase()} changed`, entity: 'Application', entityId: app.id, fromValue: String(from), toValue: String(to), reason }); // eslint-disable-line no-await-in-loop
  }
  // the new time / place reaches everyone, and the calendar invite is sent again (never blocks the save)
  if (!pastTime && !DONE_NO_TIME.includes(app.interviewStatus) && (when || changes.some(([l]) => ['Mode', 'Location', 'Meeting link'].includes(l)))) {
    await require('../utils/interviewNotices').announceInterview(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason, candidateEmail: false }).catch(() => {}); // eslint-disable-line global-require
    await require('../utils/interviewMeet').sendInvites(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason }).catch(() => {}); // eslint-disable-line global-require
  }
  await respondWith(res, app.id);
});

// Every reschedule is appended to the history — the old slot is never lost.
router.post('/interviews/:id/reschedule', async (req, res) => {
  const app = await loadInterview(req, res, 'reschedule');
  if (!app) return;
  const { interviewAt } = req.body;
  const reason = (req.body.reason || '').trim();
  if (!interviewAt) return res.status(400).json({ error: 'A new date is required' });
  if (!reason) return res.status(400).json({ error: 'A reason is required' });
  const when = new Date(interviewAt);
  if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'That date is not valid' });
  // A RECRUITER (owner 2026-12-21) moves an interview that is still open to a time that has not passed; a finished one is the BDE's
  if (!(await can(req.user, 'ats', 'interviews', 'Schedule Interview', 'edit'))) {
    if (DONE_NO_TIME.includes(app.interviewStatus)) return res.status(409).json({ error: RESCHEDULE_DONE });
    if (when.getTime() < Date.now() - 5 * 60000) return res.status(400).json({ error: 'That time has already passed - pick a later time.' });
  }
  // THE SAME MOVE TWICE IS NOT A NEW RESCHEDULE (2026-12-02: one Reschedule was saved 6 times in 4 seconds - "moved 6x")
  if (app.interviewAt && Math.abs(new Date(app.interviewAt).getTime() - when.getTime()) < 60000) return res.status(409).json({ error: 'The interview is already at that time.', code: 'SAME_TIME' });

  const fromSlot = app.interviewAt ? app.interviewAt.toISOString() : '—';
  await prisma.application.update({
    where: { id: app.id },
    data: {
      interviewStatus: 'RESCHEDULED',
      interviewAt: when,
      interviewRescheduleCount: app.interviewRescheduleCount + 1,
      interviewCancelReason: null,
    },
  });
  await recordEvent(app.id, 'RESCHEDULED', { reason, by: req.user.name, fromSlot, toSlot: when.toISOString() });
  await logAudit({
    userId: req.user.id, action: `Interview rescheduled — ${reason}`, entity: 'Application',
    entityId: app.id, fromValue: fromSlot, toValue: when.toISOString(),
  });
  // Everyone is told the new time; the reminders re-arm for the new slot.
  await require('../utils/interviewNotices').announceInterview(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason, candidateEmail: false }); // eslint-disable-line global-require
  // The e-mail with the updated calendar invite (same UID, higher SEQUENCE). Never blocks the reschedule.
  const mailOut = await require('../utils/interviewMeet').sendInvites(app.id, 'rescheduled', { actor: req.user, fromSlot: app.interviewAt, reason }); // eslint-disable-line global-require
  await respondWith(res, app.id, { invites: { sent: mailOut.sent, failed: mailOut.failed, notConfigured: mailOut.notConfigured, message: mailOut.message } });
});

// CORRECT A WRONG RESULT (utils/outcomeCorrection.js): Super Admin, BDE and Developer logins only.
router.post('/interviews/:id/correct-result', async (req, res, next) => {
  try {
    const out = await require('../utils/outcomeCorrection').correct(req.user, req.params.id, req.body || {}); // eslint-disable-line global-require
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return res.json(out.body);
  } catch (e) { return next(e); }
});

// INTERNAL interview feedback — the panel’s own record.
//
//   Completed -> Feedback Pending -> Feedback Submitted -> Decision
//
// The form is Technical Skills, Communication, Experience, Role Fit, Overall
// Feedback and a Recommendation of Selected / Rejected / Hold. Submitting it
// moves the interview’s STATUS to Feedback Submitted; the RESULT it records
// is a separate column and the pipeline decision is a separate action
// (POST /ats/interviews/:id/decision). Deliberately separate from
// aiInterviewScore, and separate from the client’s own feedback record.
router.post('/interviews/:id/feedback', async (req, res) => {
  const app = await loadInterview(req, res, 'feedback');
  if (!app) return;
  // The short form (rating · strengths · concerns · decision — change list
  // §11) is folded into the same record; see utils/shortFeedback.js.
  const SF = require('../utils/shortFeedback'); // eslint-disable-line global-require
  const short = SF.fromShortForm(req.body);
  const shortProblem = SF.shortFormProblem(short);
  if (shortProblem) return res.status(400).json({ error: shortProblem });
  if (short) {
    req.body.feedback = short.overall;
    Object.assign(req.body, short.ratings);
    if (req.body.score === undefined) req.body.score = '';
  }
  if (['CANCELLED', 'NO_SHOW'].includes(app.interviewStatus)) {
    return res.status(409).json({ error: `This interview is ${interviewStatusLabel(app.interviewStatus)} — book a new time before giving feedback.` });
  }
  // Typed round feedback (utils/interviewRounds.js): Technical / HR / Management forms. The plain form still works (type "Other").
  const IRn = require('../utils/interviewRounds'); // eslint-disable-line global-require
  let roundFb = null;
  if (req.body.roundType) {
    const typed = IRn.cleanFeedback(req.body.roundType, { ...req.body, overall: req.body.overall || req.body.feedback, recommendation: req.body.recommendation || req.body.result });
    if (typed.error) return res.status(400).json({ error: typed.error });
    roundFb = typed.value;
    req.body.feedback = roundFb.overall;
    req.body.result = roundFb.recommendation;
    ['technical', 'communication', 'experience', 'roleFit'].forEach((k) => { if (roundFb[k] != null) req.body[k] = roundFb[k]; });
  }
  const feedback = (req.body.feedback || req.body.overall || '').trim();
  if (!feedback) return res.status(400).json({ error: 'Feedback is required' });
  // Selected / Rejected / Hold. The prototype’s older wording
  // (Recommended / Not Selected) is still accepted and read back as the new.
  const result = normalizeRecommendation(req.body.result || req.body.recommendation) || 'Selected';
  if (req.body.result && !normalizeRecommendation(req.body.result) && !INTERVIEW_RESULTS.includes(req.body.result)) {
    return res.status(400).json({ error: 'Unknown recommendation' });
  }
  let score = null;
  if (req.body.score !== '' && req.body.score != null) {
    const n = Number(req.body.score);
    if (Number.isNaN(n)) return res.status(400).json({ error: 'Score must be a number' });
    score = Math.max(0, Math.min(100, Math.round(n)));
  }
  const rating = (v) => {
    if (v === '' || v == null) return null;
    const n = Math.round(Number(v));
    return Number.isNaN(n) ? null : Math.max(1, Math.min(5, n));
  };

  {
    // A DECIDED PERSON'S RESULT CHANGES ONLY THROUGH "Correct result" (founder 2026-12-17): saving it here changed the words and left the step
    const OC = require('../utils/outcomeCorrection'); // eslint-disable-line global-require
    if (req.body.nextRound !== true && OC.contradicts(app.stage, result)) {
      return res.status(409).json({ error: OC.mayCorrect(req.user) ? `This person is at ${stageLabel(app.stage)}. To change the result, press "Correct result".` : OC.WHO, code: 'USE_CORRECT_RESULT' });
    }
  }

  await prisma.application.update({
    where: { id: app.id },
    data: {
      interviewStatus: 'FEEDBACK_SUBMITTED', interviewFeedback: feedback,
      interviewResult: req.body.nextRound === true ? 'Next round' : result, interviewScore: score,
      // Completing the interview moves the pipeline forward (to Interview done, with its history row, from any step before it -
      // utils/stepSync.js does it for every screen), but the select/reject decision stays a decision of its own.
    },
  });
  const data = {
    technical: rating(req.body.technical),
    communication: rating(req.body.communication),
    experience: rating(req.body.experience),
    roleFit: rating(req.body.roleFit),
    overall: feedback,
    // "Next round" is its own answer (utils/feedbackSelect.js NEXT_ROUND): it never counts as Selected
    recommendation: req.body.nextRound === true ? 'Next round' : result,
    submittedById: req.user.id,
    submittedBy: req.user.name,
  };
  await prisma.interviewFeedback.upsert({
    where: { applicationId_kind: { applicationId: app.id, kind: 'Internal' } },
    create: { applicationId: app.id, kind: 'Internal', ...data },
    update: data,
  });
  // every round and every edit kept (utils/feedbackHistory.js)
  await require('../utils/feedbackHistory').record(app.id, 'Internal', app.interviewRound || 1, data, req.user).catch(() => {}); // eslint-disable-line global-require
  if (req.body.nextRound === true) await require('../utils/feedbackSelect').nextRoundFromFeedback(req.user, app.id, { kind: 'Internal' }); // eslint-disable-line global-require
  else await require('../utils/feedbackSelect').selectFromFeedback(req.user, app.id, { kind: 'Internal', recommendation: data.recommendation, reject: req.body.reject || null }); // eslint-disable-line global-require
  // ... and as that round's own feedback row (per round, typed): passing this round reads Selected there.
  try {
    let fbType = roundFb && roundFb.roundType;
    if (!fbType) { const cur = (await IRn.roundsOf(app, { withFeedback: false, withAttachments: false })).find((r) => r.round === (app.interviewRound || 1)); fbType = (cur && cur.roundType) || 'Other'; }
    const val = roundFb || { roundType: fbType, technical: data.technical, communication: data.communication, experience: data.experience, roleFit: data.roleFit, details: {}, overall: data.overall, recommendation: result };
    await IRn.saveFeedback(app.id, app.interviewRound || 1, val, req.user);
  } catch (e) { console.error('[round feedback]', e.message); } // eslint-disable-line no-console
  // Round N in the history (layout v3); "Next round" = passed this round, the
  // next one is booked through the same Schedule popup (stored as Selected).
  await recordEvent(app.id, 'FEEDBACK_SUBMITTED', { reason: `Round ${app.interviewRound || 1} feedback — ${req.body.nextRound === true ? 'Next round' : result}`, by: req.user.name });
  // §32 — Interview Scheduled -> Interview Completed is a stage move: history,
  // follow-ups and the next person's notification (utils/stageEvents.js).
  // Only when nothing else moved the step: the feedback write itself (utils/stepSync.js) and the select / reject above already write the
  // history row, so a second "Interview done" row after Selected / Rejected is not added (audit 2026-12-07).
  if (app.stage === 'INTERVIEW_SCHEDULED') {
    const now = await prisma.application.findUnique({ where: { id: app.id }, select: { stage: true } });
    if (now && now.stage === 'INTERVIEW_SCHEDULED') {
      await recordWorkflowMove({
        user: req.user, existing: app, toStage: 'INTERVIEW_COMPLETED', action: 'Interview feedback recorded',
      });
    }
  }
  await logAudit({
    userId: req.user.id, action: `Interview feedback recorded — ${result}`, entity: 'Application',
    entityId: app.id, fromValue: interviewStatusLabel(app.interviewStatus), toValue: 'Feedback Submitted',
  });
  // the AI result call, when "Send message to candidate" is ticked (calling/hooks.js; never throws)
  if (req.body.nextRound !== true) await require('../calling/hooks').onInterviewFeedback({ applicationId: app.id, user: req.user }); // eslint-disable-line global-require
  await respondWith(res, app.id);
});

// SEND THE CLIENT'S FEEDBACK (founder 2026-11-28, utils/feedbackSend.js): after the BDE saves it, one press tells the BDE TL,
// the candidate's team lead and recruiter (bell + mail), mails the candidate the decision and gives the recruiter a task.
// GET .../send = who would get it (the confirm window shows it); POST .../send = send.
router.get('/interviews/:id/feedback/send', async (req, res) => {
  const app = await loadInterview(req, res, 'feedback');
  if (!app) return;
  const FS = require('../utils/feedbackSend'); // eslint-disable-line global-require
  const full = await prisma.application.findUnique({ where: { id: app.id }, include: { candidate: true, requirement: { include: { client: true } }, interviewFeedbacks: true } });
  const who = await FS.recipientsOf(full);
  const { text, rec } = FS.feedbackOf(full);
  const N = require('../utils/interviewNotices'); // eslint-disable-line global-require
  res.json({
    decision: rec, feedback: text,
    team: [...who.bdeTl.map((u) => ({ name: u.name, as: 'BDE TL' })), who.tl && { name: who.tl.name, as: 'Team lead' }, who.recruiter && { name: who.recruiter.name, as: 'Recruiter' }].filter(Boolean),
    candidateEmail: (full.candidate && full.candidate.email) || null,
    candidateOld: require('../utils/oldInterview').isOldInterview(full), // eslint-disable-line global-require
    candidateEmailsOn: await N.candidateEmailsOn(),
    teamMailsOn: (await N.loadSettings().catch(() => ({}))).enabled === true,
    sent: (await prisma.interviewEvent.findMany({ where: { applicationId: app.id, status: 'FEEDBACK_SENT' }, orderBy: { createdAt: 'desc' }, take: 1 }))[0] || null,
  });
});
router.post('/interviews/:id/feedback/send', async (req, res) => {
  const app = await loadInterview(req, res, 'feedback');
  if (!app) return;
  const out = await require('../utils/feedbackSend').sendFeedback(app.id, req.user); // eslint-disable-line global-require
  res.status(out.status || 200).json(out);
});

// ---- ASK FOR AN UPDATE up the chain (founder 2026-11-30, utils/updateRequests.js) ---------------------------------------------------------
// recruiter -> TL -> BDE -> the client; the answer goes back to everyone who asked. The candidate must be in the login's scope.
async function urApp(req, res, id) {
  const app = await prisma.application.findFirst({ where: { AND: [{ id: String(id || '') }, require('../utils/scope').applicationWhere(req.user)] }, select: { id: true } }); // eslint-disable-line global-require
  if (!app) { res.status(404).json({ error: 'That candidate is outside your access.' }); return null; }
  return app;
}
const UR = () => require('../utils/updateRequests'); // eslint-disable-line global-require
router.get('/applications/:id/update-request', async (req, res) => {
  const app = await urApp(req, res, req.params.id); if (!app) return;
  res.json(await UR().stateFor(app.id, req.user));
});
router.post('/applications/:id/update-request', async (req, res) => {
  const app = await urApp(req, res, req.params.id); if (!app) return;
  const out = await UR().ask(app.id, req.user, req.body && req.body.note);
  res.status(out.status || 200).json(out);
});
router.post('/update-requests/:fuId/:act', async (req, res) => {
  const t = await prisma.applicationFollowUp.findUnique({ where: { id: req.params.fuId }, select: { applicationId: true } });
  if (!t) { res.status(404).json({ error: 'That request was not found.' }); return; }
  const app = await urApp(req, res, t.applicationId); if (!app) return;
  const b = req.body || {};
  const fn = { forward: () => UR().forward(req.params.fuId, req.user, b.note), client: () => UR().askedClient(req.params.fuId, req.user, b.note), answer: () => UR().answer(req.params.fuId, req.user, b.answer) }[req.params.act];
  if (!fn) { res.status(400).json({ error: 'Unknown action.' }); return; }
  const out = await fn();
  res.status(out.status || 200).json(out);
});

// ---- AI interview tab actions ----------------------------------------------
// An expired AI interview never rejects the candidate: it can be extended,
// resent, or handed to a recruiter for a manual screen.

async function loadAi(req, res) {
  if (!(await can(req.user, 'ats', 'interviews', 'AI Interview', 'edit'))) {
    res.status(403).json({ error: "This action isn't included in your role's permissions" });
    return null;
  }
  const app = await prisma.application.findFirst({
    where: { AND: [{ id: req.params.id }, calendarScope(req.user)] },
    include: { candidate: true },
  });
  if (!app) { await notFoundOrOutOfScope(req, res); return null; }
  return app;
}

router.post('/ai-interviews/:id/extend', async (req, res) => {
  const app = await loadAi(req, res);
  if (!app) return;
  const days = Number(req.body.days) > 0 ? Math.min(30, Math.round(Number(req.body.days))) : 3;
  const d = new Date();
  d.setDate(d.getDate() + days);
  const deadline = d.toISOString().slice(0, 10);
  await prisma.application.update({
    where: { id: app.id },
    data: { aiInterviewDeadline: deadline, aiInterviewStatus: 'Required' },
  });
  await logAudit({
    userId: req.user.id, action: 'AI interview deadline extended', entity: 'Application',
    entityId: app.id, fromValue: app.aiInterviewDeadline || '—', toValue: deadline,
  });
  res.json({ ok: true, deadline });
});

router.post('/ai-interviews/:id/resend', async (req, res) => {
  const app = await loadAi(req, res);
  if (!app) return;
  await logAudit({
    userId: req.user.id, action: 'AI interview notification resent', entity: 'Application',
    entityId: app.id, toValue: 'Resent',
  });
  res.json({ ok: true, message: 'AI interview invite resent (Email / WhatsApp / SMS).' });
});

router.post('/ai-interviews/:id/manual-review', async (req, res) => {
  const app = await loadAi(req, res);
  if (!app) return;
  await prisma.application.update({ where: { id: app.id }, data: { aiInterviewStatus: 'Manual Review Requested' } });
  await logAudit({
    userId: req.user.id, action: 'Manual review requested for AI interview', entity: 'Application',
    entityId: app.id, fromValue: app.aiInterviewStatus || '—', toValue: 'Manual Review Requested',
  });
  res.json({ ok: true });
});

// GLOBAL SEARCH — "Search TeamLink" (review #3 §13; spec §24 before it). One
// box: candidate name / phone / email / Candidate ID, client name / code /
// GSTIN, requirement ID / title, employee name / Employee ID. Results come back
// grouped and TYPED — CANDIDATE · CLIENT · REQUIREMENT · EMPLOYEE — each row
// with its ID (`code`) and the page it opens (`to`). `counts` are the full
// totals, each list its first `limit` rows (?limit=5 for the top-bar dropdown,
// SEARCH_TAKE for the results page).
//
// SCOPED like every list it links to:
//   Candidates    the caller's candidate scope (a client: only candidates
//                 SHARED with them); contact details for internal users only
//   Requirements  the caller's requirement scope — matched on title, code or
//                 the client's name, and each carries its client's NAME, which
//                 is all a non-client-desk role ever sees of a client
//   Clients       the client desk only (SA / Admin / Manager / Asst Manager /
//                 BDE — permissions "Client List"); `clientsAllowed` says so.
//                 Everyone else gets NO client records, only the name on a
//                 requirement row.
//   Employees     only a login that may view employee records (HRMS ->
//                 Employee Management / view — HR, the leads, SA / Admin) and
//                 only inside their employee scope (utils/scope.js
//                 employeeWhere: a TL their team, an STL their departments …).
//                 A recruiter, a BDE, a client: none. `employeesAllowed` says so.
//
// Candidate ID is printed as Candidate 360 prints it — "ID 4UKHHT91", the
// record id's last eight characters, upper-case — and
// a client with no stored Client ID CL-XXXXXX (utils/clientDuplicates
// displayCode) — both are accepted back as search terms.
const SEARCH_TAKE = 50;
router.get('/search', async (req, res) => {
  // eslint-disable-next-line global-require
  const { employeeWhere } = require('../utils/scope');
  // eslint-disable-next-line global-require
  const { displayCode } = require('../utils/clientDuplicates');
  // eslint-disable-next-line global-require
  const { stageLabel, stepShown } = require('../utils/atsVocab');
  await require('../utils/joinedRule').refresh().catch(() => null); // eslint-disable-line global-require
  const q = String(req.query.q || '').trim().slice(0, 100);
  const take = Math.min(SEARCH_TAKE, Math.max(1, Number(req.query.limit) || SEARCH_TAKE));
  const s = scopeOf(req.user);
  const external = ['CLIENT', 'CANDIDATE'].includes(s.atsRole) || ['CLIENT', 'CANDIDATE'].includes(s.role);
  const [clientDesk, employeeView] = await Promise.all([
    can(req.user, 'ats', 'clients', 'Client List', 'view'),
    external ? false : can(req.user, 'hrms', 'hrms', 'Employee Management', 'view'),
  ]);
  const empty = {
    q, candidates: [], requirements: [], clients: [], employees: [],
    counts: { candidates: 0, requirements: 0, clients: 0, employees: 0 },
    clientsAllowed: !!clientDesk, employeesAllowed: !!employeeView,
  };
  if (!q) return res.json(empty);
  const isClient = s.atsRole === 'CLIENT' || s.role === 'CLIENT';
  // A client's candidates are only those SHARED with them (same gate as
  // routes/candidates.js); everyone else uses the ordinary candidate scope.
  const appScope = isClient
    ? { AND: [applicationWhere(req.user), { stage: { in: CLIENT_SHARED_STAGES } }] }
    : applicationWhere(req.user);
  const candScope = isClient ? { applications: { some: appScope } } : candidateWhere(req.user);
  // A phone number is typed with spaces, dashes or +91 — match on its digits.
  const digits = q.replace(/\D/g, '');
  // A record id, or its last 6-10 characters as the screens print it — with
  // or without the CAN- / CL- prefix.
  const bare = q.replace(/^(id|can|cand|cl)[-\s#:]*/i, '');
  const idLike = /^[a-z0-9]{6,}$/i.test(bare) ? bare.toLowerCase() : '';
  const idArms = idLike ? [{ id: idLike }, ...(idLike.length <= 10 ? [{ id: { endsWith: idLike } }] : [])] : [];
  const candMatch = {
    OR: [
      { name: { contains: q } },
      ...idArms,
      ...(isClient ? [] : [{ email: { contains: q } }, { phone: { contains: q } }]),
      ...(!isClient && digits.length >= 4 && digits !== q ? [{ phone: { contains: digits.slice(-10) } }] : []),
    ],
  };
  const reqMatch = {
    OR: [
      { title: { contains: q } },
      { reqCode: { contains: q } },
      { id: q },
      // the client's official name OR an old name (ClientAlias) — utils/clientSearch.js
      await clientSearch.clientRelationTerm(q),
    ],
  };
  const candWhere = { AND: [candScope, candMatch] };
  const reqWhere = { AND: [requirementWhere(req.user), reqMatch] };
  // A client by name, legal name, GSTIN, stored client code or display code.
  // ... or an OLD name of the client (ClientAlias): typing "vcare" finds "Prabs VCare Health Clinic"; the row shows the official name.
  const clientWhereQ = {
    AND: [clientWhere(req.user), {
      OR: [
        ...(await clientSearch.clientTermWhere(q, {
          legalName: true, gst: true, clientCode: true,
          // (an agreement number finds a client for the desk only - not for a TL / STL / Recruiter / HR)
          agreementId: !require('../utils/agreementPrivacy').blindTo(req.user), // eslint-disable-line global-require
        })).OR,
        ...(/^cl[-\s#:]/i.test(q) ? idArms : []),
      ],
    }],
  };
  const empWhere = employeeView
    ? { AND: [employeeWhere(req.user), { OR: [{ name: { contains: q } }, { employeeCode: { contains: q } }] }] }
    : null;
  const [candidates, candCount, requirements, reqCount, clients, clientCount, employees, empCount] = await Promise.all([
    prisma.candidate.findMany({
      where: candWhere,
      select: {
        id: true,
        name: true,
        ...(isClient ? {} : { email: true, phone: true }),
        applications: {
          where: appScope,
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: { id: true, stage: true, rollStatus: true, joiningStatus: true, requirementId: true, requirement: { select: { title: true, reqCode: true } } },
        },
      },
      orderBy: { name: 'asc' },
      take,
    }),
    prisma.candidate.count({ where: candWhere }),
    prisma.requirement.findMany({
      where: reqWhere,
      select: {
        id: true, title: true, reqCode: true, status: true, department: true,
        client: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take,
    }),
    prisma.requirement.count({ where: reqWhere }),
    clientDesk
      ? prisma.client.findMany({ where: clientWhereQ, select: { id: true, name: true, clientCode: true, gst: true, location: true }, orderBy: { name: 'asc' }, take })
      : [],
    clientDesk ? prisma.client.count({ where: clientWhereQ }) : 0,
    empWhere
      ? prisma.employee.findMany({
        where: empWhere,
        select: { id: true, name: true, employeeCode: true, department: true, designation: true, employmentStatus: true },
        orderBy: { name: 'asc' },
        take,
      })
      : [],
    empWhere ? prisma.employee.count({ where: empWhere }) : 0,
  ]);
  const candidateCode = (id) => `ID ${String(id).slice(-8).toUpperCase()}`;
  res.json({
    ...empty,
    candidates: candidates.map((c) => {
      const last = c.applications[0];
      return {
        type: 'CANDIDATE',
        id: c.id,
        code: candidateCode(c.id),
        name: c.name,
        email: c.email || null,
        phone: c.phone || null,
        requirement: last && last.requirement ? last.requirement.title : null,
        requirementCode: last && last.requirement ? last.requirement.reqCode || null : null,
        stageLabel: last ? stepShown(last, stageLabel(last.stage)) : null, // a person who joined and then left reads Dropped
        to: `/candidates/${c.id}`,
      };
    }),
    requirements: requirements.map((r) => ({
      type: 'REQUIREMENT',
      id: r.id, code: r.reqCode || null, title: r.title, reqCode: r.reqCode, status: r.status, department: r.department,
      // The client's NAME only — never the client record — for every role.
      client: r.client ? { id: r.client.id, name: r.client.name } : null,
      to: `/requirements/${r.id}`,
    })),
    clients: clients.map((c) => ({
      type: 'CLIENT', ...c, code: displayCode(c), to: `/clients/${c.id}`,
    })),
    employees: employees.map((e) => ({
      type: 'EMPLOYEE',
      id: e.id,
      code: e.employeeCode,
      name: e.name,
      roleLabel: e.designation || null,
      department: e.department || null,
      status: e.employmentStatus || null,
      to: `/employees/${e.id}`,
    })),
    counts: { candidates: candCount, requirements: reqCount, clients: clientCount, employees: empCount },
  });
});

module.exports = router;

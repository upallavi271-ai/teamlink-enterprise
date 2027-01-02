const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../db');
const { requireAuth, requirePerm, can, requireProduct } = require('../middleware/auth');
const {
  requirementWhere, clientWhere, candidateWhere, matches, atsScopeOf: scopeOf, isAssignedTo, OUT_OF_SCOPE,
  teamRequirementWhere, UNASSIGNED_WHERE, isUnassigned, atsViewRole, clientPickerWhere, applicationWhere, isBdeTl: isBdeTlUser,
  sharedDeskTl,
} = require('../utils/scope');
const { clientLevelFor } = require('../utils/clientRedact');
const clientSearch = require('../utils/clientSearch');
const OLD_CODES = require('../utils/requirementOldCode'); // EDU-/MED-/MFG-/ITR- codes from before the one REQ series: search only
const { logAudit, logFieldChanges } = require('../utils/audit');
const { listWorkers } = require('../utils/workers');
const { bdeDirectory } = require('../utils/bdeSeats');
const { notifyUsers } = require('../utils/notify');
const { teamLeadUserIdsFor } = require('../utils/positionScope');
const { MATCH_THRESHOLD, SUGGESTION_THRESHOLD, rankCandidates, computeMatch } = require('../utils/matching');
const FB = require('../utils/fitBreakdown'); // the Fit breakdown (Resume · AI · Location · Salary) + who sees how much
const bridge = require('../utils/jobPortalBridge');
// user notes #7 — post to every source / take down everywhere (utils/jobPosting.js)
const { autoPost, postingChannels } = require('../utils/jobPosting');
// user notes #6 — city-level location matching (utils/locationMatch.js)
const { citiesOf, valuesInCities } = require('../utils/locationMatch');
const {
  REQUIREMENT_STATUS_CODES, REQUIREMENT_LIVE_STATUSES, requirementIsLive,
  agreementIsActive, normalizeAgreementStatus, applicationIsOverdue, requirementStatusLabel, requirementStatusUser, requirementStateWords, stageLabel,
  isPortalSource,
} = require('../utils/atsVocab');
// Client Pause / Archive (spec 2026-10-03 §A): a paused or archived client
// takes no NEW requirement; its open ones show a "Client paused" warning.
const { lifecycleOf: clientLifecycleOf, newWorkRefusal: clientNewWorkRefusal } = require('../utils/clientLifecycle');

const router = express.Router();
// Super Admin in any product role (utils/clientLifecycle.js isSuperAdmin).
const { isSuperAdmin: isSuperAdminUser, isDeskBde, isBdeTeam } = require('../utils/clientLifecycle');
// ATS layout v3 — the job status chain shown to people (display only).
const reqDisplay = require('../utils/requirementDisplayStatus');
const RD = require('../utils/reqDepartments'); // a job can belong to several departments (2026-10-13)
const RT = require('../utils/reqTeamLeads'); // a job can have several team leads (2026-10-14)
const UO = require('../utils/unsignedOpen'); // a requirement opened on an unsigned agreement, with the BDE TL's approval (2026-11-05)
const agreementPrivacy = require('../utils/agreementPrivacy'); // TL / STL / Recruiter / HR hear no agreement wording (2026-10-12)
// B9.1: the duplicate-job rule (same client + title + location, still open) on the forms.
const JD = require('../utils/jobDuplicates');
// 2026-10-13: who may create a job (BDE team and above) + "Ask the client manager to add a job" for a TL / STL / Recruiter.
const JC = require('../utils/jobCreateRule');

// POSTED EVERYWHERE, TAKEN DOWN EVERYWHERE (user notes #7). After a
// requirement is created, edited, bulk-changed or moves status, utils/
// jobPosting.js autoPost() publishes a LIVE requirement to every source (the
// TeamLink Job Portal, the careers page / website feed, the job-board feeds)
// and takes a Closed / On Hold / Draft one down from all of them, auditing
// each. The portal push runs in the background, so a slow portal never holds
// up the save; the requirement's "Posted on" panel shows Pending until it
// answers, then Posted or Failed with the reason. Never throws.
async function pushToPortal(r, ctx = {}) {
  if (!r) return null;
  return autoPost(r.id, {
    actorId: ctx.user ? ctx.user.id : null,
    actorName: ctx.user ? ctx.user.name : null,
    trigger: ctx.trigger || 'edit',
    prevStatus: ctx.prevStatus,
    background: true,
  }).catch(() => null);
}

router.use(requireAuth);
// The whole router belongs to ATS: a login without ATS access, or without
// view permission on this module, is refused at the door rather than handed
// an empty list.
router.use(requireProduct('ats'));
router.use(requirePerm('ats', 'requirements', 'Requirement List', 'view'));
// The team-lead directory behind "a department with ONE team lead gives that TL
// to its jobs" (utils/defaultTeamLead.js) — loaded (20 s cache) before any
// handler uses the Needs-a-TL / Needs-a-recruiter rules.
const defaultTl = require('../utils/defaultTeamLead');
router.use(async (req, res, next) => {
  try { await defaultTl.prime(); refreshNeeds(); } catch { /* the rules fall back to "no TL named = needs a TL" */ }
  next();
});

const csv = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
const isClient = (user) => scopeOf(user).role === 'CLIENT';

// Scope is not decided here. utils/scope.js owns it, and the same rule drives
// the list query, the single-record check and the frontend's UI — so a record
// the user cannot reach is refused by the API, not merely hidden.
//
// The rule is the ASSIGNMENT CHAIN:
//   Requirement -> Assigned TL -> Assigned Recruiter(s) -> BDE -> Client
//
// One router.param covers EVERY /:id endpoint below — read and write alike —
// so no route can forget to scope-check.
// 2026-10-13: the whole BDE team of a desk shares the desk's jobs: a desk BDE opens and works a job of ANY client of their own desk department (not another desk's).
async function deskBdeOwnsJob(user, record) {
  if (!record || record.internal || !record.clientId || !isDeskBde(user)) return false;
  const c = await prisma.client.findUnique({ where: { id: record.clientId }, select: { id: true, ownerDepartment: true } }).catch(() => null);
  return !!c && require('../utils/clientLifecycle').ownsClient(user, c); // eslint-disable-line global-require
}
router.param('id', async (req, res, next, id) => {
  let requirement = await prisma.requirement.findUnique({ where: { id } });
  // A merged-away job's old link / code opens the KEPT job (utils/jobMerge.js alias) - opening only, never a write on the wrong job.
  if (req.method === 'GET') {
    try {
      const keptId = await require('../utils/jobMerge').aliasOf(id); // eslint-disable-line global-require
      if (keptId && keptId !== id) { const kept = await prisma.requirement.findUnique({ where: { id: keptId } }); if (kept) { requirement = kept; req.params.id = kept.id; } }
    } catch { /* aliases are a courtesy */ }
  }
  if (!requirement) return res.status(404).json({ error: 'Requirement not found' });
  // somebody standing in for the BDE TL (Extra 761, approvals delegated) may decide a change to a live requirement
  const standingIn = req.method === 'POST' && /\/review\/(approve|undo)$/.test(req.path) && await require('../utils/atsWork/people').standsInForBdeTl(req.user).catch(() => false); // eslint-disable-line global-require
  if (!matches(requirement, requirementWhere(req.user)) && !(await deskBdeOwnsJob(req.user, requirement)) && !standingIn) return res.status(403).json(OUT_OF_SCOPE);
  req.requirement = requirement;
  return next();
});

// ---------------------------------------------------------------------------
// VIEW != EDIT. The six per-record permissions the brief names, resolved
// server-side against the ONE engine and then narrowed by the record itself.
//
//   VIEW    -> requirements/Requirement Detail/view   (+ data scope)
//   EDIT    -> requirements/Requirement Detail/edit
//   APPROVE -> requirements/Requirement Detail/approve  (activate / close)
//   ASSIGN  -> requirements/Requirement Detail/assign   (TL / recruiters / BDE)
//   SHARE   -> requirements/Job Posting/edit            (push the JD outward)
//   EXPORT  -> requirements/Requirement List/export
//
// A TL who can see a recruiter's requirement because it sits in their
// department does NOT thereby get to edit it: `edit` and `assign` additionally
// require that the user is named on the record's own assignment chain, unless
// they hold global scope.
// ---------------------------------------------------------------------------
async function requirementPermissions(user, record) {
  const [view, edit, approve, assign, share, exportable, pipeline, matching, pipelineEdit] = await Promise.all([
    can(user, 'ats', 'requirements', 'Requirement Detail', 'view'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'edit'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'approve'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'assign'),
    can(user, 'ats', 'requirements', 'Job Posting', 'edit'),
    can(user, 'ats', 'requirements', 'Requirement List', 'export'),
    can(user, 'ats', 'requirements', 'Requirement Pipeline', 'view'),
    can(user, 'ats', 'requirements', 'Matching Candidates', 'view'),
    // SEEING THE PIPELINE IS NOT ADDING TO IT. `pipeline` above is a VIEW
    // permission and the screen was drawing "Add to Pipeline" and the
    // "Move to…" control from it, so a view-only login (a Manager, §3) was
    // shown buttons whose POST the API refuses. This is the write half, and
    // it is the same permission routes/applications.js enforces.
    can(user, 'ats', 'candidates', 'Applications', 'create'),
  ]);
  const s = scopeOf(user);
  const chain = s.global || !record || isAssignedTo(user, record);
  // PER-ROLE SPEC (2026-10-03): an STL runs the jobs of their SECTION —
  // create, assign recruiter, hold — not only the ones naming them (the
  // record is already scope-checked by router.param). Sharing / publishing
  // stays with the assignment chain.
  // THE BDE TL (user, 2026-10-09) opens, completes and posts ANY client's job
  // request, as the client's BDE does for their own: every client job (never
  // TeamLink's own internal hiring) is theirs to work.
  const bdeTlOwns = !!record && !record.internal && isBdeTlUser(user);
  // the whole BDE team of a desk shares the desk's jobs: a BDE works a colleague's client's job too (user, 2026-10-13)
  const bdeDeskOwns = !!record && atsViewRole(user) === 'bde' && (matches(record, requirementWhere(user)) || await deskBdeOwnsJob(user, record));
  const owned = chain || bdeTlOwns || bdeDeskOwns || (s.atsRole === 'STL' && !!record && matches(record, requirementWhere(user)));
  const viewRole = bdeTlOwns ? 'bde' : atsViewRole(user);
  const holdOnly = holdOnlyRole(user);
  // A TL may assign a requirement nobody is on yet (role spec §1: the
  // department's unassigned openings are theirs to pick up) — the same
  // "unclaimed" rule POST /:id/assign and the bulk bar already apply.
  const unclaimed = !!record && isUnassigned(record);
  return {
    view,
    edit: edit && owned,
    approve: approve && owned,
    // Role spec §7: a BDE may Close (not Reopen / Hold / Delete).
    closeOnly: false, // 2026-10-13: the BDE team has every job option but Delete
    // Per-role spec 2026-10-03: an Assistant Manager / STL may HOLD (and
    // resume from hold) — activating and closing are the Manager's.
    holdOnly: approve && owned && holdOnly,
    // Permanent delete: SUPER ADMIN ONLY (change list §5), never with people on it (DELETE /:id).
    // 2026-10-16: the BDE team deletes a job of their own area too (owned = the job is in their scope).
    delete: ((s.global && isSuperAdminUser(user)) || (isBdeTeam(user) && owned)) && await can(user, 'ats', 'requirements', 'Requirement Detail', 'delete'),
    // FULL EDIT (founder, 2026-10-16): Super Admin / Admin and the BDE team change EVERY field of a job at any stage, the client and the
    // job type included (PUT /:id). TL / STL / Recruiter / HR / Manager keep their current limits.
    fullEdit: edit && owned && (s.global || isBdeTeam(user)),
    assignUnclaimed: assign && unclaimed,
    assign: assign && (owned || (!!record && sharedDeskTl(user, record))),
    // a shared Medical client's job named to the other desk's TL: this TL adds only their own recruiters (scope.js sharedDeskTl)
    assignOwnTeamOnly: assign && !owned && !!record && sharedDeskTl(user, record),
    // a TL / STL / Recruiter cannot edit or close a job: "Ask the client manager to edit or close this job" (2026-10-13)
    askChange: view && JC.mayAskToAdd(user),
    share: share && (chain || bdeTlOwns || bdeDeskOwns),
    // POSTING to the sites (founder 2026-10-31: "bde ki just send cheyyadam antharey"): the BDE sends a requirement to the
    // team leads; the team leads (and the BDE TL, Admin) assign recruiters and post it. The BDE keeps the job text tools (share).
    post: share && (chain || bdeTlOwns || bdeDeskOwns) && atsViewRole(user) !== 'bde',
    export: exportable,
    pipeline,
    pipelineEdit,
    matching,
    // Why edit is off, so the screen can say so rather than just hiding a button.
    readOnlyReason: edit && !owned ? 'You can view this requirement, but it is not assigned to you.' : null,
  };
}

// Assistant Manager / STL: HOLD only on a requirement's status (per-role
// spec 2026-10-03: "create, assign recruiter, hold").
function holdOnlyRole(user) {
  const s = scopeOf(user);
  return !s.global && ['ASSISTANT_MANAGER', 'STL'].includes(s.atsRole);
}

// A client sees its own requirement, never TeamLink's internals on it.
function shapeForClient(r) {
  const {
    recruiterId, bdeId, tlId, stlId, recruiterIds, recruiter, bde, accountManager,
    matchingCandidates, matchThreshold, postingSources, workedBy, workedByPosition, bdeLabel, ...rest
  } = r;
  return rest;
}

// ---------------------------------------------------------------------------
// GET /requirements — the consistent filter set:
//   Department · Client · Location · Recruiter · TL · BDE · Status · Priority
//   · Date Range
// Every one of them is applied to the SCOPED query on the server, so a filter
// can only ever narrow what the user may already see.
// ---------------------------------------------------------------------------
// §13 / §14 — STATUS AND NEXT ACTION ARE DIFFERENT QUESTIONS.
//
// "Open" is what is happening now. It is NOT what to do about it, and using
// the status as the next action is why a requirement list reads like a
// database rather than a worklist. This answers the second question from the
// requirement's own state, most blocking first: no agreement stops everything,
// then nobody assigned, then no candidates, then whoever the pipeline is
// sitting on.
function requirementNextAction(r, counts) {
  // A CLOSED requirement asks nothing of anyone (review #2 §5: Closed -> No Action).
  if (r.status === 'CLOSED') return { nextAction: 'Closed — no action', owner: null, ownerRole: null };
  const agreementOk = !r.client || normalizeAgreementStatus(r.client.agreementStatus) === 'ACTIVE' || r.internal || UO.covered(r);
  if (!agreementOk) {
    return { nextAction: 'Complete the client agreement', owner: r.bde ? r.bde.name : (r.accountManager || null), ownerRole: 'BDE' };
  }
  if (!r.recruiterId) {
    return { nextAction: 'Assign a recruiter', owner: r.internal ? null : (r.tlName || r.stlName || null), ownerRole: r.internal ? 'HR' : 'TL' };
  }
  if (!counts.total) {
    return { nextAction: 'Start sourcing candidates', owner: r.recruiter ? r.recruiter.name : null, ownerRole: 'Recruiter' };
  }
  if (counts.recruiterReview) {
    return { nextAction: `Review ${counts.recruiterReview} candidate(s)`, owner: r.recruiter ? r.recruiter.name : null, ownerRole: 'Recruiter' };
  }
  if (counts.tlReview) {
    return { nextAction: `${r.internal ? 'HR' : 'TL'} review — ${counts.tlReview} candidate(s)`, owner: r.internal ? null : (r.tlName || null), ownerRole: r.internal ? 'HR' : 'TL' };
  }
  if (counts.bde) {
    return { nextAction: `Share ${counts.bde} candidate(s) with the client`, owner: r.bde ? r.bde.name : null, ownerRole: 'BDE' };
  }
  if (counts.client) {
    return { nextAction: `Client decision pending — ${counts.client}`, owner: r.bde ? r.bde.name : null, ownerRole: 'BDE' };
  }
  if (counts.interview) {
    return { nextAction: `Interview in progress — ${counts.interview}`, owner: r.bde ? r.bde.name : null, ownerRole: 'BDE' };
  }
  if (counts.joining) {
    return { nextAction: `Confirm joining — ${counts.joining}`, owner: r.bde ? r.bde.name : null, ownerRole: 'BDE' };
  }
  if (r.remaining > 0) {
    return { nextAction: `Source for ${r.remaining} remaining opening(s)`, owner: r.recruiter ? r.recruiter.name : null, ownerRole: 'Recruiter' };
  }
  return { nextAction: 'All openings filled', owner: null, ownerRole: null };
}

// The same answer as a machine-readable KIND, so the list can make the Next
// Action a button that goes to the right place (§6 / §14) without parsing
// the sentence. Order matches requirementNextAction() above.
function nextActionKindOf(r, counts) {
  if (r.status === 'CLOSED') return 'done';
  const agreementOk = !r.client || normalizeAgreementStatus(r.client.agreementStatus) === 'ACTIVE' || r.internal || UO.covered(r);
  if (!agreementOk) return 'agreement';
  if (!r.recruiterId) return 'assign';
  if (!counts.total) return 'source';
  if (counts.recruiterReview) return 'review';
  if (counts.tlReview) return 'tl-review';
  if (counts.bde) return 'share';
  if (counts.client) return 'client';
  if (counts.interview) return 'interview';
  if (counts.joining) return 'joining';
  if (r.remaining > 0) return 'source';
  return 'done';
}

// ---------------------------------------------------------------------------
// §6 / §11 — the requirement's STAGE (where its hiring has got to) is not its
// STATUS (whether it is open at all). The stage is the furthest point any of
// its active candidates has reached, in the one workflow vocabulary:
//   New → AI Interview → Recruiter Review → TL Review → BDE Review
//     → Client Review → Interview → Selected → Offer → Joining
// ---------------------------------------------------------------------------
const STAGE_BUCKETS = [
  ['Joining', ['JOINED', 'HIRED']],
  ['Offer', ['OFFER', 'OFFER_ACCEPTED']],
  ['Selected', ['SELECTED']],
  ['Interview', ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED']],
  ['Client Review', ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED']],
  ['BDE Review', ['WITH_BDE', 'BDE_APPROVED']],
  ['TL Review', ['TL_REVIEW']],
  ['Recruiter Review', ['RECRUITER_REVIEW', 'RECRUITER_APPROVED']],
  ['AI Interview', ['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED']],
  ['New', ['NEW']],
];
// Waiting on a review decision — the TL's "Pending Review" column.
const PENDING_REVIEW_STAGES = ['NEW', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW'];
const INACTIVE_STAGES = ['REJECTED', 'HOLD'];

function requirementStage(r, stages) {
  if (r.status === 'DRAFT' || r.status === 'AGREEMENT_CHECK') return { stage: 'Not live', stageCount: 0 };
  for (const [label, codes] of STAGE_BUCKETS) {
    const n = stages.filter((s) => codes.includes(s)).length;
    if (n) return { stage: label, stageCount: n };
  }
  return { stage: requirementIsLive(r.status) ? 'Sourcing' : '—', stageCount: 0 };
}

// §6 / §28 — SLA of a requirement: how many of its candidates are past their
// stage SLA (the same applicationIsOverdue() the dashboard's Past SLA uses),
// and — for a live requirement with a target / closing date — how far that
// date is. `slaRank` is what the SLA sort orders by: most urgent first.
const DAY = 86400000;
function requirementSla(r, apps) {
  const overdue = apps.filter((a) => !INACTIVE_STAGES.includes(a.stage) && applicationIsOverdue(a)).length;
  const dueRaw = r.targetDate || r.closingDate || null;
  const due = dueRaw && !Number.isNaN(new Date(dueRaw).getTime()) ? String(dueRaw).slice(0, 10) : null;
  const live = requirementIsLive(r.status);
  const today = new Date(new Date().toISOString().slice(0, 10));
  const daysLeft = due && live ? Math.round((new Date(due) - today) / DAY) : null;
  let state = null;
  if (overdue || (daysLeft !== null && daysLeft < 0)) state = 'overdue';
  else if (daysLeft !== null && daysLeft <= 3) state = 'due-soon';
  else if (live) state = 'on-track';
  // Lower rank = more urgent. Overdue candidates dominate, then the date.
  const slaRank = (overdue ? -1e6 - overdue * 1000 : 0) + (daysLeft !== null ? daysLeft : 1e5);
  return { sla: { overdue, due, daysLeft, state }, slaRank };
}

// Section — the Education team (Team A / Team B) a requirement sits in, read
// from the seats (Position.team). "Team" alone (Medical, Manufacturing: one
// team) is not a section, so it reads "—".
function sectionOfCode(code, seatByCode) {
  const p = code ? seatByCode.get(code) : null;
  const team = p && p.team ? String(p.team).trim() : '';
  return team && team.toLowerCase() !== 'team' ? team : null;
}

const PRIORITY_RANK = { Urgent: 4, High: 3, Medium: 2, Low: 1 };
const LIST_SORTS = ['created', 'openings', 'candidates', 'sla', 'priority'];
// What a list row carries of its client and people — the names and the
// agreement gate, never the whole record (the client row carries the signing
// token and the full agreement text, the user row login internals).
const LIST_CLIENT_SELECT = {
  id: true, name: true, status: true, agreementStatus: true, agreementId: true, accountManager: true,
  ownerDepartment: true, clientType: true, bdeOwner: true,
  // Read so the commercial roles can be sent `commercial` (commercialOf);
  // clientForRole() never copies them onto the client object.
  agreementFeePercent: true, guaranteePeriod: true, paymentTerms: true, invoiceTrigger: true,
};
const PERSON_SELECT = { id: true, name: true, atsDepartment: true };

// CLIENT NAME ONLY OUTSIDE THE CLIENT DESK (binding rule: the Clients module
// is SA / Admin / Manager / Asst Manager / BDE). Everyone else working a
// requirement gets the client's name and the agreement gate's state — never
// the commercial record. Nobody, desk included, is sent the signing-link
// token or the OTP hash on a requirement payload.
const CLIENT_SECRETS = ['esignToken', 'agreementOtpHash', 'agreementOtpExpiresAt', 'agreementOtpAttempts'];
function clientForViewer(client, desk) {
  if (!client) return null;
  const agreementStatus = normalizeAgreementStatus(client.agreementStatus);
  if (!desk) return { id: client.id, name: client.name, agreementStatus, clientType: client.clientType || null };
  const out = { ...client, agreementStatus };
  CLIENT_SECRETS.forEach((k) => { delete out[k]; });
  return out;
}
const isClientDesk = (user) => can(user, 'ats', 'clients', 'Client List', 'view');

// ---------------------------------------------------------------------------
// JOBS / REQUIREMENTS ROLE SPEC (2026-09-29) — WHAT EACH ROLE IS SENT.
//
// One policy per login, from the permission engine (can()) and the ATS scope
// role (utils/scope.js atsViewRole), read by the list, the drawer summary and
// the detail page alike, so a column / section a role may not see is not in
// the RESPONSE either — hiding it on the screen is not the control.
//   §5  Recruiter never gets Fee / Agreement / commercial fields.
//   §7  sections:            Recruiter  TL     BDE   Accounts  Admin (Mgmt 👁)
//       JD / skills / …      ✅         ✅     ✅    👁        ✅
//       client contact       ❌         names  ✅    ❌        ✅
//       candidates pipeline  own        team   ✅    👁        ✅
//       fee / agreement      ❌         ❌     ✅    ✅        ✅
//       assign TL/recruiter  ❌         ✅     ✅    ❌        ✅
//       close/reopen/delete  ❌         ❌     close ❌        ✅
// ---------------------------------------------------------------------------
async function viewerPolicy(user) {
  const role = atsViewRole(user);
  // eslint-disable-next-line prefer-const
  let [commercial, agreementView, openClient, assign, approve, del, create, bulkImport, exportable, invoiceCreate] = await Promise.all([
    can(user, 'ats', 'clients', 'Commercial Terms', 'view'),
    can(user, 'ats', 'clients', 'Agreement Lifecycle', 'view'),
    can(user, 'ats', 'clients', 'Client Detail', 'view'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'assign'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'approve'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'delete'),
    can(user, 'ats', 'requirements', 'Create Requirement', 'create'),
    can(user, 'ats', 'requirements', 'Bulk Import', 'create'),
    can(user, 'ats', 'requirements', 'Requirement List', 'export'),
    can(user, 'accounts', 'accounts', 'Invoices', 'create'),
  ]);
  const requestJob = await can(user, 'ats', 'requirements', 'Requirement Request', 'create');
  // Permanent delete: Super Admin only (change list 2026-10-03 §5).
  del = del && (isSuperAdminUser(user) || isBdeTeam(user));
  const level = clientLevelFor(user);
  return {
    role,
    level,
    invoiceCreate,
    commercial,
    agreementView,
    openClient,
    // Invoice amounts: Admin, Management, Accounts. A BDE sees the status only.
    invoiceAmounts: commercial && ['admin', 'mgmt', 'accounts'].includes(role),
    // §6 — the bulk checkbox is Admin, TL and BDE only.
    bulk: ['admin', 'tl', 'bde'].includes(role),
    // 'request' (2026-10-03): a BDE asks for a job instead of creating one. 2026-10-13: creating a job is the BDE
    // team's and above (utils/jobCreateRule.js): 'add' = Admin / HR (internal), 'request' = BDE, BDE TL, Manager, Asst
    // Manager, 'ask' = a TL / STL / Recruiter asks the client manager to add one.
    buttons: { add: create, request: !create && requestJob, ask: JC.mayAskToAdd(user), import: bulkImport, template: bulkImport, export: exportable },
    sections: {
      // A Manager / Assistant Manager edits jobs in their own scope now
      // (per-role spec 2026-10-03) — no longer the view-only reading.
      jd: role === 'accounts' ? 'view' : 'full',
      // phones / mail ids only for the Super Admin, Purna Sir and the BDE team (utils/clientContactSeers.js, founder 2026-12-09)
      clientContact: role === 'accounts' ? null : (level === 'full' ? (require('../utils/clientContactSeers').seesClientContacts(user) ? 'full' : 'names') : level === 'names' ? 'names' : null), // eslint-disable-line global-require
      pipeline: role === 'recruiter' ? 'own' : role === 'tl' ? 'team' : role === 'accounts' ? 'view' : 'all',
      commercial,
      assign,
      close: del ? 'all' : (approve && role === 'bde' ? 'close' : (approve && holdOnlyRole(user) ? 'hold' : (approve ? 'all' : null))),
      delete: del,
    },
  };
}

// The client on a requirement payload, cut to what this role may see. The
// signing token / OTP hash are never selected at all.
function clientForRole(client, policy, { detail = false } = {}) {
  if (!client) return null;
  const out = {
    id: client.id,
    name: client.name,
    clientType: client.clientType || null,
    // The agreement GATE's state — it explains why a requirement is not live
    // (Agreement Pending); the agreement's terms are `commercial` below.
    agreementStatus: normalizeAgreementStatus(client.agreementStatus),
    // Active | Paused | Archived (| Inactive) — every role, so a recruiter on
    // an open job of a paused client sees the warning.
    lifecycle: clientLifecycleOf(client.status),
  };
  if (['full', 'billing', 'names', 'basics', 'status'].includes(policy.level)) {
    ['ownerDepartment', 'bdeOwner', 'accountManager'].forEach((k) => { if (client[k] !== undefined) out[k] = client[k]; });
  }
  if (detail) {
    const contact = policy.sections.clientContact;
    if (contact) {
      ['legalName', 'clientCode', 'industry', 'location', 'status', 'priority', 'contactName', 'contactDesignation']
        .forEach((k) => { if (client[k] !== undefined) out[k] = client[k]; });
    }
    if (contact === 'full') {
      ['contactPhone', 'contactEmail'].forEach((k) => { if (client[k] !== undefined) out[k] = client[k]; });
    }
    if (policy.agreementView) {
      ['agreementId', 'agreementStart', 'agreementEnd', 'agreementActivatedAt']
        .forEach((k) => { if (client[k] !== undefined) out[k] = client[k]; });
    }
  }
  return out;
}

// Fee % / guarantee / payment terms — §5 / §6: BDE, Accounts, Admin, Mgmt.
function commercialOf(client, policy) {
  if (!policy.commercial || !client) return undefined;
  return {
    feePercent: client.agreementFeePercent ?? null,
    guaranteeDays: client.guaranteePeriod ?? null,
    paymentTerms: client.paymentTerms || null,
    invoiceTrigger: client.invoiceTrigger || null,
  };
}

// §5 Accounts "Invoice status" — one line per requirement from its invoices.
// Amounts only for Admin / Management / Accounts; a BDE gets the status.
function invoiceSummary(list, withAmounts) {
  if (!list || !list.length) return { status: 'Not invoiced', count: 0 };
  const st = list.map((i) => i.status);
  const status = st.every((s) => s === 'Paid') ? 'Paid'
    : st.some((s) => s === 'Overdue') ? 'Overdue'
      : st.some((s) => s === 'Partially Paid') ? 'Partially Paid' : 'Pending';
  const out = { status, count: list.length };
  if (withAmounts) {
    out.amount = list.reduce((n, i) => n + (Number(i.amount) || 0), 0);
    out.received = list.reduce((n, i) => n + (Number(i.receivedAmount) || 0), 0);
  }
  return out;
}

// §8.3 — THE MINI PIPELINE on every row: Screened → Submitted → Interview →
// Selected, counted over the applications THIS LOGIN may see (a recruiter
// their own, a TL their team's). Each count is "reached at least this step",
// from the candidate's current stage; Rejected / Hold are left out.
const MINI_STEP = {
  RECRUITER_REVIEW: 1, RECRUITER_APPROVED: 1, TL_REVIEW: 1, WITH_BDE: 1, BDE_APPROVED: 1,
  SHARED_WITH_CLIENT: 2, CLIENT_REVIEW: 2, CLIENT_SHORTLISTED: 2,
  INTERVIEW_SCHEDULED: 3, INTERVIEW_COMPLETED: 3,
  SELECTED: 4, OFFER: 4, OFFER_ACCEPTED: 4, JOINED: 4, HIRED: 4,
};
function miniPipeline(stages) {
  const at = stages.map((s) => MINI_STEP[s] || 0);
  return {
    screened: at.filter((n) => n >= 1).length,
    submitted: at.filter((n) => n >= 2).length,
    interview: at.filter((n) => n >= 3).length,
    selected: at.filter((n) => n >= 4).length,
  };
}

// WHO ASSIGNS WHOM (founder 2026-11-05: "bde tl ki ... assign teamlead ani raavali ... bde ki - assign teamlead ani ravaali"): the BDE side gives a
// job to team leads and never picks recruiters; a team lead gives it to recruiters (frontend: reqActions.js assignKinds).
const bdeSide = (user) => isBdeTlUser(user) || atsViewRole(user) === 'bde';

// §6 — the ONE main row action per role. `key` is what the screen wires up.
function primaryActionOf(row, policy) {
  switch (policy.role) {
    case 'recruiter': return row.live ? { key: 'add-candidate', label: 'Add Candidate' } : { key: 'view-candidates', label: 'View Candidates' };
    case 'tl': return row.mayAssign ? { key: 'assign-recruiter', label: 'Assign Recruiter' } : { key: 'open', label: 'View' };
    case 'bde':
      if (row.submitReady) return { key: 'submit-client', label: 'Send to BDE TL' }; // the BDE TL sends to the client (2026-11-06)
      return row.mayEdit ? { key: 'edit', label: 'Edit' } : { key: 'open', label: 'View' };
    case 'accounts':
      return row.generateTo ? { key: 'generate-invoice', label: 'Generate Invoice', to: row.generateTo } : { key: 'open', label: 'View' };
    case 'admin': return { key: 'edit', label: 'Edit' };
    default: return { key: 'open', label: 'View' };
  }
}

// ---------------------------------------------------------------------------
// ATS review #2 §6 / §7 — THE PIPELINE COUNTS, ONE DEFINITION. The list row,
// the quick drawer and the detail page all read these from the same function,
// so the drawer can never say 5 Selected while the detail page says 4.
// Current-stage buckets (a candidate is counted once, where they are now):
//   candidates   every application on the requirement (incl. rejected / hold)
//   active       not Rejected / Hold
//   shortlisted  Client Shortlisted
//   interview    Interview Scheduled / Completed
//   selected     Selected / Offer / Offer Accepted (selected, not yet joined)
//   joined       Joined / Hired
// ---------------------------------------------------------------------------
const COUNT_BUCKETS = {
  shortlisted: ['CLIENT_SHORTLISTED'],
  interview: ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'],
  selected: ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'],
  joined: ['JOINED', 'HIRED'],
};
// ATS review #3 §4 — THE REQUIREMENT 360 PIPELINE, seven steps in order:
//   New → Recruiter Review → TL Review → Client Review → Interview → Selected → Joined
// A candidate is counted once, at the step they are at now (Hold / Rejected
// are counted beside the steps, not in them). AI interview sits inside New
// (it happens before the recruiter's review); the BDE hand-off sits inside
// Client Review (it is the client-facing side). `stages` is what the
// Candidates page's ?stage= filter takes for that step.
const PIPELINE_STEPS = [
  { key: 'new', label: 'New', stages: ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'] },
  { key: 'recruiterReview', label: 'Recruiter Review', stages: ['RECRUITER_REVIEW', 'RECRUITER_APPROVED'] },
  { key: 'tlReview', label: 'TL Review', stages: ['TL_REVIEW'] },
  { key: 'clientReview', label: 'Client Review', stages: ['WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'] },
  { key: 'interview', label: 'Interview', stages: ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'] },
  { key: 'selected', label: 'Selected', stages: ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'] },
  { key: 'joined', label: 'Joined', stages: ['JOINED', 'HIRED'] },
];
// THE ACTUAL WORKFLOW (2026-09-29) — the Requirement 360 strip, per kind of
// requirement. A client requirement runs the client chain; an internal one
// (TeamLink's own opening) HR Review → Dept Head / TL → … → HRMS.
const CLIENT_WORKFLOW_STEPS = [
  { key: 'screening', label: 'Screening', stages: ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'] },
  { key: 'recruiterReview', label: 'Recruiter Review', stages: ['RECRUITER_REVIEW', 'RECRUITER_APPROVED'] },
  { key: 'tlReview', label: 'TL Review', stages: ['TL_REVIEW'] },
  { key: 'bdeReview', label: 'BDE Review', stages: ['WITH_BDE', 'BDE_APPROVED'] },
  { key: 'clientSubmission', label: 'Client Submission', stages: ['SHARED_WITH_CLIENT'] },
  { key: 'clientDecision', label: 'Client Decision', stages: ['CLIENT_REVIEW', 'CLIENT_SHORTLISTED'] },
  { key: 'interview', label: 'Interview', stages: ['INTERVIEW_SCHEDULED'] },
  { key: 'feedback', label: 'Feedback', stages: ['INTERVIEW_COMPLETED'] },
  { key: 'selected', label: 'Selected', stages: ['SELECTED'] },
  { key: 'offer', label: 'Offer', stages: ['OFFER'] },
  { key: 'offerAccepted', label: 'Offer Accepted', stages: ['OFFER_ACCEPTED'] },
  { key: 'joined', label: 'Joining', stages: ['JOINED', 'HIRED'] },
];
const INTERNAL_WORKFLOW_STEPS = [
  { key: 'screening', label: 'Screening', stages: ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'] },
  // HR runs the internal chain start to end (2026-11-03): no Dept head / TL step; an older TL_REVIEW row counts as HR's check
  { key: 'hrReview', label: 'HR Review', stages: ['RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW'] },
  { key: 'interview', label: 'Interview', stages: ['INTERVIEW_SCHEDULED'] },
  { key: 'feedback', label: 'Feedback', stages: ['INTERVIEW_COMPLETED'] },
  { key: 'selected', label: 'Selected', stages: ['SELECTED'] },
  { key: 'offer', label: 'Offer', stages: ['OFFER', 'OFFER_ACCEPTED'] },
  { key: 'joined', label: 'Joining', stages: ['JOINED'] },
  { key: 'hrms', label: 'HRMS', stages: ['HIRED'] },
];
function pipelineCounts(stages, { internal = false } = {}) {
  const out = {
    hiring: internal ? 'internal' : 'client',
    candidates: stages.length,
    active: stages.filter((s) => !['REJECTED', 'HOLD'].includes(s)).length,
    rejected: stages.filter((s) => s === 'REJECTED').length,
    hold: stages.filter((s) => s === 'HOLD').length,
  };
  Object.entries(COUNT_BUCKETS).forEach(([k, codes]) => { out[k] = stages.filter((s) => codes.includes(s)).length; });
  out.steps = (internal ? INTERNAL_WORKFLOW_STEPS : CLIENT_WORKFLOW_STEPS).map((st) => ({
    key: st.key, label: st.label, stages: st.stages, count: stages.filter((s) => st.stages.includes(s)).length,
  }));
  return out;
}

// Days since the requirement was raised — "Age: 18 days".
const ageDaysOf = (createdAt) => (createdAt ? Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86400000)) : null);

// §6 LAST ACTIVITY — the newest event on the requirement itself (audit rows:
// created, edited, assigned, status, postings) or on any of its applications
// (stage events: added, moved, rejected …), for a SET of requirements in two
// queries — never one query per row. The stage-event side uses a window
// function so a requirement with 900 applications still returns one row.
async function lastActivityFor(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const [audits, events] = await Promise.all([
    prisma.auditLog.findMany({
      where: { entity: { in: ['Requirement', 'RequirementPosting'] }, entityId: { in: ids } },
      select: { entityId: true, action: true, createdAt: true, actorName: true, user: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.$queryRaw`SELECT rid, at, actor, action FROM (
      SELECT a.requirementId AS rid, e.createdAt AS at, e.actorName AS actor, e.action AS action,
        ROW_NUMBER() OVER (PARTITION BY a.requirementId ORDER BY e.createdAt DESC) AS rn
      FROM ApplicationStageEvent e JOIN Application a ON a.id = e.applicationId
      WHERE a.requirementId IN (${Prisma.join(ids)})) WHERE rn = 1`,
  ]);
  const put = (rid, at, by, what) => {
    const when = at instanceof Date ? at : new Date(at);
    if (Number.isNaN(when.getTime())) return;
    const prev = out.get(rid);
    if (!prev || when > prev.at) out.set(rid, { at: when, by: by || 'System', what: what || null });
  };
  audits.forEach((a) => put(a.entityId, a.createdAt, (a.user && a.user.name) || a.actorName, a.action));
  (events || []).forEach((e) => put(e.rid, e.at, e.actor, e.action));
  return out;
}

// Every GET / filter, as one scoped where — shared by the paged list, the
// tab counts and the legacy full list.
// WALK-INS (founder 2026-12-30): an opening whose Walk-in QR is on. Found by the Priority filter's "Walk-in" and by searching "walkin".
const { walkinIds } = require('../utils/walkinOpenings');
async function listWhere(req) {
  const q = req.query;
  const where = { AND: [requirementWhere(req.user)] };
  const and = where.AND;

  // ONE OR MORE CANDIDATES (the ATS Dashboard's Candidate list, founder 2026-12-09): the requirements they are on
  if (q.candidateId) {
    const cids = String(q.candidateId).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 200);
    if (cids.length) and.push({ applications: { some: { candidateId: { in: cids } } } });
  }
  if (q.department) {
    // the Manufacturing / Non IT desk sees the shared Medical clients' jobs as "Non IT Medical" (founder 2026-12-04, scope.js medicalShownAs)
    let deps = String(q.department).split(',');
    if (require('../utils/scope').medicalShownAs(req.user)) deps = deps.flatMap((d) => (/^non it medical$/i.test(d) ? [d, 'Medical'] : (/^medical$/i.test(d) ? ['__none__'] : [d]))); // eslint-disable-line global-require
    and.push(RD.deptArm(deps));
  }
  // MORE FILTERS (founder 2026-12-09, utils/atsMoreFilters.js): ?jobType= (its employment type, or what somebody joined it as), ?city= (the job's place, else its client's), ?positions=, ?exp= / ?immediate=
  // (a requirement with such a person on it)
  { const MF = require('../utils/atsMoreFilters'); const mf = MF.parse(q, req.user); if (MF.any(mf)) and.push({ id: { in: await MF.idsWhere(mf, 'requirement') } }); } // eslint-disable-line global-require
  // ONE CANDIDATE (founder 2026-12-10, note 10): the requirements this person is on
  if (q.candidateId) and.push({ applications: { some: { candidateId: { in: String(q.candidateId).split(',').filter(Boolean).slice(0, 50) } } } });
  // spec D: Qualification / Specialization filters (master ids).
  // MANY VALUES per filter (founder 2026-11-20): OR inside one filter, AND across filters (utils/multiParam.js)
  const MP = require('../utils/multiParam'); // eslint-disable-line global-require
  const orNone = (field, raw) => { const w = MP.parseMulti(raw); if (!w.length) return null; const ids = w.filter((x) => x !== 'none'); const arms = []; if (ids.length) arms.push({ [field]: { in: ids } }); if (w.includes('none')) arms.push({ [field]: null }); return arms.length === 1 ? arms[0] : { OR: arms }; };
  // THE TYPED VALUE TOO (founder 2026-12-03, a recruiter's Specialization list said only "Not mapped yet (10)"): 891 of 899 requirements have
  // no master-list link but have the specialization / qualification typed in; a "t:<text>" value picks those (utils/atsFacets.js counts them)
  const typedArm = async (field, textField, raw, canon) => {
    const w = MP.parseMulti(raw); const typed = w.filter((x) => String(x).startsWith('t:')).map((x) => String(x).slice(2));
    const rest = w.filter((x) => !String(x).startsWith('t:'));
    const arms = [];
    const base = rest.length ? orNone(field, rest.join(',')) : null;
    if (base) arms.push(base);
    if (typed.length) {
      let raws = typed;
      if (canon) { // every spelling whose tidy form is the picked one
        const all = await prisma.requirement.groupBy({ by: [textField], where: { [field]: null } });
        raws = all.map((r) => r[textField]).filter((v) => v && typed.includes(canon(v)));
      }
      arms.push({ AND: [{ [field]: null }, { [textField]: { in: raws.length ? raws : ['__none__'] } }] });
    }
    return arms.length ? (arms.length === 1 ? arms[0] : { OR: arms }) : null;
  };
  if (q.qualificationId) {
    // "q:M.Tech" (the ATS Dashboard's clean list, utils/reqQuals.js): every requirement asking for it, however it was written
    const all = MP.parseMulti(q.qualificationId);
    const named = all.filter((x) => String(x).startsWith('q:')).map((x) => String(x).slice(2));
    const others = all.filter((x) => !String(x).startsWith('q:') && x !== 'none');
    const none = all.includes('none'); // "Not given" = nothing written, not merely no list link
    const arms = [];
    if (named.length || none) arms.push({ id: { in: await require('../utils/reqQuals').idsFor(named, none) } }); // eslint-disable-line global-require
    if (others.length) { const a = await typedArm('qualificationId', 'education', others.join(','), null); if (a) arms.push(a); }
    if (arms.length) and.push(arms.length === 1 ? arms[0] : { OR: arms });
  }
  if (q.specialisationId) { const a = await require('../utils/specFilter').where(q.specialisationId); if (a) and.push(a); } // eslint-disable-line global-require
  if (q.title) and.push({ title: { in: await require('../utils/sameName').spellings(prisma.requirement, 'title', q.title) } }); // the Designation filter (2026-11-17), every spelling of the name // eslint-disable-line global-require
  // ?type=client | internal — the Client | Internal split of the actual
  // workflow (internal hiring is not a separate module; it is this filter).
  { const tw = MP.parseMulti(q.type).filter((x) => x === 'client' || x === 'internal'); if (tw.length === 1) and.push({ internal: tw[0] === 'internal' }); }
  if (q.clientId) and.push({ clientId: { in: MP.parseMulti(q.clientId) } });
  if (q.location) and.push({ location: { in: await require('../utils/sameName').spellings(prisma.requirement, 'location', q.location) } }); // eslint-disable-line global-require
  // the CLIENT's State / District / Work status, as on the Clients page (utils/clientPlaces.js; founder 2026-12-03)
  for (const [param, field] of [['clientState', 'state'], ['clientDistrict', 'district'], ['workStatus', 'desk']]) { // eslint-disable-line no-restricted-syntax
    if (q[param]) {
      const ids = await require('../utils/clientPlaces').clientIdsWhere(field, MP.parseMulti(q[param])); // eslint-disable-line global-require, no-await-in-loop
      and.push({ clientId: { in: ids.length ? ids : ['__none__'] } });
    }
  }
  if (q.recruiterId) {
    // named on the requirement, or has candidates on it (founder 2026-12-04: "vallaki vunna reqs kuda kanipinchali")
    and.push({ OR: MP.parseMulti(q.recruiterId).flatMap((rid) => [{ recruiterId: rid }, { recruiterIds: { contains: rid } }, { applications: { some: { ownerRecruiterId: rid } } }]) });
  }
  if (q.tlId) {
    // A TL's jobs include the jobs of the department they are the ONE team lead of.
    const own = defaultTl.departmentsOfSingleTl(String(q.tlId));
    // a job matches when ANY of its team leads is the one asked for (several TLs can be comma-separated)
    const tlList = String(q.tlId).split(',').map((x) => x.trim()).filter(Boolean);
    const tlArm = RT.tlArm(tlList);
    and.push(own.length ? { OR: [tlArm, { tlId: null, department: { in: own } }] } : tlArm);
  }
  // BY THE PERSON WHO DID THE WORK, login or not. Imported tracker work is
  // attributed on the follow-ups (ownerName / tlName) — a recruiter who has
  // left, or never had a login, is found here and nowhere else.
  if (q.workedByName) {
    and.push({ OR: [
      { recruiter: { name: q.workedByName } },
      { applications: { some: { followUps: { some: { ownerName: q.workedByName } } } } },
    ] });
  }
  if (q.tlName) {
    and.push({ OR: [
      { tl: q.tlName },
      { applications: { some: { followUps: { some: { tlName: q.tlName } } } } },
    ] });
  }
  if (q.bdeId) and.push({ bdeId: { in: MP.parseMulti(q.bdeId) } });
  // ?postWait=1 — live jobs that wait for a person to post them by hand on a board (Save & Post, 2026-10-10).
  if (q.postWait === '1') and.push(require('../utils/jobConnectors').waitingHandWhere()); // eslint-disable-line global-require
  // ?postedOn=any | none | naukri | foundit | shine | linkedin | career: jobs really posted on that site (PortalPosting PUBLISHED), 2026-10-13.
  if (q.postedOn && !isClient(req.user)) {
    const po = await require('../jobPublish/postedOn').idsFor(String(q.postedOn)).catch(() => null); // eslint-disable-line global-require
    if (po && po.include) and.push({ id: { in: po.include } });
    else if (po && po.exclude) and.push({ id: { notIn: po.exclude } });
  }
  // A BDE without a login today, by the name their work is recorded under.
  if (q.bdeName) {
    and.push({ OR: [
      { bde: { name: q.bdeName } },
      { applications: { some: { followUps: { some: { bdeName: q.bdeName } } } } },
    ] });
  }
  // A SEAT (Position — MED-1, EDU-6 …): the requirements filed under it, plus
  // those carried by whoever sits in it now, since work follows the seat.
  // Several seats (a hierarchy Section, components/HierarchyFilter.jsx) come
  // comma-separated; each adds the same arms one seat always did.
  if (q.positionCode) {
    const arms = [];
    for (const code of String(q.positionCode).split(',').map((x) => x.trim()).filter(Boolean)) {
      // eslint-disable-next-line no-await-in-loop
      const holderUserId = await seatHolderUserId(code);
      arms.push({ positionCode: code });
      if (holderUserId) arms.push({ recruiterId: holderUserId }, { recruiterIds: { contains: holderUserId } }, RT.tlArm([holderUserId]));
    }
    and.push({ OR: arms.length ? arms : [{ positionCode: q.positionCode }] });
  }
  // One priority, or several comma-separated ("High,Urgent" — the High
  // Priority saved view).
  if (q.priority) {
    const list = csv(q.priority);
    const levels = list.filter((x) => x !== 'Walkin');
    const arms = [];
    if (levels.length) arms.push(levels.length > 1 ? { priority: { in: levels } } : { priority: levels[0] });
    if (list.includes('Walkin')) arms.push({ id: { in: await walkinIds() } });
    and.push(arms.length === 1 ? arms[0] : { OR: arms.length ? arms : [{ priority: q.priority }] });
  }
  // A SET OF ROWS by id (the bulk bar's Export). Only ever narrows the scoped
  // where above — an id outside the caller's scope simply is not returned.
  if (q.ids) {
    const ids = csv(q.ids).slice(0, 1000);
    and.push({ id: { in: ids.length ? ids : ['__none__'] } });
  }
  // "MY" — the requirements this login is personally named on (TL, STL,
  // recruiter, co-recruiter or BDE), inside their scope. The "My Open
  // Requirements" / "My Overdue" saved views.
  if (q.mine === '1') and.push(mineWhere(req.user.id));
  // SAVED VIEWS (role spec 2026-09-29 §8.5): "Closing this week" — a live
  // requirement whose target / closing date falls in the next 7 days;
  // "No candidates yet" — not one application; ?unassigned=1 — nobody on it.
  if (q.closing === 'week') {
    const today = new Date().toISOString().slice(0, 10);
    const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    and.push({ status: { in: REQUIREMENT_LIVE_STATUSES } });
    and.push({ OR: [{ targetDate: { gte: today, lte: in7 } }, { closingDate: { gte: today, lte: in7 } }] });
  }
  // The New button: posted in the last 7 days (a date typed wrongly in the future is left out).
  if (q.fresh === '1') and.push({ createdAt: { gte: new Date(Date.now() - 7 * 86400000), lte: new Date(Date.now() + 86400000) } });
  if (q.nocand === '1') and.push({ applications: { none: {} } });
  { const lw = await require('../utils/reqLife').where(q.life); if (lw) and.push(lw); } // On hold / Reopened (founder 2026-12-10) // eslint-disable-line global-require
  if (q.unassigned === '1') and.push(UNASSIGNED_WHERE);
  // The screen's role chip (My Team / Unassigned / My Clients …) for an
  // export of exactly what the chip shows (routes/atsIo.js passes params).
  if (q.rview) {
    const def = roleViewDefs(req.user, q).views.find((v) => v.key === q.rview);
    if (def && def.where) and.push(def.where);
  }
  // The Agreement Pending tab as a filter — so an export of that tab
  // (routes/atsIo.js, which only knows all / open / closed) is that tab.
  // (not for a TL / STL / Recruiter / HR: the filter would tell them which jobs wait for an agreement - 2026-10-12)
  if (q.agreement === 'pending' && !agreementPrivacy.blindTo(req.user)) and.push(AGREEMENT_PENDING_WHERE);
  { // Open = every stored status except CLOSED (2026-10-13; LIVE is the old spelling); several statuses are OR-ed, Open + Closed = all
    const sw = MP.parseMulti(q.status).filter((x) => !(x === 'AGREEMENT_CHECK' && agreementPrivacy.blindTo(req.user)));
    if (sw.length) {
      const wantOpen = sw.some((x) => x === 'LIVE' || x === 'OPEN');
      const exact = sw.filter((x) => x !== 'LIVE' && x !== 'OPEN');
      if (!(wantOpen && exact.includes('CLOSED'))) {
        const arms = [];
        if (wantOpen) arms.push({ status: { not: 'CLOSED' } });
        if (exact.length) arms.push({ status: { in: exact } });
        and.push(arms.length === 1 ? arms[0] : { OR: arms });
      }
    }
  }
  // ?dstatus= — the status chain people see (Draft · Agreement Approved ·
  // Assigned · Open · On Hold · Filled · Closed), utils/requirementDisplayStatus.js.
  if (q.dstatus && reqDisplay.normKey(q.dstatus)) and.push(reqDisplay.DISPLAY_WHERE[reqDisplay.normKey(q.dstatus)]);
  { // the Created date range: IST days, the whole To day, a bad / reversed range is a 400 (utils/dateRange.js dayWindow)
    const w = require('../utils/dateRange').windowIn(require('../utils/dateRange').dayWindow(q.from, q.to, 'Created')); // eslint-disable-line global-require
    if (w) and.push({ createdAt: w });
  }
  // SEARCH EVERYTHING on the row (user 2026-10-03): job title, REQ ID,
  // client, department, TL / recruiter / BDE names (and skills) — inside the
  // scoped where above, so it never reaches further than the list.
  if (q.search) {
    const s = String(q.search).trim();
    // KEYWORDS OF THE JOB (founder 2026-12-10: "freshers, qualification, skills, experience"): "freshers", "M.Tech", "5+ years" are read for what
    // they mean (utils/searchQualify.js); any other word also looks in the qualification and the job description
    const SQ = require('../utils/searchQualify'); // eslint-disable-line global-require
    const qr = SQ.read(s);
    let asking = null;
    if (qr.quals.length) {
      const all = await prisma.requirement.findMany({ select: { id: true, title: true, education: true, experience: true, description: true } });
      asking = { id: { in: all.filter((r) => SQ.asks(r, qr.quals, qr.any)).map((r) => r.id) } };
      if (qr.rest) asking = { AND: [asking, ...qr.rest.split(' ').filter((w) => w.length > 1).map((w) => ({ OR: [{ title: { contains: w } }, { skills: { contains: w } }, { department: { contains: w } }, { location: { contains: w } }, { client: { name: { contains: w } } }] }))] };
    }
    // "walkin" / "walk-ins" and "urgent hiring" are searched for what they mean, not only as words in a title
    const meant = [
      ...(/walk[\s-]*in/i.test(s) ? [{ id: { in: await walkinIds() } }] : []),
      ...(/urgent|critical/i.test(s) ? [{ priority: 'Urgent' }] : []),
    ];
    and.push({ OR: [
      ...meant, ...(asking ? [asking] : []), { education: { contains: s } }, ...(s.length >= 4 ? [{ description: { contains: s } }] : []),
      { title: { contains: s } }, { skills: { contains: s } }, { reqCode: { contains: s } }, await OLD_CODES.idTerm(s), // an old code (MED-2835) still finds it
      { department: { contains: s } }, { tl: { contains: s } }, { stl: { contains: s } }, { location: { contains: s } },
      await clientSearch.clientRelationTerm(s), // the client's official name OR an old name (ClientAlias)
      { recruiter: { name: { contains: s } } },
      { bde: { name: { contains: s } } },
    ] });
  }
  // DEADLINE (user 2026-10-03) = the Target date, else the Closing date.
  //   overdue — before today, requirement not closed · week / month — due in
  //   the next 7 / 30 days · none — no date at all.
  if (q.deadline) {
    const today = new Date().toISOString().slice(0, 10);
    const noTarget = { OR: [{ targetDate: null }, { targetDate: '' }] };
    const noClosing = { OR: [{ closingDate: null }, { closingDate: '' }] };
    const due = (range) => ({ OR: [{ targetDate: range }, { AND: [noTarget, { closingDate: range }] }] });
    if (q.deadline === 'none') and.push({ AND: [noTarget, noClosing] });
    else if (q.deadline === 'overdue') and.push({ AND: [{ status: { not: 'CLOSED' } }, due({ lt: today, gt: '' })] });
    else if (q.deadline === 'week' || q.deadline === 'month') {
      const end = new Date(Date.now() + (q.deadline === 'week' ? 7 : 30) * 86400000).toISOString().slice(0, 10);
      and.push(due({ gte: today, lte: end }));
    }
  }
  // days open, openings left, CTC, industry, posted yes / no, work mode (utils/atsListFilters.js)
  and.push(...(await require('../utils/atsListFilters').requirementTerms(q, req.user))); // eslint-disable-line global-require
  return where;
}

// ---------------------------------------------------------------------------
// THE CHIPS PER ROLE (role spec 2026-09-29 §1 default tab, §4 chips):
//   Recruiter  My Requirements (closed hidden) · Open  [+ Closed on request]
//   TL         My Team · Unassigned · Open · Closed
//   BDE        My Clients · Open · Closed   (+ Client / Internal filter)
//   Accounts   Joined / Billing
//   Admin/Mgmt All · Open · Closed · My Requirements · Unassigned (default Open)
//   STL / HR   All · Open · Closed · My Requirements
// Every chip only narrows the caller's scope (requirementWhere). The server
// picks the default when the screen asks for none.
// ---------------------------------------------------------------------------
const LIVE_WHERE = { status: { in: REQUIREMENT_LIVE_STATUSES } };
const NOT_LIVE_WHERE = { status: { notIn: REQUIREMENT_LIVE_STATUSES } };
// THE TWO STATES PEOPLE SEE (2026-10-13): Open = every stored status except CLOSED; Closed = CLOSED.
const OPEN_WHERE = { status: { not: 'CLOSED' } };
const CLOSED_WHERE = { status: 'CLOSED' };
function roleViewDefs(user, q = {}) {
  const role = atsViewRole(user);
  const me = user.id;
  const live = (r) => requirementIsLive(r.status);
  // My Team = her team's jobs + every job of the shared Medical clients (both Medical desks handle them, founder 2026-12-07)
  const sharedArm = require('../utils/scope').sharedReqArm(user); // eslint-disable-line global-require
  const team = sharedArm ? { OR: [teamRequirementWhere(user), sharedArm] } : teamRequirementWhere(user);
  const V = {
    all: { key: 'all', label: 'All', hint: 'Every requirement in your scope', where: null, test: () => true },
    open: { key: 'open', label: 'Open', hint: 'Requirements that are open', where: OPEN_WHERE, test: (r) => r.status !== 'CLOSED' },
    closed: { key: 'closed', label: 'Closed', hint: 'Requirements that are closed', where: CLOSED_WHERE, test: (r) => r.status === 'CLOSED' },
    mine: { key: 'mine', label: 'My Requirements', hint: 'Requirements you are named on — recruiter, co-recruiter, TL, STL or BDE', where: mineWhere(me), test: (r) => isMineRow(r, me) },
    // "NEEDS A RECRUITER" (change list 2026-10-03 §5, the old "Unassigned"
    // chip renamed; key kept so old links work): open jobs that HAVE a TL but
    // no recruiter — the TL's tool. "NEEDS A TL": open jobs with no TL at all
    // — Admin / Manager / STL assign a department TL first.
    unassigned: { key: 'unassigned', label: 'Needs a recruiter', hint: bdeSide(user) ? 'Open requirements with a TL but no recruiter yet — the team lead gives them to recruiters' : 'Open requirements with a TL but no recruiter yet — tick them and press Assign recruiter', where: { AND: [NEEDS_RECRUITER_WHERE, LIVE_WHERE] }, test: (r) => needsRecruiter(r) && live(r) },
    needstl: { key: 'needstl', label: 'Needs a TL', hint: 'Open requirements with no TL yet — tick them and press Assign TL', where: { AND: [NEEDS_TL_WHERE, LIVE_WHERE] }, test: (r) => !r.internal && !effectiveTl(r) && live(r) },
    team: { key: 'team', label: 'My Team', hint: "Requirements assigned to you and your team's recruiters", where: team, test: (r) => matches(r, team) },
    myclients: { key: 'myclients', label: 'My Clients', hint: 'Requirements of the clients you own', where: null, test: () => true },
    joined: { key: 'joined', label: 'Joined / Billing', hint: 'Requirements with joined candidates — the ones that bill', where: null, test: () => true },
    // Old links / saved views (?view=agreement) keep working; not a chip.
    agreement: { key: 'agreement', label: 'Agreement Pending', hint: '', where: null, test: () => true, hidden: true },
  };
  V.agreement.where = AGREEMENT_PENDING_WHERE;
  V.agreement.test = isAgreementPending;
  let keys;
  let def;
  // NISH (IT staffing, one department, the shared pool - utils/scope.js sharedCandidatePool): two tabs, the requirements this login handles now
  // and every requirement (founder 2026-11-26: "thanu current handle chesthunna reqs anni oka tab lo vundali, remaining all reqs anni oka tab lo
  // vundali"). TeamLink (no ATS_PROFILE): the chips below, unchanged.
  if (require('../utils/scope').sharedCandidatePool(user)) { // eslint-disable-line global-require
    const mw = mineWhere(me);
    V.mine = { ...V.mine, label: 'My requirements', hint: 'The open requirements you handle now: you are the recruiter, a co-recruiter or the TL', where: { AND: [mw, OPEN_WHERE] }, test: (r) => isMineRow(r, me) && r.status !== 'CLOSED' };
    V.all = { ...V.all, label: 'All requirements', hint: 'Every requirement of the company, open and closed' };
    return { role, views: [V.mine, V.all], byKey: V, defaultView: 'mine', alert: false };
  }
  // The BDE TL reads every client job, so gets the Admin's chips (founder 2026-11-03: "super admin ki bde relate em kanipisthundho, avi mottham bde tl ki kanipinchali").
  switch (role === 'tl' && isBdeTlUser(user) ? 'admin' : role) {
    case 'recruiter':
      V.mine = {
        ...V.mine,
        hint: 'Your requirements — closed ones are hidden (tick Show closed)',
        where: { status: { not: 'CLOSED' } },
        test: (r) => r.status !== 'CLOSED',
      };
      keys = ['mine', 'open', ...(q.showClosed === '1' ? ['closed'] : [])];
      def = 'mine';
      break;
    case 'tl': keys = ['team', 'unassigned', 'open', 'closed']; def = 'team'; break;
    case 'bde': keys = ['myclients', 'open', 'closed']; def = 'myclients'; break;
    case 'accounts': keys = ['joined']; def = 'joined'; break;
    case 'admin':
    case 'mgmt':
      keys = ['all', 'open', 'closed', 'mine', 'needstl', 'unassigned']; def = 'open';
      // Super Admin is never named on a requirement, so "My Requirements" was
      // always empty for them (user, 2026-10-03: "remove this for super admin").
      if (((user.roles && user.roles.ats) || user.atsRole || user.role) === 'SUPER_ADMIN') keys = keys.filter((k) => k !== 'mine');
      break;
    case 'stl': keys = ['all', 'open', 'closed', 'mine', 'needstl', 'unassigned']; def = 'all'; break;
    default: keys = ['all', 'open', 'closed', 'mine']; def = 'all';
  }
  return {
    role,
    views: keys.map((k) => V[k]),
    byKey: V,
    defaultView: def,
    // §8.4 — the "jobs need a TL / recruiter" line for TL / STL / Admin / Manager.
    alert: ['tl', 'stl', 'admin', 'mgmt'].includes(role),
  };
}
// THE DEFAULT TEAM LEAD (user, 2026-10-09): a job of a department with exactly
// ONE team lead has that TL even before anybody picks one, so it is never
// "Needs a TL" — it is "Needs a recruiter". The two wheres below are rebuilt
// from the team-lead directory on every request (refreshNeeds, below).
const NO_RECRUITER = [{ recruiterId: null }, { OR: [{ recruiterIds: null }, { recruiterIds: '' }] }];
// TEAMLINK'S OWN OPENINGS ARE HR'S (owner 2026-12-30: "for hr dont keep any tl assign"): they never need a team lead, only a recruiter.
const INTERNAL_NO_TL = "TeamLink's own openings are run by HR: there is no team lead to assign.";
let NEEDS_TL_WHERE = { internal: false, tlId: null };
let NEEDS_RECRUITER_WHERE = { AND: [{ OR: [{ tlId: { not: null } }, { internal: true }] }, ...NO_RECRUITER] };
function refreshNeeds() {
  const raw = defaultTl.singleDepartmentNames();
  NEEDS_TL_WHERE = raw.length
    ? { AND: [{ internal: false }, { tlId: null }, { OR: [{ department: null }, { department: { notIn: raw } }] }] }
    : { internal: false, tlId: null };
  NEEDS_RECRUITER_WHERE = { AND: [{ OR: [{ tlId: { not: null } }, { internal: true }, ...(raw.length ? [{ department: { in: raw } }] : [])] }, ...NO_RECRUITER] };
}
// A job has a TL when one is named, or its department has exactly one.
const effectiveTl = (r) => (r && r.tlId ? { id: r.tlId } : defaultTl.defaultFor(r && r.department));
const needsRecruiter = (r) => !!r && (r.internal || !!effectiveTl(r)) && !r.recruiterId && !csv(r.recruiterIds).length;

// "MY" as a where — the ?mine=1 filter and the My Requirements tab (review
// #3 §4) share it, so the tab count and the tab's rows can never disagree.
const mineWhere = (me) => ({ OR: [
  { recruiterId: me }, { recruiterIds: { contains: me } }, RT.tlArm([me]), { stlId: me }, { bdeId: me },
] });
const isMineRow = (r, me) => [r.recruiterId, r.tlId, r.stlId, r.bdeId].includes(me) || csv(r.recruiterIds).includes(me) || RT.extrasOf(r.id).includes(me);

// §2 — the AGREEMENT PENDING tab: held at Agreement Check, or a client
// requirement that is not closed while its client's agreement is not Active
// (the gate that stops it going live). Internal hiring has no agreement.
const AGREEMENT_PENDING_WHERE = {
  AND: [
    { status: { not: 'CLOSED' } },
    { OR: [
      { status: 'AGREEMENT_CHECK' },
      { internal: false, unsignedApprovedAt: null, client: { agreementStatus: { not: 'ACTIVE' } } },
    ] },
  ],
};

// The same rule in JS, for a row already in memory.
const isAgreementPending = (r) => r.status === 'AGREEMENT_CHECK'
  || (r.status !== 'CLOSED' && !r.internal && !!r.client && r.client.agreementStatus !== 'ACTIVE' && !r.unsignedApprovedAt);

// SLA = OVERDUE (the "My Overdue" view, ?sla=overdue). SLA is computed, not
// stored — the same requirementSla() the SLA column shows — so the filtered
// set is resolved in memory: one slim read of the (scoped, filtered)
// requirements and one flat read of their active applications. Not pushed
// back into SQL as an id list, which breaks SQLite's parameter limit once a
// scope holds thousands of overdue requirements.
async function overdueSlim(where) {
  const [slim, apps] = await Promise.all([
    prisma.requirement.findMany({
      where,
      select: {
        id: true, status: true, internal: true, priority: true, openings: true, createdAt: true,
        targetDate: true, closingDate: true, unsignedApprovedAt: true, client: { select: { agreementStatus: true } },
        recruiterId: true, recruiterIds: true, tlId: true, stlId: true, bdeId: true, department: true, positionCode: true,
        _count: { select: { applications: true } },
      },
    }),
    prisma.application.findMany({
      where: { requirement: where, stage: { notIn: INACTIVE_STAGES } },
      select: { requirementId: true, stage: true, createdAt: true, updatedAt: true },
    }),
  ]);
  const byReq = new Map();
  apps.forEach((x) => { if (!byReq.has(x.requirementId)) byReq.set(x.requirementId, []); byReq.get(x.requirementId).push(x); });
  return slim
    .map((r) => ({ ...r, slaRank: requirementSla(r, byReq.get(r.id) || []).slaRank, overdue: requirementSla(r, byReq.get(r.id) || []).sla.state === 'overdue' }))
    .filter((r) => r.overdue);
}

// The list row: names on the chain, who works it and from which seat, the
// Section, Openings / Filled / Remaining, Candidates, Pending Review, Stage,
// SLA and Next Action. Built for exactly the rows asked for.
async function enrichRows(found, user, { activity = false } = {}) {
  // Resolve the assignment chain's names in one query rather than N.
  const people = await peopleFor(found);
  const walking = new Set(await walkinIds());
  // The paged screen also gets Last Activity (two queries for the page) and a
  // per-row "may assign" flag for the drawer / bulk bar; the legacy full list
  // (export) does not pay for either.
  const [activityOf, assignPerm, editPerm, approvePerm] = activity
    ? await Promise.all([
      lastActivityFor(found.map((r) => r.id)),
      can(user, 'ats', 'requirements', 'Requirement Detail', 'assign'),
      can(user, 'ats', 'requirements', 'Requirement Detail', 'edit'),
      can(user, 'ats', 'requirements', 'Requirement Detail', 'approve'),
    ])
    : [new Map(), false, false, false];
  const sc = scopeOf(user);
  // WHO WORKS IT, AND FROM WHICH SEAT. A recruiter with a login is named on
  // the requirement; an imported tracker's recruiter often is not, and the
  // work is attributed on the follow-ups instead — so the latest follow-up's
  // owner and seat stand in, and the requirement's own seat code after that.
  const [seatOfUser, lastWork, seats] = await Promise.all([
    currentSeatsByUser([...found.map((r) => r.recruiterId), ...found.map((r) => r.tlId)]),
    found.length
      ? prisma.applicationFollowUp.findMany({
        where: { application: { requirementId: { in: found.map((r) => r.id) } }, ownerName: { not: null } },
        select: { ownerName: true, ownerPositionCode: true, application: { select: { requirementId: true } } },
        orderBy: { createdAt: 'desc' },
      })
      : [],
    prisma.position.findMany({ select: { code: true, team: true, department: true } }),
  ]);
  const seatByCode = new Map(seats.map((p) => [p.code, p]));
  // THE SHARED MEDICAL CLIENTS, EACH TL'S OWN PEOPLE ONLY (founder 2026-12-07: "bhavana login lo medical recruiters endhuku kanipisthunnaru? ...
  // bhavana team vallu bhavana ke kanipinchali, keerthana ki kanipinchakudadhu"): on a requirement of utils/nonItClients.js, a team lead sees the
  // recruiters of HER OWN team on it; the other desk's recruiters are left out, and a job with none of hers says "Assign a recruiter".
  let ownDesk = null;
  if (sc.atsRole === 'TL' && !sc.global) {
    const sharedIds = require('../utils/nonItClients').idsSync(); // eslint-disable-line global-require
    if (found.some((r) => r.clientId && sharedIds.has(r.clientId))) {
      const team = await teamOfTl(user.id).catch(() => null);
      const ids = new Set([user.id, ...((team && team.ids) || [])]);
      const deps = (team && !team.ids.length) ? team.departments : null;
      const members = await prisma.user.findMany({ where: deps ? { OR: [{ id: { in: [...ids] } }, { atsRole: 'RECRUITER', status: 'Active', atsDepartment: { in: deps } }] } : { id: { in: [...ids] } }, select: { id: true, name: true } });
      members.forEach((m) => ids.add(m.id));
      ownDesk = { sharedIds, ids, names: new Set(members.map((m) => String(m.name || '').trim().toLowerCase())) };
    }
  }
  const workOf = new Map();
  lastWork.forEach((f) => { if (!workOf.has(f.application.requirementId)) workOf.set(f.application.requirementId, f); });

  const forClient = isClient(user);
  const bdeDir = !forClient && found.some((r) => r.bde) ? await bdeDirectory() : null; // "Name · BDE MED" for the BDE column
  const policy = await viewerPolicy(user);
  // The paged screen's per-row extras (role spec 2026-09-29): the SCOPED mini
  // pipeline, the invoice status (commercial roles) and whether the client
  // name may link to Client 360. Only for the page being drawn.
  const reqIds = activity ? found.map((r) => r.id) : [];
  const clientIds = [...new Set(found.map((r) => r.clientId).filter(Boolean))];
  const [scopedApps, invoiceRows, openable] = await Promise.all([
    reqIds.length && policy.role !== 'admin'
      ? prisma.application.findMany({ where: { AND: [applicationWhere(user), { requirementId: { in: reqIds } }] }, select: { requirementId: true, stage: true } })
      : null,
    reqIds.length && policy.commercial
      ? prisma.invoice.findMany({ where: { requirementId: { in: reqIds } }, select: { requirementId: true, status: true, amount: true, receivedAmount: true } })
      : [],
    activity && policy.openClient && clientIds.length
      ? prisma.client.findMany({ where: { AND: [clientWhere(user), { id: { in: clientIds } }] }, select: { id: true } })
      : [],
  ]);
  const scopedStages = new Map();
  (scopedApps || []).forEach((a) => {
    if (!scopedStages.has(a.requirementId)) scopedStages.set(a.requirementId, []);
    scopedStages.get(a.requirementId).push(a.stage);
  });
  const invoicesOf = new Map();
  invoiceRows.forEach((i) => { if (!invoicesOf.has(i.requirementId)) invoicesOf.set(i.requirementId, []); invoicesOf.get(i.requirementId).push(i); });
  const openableClients = new Set(openable.map((c) => c.id));
  return found.map((r) => {
    const apps = r.applications || [];
    const filled = apps.filter((a) => ['JOINED', 'HIRED'].includes(a.stage)).length;
    const { applications, ...rest } = r;
    const workedByPosition = (r.recruiterId && seatOfUser.get(r.recruiterId)?.code)
      || workOf.get(r.id)?.ownerPositionCode || r.positionCode || null;
    const row = {
      ...rest,
      client: clientForRole(rest.client, policy),
      commercial: r.internal ? undefined : commercialOf(rest.client, policy),
      // The department's ONE team lead stands in for an empty TL (default TL).
      tlName: r.tlId ? (people.get(r.tlId) || r.tl || null) : (r.internal ? null : ((defaultTl.defaultFor(r.department) || {}).name || r.tl || null)),
      tlIsDefault: !r.internal && !r.tlId && !!defaultTl.defaultFor(r.department),
      // SEVERAL TEAM LEADS (2026-10-14): tlId stays the main one; the rest are 'also assigned'.
      extraTlIds: RT.extrasOf(r.id),
      extraTlNames: RT.extrasOf(r.id).map((id) => people.get(id)).filter(Boolean),
      bdeLabel: bdeDir && r.bde ? bdeDir.pickerLabelFor(r.bde.name) : null,
      stlName: people.get(r.stlId) || r.stl || null,
      coRecruiterNames: csv(r.recruiterIds).map((id) => people.get(id)).filter(Boolean),
      workedBy: r.recruiter?.name || workOf.get(r.id)?.ownerName || null,
      workedByPosition,
      section: sectionOfCode(workedByPosition, seatByCode)
        || sectionOfCode(r.tlId && seatOfUser.get(r.tlId)?.code, seatByCode)
        || sectionOfCode(r.positionCode, seatByCode),
      filled,
      remaining: Math.max(0, (r.openings || 1) - filled),
      live: requirementIsLive(r.status),
      departments: RD.departmentsOf(r), // [primary, ...extras] (2026-10-13)
    };
    // §13 / §14 — beside the status, never instead of it.
    const stages = apps.map((a) => a.stage);
    const has = (...list) => stages.filter((s) => list.includes(s)).length;
    const counts = {
      total: stages.length,
      recruiterReview: has('NEW', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED'),
      tlReview: has('TL_REVIEW'),
      bde: has('WITH_BDE', 'BDE_APPROVED'),
      client: has('SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'),
      interview: has('INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'),
      joining: has('SELECTED', 'OFFER', 'OFFER_ACCEPTED'),
    };
    Object.assign(row, requirementNextAction(row, counts));
    row.nextActionKind = nextActionKindOf(row, counts);
    row.candidates = stages.length;
    row.activeCandidates = stages.filter((s) => !INACTIVE_STAGES.includes(s)).length;
    row.pendingReview = has(...PENDING_REVIEW_STAGES);
    Object.assign(row, requirementStage(row, stages.filter((s) => !INACTIVE_STAGES.includes(s))));
    row.sla = requirementSla(row, apps).sla;
    // §6 / §7 — Candidates / Shortlisted / Interview / Selected / Joined, Age.
    row.pipeline = pipelineCounts(stages, { internal: !!r.internal });
    // ATS layout v3 — the display status (stored status unchanged).
    row.displayStatus = reqDisplay.displayStatusOf(r, stages.length, filled);
    row.ageDays = ageDaysOf(r.createdAt);
    row.agreementPending = r.status === 'AGREEMENT_CHECK'
      || (!r.internal && r.status !== 'CLOSED' && !r.unsignedApprovedAt && !!r.client && normalizeAgreementStatus(r.client.agreementStatus) !== 'ACTIVE');
    if (activity) {
      const la = activityOf.get(r.id);
      row.lastActivity = la ? { at: la.at, by: forClient ? null : la.by, what: la.what } : null;
      // The same rule POST /:id/assign enforces: global scope, named on the
      // chain, or a requirement nobody has claimed yet.
      const unclaimed = !r.tlId && !r.recruiterId && !r.recruiterIds;
      // An STL runs every job of their section (per-role spec 2026-10-03 —
      // requirementPermissions() `owned`); the row is already in scope.
      const stlLead = sc.atsRole === 'STL';
      row.mayAssign = !!assignPerm && (sc.global || stlLead || isAssignedTo(user, r) || unclaimed || (bdeSide(user) && !r.internal));
      // PUT /:id's rule (requirementPermissions().edit): edit + on the chain.
      row.mayEdit = !!editPerm && (sc.global || stlLead || isAssignedTo(user, r));
      // POST /:id/status's rule (requirementPermissions().approve): Hold /
      // Close / Reopen from the row's "⋯" menu (review #3 §16).
      row.mayApprove = !!approvePerm && (sc.global || stlLead || isAssignedTo(user, r));
      // Assistant Manager / STL: hold (and resume) only.
      row.holdOnly = row.mayApprove && holdOnlyRole(user);
      // "My Requirements" (§4): this login is named on the row's chain.
      row.mine = isMineRow(r, user.id);
      // ---- role spec 2026-09-29 --------------------------------------------
      // §8.3 mini pipeline, SCOPED: global roles see every candidate on it.
      const visibleStages = scopedApps ? (scopedStages.get(r.id) || []) : stages;
      row.pipelineMini = miniPipeline(visibleStages.filter((s) => !INACTIVE_STAGES.includes(s)));
      // §8.4 Unassigned = no TL, no recruiter, no co-recruiter.
      row.unassigned = isUnassigned(r);
      // Plain-words owner gap for the row badge (change list §22 "No owner").
      // Every OPEN (not Closed) job can be given its TL / recruiter - also one waiting for the client agreement, a draft or a
      // paused one (founder 2026-10-30: "req open lo vunna kuda closed ani chupisthundhi, assign cheyyadaniki raavatledhu").
      row.needs = r.status !== 'CLOSED' ? (!r.internal && !effectiveTl(r) ? 'tl' : (needsRecruiter(r) ? 'recruiter' : null)) : null;
      // §8.2 Days Open (live requirements only) and the 15+ days overdue flag.
      row.daysOpen = row.live ? row.ageDays : null;
      row.ageOverdue = row.live && row.ageDays !== null && row.ageDays >= 15;
      // The type at first glance (CLIENT / INTERNAL) and who it is with.
      row.type = r.internal ? 'INTERNAL' : 'CLIENT';
      row.organization = r.internal ? 'TeamLink' : (rest.client ? rest.client.name : null);
      row.assignedTo = r.recruiter ? r.recruiter.name : null;
      // Client 360 link: only for a role that may open Clients, and only a
      // client inside its Clients scope. Never for an internal requirement.
      row.clientLink = !r.internal && !!r.clientId && openableClients.has(r.clientId);
      if (policy.commercial && !r.internal) row.invoice = invoiceSummary(invoicesOf.get(r.id), policy.invoiceAmounts);
      // Accounts "Generate Invoice": a joined candidate not yet invoiced — the
      // same /invoices?join=<applicationId> flow the Accounts dashboard uses.
      if (policy.invoiceCreate && !r.internal) {
        const joinedApps = apps.filter((a) => ['JOINED', 'HIRED'].includes(a.stage));
        const invoiced = (invoicesOf.get(r.id) || []).length;
        if (joinedApps.length > invoiced && joinedApps[invoiced].id) row.generateTo = `/invoices?join=${joinedApps[invoiced].id}`;
      }
      // BDE "Submit to Client": TL-approved candidates are waiting with the BDE.
      row.submitReady = counts.bde > 0;
      row.mayDelete = !!policy.sections.delete;
      row.mayClose = row.mayApprove;
      row.primaryAction = primaryActionOf(row, policy);
    }
    if (ownDesk && r.clientId && ownDesk.sharedIds.has(r.clientId)) {
      const mineId = (id) => !!id && ownDesk.ids.has(id);
      const mineName = (n) => !!n && ownDesk.names.has(String(n).trim().toLowerCase());
      const mainMine = r.recruiterId ? mineId(r.recruiterId) : mineName(row.workedBy);
      const coMine = csv(r.recruiterIds).filter(mineId).map((id) => people.get(id)).filter(Boolean);
      if (!mainMine) {
        row.workedBy = coMine[0] || null;
        row.workedByPosition = null;
        row.coRecruiterNames = coMine.slice(1);
        row.assignedTo = coMine[0] || null;
        if (r.status !== 'CLOSED' && !coMine.length) {
          row.needs = 'recruiter';
          // she gives it to her own recruiters (the bulk rule's shared-desk path, crossDesk)
          if (row.mayAssign !== undefined) row.mayAssign = true;
          if (row.primaryAction !== undefined) row.primaryAction = primaryActionOf(row, policy);
        }
      } else row.coRecruiterNames = coMine;
      row.otherDeskOnIt = !mainMine && !coMine.length && !!(r.recruiterId || r.recruiterIds); // the other Medical desk works it too
    }
    row.walkin = walking.has(r.id);
    return forClient ? shapeForClient(row) : row;
  });
}

// The include every list read uses. Applications carry only what Stage, SLA
// and the counts are computed from.
const LIST_INCLUDE = {
  client: { select: LIST_CLIENT_SELECT },
  recruiter: { select: PERSON_SELECT },
  bde: { select: PERSON_SELECT },
  applications: { select: { id: true, stage: true, createdAt: true, updatedAt: true } },
  _count: { select: { applications: true } },
};

// ---------------------------------------------------------------------------
// GET /requirements
//
// TWO SHAPES.
//   ?page=N        (the Jobs / Requirements screen) — SERVER-PAGINATED and
//                  server-SORTED: { rows, total, counts: {all, open, closed},
//                  page, pageSize, sort, dir, permissions }. `view` =
//                  all | open | closed narrows to the tab. Sorts (§28):
//                  created · openings · candidates · sla · priority.
//   no page        the legacy full array, still read by other screens and by
//                  the export (routes/atsIo.js). Same rows, slimmer: a list
//                  no longer ships every client's agreement text and signing
//                  token, which made this 21 MB and ten seconds for 4,347
//                  requirements.
// ---------------------------------------------------------------------------
// REQUIREMENTS BY MONTH AND DEPARTMENT (founder 2026-11-28: "ey month lo enni reqs ayinai, enni open lo vunnai, enni closed lo vunnai ...
// ey dept lo enni open, enni closed"): every requirement in the viewer's own area, counted by the month it was raised and its
// department - raised, open now, on hold, closed. The Requirements page draws the table (By month / By department).
router.get('/counts-by-month', async (req, res, next) => {
  try {
    // the page's filters (department, client, recruiter, TL, status ...) apply here too (founder 2026-11-30: Medical chosen, the table did not change)
    const rows = await prisma.requirement.findMany({ where: await listWhere(req), select: { id: true, createdAt: true, status: true, department: true } });
    const BMF = require('../utils/businessMonthly'); // eslint-disable-line global-require
    const firstApp = await BMF.requirementFirstDays();
    const out = new Map();
    rows.forEach((r) => {
      // the month it came: added, or its first candidate if earlier (imported requirements carry the import day - utils/businessMonthly.js)
      const month = BMF.firstDayOf(r, firstApp).slice(0, 7);
      const dept = r.department || '';
      const k = `${month}|${dept}`;
      if (!out.has(k)) out.set(k, { month, department: dept, raised: 0, open: 0, onHold: 0, closed: 0 });
      const o = out.get(k);
      o.raised += 1;
      const st = String(r.status || '').toUpperCase();
      if (st === 'CLOSED') o.closed += 1; else if (st === 'ON_HOLD') o.onHold += 1; else o.open += 1;
    });
    return res.json({ rows: [...out.values()] });
  } catch (err) { return next(err); }
});

router.get('/', require('../utils/responseMemo').memoRoute('requirements'), async (req, res) => {
  const q = req.query;
  const where = await listWhere(req);
  const permissions = await requirementPermissions(req.user, null);

  if (q.page === undefined) {
    const found = await prisma.requirement.findMany({ where, include: LIST_INCLUDE, orderBy: { createdAt: 'desc' } });
    let requirements = await enrichRows(found, req.user);
    // ?sla=overdue — the same computed SLA the column shows (see overdueSlim).
    if (q.sla === 'overdue') requirements = requirements.filter((r) => r.sla && r.sla.state === 'overdue');
    return res.json(requirements.map((r) => ({ ...r, permissions })));
  }
  const overdueOnly = q.sla === 'overdue';

  // THE CHIPS FOR THIS ROLE (roleViewDefs) and their counts under the current
  // filters, plus the caller's whole scope (no filters) so every number can
  // say "of N total". No view asked for (first load) = the role's default.
  const defs = roleViewDefs(req.user, q);
  const viewDef = defs.views.find((v) => v.key === q.view)
    || (q.view === 'agreement' && !agreementPrivacy.blindTo(req.user) ? defs.byKey.agreement : null)
    || defs.views.find((v) => v.key === defs.defaultView);
  const view = viewDef.key;
  const scopeW = requirementWhere(req.user);
  const within = (w, arm) => (arm ? { AND: [w, arm] } : w);
  // ?sla=overdue: the filtered set is computed in memory (overdueSlim), and
  // the counts, the tab and the page are taken from it.
  const od = overdueOnly ? await overdueSlim(where) : null;
  const inView = viewDef.test;
  const countKeys = [...new Set([...defs.views.map((v) => v.key), view])];
  const countList = od
    ? countKeys.map((k) => od.filter((defs.byKey[k] || viewDef).test).length)
    : await Promise.all(countKeys.map((k) => prisma.requirement.count({ where: within(where, (defs.byKey[k] || viewDef).where) })));
  const counts = Object.fromEntries(countKeys.map((k, i) => [k, countList[i]]));
  const [scopeTotal, all, unassignedLive] = await Promise.all([
    prisma.requirement.count({ where: scopeW }),
    od ? od.length : prisma.requirement.count({ where }),
    // §8.4 — the top alert: live jobs in scope that need a TL / a recruiter.
    defs.alert ? Promise.all([
      defs.role === 'tl' && !isBdeTlUser(req.user) ? 0 : prisma.requirement.count({ where: { AND: [scopeW, NEEDS_TL_WHERE, LIVE_WHERE] } }),
      prisma.requirement.count({ where: { AND: [scopeW, NEEDS_RECRUITER_WHERE, LIVE_WHERE] } }),
    ]).then(([needsTl, needsRec]) => ({ needsTl, needsRecruiter: needsRec })) : null,
  ]);
  const viewWhere = within(where, viewDef.where);
  const total = counts[view];

  const pageSize = Math.min(200, Math.max(5, Number(q.pageSize) || 25));
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, Number(q.page) || 1));
  const sort = LIST_SORTS.includes(q.sort) ? q.sort : 'created';
  const dir = q.dir === 'asc' ? 'asc' : 'desc';
  const skip = (page - 1) * pageSize;

  let ids;
  if (od) {
    const sign = dir === 'asc' ? 1 : -1;
    const keyOf = {
      created: (r) => new Date(r.createdAt).getTime(),
      openings: (r) => r.openings || 0,
      candidates: (r) => (r._count ? r._count.applications : 0),
      priority: (r) => PRIORITY_RANK[r.priority] || 0,
      sla: (r) => -r.slaRank,
    }[sort];
    ids = od.filter(inView)
      .sort((a, b) => sign * (keyOf(a) - keyOf(b)) || (b.createdAt - a.createdAt))
      .slice(skip, skip + pageSize).map((r) => r.id);
  } else if (sort === 'created' || sort === 'openings' || sort === 'candidates') {
    const orderBy = sort === 'created' ? [{ createdAt: dir }]
      : sort === 'openings' ? [{ openings: dir }, { createdAt: 'desc' }]
        : [{ applications: { _count: dir } }, { createdAt: 'desc' }];
    ids = (await prisma.requirement.findMany({ where: viewWhere, select: { id: true }, orderBy, skip, take: pageSize }))
      .map((r) => r.id);
  } else {
    // Priority and SLA are computed, not stored columns — rank the (already
    // scoped and filtered) set on the server, then page it.
    const slim = await prisma.requirement.findMany({
      where: viewWhere,
      select: {
        id: true, priority: true, createdAt: true, status: true, targetDate: true, closingDate: true,
      },
    });
    if (sort === 'sla') {
      // One flat read of the applications' stage + dates, grouped here — a
      // nested include over thousands of requirements is several times slower.
      const apps = await prisma.application.findMany({
        where: { requirement: viewWhere },
        select: { requirementId: true, stage: true, createdAt: true, updatedAt: true },
      });
      const byReq = new Map();
      apps.forEach((a) => { if (!byReq.has(a.requirementId)) byReq.set(a.requirementId, []); byReq.get(a.requirementId).push(a); });
      slim.forEach((r) => { r.applications = byReq.get(r.id) || []; });
    }
    const key = sort === 'priority'
      ? (r) => PRIORITY_RANK[r.priority] || 0
      : (r) => -requirementSla(r, r.applications || []).slaRank; // higher = more urgent
    const sign = dir === 'asc' ? 1 : -1;
    const rank = new Map(slim.map((r) => [r.id, key(r)]));
    slim.sort((a, b) => sign * (rank.get(a.id) - rank.get(b.id)) || (b.createdAt - a.createdAt));
    ids = slim.slice(skip, skip + pageSize).map((r) => r.id);
  }

  const found = ids.length
    ? await prisma.requirement.findMany({ where: { id: { in: ids } }, include: LIST_INCLUDE })
    : [];
  const order = new Map(ids.map((id, i) => [id, i]));
  found.sort((a, b) => order.get(a.id) - order.get(b.id));
  const rows = await enrichRows(found, req.user, { activity: true });
  // Save & Post: "Posted on 2/6 sites" + how many sites wait for a person, per row and in the scope.
  let postWait = 0;
  let postedCounts = null;
  if (!isClient(req.user)) {
    const jc = require('../utils/jobConnectors'); // eslint-disable-line global-require
    const postSum = await jc.listSummaries(rows).catch(() => new Map());
    rows.forEach((r) => { const s = postSum.get(r.id); if (s) r.posting = s; });
    // 'Posted on' chips from the publishing engine: one entry per site that has a real row (Posted / Queued / Needs your help / Failed).
    try {
      const po = require('../jobPublish/postedOn'); // eslint-disable-line global-require
      const mine = await po.forRows(rows.map((r) => r.id));
      rows.forEach((r) => { r.postedOn = mine.get(r.id) || []; });
      const access = require('../jobPublish/access'); // eslint-disable-line global-require
      postedCounts = await po.counts(await access.scopedIds(req.user));
    } catch { /* the publishing tables may not exist yet */ }
    // The by-hand posting tasks are for people who may post (not a Recruiter: user, 2026-10-12).
    if (await can(req.user, 'ats', 'requirements', 'Job Posting', 'edit')) postWait = await prisma.requirement.count({ where: { AND: [scopeW, jc.waitingHandWhere()] } }).catch(() => 0);
  }
  const policy = await viewerPolicy(req.user);
  if (require('../utils/scope').medicalShownAs(req.user)) rows.forEach((r) => { if (/^medical$/i.test(r.department || '')) r.department = 'Non IT Medical'; }); // eslint-disable-line global-require
  return res.json({
    rows, total, page, pageSize, pages, sort, dir, view,
    counts: { ...counts, filtered: all, scopeTotal, postWait },
    postedCounts,
    // The screen draws exactly these chips, in this order (role spec §4).
    views: defs.views.map((v) => ({ key: v.key, label: v.label, hint: v.hint })),
    defaultView: defs.defaultView,
    viewRole: policy.role,
    alert: defs.alert ? { ...unassignedLive, unassigned: unassignedLive.needsTl + unassignedLive.needsRecruiter } : null,
    permissions: {
      ...permissions,
      bulk: policy.bulk,
      buttons: policy.buttons,
      commercial: policy.commercial,
      openClient: policy.openClient,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /requirements/picker — the LIGHT job list for every "pick a job" box
// (Add candidate, Add to job, bulk Add to job, filter labels). The unpaged
// GET / above carries every job with its whole pipeline (18 MB, 13-20 s);
// a pick list needs eight fields and a search box.
//   ?q=        title, REQ ID or client name (case-insensitive)
//   ?limit=    default 30, max 100
//   ?ids=a,b   exactly those jobs (any status) — so a job that is already
//              chosen can be named even when it is not in the first 30
//   ?clientId= only that client's jobs
// Default = every job in THIS login's scope that is not Closed, newest first
// (what the two screens used to filter the full list to). Same scope as the
// list: requirementWhere(user).
// ---------------------------------------------------------------------------
router.get('/picker', async (req, res, next) => {
  try {
    const q = req.query;
    const and = [requirementWhere(req.user)];
    const ids = csv(q.ids).slice(0, 100);
    // ?openOn=YYYY-MM-DD - the jobs that were open on that day, closed ones included (the Profile received on day; owner 2026-12-30)
    const openOn = /^\d{4}-\d{2}-\d{2}$/.test(String(q.openOn || '')) ? String(q.openOn) : null;
    if (q.ids !== undefined) and.push({ id: { in: ids.length ? ids : ['__none__'] } });
    else if (openOn) and.push({ createdAt: { lte: new Date(`${openOn}T23:59:59.999+05:30`) } });
    else and.push({ status: { not: 'CLOSED' } });
    if (q.clientId) and.push({ clientId: String(q.clientId) });
    const s = String(q.q || '').trim();
    if (s) and.push({ OR: [{ title: { contains: s } }, { reqCode: { contains: s } }, await OLD_CODES.idTerm(s), await clientSearch.clientRelationTerm(s)] });
    const where = { AND: and };
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
    if (openOn && q.ids === undefined) {
      const OC = require('../utils/reqOpenClose'); // eslint-disable-line global-require
      const scanned = await prisma.requirement.findMany({
        where,
        select: {
          id: true, reqCode: true, title: true, status: true, department: true, internal: true, clientId: true, openings: true, createdAt: true, updatedAt: true,
          client: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      });
      const hist = await OC.historyOf(scanned);
      const open = scanned.filter((r) => OC.wasOpenOn(hist.get(r.id), openOn));
      return res.json({
        rows: open.slice(0, limit).map((r) => ({
          id: r.id, reqCode: r.reqCode, title: r.title, status: r.status, department: r.department, internal: r.internal, clientId: r.clientId, client: r.client ? { id: r.client.id, name: r.client.name } : null, openings: r.openings,
        })),
        total: open.length,
      });
    }
    const [found, total] = await Promise.all([
      prisma.requirement.findMany({
        where,
        select: {
          id: true, reqCode: true, title: true, status: true, department: true, internal: true, clientId: true, openings: true,
          client: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: q.ids !== undefined ? Math.max(limit, ids.length) : limit,
      }),
      prisma.requirement.count({ where }),
    ]);
    return res.json({
      rows: found.map((r) => ({
        id: r.id,
        reqCode: r.reqCode,
        title: r.title,
        status: r.status,
        department: r.department,
        internal: r.internal,
        clientId: r.clientId,
        client: r.client ? { id: r.client.id, name: r.client.name } : null,
        openings: r.openings,
      })),
      total,
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /requirements/attention?limit=5 — "Top requirements" on the Candidates
// page: live jobs with people past their step's time limit, a target date that
// is late or within 3 days, or profiles waiting for review; most urgent first.
// { total, top: [...] } where each top row is the same row GET / returns.
// The ranking is exactly what the page used to compute from the full list
// (components/candidates-v4/CandidatesV4.jsx useAttentionRequirements), but
// only the winners are fully built: the decision is taken from one slim read
// of the scoped live jobs and one flat read of their active applications.
// The ranking (ids + total) is kept per login for up to ATTENTION_MAX_AGE_MS
// and reused only while utils/dataStamp.js is unchanged — any write to a job,
// an application, a follow-up or a person changes the stamp. The rows
// themselves are always built fresh.
// ---------------------------------------------------------------------------
const ATTENTION = new Map();
const ATTENTION_MAX_AGE_MS = 3 * 60 * 1000;
async function attentionRankingUncached(user) {
  const scoped = { AND: [requirementWhere(user), LIVE_WHERE] };
  const [slim, apps] = await Promise.all([
    prisma.requirement.findMany({
      where: scoped,
      select: { id: true, status: true, targetDate: true, closingDate: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.application.findMany({
      where: { requirement: scoped, stage: { notIn: INACTIVE_STAGES } },
      select: { id: true, requirementId: true, stage: true, createdAt: true, updatedAt: true },
    }),
  ]);
  const byReq = new Map();
  apps.forEach((a) => { if (!byReq.has(a.requirementId)) byReq.set(a.requirementId, []); byReq.get(a.requirementId).push(a); });
  const list = [];
  slim.forEach((r) => {
    const mine = byReq.get(r.id) || [];
    const { sla } = requirementSla(r, mine);
    const pendingReview = mine.filter((a) => PENDING_REVIEW_STAGES.includes(a.stage)).length;
    if (Number(sla.overdue) > 0 || sla.state === 'overdue' || sla.state === 'due-soon' || pendingReview > 0) list.push({ id: r.id, sla, pendingReview });
  });
  const rank = ({ sla, pendingReview }) => [
    -(Number(sla.overdue) || 0),
    sla.state === 'overdue' ? 0 : sla.state === 'due-soon' ? 1 : 2,
    -(Number(pendingReview) || 0),
    sla.daysLeft == null ? 1e6 : Number(sla.daysLeft),
  ];
  const sorted = [...list].sort((a, b) => {
    const x = rank(a); const y = rank(b);
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  });
  return { sorted: sorted.map((r) => ({ id: r.id })), total: list.length };
}
async function attentionRanking(user) {
  const DS = require('../utils/dataStamp'); // eslint-disable-line global-require
  const stamp = await DS.dataStamp().catch(() => null);
  const hit = ATTENTION.get(user.id);
  if (stamp && hit && hit.stamp === stamp.all && Date.now() - hit.at < ATTENTION_MAX_AGE_MS) return hit.value;
  const value = await attentionRankingUncached(user);
  if (DS.snapshotCurrent(stamp)) {
    ATTENTION.set(user.id, { at: Date.now(), stamp: stamp.all, value });
    while (ATTENTION.size > 50) ATTENTION.delete(ATTENTION.keys().next().value);
  } else ATTENTION.delete(user.id);
  return value;
}
router.get('/attention', async (req, res, next) => {
  try {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
    const { sorted, total } = await attentionRanking(req.user);
    const topIds = sorted.slice(0, limit).map((r) => r.id);
    const found = topIds.length
      ? await prisma.requirement.findMany({ where: { id: { in: topIds } }, include: LIST_INCLUDE })
      : [];
    const order = new Map(topIds.map((id, i) => [id, i]));
    found.sort((a, b) => order.get(a.id) - order.get(b.id));
    const top = await enrichRows(found, req.user);
    return res.json({ total, top });
  } catch (err) {
    return next(err);
  }
});

// THE MATCH COUNT IS NOT COMPUTED IN THE LIST. See /match-counts below.
//
// The list used to load every candidate and call rankCandidates() once per
// requirement — fine against the demo data's 16 requirements and 24
// candidates (384 comparisons), and fatal against the real data's 2,018 and
// 6,312: TWELVE AND A HALF MILLION skill comparisons on every single request
// for the list. The endpoint stopped answering at all, which is how it was
// found. The screen only ever shows a page of rows, so it asks for the counts
// of the rows it is actually drawing.

// Match counts for a NAMED SET of requirements — the ones on screen.
//
// 25 requirements against 6,312 candidates is ~158,000 comparisons and returns
// in well under a second; the whole list was 12.5 million and never returned.
// The cap is what keeps that true: ask for 200 and you get 200, ask for
// everything and you get told no, rather than quietly bringing the API down
// again.
const MATCH_COUNT_LIMIT = 200;
router.get('/match-counts', async (req, res) => {
  const permissions = await requirementPermissions(req.user, null);
  if (!permissions.matching) return res.json({});

  const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!ids.length) return res.json({});
  if (ids.length > MATCH_COUNT_LIMIT) {
    return res.status(400).json({ error: `Ask for at most ${MATCH_COUNT_LIMIT} requirements at a time.` });
  }

  // Scoped like every other read: ids you may not see return nothing rather
  // than an error, so a guessed id leaks neither a count nor its existence.
  const rows = await prisma.requirement.findMany({
    where: { AND: [requirementWhere(req.user), { id: { in: ids } }] },
  });
  if (!rows.length) return res.json({});

  const candidates = await prisma.candidate.findMany({ select: MATCH_CANDIDATE_SELECT });
  const out = {};
  rows.forEach((r) => { out[r.id] = rankCandidates(candidates, r).length; });
  return res.json(out);
});

// One lookup for every user id named anywhere on the assignment chain.
async function peopleFor(rows) {
  const ids = new Set();
  rows.forEach((r) => {
    [r.tlId, r.stlId].forEach((id) => id && ids.add(id));
    csv(r.recruiterIds).forEach((id) => ids.add(id));
    RT.extrasOf(r.id).forEach((id) => ids.add(id)); // extra team leads
  });
  if (!ids.size) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

// The people who may be put on a requirement — the Assignment picker's source.
//
// It carried NO permission guard, so a CLIENT login received the full internal
// staff directory: every recruiter, TL, STL and BDE in the company, by name.
// It is now held to the same feature that opens the Recruiter & BDE screen —
// an ATS working role — which excludes clients, candidates, accountants and
// HRMS-only employees by construction rather than by a role string.
//
// Scoped: a TL only assigns within the departments they actually cover.
// WHO THIS LOGIN MAY PUT ON A REQUIREMENT — the assignment picker's bench
// (GET /assignable-people) and the bulk Assign Recruiter / Assign TL check
// (POST /bulk), from one where so the two can never disagree.
// The departments a person works in: their ATS department plus any extra
// departments on their login (comma-separated atsScopeDepartments).
function personDepartments(u) {
  return [...new Set([u && u.atsDepartment, ...csv(u && u.atsScopeDepartments)].filter(Boolean))];
}

// A TL WHOSE PARTNER TL HAS LEFT ASSIGNS THAT TEAM TOO (founder 2026-12-01: "usha left ayyindhi kabbati - usha team recruiters ki kuda sirisha
// requirements assign chesey laaga pettu"): the TLs paired on a department (AppSetting tlPartnerGroups, utils/tlPartners.js) - when one of
// them has left (HR record Exited / Relieved / Exit Process, or the login switched off), the other one's bench takes in the leaver's team.
// -> { ids: [recruiter ids], byTl: Map(userId -> { tlId, tlName }) }
async function leftPartnerTeams(userId) {
  const out = { ids: [], byTl: new Map() };
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'tlPartnerGroups' } });
    const groups = row && row.value ? JSON.parse(row.value) : [];
    const partners = [...new Set((Array.isArray(groups) ? groups : []).filter((g) => Array.isArray(g.tls) && g.tls.includes(userId)).flatMap((g) => g.tls).filter((id) => id !== userId))];
    if (!partners.length) return out;
    const tls = await prisma.user.findMany({ where: { id: { in: partners } }, select: { id: true, name: true, status: true, employee: { select: { employmentStatus: true } } } });
    for (const tl of tls.filter((u) => u.status !== 'Active' || (u.employee && LEFT_EMPLOYMENT.includes(u.employee.employmentStatus)))) { // eslint-disable-line no-restricted-syntax
      // eslint-disable-next-line no-await-in-loop
      const team = await teamOfTl(tl.id);
      (team ? team.ids : []).filter((id) => id !== tl.id).forEach((id) => { out.ids.push(id); out.byTl.set(id, { tlId: tl.id, tlName: tl.name }); });
    }
  } catch { /* no pairing: the TL's own bench */ }
  return out;
}

async function assignableWhere(user) {
  const s = scopeOf(user);
  const where = {
    atsAccess: true,
    status: 'Active',
    atsRole: { in: ['RECRUITER', 'TL', 'STL', 'BDE'] },
    // NEVER A TEST LOGIN (the user's rule, 2026-09-29): temporary ZZTEST /
    // example.test users must not be offered as — or accepted as — an
    // assignee. SQLite LIKE is case-insensitive for ASCII.
    NOT: [{ name: { contains: 'zztest' } }, { email: { contains: 'example.test' } }],
  };
  // the BDE team assigns the TL and the recruiter of a job of their clients, whatever department the person is in (2026-10-13)
  if (!s.global && !['bde', 'bdeTl'].includes(JC.kindOf(user))) {
    // THE BDE BENCH IS NOT COMPANY-WIDE EITHER. This used to carry an
    // unconditional `{ atsRole: 'BDE' }` arm on the grounds that a BDE works
    // across desks — true of the ROLE, but not of any particular BDE. The
    // effect was that a Medical TL was offered Nandita Rao and Sanjay Mehta,
    // who between them own Vertex, Nalanda and Orbit and not one Medical
    // client: "medical tl ki BDE endhuku kanipistharu?"
    //
    // A BDE belongs on this list when they actually meet this caller's work —
    // assigned to a client in scope, or already named on a requirement in
    // scope. Both sides are computed from the same utils/scope.js helpers the
    // lists themselves use, so the dropdown cannot offer somebody the caller
    // could not otherwise see.
    const [scopedClients, scopedReqs] = await Promise.all([
      prisma.client.findMany({ where: clientWhere(user), select: { id: true } }),
      prisma.requirement.findMany({ where: requirementWhere(user), select: { bdeId: true } }),
    ]);
    const clientIds = scopedClients.map((c) => c.id);
    const namedBdeIds = [...new Set(scopedReqs.map((r) => r.bdeId).filter(Boolean))];
    const bdeArms = [];
    if (clientIds.length) {
      // atsScopeClients is a COMMA-SEPARATED column, so it is matched with a
      // `contains` per id, the same way atsScopeDepartments is below.
      bdeArms.push({ atsRole: 'BDE', OR: clientIds.map((id) => ({ atsScopeClients: { contains: id } })) });
    }
    if (namedBdeIds.length) bdeArms.push({ atsRole: 'BDE', id: { in: namedBdeIds } });

    // `atsScopeDepartments` is a COMMA-SEPARATED column, so `{ in: [...] }`
    // only ever matched a single-department list. `contains` per department is
    // what actually finds an STL scoped to "Medical,IT".
    const team = [...(s.teamUserIds || []), ...((s.positions && s.positions.holderUserIds) || [])];
    // THE BENCH FOLLOWS THE SCOPE (review #3 §2 access audit): a TL with a
    // team assigns inside THAT team, not the whole department (Section A's TL
    // was offered Section B's TL and recruiters); a Recruiter / BDE / HR — who
    // hold no assign permission — see only themselves and the BDEs they meet.
    // STL / Manager / Asst Manager keep their departments.
    const deptBench = ['STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.atsRole)
      || (s.atsRole === 'TL' && !team.length);
    where.OR = s.departments.length && deptBench
      ? [
        { atsDepartment: { in: s.departments } },
        ...s.departments.map((d) => ({ atsScopeDepartments: { contains: d } })),
        ...bdeArms,
      ]
      : [{ id: s.userId }, ...bdeArms];
    if (team.length && ['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(s.atsRole)) where.OR.push({ id: { in: team } });
    if (['TL', 'STL'].includes(s.atsRole)) {
      const inherited = await leftPartnerTeams(s.userId);
      if (inherited.ids.length) where.OR.push({ id: { in: inherited.ids } });
    }
  }
  return where;
}

// ---------------------------------------------------------------------------
// ASSIGNMENT ACROSS DEPARTMENTS (user, 2026-10-05). Supersedes the
// 2026-10-03 "only the job's own department's TLs" rule:
//   1. "Assigned to" offers the TLs of EVERY department — a Medical job can go
//      to the Manufacturing team when Medical is busy. The job keeps its own
//      department; the TL sees and owns it through tlId (utils/scope.js).
//   2. That TL then gives it to a recruiter of THEIR OWN team — the least busy
//      one first (open jobs + people in process + late items, the same numbers
//      the Recruiter & BDE screen shows).
// ---------------------------------------------------------------------------
const LEFT_EMPLOYMENT = ['Relieved', 'Exited', 'Exit Process'];
// R&D has no ATS (utils/identity.js), so an R&D TL is never offered work.
const isRnD = (d) => /^\s*(r\s*&\s*d|r\s*and\s*d|research)/i.test(String(d || ''));
const NOT_TEST_USER = [{ name: { contains: 'zztest' } }, { email: { contains: 'example.test' } }];
const stillWorking = (u) => !(u.employee && LEFT_EMPLOYMENT.includes(u.employee.employmentStatus));

// May this login see (and pick from) every department's TLs? Whoever may raise
// a job or re-assign one — not a Recruiter / BDE / view-only login.
async function mayPickAnyTl(user) {
  if (scopeOf(user).global) return true;
  // THE BDE DECIDES (founder 2026-11-23): which team lead(s) take a requirement, and how many, is the BDE's / BDE TL's call - they
  // see every team lead and can give one requirement to several (Usha AND Sirisha), not only one at a time.
  if (bdeSide(user)) return true;
  const [create, assign] = await Promise.all([
    can(user, 'ats', 'requirements', 'Create Requirement', 'create'),
    can(user, 'ats', 'requirements', 'Requirement Detail', 'assign'),
  ]);
  return create || assign;
}

// Every active TL (no test login, no leaver), each with their department(s),
// seat and how many open jobs they lead now.
async function allTlBench() {
  const users = await prisma.user.findMany({
    where: { atsAccess: true, status: 'Active', atsRole: 'TL', NOT: NOT_TEST_USER },
    select: {
      id: true, name: true, atsRole: true, atsDepartment: true, atsScopeDepartments: true, team: true,
      employee: { select: { department: true, employmentStatus: true } },
    },
    orderBy: { name: 'asc' },
  });
  // The BDE team lead works clients, not jobs: never offered as a job's team lead.
  const isBdeTl = (u) => require('../utils/bdeDesk').canonicalDepartment(u.atsDepartment || (u.employee && u.employee.department)) === 'BDE'; // eslint-disable-line global-require
  const live = users.filter((u) => stillWorking(u) && !isBdeTl(u) && !isRnD(u.atsDepartment || (u.employee && u.employee.department)));
  const ids = live.map((u) => u.id);
  const [load, seatOf] = ids.length ? await Promise.all([
    prisma.requirement.groupBy({ by: ['tlId'], where: { tlId: { in: ids }, status: { in: REQUIREMENT_LIVE_STATUSES } }, _count: { _all: true } }),
    currentSeatsByUser(ids),
  ]) : [[], new Map()];
  const open = new Map(load.map((x) => [x.tlId, x._count._all]));
  (await RT.extraLoad(ids, REQUIREMENT_LIVE_STATUSES)).forEach((n, id) => open.set(id, (open.get(id) || 0) + n)); // jobs they are an extra TL on
  return live.map((u) => ({
    id: u.id,
    name: u.name,
    atsRole: 'TL',
    atsDepartment: u.atsDepartment || (u.employee && u.employee.department) || null,
    departments: personDepartments(u),
    team: u.team || null,
    seat: seatOf.get(u.id) || null,
    openJobs: open.get(u.id) || 0,
  }));
}

// A TL's own team (user ids) — the same list utils/identity.js puts on the
// TL's login (seats first, then Employee.team / reports). Null when the TL has
// no team configured: their department's recruiters stand in, as everywhere.
async function teamOfTl(tlId) {
  if (!tlId) return null;
  // eslint-disable-next-line global-require
  const ident = await require('../utils/identity').resolveIdentity(tlId).catch(() => null);
  if (!ident) return null;
  if (Array.isArray(ident.atsTeamUserIds) && ident.atsTeamUserIds.length) return { ids: ident.atsTeamUserIds, departments: [] };
  return { ids: [], departments: csv(ident.atsScopeDepartments) };
}
const inTeam = (team, person) => !!team && (team.ids.includes(person.id)
  || (!team.ids.length && personDepartments(person).some((d) => team.departments.includes(d))));

// THE OWN-TEAM RULE (owner 2026-12-31; REQ-0961: Bhavana's Assign recruiter left Koushik's responses on her recruiter Priyanka. "Her own team's recruiters she
// assigns and removes; the Medical team's recruiters only Keerthana"). Where a job names SEVERAL team leads (the shared Medical clients: Keerthana main, Bhavana also
// assigned), a team lead - the role TL - sets only the recruiters of their OWN team on it. The recruiters of another named team lead who are already on it stay
// as they are (and stay main), and a recruiter of that team is not added by this one: only that team lead does. Admin / Super Admin / Manager / STL and the BDE
// team lead are not held to it. null = the rule does not apply (also: a TL with no named team, or a job with no other team lead whose team is named).
// -> { isLocked(id), lockedBy: Map(recruiterId -> tlId) }
async function ownTeamLock(user, r) {
  const s = scopeOf(user);
  if (!r || s.global || s.atsRole !== 'TL' || isBdeTlUser(user)) return null;
  const mine = await teamOfTl(user.id);
  if (!mine || !mine.ids.length) return null;
  const own = new Set([...mine.ids, ...((await leftPartnerTeams(user.id)).ids)]);
  const others = [...new Set([r.tlId, ...RT.tlsOf(r)].filter((id) => id && id !== user.id))];
  const lockedBy = new Map();
  for (const tid of others) { // eslint-disable-line no-restricted-syntax
    // eslint-disable-next-line no-await-in-loop
    const team = await teamOfTl(tid);
    (team ? team.ids : []).forEach((id) => { if (!own.has(id) && !lockedBy.has(id)) lockedBy.set(id, tid); });
  }
  return lockedBy.size ? { isLocked: (id) => lockedBy.has(id), lockedBy } : null;
}
// The recruiter list after the rule: the locked ones already on the job stay (first; their main recruiter stays main), then this team lead's own picks.
// wanted = [main, ...others] as asked. refused = another team lead's recruiters who are not already on the job. -> { all, main, co, refused }
function ownTeamMerge(lock, onBefore, mainBefore, wanted) {
  const keep = onBefore.filter((id) => lock.isLocked(id));
  const refused = wanted.filter((id) => lock.isLocked(id) && !keep.includes(id));
  const mine = wanted.filter((id) => !lock.isLocked(id));
  const all = [...new Set([...keep, ...mine])];
  const main = mainBefore && keep.includes(mainBefore) ? mainBefore : (mine[0] || all[0] || null);
  return { all, main, co: all.filter((id) => id !== main), refused };
}

// THE OTHER MEDICAL DESK'S RECRUITERS ON A SHARED MEDICAL CLIENT (owner 2026-12-30: an Admin gave REQ-0962 of Nova, a Medical job, to Neha of the
// Manufacturing desk and was told "not in its team lead's team", so the job stayed with no recruiter and nobody could add candidates). On the shared
// clients (utils/nonItClients.js) both Medical desks work every job, so a recruiter of either desk fits it, whoever gives it: an Admin / Manager as
// well as the other desk's own team lead. Returns the team lead(s) of those recruiters, to be named beside the job's team lead so it shows on their
// list; [] when none is found; null when somebody is not on a Medical desk (the usual refusal stands).
const MEDICAL_DESKS = ['medical', 'non it medical', 'manufacturing'];
async function otherDeskTls(people, tlTeam) {
  const onDesk = (p) => personDepartments(p).some((d) => MEDICAL_DESKS.includes(String(d).toLowerCase()));
  if (!people.length || !people.every(onDesk)) return null;
  const tls = (await allTlBench()).filter((t) => (t.departments || []).some((d) => MEDICAL_DESKS.includes(String(d).toLowerCase())));
  const out = [];
  for (const p of people) {
    let own = null;
    // the team lead whose team names this person first; a team lead with no named team stands in for their department
    // eslint-disable-next-line no-restricted-syntax
    for (const pass of [1, 2]) {
      // eslint-disable-next-line no-restricted-syntax
      for (const t of tls) {
        if (own) break;
        // eslint-disable-next-line no-await-in-loop
        const team = await tlTeam(t.id);
        if (team && (pass === 1 ? team.ids.includes(p.id) : inTeam(team, p))) own = t;
      }
    }
    if (own && !out.some((t) => t.id === own.id)) out.push({ id: own.id, name: own.name });
  }
  return out;
}

// THE RECRUITERS THIS LOGIN MAY GIVE A JOB TO, least busy first.
//   TL                 their own team (whatever the job's department)
//   Admin / Manager…   everyone on their bench, grouped by team; with
//                      ?tlId= the job's TL's team comes first
// Workload = the Recruiter & BDE screen's own numbers for this login
// (utils/teamWorkload.js): Open Requirements, Active Candidates, and Late
// (their next actions past due — "Who has pending work").
async function recruiterBench(user, { tlId = null, department = null } = {}) {
  const s = scopeOf(user);
  // The BDE TL leads the client managers: she has no recruiters under her, so there is nobody to offer
  // (user, 2026-10-12: a recruiter never appears under a BDE TL).
  if (isBdeTlUser(user)) return { mode: 'team', groups: [{ key: 'mine', label: 'Your team', people: [] }] };
  const users = await prisma.user.findMany({
    where: { AND: [await assignableWhere(user), { atsRole: 'RECRUITER' }] },
    select: {
      id: true, name: true, atsDepartment: true, atsScopeDepartments: true,
      employee: { select: { department: true, employmentStatus: true } },
    },
    orderBy: { name: 'asc' },
  });
  const live = users.filter(stillWorking);
  // eslint-disable-next-line global-require
  const TW = require('../utils/teamWorkload');
  const [work, pending, seatOf] = await Promise.all([
    TW.teamWorkloadRows(user, { includeLeft: false }).catch(() => ({ rows: [] })),
    TW.pendingActionRows(user).catch(() => ({ rows: [] })),
    currentSeatsByUser(live.map((u) => u.id)),
  ]);
  const rowOf = new Map((work.rows || []).map((r) => [r.id, r]));
  const late = new Map();
  (pending.rows || []).forEach((a) => {
    if (a.ownerUserId && a.dueStatus === 'overdue') late.set(a.ownerUserId, (late.get(a.ownerUserId) || 0) + 1);
  });
  const people = live.map((u) => {
    const w = rowOf.get(u.id);
    const c = (w && w.counts) || {};
    const openJobs = c.openRequirements || 0;
    const inProcess = c.activeCandidates || 0;
    const lateItems = late.get(u.id) || 0;
    return {
      id: u.id,
      name: u.name,
      atsRole: 'RECRUITER',
      atsDepartment: u.atsDepartment || (u.employee && u.employee.department) || null,
      departments: personDepartments(u),
      seat: seatOf.get(u.id) || null,
      tlName: (w && w.tl) || null,
      tlUserId: (w && w.tlUserId) || null,
      section: (w && w.section) || null,
      openJobs,
      inProcess,
      late: lateItems,
      load: openJobs + inProcess + lateItems,
    };
  });
  const byLoad = (a, b) => (a.load - b.load) || (a.late - b.late) || a.name.localeCompare(b.name);
  // "Least busy" on the top one — unless everyone is equally busy.
  const tag = (list) => {
    const sorted = list.sort(byLoad);
    const even = sorted.every((p) => p.load === sorted[0].load);
    return sorted.map((p, i) => ({ ...p, leastBusy: i === 0 && sorted.length > 1 && !even }));
  };

  // A TL: one list — their own team (and, under its own heading, the team of a partner TL who has left: leftPartnerTeams).
  if (s.atsRole === 'TL' && !s.global) {
    const inherited = await leftPartnerTeams(s.userId);
    const theirs = people.filter((p) => inherited.byTl.has(p.id));
    const mine = people.filter((p) => !inherited.byTl.has(p.id));
    const groups = [{ key: 'mine', label: 'Your team', people: tag(mine) }];
    const byTl = new Map();
    theirs.forEach((p) => { const t = inherited.byTl.get(p.id); if (!byTl.has(t.tlId)) byTl.set(t.tlId, { key: `left-${t.tlId}`, label: `${t.tlName}'s team (TL has left)`, people: [] }); byTl.get(t.tlId).people.push(p); });
    byTl.forEach((g) => groups.push({ ...g, people: tag(g.people) }));
    return { mode: 'team', groups };
  }
  // Everyone else: by team (the recruiter's TL), the job's TL's team first.
  const lead = tlId ? await teamOfTl(tlId) : null;
  const leadName = tlId ? ((await prisma.user.findUnique({ where: { id: tlId }, select: { name: true } }).catch(() => null)) || {}).name : null;
  const groups = new Map();
  people.forEach((p) => {
    const mine = lead && inTeam(lead, p);
    const key = mine ? 'lead' : (p.tlUserId || p.section || p.atsDepartment || 'none');
    const label = mine ? `${leadName || 'This TL'}'s team`
      : (p.tlName ? `${p.tlName}'s team` : (p.section || p.atsDepartment || 'No team'));
    if (!groups.has(key)) groups.set(key, { key, label, people: [] });
    groups.get(key).people.push(p);
  });
  const list = [...groups.values()].map((g) => ({ ...g, people: tag(g.people) }));
  // The job's TL's team first; then (no TL yet) the teams of the job's department.
  const ofDept = (g) => !!department && g.people.some((p) => p.departments.includes(department));
  list.sort((a, b) => (b.key === 'lead') - (a.key === 'lead') || ofDept(b) - ofDept(a) || a.label.localeCompare(b.label));
  return { mode: 'all', groups: list };
}

router.get('/assignable-people', requirePerm('ats', 'recruiterbde', 'Team View', 'view'), async (req, res) => {
  // ?tls=all — every department's TLs for "Assigned to" (user, 2026-10-05).
  // A login that may not raise or re-assign a job gets the plain bench below.
  if (req.query.tls === 'all' && await mayPickAnyTl(req.user)) {
    return res.json({ tls: await allTlBench() });
  }
  // ?recruiters=1[&tlId=] — the recruiter picker, least busy first.
  if (req.query.recruiters) {
    return res.json(await recruiterBench(req.user, { tlId: req.query.tlId ? String(req.query.tlId) : null, department: req.query.department ? String(req.query.department) : null }));
  }
  const where = await assignableWhere(req.user);
  const users = await prisma.user.findMany({
    where,
    select: { id: true, name: true, atsRole: true, atsDepartment: true, atsScopeDepartments: true, team: true },
    orderBy: { name: 'asc' },
  });
  // Each person's CURRENT seat, so picking a recruiter can fill in their seat.
  const seatOf = await currentSeatsByUser(users.map((u) => u.id));
  // A BDE is shown with the position they hold: "Vasavi V · BDE MED" (user, 2026-10-09).
  const bdeDir = users.some((u) => u.atsRole === 'BDE') ? await bdeDirectory() : null;
  const shaped = users.map(({ atsScopeDepartments, ...u }) => ({
    ...u, departments: personDepartments({ atsDepartment: u.atsDepartment, atsScopeDepartments }), seat: seatOf.get(u.id) || null,
    ...(bdeDir && u.atsRole === 'BDE' ? { bdeLabel: bdeDir.pickerLabelFor(u.name) } : {}),
  }));
  if (req.query.forJobs === undefined) return res.json(shaped);

  // ?forJobs=id1,id2… (bulk Assign — FILTER RULE): the selected jobs'
  // departments with counts, and only the people of those departments, each
  // with how many open jobs they already hold. Jobs outside the caller's area
  // are ignored.
  const jobIds = String(req.query.forJobs || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, BULK_LIMIT * 5);
  const jobs = jobIds.length ? await prisma.requirement.findMany({
    where: { AND: [requirementWhere(req.user), { id: { in: jobIds } }] },
    select: { id: true, department: true },
  }) : [];
  const deptCount = new Map();
  jobs.forEach((j) => { RD.departmentsOf(j).forEach((d) => { deptCount.set(d, (deptCount.get(d) || 0) + 1); }); if (!j.department) deptCount.set('', (deptCount.get('') || 0) + 1); });
  const deptList = () => [...deptCount.entries()].map(([name, count]) => ({ name: name || null, count })).sort((a, b) => b.count - a.count);
  // &kind=assign-tl (user, 2026-10-05): every department's TLs — the jobs'
  // own department(s) first on the screen. &kind=assign-recruiter: the
  // recruiter picker (least busy first); the jobs' TL leads when they share one.
  if (req.query.kind === 'assign-tl' && await mayPickAnyTl(req.user)) {
    return res.json({
      departments: deptList(),
      jobs: jobs.map((j) => ({ id: j.id, department: j.department || null })),
      people: await allTlBench(),
      anyDepartment: true,
    });
  }
  if (req.query.kind === 'assign-recruiter') {
    const withTl = jobs.length ? await prisma.requirement.findMany({ where: { id: { in: jobs.map((j) => j.id) } }, select: { tlId: true } }) : [];
    const tlIds = [...new Set(withTl.map((j) => j.tlId).filter(Boolean))];
    const oneDept = [...deptCount.keys()].filter(Boolean);
    const bench = await recruiterBench(req.user, { tlId: tlIds.length === 1 ? tlIds[0] : null, department: oneDept.length === 1 ? oneDept[0] : null });
    return res.json({
      departments: deptList(),
      jobs: jobs.map((j) => ({ id: j.id, department: j.department || null })),
      ...bench,
      people: bench.groups.flatMap((g) => g.people.map((p) => ({ ...p, group: g.label }))),
      anyDepartment: true,
    });
  }
  const named = [...deptCount.keys()].filter(Boolean);
  const people = shaped.filter((p) => !named.length || p.departments.some((d) => named.includes(d)));
  const ids = people.map((p) => p.id);
  const [recLoad, tlLoad] = ids.length ? await Promise.all([
    prisma.requirement.groupBy({ by: ['recruiterId'], where: { recruiterId: { in: ids }, status: { in: REQUIREMENT_LIVE_STATUSES } }, _count: { _all: true } }),
    prisma.requirement.groupBy({ by: ['tlId'], where: { tlId: { in: ids }, status: { in: REQUIREMENT_LIVE_STATUSES } }, _count: { _all: true } }),
  ]) : [[], []];
  const recOpen = new Map(recLoad.map((x) => [x.recruiterId, x._count._all]));
  const tlOpen = new Map(tlLoad.map((x) => [x.tlId, x._count._all]));
  (await RT.extraLoad(ids, REQUIREMENT_LIVE_STATUSES)).forEach((n, id) => tlOpen.set(id, (tlOpen.get(id) || 0) + n));
  return res.json({
    departments: [...deptCount.entries()].map(([name, count]) => ({ name: name || null, count })).sort((a, b) => b.count - a.count),
    jobs: jobs.map((j) => ({ id: j.id, department: j.department || null })),
    people: people.map((p) => ({ ...p, openJobs: (p.atsRole === 'TL' ? tlOpen.get(p.id) : recOpen.get(p.id)) || 0 })),
  });
});

// ---------------------------------------------------------------------------
// POST /requirements/bulk — the "N selected" bar (ATS review #2 §21).
//   { action: 'assign-recruiter', ids: [...], userId }   Requirement Detail / assign
//   { action: 'assign-tl',        ids: [...], userId }   Requirement Detail / assign
//   { action: 'priority',         ids: [...], priority } Requirement Detail / approve
// (Export is the ordinary export — POST /ats-io/export/requirements with the
// selected ids — which checks the export permission and scope itself.)
//
// NO SECOND RULE SET. The permission is checked once up front (a login that
// may not do this at all — a Recruiter, a view-only Manager — is refused with
// 403, not handed N failures), then EVERY ROW on its own against the same
// rules as the single-record endpoints: in the caller's scope (router.param's
// check), and — like POST /:id/assign — named on the record's chain, global,
// or an unclaimed requirement. The person assigned must be on the caller's own
// assignment bench (assignableWhere). One row's refusal never blocks the
// others and never passes silently: every row is reported.
// ---------------------------------------------------------------------------
const BULK_LIMIT = 200;
const BULK_ACTIONS = { 'assign-recruiter': 'assign', 'assign-tl': 'assign', priority: 'approve' };
router.post('/bulk', async (req, res, next) => {
  try {
    const user = req.user;
    const b = req.body || {};
    const action = String(b.action || '');
    const perm = BULK_ACTIONS[action];
    if (!perm) return res.status(400).json({ error: 'action must be assign-recruiter, assign-tl or priority' });
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String).filter(Boolean))];
    if (!ids.length) return res.status(400).json({ error: 'Select at least one requirement.' });
    if (ids.length > BULK_LIMIT) return res.status(400).json({ error: `At most ${BULK_LIMIT} requirements per request.` });
    if (isClient(user) || !(await can(user, 'ats', 'requirements', 'Requirement Detail', perm))) {
      const what = perm === 'assign' ? 'Assigning requirements' : 'Changing requirement priority';
      return res.status(403).json({ error: `${what} isn't included in your role's permissions.` });
    }
    if (action === 'assign-recruiter' && bdeSide(user)) return res.status(403).json({ error: 'The team lead gives a requirement to recruiters. Assign a team lead instead.' });

    let target = null;
    let targets = null; // several recruiters at once
    let tlTargets = null; // several team leads at once (first = main) — 2026-10-14
    let priority = null;
    if (action === 'priority') {
      priority = String(b.priority || '') === 'Critical' ? 'Urgent' : String(b.priority || '');
      if (!PRIORITY_VALUES.includes(priority)) return res.status(400).json({ error: 'Choose a priority: Critical, High, Medium or Low.' });
    } else {
      const wantRole = action === 'assign-tl' ? 'TL' : 'RECRUITER';
      // A TL may come from ANY department (user, 2026-10-05) — any active TL
      // for a login that may raise / re-assign jobs.
      const anyTl = wantRole === 'TL' && b.userId && await mayPickAnyTl(user)
        ? (await allTlBench()).find((t) => t.id === String(b.userId)) : null;
      target = anyTl || (b.userId ? await prisma.user.findFirst({
        where: { AND: [await assignableWhere(user), { id: String(b.userId) }, { atsRole: wantRole }] },
        select: {
          id: true, name: true, atsDepartment: true, atsScopeDepartments: true,
          employee: { select: { employmentStatus: true } },
        },
      }) : null);
      if (target && !anyTl && !stillWorking(target)) target = null;
      // SEVERAL RECRUITERS AT ONCE (2026-10-13): userIds = the whole recruiter team for the ticked jobs (first = primary).
      if (action === 'assign-recruiter' && Array.isArray(b.userIds) && b.userIds.length > 1) {
        const want = [...new Set(b.userIds.map(String).filter(Boolean))].slice(0, 12);
        const people = await prisma.user.findMany({
          where: { AND: [await assignableWhere(user), { id: { in: want } }, { atsRole: 'RECRUITER' }] },
          select: {
            id: true, name: true, atsDepartment: true, atsScopeDepartments: true,
            employee: { select: { employmentStatus: true } },
          },
        });
        const okPeople = want.map((id) => people.find((p) => p.id === id)).filter((p) => p && stillWorking(p));
        if (okPeople.length !== want.length) return res.status(400).json({ error: 'One of the recruiters is not on your assignment list. Pick again.' });
        targets = okPeople;
        target = okPeople[0];
      }
      // SEVERAL TEAM LEADS AT ONCE (2026-10-14): userIds = the whole TL team for the ticked jobs (first = main).
      if (action === 'assign-tl' && Array.isArray(b.userIds) && b.userIds.length) {
        const want = [...new Set(b.userIds.map(String).filter(Boolean))];
        if (want.length > RT.MAX_TLS) return res.status(400).json({ error: `A requirement can have at most ${RT.MAX_TLS} team leads.` });
        const bench = (await mayPickAnyTl(user)) ? await allTlBench() : [];
        const okTls = want.map((id) => bench.find((t) => t.id === id)).filter(Boolean);
        if (okTls.length !== want.length) return res.status(400).json({ error: 'One of the team leads is not on your list (left, or not a team lead). Pick again.' });
        tlTargets = okTls;
        target = okTls[0];
      }
      if (!target) {
        return res.status(400).json({
          error: `Choose an active ${wantRole === 'TL' ? 'TL' : 'recruiter'} from your own team — that person is not on your assignment list.`,
        });
      }
    }

    const s = scopeOf(user);
    const scopeW = requirementWhere(user);
    const found = await prisma.requirement.findMany({ where: { id: { in: ids } } });
    const byId = new Map(found.map((r) => [r.id, r]));
    const results = [];
    // USER RULE 2026-10-05 (supersedes the 2026-10-03 same-department check):
    // a TL from any department may take a job. A recruiter fits a job of
    // their own department, or any job whose TL's team they are in.
    const targetDepts = target ? personDepartments(target) : [];
    const teams = new Map();
    const tlTeam = async (tlId) => {
      if (!teams.has(tlId)) teams.set(tlId, await teamOfTl(tlId));
      return teams.get(tlId);
    };
    // A JOB CAN NAME SEVERAL TEAM LEADS (utils/reqTeamLeads.js: the main one + "also assigned"; owner 2026-12-30, REQ-0962: Keerthana main, Bhavana also
    // assigned, and Bhavana's recruiter Neha was refused "not in its team lead's team"). A recruiter fits when they are in the team of ANY of them.
    const inAnyTlTeam = async (tlIds, person) => {
      for (const tid of tlIds) { // eslint-disable-line no-restricted-syntax
        // eslint-disable-next-line no-await-in-loop
        if (inTeam(await tlTeam(tid), person)) return true;
      }
      return false;
    };
    const undoRows = [];
    for (const id of ids) {
      const r = byId.get(id);
      const base = { id, reqCode: r ? r.reqCode : null, title: r ? r.title : null };
      if (!r) { results.push({ ...base, ok: false, error: 'Requirement not found' }); continue; }
      if (!matches(r, scopeW)) { results.push({ ...base, ok: false, error: 'Outside your access' }); continue; }
      if (action === 'assign-tl' && r.internal) { results.push({ ...base, ok: false, error: INTERNAL_NO_TL }); continue; }
      const unclaimed = !r.tlId && !r.recruiterId && !r.recruiterIds;
      const owned = s.global || isAssignedTo(user, r) || (perm === 'assign' && unclaimed) || (action === 'assign-tl' && bdeSide(user) && !r.internal);
      // the shared Medical clients (founder 2026-12-04): the other desk's TL gives the job to their own recruiters (crossDesk below)
      const viaShared = !owned && action === 'assign-recruiter' && sharedDeskTl(user, r);
      if (!owned && !viaShared) {
        results.push({ ...base, ok: false, error: 'You can view this requirement, but it is not assigned to you — ask its TL or an Admin.' });
        continue;
      }

      if (action === 'priority') {
        if (r.priority === priority) { results.push({ ...base, ok: false, skipped: true, error: `Already ${priority === 'Urgent' ? 'Critical' : priority}` }); continue; }
        // eslint-disable-next-line no-await-in-loop
        const updated = await prisma.requirement.update({ where: { id: r.id }, data: { priority } });
        // eslint-disable-next-line no-await-in-loop
        await logFieldChanges({
          userId: user.id, actorName: user.name, entity: 'Requirement', entityId: r.id, action: 'Requirement field changed',
          changes: [{ field: 'priority', label: FIELD_LABELS.priority, from: r.priority, to: priority }],
          approvalStatus: null, reason: b.reason || 'Bulk change',
        });
        // eslint-disable-next-line no-await-in-loop
        await pushToPortal(updated, { user, trigger: 'edit' });
        results.push({ ...base, ok: true, from: r.priority, to: priority });
        continue;
      }

      const field = action === 'assign-tl' ? 'tlId' : 'recruiterId';
      const teamIds = targets ? targets.map((t) => t.id) : null;
      // The job's TL — or, when none is named, its department's one default TL.
      // TeamLink's own opening is HR's: no team lead and no team-lead rule about who may be its recruiter (owner 2026-12-30).
      const eff = r.internal ? null : (r.tlId ? { id: r.tlId } : defaultTl.defaultFor(r.department));
      const wantTlExtras = action === 'assign-tl' ? (tlTargets ? tlTargets.slice(1).map((t) => t.id) : []) : null;
      if (action === 'assign-tl' && r.tlId === target.id && RT.extrasOf(r.id).join(',') === wantTlExtras.join(',')) { results.push({ ...base, ok: false, skipped: true, error: `Already with ${tlTargets ? tlTargets.map((t) => t.name).join(', ') : target.name}` }); continue; }
      if (action === 'assign-tl' ? false : teamIds ? (r.recruiterId === teamIds[0] && csv(r.recruiterIds).join(',') === teamIds.slice(1).join(',')) : r[field] === target.id) { results.push({ ...base, ok: false, skipped: true, error: `Already with ${target.name}` }); continue; }
      // THE SHARED MEDICAL CLIENTS (founder 2026-12-04, utils/nonItClients.js: both Medical teams work them, "but both teams were different"): the
      // OTHER desk's team lead (Bhavana on Keerthana's job, or the other way round) gives the job to THEIR OWN recruiters - added beside the
      // recruiter already on it (never in place of them), the team lead named on the job as an extra team lead, and no candidate changes hands.
      let crossDesk = false;
      let deskTls = null; // the other Medical desk's team lead(s), when someone else (an Admin / Manager) gives the job to that desk's recruiters
      if (action === 'assign-recruiter' && r.clientId && s.atsRole === 'TL' && (viaShared || (r.tlId !== user.id && require('../utils/nonItClients').idsSync().has(r.clientId)))) { // eslint-disable-line global-require
        // eslint-disable-next-line no-await-in-loop
        const mine = await tlTeam(user.id);
        crossDesk = (targets || [target]).every((t) => inTeam(mine, t));
      }
      if (viaShared && !crossDesk) { results.push({ ...base, ok: false, error: 'This job is with another team lead. You can add only your own team\'s recruiters to it.' }); continue; }
      const jobTlIds = [...new Set([eff && eff.id, ...RT.tlsOf(r)].filter(Boolean))]; // the main team lead (or the department's default) and the ones also assigned
      // eslint-disable-next-line no-await-in-loop
      let misfit = action === 'assign-recruiter' && !r.internal && !crossDesk && r.department && !targetDepts.includes(r.department) && !(eff && inTeam(await tlTeam(eff.id), target));
      if (misfit && r.clientId && require('../utils/nonItClients').idsSync().has(r.clientId)) { // eslint-disable-line global-require
        // eslint-disable-next-line no-await-in-loop
        deskTls = await otherDeskTls(targets || [target], tlTeam);
        if (deskTls) { crossDesk = true; misfit = false; } // added beside the recruiter already on it, as the other desk's own team lead does it
      }
      // ANOTHER TEAM LEAD NAMED ON THE JOB GIVES IT TO HER OWN RECRUITERS (owner 2026-12-30, REQ-0961: Keerthana main, Bhavana also assigned; Bhavana gave
      // Priyanka, Keerthana's recruiter Koushik was replaced and his Selected candidate went to Priyanka). A recruiter who is not of the job's department and
      // not in the main team lead's team, but is in the team of another team lead on the job, is added BESIDE the recruiter already on it - nobody is taken
      // off and no candidate changes hands - the same as the shared Medical clients. What fitted before keeps its behaviour.
      let beside = false;
      if (misfit && r.tlId && jobTlIds.length > 1) {
        const otherTlIds = jobTlIds.filter((x) => x !== r.tlId);
        let every = true;
        for (const t of (targets || [target])) { // eslint-disable-line no-restricted-syntax
          // eslint-disable-next-line no-await-in-loop
          const own = personDepartments(t).includes(r.department) || inTeam(await tlTeam(r.tlId), t); // fits the main team lead anyway
          // eslint-disable-next-line no-await-in-loop
          if (!own && !(await inAnyTlTeam(otherTlIds, t))) { every = false; break; }
        }
        if (every) { crossDesk = true; beside = true; misfit = false; }
      }
      if (misfit) {
        results.push({
          ...base,
          ok: false,
          error: eff
            ? (jobTlIds.length > 1
              ? `This requirement is in ${r.department}, and ${target.name} is not in the team of any of its team leads. Pick someone from one of those teams, or add their team lead to the job first.`
              : `This requirement is in ${r.department}, and ${target.name} is not in its team lead's team. Pick someone from that team, or change the team lead first.`)
            : `This requirement is in ${r.department} and has no team lead yet. Pick its team lead first, or a ${r.department} recruiter.`,
        });
        continue;
      }
      // THE OWN-TEAM RULE (owner 2026-12-31, ownTeamLock above): on a job that names several team leads this team lead sets only their OWN team's recruiters - the
      // other team lead's recruiters already on it stay (and stay main), nobody's candidates move (the crossDesk path below), and the other team's recruiters are not added.
      let ownSet = null;
      if (action === 'assign-recruiter' && r.tlId) {
        // eslint-disable-next-line no-await-in-loop
        const lock = await ownTeamLock(user, r);
        if (lock) {
          const onNow = [r.recruiterId, ...csv(r.recruiterIds)].filter(Boolean);
          const merged = ownTeamMerge(lock, onNow, r.recruiterId, (targets || [target]).map((t) => t.id));
          if (merged.refused.length) {
            const names = (targets || [target]).filter((t) => merged.refused.includes(t.id)).map((t) => t.name).join(', ');
            results.push({ ...base, ok: false, error: `${names} ${merged.refused.length === 1 ? 'is' : 'are'} in another team lead's team. Only that team lead adds them to this job.` });
            continue;
          }
          if (onNow.some((id) => lock.isLocked(id))) {
            if (merged.main === (r.recruiterId || null) && merged.co.join(',') === csv(r.recruiterIds).join(',')) { results.push({ ...base, ok: false, skipped: true, error: `Already with ${(targets || [target]).map((t) => t.name).join(', ')}` }); continue; }
            ownSet = merged;
            crossDesk = true;
          }
        }
      }
      const data = { [field]: target.id };
      if (teamIds && action !== 'assign-tl') data.recruiterIds = teamIds.slice(1).join(',') || null;
      if (ownSet) { data.recruiterId = ownSet.main; data.recruiterIds = ownSet.co.join(',') || null; } else if (crossDesk) {
        // beside the recruiters already on it: the main one stays (a job with none takes this desk's first pick as its main recruiter)
        const picks = teamIds || [target.id];
        const on = [r.recruiterId, ...csv(r.recruiterIds)].filter(Boolean);
        if (r.recruiterId) { delete data.recruiterId; data.recruiterIds = [...new Set([...csv(r.recruiterIds), ...picks.filter((id) => !on.includes(id))])].join(',') || null; }
        else { data.recruiterId = picks[0]; data.recruiterIds = [...new Set([...csv(r.recruiterIds), ...picks.slice(1)])].join(',') || null; }
      }
      if (action === 'assign-tl') data.tl = target.name;
      else {
        // eslint-disable-next-line no-await-in-loop
        const seat = crossDesk ? null : await seatOfRecruiter(target.id); // a shared job keeps its own seat
        if (seat) { data.positionId = seat.id; data.positionCode = seat.code; }
        if (r.status === 'OPEN') data.status = 'RECRUITER_ASSIGNED';
        // The department's one default TL is written onto the job with its recruiter.
        // a shared Medical client's job with no team lead yet: the team lead giving it to her recruiters becomes its team lead (founder 2026-12-07:
        // Bhavana was told "not in its team lead's team" on such a job)
        const lead = crossDesk && !r.tlId ? (deskTls ? (eff || deskTls[0]) : { id: user.id, name: user.name }) : eff;
        if (!r.tlId && lead) { data.tlId = lead.id; data.tl = lead.name; }
      }
      // eslint-disable-next-line no-await-in-loop
      const updated = await prisma.requirement.update({ where: { id: r.id }, data });
      // the same hand-over as the single assign (founder 2026-10-26 own-candidates rule)
      if (action !== 'assign-tl') {
        const onIt = [updated.recruiterId, ...csv(updated.recruiterIds)].filter(Boolean);
        // eslint-disable-next-line no-await-in-loop, global-require
        // a handover, recorded per candidate; a Joined / Hired candidate stays with who placed them (utils/handover.js, 2026-11-10)
        void onIt;
        // a shared Medical client's job given by the other desk: nobody's candidates move (each team keeps its own)
        if (!crossDesk) await require('../utils/handover').toDefaultOwner(updated, { id: user.id, name: user.name }).catch(() => null);
        // the other desk's team lead is named on the job beside its own team lead, so it stays on their team's list
        // eslint-disable-next-line no-await-in-loop
        if (crossDesk && !beside && updated.tlId) {
          const have = RT.extrasOf(r.id);
          const add = (deskTls ? deskTls.map((t) => t.id) : [user.id]).filter((id) => id && id !== updated.tlId && !have.includes(id));
          // eslint-disable-next-line no-await-in-loop
          if (add.length) await RT.setExtras(r.id, updated.tlId, [...have, ...add]);
        }
      }
      // eslint-disable-next-line no-await-in-loop
      if (action === 'assign-tl') await RT.setExtras(r.id, target.id, wantTlExtras); // assigning TLs REPLACES the team (several = main + also assigned)
      // What Undo puts back (routes/jobLifecycleRoutes.js, 24 h).
      undoRows.push({
        id: r.id,
        prev: Object.fromEntries(Object.keys(data).map((k) => [k, r[k] ?? null])),
        next: Object.fromEntries(Object.keys(data).map((k) => [k, updated[k] ?? null])),
      });
      // eslint-disable-next-line no-await-in-loop
      await logAudit({
        userId: user.id,
        actorName: user.name,
        action: 'Requirement assignment changed',
        entity: 'Requirement',
        entityId: r.id,
        fromValue: [r.tlId, r.recruiterId, r.bdeId].filter(Boolean).join(' / ') || 'unassigned',
        toValue: [updated.tlId, updated.recruiterId, updated.bdeId].filter(Boolean).join(' / ') || 'unassigned',
        reason: `Bulk ${action === 'assign-tl' ? 'Assign TL' : 'Assign Recruiter'}: ${(tlTargets || targets) ? (tlTargets || targets).map((t) => t.name).join(', ') : target.name}`,
      });
      // eslint-disable-next-line no-await-in-loop
      await notifyAssignment(updated, user.id);
      // eslint-disable-next-line no-await-in-loop
      await pushToPortal(updated, { user, trigger: 'status', prevStatus: r.status });
      results.push({
        ...base, ok: true, to: (tlTargets || targets) ? (tlTargets || targets).map((t) => t.name).join(', ') : target.name, ...(beside && r.recruiterId ? { addedBeside: true } : {}), ...(ownSet ? { ownTeamSet: true } : {}),
      });
    }
    const undoId = undoRows.length
      ? await require('./jobLifecycleRoutes').recordUndo({ undoId: b.undoId ? String(b.undoId) : null, user, action, targetName: targets ? targets.map((t) => t.name).join(', ') : target.name, rows: undoRows }) // eslint-disable-line global-require
      : (b.undoId || null);
    return res.json({
      action,
      results,
      undoId,
      targetName: targets ? targets.map((t) => t.name).join(', ') : (target ? target.name : null),
      done: results.filter((x) => x.ok).length,
      skipped: results.filter((x) => x.skipped).length,
      failed: results.filter((x) => !x.ok && !x.skipped).length,
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /requirements/summary — the cards and charts above the Jobs table (ATS
// layout v3). Same query string as the list (every filter, the caller's
// scope); the chip (?view=) is NOT applied, so the cards that open a chip
// (Needs a TL, Needs a recruiter, Open) count the whole filtered set. Every
// number is a prisma.count over the SAME where the list it opens uses, so a
// card and its list cannot disagree. Client NAMES only — no client record.
// ---------------------------------------------------------------------------
router.get('/summary', async (req, res, next) => {
  try {
    const q = { ...req.query };
    ['page', 'pageSize', 'sort', 'dir', 'view', 'rview', 'life'].forEach((k) => { delete q[k]; });
    const fake = { user: req.user, query: q };
    const base = await listWhere(fake);
    const lateWhere = await listWhere({ user: req.user, query: { ...q, deadline: 'overdue' } });
    const defs = roleViewDefs(req.user, q);
    const keys = defs.views.map((v) => v.key);
    const role = defs.role;
    const within = (arm) => ({ AND: [base, arm] });
    const count = (w) => prisma.requirement.count({ where: w });
    const chainKeys = reqDisplay.DISPLAY_STATUSES.map((s) => s.key);
    const [total, open, needsTl, needsRec, late, waiting, hold, chainCounts, byDept, byClient] = await Promise.all([
      count(base),
      count(within(OPEN_WHERE)),
      keys.includes('needstl') ? count(within({ AND: [NEEDS_TL_WHERE, LIVE_WHERE] })) : null,
      keys.includes('unassigned') ? count(within({ AND: [NEEDS_RECRUITER_WHERE, LIVE_WHERE] })) : null,
      count(lateWhere),
      ['admin', 'mgmt', 'bde'].includes(role) || isBdeTlUser(req.user) ? count(within(AGREEMENT_PENDING_WHERE)) : null,
      Promise.resolve(0), // On hold is no longer a state people see (2026-10-13)
      Promise.all(chainKeys.map((k) => count(within(reqDisplay.DISPLAY_WHERE[k])))),
      prisma.requirement.groupBy({ by: ['department'], where: within(OPEN_WHERE), _count: { _all: true } }),
      prisma.requirement.groupBy({ by: ['clientId'], where: within(OPEN_WHERE), _count: { _all: true } }),
    ]);
    const RL = require('../utils/reqLife'); // eslint-disable-line global-require
    // filled / idle: open requirements that look finished (RL.loadReview); a failure there never stops the other cards
    const reviewCount = (k) => RL.where(k).then((w) => count(within(w))).catch(() => null);
    const [onHold, reopened, reopenedOpen, filled, idle] = await Promise.all([count(within(await RL.where('hold'))), count(within(await RL.where('reopened'))), count(within({ AND: [await RL.where('reopened'), OPEN_WHERE] })), reviewCount('filled'), reviewCount('idle')]);
    const topClients = byClient.sort((a, b) => b._count._all - a._count._all).slice(0, 8);
    const names = topClients.length
      ? new Map((await prisma.client.findMany({ where: { id: { in: topClients.map((c) => c.clientId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
      : new Map();
    return res.json({
      role,
      total,
      cards: {
        open, needsTl, needsRecruiter: needsRec, late, waitingAgreement: waiting,
        closed: total - open, onHold, reopened, reopenedOpen, filled, idle,
      },
      chain: reqDisplay.DISPLAY_STATUSES.map((s, i) => ({
        key: s.key, label: s.label, tone: s.tone, hint: s.hint, count: chainCounts[i],
      })),
      byDepartment: byDept
        .map((d) => ({ name: d.department || null, count: d._count._all }))
        .sort((a, b) => b.count - a.count),
      byClient: topClients.map((c) => ({ id: c.clientId, name: names.get(c.clientId) || 'Client', count: c._count._all })),
      views: keys,
    });
  } catch (err) {
    return next(err);
  }
});

// The seats (Positions) the Requirements filters offer — code, name,
// department and who sits in each now. Read-only; a seat list says nothing a
// requirement list does not already imply.
// CLIENT NAMES FOR PICKING, NOT CLIENT RECORDS. Clients and their details are
// the client desk's (permissions SET.CLIENT_DESK); a TL raising a requirement
// or a recruiter filtering by client still needs the names. This returns only
// what a picker needs — id, name, owning department and whether the agreement
// is live (the form's agreement gate) — scoped exactly like the client list.
// SAVE & POST (2026-10-05): the Posting Sources the form offers, each with
// whether it can post now or needs setup (utils/jobConnectors.js). Before
// GET /:id so it is not read as a requirement id.
router.get('/posting-sources', async (req, res) => {
  if (isClient(req.user)) return res.status(403).json({ error: 'Posting is internal to TeamLink.' });
  return res.json({ sources: await require('../utils/jobConnectors').sourceChoices(req.user) }); // eslint-disable-line global-require
});

// THE PLACES A JOB'S "PREFERRED LOCATION" IS PICKED FROM (2026-10-13). Before GET /:id.
router.get('/locations', async (req, res, next) => {
  try {
    if (isClient(req.user)) return res.status(403).json({ error: 'This is internal to TeamLink.' });
    const kind = JC.kindOf(req.user);
    return res.json({ ...(await require('../utils/jobLocations').list()), canAdd: ['admin', 'bde', 'bdeTl'].includes(kind) }); // eslint-disable-line global-require
  } catch (e) { return next(e); }
});
router.post('/locations', async (req, res, next) => {
  try {
    if (!['admin', 'bde', 'bdeTl'].includes(JC.kindOf(req.user))) return res.status(403).json({ error: 'The client manager (BDE) team and Admin add new places. Ask them.' });
    const out = await require('../utils/jobLocations').add(req.body && req.body.name, req.user); // eslint-disable-line global-require
    if (out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json({ ok: true, name: out.name, message: `Added ${out.name}.` });
  } catch (e) { return next(e); }
});
// OPEN LISTS (2026-10-14): the shared lists behind "type your own" dropdowns (Education, Employment type, ...).
router.get('/open-lists', async (req, res, next) => {
  try {
    if (isClient(req.user)) return res.status(403).json({ error: 'This is internal to TeamLink.' });
    const OV = require('../utils/openVocab'); // eslint-disable-line global-require
    return res.json({ lists: await OV.allLists(), canAdd: OV.isTeam(req.user) });
  } catch (e) { return next(e); }
});
router.post('/open-lists/:key', async (req, res, next) => {
  try {
    const OV = require('../utils/openVocab'); // eslint-disable-line global-require
    if (!OV.KEY_RE.test(req.params.key) || !(req.params.key in OV.BASE)) return res.status(404).json({ error: 'That list does not exist.' });
    const v = OV.clean(req.body && req.body.value);
    if (v.length < 2) return res.status(400).json({ error: 'Write at least 2 letters.' });
    const r = await OV.consider(req.params.key, v, req.user);
    return res.json({ ok: true, value: r.value, added: r.added, flagged: r.flagged });
  } catch (e) { return next(e); }
});
// THE DEPARTMENT PICKER OF THE JOB FORM (founder, 2026-10-16): the Admin / Super Admin and the whole BDE team (BDE, BDE TL) pick from
// EVERY active department of the company (the Departments master, the BDE department included) - a job can be worked by any
// department. Only this picker is widened: what a login can SEE (jobs, clients, candidates) is still decided by utils/scope.js.
// Everybody else gets { departments: null } and keeps the list their own scope gives them. A closed list: nothing is created here.
router.get('/department-options', async (req, res, next) => {
  try {
    if (!(scopeOf(req.user).global || isBdeTeam(req.user))) return res.json({ departments: null, all: false });
    const { activeOnly } = require('../utils/masters'); // eslint-disable-line global-require
    const rows = await prisma.department.findMany({ where: activeOnly('Department'), select: { name: true }, orderBy: { name: 'asc' } });
    return res.json({ departments: rows.map((d) => d.name), all: true });
  } catch (err) { return next(err); }
});
router.get('/client-options', async (req, res) => {
  const rows = await prisma.client.findMany({
    where: clientPickerWhere(req.user), // names only; a TL keeps the department directory to raise a requirement
    select: { id: true, name: true, ownerDepartment: true, agreementStatus: true },
    orderBy: { name: 'asc' },
  });
  // aliases = the client's OLD names, for the box's type-to-search only; the box still shows `name`.
  const out = rows.map((c) => ({ ...c, agreementStatus: normalizeAgreementStatus(c.agreementStatus) }));
  if (clientLevelFor(req.user) !== 'client') await clientSearch.attachAliases(out);
  res.json(out);
});

// EVERYONE WHO WORKED THE REQUIREMENTS THIS CALLER CAN SEE — current and
// former — for the Recruiter and TL filters. The login-based lists only know
// people who can sign in today; a recruiter who has left, whose work came in
// with the Medical tracker, exists only as a name on the follow-ups. Each
// name carries the seats they held and whether they are still here, so the
// filter can say "Nandam Kaveri · MED-1 · left Jan 2026".
// Scoped: nobody learns names from outside their scope.
//
// The list is built ONCE, in utils/workers.js, and also served in full as
// GET /api/ats/workers (every ATS screen's person filters). This keeps the
// older shape for anything still reading it.
router.get('/workers', async (req, res) => {
  const w = await listWorkers(req.user);
  const shape = (x) => ({
    name: x.name, value: x.value, userId: x.userId, count: x.count, department: x.department,
    departments: x.departments, left: !x.current, seat: x.seat, from: x.from, to: x.to, current: x.current,
  });
  res.json({ recruiters: w.recruiters.map(shape), tls: w.tls.map(shape), bdes: w.bdes.map(shape) });
});

router.get('/seats', async (req, res) => {
  // SCOPED (review #3 §2 access audit): the company-wide seat directory, with
  // every holder's name, went to every ATS login. Now: global -> all seats; a
  // seat holder -> the seats in their structure (a TL their team, a recruiter
  // their own); an STL without a seat -> their departments; anyone else -> none.
  const s = scopeOf(req.user);
  let seatWhere = { active: true };
  if (!s.global) {
    const codes = s.positions ? s.positions.positionCodes : [];
    const depts = s.atsRole === 'STL' ? s.departments : [];
    seatWhere = { active: true, OR: [{ code: { in: codes } }, ...(depts.length ? [{ department: { in: depts } }] : [])] };
  }
  const positions = await prisma.position.findMany({
    where: seatWhere, select: { id: true, code: true, name: true, department: true },
    orderBy: [{ department: 'asc' }, { code: 'asc' }],
  });
  const holders = await prisma.positionAssignment.findMany({
    where: { positionId: { in: positions.map((p) => p.id) }, toDate: null },
    include: { employee: { select: { name: true, userId: true } } },
  });
  const byPosition = new Map(holders.map((h) => [h.positionId, h.employee]));
  res.json(positions.map((p) => ({
    code: p.code, name: p.name, department: p.department,
    holderName: byPosition.get(p.id)?.name || null,
    holderUserId: byPosition.get(p.id)?.userId || null,
  })));
});

// userId → { code, name, department } of the seat they hold today.
async function currentSeatsByUser(userIds) {
  const ids = userIds.filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await prisma.positionAssignment.findMany({
    where: { toDate: null, employee: { userId: { in: ids } } },
    include: { position: { select: { code: true, name: true, department: true } }, employee: { select: { userId: true } } },
  });
  return new Map(rows.map((r) => [r.employee.userId, r.position]));
}

async function seatHolderUserId(code) {
  const row = await prisma.positionAssignment.findFirst({
    where: { toDate: null, position: { code } },
    include: { employee: { select: { userId: true } } },
  });
  return row?.employee?.userId || null;
}

// What the detail page needs of each application — NOT the whole candidate
// record. It used to include every candidate column for every application and
// then load the ENTIRE candidate master (16,900 rows) to count matches, which
// is why the page took ~7 seconds. Matching is now its own lazy call
// (GET /:id/matching-candidates, only when the Candidates tab asks).
const MATCH_CANDIDATE_SELECT = {
  id: true, name: true, location: true, preferredLocation: true, experienceYears: true, relevantExperienceYears: true,
  skills: true, education: true, availability: true, currentSalary: true, expectedSalary: true, jobPreference: true,
  noticePeriod: true, preferredEmploymentType: true, preferredWorkMode: true,
  specialisationId: true, // spec D: exact specialisation match bonus (utils/matching.js)
};
const DETAIL_CLIENT_SELECT = {
  id: true, name: true, legalName: true, clientCode: true, industry: true, location: true, clientType: true,
  ownerDepartment: true, status: true, priority: true, contactName: true, contactDesignation: true,
  contactPhone: true, contactEmail: true, accountManager: true, bdeOwner: true, paymentTerms: true,
  agreementId: true, agreementStatus: true, agreementStart: true, agreementEnd: true, agreementActivatedAt: true,
  agreementDocument: true, agreementFeePercent: true, guaranteePeriod: true, invoiceTrigger: true,
};
const DETAIL_APP_SELECT = {
  id: true, candidateId: true, stage: true, createdAt: true, updatedAt: true,
  matchScore: true, resumeScore: true, source: true, firstSource: true,
  interviewAt: true, interviewStatus: true, interviewType: true, interviewRound: true, interviewMode: true,
  interviewer: true, interviewResult: true, interviewCode: true,
  aiInterviewStatus: true, aiInterviewScore: true,
  offerStatus: true, joiningStatus: true, joiningDate: true, joinedAt: true,
  // source / firstSource: only to work out the clean Source (removed again before the response is sent).
  candidate: { select: { id: true, name: true, location: true, experienceYears: true, source: true, firstSource: true, currentSalary: true, expectedSalary: true } }, // salaries: only to work out the Salary fit, removed again before the response
  // B8: the Fit's scoring version + "Added by override: <reason>" (migration 20261006080000).
  ...(require('../utils/resumeMatch').hasField('Application', 'overrideReason') // eslint-disable-line global-require
    ? { matchVersion: true, overrideReason: true, overrideByName: true, overrideAt: true } : {}),
};

// Review #3 §4 — the Job Portal line of the Requirement 360: published or
// not, since when, how many applications came in through the portal
// (Application.source / firstSource naming a portal — the rule
// routes/jobPortal.js uses), and whether this login may open the Job Portal
// workspace. The public job link is built by the browser (it knows the
// portal's URL).
async function portalInfo(user, r, apps) {
  const [workspace, publishPerm] = await Promise.all([
    can(user, 'ats', 'requirements', 'Job Portal Workspace', 'view'),
    can(user, 'ats', 'requirements', 'Job Portal Workspace', 'edit'),
  ]);
  return {
    // The SAME rule POST /job-portal/jobs/:id/publish enforces (permission +
    // on the chain / global), so a Publish button is drawn only when the API
    // will take it (an STL / Manager holds Job Posting but not publish).
    canPublish: !!publishPerm && (scopeOf(user).global || isAssignedTo(user, r)),
    published: !!r.portalPublished,
    publishedAt: r.portalPublishedAt || null,
    syncStatus: r.portalSyncStatus || null,
    applications: apps.filter((a) => isPortalSource(a.source) || isPortalSource(a.firstSource)).length,
    workspace,
  };
}

// §15 — "MED-5 · Medical Team", the same wording the detail page uses.
const seatLabel = (p) => (p && p.code ? `${p.code} · ${p.department ? `${p.department} Team` : (p.name || 'Seat')}` : null);

// GET /requirements/:id/summary — what the quick drawer adds to the list row
// for the Requirement 360 (review #3 §4): the assigned team WITH SEATS, the
// agreement, the Job Portal line and the seven-step pipeline (the SAME
// pipelineCounts() the list row and the detail page carry). Lean: stages and
// sources only, never the candidate records.
// THE BDE TL'S APPROVAL OF A REQUIREMENT ON AN UNSIGNED AGREEMENT (utils/unsignedOpen.js)
router.get('/unsigned-requests/pending', async (req, res) => { res.json(await UO.pending(req.user)); });
router.post('/unsigned-requests/:rid/decide', async (req, res) => {
  const out = await UO.decide(req.user, req.params.rid, req.body && req.body.approve === true, req.body && req.body.note, openUnsigned);
  res.status(out.status).json(out.body);
});
router.post('/:id/unsigned-request', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res) => {
  const denied = await approveDenied(req.user, req.requirement);
  if (denied) return res.status(403).json({ error: denied });
  if (agreementPrivacy.blindTo(req.user)) return res.status(403).json({ error: agreementPrivacy.HOLD_MESSAGE });
  if (holdOnlyRole(req.user) && req.requirement.status !== 'ON_HOLD') return res.status(403).json({ error: 'An Assistant Manager / STL can resume a requirement on hold; opening it is a Manager or Admin action.' });
  const out = await UO.request(req.user, req.requirement, openUnsigned);
  return res.status(out.status).json(out.body);
});

router.get('/:id/summary', async (req, res) => {
  const r = req.requirement;
  const policy = await viewerPolicy(req.user);
  // The pipeline is the caller's own slice (§7: a recruiter their own
  // candidates, a TL their team's), like the list row's mini pipeline.
  const scopedApps = policy.role === 'admin' ? { requirementId: r.id } : { AND: [applicationWhere(req.user), { requirementId: r.id }] };
  const [apps, client, people, seats, clientOpenable, bde, recruiter] = await Promise.all([
    prisma.application.findMany({ where: scopedApps, select: { stage: true, source: true, firstSource: true } }),
    r.clientId ? prisma.client.findUnique({ where: { id: r.clientId }, select: { ...LIST_CLIENT_SELECT } }) : null,
    peopleFor([r]),
    currentSeatsByUser([r.recruiterId, r.tlId, r.stlId, ...csv(r.recruiterIds)]),
    policy.openClient && r.clientId && !r.internal
      ? prisma.client.findFirst({ where: { AND: [{ id: r.clientId }, clientWhere(req.user)] }, select: { id: true } })
      : null,
    r.bdeId ? prisma.user.findUnique({ where: { id: r.bdeId }, select: { id: true, name: true } }) : null,
    r.recruiterId ? prisma.user.findUnique({ where: { id: r.recruiterId }, select: { id: true, name: true } }) : null,
  ]);
  const desk = policy.agreementView;
  const forClient = isClient(req.user);
  const person = (id, name, primary) => (id || name ? { id: id || null, name: name || (id && people.get(id)) || null, seat: seatLabel(id && seats.get(id)), primary: !!primary } : null);
  const agreementStatus = normalizeAgreementStatus(client && client.agreementStatus);
  const out = {
    id: r.id,
    pipeline: pipelineCounts(apps.map((a) => a.stage), { internal: !!r.internal }),
    client: r.internal ? null : clientForRole(client, policy),
    clientLink: !!clientOpenable,
    commercial: r.internal ? undefined : commercialOf(client, policy),
    type: r.internal ? 'INTERNAL' : 'CLIENT',
    agreement: r.internal ? { internal: true } : {
      status: agreementStatus,
      label: AGREEMENT_LABELS[agreementStatus] || agreementStatus,
      active: agreementIsActive(client && client.agreementStatus),
      held: r.status === 'AGREEMENT_CHECK',
      canOpen: desk,
    },
    portal: await portalInfo(req.user, r, apps),
    sections: policy.sections,
  };
  // No Agreements for this role (TL, Recruiter): only whether the gate holds
  // the requirement back — never the agreement's own status or terms.
  // (2026-10-12: not even that - a TL / Recruiter is told only that the job is on hold, never why.)
  if (!r.internal && !policy.agreementView) { out.gate = { onHold: !!out.agreement.held, message: out.agreement.held ? agreementPrivacy.HOLD_MESSAGE : null }; delete out.agreement; }
  if (!forClient) {
    out.team = {
      tl: person(r.tlId, (r.tlId && people.get(r.tlId)) || r.tl),
      alsoTls: RT.extrasOf(r.id).map((id) => person(id, people.get(id))).filter(Boolean), // 'also assigned' team leads (2026-10-14)
      stl: person(r.stlId, (r.stlId && people.get(r.stlId)) || r.stl),
      recruiters: [
        person(r.recruiterId, recruiter && recruiter.name, true),
        ...csv(r.recruiterIds).filter((id) => id !== r.recruiterId).map((id) => person(id, people.get(id))),
      ].filter(Boolean),
      bde: bde ? { id: bde.id, name: bde.name } : null,
    };
  }
  res.json(out);
});

// ---------------------------------------------------------------------------
// B9.4 JOB TEMPLATES + COPY JOB.
//
//   GET    /requirements/templates          the saved templates (name + fields)
//   POST   /requirements/templates          "Save as template" from the Add job form
//   DELETE /requirements/templates/:tid     the person who saved it, or an Admin
//   POST   /requirements/:id/copy           "Copy job": a NEW DRAFT with the same
//                                           fields — dates, posting rows and
//                                           assignments cleared
//
// Templates live in the AppSetting table (key job-templates, JSON) — no
// schema change. Only the job's own description fields are kept: never the
// client, the assignment chain, dates or the posting sites.
// ---------------------------------------------------------------------------
const TEMPLATE_FIELDS = [
  'title', 'description', 'department', 'priority', 'openings', 'internal',
  'jobDescription', 'responsibilities', 'qualifications', 'education', 'skills', 'goodToHaveSkills',
  'employmentType', 'workMode', 'location', 'preferredLocation', 'experience', 'relevantExperience',
  'joiningTimeline', 'noticePeriodMax', 'jobPreference', 'salaryType', 'currency', 'salary',
  'qualificationId', 'specialisationId',
];
const TEMPLATES_KEY = 'job-templates';
async function readTemplates() {
  const row = await prisma.appSetting.findUnique({ where: { key: TEMPLATES_KEY } }).catch(() => null);
  try { const v = row && row.value ? JSON.parse(row.value) : []; return Array.isArray(v) ? v : []; } catch { return []; }
}
async function writeTemplates(list, user) {
  await prisma.appSetting.upsert({
    where: { key: TEMPLATES_KEY },
    update: { value: JSON.stringify(list), updatedById: user.id, updatedByName: user.name },
    create: { key: TEMPLATES_KEY, value: JSON.stringify(list), updatedById: user.id, updatedByName: user.name },
  });
}
const templateFieldsOf = (src) => {
  const out = {};
  TEMPLATE_FIELDS.forEach((k) => { if (src[k] !== undefined && src[k] !== null) out[k] = src[k]; });
  return out;
};
router.get('/templates', async (req, res) => {
  const list = await readTemplates();
  res.json(list.map((t) => ({ ...t, mine: t.createdById === req.user.id })));
});
router.post('/templates', requirePerm('ats', 'requirements', 'Create Requirement', 'create'), async (req, res) => {
  const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (name.length < 2) return res.status(400).json({ error: 'Give the template a name (e.g. "Maths teacher — school").', field: 'name' });
  const fields = templateFieldsOf(pickRequirement(req.body.fields || req.body));
  if (!String(fields.title || '').trim()) return res.status(400).json({ error: 'Fill in the requirement title before saving it as a template.', field: 'title' });
  const list = await readTemplates();
  const same = list.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const row = {
    id: same ? same.id : `jt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    name, fields, createdById: req.user.id, createdByName: req.user.name, createdAt: same ? same.createdAt : new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  if (same && same.createdById !== req.user.id && !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) {
    return res.status(409).json({ error: `A template called "${same.name}" was saved by ${same.createdByName || 'someone else'} — pick another name.`, field: 'name' });
  }
  const next = same ? list.map((t) => (t.id === same.id ? row : t)) : [...list, row];
  await writeTemplates(next.slice(-200), req.user);
  await logAudit({ userId: req.user.id, action: same ? 'Requirement template updated' : 'Requirement template saved', entity: 'JobTemplate', entityId: row.id, toValue: name });
  res.status(same ? 200 : 201).json({ ...row, mine: true, replaced: !!same });
});
// EDIT a saved job template (2026-10-14): same gate as saving one (Create Requirement) — the person who saved it, or an Admin.
// Send a new name and / or new fields; nothing else changes, and the template keeps its id.
router.put('/templates/:tid', requirePerm('ats', 'requirements', 'Create Requirement', 'create'), async (req, res) => {
  const list = await readTemplates();
  const t = list.find((x) => x.id === req.params.tid);
  if (!t) return res.status(404).json({ error: 'That template is gone already.' });
  if (t.createdById !== req.user.id && !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) {
    return res.status(403).json({ error: `Only ${t.createdByName || 'the person who saved it'} or an Admin can change this template.` });
  }
  const next = { ...t };
  if (req.body.name !== undefined) {
    const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (name.length < 2) return res.status(400).json({ error: 'Give the template a name (e.g. "Maths teacher — school").', field: 'name' });
    if (list.some((x) => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: `There is already a template called "${name}" — pick another name.`, field: 'name' });
    next.name = name;
  }
  if (req.body.fields !== undefined) {
    const fields = templateFieldsOf(pickRequirement(req.body.fields || {}));
    if (!String(fields.title || '').trim()) return res.status(400).json({ error: 'Fill in the requirement title before saving the template.', field: 'title' });
    next.fields = fields;
  }
  if (req.body.name === undefined && req.body.fields === undefined) return res.status(400).json({ error: 'Nothing to change — send a new name or new requirement details.' });
  next.updatedAt = new Date().toISOString();
  next.updatedByName = req.user.name;
  await writeTemplates(list.map((x) => (x.id === t.id ? next : x)), req.user);
  await logAudit({ userId: req.user.id, action: 'Requirement template changed', entity: 'JobTemplate', entityId: t.id, fromValue: t.name, toValue: next.name });
  res.json({ ...next, mine: next.createdById === req.user.id });
});
router.delete('/templates/:tid', requirePerm('ats', 'requirements', 'Create Requirement', 'create'), async (req, res) => {
  const list = await readTemplates();
  const t = list.find((x) => x.id === req.params.tid);
  if (!t) return res.status(404).json({ error: 'That template is gone already.' });
  if (t.createdById !== req.user.id && !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) {
    return res.status(403).json({ error: `Only ${t.createdByName || 'the person who saved it'} or an Admin can remove this template.` });
  }
  await writeTemplates(list.filter((x) => x.id !== t.id), req.user);
  await logAudit({ userId: req.user.id, action: 'Requirement template removed', entity: 'JobTemplate', entityId: t.id, fromValue: t.name });
  res.json({ ok: true });
});

// 2026-10-13: copying a job is creating one. Admin copies any job; HR copies an internal job; a BDE / BDE TL / Manager /
// Asst Manager copy a CLIENT job of their own area (the copy is a DRAFT either way, nothing goes live by itself).
router.post('/:id/copy', JC.requireJobCreate({ needs: 'any', internalOf: (req) => !!(req.requirement && req.requirement.internal) }), async (req, res) => {
  const before = req.requirement; // scope-checked by router.param
  if (req.jobCreate.mode === 'request' && before.internal) return res.status(403).json(JC.BODY);
  const client = await prisma.client.findUnique({ where: { id: before.clientId } });
  if (req.jobCreate.mode === 'request' && client) {
    const kind = JC.kindOf(req.user);
    const where = ['manager', 'am'].includes(kind) ? clientPickerWhere(req.user) : clientWhere(req.user);
    const inArea = await prisma.client.findFirst({ where: { AND: [{ id: client.id }, where] }, select: { id: true } });
    if (!inArea) return res.status(403).json({ error: 'Pick a requirement of one of your clients to copy.' });
  }
  if (!client) return res.status(400).json({ error: 'The client of this requirement is no longer on file.' });
  const pausedRefusal = before.internal ? null : clientNewWorkRefusal(client, 'a new requirement');
  if (pausedRefusal) return res.status(409).json(pausedRefusal);
  const data = templateFieldsOf(pickRequirement(before));
  // The creator sits on the chain in their own role (same as Add job); every
  // other assignment, date and posting row starts empty.
  const role = scopeOf(req.user).atsRole;
  if (role === 'TL' && !before.internal) { data.tlId = req.user.id; data.tl = req.user.name || null; }
  if (role === 'STL') { data.stlId = req.user.id; data.stl = req.user.name || null; }
  if (role === 'BDE' && !before.internal) data.bdeId = req.user.id;
  if (!before.internal) await defaultTl.applyDefault(data); // department with one team lead -> that TL
  const copy = await prisma.requirement.create({
    data: {
      ...data,
      clientId: before.clientId,
      internal: !!before.internal,
      hiringType: before.hiringType || (before.internal ? 'TeamLink Internal Hire' : 'Client Placement'),
      reqCode: await nextRequirementCode(),
      priority: data.priority || 'Medium',
      status: 'DRAFT',
      description: data.description || data.jobDescription || data.title,
      postingSources: 'None',
    },
  });
  if (RD.extrasOf(before.id).length) await RD.setExtras(copy.id, copy.department, RD.extrasOf(before.id));
  await logAudit({
    userId: req.user.id, action: 'Requirement copied', entity: 'Requirement', entityId: copy.id,
    fromValue: `${before.reqCode || before.id} · ${before.title}`, toValue: `${copy.reqCode} (not live yet)`,
  });
  await logAudit({ userId: req.user.id, action: 'Copied to a new requirement', entity: 'Requirement', entityId: before.id, toValue: copy.reqCode });
  res.status(201).json({ ...copy, copiedFrom: { id: before.id, reqCode: before.reqCode, title: before.title } });
});

// INDUSTRY TEMPLATE, BGV NEEDED and GENDER / AGE CRITERIA of one job (utils/atsOfferBgv.js). Read by anyone who may open the job
// (recruiters see the criteria and its reason); changed by whoever may edit the job. The criteria never feed the fit score.
router.get('/:id/industry', async (req, res) => {
  const X = require('../utils/atsOfferBgv'); // eslint-disable-line global-require
  const client = req.requirement.clientId ? await prisma.client.findUnique({ where: { id: req.requirement.clientId }, select: { id: true, industry: true } }) : null;
  const ex = await X.requirementExtras({ ...req.requirement, client });
  res.json({ ...ex, templates: (await X.templates()).map((t) => ({ id: t.id, industry: t.industry, name: t.name })), genders: X.GENDERS });
});
router.put('/:id/industry', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'edit'), async (req, res) => {
  const X = require('../utils/atsOfferBgv'); // eslint-disable-line global-require
  const out = await X.saveRequirementExtras(req.requirement.id, req.body || {}, req.user);
  if (out.error) return res.status(400).json({ error: out.error });
  const b = out.before; const a = out.after;
  const tplBefore = b ? b.templateId || 'default' : 'default';
  if (tplBefore !== (a.templateId || 'default')) await logAudit({ userId: req.user.id, action: 'Industry template changed', entity: 'Requirement', entityId: req.requirement.id, fromValue: tplBefore, toValue: a.templateId || 'default' });
  if (Number(b ? b.bgvNeeded : 0) !== Number(a.bgvNeeded)) await logAudit({ userId: req.user.id, action: `Background verification ${Number(a.bgvNeeded) ? 'needed' : 'not needed'}`, entity: 'Requirement', entityId: req.requirement.id, fromValue: Number(b ? b.bgvNeeded : 0) ? 'Needed' : 'Not needed', toValue: Number(a.bgvNeeded) ? 'Needed' : 'Not needed' });
  if (out.criteriaChanged) {
    const words = (c) => (c ? [c.prefGender !== 'Any' && `Gender: ${c.prefGender}`, (c.ageMin != null || c.ageMax != null) && `Age: ${c.ageMin ?? 'any'}–${c.ageMax ?? 'any'}`].filter(Boolean).join(', ') : 'None');
    const ca = X.criteriaOf(a);
    await logAudit({ userId: req.user.id, action: ca ? 'Gender / age criteria set' : 'Gender / age criteria removed', entity: 'Requirement', entityId: req.requirement.id, fromValue: words(X.criteriaOf(b)), toValue: words(ca), reason: ca ? ca.reason : undefined });
  }
  const client = req.requirement.clientId ? await prisma.client.findUnique({ where: { id: req.requirement.clientId }, select: { id: true, industry: true } }) : null;
  return res.json({ ok: true, ...(await X.requirementExtras({ ...req.requirement, client })) });
});

router.get('/:id', async (req, res) => {
  const requirement = await prisma.requirement.findUnique({
    where: { id: req.params.id },
    include: {
      // The client's working fields — not its agreement text, stamp and
      // signature images or signing secrets (those stay on the Clients module).
      client: { select: DETAIL_CLIENT_SELECT },
      recruiter: { select: PERSON_SELECT },
      bde: { select: PERSON_SELECT },
      applications: { select: DETAIL_APP_SELECT, orderBy: { updatedAt: 'desc' } },
    },
  });
  if (!requirement) return res.status(404).json({ error: 'Requirement not found' });
  const hasAgreementDocument = !!(requirement.client && requirement.client.agreementDocument);
  if (requirement.client) delete requirement.client.agreementDocument;

  // Role spec §7 — the CANDIDATES PIPELINE section is the caller's own slice:
  // a recruiter their own candidates, a TL their team's (applicationWhere);
  // everyone else every candidate on it. Filtered here, so the rest are not
  // in the response at all.
  const policy = await viewerPolicy(req.user);
  if (policy.role !== 'admin' && !isClient(req.user) && requirement.applications.length) {
    const visible = new Set((await prisma.application.findMany({
      where: { AND: [applicationWhere(req.user), { requirementId: requirement.id }] }, select: { id: true },
    })).map((a) => a.id));
    requirement.applications = requirement.applications.filter((a) => visible.has(a.id));
  }
  // The clean Source of each person on this job (utils/candidateSource.js): TeamLink logins only; the stored
  // word travels as sourceRaw ("Recorded as: …").
  {
    const CSRC = require('../utils/candidateSource'); // eslint-disable-line global-require
    requirement.applications.forEach((a) => {
      if (!isClient(req.user)) { const s = CSRC.sourceOfApplication(a, a.candidate); a.sourceKey = s.key; a.sourceRaw = s.raw; }
      if (a.candidate) { delete a.candidate.source; delete a.candidate.firstSource; }
    });
  }
  // Salary fit vs THIS job's budget (utils/salaryFit.js): TeamLink logins only. The raw salaries never leave this block;
  // the BDE team (and any login without Candidate Contact & Salary) gets the % label only.
  {
    const SAL = require('../utils/salaryFit'); // eslint-disable-line global-require
    const fitViewer = isClient(req.user) ? null : SAL.viewerFor(require('../utils/clientRedact').privacyFlagsFor(req.user)); // eslint-disable-line global-require
    requirement.applications.forEach((a) => {
      if (fitViewer && a.candidate) a.salaryFit = SAL.fitFor(a.candidate, requirement, fitViewer);
      if (a.candidate) { delete a.candidate.currentSalary; delete a.candidate.expectedSalary; }
    });
  }
  // THE DROPPED STEP + WHO REPLACED WHOM on this job's candidate pipeline: a person who joined and then left is shown at Dropped (the stage code stays Joined),
  // with the day and reason; a replacement carries "Replacement for <name> ...", a dropped person "Replaced by <name>" (or the due date).
  {
    const AV = require('../utils/atsVocab'); // eslint-disable-line global-require
    await require('../utils/joinedRule').refresh().catch(() => null); // eslint-disable-line global-require
    const RPm = require('../joindrop/replacement'); // eslint-disable-line global-require
    const tg = await RPm.tags(req.user, requirement.applications.map((a) => a.id)).catch(() => new Map());
    requirement.applications.forEach((a) => {
      if (AV.leftAfterJoining(a)) { a.left = true; a.stageLabel = 'Dropped'; a.dropNote = AV.dropWords(a.id); }
      RPm.put(a, tg.get(a.id));
    });
  }
  const apps = requirement.applications;
  const stages = apps.map((a) => a.stage);
  const [people, permissions, desk, activityOf, seats, lastWork, manageAgreement, clientOpenable] = await Promise.all([
    peopleFor([requirement]),
    requirementPermissions(req.user, requirement),
    policy.agreementView,
    lastActivityFor([requirement.id]),
    currentSeatsByUser([requirement.recruiterId, requirement.tlId, requirement.stlId, requirement.bdeId, ...csv(requirement.recruiterIds)]),
    prisma.applicationFollowUp.findFirst({
      where: { application: { requirementId: requirement.id }, ownerName: { not: null } },
      select: { ownerName: true, ownerPositionCode: true },
      orderBy: { createdAt: 'desc' },
    }),
    can(req.user, 'ats', 'clients', 'Agreement Lifecycle', 'edit'),
    policy.openClient && requirement.clientId && !requirement.internal
      ? prisma.client.findFirst({ where: { AND: [{ id: requirement.clientId }, clientWhere(req.user)] }, select: { id: true } })
      : null,
  ]);
  const filled = stages.filter((s) => ['JOINED', 'HIRED'].includes(s)).length;
  // The display status reads the WHOLE job (every application, not this
  // login's slice) — the same rule as the list and the ?dstatus= filter.
  const [allPeople, allJoined] = await Promise.all([
    prisma.application.count({ where: { requirementId: requirement.id } }),
    prisma.application.count({ where: { requirementId: requirement.id, stage: { in: reqDisplay.JOINED_STAGES } } }),
  ]);
  const seatOf = (uid) => {
    const p = uid ? seats.get(uid) : null;
    return p ? { code: p.code, name: p.name || null, department: p.department || null } : null;
  };
  const agreementStatus = normalizeAgreementStatus(requirement.client && requirement.client.agreementStatus);
  const agreementActive = requirement.internal || agreementIsActive(requirement.client && requirement.client.agreementStatus) || UO.covered(requirement);
  const la = activityOf.get(requirement.id);
  const recruiterSeat = seatOf(requirement.recruiterId);
  // §24 Section (Education Team A / B) — the same rule the list row uses.
  const seatCodes = [recruiterSeat && recruiterSeat.code, lastWork && lastWork.ownerPositionCode,
    seatOf(requirement.tlId) && seatOf(requirement.tlId).code, requirement.positionCode].filter(Boolean);
  const seatByCode = new Map((seatCodes.length
    ? await prisma.position.findMany({ where: { code: { in: seatCodes } }, select: { code: true, team: true, department: true } })
    : []).map((x) => [x.code, x]));
  const section = seatCodes.map((c) => sectionOfCode(c, seatByCode)).find(Boolean) || null;

  const payload = {
    ...requirement,
    // §7 client contact: Admin / Mgmt / BDE full · TL names only · Recruiter
    // and Accounts none. Fee / agreement terms are `commercial` (BDE,
    // Accounts, Admin, Mgmt). Neither is sent to a role that may not see it.
    client: isClient(req.user) ? clientForViewer(requirement.client, false) : clientForRole(requirement.client, policy, { detail: true }),
    commercial: requirement.internal || isClient(req.user) ? undefined : commercialOf(requirement.client, policy),
    clientLink: !!clientOpenable,
    type: requirement.internal ? 'INTERNAL' : 'CLIENT',
    organization: requirement.internal ? 'TeamLink' : (requirement.client ? requirement.client.name : null),
    unassigned: isUnassigned(requirement),
    daysOpen: requirementIsLive(requirement.status) ? ageDaysOf(requirement.createdAt) : null,
    sections: policy.sections,
    viewRole: policy.role,
    tlName: people.get(requirement.tlId) || requirement.tl || null,
    tlIds: RT.tlsOf(requirement),
    extraTlIds: RT.extrasOf(requirement.id),
    extraTlNames: RT.extrasOf(requirement.id).map((id) => people.get(id)).filter(Boolean),
    stlName: people.get(requirement.stlId) || requirement.stl || null,
    coRecruiters: csv(requirement.recruiterIds).map((id) => ({ id, name: people.get(id) || id, seat: seatOf(id) })),
    seats: {
      recruiter: recruiterSeat, tl: seatOf(requirement.tlId), stl: seatOf(requirement.stlId), bde: seatOf(requirement.bdeId),
    },
    workedBy: (requirement.recruiter && requirement.recruiter.name) || (lastWork && lastWork.ownerName) || null,
    workedByPosition: (recruiterSeat && recruiterSeat.code) || (lastWork && lastWork.ownerPositionCode) || requirement.positionCode || null,
    section,
    filled,
    remaining: Math.max(0, (requirement.openings || 1) - filled),
    // §7 — the SAME counts the list row and the quick drawer show.
    pipeline: pipelineCounts(stages, { internal: !!requirement.internal }),
    displayStatus: reqDisplay.displayStatusOf(requirement, allPeople, allJoined),
    departments: RD.departmentsOf(requirement), // [primary, ...extras] (2026-10-13)
    ageDays: ageDaysOf(requirement.createdAt),
    sla: requirementSla(requirement, apps).sla,
    lastActivity: la ? { at: la.at, by: isClient(req.user) ? null : la.by, what: la.what } : null,
    matchThreshold: MATCH_THRESHOLD,
    live: requirementIsLive(requirement.status),
    agreementActive,
    // §2 Agreement tab: status + the next step + whether this login may act
    // on it (the link into the client's Agreement tab is the client desk's).
    agreement: requirement.internal ? { internal: true } : {
      status: agreementStatus,
      label: AGREEMENT_LABELS[agreementStatus] || agreementStatus,
      active: agreementIsActive(requirement.client && requirement.client.agreementStatus),
      approvedBy: UO.covered(requirement) ? requirement.unsignedApprovedBy || 'the BDE TL' : null,
      waiting: !!(await prisma.requirementOpenRequest.count({ where: { requirementId: requirement.id, status: 'PENDING' } })),
      nextStep: agreementStepText({ ...requirement.client, agreementDocument: hasAgreementDocument }),
      canOpen: desk,
      canManage: manageAgreement,
      held: requirement.status === 'AGREEMENT_CHECK',
    },
    // Review #3 §4 — the Job Portal line of the Requirement 360.
    portal: await portalInfo(req.user, requirement, apps),
  };
  // The detail's summary strip (user 2026-10-03) shows the same NEXT ACTION
  // the list row shows — computed by the same function, from the same counts.
  if (!isClient(req.user)) {
    try {
      const has = (...list) => stages.filter((s) => list.includes(s)).length;
      const na = requirementNextAction({ ...requirement, ...payload }, {
        total: stages.length,
        recruiterReview: has('NEW', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED'),
        tlReview: has('TL_REVIEW'),
        bde: has('WITH_BDE', 'BDE_APPROVED'),
        client: has('SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'),
        interview: has('INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'),
        joining: has('SELECTED', 'OFFER', 'OFFER_ACCEPTED'),
      });
      payload.nextAction = na.nextAction;
      payload.nextActionOwner = na.owner;
    } catch { /* the strip shows — */ }
  }

  // §7 Fee / Agreement terms ❌ for a TL and a Recruiter: only whether the
  // agreement gate holds this requirement back, never the agreement itself.
  if (!requirement.internal && !policy.agreementView && !isClient(req.user)) {
    const heldNow = requirement.status === 'AGREEMENT_CHECK';
    payload.gate = { onHold: heldNow, message: heldNow ? agreementPrivacy.HOLD_MESSAGE : null };
    delete payload.agreement; // 2026-10-12: no agreement info at all for these roles
  }

  // the Accept step of a client's request (utils/requestAccept.js): shown to staff only
  if (!isClient(req.user)) {
    const rs = await require('../utils/requestAccept').get(requirement.id); // eslint-disable-line global-require
    if (rs) {
      payload.requestState = rs.state; payload.requestAcceptedBy = rs.byName || null; payload.requestAcceptedAt = rs.acceptedAt || null;
      // REJECTED (utils/requestAccept.js): "Rejected: <reason>" on the request until the BDE edits and re-submits it
      if (rs.state === 'rejected') {
        payload.requestRejection = { reason: rs.rejectReason || null, note: rs.rejectNote || null, byName: rs.rejectedByName || null, at: rs.rejectedAt || null, text: require('../utils/requestAccept').rejectedText(rs) }; // eslint-disable-line global-require
        payload.requestCanResubmit = require('../utils/requestAccept').mayResubmit(req.user, requirement, rs); // eslint-disable-line global-require
      }
      if (rs.resubmittedAt) payload.requestResubmitted = { at: rs.resubmittedAt, byName: rs.resubmittedByName || null, times: rs.resubmits || 1 };
    }
    // the reasons list is for the people who may reject (BDE TL / Manager / Admin); it names the agreement, which a TL / STL /
    // Recruiter / HR login never hears about (utils/agreementPrivacy.js, audit 2026-11-20)
    if (REJECT_KINDS.includes(JC.kindOf(req.user)) && !agreementPrivacy.blindTo(req.user)) payload.requestRejectReasons = require('../utils/requestAccept').REJECT_REASONS; // eslint-disable-line global-require
    if (payload.requestRejection && agreementPrivacy.blindTo(req.user) && /agreement/i.test(`${payload.requestRejection.reason || ''} ${payload.requestRejection.note || ''}`)) {
      payload.requestRejection = { ...payload.requestRejection, reason: 'Other', note: null, text: 'Rejected' };
    }
    // the sub-status chip next to each person's stage (utils/atsFlowConfig.js)
    if (Array.isArray(payload.applications)) await require('../utils/atsFlowConfig').attachSubStatus(payload.applications); // eslint-disable-line global-require
  }
  // A client never receives the internal pipeline detail on their own req.
  if (isClient(req.user)) {
    const shaped = shapeForClient(payload);
    delete shaped.seats; delete shaped.coRecruiters; delete shaped.workedBy; delete shaped.workedByPosition;
    shaped.applications = apps.map((a) => ({
      id: a.id, stage: a.stage, candidateId: a.candidateId, candidateName: a.candidate && a.candidate.name,
      interviewAt: a.interviewAt, interviewStatus: a.interviewStatus, joiningDate: a.joiningDate,
    }));
    return res.json({ ...shaped, permissions });
  }
  // the requirement page says the same as the list (founder 2026-12-04: "medical - keerthana, non it medical - bhavana"): the Manufacturing /
  // Non IT desk sees a shared Medical client's job as Non IT Medical here too (scope.js medicalShownAs)
  if (/^medical$/i.test(payload.department || '') && require('../utils/scope').medicalShownAs(req.user)) payload.department = 'Non IT Medical'; // eslint-disable-line global-require
  return res.json({ ...payload, permissions, postingLog: await postingLogOf(requirement.id) });
});

// Recruiter tab — WHO HAS WORKED THIS REQUIREMENT: every person (or import)
// that moved one of its candidates, with how many moves and when last. One
// grouped query over the stage events of this requirement's applications.
router.get('/:id/workers', async (req, res) => {
  if (isClient(req.user)) return res.json([]);
  const rows = await prisma.$queryRaw`SELECT e.actorName AS actor, e.actorRole AS role, e.actorPositionCode AS seat,
      COUNT(*) AS moves, MAX(e.createdAt) AS last
    FROM ApplicationStageEvent e JOIN Application a ON a.id = e.applicationId
    WHERE a.requirementId = ${req.requirement.id}
    GROUP BY e.actorName, e.actorRole, e.actorPositionCode
    ORDER BY last DESC LIMIT 25`;
  const when = (v) => {
    if (v === null || v === undefined) return null;
    const d = typeof v === 'bigint' ? new Date(Number(v)) : new Date(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  return res.json(rows.map((r) => ({
    name: r.actor || 'System', role: r.role || null, seat: r.seat || null, moves: Number(r.moves || 0), last: when(r.last),
  })));
});

// Link a candidate — SEARCH, not a download of the whole master. Name, phone
// or email; scoped like the candidate list (utils/scope.js candidateWhere);
// people already on this requirement are left out. At most 20.
router.get('/:id/candidate-search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  // People already on this job are SHOWN (with where they are), not hidden: a search that came back empty for someone who
  // is already here looked like "Add application is not accepted". A client-manager (BDE) login searches by name only.
  const bde = require('../utils/clientLifecycle').isBdeTeam(req.user); // eslint-disable-line global-require
  const rows = await prisma.candidate.findMany({
    where: {
      AND: [
        candidateWhere(req.user),
        { OR: bde ? [{ name: { contains: q } }] : [{ name: { contains: q } }, { phone: { contains: q } }, { email: { contains: q } }] },
      ],
    },
    select: { id: true, name: true, location: true, experienceYears: true },
    orderBy: { name: 'asc' },
    take: 20,
  });
  const apps = rows.length ? await prisma.application.findMany({ where: { requirementId: req.requirement.id, candidateId: { in: rows.map((r) => r.id) } }, select: { id: true, candidateId: true, stage: true, source: true, portalImportedAt: true, ownerRecruiterId: true } }) : [];
  const waits = (a) => require('../utils/applicationDup').waitsOnPortal({ ...a, requirement: req.requirement }, req.user); // eslint-disable-line global-require
  const on = new Map(apps.filter((a) => !waits(a)).map((a) => [a.candidateId, a]));
  return res.json(rows.map((c) => {
    const a = on.get(c.id);
    return { ...c, onJob: a ? { applicationId: a.id, step: require('../utils/atsVocab').stepShown(a, require('../utils/atsVocab').stageLabelFor(a.stage, { internal: !!req.requirement.internal })), link: `/candidates/${c.id}?application=${a.id}` } : null };
  }));
});

// ---------------------------------------------------------------------------
// POSTING LOG — what really happened on each posting source.
//
// Only the TeamLink Job Portal is published to by this app itself. For the
// others the app cannot post on its own (no live Naukri / Indeed / Shine
// account connection), so what a person DID is recorded here instead — "shared
// on LinkedIn", "posted on Naukri manually, here is the link" — and the
// requirement page shows each source's status from these rows rather than
// claiming a post that never happened. Stored as audit rows (entity
// RequirementPosting): the source in fromValue, the channel or link in toValue.
// ---------------------------------------------------------------------------
const POSTING_LOG_SOURCES = ['Naukri', 'Indeed', 'Shine', 'LinkedIn', 'TeamLink Website', 'Social Media'];
const POSTING_LOG_ACTIONS = ['Shared', 'Posted manually', 'Removed'];

async function postingLogOf(requirementId) {
  const rows = await prisma.auditLog.findMany({
    where: { entity: 'RequirementPosting', entityId: requirementId },
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  return rows.map((r) => ({
    source: r.fromValue, action: r.action, detail: r.toValue || null, by: r.user ? r.user.name : null, at: r.createdAt,
  }));
}

router.post('/:id/posting-log', async (req, res) => {
  const requirement = await prisma.requirement.findUnique({ where: { id: req.params.id } });
  if (!requirement) return res.status(404).json({ error: 'Requirement not found' });
  const perms = await requirementPermissions(req.user, requirement);
  if (!perms.post) return res.status(403).json(require('../utils/postingGuard').POSTING_BODY);
  const source = String(req.body?.source || '').trim();
  const action = String(req.body?.action || '').trim();
  if (!POSTING_LOG_SOURCES.includes(source)) return res.status(400).json({ error: 'Unknown posting source.' });
  if (!POSTING_LOG_ACTIONS.includes(action)) return res.status(400).json({ error: 'Unknown posting action.' });
  // The channel it was shared on, or the link of the listing on that site.
  const detail = String(req.body?.detail || '').trim().slice(0, 500) || null;
  await logAudit({
    userId: req.user.id, action, entity: 'RequirementPosting', entityId: requirement.id, fromValue: source, toValue: detail,
  });
  res.status(201).json({ postingLog: await postingLogOf(requirement.id) });
});

// ---------------------------------------------------------------------------
// "POSTED ON" (user notes #7) — where this requirement is posted, per source:
// Posted / Pending / Failed (+ reason) / Not configured / Feed ready …, and a
// Retry that posts it again now (utils/jobPosting.js). Internal detail — a
// client login is not served it.
// ---------------------------------------------------------------------------
router.get('/:id/postings', async (req, res) => {
  if (isClient(req.user)) return res.status(403).json({ error: 'Posting status is internal to TeamLink.' });
  const perms = await requirementPermissions(req.user, req.requirement);
  const out = await postingChannels(req.requirement, req.user);
  return res.json({ ...out, canRetry: !!perms.post });
});

router.post('/:id/postings/retry', async (req, res) => {
  if (isClient(req.user)) return res.status(403).json({ error: 'Posting is internal to TeamLink.' });
  const perms = await requirementPermissions(req.user, req.requirement);
  if (!perms.post) return res.status(403).json(require('../utils/postingGuard').POSTING_BODY);
  if (!requirementIsLive(req.requirement.status)) {
    return res.status(400).json({ error: `A requirement at "${requirementStateWords(req.requirement.status)}" is not posted anywhere — reopen it first.` });
  }
  const waitForRecruiter = await require('../utils/atsWork/allocation').postingBlock(req.requirement); // eslint-disable-line global-require
  if (waitForRecruiter) return res.status(409).json({ error: waitForRecruiter, code: 'NEEDS_RECRUITER' });
  const result = await autoPost(req.requirement.id, { actorId: req.user.id, actorName: req.user.name, trigger: 'retry', skipSources: true });
  // Every failed / not-yet-posted source's connector, waited for (utils/jobConnectors.js).
  await require('../utils/jobConnectors').retry(req.requirement.id, { actorId: req.user.id, actorName: req.user.name }); // eslint-disable-line global-require
  const fresh = await prisma.requirement.findUnique({ where: { id: req.requirement.id } });
  const out = await postingChannels(fresh, req.user);
  return res.json({
    ...out,
    canRetry: true,
    result: result.push && !result.push.ok ? { ok: false, error: result.push.error } : { ok: result.ok !== false },
  });
});

// ---------------------------------------------------------------------------
// ELIGIBLE CANDIDATES IN THIS LOCATION (user notes #6).
//
// "Based on a requirement's location, show how many candidates at that
// location are eligible." A candidate is in the location when their current
// OR preferred location falls in one of the requirement's cities, city names
// normalised (Hyderabad = Secunderabad = Hyd = Kukatpally …, utils/
// locationMatch.js); a multi-location requirement counts each city. Of those,
// `strong` are the ones the existing matcher (utils/matching.js) scores at
// 60% or more on skills / experience / the rest. SCOPED like the matching
// list: only candidates this login may see (candidateWhere) — never another
// team's. Two grouped queries turn cities into exact location values, so the
// database filters; only the candidates in those cities are scored.
// ---------------------------------------------------------------------------
const LOCATION_STRONG = 60;
router.get('/:id/location-candidates', requirePerm('ats', 'requirements', 'Matching Candidates', 'view'), async (req, res) => {
  const requirement = req.requirement;
  const cities = citiesOf(requirement.location);
  const perms = await requirementPermissions(req.user, requirement);
  const base = {
    location: requirement.location || null,
    cities: cities.map((c) => c.label),
    threshold: LOCATION_STRONG,
    canAdd: !!perms.pipelineEdit && requirementIsLive(requirement.status),
  };
  if (!cities.length) return res.json({ ...base, total: 0, strong: 0, alreadyLinked: 0, byCity: [], rows: [] });
  const keys = cities.map((c) => c.key);
  const scope = candidateWhere(req.user);
  const [byLoc, byPref, linked] = await Promise.all([
    prisma.candidate.groupBy({ by: ['location'], where: scope, _count: { _all: true } }),
    prisma.candidate.groupBy({ by: ['preferredLocation'], where: scope, _count: { _all: true } }),
    prisma.application.findMany({ where: { requirementId: requirement.id }, select: { candidateId: true } }),
  ]);
  const locValues = valuesInCities(byLoc.map((g) => g.location), keys);
  const prefValues = valuesInCities(byPref.map((g) => g.preferredLocation), keys);
  const or = [
    ...(locValues.length ? [{ location: { in: locValues } }] : []),
    ...(prefValues.length ? [{ preferredLocation: { in: prefValues } }] : []),
  ];
  if (!or.length) return res.json({ ...base, total: 0, strong: 0, alreadyLinked: 0, byCity: cities.map((c) => ({ city: c.label, count: 0 })), rows: [] });
  const found = await prisma.candidate.findMany({
    where: { AND: [scope, { OR: or }] },
    select: { ...MATCH_CANDIDATE_SELECT, phone: true },
  });
  const linkedIds = new Set(linked.map((a) => a.candidateId));
  const scored = found.map((c) => {
    const m = computeMatch(c, requirement);
    const inCities = [...new Set([...citiesOf(c.location), ...citiesOf(c.preferredLocation)].filter((x) => keys.includes(x.key)).map((x) => x.label))];
    return { c, overall: m.overall, skillsPct: m.skillsPct, matchedSkills: m.matchedSkills, inCities };
  });
  const byCity = cities.map((ct) => ({ city: ct.label, count: scored.filter((x) => x.inCities.includes(ct.label)).length }));
  const strong = scored.filter((x) => x.overall >= LOCATION_STRONG);
  const rows = scored
    .filter((x) => !linkedIds.has(x.c.id))
    .sort((a, b) => b.overall - a.overall)
    .slice(0, 20)
    .map((x) => ({
      id: x.c.id, name: x.c.name, location: x.c.location, preferredLocation: x.c.preferredLocation,
      experienceYears: x.c.experienceYears, skills: x.c.skills,
      match: x.overall, skillsPct: x.skillsPct, matchedSkills: x.matchedSkills, cities: x.inCities,
      strong: x.overall >= LOCATION_STRONG,
    }));
  // REJECTIONS (spec 2026-10-03 §A1): "Do not use" is blocked in every match
  // list — flagged here, refused by POST /applications.
  const rjIx = await require('../utils/rejections').index(); // eslint-disable-line global-require
  rows.forEach((r) => { r.doNotUse = rjIx.doNotUse.get(r.id) || null; r.rejectedTimes = (rjIx.byCandidate.get(r.id) || []).length; });
  return res.json({
    ...base,
    total: scored.length,
    strong: strong.length,
    strongNotLinked: strong.filter((x) => !linkedIds.has(x.c.id)).length,
    alreadyLinked: scored.filter((x) => linkedIds.has(x.c.id)).length,
    byCity,
    rows,
  });
});

// Suggested candidates for this requirement — everyone not already in the
// pipeline who clears the match threshold, ranked, with the reasons behind the
// score. Mirrors the prototype's matchingCandidatesFor()/matchingCandidatesView().
router.get('/:id/matching-candidates', requirePerm('ats', 'requirements', 'Matching Candidates', 'view'), async (req, res) => {
  const requirement = req.requirement;
  const [candidates, linked] = await Promise.all([
    // Only the columns the matcher (utils/matching.js) and the table read —
    // not every column of 16,900 candidates.
    // SCOPED (review #3 §17 access audit): suggestions are drawn from the
    // candidates this login may see — the same rule as the candidate list and
    // GET /:id/candidate-search — never another team's candidates.
    prisma.candidate.findMany({ where: candidateWhere(req.user), select: MATCH_CANDIDATE_SELECT }),
    prisma.application.findMany({ where: { requirementId: requirement.id }, select: { candidateId: true } }),
  ]);

  // The prototype's requirement detail lists suggestions down to 50%, while the
  // "Matching Candidates" count tile only counts those at or above 70%.
  let ranked = rankCandidates(candidates, requirement, {
    excludeIds: new Set(linked.map((a) => a.candidateId)),
    threshold: req.query.threshold ? Number(req.query.threshold) : SUGGESTION_THRESHOLD,
  });
  // Salary (2026-10-13): counts for the chips, and the two optional filters (both OFF unless asked):
  // ?hideAbove=1 leaves out people who want more than the client's maximum (not-known salaries stay);
  // ?salaryWithin=1 keeps only people inside the budget. Sort ?sort=salary = by the Salary fit %.
  const restricted = FB.isRestricted(req.user);
  const flag = (v) => /^(1|true|yes)$/i.test(String(v || ''));
  const salaryCounts = FB.salaryCounts(ranked.map((c) => c.match));
  const budget = require('../utils/salaryFit').budgetOf(requirement); // eslint-disable-line global-require
  const salaryInfo = { hasBudget: budget.state === 'set', budgetText: budget.state === 'set' ? budget.text : null, counts: salaryCounts };
  ranked = require('../utils/resumeMatch').salaryFilter(ranked, { hideAbove: flag(req.query.hideAbove), salaryWithin: flag(req.query.salaryWithin) }); // eslint-disable-line global-require
  if (!restricted && req.query.sort === 'salary') ranked = ranked.slice().sort((a, b) => ((b.match.salPct ?? -1) - (a.match.salPct ?? -1)) || (b.match.overall - a.match.overall));
  // The BDE team gets a rounded total, a label and the Salary word only; everyone else the four-part breakdown.
  const shapeRow = (c) => ({ ...c, match: FB.shapeMatch(c.match, restricted) });
  // ?limit=N — the detail page's shape: the top N plus the counts, instead of
  // shipping every one of thousands of suggestions to draw eight of them.
  if (req.query.limit) {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    return res.json({
      rows: ranked.slice(0, limit).map(shapeRow),
      total: ranked.length,
      strong: ranked.filter((c) => c.match.overall >= MATCH_THRESHOLD).length,
      threshold: MATCH_THRESHOLD,
      salary: salaryInfo,
    });
  }
  return res.json(ranked.map(shapeRow));
});

// §23 — THE REQUIREMENT'S ACTIVITY: who did what, when, and why. One feed
// from two sources, newest first:
//   * the requirement's own audit rows — created, edited (one row per field),
//     assigned, status changes, job postings;
//   * the stage events of its applications — candidate added, moved to TL
//     Review, BDE sent to client, client shortlisted, interview scheduled,
//     rejected (with the reason) …
// Person ids in assignment rows are shown as names. A client login sees only
// the requirement's own rows, never names or internal reasons.
const ID_LIKE = /^c[a-z0-9]{20,}$/;
router.get('/:id/activity', async (req, res) => {
  const forClient = isClient(req.user);
  const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 100));
  const id = req.requirement.id;
  const [audits, events] = await Promise.all([
    prisma.auditLog.findMany({
      where: { entity: { in: ['Requirement', 'RequirementPosting'] }, entityId: id },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
    forClient ? [] : prisma.applicationStageEvent.findMany({
      where: { application: { requirementId: id } },
      select: {
        id: true, createdAt: true, action: true, fromStage: true, toStage: true, actorName: true, actorRole: true,
        comment: true, reasonCategory: true, reasonDetail: true, candidate: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
  ]);
  // Names for any person id an assignment row recorded.
  const tokens = new Set();
  audits.forEach((a) => [a.fromValue, a.toValue].forEach((v) => String(v || '').split(/[\s/,]+/).forEach((t) => { if (ID_LIKE.test(t)) tokens.add(t); })));
  const names = tokens.size
    ? new Map((await prisma.user.findMany({ where: { id: { in: [...tokens] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]))
    : new Map();
  const humanise = (v) => (v ? String(v).replace(/c[a-z0-9]{20,}/g, (t) => names.get(t) || t) : v);

  const items = [
    ...audits.map((a) => ({
      id: `a-${a.id}`,
      kind: a.entity === 'RequirementPosting' ? 'posting' : 'requirement',
      action: a.entity === 'RequirementPosting' ? `${a.action} — ${a.fromValue}` : a.action,
      fromValue: a.entity === 'RequirementPosting' ? null : humanise(a.fromValue),
      toValue: humanise(a.toValue),
      // followup_: Edit Requirement writes one row per changed field, so the
      // trail can say "Job Title: Staff Nurse → Staff Nurse (ICU)".
      field: a.field,
      fieldLabel: a.fieldLabel,
      reason: forClient ? null : a.reason,
      createdAt: a.createdAt,
      by: forClient ? null : (a.user ? a.user.name : (a.actorName || 'System')),
    })),
    ...events.map((e) => ({
      id: `e-${e.id}`,
      kind: 'candidate',
      action: e.action,
      candidateId: e.candidate ? e.candidate.id : null,
      candidateName: e.candidate ? e.candidate.name : null,
      fromValue: e.fromStage ? stageLabel(e.fromStage) : null,
      toValue: e.toStage ? stageLabel(e.toStage) : null,
      reason: [e.reasonCategory, e.reasonDetail, e.comment].filter(Boolean).join(' — ') || null,
      createdAt: e.createdAt,
      by: e.actorName || 'System',
      role: e.actorRole || null,
    })),
  ].sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt)).slice(0, limit);
  res.json(items);
});

// Every field the prototype's collectRequirementForm() (line 7062) gathers,
// plus the clireq assignment chain and portal sync. Section letters match the
// prototype's Create Requirement modal headings: A Basic Information,
// B Client Information, C Job Description, D Job Conditions, E Compensation,
// F Assignment, G Job Posting.
const REQUIREMENT_FIELDS = [
  'title', 'description', 'department', 'priority', 'openings', 'closingDate', 'internal',
  'jobDescription', 'responsibilities', 'qualifications', 'education', 'skills', 'goodToHaveSkills',
  'employmentType', 'workMode', 'location', 'preferredLocation', 'experience', 'relevantExperience',
  'joiningTimeline', 'noticePeriodMax', 'jobPreference',
  'salaryType', 'currency', 'salary',
  'recruiterId', 'bdeId', 'tl', 'stl', 'postingSources',
  // clireq
  'tlId', 'stlId', 'recruiterIds', 'targetDate', 'accountManager', 'portalSyncStatus',
  // spec D: master Qualification / Specialisation (the old free text stays as it was)
  'qualificationId', 'specialisationId',
];

function pickRequirement(body) {
  const data = {};
  for (const key of REQUIREMENT_FIELDS) {
    if (body[key] === undefined) continue;
    if (key === 'openings') data.openings = Number(body.openings) || 1;
    else if (key === 'internal') data.internal = Boolean(body.internal);
    // "— Not assigned —" arrives as an empty string; a relation field has to be
    // null, not '', or the write fails on a foreign key that does not exist.
    else if (['recruiterId', 'bdeId', 'tlId', 'stlId', 'qualificationId', 'specialisationId'].includes(key)) data[key] = body[key] || null;
    else if (key === 'department' && Array.isArray(body.departments)) continue; // the list below decides (first = primary)
    else if (key === 'recruiterIds') {
      data.recruiterIds = Array.isArray(body.recruiterIds)
        ? body.recruiterIds.filter(Boolean).join(',')
        : (body.recruiterIds || null);
    } else data[key] = body[key];
  }
  // SEVERAL DEPARTMENTS (2026-10-13): body.departments = ['Medical','Manufacturing']; the first is the PRIMARY
  // (Requirement.department), the rest are kept as extras (utils/reqDepartments.js).
  if (Array.isArray(body.departments)) {
    const list = RD.clean(body.departments);
    if (list.length) data.department = list[0];
  }
  // SEVERAL TEAM LEADS (2026-10-14): body.tlIds = [main, also, also]; the first is Requirement.tlId, the rest live in utils/reqTeamLeads.js.
  if (Array.isArray(body.tlIds)) {
    const tls = RT.clean(body.tlIds);
    data.tlId = tls[0] || null;
    if (!tls.length) data.tl = null;
  }
  return data;
}
// The extra team leads the body asks for (undefined = not touched).
function extraTlsOf(body) {
  if (!body || !Array.isArray(body.tlIds)) return undefined;
  return RT.clean(body.tlIds).slice(1);
}
// Every team lead must be an active TL (the same list the picker shows); the ones already on the job stay allowed.
// Returns { error } or { names: Map(id -> name) }.
async function checkTlTeam(list, before) {
  const ids = RT.clean(list);
  if (ids.length > RT.MAX_TLS) return { error: `A requirement can have at most ${RT.MAX_TLS} team leads.` };
  if (!ids.length) return { names: new Map() };
  const ok = new Set((await allTlBench()).map((t) => t.id));
  if (before) [before.tlId, ...RT.extrasOf(before.id)].forEach((id) => id && ok.add(id));
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const bad = ids.find((id) => !ok.has(id) || !names.has(id));
  if (bad) return { error: `${names.get(bad) || 'One of the people you picked'} is not an active team lead (they may have left, or are not a TL). Untick them and pick again.` };
  return { names };
}
// The extra departments the body asks for (undefined = not touched).
function extraDeptsOf(body) {
  if (!body || !Array.isArray(body.departments)) return undefined;
  return RD.clean(body.departments).slice(1);
}

// REQ-0001, REQ-0002 … the human-facing Requirement ID (utils/requirementCode.js, shared with the Excel import).
const { nextRequirementCode } = require('../utils/requirementCode');

// Tell the people now on the chain that they have been given the requirement.
async function notifyAssignment(requirement, actorId, verb = 'assigned to you') {
  const ids = [requirement.recruiterId, requirement.bdeId, requirement.tlId, requirement.stlId,
    ...csv(requirement.recruiterIds), ...RT.extrasOf(requirement.id)];
  // And the TL of each assigned recruiter's SEAT (Positions -> reportsTo):
  // the team lead hears that one of their seats was given work even when the
  // requirement does not name them as its TL.
  const seatLeads = await teamLeadUserIdsFor([requirement.recruiterId, ...csv(requirement.recruiterIds)]).catch(() => []);
  seatLeads.forEach((id) => { if (!ids.includes(id)) ids.push(id); });
  // the TL with no recruiter on it yet hears what to do next (founder 2026-10-29): post it, and pick who gets the responses
  const tlTodo = requirement.tlId && !requirement.recruiterId && !csv(requirement.recruiterIds).length;
  // THE CLIENT'S NAME IN THE NOTICE (founder 2026-12-03: "ey client oo clients names kuda vundali")
  const clientName = requirement.internal ? 'TeamLink (internal)'
    : (requirement.client && requirement.client.name)
      || (requirement.clientId ? ((await prisma.client.findUnique({ where: { id: requirement.clientId }, select: { name: true } }).catch(() => null)) || {}).name : null)
      || null;
  const forWhom = clientName ? ` — ${clientName}` : '';
  await notifyUsers(ids.filter((id) => !(tlTodo && id === requirement.tlId)), {
    title: `Requirement ${requirement.reqCode || requirement.title} ${verb}`,
    message: `${requirement.title}${forWhom} — ${requirement.department || 'no department'}.`,
    exceptUserId: actorId,
    open: `/requirements/${requirement.id}`,
  });
  if (tlTodo) {
    await notifyUsers([requirement.tlId], {
      title: `You got a new requirement: ${requirement.reqCode || requirement.title}`,
      message: `${requirement.title}${forWhom} — post it anywhere you want. While posting, pick the recruiter who gets all its responses.`,
      exceptUserId: actorId,
      open: `/requirements/${requirement.id}`,
    });
  }
}

// AN INTERNAL REQUIREMENT HAS NO CLIENT — BUT THE ROW MUST NAME ONE.
// Requirement.clientId is required, so hiring for TeamLink itself is filed
// under one client record that stands for the company: found by type, made
// once if it is missing, and reused by every internal requirement after.
async function internalClientId() {
  const existing = await prisma.client.findFirst({ where: { clientType: 'Internal' }, select: { id: true } });
  if (existing) return existing.id;
  const company = await prisma.company.findFirst().catch(() => null);
  const name = `${(company && (company.name || company.legalName)) || 'TeamLink Consultants'} — Internal Hiring`;
  const clientCode = await require('../utils/autoNumber').nextClientNumber(); // eslint-disable-line global-require
  const made = await prisma.client.create({ data: { name, clientType: 'Internal', status: 'Active', priority: 'Medium', clientCode } });
  return made.id;
}

// Every person the form names must be a real login, checked BEFORE the write,
// so a stale pick gets a sentence instead of a foreign-key failure.
async function badAssignee(data) {
  const fields = [['recruiterId', 'recruiter'], ['bdeId', 'BDE'], ['tlId', 'TL'], ['stlId', 'STL']];
  const ids = [...fields.map(([f]) => data[f]), ...csv(data.recruiterIds)].filter(Boolean);
  if (!ids.length) return null;
  const found = new Set((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((u) => u.id));
  const missing = fields.find(([f]) => data[f] && !found.has(data[f]));
  if (missing) return `The selected ${missing[1]} is no longer on file — pick them again.`;
  if (csv(data.recruiterIds).some((id) => !found.has(id))) return 'One of the co-recruiters is no longer on file — untick and pick again.';
  return null;
}

// The checks every save shares, as sentences a person can act on. Returns the
// first problem, or null. `creating` adds the checks that only make sense on a
// new requirement (a closing date already in the past).
const PRIORITY_VALUES = ['Low', 'Medium', 'High', 'Urgent'];
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(new Date(v).getTime());
function requirementProblem(body, data, { creating = false } = {}) {
  if (body.openings !== undefined && body.openings !== '') {
    const n = Number(body.openings);
    if (!Number.isInteger(n) || n < 1 || n > 999) return 'Number of Openings must be a whole number from 1 to 999.';
  }
  if (data.priority && !PRIORITY_VALUES.includes(data.priority)) return `Priority must be one of ${PRIORITY_VALUES.join(', ')}.`;
  for (const [key, label] of [['closingDate', 'Closing Date'], ['targetDate', 'Target Date']]) {
    if (data[key] && !isDay(data[key])) return `${label} is not a valid date — pick it from the calendar.`;
  }
  if (creating) {
    const today = new Date().toISOString().slice(0, 10);
    if (data.closingDate && data.closingDate < today) return 'Closing Date is in the past — pick today or a later date.';
    if (data.targetDate && data.targetDate < today) return 'Target Date is in the past — pick today or a later date.';
  }
  return null;
}

// The seat (Position) a recruiter sits in today — a requirement given to
// MED-1 stays MED-1 work after the person in MED-1 changes (schema note on
// Requirement.positionId). Null when they hold no seat.
async function seatOfRecruiter(userId) {
  if (!userId) return null;
  const row = await prisma.positionAssignment.findFirst({
    where: { toDate: null, employee: { userId } },
    orderBy: { fromDate: 'desc' },
    select: { position: { select: { id: true, code: true } } },
  });
  return row && row.position ? row.position : null;
}

// REQUEST A JOB (per-role spec 2026-10-03) — a BDE no longer creates a job;
// they ask for one for THEIR client. Saved as a DRAFT a Manager / Admin
// activates (utils/requirementRequest.js).
// 2026-10-13: ONE rule says who may ask (utils/jobCreateRule.js: BDE, BDE TL, Manager, Asst Manager, Admin); a TL / STL /
// Recruiter gets the plain sentence and the "Ask the client manager to add a job" button instead.
async function askForJob(req, res, body) {
  const clientId = String((body && body.clientId) || '');
  const kind = JC.kindOf(req.user);
  // A BDE (desk or team lead) works THEIR clients; a Manager / Asst Manager the clients of their area; an Admin any client.
  const where = ['manager', 'am'].includes(kind) ? clientPickerWhere(req.user) : clientWhere(req.user);
  const own = clientId && await prisma.client.findFirst({ where: { AND: [{ id: clientId }, where] }, select: { id: true } });
  // A desk BDE raises a job only for THEIR OWN client, not a colleague's of the same desk (spec 2026-10-10).
  if (!own || (!['bde', 'bdeTl'].includes(kind) && !require('../utils/clientLifecycle').ownsClient(req.user, own))) { // eslint-disable-line global-require
    return res.status(403).json({ error: kind === 'bde' || kind === 'bdeTl' ? 'Pick one of your own clients for this request.' : 'Pick a client from your list for this request.', field: 'clientId' });
  }
  const via = { admin: 'Admin', manager: 'Manager', am: 'Assistant Manager' }[kind] || 'BDE';
  // eslint-disable-next-line global-require
  const out = await require('../utils/requirementRequest').createRequirementRequest(body, { user: req.user, via });
  return res.status(out.status).json(out.body);
}
router.post('/requests', JC.requireJobCreate({ needs: 'any' }), requirePerm('ats', 'requirements', 'Requirement Request', 'create'), async (req, res) => askForJob(req, res, req.body));

// "ASK THE CLIENT MANAGER TO EDIT OR CLOSE THIS JOB" (2026-10-13): a TL / STL / Recruiter on a job in their scope.
router.post('/:id/ask-change', async (req, res, next) => {
  try {
    if (!JC.mayAskToAdd(req.user)) return res.status(JC.mayManageJobs(req.user) ? 409 : 403).json(JC.mayManageJobs(req.user) ? { error: 'You can change this requirement yourself.' } : JC.MANAGE_BODY);
    const out = await require('../utils/jobAsk').askChange(req.user, req.requirement, req.body); // eslint-disable-line global-require
    return res.status(out.status).json(out.body);
  } catch (err) { return next(err); }
});

// "ASK THE CLIENT MANAGER TO ADD A JOB" (2026-10-13): a TL / STL / Recruiter cannot create a job; they tell the client
// manager (BDE) what they need. A bell (+ mail when connected) goes to the client's BDE, else the desk BDE, else the BDE TL
// (utils/jobAsk.js). Only what was typed is sent; once per request.
router.post('/ask-add', async (req, res, next) => {
  try {
    if (!JC.mayAskToAdd(req.user)) {
      if (JC.canCreateJob(req.user, {}).allowed) return res.status(409).json({ error: 'You can add this requirement yourself: press "Request requirement".' });
      return res.status(403).json(JC.BODY);
    }
    if (!(await can(req.user, 'ats', 'requirements', 'Requirement List', 'view'))) return res.status(403).json({ error: "This action isn't included in your role's permissions" });
    const out = await require('../utils/jobAsk').ask(req.user, req.body, { // eslint-disable-line global-require
      clientVisible: async (id) => !!(await prisma.client.findFirst({ where: { AND: [{ id }, clientPickerWhere(req.user)] }, select: { id: true } })),
    });
    return res.status(out.status).json(out.body);
  } catch (err) { return next(err); }
});

// What a request needs from a full job body (the BDE / Manager "request a job" draft carries the main fields only).
const requestBodyOf = (b) => {
  const x = b || {};
  return {
    title: x.title, clientId: x.clientId, department: x.department, openings: x.openings, location: x.location, skills: x.skills,
    experience: x.experience, jobDescription: x.jobDescription || x.description, salary: x.salary, closingDate: x.closingDate,
    notes: x.notes, joinBy: x.joinBy, salaryMonthlyMin: x.salaryMonthlyMin, salaryMonthlyMax: x.salaryMonthlyMax,
    // the twin check (utils/jobDupGuard.js): what it compares, and the "Create anyway" answer
    specialisation: x.specialisation, employmentType: x.employmentType, duplicateOverride: x.duplicateOverride, duplicateReason: x.duplicateReason,
  };
};
// HR raises TeamLink's OWN openings: the body says internal, or names no client at all.
const hrInternalIntent = (req) => !!req.body && (req.body.internal === true || req.body.internal === 'true' || !req.body.clientId);

// One click = one job: the form's one-time Idempotency-Key (utils/idempotency.js).
// 2026-10-13: creating a job is the BDE team's and above (utils/jobCreateRule.js). Super Admin / Admin create it as sent;
// HR creates INTERNAL jobs only; a BDE / BDE TL / Manager / Asst Manager send the same body as a REQUEST (a draft a lead
// opens, exactly like "Request job"); a TL / STL / Recruiter / anyone else gets the plain 403.
router.post('/', JC.requireJobCreate({ needs: 'any', internalOf: hrInternalIntent }), require('../utils/idempotency').idempotent('requirement'), async (req, res) => { // eslint-disable-line global-require
  if (req.jobCreate && req.jobCreate.mode === 'request') return askForJob(req, res, requestBodyOf(req.body));
  const { status } = req.body;
  let { clientId } = req.body;
  const data = pickRequirement(req.body);
  if (atsViewRole(req.user) === 'bde') data.postingSources = 'None'; // a BDE sends to the team leads; they post it
  await require('../utils/openVocab').applyJob(req, data, null); // typed Education / Qualification / Specialization (2026-10-14) // eslint-disable-line global-require
  // INTERNAL HR raises INTERNAL jobs only (per-role spec 2026-10-03) — never
  // a client requirement, whatever the form sent.
  if (scopeOf(req.user).atsRole === 'HR' && !scopeOf(req.user).global) { data.internal = true; data.bdeId = null; }
  // Prototype saveNewRequirement(): title, full job description and at least
  // one mandatory skill are required unless the requirement is saved as Draft.
  if (!String(data.title || '').trim()) return res.status(400).json({ error: 'Enter a requirement title.', field: 'title' });
  data.title = String(data.title).trim();
  const asDraft = status === 'DRAFT';
  if (!asDraft) {
    if (!String(data.jobDescription || data.description || '').trim()) {
      return res.status(400).json({ error: 'Enter the full job description (or use Save for later to finish it).', field: 'jobDescription' });
    }
    if (!String(data.skills || '').trim()) {
      return res.status(400).json({ error: 'Enter at least one mandatory skill (comma separated).', field: 'skills' });
    }
    if (!String(data.department || '').trim()) return res.status(400).json({ error: 'Select a department.', field: 'department' });
  }
  const problem = requirementProblem(req.body, data, { creating: true });
  if (problem) return res.status(400).json({ error: problem });

  // An internal requirement carries no client; a client requirement must name one.
  if (!data.internal && !clientId) {
    return res.status(400).json({ error: 'Select a client for a client requirement (or choose Requirement Type: Internal Requirement).', field: 'clientId' });
  }
  if (data.internal) clientId = await internalClientId();
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return res.status(400).json({ error: 'That client is no longer on file — select the client again.', field: 'clientId' });
  // "BDE" is a desk, not a hiring department (founder 2026-11-30 check: a BDE's job was saved under "BDE"): the client's own department
  if (!data.internal && client.ownerDepartment && require('../utils/bdeDesk').canonicalDepartment(data.department) === 'BDE') data.department = client.ownerDepartment; // eslint-disable-line global-require
  // A PAUSED / ARCHIVED client takes no new requirement (409).
  const pausedRefusal = data.internal ? null : clientNewWorkRefusal(client, 'a new requirement');
  if (pausedRefusal) return res.status(409).json({ ...pausedRefusal, field: 'clientId' });
  // A client the caller cannot see is not one they can raise work for.
  if (!data.internal && !(await prisma.client.findFirst({ where: { AND: [{ id: clientId }, clientPickerWhere(req.user)] }, select: { id: true } }))) {
    return res.status(403).json({ error: 'That client is outside your scope — pick one of the clients in your list.', field: 'clientId' });
  }
  if (data.internal) data.bdeId = null;
  // a desk BDE creates a job for THEIR OWN client only, not a colleague's of the same desk (spec 2026-10-10)

  // B9.1 DUPLICATE JOB. The import-time rule (same client + same title, plus
  // the location) on the form too: an OPEN job like this one already exists →
  // 409 with that job; "Create anyway" needs a reason, which is audited.
  // Never for Save Draft.
  // 2026-10-13: the full duplicate-jobs rule (utils/jobDupGuard.js): a twin of this job on the same client -> a plain card with
  // Open the existing job / Add openings / Create anyway / Cancel (409 DUPLICATE_JOB with the matches).
  let dupNote = null;
  let dupGuard = null;
  if (!asDraft && !data.internal) {
    dupGuard = await require('../utils/jobDupGuard').guardCreate({ ...req.body, ...data, clientId }, { user: req.user, door: 'Add requirement' }); // eslint-disable-line global-require
    if (dupGuard.block) return res.status(dupGuard.block.status).json(dupGuard.block.body);
    if (dupGuard.override && dupGuard.matches.length) {
      const first = dupGuard.matches[0];
      dupNote = { existing: { id: first.id, reqCode: first.reqCode, title: first.title }, reason: dupGuard.reason || 'Created anyway: a different requirement' };
    }
  }

  // THE CREATOR STAYS ON THEIR OWN REQUIREMENT. Scope is the assignment chain
  // (utils/scope.js), so a TL who raised a requirement without naming a TL —
  // or naming another team's recruiter — could not see it the moment it was
  // saved. Whoever raises it is put on the chain in their own role when that
  // slot is empty; an explicit choice is never overridden.
  const role = scopeOf(req.user).atsRole;
  if (role === 'TL' && !data.tlId && !data.internal && !isBdeTlUser(req.user)) { data.tlId = req.user.id; data.tl = data.tl || req.user.name || null; }
  if (role === 'STL' && !data.stlId) { data.stlId = req.user.id; data.stl = data.stl || req.user.name || null; }
  if ((role === 'BDE' || isBdeTlUser(req.user)) && !data.internal && !data.bdeId) data.bdeId = req.user.id;
  // A department with ONE team lead gives that TL to the job (default TL).
  const autoTl = await defaultTl.applyDefault(data);
  if (data.internal) { data.tlId = null; data.tl = null; }

  const assigneeProblem = await badAssignee(data);
  if (assigneeProblem) return res.status(400).json({ error: assigneeProblem });
  const newExtraTls = data.internal ? undefined : extraTlsOf(req.body);
  if (!data.internal && Array.isArray(req.body.tlIds)) {
    const tlCheck = await checkTlTeam(req.body.tlIds, null);
    if (tlCheck.error) return res.status(400).json({ error: tlCheck.error });
    if (data.tlId) data.tl = tlCheck.names.get(data.tlId) || data.tl || null;
  }

  // The recruiter's SEAT, so the work is filed under the position as well as
  // the person (positions are permanent — utils/positionScope.js).
  const seat = await seatOfRecruiter(data.recruiterId);
  if (seat) { data.positionId = seat.id; data.positionCode = seat.code; }

  // THE AGREEMENT GATE. A client requirement cannot go live until its client's
  // agreement is ACTIVE. Rather than refusing the save outright it now parks
  // the requirement in AGREEMENT_CHECK, which is the state the workflow names:
  //   Draft -> Agreement Check -> Open -> ...
  let requirementStatus = 'DRAFT';
  let gateNote = null;
  if (!asDraft) {
    if (data.internal) requirementStatus = 'OPEN';
    else if (!agreementIsActive(client.agreementStatus)) {
      requirementStatus = 'AGREEMENT_CHECK';
      gateNote = await agreementGateNote(req.user, client);
    } else {
      requirementStatus = 'OPEN';
    }
  }
  // A requirement that already names a recruiter starts one step further on.
  if (requirementStatus === 'OPEN' && (data.recruiterId || csv(data.recruiterIds).length)) {
    requirementStatus = 'RECRUITER_ASSIGNED';
  }

  const requirement = await prisma.requirement.create({
    data: {
      ...data,
      clientId,
      hiringType: data.internal ? 'TeamLink Internal Hire' : 'Client Placement',
      reqCode: await nextRequirementCode(),
      priority: data.priority || 'Medium',
      status: requirementStatus,
      description: data.description || data.jobDescription || data.title,
    },
  });
  await logAudit({
    userId: req.user.id, action: 'Requirement created', entity: 'Requirement',
    entityId: requirement.id, toValue: requirementStatus,
  });
  if (autoTl) {
    await logAudit({
      userId: req.user.id, action: 'Default team lead set', entity: 'Requirement', entityId: requirement.id,
      toValue: autoTl.name, reason: `Automatic: ${requirement.department || 'the department'} has one team lead`,
    });
  }
  if (dupNote) {
    await logAudit({
      userId: req.user.id, action: 'Duplicate requirement created anyway', entity: 'Requirement', entityId: requirement.id,
      fromValue: `${dupNote.existing.reqCode || dupNote.existing.id} · ${dupNote.existing.title}`, toValue: requirement.reqCode, reason: dupNote.reason,
    });
  }
  if (dupGuard && dupGuard.override) await require('../utils/jobDupGuard').afterCreate(requirement, dupGuard.matches, { user: req.user, reason: dupGuard.reason, door: 'Add requirement' }); // eslint-disable-line global-require
  const extraDepts = extraDeptsOf(req.body);
  if (extraDepts && extraDepts.length) await RD.setExtras(requirement.id, requirement.department, extraDepts);
  if (newExtraTls && newExtraTls.length) {
    await RT.setExtras(requirement.id, requirement.tlId, newExtraTls);
    await logAudit({ userId: req.user.id, action: 'Team leads set', entity: 'Requirement', entityId: requirement.id, toValue: [requirement.tlId, ...newExtraTls].join(', '), reason: 'Several team leads on a new requirement' });
  }
  await notifyAssignment(requirement, req.user.id);
  // A requirement that is live the moment it is saved is posted on every
  // source now; one parked at Draft / Agreement Check posts when it goes live.
  await pushToPortal(requirement, { user: req.user, trigger: 'create' });
  const unsignedAsk = requirementStatus === 'AGREEMENT_CHECK' && JC.mayManageJobs(req.user) && !agreementPrivacy.blindTo(req.user) ? await UO.askFor(req.user, requirement, client) : undefined;
  res.status(201).json({ ...requirement, departments: RD.departmentsOf(requirement), tlIds: RT.tlsOf(requirement), gateNote, unsignedAsk, agreementStatus: normalizeAgreementStatus(client.agreementStatus) });
});

// EXACTLY WHAT TO DO when a client requirement is held at the agreement gate
// — the steps for someone who can complete the agreement, and who to ask for
// someone who cannot (Agreement Lifecycle is Super Admin / Admin; the client
// record itself is the client desk's).
const AGREEMENT_LABELS = {
  DRAFT: 'Made', SENT: 'Sent', VIEWED: 'Viewed', CLIENT_CONFIRMATION_PENDING: 'Client Confirmation Pending',
  SIGNED: 'Signed (not yet activated)', ACTIVE: 'Active', EXPIRED: 'Expired', REJECTED: 'Rejected',
};
// The next step on the client's agreement, as a sentence (Agreement tab of
// Requirement Detail, and the gate note below).
function agreementStepText(client) {
  const status = normalizeAgreementStatus(client && client.agreementStatus);
  if (status === 'ACTIVE') return 'Nothing — the agreement is Active, so this requirement may go live.';
  return {
    DRAFT: client && client.agreementDocument
      ? 'Send to Client, the client signs, then Activate Agreement'
      : 'Generate Agreement, Send to Client, the client signs, then Activate Agreement',
    SENT: 'wait for the client to sign (Resend if needed), then Activate Agreement',
    VIEWED: 'wait for the client to sign (Request Client Confirmation if needed), then Activate Agreement',
    CLIENT_CONFIRMATION_PENDING: 'wait for the client to sign, then Activate Agreement',
    SIGNED: 'press Activate Agreement',
    EXPIRED: 'Regenerate the agreement, Send to Client, the client signs, then Activate Agreement',
    REJECTED: 'Regenerate or upload a new agreement, Send to Client, the client signs, then Activate Agreement',
  }[status] || 'complete the agreement';
}

async function agreementGateNote(user, client) {
  // A TL / STL / Recruiter / HR login hears no agreement wording (user, 2026-10-12): the job is simply on hold.
  if (agreementPrivacy.blindTo(user)) return `Saved for later. ${agreementPrivacy.HOLD_MESSAGE}`;
  const status = normalizeAgreementStatus(client.agreementStatus);
  const label = AGREEMENT_LABELS[status] || status;
  const [manage, desk] = await Promise.all([
    can(user, 'ats', 'clients', 'Agreement Lifecycle', 'edit'),
    can(user, 'ats', 'clients', 'Client List', 'view'),
  ]);
  const step = agreementStepText(client);
  const head = `Saved at Agreement Check — not live yet, because the service agreement with ${client.name} is ${label}.`;
  const tail = 'When the agreement is Active, open this requirement and press Activate Requirement.';
  // ALREADY SIGNED, only not in TeamLink (founder 2026-10-31: "already agreements sign ayipoyi unnai, malli endhuku starting
  // process chupisthundhi" - clients brought in from the sheets have no agreement record yet): the papers make it Active.
  const signedPath = ` Already signed on paper or in DigiLocker? Open View agreement for ${client.name} and upload the signed agreement with Vasu sir's confirmation, or the TeamLink and client eSigned copies; it turns Active by itself.`;
  if (manage) return `${head} To make it live: Clients → ${client.name} → Agreement tab → ${step}.${signedPath} ${tail}`;
  if (desk) return `${head} An Admin must complete it (Clients → ${client.name} → Agreement tab → ${step}).${signedPath} ${tail}`;
  return `${head} Ask the BDE or an Admin who owns ${client.name} to complete the agreement. ${tail}`;
}

// ---------------------------------------------------------------------------
// EDIT REQUIREMENT.
//
// Open a saved requirement and change its fields. The screen reuses the
// Create Requirement form (frontend/src/components/RequirementForm.jsx — one
// form, two modes), and this endpoint is the same PUT it always was, with two
// things it was missing:
//
//   1. THE ASSIGNMENT CHAIN IS NOT AN EDIT. tlId / stlId / recruiterId /
//      recruiterIds / bdeId / accountManager decide WHO CAN SEE THIS RECORD
//      (utils/scope.js requirementWhere). Changing them is a scope change, so
//      it needs the `assign` action, not `edit` — the same split POST
//      /:id/assign already enforces. A recruiter holds `edit` on requirements
//      they are assigned and does NOT hold `assign`; before this, `edit`
//      quietly carried the whole chain with it and a recruiter could have
//      handed their own requirement to somebody else, or taken someone
//      else's co-recruiter seat, through the edit form.
//
//   2. A FIELD-LEVEL AUDIT TRAIL. "Requirement updated" with no values told
//      nobody anything. Every changed field is now one row —
//      Field · Old Value · New Value · Changed By · Changed At — written by
//      the same utils/audit.js logFieldChanges() the employee lifecycle uses.
// ---------------------------------------------------------------------------

// The fields that decide scope. Kept next to the rule they serve.
const ASSIGNMENT_FIELDS = ['recruiterId', 'bdeId', 'tlId', 'stlId', 'recruiterIds', 'accountManager'];

// FULL EDIT: moving a job to another client, or flipping it between a client job and TeamLink's own (internal) job.
// Guards: an invoice already raised on the job keeps its client (refused, plain words); the new client must be one the login may raise
// work for and must not be paused / archived; a LIVE job moved to a client whose agreement is not Active goes back to waiting for the
// agreement (it never goes live around the gate). People already on the job keep their step. Returns { status, body } to refuse, or null.
async function fullEditClientMove(user, before, data, body) {
  const wantInternal = body.internal === undefined ? !!before.internal : Boolean(body.internal);
  let wantClient = body.clientId !== undefined && body.clientId !== '' ? body.clientId : before.clientId;
  if (wantInternal) wantClient = await internalClientId();
  const typeChanged = wantInternal !== !!before.internal;
  const clientChanged = !!wantClient && wantClient !== before.clientId;
  if (!typeChanged && !clientChanged) { delete data.clientId; delete data.internal; return null; }
  // Making a job TeamLink's own (internal) job takes it out of the client manager team's view, so only an Admin does that.
  if (wantInternal && typeChanged && !scopeOf(user).global) return { status: 403, body: { error: "Only an Admin can make a requirement TeamLink's own requirement. The client manager team changes the client instead.", field: 'type' } };
  if (!wantInternal && !wantClient) return { status: 400, body: { error: 'Pick the client for this requirement.', field: 'clientId' } };
  const invoices = await prisma.invoice.count({ where: { requirementId: before.id } });
  if (invoices) return { status: 409, body: { error: `This requirement already has ${invoices} invoice(s), so its client and requirement type cannot be changed now.`, field: 'clientId' } };
  if (!wantInternal) {
    const client = await prisma.client.findUnique({ where: { id: wantClient } });
    if (!client) return { status: 400, body: { error: 'That client is no longer on file — pick the client again.', field: 'clientId' } };
    const paused = clientNewWorkRefusal(client, 'this requirement');
    if (paused) return { status: 409, body: { ...paused, field: 'clientId' } };
    if (!scopeOf(user).global && !(await prisma.client.findFirst({ where: { AND: [{ id: wantClient }, clientPickerWhere(user)] }, select: { id: true } }))) {
      return { status: 403, body: { error: 'That client is outside your area — pick one of the clients in your list.', field: 'clientId' } };
    }
    if (requirementIsLive(before.status) && !agreementIsActive(client.agreementStatus)) data.status = 'AGREEMENT_CHECK';
  } else {
    data.bdeId = null;
  }
  data.clientId = wantClient;
  data.internal = wantInternal;
  data.unsignedApprovedAt = null; // the BDE TL approved it for the old client
  data.unsignedApprovedBy = null;
  return null;
}

// Human labels for the audit trail, so a row reads "Job Title" and not "title".
const FIELD_LABELS = {
  title: 'Requirement Title',
  description: 'Description',
  department: 'Department',
  priority: 'Priority',
  openings: 'Number of Openings',
  closingDate: 'Closing Date',
  internal: 'Requirement Type',
  jobDescription: 'Job Description',
  responsibilities: 'Responsibilities',
  qualifications: 'Qualifications',
  education: 'Education',
  skills: 'Mandatory Skills',
  goodToHaveSkills: 'Good-to-have Skills',
  employmentType: 'Employment Type',
  workMode: 'Work Mode',
  location: 'Location',
  preferredLocation: 'Preferred Location',
  experience: 'Experience',
  relevantExperience: 'Relevant Experience',
  joiningTimeline: 'Joining Timeline',
  noticePeriodMax: 'Maximum Notice Period',
  jobPreference: 'Job Preference',
  salaryType: 'Salary Type',
  currency: 'Currency',
  salary: 'Salary Range',
  targetDate: 'Target Date',
  postingSources: 'Posting Sources',
  portalSyncStatus: 'Job Portal Sync',
  recruiterId: 'Assigned Recruiter',
  bdeId: 'BDE',
  tlId: 'Assigned TL',
  stlId: 'STL',
  recruiterIds: 'Co-recruiters',
  accountManager: 'Account Manager',
  tl: 'TL (name)',
  positionCode: 'Recruiter Code',
  stl: 'STL (name)',
  qualificationId: 'Qualification',
  specialisationId: 'Specialization',
};

const sameValue = (a, b) => {
  const norm = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  return norm(a) === norm(b);
};

// THE BDE TL'S LOOK AT A LIVE JOB'S CHANGED DETAILS (utils/requirementReview.js)
router.get('/:id/review', async (req, res, next) => {
  try {
    const r = await prisma.requirement.findFirst({ where: { AND: [{ id: req.params.id }, requirementWhere(req.user)] }, select: { id: true } });
    if (!r) return res.status(404).json({ error: 'Requirement not found' });
    const review = await require('../utils/requirementReview').of(r.id); // eslint-disable-line global-require
    const roles = [req.user.role, req.user.atsRole].filter(Boolean);
    return res.json({ review, canDecide: isBdeTlUser(req.user) || roles.some((x) => ['SUPER_ADMIN', 'ADMIN'].includes(x)) });
  } catch (e) { return next(e); }
});
router.post('/:id/review/:action(approve|undo)', async (req, res, next) => {
  try {
    const roles = [req.user.role, req.user.atsRole].filter(Boolean);
    const standIn = !(isBdeTlUser(req.user) || roles.some((x) => ['SUPER_ADMIN', 'ADMIN'].includes(x))) && await require('../utils/atsWork/people').standsInForBdeTl(req.user).catch(() => false); // approvals delegated to this login (Extra 761) // eslint-disable-line global-require
    if (!(isBdeTlUser(req.user) || standIn || roles.some((x) => ['SUPER_ADMIN', 'ADMIN'].includes(x))) || req.viewAs) return res.status(403).json({ error: 'The BDE TL (or an Admin) approves or undoes changes to a live requirement.' });
    const RR = require('../utils/requirementReview'); // eslint-disable-line global-require
    const out = req.params.action === 'approve' ? await RR.approve(req.params.id, req.user) : await RR.undo(req.params.id, req.user);
    return out.error ? res.status(409).json(out) : res.json(out);
  } catch (e) { return next(e); }
});

router.put('/:id', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'edit'), async (req, res, next) => {
  try {
    // VIEW != EDIT: holding the edit action is not enough — the record has to
    // be one this user is actually on, unless their scope is global.
    const perms = await requirementPermissions(req.user, req.requirement);
    if (!perms.edit) return res.status(403).json({ error: perms.readOnlyReason || OUT_OF_SCOPE.error });

    const before = req.requirement;
    const data = pickRequirement(req.body);
    // the Non IT desk is SHOWN a shared Medical client's job as "Non IT Medical" (GET /:id above): saving its form keeps the job Medical
    if (/^medical$/i.test(before.department || '') && require('../utils/scope').medicalShownAs(req.user)) { // eslint-disable-line global-require
      if (/^non it medical$/i.test(data.department || '')) data.department = before.department;
      if (Array.isArray(data.departments) && /^non it medical$/i.test(String(data.departments[0] || ''))) data.departments = [before.department, ...data.departments.slice(1)];
    }
    if (Array.isArray(req.body.departments) && /^medical$/i.test(before.department || '') && /^non it medical$/i.test(String(req.body.departments[0] || '')) && require('../utils/scope').medicalShownAs(req.user)) req.body.departments = [before.department, ...req.body.departments.slice(1)]; // eslint-disable-line global-require
    if (!perms.post) delete data.postingSources; // the sites are the posters' (team lead, BDE TL, Admin), not the BDE's
    await require('../utils/openVocab').applyJob(req, data, before); // typed Education / Qualification / Specialization (2026-10-14) // eslint-disable-line global-require

    // --- the assignment gate ------------------------------------------------
    const touchedAssignment = ASSIGNMENT_FIELDS
      .filter((k) => k in data && !sameValue(data[k], before[k]));
    let wantTlExtras = extraTlsOf(req.body);
    // TeamLink's own openings take no new team lead
    if (before.internal) { if (data.tlId && data.tlId !== before.tlId) { delete data.tlId; delete data.tl; } wantTlExtras = undefined; }
    if (wantTlExtras !== undefined && RT.extrasOf(before.id).join(',') !== wantTlExtras.join(',') && !touchedAssignment.includes('tlId')) touchedAssignment.push('tlId');
    if (touchedAssignment.length && !perms.assign) {
      return res.status(403).json({
        error: 'Changing the assignment chain is a scope change and needs the assign permission, '
          + 'not edit. Ask a TL or an admin to re-assign this requirement.',
        fields: touchedAssignment.map((k) => FIELD_LABELS[k] || k),
      });
    }
    // Fields the caller may not change are dropped rather than silently kept
    // in the update — a request that tried nothing is never refused, so an
    // edit form that round-trips unchanged assignment values still works.
    if (!perms.assign) { ASSIGNMENT_FIELDS.forEach((k) => { delete data[k]; }); wantTlExtras = undefined; }
    if (wantTlExtras !== undefined) {
      const tlCheck = await checkTlTeam(req.body.tlIds, before);
      if (tlCheck.error) return res.status(400).json({ error: tlCheck.error });
      if (data.tlId) data.tl = tlCheck.names.get(data.tlId) || data.tl || null;
    }

    // status only moves through /activate, /assign and /status, which enforce
    // the agreement gate — it is deliberately not editable here.
    delete data.status;
    // The client is not editable here either: moving a requirement to another
    // client re-decides the agreement gate and the whole commercial record.
    // 2026-10-16: Super Admin / Admin and the BDE team may change it (perms.fullEdit) - with the guards in fullEditClientMove.
    // Nor is the Requirement Type for the others: flipping a client requirement to internal would walk it round the agreement
    // gate. And the portal sync status moves only through POST /:id/portal-sync and the Job Portal, which check it.
    delete data.portalSyncStatus;
    if (perms.fullEdit) {
      const refused = await fullEditClientMove(req.user, before, data, req.body);
      if (refused) return res.status(refused.status).json(refused.body);
    } else {
      delete data.clientId;
      delete data.internal;
    }
    const problem = requirementProblem(req.body, data);
    if (problem) return res.status(400).json({ error: problem });
    if ('title' in data && !String(data.title || '').trim()) return res.status(400).json({ error: 'Requirement title cannot be empty.', field: 'title' });
    // B9.1: a renamed / relocated open job must not become a second copy of
    // another open job for the same client (same rule as Add job; "Save
    // anyway" with a reason, audited). Drafts are not checked.
    const renamed = JD.identityChanged(data, before);
    if (renamed && !before.internal && JD.OPEN_STATUSES.includes(before.status)) {
      const dup = await JD.findDuplicateJob({ clientId: before.clientId, title: data.title ?? before.title, location: data.location ?? before.location, excludeId: before.id });
      if (dup && !JD.overrideOk(req.body)) return res.status(409).json(JD.duplicateRefusal(dup, { editing: true }));
      if (dup) {
        await logAudit({
          userId: req.user.id, action: 'Duplicate requirement kept anyway', entity: 'Requirement', entityId: before.id,
          fromValue: `${dup.reqCode || dup.id} · ${dup.title}`, toValue: before.reqCode, reason: JD.overrideReasonOf(req.body),
        });
      }
    }
    // A new primary recruiter brings their seat with them.
    if ('recruiterId' in data && !sameValue(data.recruiterId, before.recruiterId)) {
      const seat = await seatOfRecruiter(data.recruiterId);
      if (seat) { data.positionId = seat.id; data.positionCode = seat.code; }
    }

    // THE DEPARTMENT CHANGED: a TL that was only the old department's default
    // moves to the new department's default (a TL somebody chose stays; an
    // explicit TL in this same save always wins).
    let autoTlMove = null;
    if ('department' in data && !sameValue(data.department, before.department) && !('tlId' in data && !sameValue(data.tlId, before.tlId))) {
      await defaultTl.prime();
      autoTlMove = defaultTl.tlAfterDepartmentChange(before, data.department) || null;
      if (autoTlMove) { data.tlId = autoTlMove.tlId; data.tl = autoTlMove.tl; }
    }

    const changes = Object.keys(data)
      .filter((k) => k !== 'positionId' && !sameValue(data[k], before[k]))
      .map((k) => ({ field: k, label: FIELD_LABELS[k] || k, from: before[k], to: data[k] }));
    await require('../utils/specialisations').nameChanges(changes); // spec D: ids -> names in the trail

    // SEVERAL DEPARTMENTS: compare the whole list (primary + extras) as one change.
    const wantExtras = extraDeptsOf(req.body);
    let deptsChange = null;
    if (wantExtras !== undefined) {
      const newPrimary = data.department || before.department;
      const nowList = RD.departmentsOf(before).join(', ');
      const nextList = RD.clean([newPrimary, ...wantExtras]).join(', ');
      if (nowList !== nextList) deptsChange = { field: 'departments', label: 'Departments', from: nowList || null, to: nextList || null };
    }
    if (deptsChange) changes.push(deptsChange);
    // SEVERAL TEAM LEADS: one change for the whole list (main first).
    if (wantTlExtras !== undefined) {
      const nowTls = RT.tlsOf(before);
      const nextTls = RT.clean([data.tlId !== undefined ? data.tlId : before.tlId, ...wantTlExtras]);
      if (nowTls.join(',') !== nextTls.join(',')) {
        const nameOf = async (ids) => { const us = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []; const m = new Map(us.map((u) => [u.id, u.name])); return ids.map((i) => m.get(i) || i).join(', ') || null; };
        changes.push({ field: 'tlTeam', label: 'Team leads', from: await nameOf(nowTls), to: await nameOf(nextTls) });
      }
    }

    if (!changes.length) {
      return res.json({ ...before, departments: RD.departmentsOf(before), unchanged: true });
    }

    const requirement = Object.keys(data).length ? await prisma.requirement.update({ where: { id: before.id }, data }) : before;
    if (wantExtras !== undefined) await RD.setExtras(requirement.id, requirement.department, wantExtras);
    if (wantTlExtras !== undefined) await RT.setExtras(requirement.id, requirement.tlId, wantTlExtras);

    // One summary row for the activity strip …
    await logAudit({
      userId: req.user.id,
      action: 'Requirement updated',
      entity: 'Requirement',
      entityId: requirement.id,
      actorName: req.user.name,
      fromValue: `${changes.length} field(s)`,
      toValue: changes.map((c) => c.label).join(', '),
      reason: req.body.editReason || null,
    });
    // … and one row per field, so the trail says what actually changed.
    await logFieldChanges({
      userId: req.user.id,
      actorName: req.user.name,
      entity: 'Requirement',
      entityId: requirement.id,
      action: 'Requirement field changed',
      changes,
      approvalStatus: null, // an edit is not a review — see utils/audit.js
      reason: req.body.editReason || null,
    });

    // KEY DETAILS OF A LIVE JOB CHANGED -> the BDE TL approves or undoes it (utils/requirementReview.js); the BDE TL / Admin are exempt
    try {
      const RR = require('../utils/requirementReview'); // eslint-disable-line global-require
      const roles = [req.user.role, req.user.atsRole].filter(Boolean);
      const exempt = isBdeTlUser(req.user) || roles.some((x) => ['SUPER_ADMIN', 'ADMIN'].includes(x)) || !requirementIsLive(before.status) || before.internal;
      await RR.afterEdit({ requirement, changes, user: req.user, exempt });
    } catch { /* the edit itself is saved */ }
    if (autoTlMove) {
      await logAudit({
        userId: req.user.id, action: 'Default team lead set', entity: 'Requirement', entityId: requirement.id,
        toValue: autoTlMove.tl || 'none', reason: 'Automatic: the department changed',
      });
    }
    // Someone whose assignment changed finds out, exactly as POST /:id/assign
    // already tells them.
    if (touchedAssignment.length || autoTlMove) await notifyAssignment(requirement, req.user.id, 'assignment updated');
    // A requirement that has ever been on the TeamLink Job Portal is re-pushed,
    // so the posting there says what the requirement now says.
    await pushToPortal(requirement, { user: req.user, trigger: 'edit' });

    return res.json({ ...requirement, departments: RD.departmentsOf(requirement), tlIds: RT.tlsOf(requirement), changedFields: changes.map((c) => c.label) });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /:id/assign — the assignment chain.
//   Requirement -> Assigned TL -> Assigned Recruiter(s) -> BDE -> Client
// This is a SEPARATE permission from edit: a lead may re-assign work they do
// not otherwise edit, and a recruiter may edit a requirement they cannot
// re-assign.
// ---------------------------------------------------------------------------
router.post('/:id/assign', requirePerm('ats', 'requirements', 'Requirement Detail', 'assign'), async (req, res) => {
  const perms = await requirementPermissions(req.user, req.requirement);
  const s = scopeOf(req.user);
  // A lead assigning work for the first time is not yet "on" the record, so an
  // unassigned requirement inside their scope is assignable; a requirement
  // already owned by someone else is not, unless their scope is global.
  const unclaimed = !req.requirement.tlId && !req.requirement.recruiterId && !req.requirement.recruiterIds;
  if (!perms.assign && !(s.global || unclaimed)) {
    return res.status(403).json({ error: 'This requirement is assigned to someone else.' });
  }

  const before = req.requirement;
  // a shared Medical client's job with the other desk's TL (founder 2026-12-04): only this TL's own recruiters change on it
  if (perms.assignOwnTeamOnly && !s.global) return assignOwnTeam(req, res, before);
  // The BDE side does not pick recruiters: the team lead does (founder 2026-11-05).
  if (bdeSide(req.user) && ((req.body.recruiterId !== undefined && (req.body.recruiterId || null) !== (before.recruiterId || null))
    || (req.body.recruiterIds !== undefined && csv(Array.isArray(req.body.recruiterIds) ? req.body.recruiterIds.join(',') : req.body.recruiterIds).join(',') !== csv(before.recruiterIds).join(',')))) {
    return res.status(403).json({ error: 'The team lead gives a requirement to recruiters. Assign a team lead instead.' });
  }
  const data = {};
  ['tlId', 'stlId', 'recruiterId', 'bdeId'].forEach((k) => {
    if (req.body[k] !== undefined) data[k] = req.body[k] || null;
  });
  if (req.body.recruiterIds !== undefined) {
    data.recruiterIds = Array.isArray(req.body.recruiterIds)
      ? req.body.recruiterIds.filter(Boolean).join(',')
      : (req.body.recruiterIds || null);
  }
  if (req.body.accountManager !== undefined) data.accountManager = req.body.accountManager || null;
  // "One recruiter gets every response" (one) or "share them equally among the recruiters" (even) - 2026-11-03, utils/applicationOwner.js
  if (req.body.responseSplit === 'even' || req.body.responseSplit === 'one') {
    await require('../utils/applicationOwner').setSplitMode(prisma, req.requirement.id, req.body.responseSplit); // eslint-disable-line global-require
  }
  // SEVERAL TEAM LEADS (2026-10-14): tlIds = [main, also...] (the 'Change team' dialog).
  const wantTlExtras = extraTlsOf(req.body);
  if (Array.isArray(req.body.tlIds)) {
    const tls = RT.clean(req.body.tlIds);
    data.tlId = tls[0] || null;
    const tlCheck = await checkTlTeam(tls, before);
    if (tlCheck.error) return res.status(400).json({ error: tlCheck.error });
    data.tl = data.tlId ? (tlCheck.names.get(data.tlId) || null) : null;
  }

  if (before.internal && ((data.tlId && data.tlId !== before.tlId) || (wantTlExtras && wantTlExtras.length))) return res.status(400).json({ error: INTERNAL_NO_TL });

  // THE OWN-TEAM RULE (owner 2026-12-31, ownTeamLock): a team lead named on a job with another team lead changes only their OWN team's recruiters here. The other
  // team lead's recruiters already on it stay (their main recruiter stays main), nobody's candidates move, and the other team's recruiters are not added.
  let ownTeamKept = false;
  if (data.recruiterId !== undefined || data.recruiterIds !== undefined) {
    const lock = await ownTeamLock(req.user, before);
    if (lock) {
      const onNow = [before.recruiterId, ...csv(before.recruiterIds)].filter(Boolean);
      const wantMain = data.recruiterId !== undefined ? data.recruiterId : before.recruiterId;
      const wantCo = data.recruiterIds !== undefined ? csv(data.recruiterIds) : csv(before.recruiterIds);
      const merged = ownTeamMerge(lock, onNow, before.recruiterId, [wantMain, ...wantCo].filter(Boolean));
      if (merged.refused.length) {
        const who = await prisma.user.findMany({ where: { id: { in: merged.refused } }, select: { name: true } });
        return res.status(400).json({ error: `${who.map((p) => p.name).join(', ')} ${who.length === 1 ? 'is' : 'are'} in another team lead's team. Only that team lead adds them to this job.` });
      }
      data.recruiterId = merged.main;
      data.recruiterIds = merged.co.join(',') || null;
      ownTeamKept = onNow.some((id) => lock.isLocked(id));
    }
  }

  // Assigning a recruiter to a live requirement advances the workflow.
  const willHaveRecruiter = (data.recruiterId !== undefined ? data.recruiterId : before.recruiterId)
    || csv(data.recruiterIds !== undefined ? data.recruiterIds : before.recruiterIds).length;
  if (willHaveRecruiter && before.status === 'OPEN') data.status = 'RECRUITER_ASSIGNED';
  // The department's one default TL is written onto the job with its recruiter.
  if (willHaveRecruiter && !before.internal && !(data.tlId !== undefined ? data.tlId : before.tlId)) {
    const dtl = defaultTl.defaultFor(before.department);
    if (dtl) { data.tlId = dtl.id; data.tl = dtl.name; }
  }
  // Stale picks get a sentence, not a foreign-key failure.
  const assigneeProblem = await badAssignee(data);
  if (assigneeProblem) return res.status(400).json({ error: assigneeProblem });
  // A new primary recruiter brings their seat with them.
  if (data.recruiterId !== undefined && !sameValue(data.recruiterId, before.recruiterId)) {
    const seat = await seatOfRecruiter(data.recruiterId);
    if (seat) { data.positionId = seat.id; data.positionCode = seat.code; }
  }

  const waitedForRecruiter = await require('../utils/atsWork/allocation').postingBlock(before).catch(() => null); // eslint-disable-line global-require
  const requirement = await prisma.requirement.update({ where: { id: before.id }, data });
  // a new job that was waiting for its first recruiter before it could be posted: it is posted now
  if (waitedForRecruiter && (requirement.recruiterId || csv(requirement.recruiterIds).length)) await pushToPortal(requirement, { user: req.user, trigger: 'retry' });
  // WHOSE CANDIDATES NOW (founder 2026-10-26): a candidate with no recruiter yet, or whose recruiter was taken off this requirement,
  // goes to the requirement's main recruiter now (utils/applicationOwner.js). Candidates of recruiters still on the job stay theirs.
  {
    // a handover, recorded per candidate; a Joined / Hired candidate stays with who placed them (utils/handover.js, 2026-11-10)
    // (a job that also has another team lead's recruiters: nobody's candidates move - owner 2026-12-31)
    if (!ownTeamKept) await require('../utils/handover').toDefaultOwner(requirement, { id: req.user.id, name: req.user.name }).catch(() => null); // eslint-disable-line global-require
  }
  if (wantTlExtras !== undefined) await RT.setExtras(requirement.id, requirement.tlId, wantTlExtras);
  await logAudit({
    userId: req.user.id,
    action: 'Requirement assignment changed',
    entity: 'Requirement',
    entityId: requirement.id,
    fromValue: [...RT.clean([before.tlId, ...RT.extrasOf(before.id)]), before.recruiterId, before.bdeId].filter(Boolean).join(' / ') || 'unassigned',
    toValue: [...(wantTlExtras !== undefined ? RT.clean([requirement.tlId, ...wantTlExtras]) : [requirement.tlId]), requirement.recruiterId, requirement.bdeId].filter(Boolean).join(' / ') || 'unassigned',
    reason: wantTlExtras !== undefined && wantTlExtras.length ? `Team leads: main + ${wantTlExtras.length} also assigned` : null,
  });
  await notifyAssignment(requirement, req.user.id);
  res.json({ ...requirement, tlIds: RT.tlsOf(requirement) });
});

// THE OTHER DESK'S TEAM LEAD ON A SHARED MEDICAL CLIENT'S JOB (founder 2026-12-04, scope.js sharedDeskTl): the recruiters asked for that are in
// this TL's own team go on the job (or come off it); everyone else on it stays, the team lead stays, nobody's candidates move. The TL is named
// on the job as an extra team lead so it stays on their team's list.
async function assignOwnTeam(req, res, before) {
  const user = req.user;
  const mine = await teamOfTl(user.id);
  const asked = [...new Set([req.body.recruiterId, ...csv(Array.isArray(req.body.recruiterIds) ? req.body.recruiterIds.join(',') : req.body.recruiterIds)].filter(Boolean).map(String))];
  const askedPeople = asked.length ? await prisma.user.findMany({ where: { id: { in: asked } }, select: { id: true, name: true, atsDepartment: true, atsScopeDepartments: true } }) : [];
  const ownAsked = asked.filter((id) => { const p = askedPeople.find((x) => x.id === id); return p && inTeam(mine, p); });
  const on = [before.recruiterId, ...csv(before.recruiterIds)].filter(Boolean);
  const onPeople = on.length ? await prisma.user.findMany({ where: { id: { in: on } }, select: { id: true, name: true, atsDepartment: true, atsScopeDepartments: true } }) : [];
  const others = on.filter((id) => { const p = onPeople.find((x) => x.id === id); return !(p && inTeam(mine, p)); });
  const strangers = asked.filter((id) => !ownAsked.includes(id) && !on.includes(id));
  if (strangers.length) return res.status(400).json({ error: 'This job is with another team lead. You can add only your own team\'s recruiters to it.' });
  const all = [...new Set([...others, ...ownAsked])];
  const main = before.recruiterId && others.includes(before.recruiterId) ? before.recruiterId : (all[0] || null);
  const data = { recruiterId: main, recruiterIds: all.filter((id) => id !== main).join(',') || null };
  if (main && before.status === 'OPEN') data.status = 'RECRUITER_ASSIGNED';
  if (!before.tlId && !before.internal) { const dtl = defaultTl.defaultFor(before.department); data.tlId = dtl ? dtl.id : user.id; data.tl = dtl ? dtl.name : user.name; }
  if (data.recruiterId === (before.recruiterId || null) && (data.recruiterIds || null) === (csv(before.recruiterIds).join(',') || null)) return res.json({ ...before, tlIds: RT.tlsOf(before) });
  const requirement = await prisma.requirement.update({ where: { id: before.id }, data });
  if (requirement.tlId && requirement.tlId !== user.id && !RT.extrasOf(requirement.id).includes(user.id)) await RT.setExtras(requirement.id, requirement.tlId, [...RT.extrasOf(requirement.id), user.id]);
  await logAudit({
    userId: user.id, actorName: user.name, action: 'Requirement assignment changed', entity: 'Requirement', entityId: requirement.id,
    fromValue: [before.tlId, before.recruiterId, ...csv(before.recruiterIds)].filter(Boolean).join(' / ') || 'unassigned',
    toValue: [requirement.tlId, requirement.recruiterId, ...csv(requirement.recruiterIds)].filter(Boolean).join(' / ') || 'unassigned',
    reason: 'Shared Medical client: the other desk\'s team lead set their own recruiters on the job',
  });
  await notifyAssignment(requirement, user.id);
  return res.json({ ...requirement, tlIds: RT.tlsOf(requirement) });
}

// WHO ON THIS JOB IS THE OTHER TEAM'S for this login (the own-team rule, ownTeamLock): the dialogs show them locked and tick the login's own people already on it.
// -> { lockedIds, locked: [{ id, name, teamLead }], ownOnJob: [ids] }; empty for everyone the rule does not hold.
router.get('/:id/team-lock', async (req, res, next) => {
  try {
    const r = req.requirement;
    const lock = await ownTeamLock(req.user, r);
    const on = [r.recruiterId, ...csv(r.recruiterIds)].filter(Boolean);
    const lockedIds = lock ? on.filter(lock.isLocked) : [];
    if (!lockedIds.length) return res.json({ lockedIds: [], locked: [], ownOnJob: [] });
    const tlIds = [...new Set(lockedIds.map((id) => lock.lockedBy.get(id)))];
    const people = await prisma.user.findMany({ where: { id: { in: [...lockedIds, ...tlIds] } }, select: { id: true, name: true } });
    const nameOf = (id) => (people.find((p) => p.id === id) || {}).name || '';
    return res.json({
      lockedIds,
      locked: lockedIds.map((id) => ({ id, name: nameOf(id), teamLead: nameOf(lock.lockedBy.get(id)) })),
      ownOnJob: on.filter((id) => !lock.isLocked(id)),
    });
  } catch (e) { return next(e); }
});

// VIEW != APPROVE. Holding the approve action is not enough to open, hold or
// close a requirement you can merely SEE — the same record-level rule the
// detail page draws its buttons from (requirementPermissions().approve).
async function approveDenied(user, record) {
  const perms = await requirementPermissions(user, record);
  return perms.approve ? null : 'You can view this requirement, but it is not assigned to you — ask its TL or an Admin to change its status.';
}

// The agreement-gate refusal, with the exact steps (see agreementGateNote).
async function gateRefusal(user, client, lead) {
  if (agreementPrivacy.blindTo(user)) return `${lead}. ${agreementPrivacy.HOLD_MESSAGE}`;
  if (!client) return `${lead} — the client agreement is not Active.`;
  const note = await agreementGateNote(user, client);
  return `${lead}: ${note.replace(/^Saved at Agreement Check — not live yet, because /, '').replace(' When the agreement is Active, open this requirement and press Activate Requirement.', ' Then press Activate Requirement here.')}`;
}

// An agreement that is not Active stops the door: a BDE / Manager / Admin is ASKED (utils/unsignedOpen.js), and the logins
// that may not hear about agreements keep the plain refusal.
async function unsignedStop(res, user, r, client, lead) {
  if (agreementPrivacy.blindTo(user) || !client) return res.status(400).json({ error: await gateRefusal(user, client, lead) });
  return res.status(409).json(await UO.askFor(user, r, client));
}

// The BDE TL said yes: the job opens as the ordinary doors open it. A job already running keeps its step.
async function openUnsigned(r, actor) {
  const wasLive = requirementIsLive(r.status);
  const status = wasLive ? r.status : ((r.recruiterId || csv(r.recruiterIds).length) ? 'RECRUITER_ASSIGNED' : 'OPEN');
  const requirement = await prisma.requirement.update({ where: { id: r.id }, data: { status, unsignedApprovedAt: new Date(), unsignedApprovedBy: actor.name || actor.email } });
  await logAudit({
    userId: actor.id, actorName: actor.name,
    action: wasLive ? 'Profiles on this job approved to go to the client without a signed agreement' : 'Requirement opened without a signed agreement',
    entity: 'Requirement', entityId: r.id, fromValue: r.status, toValue: status,
  });
  // A job that was already running (asked at the Share step, 2026-12-30) keeps everything as it is: nothing to post again, nobody to tell it is open.
  if (wasLive) return requirement;
  await pushToPortal(requirement, { user: actor, trigger: 'status', prevStatus: r.status });
  await tellTlJobIsOpen(requirement, r.client, actor.id).catch(() => null);
  return requirement;
}

// THE JOB IS OPEN (user, 2026-10-09, step 7 -> 8): the team lead who will run it is
// told in plain words - the job's TL (the department's default TL is put on the job
// when the request comes in), or, when no TL is named yet, the TLs of its department,
// who find it in their Jobs list to pick up - and then pick the recruiter.
async function tellTlJobIsOpen(requirement, client, actorId) {
  // Admin switch "Suggest and auto-assign recruiters when a requirement opens" (OFF by default): the best recruiters get it and the matching runs once.
  await require('../utils/atsWork/allocation').onOpened(requirement, actorId ? { id: actorId, name: null } : null).catch(() => null); // eslint-disable-line global-require
  if (requirement.internal) return;
  let ids = RT.tlsOf(requirement);
  const jobDepts = RD.departmentsOf(requirement);
  if (!ids.length && jobDepts.length) {
    const tls = await prisma.user.findMany({
      where: { status: { not: 'Inactive' }, atsRole: 'TL', OR: jobDepts.flatMap((d) => [{ atsDepartment: d }, { atsScopeDepartments: { contains: d } }]) },
      select: { id: true, name: true, email: true },
    });
    ids = tls.filter((u) => !(!process.env.TEST_MODE && /zztest|example\.test/i.test(`${u.name} ${u.email}`))).map((u) => u.id);
  }
  await notifyUsers(ids, {
    title: `New requirement opened — ${requirement.reqCode || requirement.title}`,
    message: `${requirement.title}${client ? ` for ${client.name}` : ''} is open now. Pick a recruiter for it.\nOpen: /requirements/${requirement.id}`,
    exceptUserId: actorId,
  });
}

// Activate — the agreement gate. Draft / Agreement Check -> Open.
// ACCEPT a client's requirement request (founder, 2026-10-23): the client's BDE / BDE TL (or a Manager / Admin) takes it; only then does "Create requirement" open.
router.post('/:id/accept-request', requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res) => {
  const RA = require('../utils/requestAccept'); // eslint-disable-line global-require
  const existing = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
  if (!existing) return res.status(404).json({ error: 'Requirement not found' });
  const denied = await approveDenied(req.user, existing);
  if (denied) return res.status(403).json({ error: denied });
  if (existing.status !== 'DRAFT' || existing.internal) return res.status(409).json({ error: 'Only a new request waiting for you can be accepted.' });
  const cur = await RA.get(existing.id);
  if (cur && cur.state === 'rejected') return res.status(409).json({ error: `${RA.rejectedText(cur)}. It can be accepted once it is edited and re-submitted.`, code: 'REQUEST_REJECTED' });
  if (cur && cur.state === 'accepted') return res.json({ ok: true, already: true, requestState: 'accepted', requestAcceptedBy: cur.byName || null });
  const done = await RA.accept(existing.id, req.user);
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Requirement request accepted', entity: 'Requirement', entityId: existing.id, toValue: `${existing.reqCode || existing.title} accepted by ${req.user.name}` });
  return res.json({ ok: true, requestState: 'accepted', requestAcceptedBy: done.byName || null, requestAcceptedAt: done.acceptedAt });
});

// REJECT A REQUEST (founder ATS audit 2026-11-17): the BDE TL / a Manager / an Admin says no with a reason from the list
// (utils/requestAccept.js REJECT_REASONS) and a note ("Other" needs one). The draft stays, reads "Rejected: <reason>", the
// BDE (who asked, and the requirement's BDE) gets a bell, edits it and re-submits it (POST /:id/resubmit-request). Audited.
const REJECT_KINDS = ['bdeTl', 'manager', 'am', 'admin'];
router.post('/:id/reject-request', requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res, next) => {
  try {
    const RA = require('../utils/requestAccept'); // eslint-disable-line global-require
    const existing = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
    if (!existing) return res.status(404).json({ error: 'Requirement not found' });
    if (!REJECT_KINDS.includes(JC.kindOf(req.user))) return res.status(403).json({ error: 'Only the BDE team lead, a Manager or an Admin rejects a requirement request.' });
    const denied = await approveDenied(req.user, existing);
    if (denied) return res.status(403).json({ error: denied });
    if (existing.status !== 'DRAFT' || existing.internal) return res.status(409).json({ error: 'Only a requirement request that is not open yet can be rejected. Close an open requirement instead.' });
    const cur = await RA.get(existing.id);
    if (cur && cur.state === 'rejected') return res.status(409).json({ error: `Already ${RA.rejectedText(cur).toLowerCase()}.`, code: 'ALREADY_REJECTED' });
    const reason = String((req.body && req.body.reason) || '').trim();
    const note = String((req.body && req.body.note) || '').trim().slice(0, 1000);
    if (!reason) return res.status(400).json({ error: 'Pick the reason for rejecting this request.', field: 'reason', reasons: RA.REJECT_REASONS });
    if (!RA.REJECT_REASONS.includes(reason)) return res.status(400).json({ error: 'Pick a reason from the list.', field: 'reason', reasons: RA.REJECT_REASONS });
    if (reason === 'Other' && note.length < 3) return res.status(400).json({ error: 'Add a short note saying why ("Other" needs one).', field: 'note' });
    const done = await RA.reject(existing.id, req.user, reason, note);
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Requirement request rejected', entity: 'Requirement', entityId: existing.id,
      fromValue: cur ? cur.state : 'requested', toValue: RA.rejectedText(done), reason: note || reason,
    });
    const to = [done.requestedBy, existing.bdeId].filter(Boolean);
    await notifyUsers([...new Set(to)], {
      title: `Requirement request rejected — ${existing.reqCode || existing.title}`,
      message: `${req.user.name || 'Your team lead'} rejected ${existing.title}${existing.client ? ` for ${existing.client.name}` : ''}. Reason: ${reason}${note ? ` (${note})` : ''}. Edit the request and press Re-submit.\nOpen: /requirements/${existing.id}`,
      exceptUserId: req.user.id,
    }).catch(() => null);
    return res.json({ ok: true, requestState: 'rejected', requestRejection: { reason, note: note || null, byName: req.user.name || null, at: done.rejectedAt, text: RA.rejectedText(done) } });
  } catch (err) { return next(err); }
});
// RE-SUBMIT after a rejection: the request was edited since (or the note says what changed) -> waiting for a decision again.
router.post('/:id/resubmit-request', async (req, res, next) => {
  try {
    const RA = require('../utils/requestAccept'); // eslint-disable-line global-require
    const existing = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
    if (!existing) return res.status(404).json({ error: 'Requirement not found' });
    const cur = await RA.get(existing.id);
    if (!cur || cur.state !== 'rejected' || existing.status !== 'DRAFT') return res.status(409).json({ error: 'Only a rejected request can be re-submitted.' });
    if (!RA.mayResubmit(req.user, existing, cur)) return res.status(403).json({ error: 'Only the person who asked for this requirement (or its BDE) re-submits it.' });
    const note = String((req.body && req.body.note) || '').trim().slice(0, 1000);
    const editedSince = existing.updatedAt && cur.rejectedAt && new Date(existing.updatedAt) > new Date(cur.rejectedAt);
    if (!editedSince && note.length < 3) {
      return res.status(400).json({ error: `Edit the request first (it was rejected: ${cur.rejectReason}), or say what changed in the note.`, field: 'note', code: 'EDIT_FIRST' });
    }
    const done = await RA.resubmit(existing.id, req.user, note);
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Requirement request re-submitted', entity: 'Requirement', entityId: existing.id,
      fromValue: RA.rejectedText(cur), toValue: 'requested', reason: note || 'Edited after the rejection',
    });
    await notifyUsers([cur.rejectedBy].filter(Boolean), {
      title: `Requirement request re-submitted — ${existing.reqCode || existing.title}`,
      message: `${req.user.name || 'The BDE'} edited and re-submitted ${existing.title}${existing.client ? ` for ${existing.client.name}` : ''} (rejected earlier: ${cur.rejectReason}).${note ? ` Note: ${note}` : ''} Accept or reject it again.\nOpen: /requirements/${existing.id}`,
      exceptUserId: req.user.id,
    }).catch(() => null);
    return res.json({ ok: true, requestState: 'requested', resubmits: done.resubmits });
  } catch (err) { return next(err); }
});

router.post('/:id/activate', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res) => {
  const existing = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
  const denied = await approveDenied(req.user, existing);
  if (denied) return res.status(403).json({ error: denied });
  if (holdOnlyRole(req.user)) return res.status(403).json({ error: 'An Assistant Manager / STL can put a requirement on hold; activating it is a Manager or Admin action.' });
  if (requirementIsLive(existing.status)) return res.status(400).json({ error: 'This requirement is already open' });
  // A client's request is taken first (Accept), then created. A draft with no accept row (older ones) is not held back.
  if (!existing.internal && existing.status === 'DRAFT' && (await require('../utils/requestAccept').stateOf(existing.id)) === 'requested') { // eslint-disable-line global-require
    return res.status(409).json({ error: 'Accept this request first (press Accept), then create the requirement.', code: 'ACCEPT_FIRST' });
  }
  if (!existing.internal && existing.status === 'DRAFT' && (await require('../utils/requestAccept').stateOf(existing.id)) === 'rejected') { // eslint-disable-line global-require
    return res.status(409).json({ error: 'This request was rejected. It opens once it is edited, re-submitted and accepted.', code: 'REQUEST_REJECTED' });
  }
  // The gate is an ACTIVE agreement, not merely a signed one. Internal
  // requirements have no client agreement to wait on.
  if (!existing.internal && !agreementIsActive(existing.client && existing.client.agreementStatus) && !UO.covered(existing)) {
    // a draft is checked for a twin here: the approval opens it straight, past the check below
    if (existing.status === 'DRAFT') {
      const guard = await require('../utils/jobDupGuard').guardCreate({ ...existing, duplicateOverride: req.body && req.body.duplicateOverride, duplicateReason: req.body && req.body.duplicateReason }, { user: req.user }); // eslint-disable-line global-require
      if (guard.block) return res.status(guard.block.status).json(guard.block.body);
    }
    const held = await prisma.requirement.update({ where: { id: existing.id }, data: { status: 'AGREEMENT_CHECK' } });
    return unsignedStop(res, req.user, held, existing.client, 'Cannot activate yet — it is held at Agreement Check');
  }

  // OPTIONAL client approval (Admin switch, OFF): the client confirms the requirement in the portal before it goes live (utils/clientDepth.js).
  const clientGate = await require('../utils/clientDepth').activationGate(existing, req.user); // eslint-disable-line global-require
  if (clientGate) return res.status(clientGate.status).json(clientGate.body);
  // A draft (a client's / BDE's request) becomes a real job here: the twin check runs now too (utils/jobDupGuard.js).
  let openGuard = null;
  if (!existing.internal && existing.status === 'DRAFT') {
    openGuard = await require('../utils/jobDupGuard').guardCreate({ ...existing, duplicateOverride: req.body && req.body.duplicateOverride, duplicateReason: req.body && req.body.duplicateReason }, { user: req.user, door: 'Open requirement', excludeId: existing.id }); // eslint-disable-line global-require
    if (openGuard.block) return res.status(openGuard.block.status).json(openGuard.block.body);
  }
  const status = (existing.recruiterId || csv(existing.recruiterIds).length) ? 'RECRUITER_ASSIGNED' : 'OPEN';
  const requirement = await prisma.requirement.update({ where: { id: req.params.id }, data: { status } });
  if (openGuard && openGuard.override) await require('../utils/jobDupGuard').afterCreate(requirement, openGuard.matches, { user: req.user, reason: openGuard.reason, door: 'Open requirement' }); // eslint-disable-line global-require
  await logAudit({
    userId: req.user.id, action: 'Requirement activated', entity: 'Requirement',
    entityId: requirement.id, fromValue: existing.status, toValue: status,
  });
  await pushToPortal(requirement, { user: req.user, trigger: 'status', prevStatus: existing.status });
  await tellTlJobIsOpen(requirement, existing.client, req.user.id).catch(() => null);
  res.json(requirement);
});

// ---------------------------------------------------------------------------
// POST /:id/status — the rest of the workflow.
//   Draft -> Agreement Check -> Open -> Recruiter Assigned -> Sourcing
//     -> Candidates Available -> On Hold / Closed
// Each hop is checked: you cannot skip the agreement gate, you cannot say
// "Recruiter Assigned" with nobody assigned, and you cannot claim candidates
// are available when the pipeline is empty.
// ---------------------------------------------------------------------------
const NEXT_STATUS = {
  DRAFT: ['AGREEMENT_CHECK', 'OPEN', 'CLOSED'],
  AGREEMENT_CHECK: ['OPEN', 'DRAFT', 'CLOSED'],
  OPEN: ['RECRUITER_ASSIGNED', 'SOURCING', 'ON_HOLD', 'CLOSED'],
  RECRUITER_ASSIGNED: ['SOURCING', 'OPEN', 'ON_HOLD', 'CLOSED'],
  SOURCING: ['CANDIDATES_AVAILABLE', 'RECRUITER_ASSIGNED', 'ON_HOLD', 'CLOSED'],
  CANDIDATES_AVAILABLE: ['SOURCING', 'ON_HOLD', 'CLOSED'],
  ON_HOLD: ['OPEN', 'RECRUITER_ASSIGNED', 'SOURCING', 'CANDIDATES_AVAILABLE', 'CLOSED'],
  CLOSED: ['OPEN', 'DRAFT'],
};

router.post('/:id/status', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res) => {
  const existing = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true, _count: { select: { applications: true } } } });
  const denied = await approveDenied(req.user, existing);
  if (denied) return res.status(403).json({ error: denied });
  const to = String(req.body.status || '').toUpperCase();
  if (!REQUIREMENT_STATUS_CODES.includes(to)) return res.status(400).json({ error: 'Unknown requirement status.' });
  // 2026-10-13: the BDE team has complete access to a job except delete: close, hold, resume and reopen directly (was: close only / ask).
  // Per-role spec 2026-10-03: an Assistant Manager / STL HOLDS (and resumes
  // a held requirement); closing and reopening are a Manager's / Admin's.
  if (holdOnlyRole(req.user) && !(to === 'ON_HOLD' || (existing.status === 'ON_HOLD' && to !== 'CLOSED'))) {
    return res.status(403).json({ error: 'An Assistant Manager / STL can put a requirement on hold (and resume it); closing or reopening is a Manager or Admin action.' });
  }
  const allowed = NEXT_STATUS[existing.status] || [];
  if (!allowed.includes(to)) {
    return res.status(400).json({
      error: `A requirement at "${requirementStateWords(existing.status)}" cannot move to "${requirementStateWords(to)}". `
        + `From here it can go to: ${allowed.map((x) => requirementStateWords(x)).join(', ') || 'nowhere'}.`,
    });
  }
  if (requirementIsLive(to) && !existing.internal && !agreementIsActive(existing.client && existing.client.agreementStatus) && !UO.covered(existing)) {
    return unsignedStop(res, req.user, existing, existing.client, 'Cannot go live yet');
  }
  if (to === 'RECRUITER_ASSIGNED' && !existing.recruiterId && !csv(existing.recruiterIds).length) {
    return res.status(400).json({ error: 'Assign a recruiter before moving to Recruiter Assigned.' });
  }
  if (to === 'CANDIDATES_AVAILABLE' && !existing._count.applications) {
    return res.status(400).json({ error: 'No candidates in the pipeline yet.' });
  }

  const requirement = await prisma.requirement.update({ where: { id: existing.id }, data: { status: to } });
  await logAudit({
    userId: req.user.id, action: 'Requirement status changed', entity: 'Requirement',
    entityId: requirement.id, fromValue: existing.status, toValue: to,
  });
  await require('../utils/atsWork/lifecycle').onStatusChange(requirement, existing.status, to, req.user).catch(() => null); // eslint-disable-line global-require
  await pushToPortal(requirement, { user: req.user, trigger: 'status', prevStatus: existing.status });
  // ON HOLD / CLOSED / REOPENED: its pipeline and follow-ups follow (utils/requirementLifecycle.js, ATS audit Q614/Q615)
  const pipeline = await require('../utils/requirementLifecycle').onStatusChange(requirement, existing.status, to, req.user); // eslint-disable-line global-require
  res.json({ ...requirement, pipeline });
});

// Open/close toggle — the prototype's toggleRequirementStatus(), kept so the
// existing button and any caller still work.
router.post('/:id/toggle-status', JC.requireJobManage(), requirePerm('ats', 'requirements', 'Requirement Detail', 'approve'), async (req, res) => {
  const existing = req.requirement;
  const denied = await approveDenied(req.user, existing);
  if (denied) return res.status(403).json({ error: denied });
  const status = requirementIsLive(existing.status) ? 'CLOSED' : 'OPEN';
  if (holdOnlyRole(req.user)) {
    return res.status(403).json({ error: 'An Assistant Manager / STL can put a requirement on hold; opening or closing it is a Manager or Admin action.' });
  }
  if (status === 'OPEN' && !existing.internal) {
    const client = await prisma.client.findUnique({ where: { id: existing.clientId } });
    if (!agreementIsActive(client && client.agreementStatus) && !UO.covered(existing)) {
      return unsignedStop(res, req.user, existing, client, 'Cannot reopen yet');
    }
  }
  const requirement = await prisma.requirement.update({ where: { id: existing.id }, data: { status } });
  await logAudit({
    userId: req.user.id, action: 'Requirement status toggled', entity: 'Requirement',
    entityId: requirement.id, fromValue: existing.status, toValue: status,
  });
  await require('../utils/atsWork/lifecycle').onStatusChange(requirement, existing.status, status, req.user).catch(() => null); // eslint-disable-line global-require
  await pushToPortal(requirement, { user: req.user, trigger: 'status', prevStatus: existing.status });
  const pipeline = await require('../utils/requirementLifecycle').onStatusChange(requirement, existing.status, status, req.user); // eslint-disable-line global-require
  res.json({ ...requirement, pipeline });
});

// DELETE (role spec §6 / §7 — Admin only). Only a requirement that never got
// any work: one with a candidate or an invoice on it is refused (409) — close
// it instead. Nothing is cascaded.
router.delete('/:id', requirePerm('ats', 'requirements', 'Requirement Detail', 'delete'), async (req, res) => {
  const r = req.requirement;
  if (!isSuperAdminUser(req.user)) {
    // 2026-10-16: the BDE team too - for a job of their own area (the same record rule as editing it).
    const perms = isBdeTeam(req.user) ? await requirementPermissions(req.user, r) : null;
    if (!perms || !perms.delete) return res.status(403).json({ error: 'Only the Super Admin or the BDE team (for requirements in their own area) can delete a requirement for good. Close it instead.' });
  }
  const [apps, invoices] = await Promise.all([
    prisma.application.count({ where: { requirementId: r.id } }),
    prisma.invoice.count({ where: { requirementId: r.id } }),
  ]);
  if (apps || invoices) {
    return res.status(409).json({
      error: `${r.reqCode || 'This requirement'} has ${apps} ${apps === 1 ? 'person' : 'people'}${invoices ? ` and ${invoices} invoice(s)` : ''} on it, so it cannot be deleted. Close it instead.`,
    });
  }
  await prisma.requirement.delete({ where: { id: r.id } });
  await RT.removeJob(r.id);
  await RD.removeJob(r.id);
  await logAudit({
    userId: req.user.id, actorName: req.user.name, action: 'Requirement deleted', entity: 'Requirement',
    reason: isSuperAdminUser(req.user) ? undefined : 'Deleted by the BDE team',
    entityId: r.id, fromValue: `${r.reqCode || ''} ${r.title || ''}`.trim(), toValue: 'deleted',
  });
  return res.json({ ok: true, id: r.id });
});

// Job Portal sync status. The portal itself is another module's; this records
// where the requirement stands with it, which the detail screen shows.
router.post('/:id/portal-sync', require('../utils/postingGuard').requirePosting('ats', 'requirements', 'Job Posting', 'edit'), async (req, res) => {
  // OWNERSHIP, not only scope (review #3 access audit): seeing a requirement
  // is not being on its chain — the same rule as PUT /:id (requirementPermissions).
  if (!(await requirementPermissions(req.user, req.requirement)).share) {
    return res.status(403).json({ error: 'You can see this requirement, but you are not on its assignment chain' });
  }
  const to = String(req.body.portalSyncStatus || '');
  if (!['Not Synced', 'Pending', 'Synced', 'Failed'].includes(to)) {
    return res.status(400).json({ error: 'Unknown portal sync status.' });
  }
  if (to === 'Synced' && !requirementIsLive(req.requirement.status)) {
    return res.status(400).json({ error: 'Only a live requirement can be marked Synced to the job portal.' });
  }
  const requirement = await prisma.requirement.update({
    where: { id: req.requirement.id },
    data: { portalSyncStatus: to },
  });
  await logAudit({
    userId: req.user.id, action: 'Job portal sync status set', entity: 'Requirement',
    entityId: requirement.id, fromValue: req.requirement.portalSyncStatus, toValue: to,
  });
  res.json(requirement);
});

// Templated job description built from the requirement + client — the
// prototype's jobDescriptionHtml(). Saved onto description, which is what the
// public Job Portal (routes/public.js) already shows candidates.
// THE JD IN THE FOUNDER'S FORMAT (2026-12-09) for the requirement page's "Job description" window: every section, a missing fact blank
// (the window shows it as "—"); the client's own name, as the page already shows it.
router.get('/:id/jd', async (req, res) => {
  const requirement = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
  if (!requirement) return res.status(404).json({ error: 'Requirement not found' });
  const base = `${req.protocol}://${req.get('host')}`;
  return res.json(await require('../utils/jdFormat').jdOf(requirement, { base, internalView: true })); // eslint-disable-line global-require
});

router.post('/:id/generate-jd', require('../utils/postingGuard').requirePosting('ats', 'requirements', 'Job Posting', 'edit'), async (req, res) => {
  // OWNERSHIP, not only scope (review #3 access audit): seeing a requirement
  // is not being on its chain — the same rule as PUT /:id (requirementPermissions).
  if (!(await requirementPermissions(req.user, req.requirement)).share) {
    return res.status(403).json({ error: 'You can see this requirement, but you are not on its assignment chain' });
  }
  const requirement = await prisma.requirement.findUnique({ where: { id: req.params.id }, include: { client: true } });
  if (!requirement) return res.status(404).json({ error: 'Requirement not found' });

  // THE JD FORMAT (founder 2026-12-09, utils/jdFormat.js): the 20 sections + the industry's extra points, from the requirement's own
  // fields; a line with no fact is left out and the client is "Confidential" (this text can go on the job portal / careers page).
  const base = `${req.protocol}://${req.get('host')}`;
  const { text: description } = await require('../utils/jdFormat').jdOf(requirement, { base, internalView: false }); // eslint-disable-line global-require

  const updated = await prisma.requirement.update({ where: { id: requirement.id }, data: { description } });
  await logAudit({ userId: req.user.id, action: 'Job description generated', entity: 'Requirement', entityId: requirement.id });
  res.json(updated);
});

// Job Pause / Close / Delete, posting sites, bulk-assign Undo (change list
// 2026-10-03 §5 / §16 / §22) — routes/jobLifecycleRoutes.js.
require('./jobLifecycleRoutes')(router, { requirementPermissions, holdOnlyRole, pushToPortal, unsignedStop });
// Who receives the responses of a job (founder 2026-11-20) - routes/responseRecipientsRoutes.js, utils/responseRecipients.js.
require('./responseRecipientsRoutes')(router, { requirementPermissions, recruiterBench, ownTeamLock }); // eslint-disable-line global-require

module.exports = router;
// ATS data I/O (utils/atsFacets.js): the filter options and their counts are
// taken over this list's own scoped where.
module.exports.listWhere = listWhere;

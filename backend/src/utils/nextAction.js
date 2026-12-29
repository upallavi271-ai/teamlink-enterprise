// ---------------------------------------------------------------------------
// ONE NEXT ACTION PER ACTIVE APPLICATION — the single derivation every queue
// reads (Candidates & Pipeline queue pills, the dashboard / bell SLA counts,
// the Candidate 360 header, Recruiter & BDE Pending Actions).
//
//   nextActionFor(application[, ctx]) -> {
//     stage, stageLabel, live, internal,
//     action,        what is owed next ("Review Candidate", "Record Feedback" …)
//     ownerRole,     Recruiter | TL | BDE | HR | Dept Head / TL | Accounts | —
//     ownerUserId,   the ONE named owner (see namedOwner() below: open
//                    follow-up owner → the person the requirement names for
//                    the role, a BDE step falling back to the client's Owner
//                    BDE → the person the work is attributed to, active
//                    logins only), or null = "No owner named"
//     ownerName,
//     ownerSource,   'follow-up' | 'assigned' | 'client owner' | 'attributed' | null
//     waitingOn,     'Client' while the move sits with the client (the BDE
//                    chases), otherwise null
//     dueAt,         'YYYY-MM-DD' (IST day) or null
//     dueSource,     'follow-up' | 'stage-sla' | null
//     enteredAt,     when the application REALLY entered its current stage
//     dueStatus,     'overdue' | 'due_today' | 'upcoming' | 'no_due' | 'closed'
//   }
//
// THE DUE DATE (user spec 2026-09-29 §5 — "based on an actual next-action due
// date, not candidate age"):
//   1. an OPEN follow-up's due date (a person committed to it), else
//   2. the stage SLA: the day the application entered its current stage + the
//      stage's SLA days (atsVocab STAGE_OWNER_ACTION.days). "Entered" is the
//      latest ApplicationStageEvent INTO the current stage written by a person
//      in TeamLink (actorUserId set, fromStage != toStage — a stage move, an
//      "Added to pipeline", a Send to ATS).
//   3. DEFAULT DUE DATE FOR EVERY STAGE (dashboard review 2026-10-03 §A3):
//      when the real stage-entry time is unknown (rows imported from the
//      recruitment sheets with their stage already set), the BEST AVAILABLE
//      date stands in for it, in this order: the latest stage event into
//      the current stage (any actor, the import's back-dated history) → the
//      latest follow-up on the application (its contact / created date) →
//      the application's updatedAt → its createdAt. A date that falls on a
//      BULK-IMPORT DAY (BULK_DAY_MIN+ applications created / updated or
//      stage events written on one IST day) is the import's own stamp, not
//      a hiring date, and is used only when nothing else exists. So every
//      live application has a due date ('no_due' only when no date exists).
//      Interview Scheduled is due ON the interview date; Offer Accepted on
//      the joining date + 1 (STAGE_SLA below — the one place to change).
//   Overdue  = dueAt <  today (IST) and the application is still pending.
//   Due Today = dueAt == today (IST).
//   STALE (§A4) = would be Overdue, but nothing has happened on it for more
//      than STALE_AFTER_DAYS (stage entry / any recorded action / follow-up /
//      interview date): the old imported backlog. Reported as dueStatus
//      'stale' — NOT counted Overdue anywhere (atsVocab.applicationIsOverdue
//      reads this module) — and shown in its own Stale bucket. A row whose
//      only date is the bulk import's stamp (imported backlog of unknown
//      age, nobody has acted on it since) is Stale as soon as it is past due.
//
// NEW / UNREVIEWED: the application entered the viewer's workflow (a real
// stage entry / Send to ATS / added by a person) and nobody has acted on it
// since — no stage move, screening step, note, call / message or follow-up
// after that moment. Imported rows have no entry moment, so they are not "new".
//
// CLIENT FEEDBACK PENDING: a CLIENT application whose client interview is done
// (Interview Completed, or Interview Scheduled with the interview marked
// Completed / Pending Feedback) and no client feedback is recorded — no Client
// InterviewFeedback row, no interview result, interview status not Feedback
// Submitted. (Imported sheet notes in interviewFeedback are not a feedback
// decision.)
//
// Data: one small in-memory snapshot (real stage events, open follow-ups,
// last-action times, client-feedback ids), re-read only when a cheap stamp
// changes and at most every STAMP_TTL_MS. ensureNextActionContext() refreshes
// it; the sync functions read the latest snapshot. Registered into
// atsVocab.applicationDueDate / applicationIsOverdue so every existing SLA
// counter (dashboard, bell, requirements, clients, workload) reads the same
// rule without being rewritten.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const V = require('./atsVocab');
const WD = require('./atsWork/calendar'); // working-day due dates when the Admin switch is on (Extra 762)

const IST_OFFSET_MS = 330 * 60000;
const DAY_MS = 86400000;
const STAMP_TTL_MS = 5000;
// PERF (Batch 1): both run ~100k times when the Candidates list is built, and a
// day has only ONE answer: the formatted date of each day number is kept.
const DAY_NAMES = new Map();
const dayName = (dayNo) => {
  let s = DAY_NAMES.get(dayNo);
  if (s === undefined) {
    s = new Date(dayNo * DAY_MS).toISOString().slice(0, 10);
    if (DAY_NAMES.size > 20000) DAY_NAMES.clear();
    DAY_NAMES.set(dayNo, s);
  }
  return s;
};
const istDay = (v) => {
  if (!v) return null;
  const t = typeof v === 'number' ? v : new Date(v).getTime();
  return Number.isNaN(t) ? null : dayName(Math.floor((t + IST_OFFSET_MS) / DAY_MS));
};
const todayIst = () => istDay(Date.now());
const ADD_DAYS = new Map();
const addDays = (day, n) => {
  const key = `${day}|${n}`;
  let s = ADD_DAYS.get(key);
  if (s === undefined) {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    s = d.toISOString().slice(0, 10);
    if (ADD_DAYS.size > 20000) ADD_DAYS.clear();
    ADD_DAYS.set(key, s);
  }
  return s;
};

const CLOSED_STAGES = ['REJECTED', 'JOINED', 'HIRED'];
const INTERNAL_HIRE = 'TeamLink Internal Hire';

// ---------------------------------------------------------------------------
// THE STAGE SLA — the ONE place the default due date of every stage is set
// (dashboard review 2026-10-03 §A3). A number = days after the application
// entered the stage. { anchor } = the due date is that date of the
// application (+ days); without that date, `fallback` days after entry.
// ---------------------------------------------------------------------------
const STAGE_SLA = {
  NEW: 1,
  AI_INTERVIEW_REQUIRED: 1,
  AI_INTERVIEW_SCHEDULED: 2,
  AI_INTERVIEW_COMPLETED: 1,
  RECRUITER_REVIEW: 2,
  RECRUITER_APPROVED: 1,
  TL_REVIEW: 1,
  WITH_BDE: 1, // BDE Review
  BDE_APPROVED: 1,
  SHARED_WITH_CLIENT: 3, // Client Review
  CLIENT_REVIEW: 3,
  CLIENT_SHORTLISTED: 2,
  INTERVIEW_SCHEDULED: { anchor: 'interviewAt', days: 0, fallback: 2 }, // the interview date
  INTERVIEW_COMPLETED: 2, // feedback
  SELECTED: 3, // → offer
  OFFER: 3,
  OFFER_ACCEPTED: { anchor: 'joiningDate', days: 1, fallback: 2 }, // joining date + 1
  HOLD: 5,
};
// Older than this with nothing happening = Stale, not Overdue (§A4).
const STALE_AFTER_DAYS = Math.max(1, Number(process.env.ATS_STALE_AFTER_DAYS) || 30);
// An Education college says only Selected or Rejected, so after Selected nobody records anything until the recruiter asks about joining. Such a
// person who has been quiet for LESS than this many days stays a task (owner 2026-12-29, "waves, newest first": 90 first, then 180) instead of
// dropping into "Not moving"; one quiet for longer is still "Not moving" and is worked from the call list. See educationSelected().
const EDU_SELECTED_KEEP_DAYS = Math.max(1, Number(process.env.ATS_EDU_SELECTED_KEEP_DAYS) || 90);
// THE ADMIN SETTINGS (spec 2026-10-03 §14, utils/atsAlertSettings.js) win
// over STAGE_SLA above: the default days per step, the clock start (nothing
// that entered a step before it is timed from earlier than that day — so
// switching the defaults on never turns the old backlog Late at once) and the
// Stale threshold. STAGE_SLA stays as the fallback for a stage they do not cover.
const AS = require('./atsAlertSettings');
// B9.2 PER-CLIENT SLA: a client's own "Feedback within N days" wins over the
// Sent-to-client step default (utils/clientSla.js); blank = the default.
const CS = require('./clientSla');
const staleAfterDays = () => (AS.alertSettingsNow().staleAfterDays || STALE_AFTER_DAYS);
// An IST day with at least this many application creates / updates or stage
// events is a bulk import, and its timestamps are not hiring dates.
const BULK_DAY_MIN = 150;

// What is owed next, by stage — the user's workflow list (2026-09-29):
// New → Review Candidate · TL Review → Approve / Reject / Hold · Ready for
// Client → Submit to Client · Client Submitted → Follow up for Client Decision
// · Client Shortlisted → Schedule Client Interview · Interview Scheduled →
// Confirm Interview · Interview Completed → Record Feedback · Selected →
// Prepare / Send Offer. Owner roles follow atsVocab STAGE_OWNER_ACTION, with a
// stage waiting on the client owned by the BDE who chases it.
const CLIENT_CHAIN = {
  NEW: ['Review Candidate', 'Recruiter'],
  AI_INTERVIEW_REQUIRED: ['Send AI Interview', 'Recruiter'],
  AI_INTERVIEW_SCHEDULED: ['Await AI Interview', 'Recruiter'],
  AI_INTERVIEW_COMPLETED: ['Review Candidate', 'Recruiter'],
  RECRUITER_REVIEW: ['Send to TL', 'Recruiter'],
  RECRUITER_APPROVED: ['Send to TL', 'Recruiter'],
  TL_REVIEW: ['Approve / Reject / Hold', 'TL'],
  WITH_BDE: ['Submit to Client', 'BDE'],
  BDE_APPROVED: ['Submit to Client', 'BDE'],
  SHARED_WITH_CLIENT: ['Follow up for Client Decision', 'BDE', 'Client'],
  CLIENT_REVIEW: ['Follow up for Client Decision', 'BDE', 'Client'],
  CLIENT_SHORTLISTED: ['Schedule Client Interview', 'BDE'],
  INTERVIEW_SCHEDULED: ['Confirm Interview', 'BDE', 'Client'],
  INTERVIEW_COMPLETED: ['Record Feedback', 'BDE', 'Client'],
  SELECTED: ['Prepare / Send Offer', 'Recruiter'],
  OFFER: ['Follow Up Offer', 'Recruiter'],
  OFFER_ACCEPTED: ['Confirm Joining', 'Recruiter'],
  JOINED: ['Raise Invoice / Track Guarantee', 'Accounts'],
  HIRED: ['No Action', '—'],
  HOLD: ['Review Hold', 'Recruiter'],
  REJECTED: ['No Action', '—'],
};
// Internal chain: HR Review → Dept Head / TL → Interview → Feedback →
// Selected → Offer → Joining → HRMS.
const INTERNAL_CHAIN = {
  NEW: ['HR Review', 'HR'],
  AI_INTERVIEW_REQUIRED: ['HR Review', 'HR'],
  AI_INTERVIEW_SCHEDULED: ['HR Review', 'HR'],
  AI_INTERVIEW_COMPLETED: ['HR Review', 'HR'],
  RECRUITER_REVIEW: ['Book the interview', 'HR'],
  RECRUITER_APPROVED: ['Book the interview', 'HR'],
  TL_REVIEW: ['Book the interview / Reject', 'HR'],
  INTERVIEW_SCHEDULED: ['Confirm Interview', 'HR'],
  INTERVIEW_COMPLETED: ['Record Feedback', 'HR'],
  SELECTED: ['Make and send the offer letter', 'HR'],
  OFFER: ['Offer accepted? (when they reply)', 'HR'],
  OFFER_ACCEPTED: ['Send the joining letter, then Joined', 'HR'],
  JOINED: ['HRMS login with the company email', 'HR'],
  HIRED: ['No Action', '—'],
  HOLD: ['Review Hold', 'HR'],
  REJECTED: ['No Action', '—'],
};

function isInternal(app) {
  if (!app) return false;
  if (app.hiringType) return app.hiringType === INTERNAL_HIRE;
  const r = app.requirement || {};
  return !!r.internal || r.hiringType === INTERNAL_HIRE;
}

// --- The snapshot ------------------------------------------------------------
let SNAP = {
  builtAt: 0, loaded: false, stamp: null, checkedAt: 0,
  entries: new Map(), // appId -> { stage, at } latest real entry into each stage (keyed appId|stage)
  lastAction: new Map(), // appId -> latest real action time (ms)
  candAction: new Map(), // candidateId -> latest candidate-level action time (ms)
  openFu: new Map(), // appId -> open follow-up
  clientFeedback: new Set(), // appIds with a Client InterviewFeedback row
  activeUsers: new Map(), // userId -> name, active logins only (no test accounts)
  userRoles: new Map(), // userId -> their own ATS role
  nameToId: new Map(), // unique active name (lower-case) -> userId
  anyEntries: new Map(), // appId|stage -> latest stage event into it, ANY actor (ms)
  fuActivity: new Map(), // appId -> latest follow-up contact / created date (ms)
  appDates: new Map(), // live appId -> { createdAt, updatedAt, interviewAt, joiningDate }
  bulkDays: new Set(), // IST days of bulk imports
  importDays: new Set(), // IST days with BULK_DAY_MIN+ applications CREATED (an import's own rows), for "added" counts
  tracks: new Map(), // appId -> client-hiring record (offer / joining letter steps)
  leftUsers: new Set(), // userId -> has LEFT (employment Exited / Relieved / Terminated, utils/leftLogin.js): their login is closed
};
let inflight = null;

async function stampNow() {
  const [ev, fu, notes, msgs, fb, aud, users, apps, ct] = await Promise.all([
    prisma.applicationStageEvent.aggregate({ _count: { _all: true }, _max: { createdAt: true } }),
    prisma.applicationFollowUp.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.candidateNote.aggregate({ _count: { _all: true }, _max: { createdAt: true } }),
    prisma.candidateMessage.aggregate({ _count: { _all: true }, _max: { createdAt: true } }),
    prisma.interviewFeedback.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    // only the lines a PERSON wrote (the build below reads no others): 4 million machine lines made counting them all slow, every few seconds
    prisma.auditLog.aggregate({ where: { entity: { in: ['Candidate', 'Application'] }, userId: { not: null } }, _count: { _all: true }, _max: { createdAt: true } }),
    prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
    // The applications' own dates (interview / joining date, created) feed
    // the default due date.
    prisma.application.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    // Client hiring (utils/clientTrack.js): the offer / joining letter steps change who owes what.
    // a key RANGE, not startsWith: the same rows, found by the table's key index instead of reading all half a million settings
    prisma.appSetting.aggregate({ where: { key: { gte: 'client-track:', lt: 'client-track;' } }, _count: { _all: true }, _max: { updatedAt: true } }),
  ]);
  const t = (d) => (d ? new Date(d).getTime() : 0);
  const people = users.map((u) => `${u.status}:${u._count._all}`).sort().join(',');
  return [ev._count._all, t(ev._max.createdAt), fu._count._all, t(fu._max.updatedAt), notes._count._all, t(notes._max.createdAt),
    msgs._count._all, t(msgs._max.createdAt), fb._count._all, t(fb._max.updatedAt), aud._count._all, t(aud._max.createdAt), people,
    apps._count._all, t(apps._max.updatedAt), ct._count._all, t(ct._max.updatedAt)].join('|');
}

const CONTACT_AUDIT = /^(Called|Call |WhatsApp|Email|SMS|Follow-up|Note|Bulk )/i;
const bump = (map, key, ms) => { if (key && ms && (!map.has(key) || map.get(key) < ms)) map.set(key, ms); };

async function build(stamp, t0 = Date.now()) {
  await CS.refresh().catch(() => {}); // B9.2: per-client SLA numbers, read synchronously below
  const [allEvents, openFus, userFus, notes, msgs, fbs, audits, users, allFus, allApps, eduReqs, leftEmps] = await Promise.all([
    prisma.applicationStageEvent.findMany({
      select: { applicationId: true, fromStage: true, toStage: true, createdAt: true, actorUserId: true },
    }),
    prisma.applicationFollowUp.findMany({
      where: { completedAt: null },
      select: {
        id: true, applicationId: true, dueDate: true, dueTime: true, ownerUserId: true, ownerName: true, ownerRole: true,
        nextAction: true, autoCreated: true, purpose: true, createdAt: true, updatedAt: true, createdById: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    // A follow-up a PERSON recorded or completed is an action on the application.
    prisma.applicationFollowUp.findMany({
      where: { OR: [{ createdById: { not: null } }, { completedById: { not: null } }] },
      select: { applicationId: true, createdAt: true, completedAt: true, autoCreated: true, createdById: true, completedById: true },
    }),
    prisma.candidateNote.findMany({ select: { candidateId: true, applicationId: true, createdAt: true } }),
    prisma.candidateMessage.findMany({
      where: { senderUserId: { not: null } },
      select: { candidateId: true, applicationId: true, trigger: true, createdAt: true },
    }),
    prisma.interviewFeedback.findMany({ where: { kind: 'Client' }, select: { applicationId: true } }),
    prisma.auditLog.findMany({
      where: { entity: { in: ['Candidate', 'Application'] }, userId: { not: null } },
      select: { entity: true, entityId: true, action: true, createdAt: true },
    }),
    prisma.user.findMany({ select: { id: true, name: true, email: true, status: true, role: true, atsRole: true } }),
    // Every follow-up's own dates (imported ones keep their real contact date).
    prisma.applicationFollowUp.findMany({ select: { applicationId: true, createdAt: true, lastContactedAt: true } }),
    prisma.application.findMany({
      select: { id: true, requirementId: true, stage: true, createdAt: true, updatedAt: true, interviewAt: true, joiningDate: true, joiningStatus: true },
    }),
    // the Education jobs (a few hundred rows): their Selected step is not a client's offer letter (see clientTrackStep)
    Promise.resolve().then(() => prisma.requirement.findMany({ where: { department: 'Education' }, select: { id: true } })).catch(() => []), // never stops the snapshot
    // people whose employment has ended: they cannot sign in, so no step may be named to them
    Promise.resolve().then(() => prisma.employee.findMany({ where: { employmentStatus: { in: require('./leftLogin').LEFT }, userId: { not: null } }, select: { userId: true } })).catch(() => []), // eslint-disable-line global-require
  ]);
  const eduReqIds = new Set(eduReqs.map((q) => q.id));
  const roleOfUser = new Map(users.map((u) => [u.id, u.role]));
  const leftUsers = new Set(leftEmps.map((e) => e.userId).filter((id) => id && !['SUPER_ADMIN', 'CLIENT', 'CANDIDATE'].includes(roleOfUser.get(id)))); // same rule as leftLogin.hasLeft
  const events = allEvents.filter((e) => e.actorUserId);
  // BULK-IMPORT DAYS: an IST day with BULK_DAY_MIN+ application creates,
  // application updates or stage events is an import, not hiring activity.
  const perDay = new Map();
  const tallyDay = (kind, v) => { const k = `${kind}|${istDay(v)}`; perDay.set(k, (perDay.get(k) || 0) + 1); };
  allApps.forEach((a) => { tallyDay('c', a.createdAt); tallyDay('u', a.updatedAt); });
  allEvents.forEach((e) => tallyDay('e', e.createdAt));
  const bulkDays = new Set();
  perDay.forEach((n, k) => { if (n >= BULK_DAY_MIN) bulkDays.add(k.split('|')[1]); });
  // IMPORT DAYS FOR "ADDED" COUNTS (founder 2026-12-03, the cards said "Added this month 0"): only a day with hundreds of NEW rows is an
  // import. A day of many updates or step moves (a data correction, a hand-back, closing requirements) still had real additions.
  const importDays = new Set();
  perDay.forEach((n, k) => { const [kind, day] = k.split('|'); if (kind === 'c' && n >= BULK_DAY_MIN) importDays.add(day); });
  const anyEntries = new Map();
  allEvents.forEach((e) => {
    if (e.fromStage && e.fromStage === e.toStage) return;
    const k = `${e.applicationId}|${e.toStage}`;
    const ms = new Date(e.createdAt).getTime();
    // Prefer a real (non-bulk) date; among those the latest.
    const cur = anyEntries.get(k);
    const real = !bulkDays.has(istDay(ms));
    if (!cur || (real && (!cur.real || cur.ms < ms)) || (!real && !cur.real && cur.ms < ms)) anyEntries.set(k, { ms, real });
  });
  const fuActivity = new Map();
  allFus.forEach((f) => {
    const ms = Math.max(f.createdAt ? new Date(f.createdAt).getTime() : 0, f.lastContactedAt ? new Date(f.lastContactedAt).getTime() : 0);
    if (!ms || ms > Date.now() + DAY_MS) return;
    const cur = fuActivity.get(f.applicationId);
    const real = !bulkDays.has(istDay(ms));
    if (!cur || (real && (!cur.real || cur.ms < ms)) || (!real && !cur.real && cur.ms < ms)) fuActivity.set(f.applicationId, { ms, real });
  });
  const appDates = new Map();
  allApps.forEach((a) => {
    if (CLOSED_STAGES.includes(a.stage)) return;
    appDates.set(a.id, {
      createdAt: a.createdAt, updatedAt: a.updatedAt, interviewAt: a.interviewAt, joiningDate: a.joiningDate, joiningStatus: a.joiningStatus || null, edu: eduReqIds.has(a.requirementId),
    });
  });
  // THE OWNER DIRECTORY: only people with an ACTIVE login can own a next
  // action. Test / demo accounts (ZZTEST, @example.test) are never resolved
  // as owners (agent rules, 2026-09-29 lesson). nameToId holds only names
  // that are unique among active logins.
  const activeUsers = new Map();
  const userRoles = new Map(); // userId -> the person's own ATS role (the Owner column names who they ARE, not only whose step it is)
  const nameCount = new Map();
  users.forEach((u) => {
    const tag = `${u.name || ''} ${u.email || ''}`;
    if (u.status !== 'Active' || /zztest|example\.test/i.test(tag)) return;
    activeUsers.set(u.id, u.name);
    userRoles.set(u.id, u.atsRole || u.role || null);
    const k = String(u.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (k) nameCount.set(k, (nameCount.get(k) || []).concat(u.id));
  });
  const nameToId = new Map();
  nameCount.forEach((ids, k) => { if (ids.length === 1) nameToId.set(k, ids[0]); });
  const entries = new Map();
  const lastAction = new Map();
  const candAction = new Map();
  events.forEach((e) => {
    const ms = new Date(e.createdAt).getTime();
    bump(lastAction, e.applicationId, ms);
    if (e.fromStage && e.fromStage === e.toStage) return; // a screening step, not a stage entry
    const k = `${e.applicationId}|${e.toStage}`;
    if (!entries.has(k) || entries.get(k) < ms) entries.set(k, ms);
  });
  const openFu = new Map();
  openFus.forEach((f) => { if (!openFu.has(f.applicationId)) openFu.set(f.applicationId, f); });
  userFus.forEach((f) => {
    if (f.createdById && !f.autoCreated) bump(lastAction, f.applicationId, new Date(f.createdAt).getTime());
    if (f.completedById && f.completedAt) bump(lastAction, f.applicationId, new Date(f.completedAt).getTime());
  });
  notes.forEach((n) => {
    const ms = new Date(n.createdAt).getTime();
    if (n.applicationId) bump(lastAction, n.applicationId, ms); else bump(candAction, n.candidateId, ms);
  });
  msgs.forEach((m) => {
    if (/^Stage change/i.test(m.trigger || '')) return; // sent by the move itself
    const ms = new Date(m.createdAt).getTime();
    if (m.applicationId) bump(lastAction, m.applicationId, ms); else bump(candAction, m.candidateId, ms);
  });
  audits.forEach((a) => {
    if (!CONTACT_AUDIT.test(a.action || '')) return;
    const ms = new Date(a.createdAt).getTime();
    if (a.entity === 'Application') bump(lastAction, a.entityId, ms); else bump(candAction, a.entityId, ms);
  });
  const tracks = await require('./clientTrack').loadAll().catch(() => new Map()); // eslint-disable-line global-require
  SNAP = {
    tracks,
    builtAt: t0, loaded: true, stamp, checkedAt: Date.now(),
    entries, lastAction, candAction, openFu, clientFeedback: new Set(fbs.map((f) => f.applicationId)),
    activeUsers, userRoles, nameToId, anyEntries, fuActivity, appDates, bulkDays, importDays, leftUsers,
  };
  return SNAP;
}

// SPEED (2026-10-03): when the data changed, the snapshot used to be re-read
// INSIDE the request that noticed it (~3 s, every change). Now that request
// is answered from the snapshot in hand — at most a few seconds old, which
// every reader here already allows for (STAMP_TTL_MS, and stageEnteredAt()'s
// "moved after the snapshot was built" rule) — and the new one is built in
// the background. build() swaps it in with one assignment, so a reader never
// sees half of each. The very first snapshot is still awaited, and
// ensureNextActionContext({ fresh: true }) still waits for a current one
// (the escalation sweep, which tells people about late work, uses that).
let building = null;
async function refresh() {
  if (SNAP.loaded && Date.now() - SNAP.checkedAt < STAMP_TTL_MS) return SNAP;
  if (building) return SNAP.loaded ? SNAP : building;
  await AS.loadAlertSettings().catch(() => null);
  await require('./atsWork/calendar').refresh().catch(() => null); // Admin switch "SLA counts working days only" (Extra 762); a no-op while it is off
  // builtAt = the moment the data is known to be current: nothing that could
  // change an entry happened before it without changing the stamp.
  const t0 = Date.now();
  const stamp = await stampNow();
  if (SNAP.loaded && stamp === SNAP.stamp) { SNAP.checkedAt = Date.now(); SNAP.builtAt = t0; return SNAP; }
  if (!building) {
    building = build(stamp, t0).catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[nextAction] snapshot build failed:', err.message);
      return SNAP;
    }).finally(() => { building = null; });
  }
  return SNAP.loaded ? SNAP : building;
}

function sharedRefresh() {
  if (inflight) return inflight;
  inflight = refresh().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[nextAction] snapshot refresh failed:', err.message);
    return SNAP;
  }).finally(() => { inflight = null; });
  return inflight;
}

// Await before a burst of nextActionFor() calls; concurrent callers share one read.
async function ensureNextActionContext({ fresh = false } = {}) {
  const snap = await sharedRefresh();
  if (!fresh || !building) return snap;
  await building;
  return sharedRefresh();
}

// --- The derivation -----------------------------------------------------------
// When did this application really enter its current stage? (ms or null)
function stageEnteredAt(app, snap = SNAP) {
  if (!app || !app.id || !app.stage) return null;
  const hit = snap.entries.get(`${app.id}|${app.stage}`);
  // Send to ATS is the moment a Job Portal application enters the ATS
  // workflow (its screening events do not change the stage).
  const imported = app.portalImportedAt ? new Date(app.portalImportedAt).getTime() : 0;
  if (hit) return Math.max(hit, imported);
  if (imported && !V.isPreAtsApplication(app)) return imported;
  // The snapshot is a few seconds old and this row moved after it was built:
  // the move just happened in TeamLink, so its updatedAt is the entry time.
  const upd = app.updatedAt ? new Date(app.updatedAt).getTime() : 0;
  if (snap.loaded && upd > snap.builtAt) return upd;
  return null;
}

// The application's own dates: the row the caller passed wins, the snapshot
// fills what its select left out.
const msOf = (v) => { if (!v) return 0; const t = new Date(v).getTime(); return Number.isNaN(t) ? 0 : t; };
function appDatesOf(app, snap) {
  const s = snap.appDates.get(app.id) || {};
  const pick = (k) => (Object.prototype.hasOwnProperty.call(app, k) ? app[k] : s[k]);
  return { createdAt: msOf(pick('createdAt')), updatedAt: msOf(pick('updatedAt')), interviewAt: msOf(pick('interviewAt')), joiningDate: pick('joiningDate') || null };
}

// When did it (probably) enter its current stage? The real entry, else the
// best available date (see the header): { ms, estimated, source }.
function entryEstimate(app, snap = SNAP) {
  const real = stageEnteredAt(app, snap);
  if (real) return { ms: real, estimated: false, source: 'stage-entry' };
  if (!app || !app.id) return { ms: null, estimated: true, source: null };
  const d = appDatesOf(app, snap);
  const ev = snap.anyEntries.get(`${app.id}|${app.stage}`);
  const fu = snap.fuActivity.get(app.id);
  const bulk = (ms) => snap.bulkDays.has(istDay(ms));
  const cands = [
    ['stage-event', ev ? ev.ms : 0],
    ['follow-up', fu ? fu.ms : 0],
    ['updated', d.updatedAt],
    ['created', d.createdAt],
  ].filter(([, ms]) => ms);
  const good = cands.find(([, ms]) => !bulk(ms));
  if (good) return { ms: good[1], estimated: true, source: good[0] };
  if (cands.length) return { ms: Math.max(...cands.map((c) => c[1])), estimated: true, source: 'import' };
  return { ms: null, estimated: true, source: null };
}

// The most recent sign of life on the application (for Stale): its stage
// entry, any recorded action, a follow-up, a past interview date.
function lastSignOfLife(app, enteredMs, snap = SNAP) {
  const d = appDatesOf(app, snap);
  const fu = snap.fuActivity.get(app.id);
  const now = Date.now();
  return Math.max(
    enteredMs || 0,
    snap.lastAction.get(app.id) || 0,
    fu && fu.real ? fu.ms : 0,
    d.interviewAt && d.interviewAt <= now ? d.interviewAt : 0,
  );
}

const ISO_DAY = /^(\d{4}-\d{2}-\d{2})/;

// WHO OWNS THE STEP, in order (each a person with a login):
//   1. the open follow-up's owner (who was actually handed it)
//   2. the person the requirement names for the stage's role — Recruiter /
//      HR: the application's OWN recruiter (Application.ownerRecruiterId - who added the person; founder 2026-10-29:
//      "ey login vallu upload chesthey, vallaladhey raavali"), else recruiterId (or the first of recruiterIds); TL / Dept Head: tlId;
//      BDE: bdeId, else the CLIENT's Owner BDE (Client.bdeOwner, resolved by
//      name to an active login), else the requirement's recruiter
//   3. the person the work is ATTRIBUTED to for that role (ctx.attributed =
//      { recruiter, tl, bde } each { userId, name } — utils/workers.js
//      attribute(), or the application's latest follow-up), ACTIVE logins only
//   4. nobody: ownerUserId / ownerName null ("No owner named")
const ROLE_KEY = { Recruiter: 'recruiter', HR: 'recruiter', TL: 'tl', 'Dept Head / TL': 'tl', BDE: 'bde' };
const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
function clientOwnerId(r, snap) {
  const owner = r && r.client && r.client.bdeOwner;
  return owner ? snap.nameToId.get(normName(owner)) || null : null;
}
// The login of a client's Owner BDE (Client.bdeOwner holds the name) — null when the name is not a unique active login.
function clientOwnerUserId(client) {
  const owner = client && client.bdeOwner;
  return owner ? SNAP.nameToId.get(normName(owner)) || null : null;
}
// A PERSON WHO HAS LEFT CANNOT SIGN IN (founder 2026-10-14), so a step named to them is never done and nobody else sees it as theirs
// (owner 2026-12-29: 52 Education "Ask when they will join" tasks sat on recruiters who had left). The lookups below pass over them
// to the next person the job names; with nobody left to name, the step stays unowned and the role rule (needsActionBy) still shows it.
const gone = (snap, id) => !!(id && snap.leftUsers && snap.leftUsers.has(id));
// The BDE of a client-hiring step: the job's BDE or the client's Owner BDE - never the recruiter as a stand-in.
function bdeOnly(r, snap) {
  if (!r) return { id: null, name: null, source: null };
  if (r.bdeId && !gone(snap, r.bdeId)) return { id: r.bdeId, name: (r.bde && r.bde.name) || snap.activeUsers.get(r.bdeId) || null, source: 'assigned' };
  const co = clientOwnerId(r, snap);
  return co && !gone(snap, co) ? { id: co, name: r.client.bdeOwner, source: 'client owner' } : { id: null, name: null, source: null };
}
function namedOwner(role, r, snap, app) {
  if (!r) return { id: null, name: null, source: null };
  const own = app && app.ownerRecruiterId && snap.activeUsers.has(app.ownerRecruiterId) && !gone(snap, app.ownerRecruiterId) ? app.ownerRecruiterId : null;
  // the job's recruiter, else its next recruiter (recruiterIds), skipping anyone who has left
  const jobRec = [r.recruiterId, ...String(r.recruiterIds || '').split(',')].filter(Boolean).find((id) => !gone(snap, id)) || null;
  const rec = own
    ? { id: own, name: snap.activeUsers.get(own) || null }
    : { id: jobRec, name: jobRec && jobRec === r.recruiterId ? ((r.recruiter && r.recruiter.name) || null) : null };
  if (role === 'Recruiter' || role === 'HR') return rec.id ? { ...rec, source: 'assigned' } : { id: null, name: null, source: null };
  if (role === 'TL' || role === 'Dept Head / TL') {
    return r.tlId && !gone(snap, r.tlId) ? { id: r.tlId, name: (r.tl && typeof r.tl === 'object' ? r.tl.name : r.tl) || snap.activeUsers.get(r.tlId) || null, source: 'assigned' } : { id: null, name: null, source: null };
  }
  if (role === 'BDE') {
    if (r.bdeId && !gone(snap, r.bdeId)) return { id: r.bdeId, name: (r.bde && r.bde.name) || snap.activeUsers.get(r.bdeId) || null, source: 'assigned' };
    const co = clientOwnerId(r, snap);
    if (co && !gone(snap, co)) return { id: co, name: r.client.bdeOwner, source: 'client owner' };
    // no BDE on the job: the job's recruiter is asked - and is shown as the Recruiter they are, never as "BDE"
    // (founder 2026-11-11: "A.Dhathri — BDE": "dhatri bde kaadhu")
    if (rec.id) return { ...rec, source: 'assigned', actsAs: 'Recruiter' };
  }
  return { id: null, name: null, source: null };
}

// CLIENT HIRING (user, 2026-10-13): on a CLIENT job the client makes the offer and joining letters, so the
// recruiter is never asked to "Prepare / Send Offer". What is owed, per step (utils/clientTrack.js):
//   Selected, no letter yet ........ BDE: chase the client (a WAITING state for everyone else)
//     ... on an EDUCATION job (owner 2026-12-29: "the college only says Selected or Rejected; the recruiter or TL who brought the
//         person calls and asks when they will join") there is no letter to chase: the step is the RECRUITER'S (the TL's when no
//         recruiter is named), see educationSelected()
//   Selected, client released it ... Recruiter: share the offer with the candidate (due the same day)
//   Offer shared ................... Recruiter: follow up on the answer
//   Accepted ....................... BDE: confirm the acceptance with the client / chase the joining letter
//   Joining letter released ........ Recruiter: share it (due the same day); shared: follow up the confirmation
// null = not a client-hiring step: the ordinary chain applies (internal hiring, older records).
// An Education college says only Selected or Rejected: the work after Selected is the joining, not an offer letter. Same words as the
// dashboard's own next-step line (utils/onePlace.js stand()), so the list and the task never disagree.
function educationSelected(d, today) {
  const day = (ISO_DAY.exec(String((d && d.joiningDate) || '')) || [])[1] || null;
  const said = (d && d.joiningStatus) || '';
  const base = { ownerRole: 'Recruiter', orTeamLead: true, keepDays: EDU_SELECTED_KEEP_DAYS };
  if (said === 'Not Interested') return { ...base, action: 'Close it and send another candidate' };
  if (day && ['Will Join', 'Joining Scheduled'].includes(said)) {
    if (day < today) return { ...base, action: 'Did they join? Mark joined or dropped', dueAt: day, dueSource: 'joining-date' };
    return { ...base, action: day === today ? 'Joins today: confirm it' : 'Confirm the joining on that day', dueAt: day, dueSource: 'joining-date' };
  }
  if (said === 'Will Join') return { ...base, action: 'Fix the joining date' };
  return { ...base, action: 'Ask when they will join' };
}
function clientTrackStep(app, stage, snap, today) {
  if (!['SELECTED', 'OFFER', 'OFFER_ACCEPTED'].includes(stage)) return null;
  const t = snap.tracks && snap.tracks.get(app.id);
  const o = t && t.offer;
  const j = t && t.joining;
  const dayOf = (iso) => (iso ? istDay(new Date(iso).getTime()) : null);
  const chaseOffer = { action: 'Chase the client for the offer letter', ownerRole: 'BDE', waitingOn: 'Client' };
  if (stage === 'SELECTED') {
    if (o && o.state === 'RELEASED') return { action: 'Share the offer with the candidate', ownerRole: 'Recruiter', dueAt: dayOf(o.releasedAt), dueSource: 'client-release' };
    const d = snap.appDates && snap.appDates.get(app.id);
    if (d && d.edu) return educationSelected(d, today);
    return chaseOffer;
  }
  if (stage === 'OFFER') {
    if (o && o.state === 'RELEASED') return { action: 'Share the offer with the candidate', ownerRole: 'Recruiter', dueAt: dayOf(o.releasedAt), dueSource: 'client-release' };
    if (o && o.state === 'DECLINED') return chaseOffer;
    if (o && o.state === 'SHARED') return { action: 'Follow up on the offer answer', ownerRole: 'Recruiter' };
    return null;
  }
  if (j && j.state === 'RELEASED') return { action: 'Share the joining letter with the candidate', ownerRole: 'Recruiter', dueAt: dayOf(j.releasedAt), dueSource: 'client-release' };
  if (j && j.state === 'SHARED') return { action: 'Follow up: candidate to confirm joining', ownerRole: 'Recruiter' };
  if (j && j.state === 'CONFIRMED') return null;
  if (o && o.state === 'ACCEPTED') return { action: 'Confirm acceptance and send the joining letter', ownerRole: 'BDE', waitingOn: 'Client' };
  if (o && o.state === 'ACKNOWLEDGED') return { action: 'Chase the client for the joining letter', ownerRole: 'BDE', waitingOn: 'Client' };
  return null;
}

function nextActionFor(app, ctx = {}) {
  const snap = ctx.snapshot || SNAP;
  const today = ctx.today || todayIst();
  const stage = app && app.stage;
  const internal = isInternal(app);
  let [action, ownerRole, waitingOn] = (internal ? INTERNAL_CHAIN[stage] || CLIENT_CHAIN[stage] : CLIENT_CHAIN[stage]) || ['—', '—'];
  const live = !!stage && !CLOSED_STAGES.includes(stage);
  // Client hiring: the client's letters decide who owes what (never a recruiter 'Prepare / Send Offer' on a client job).
  const ov = !internal && app && app.id ? clientTrackStep(app, stage, snap, today) : null;
  if (ov) { action = ov.action; ownerRole = ov.ownerRole; waitingOn = ov.waitingOn || null; } else if (!internal && stage === 'SELECTED') { action = 'Chase the client for the offer letter'; ownerRole = 'BDE'; waitingOn = 'Client'; }
  const r = app && app.requirement;
  const fu = ctx.followUp !== undefined ? ctx.followUp : (app && app.id ? snap.openFu.get(app.id) || null : null);
  // A follow-up the SYSTEM made for the old 'prepare the offer' flow does not override a client-hiring step.
  // (internal hiring, 2026-12-05) the automatic "Prepare and send the offer letter" chase is the Selected step's: past it, it no longer speaks
  const staleOfferChase = !!(fu && internal && fu.autoCreated && fu.purpose === 'Offer' && stage !== 'SELECTED');
  const openFu = fu && !fu.completedAt && !(ov && fu.autoCreated) && !staleOfferChase ? fu : null;
  const enteredMs = stageEnteredAt(app, snap);
  const est = live ? entryEstimate(app, snap) : { ms: enteredMs, estimated: false, source: null };
  let dueAt = null;
  let dueSource = null;
  if (live) {
    if (openFu && openFu.dueDate) { dueAt = String(openFu.dueDate).slice(0, 10); dueSource = 'follow-up'; } else {
      const set = AS.stageRule(stage);
      // B9.2: the client's own feedback promise on the Sent-to-client step.
      if (set && set.group === 'client' && r && r.clientId) {
        const own = CS.feedbackDaysNow(r.clientId);
        if (own != null) set.days = own;
      }
      const sla = STAGE_SLA[stage];
      const rule = set
        ? (set.anchor ? { anchor: set.anchor, days: set.days, fallback: (sla && sla.fallback) || 2 } : set.days)
        : sla;
      const d = appDatesOf(app, snap);
      // The step's clock starts when it was entered — but never before the
      // day the default due dates were switched on (settings.startedOn).
      const started = AS.alertSettingsNow().startedOn;
      const from = (ms) => { const day = istDay(ms); return day && started && day < started ? started : day; };
      if (rule && typeof rule === 'object') {
        const anchorDay = rule.anchor === 'interviewAt'
          ? (d.interviewAt ? istDay(d.interviewAt) : null)
          : ((ISO_DAY.exec(String(d.joiningDate || '')) || [])[1] || null);
        if (anchorDay) { dueAt = addDays(anchorDay, rule.days); dueSource = rule.anchor === 'interviewAt' ? 'interview-date' : 'joining-date'; } else if (est.ms) {
          dueAt = WD.dueAfter(from(est.ms), rule.fallback); dueSource = 'stage-sla';
        }
      } else if (Number.isFinite(rule) && est.ms) { dueAt = WD.dueAfter(from(est.ms), rule); dueSource = 'stage-sla'; }
    }
  }
  if (live && ov && ov.dueAt && !(openFu && openFu.dueDate)) { dueAt = ov.dueAt; dueSource = ov.dueSource || 'stage-sla'; }
  let dueStatus = 'closed';
  let staleDays = null;
  if (live) {
    if (!dueAt) dueStatus = 'no_due';
    else if (dueAt < today) dueStatus = 'overdue';
    else if (dueAt === today) dueStatus = 'due_today';
    else dueStatus = 'upcoming';
    // STALE: nothing has happened on it for more than staleAfterDays (the
    // old imported backlog) — whatever its due date says, unless a real date
    // still lies ahead (an interview, a joining day, a follow-up). A row
    // whose ONLY date is the bulk import's stamp is imported backlog of
    // unknown age: the stamp is not a sign of life.
    const ahead = dueAt && dueAt >= today && ['follow-up', 'interview-date', 'joining-date'].includes(dueSource);
    if (dueStatus !== 'no_due' && !ahead) {
      const since = lastSignOfLife(app, est.source === 'import' ? 0 : est.ms, snap);
      const quiet = since ? Math.floor((new Date(`${today}T00:00:00Z`) - new Date(`${istDay(since)}T00:00:00Z`)) / DAY_MS) : null;
      // an Education Selected person quiet up to ov.keepDays stays a task (a row with no sign of life at all, quiet == null, is still old backlog)
      const kept = !!(ov && ov.keepDays && quiet != null && quiet <= ov.keepDays);
      if (!kept && (quiet == null || quiet > staleAfterDays())) { dueStatus = 'stale'; staleDays = quiet; }
    }
  }
  let ownerUserId = null;
  let ownerName = null;
  let ownerSource = null;
  let shownRole = null; // the named person's own role, when it is not the step's role
  if (live) {
    if (openFu && openFu.ownerUserId && !gone(snap, openFu.ownerUserId)) {
      ownerUserId = openFu.ownerUserId; ownerName = openFu.ownerName || snap.activeUsers.get(openFu.ownerUserId) || null; ownerSource = 'follow-up';
      if (!openFu.ownerRole && snap.userRoles) shownRole = V.atsRoleLabel(snap.userRoles.get(openFu.ownerUserId)) || null;
    } else {
      let named = ov && ownerRole === 'BDE' ? bdeOnly(r, snap) : namedOwner(ownerRole, r, snap, app);
      if (!named.id && ov && ov.orTeamLead) { const tl = namedOwner('TL', r, snap, app); if (tl.id) { named = tl; ownerRole = 'TL'; } } // Education Selected: no recruiter named -> the team lead
      if (named.id) { ownerUserId = named.id; ownerName = named.name || snap.activeUsers.get(named.id) || null; ownerSource = named.source; if (named.actsAs) shownRole = named.actsAs; } else {
        const attributed = ctx.attributed || (ctx.workedBy ? { recruiter: ctx.workedBy } : null);
        const who = attributed && attributed[ROLE_KEY[ownerRole]];
        if (who && who.userId && snap.activeUsers.has(who.userId) && !gone(snap, who.userId)) {
          ownerUserId = who.userId; ownerName = snap.activeUsers.get(who.userId) || who.name || null; ownerSource = 'attributed';
          const own = snap.userRoles ? V.atsRoleLabel(snap.userRoles.get(who.userId)) : null;
          if (own && own !== ownerRole) shownRole = own;
        }
      }
    }
  }
  return {
    stage: stage || null,
    stageLabel: stage ? V.stageLabelFor(stage, { internal }) : null,
    live,
    internal,
    action: live ? ((openFu && openFu.nextAction) || action) : action,
    ownerRole: live ? ((openFu && openFu.ownerRole) || shownRole || ownerRole) : '—',
    ownerUserId,
    ownerName,
    ownerSource,
    waitingOn: live && waitingOn ? waitingOn : null,
    dueAt,
    dueSource,
    // true when the stage-entry date behind a stage-SLA due date is the best
    // available date, not a recorded stage move.
    dueEstimated: dueSource === 'stage-sla' && !!est.estimated,
    entrySource: est.source || null,
    // The REAL stage entry only (New / Unreviewed reads it).
    enteredAt: enteredMs ? new Date(enteredMs).toISOString() : null,
    dueStatus, // 'overdue' | 'due_today' | 'upcoming' | 'stale' | 'no_due' | 'closed'
    staleDays,
  };
}

// Bulk variant: Map(appId -> nextActionFor(app)). Call after
// ensureNextActionContext(); `today` is fixed once for the whole batch.
function nextActionsForApps(apps, ctx = {}) {
  const today = ctx.today || todayIst();
  const out = new Map();
  (apps || []).forEach((a) => { if (a && a.id) out.set(a.id, nextActionFor(a, { ...ctx, today })); });
  return out;
}

// --- Viewer-relative predicates --------------------------------------------------
const ROLE_OF_ATS = {
  RECRUITER: ['Recruiter'], TL: ['TL', 'Dept Head / TL'], STL: ['TL', 'Dept Head / TL'],
  BDE: ['BDE'], HR: ['HR'], ACCOUNTANT: ['Accounts'],
};
// Is the next move on this application the viewer's? The named owner, or —
// where the requirement names nobody for that role — a viewer holding that
// role inside whose scope the application already is (callers pass rows that
// are already scope-filtered).
function needsActionBy(app, na, viewer) {
  if (!na || !na.live || !viewer) return false;
  if (na.ownerUserId) return na.ownerUserId === viewer.id;
  const roles = ROLE_OF_ATS[viewer.atsRole] || [];
  return roles.includes(na.ownerRole);
}

// Entered the viewer's workflow and nobody has acted since.
function isNewUnreviewed(app, na, viewer, snap = SNAP) {
  if (!needsActionBy(app, na, viewer) || !na.enteredAt) return false;
  const entered = new Date(na.enteredAt).getTime();
  const grace = 2000; // the move's own side effects land within a second or two
  const last = Math.max(snap.lastAction.get(app.id) || 0, snap.candAction.get(app.candidateId) || 0);
  return !(last > entered + grace);
}

// ---------------------------------------------------------------------------
// "FEEDBACK PENDING" HAD FIVE NUMBERS (2026-10-09 review). Each now has ONE plain
// name and one definition; where they truly differ the label says so:
//   INTERVIEW DONE, NO FEEDBACK  isClientFeedbackPending() below: a client job whose interview has
//        happened and nobody recorded the feedback. Dashboard tile / list (recent work only: old
//        imported rows with no activity are "stale" and left out), Candidates & Pipeline tile
//        (every such application, old imports included), Calendar tile (also counts internal jobs
//        and booked slots whose time has passed).
//   CLIENT HAS NOT REPLIED       the profile was sent to the client (Shared with client / Client
//        review) and the client has not answered: dashboard "Client has not replied", Recruiter &
//        BDE "Client has not replied", Clients report.
//   MARKED "WAITING FOR FEEDBACK" Interviews report column: only interviews whose status was set to
//        Pending feedback (imported rows have no status, so it is small).
// ---------------------------------------------------------------------------
const FEEDBACK_DONE_STATUSES = ['FEEDBACK_SUBMITTED'];
function isClientFeedbackPending(app, snap = SNAP) {
  if (!app || isInternal(app)) return false;
  const done = app.stage === 'INTERVIEW_COMPLETED'
    || (app.stage === 'INTERVIEW_SCHEDULED' && ['COMPLETED', 'PENDING_FEEDBACK'].includes(app.interviewStatus));
  if (!done) return false;
  if (snap.clientFeedback.has(app.id)) return false;
  if (app.interviewResult) return false;
  if (FEEDBACK_DONE_STATUSES.includes(app.interviewStatus)) return false;
  return true;
}

// Interview date + days waiting for the Client Feedback Pending list.
function feedbackWait(app, na, today = todayIst()) {
  const at = app.interviewCompletedAt || app.interviewAt || (na && na.enteredAt) || null;
  const day = istDay(at);
  const days = day ? Math.max(0, Math.round((new Date(`${today}T00:00:00Z`) - new Date(`${day}T00:00:00Z`)) / 86400000)) : null;
  return { interviewDate: at, daysWaiting: days };
}

// --- Plug into atsVocab so every existing SLA counter reads this rule ----------
if (typeof V.setDueDateResolver === 'function') {
  // Third argument: "is it Overdue?" — a Stale row is past its date but is
  // NOT Overdue (it sits in the Stale bucket).
  V.setDueDateResolver((app) => nextActionFor(app).dueAt, todayIst, (app) => nextActionFor(app).dueStatus === 'overdue');
}
// Warm the snapshot at start-up (non-blocking).
setTimeout(() => { ensureNextActionContext(); }, 1500).unref?.();

module.exports = {
  ensureNextActionContext,
  nextActionFor,
  nextActionsForApps,
  needsActionBy,
  isNewUnreviewed,
  isClientFeedbackPending,
  feedbackWait,
  stageEnteredAt,
  entryEstimate,
  STAGE_SLA,
  STALE_AFTER_DAYS,
  EDU_SELECTED_KEEP_DAYS,
  staleAfterDays,
  isInternal,
  clientOwnerUserId,
  todayIst,
  istDay,
  CLIENT_CHAIN,
  INTERNAL_CHAIN,
  snapshot: () => SNAP,
};

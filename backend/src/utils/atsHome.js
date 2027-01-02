// ---------------------------------------------------------------------------
// THE ATS HOME — ONE dashboard for every role (user's dashboard review
// 2026-10-03, scratchpad dashboard-review-final.md A–C, and the user's direct
// requests of the same day). There are no Operations / Management / Admin
// tabs any more: every login gets this one page, built for its role and its
// scope ("your area"):
//   1. FIVE NUMBERS on top (`top`), each labelled 'now' or 'range'
//   2. WHAT DO I DO NOW (`attention`): problem lines with ONE button each
//      (Super Admin / Admin / Manager / Asst Manager / STL / BDE / HR), or the
//      short work list a TL ("Needs my check") or a Recruiter ("Do this now")
//      acts on directly
//   3. one small trend (or, for Super Admin / Admin, section C's panels:
//      Money, People today, Departments, Hiring funnel, Busiest recruiters,
//      Recruiter activity)
//
// EVERY NUMBER OPENS ITS OWN LIST RIGHT THERE: `drill` names a set that
// GET /api/dashboard/ats/home/list returns — counted by this same code, so
// the count always equals the rows. That list has its own search, filters
// (cascading, with counts) and Export (homeList / exportList below).
//
// ONE NUMBER, ONE MEANING (spec §4): a count here is a count of the same
// rows the Candidates list and the Jobs list show for the same filter —
//   Open jobs        = Jobs › Open (live statuses, V.REQUIREMENT_LIVE_STATUSES)
//   People in process= Candidates › Active: one row per candidate + job in
//                      the ATS (not Rejected / Hold / Joined; Job Portal rows
//                      only after Send to ATS). Different people are given
//                      as the small line under it.
//   Selected         = Candidates › Selected (Selected / Offer / Offer Accepted)
//
// DUE DATES, LATE AND STALE come from utils/nextAction.js (one rule for the
// whole app; the default days per step are Admin settings —
// utils/atsAlertSettings.js). A Stale row (nothing happening for 30+ days —
// the old imported backlog) is never counted Late; it has its own panel and a
// Super Admin / Admin can bulk-close it (closeStale below).
//
// SPEED: the role scope's rows (applications, jobs, who worked on them, due
// status) are read ONCE into a "world" (worldFor) shared by every login with
// the same scope, and reused while the data has not changed; every filter
// and every number is then worked out in memory.
// Test / demo rows (ZZTEST, @example.test) are never shown.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const V = require('./atsVocab');
const NA = require('./nextAction');
const RT = require('./rejectTimes'); // how many times a person was rejected (founder 2026-12-09)
const AS = require('./atsAlertSettings');
const DEPT = require('./deptHome'); // the dashboard by department (founder 2026-12-11)
const ONE = require('./onePlace'); // where a person is now, the next step, the client-by-client table (founder 2026-12-11)
const WJ = require('./willJoin'); // the day a selected person says they will join (founder 2026-12-10)
const {
  applicationWhere, requirementWhere, clientWhere, atsScopeOf: scopeOf, employeeWhere, invoiceWhere, isBdeTl,
} = require('./scope');
const A = require('./accounts');
const dateRange = require('./dateRange');

const DAY = 86400000;
const TEST_RE = /zztest|example\.test/i;
const isTest = (s) => TEST_RE.test(String(s || ''));
const CLOSED = ['REJECTED', 'JOINED', 'HIRED'];
// IN PROCESS = BEFORE SELECTED (founder 2026-12-07 "count tally"): the Selected / offer people are their own card ("Selected, not joined"), as on
// Candidates & Pipeline, so In process + Selected + Joined + On hold + Rejected add up
const NOT_ACTIVE = ['REJECTED', 'HOLD', 'JOINED', 'HIRED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const JOINED = ['JOINED', 'HIRED'];
// utils/joinedRule.js: a person whose Joining & Drop record says Dropped is not a Joined person for any count or list here (switch
// "Count people who left after joining as Joined", OFF by default). The step stays Joined (history); worldOf() loads the rule first.
const JRULE = require('./joinedRule');
const isJoined = (x) => JOINED.includes(x.a.stage) && !JRULE.excluded(x.a.id);
const SELECTED_NOT_JOINED = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const CLIENT_DECISION = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'];
const CLIENT_CHAIN = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const INTERVIEW_ON = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const SELECTED_ON = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const REVIEW_STAGES = ['NEW', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED'];
const DEAD_INTERVIEW = ['CANCELLED', 'NO_SHOW'];
const INTERNAL_HIRE = 'TeamLink Internal Hire';
// What a bulk "Close stale…" may move rows to — existing terminal / hold stages only.
const STALE_TARGETS = { REJECTED: 'Rejected (closed)', HOLD: 'On Hold' };

// THE STEP IN EVERYDAY WORDS (spec §2: Step, not Stage; Check by recruiter …).
const STEP_WORDS = {
  NEW: 'New',
  AI_INTERVIEW_REQUIRED: 'AI interview',
  AI_INTERVIEW_SCHEDULED: 'AI interview',
  AI_INTERVIEW_COMPLETED: 'Waiting for recruiter review',
  RECRUITER_REVIEW: 'Waiting for recruiter review',
  RECRUITER_APPROVED: 'Waiting for recruiter review',
  TL_REVIEW: 'Waiting for team lead review',
  WITH_BDE: 'Check by client manager (BDE)',
  BDE_APPROVED: 'Check by client manager (BDE)',
  SHARED_WITH_CLIENT: 'Sent to client',
  CLIENT_REVIEW: 'Sent to client',
  CLIENT_SHORTLISTED: 'Client shortlisted',
  INTERVIEW_SCHEDULED: 'Interview fixed',
  INTERVIEW_COMPLETED: 'Interview done',
  SELECTED: 'Selected',
  OFFER: 'Offer',
  OFFER_ACCEPTED: 'Waiting to join',
  JOINED: 'Joined',
  HIRED: 'Joined',
  HOLD: 'On hold',
  REJECTED: 'Rejected',
};
const stepWord = (stage) => STEP_WORDS[stage] || V.stageLabel(stage) || stage || '—';
const STEP_ORDER = [...new Set(Object.values(STEP_WORDS))];
const DUE_WORDS = { overdue: 'Late', due_today: 'Due today', upcoming: 'Coming up', stale: 'Not moving', no_due: 'No due date', closed: 'Done' };
const DUE_ORDER = ['overdue', 'due_today', 'upcoming', 'stale', 'no_due', 'closed'];

const and = (...parts) => {
  const p = parts.filter((x) => x && Object.keys(x).length);
  if (!p.length) return {};
  return p.length === 1 ? p[0] : { AND: p };
};
const istStart = (day) => new Date(`${day}T00:00:00+05:30`);
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// REQUIREMENTS CLOSED INSIDE THE PICKED DATES (owner 2026-12-21: "this month, this year, today ... open requirements 217, clients 250 anni same
// ga vastunnayi"): the Open requirements number is as of today, so the card also says how many were added and how many closed in the dates.
// The closes come from the audit log, read the way a requirement's own open / close history reads them (utils/reqOpenClose.js eventOf).
// A close whose day was never recorded (an older import) has no line here and is not guessed.
async function closedIdsIn(p) {
  const { eventOf } = require('./reqOpenClose'); // eslint-disable-line global-require
  const rows = await prisma.auditLog.findMany({
    where: {
      entity: 'Requirement',
      createdAt: { gte: istStart(p.from), lt: istStart(addDays(p.to, 1)) },
      OR: [
        { action: { startsWith: 'Requirement closed' } }, { action: { startsWith: 'Job closed' } },
        { action: { startsWith: 'Requirement paused' } }, { action: { startsWith: 'Job paused' } },
        { action: { startsWith: 'Requirement status' } }, { action: 'Requirement activated' },
      ],
    },
    select: { entityId: true, action: true, fromValue: true, toValue: true, reason: true },
  });
  const ids = new Set();
  rows.forEach((a) => { const e = eventOf(a); if (e && e.kind === 'closed' && a.entityId) ids.add(a.entityId); });
  return ids;
}
const fmtN = (n) => Number(n || 0).toLocaleString('en-IN');
const plural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : many}`;
const msOf = (v) => { if (!v) return 0; const t = new Date(v).getTime(); return Number.isNaN(t) ? 0 : t; };
const chunked = async (list, fn, size = 900) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...await fn(list.slice(i, i + size))); // eslint-disable-line no-await-in-loop
  return out;
};

// Which page a login gets.
function layoutOf(user) {
  const s = scopeOf(user);
  const r = s.atsRole;
  if (r === 'SUPER_ADMIN') return 'superadmin';
  if (r === 'ADMIN') return 'admin';
  if (r === 'MANAGER') return 'manager';
  if (r === 'ASSISTANT_MANAGER') return 'asstmanager';
  if (r === 'STL') return 'stl';
  // THE BDE TL (user, 2026-10-09) leads the BDE team: the client-manager page,
  // across ALL the BDE clients, not a recruiter team's page of zeros.
  if (r === 'TL' && isBdeTl(user)) return 'bde';
  if (r === 'TL') return 'tl';
  if (r === 'BDE') return 'bde';
  if (r === 'HR') return 'hr';
  if (r === 'RECRUITER') return 'recruiter';
  return s.global ? 'admin' : 'recruiter';
}
const TITLES = {
  superadmin: 'Company',
  admin: 'Company',
  manager: 'My Area',
  asstmanager: 'My Teams',
  stl: 'My Section',
  tl: 'My Team',
  recruiter: 'My Work',
  bde: 'My Clients',
  hr: 'Internal Hiring',
};
// The one question each page answers (spec §3 — "the first 5 seconds").
const QUESTIONS = {
  superadmin: 'How is the company doing, and where is the problem?',
  admin: 'How is the company doing, and where is the problem?',
  manager: 'Which of my departments is slow?',
  asstmanager: 'Which of my teams has work waiting?',
  stl: 'Which recruiter in my section has work waiting?',
  tl: 'Who in my team is waiting for my check?',
  recruiter: 'What do I do first today?',
  bde: 'Which clients have not given feedback?',
  hr: 'Who is waiting for my check, offers and joinings?',
};
// What the page shows, in one plain line under the title (user, 2026-10-05:
// a brand-new person must get the page in 20–30 seconds).
const ABOUT = {
  superadmin: 'All requirements and candidates in the company: what is late, who works on what.',
  admin: 'All requirements and candidates in the company: what is late, who works on what.',
  manager: 'Your departments: requirements, candidates, team leads and what is late.',
  asstmanager: 'Your teams: requirements, candidates, team leads and what is late.',
  stl: 'Your section: requirements, candidates, team leads and what is late.',
  tl: 'Your team: who needs your check, your recruiters and your open requirements.',
  recruiter: 'Your work for today, your interviews and your requirements.',
  bde: 'Your clients: feedback to chase, agreements and open requirements.',
  hr: 'Internal hiring: people to check, offers and joinings.',
};
const COMPANY = ['superadmin', 'admin'];
// Screening (the Job Portal step) is the recruiter's / HR's only.
const SCREENING = ['recruiter', 'hr'];

const toneOfDue = { overdue: 'red', due_today: 'amber', upcoming: 'green' };
function dueExtra(na) {
  if (!na) return {};
  if (na.dueStatus === 'stale') return { note: `Not moving${na.staleDays != null ? ` · ${na.staleDays} days` : ' · old import'}`, tone: 'amber', dueKey: 'stale' };
  return { due: na.dueAt, tone: toneOfDue[na.dueStatus] || null, dueKey: na.dueStatus };
}
const extraOf = (list) => new Map(list.map((x) => [x.a.id, dueExtra(x.na)]));

// ---- the board ---------------------------------------------------------------
function newBoard(layout) {
  return {
    layout, title: TITLES[layout], question: QUESTIONS[layout], about: ABOUT[layout], top: [], attention: { title: 'Needs attention', lines: [], rows: null },
    stale: null, side: [], departments: null, funnel: null, busiest: null, activity: null, workload: null,
    clients: null, trend: null, extras: [], sets: new Map(),
  };
}
const addSet = (b, id, def) => { b.sets.set(id, { id, ...def }); return id; };
const tile = (id, label, value, basis, extra = {}) => ({ id, label, value, basis, ...extra });
const line = (id, label, count, extra = {}) => ({ id, label, count, ...extra });

// ===========================================================================
// THE WORLD — the role scope's rows, read once, shared, reused
// ===========================================================================
const APP_SELECT = {
  id: true, candidateId: true, requirementId: true, stage: true, createdAt: true, updatedAt: true,
  // the profile's owner: its Education team and its work department (founder 2026-12-12, Team B "33 kaadhu": without it a profile N Saikumar
  // owns on Ashravya's requirement was counted for Team A - the Candidates chip and the Interview Calendar already read the owner)
  ownerRecruiterId: true,
  source: true, portalImportedAt: true, hiringType: true, interviewAt: true, interviewStatus: true,
  interviewResult: true, interviewCompletedAt: true, joiningDate: true, joinedAt: true,
  // Drops & replacements: "Dropped" on a step that is not Joined = did not join
  joiningStatus: true, rollStatus: true,
  // v3 dashboard: "Today's interviews" shows the round and the mode.
  interviewRound: true, interviewMode: true,
};
const REQ_SELECT = {
  id: true, title: true, reqCode: true, department: true, recruiterId: true, recruiterIds: true, tlId: true, bdeId: true,
  internal: true, hiringType: true, clientId: true, status: true, positionCode: true, tl: true, priority: true, employmentType: true,
  openings: true, createdAt: true, updatedAt: true, location: true, recruiter: { select: { name: true } },
};
const WORLDS = new Map(); // scope key -> { key, stamp, at, w, building }
const WORLD_MAX = 24;
const WORLD_MAX_AGE_MS = 10 * 60 * 1000;
// While a fresher copy is being read, a copy this young is still served
// (and the page says "as of HH:MM").
// PERF (Batch 1, 2026-10-09): 120 s -> 180 s. A scoped copy takes 1-15 s to read
// (a BDE's is the slowest), and every write by anybody changes the stamp, so on
// a busy day a 2-minute window meant most dashboard opens waited for a rebuild.
// The page already says "as of HH:MM"; a bulk action asks for ?fresh=1.
const WORLD_STALE_OK_MS = 180 * 1000;

let STAMP = { at: 0, v: '', snap: '' };
async function dataStamp() {
  // Never wait for nextAction's own re-read when a copy exists: it runs
  // behind, and the next request sees the change.
  const pending = NA.ensureNextActionContext();
  if (!NA.snapshot().loaded) await pending;
  const snap = NA.snapshot().stamp;
  if (Date.now() - STAMP.at < 5000 && STAMP.snap === snap) return STAMP.v;
  const r = await prisma.requirement.aggregate({ _count: { _all: true }, _max: { updatedAt: true } });
  const v = [snap, AS.alertSettingsVersion(), r._count._all, msOf(r._max.updatedAt)].join('#');
  STAMP = { at: Date.now(), v, snap };
  return v;
}

// A whole table, plain columns (names come from our own select lists, never
// from a request). DateTime columns come back as Date objects, like Prisma's.
const APP_DATES = ['createdAt', 'updatedAt', 'portalImportedAt', 'interviewAt', 'interviewCompletedAt', 'joinedAt'];
const toDate = (v) => {
  if (v === null || v === undefined || v instanceof Date) return v ?? null;
  const d = new Date(typeof v === 'bigint' ? Number(v) : v);
  return Number.isNaN(d.getTime()) ? null : d;
};
async function rawAll(table, cols, dateCols, orderBy = null) {
  if (!/^[A-Za-z]+$/.test(table) || !cols.every((x) => /^[A-Za-z]+$/.test(x))) throw new Error('bad raw read');
  const rows = await prisma.$queryRawUnsafe(`SELECT ${cols.map((x) => `"${x}"`).join(', ')} FROM "${table}"${orderBy ? ` ORDER BY "${orderBy}" ASC` : ''}`);
  if (dateCols.length) rows.forEach((r) => { dateCols.forEach((k) => { r[k] = toDate(r[k]); }); });
  return rows;
}

async function loadWorld(appWhere, reqWhere, today) {
  await require('./workDept').warm().catch(() => {}); // eslint-disable-line global-require
  const t0 = Date.now();
  // The whole company (no scope filter): plain SQL reads, ~3x faster than
  // the same rows through Prisma's object mapping.
  const global = !Object.keys(appWhere || {}).length;
  const [apps, reqs] = await Promise.all([
    global ? rawAll('Application', Object.keys(APP_SELECT), APP_DATES) : prisma.application.findMany({ where: appWhere, select: APP_SELECT }),
    prisma.requirement.findMany({ where: reqWhere, select: REQ_SELECT }),
  ]);
  const reqById = new Map(reqs.map((r) => [r.id, r]));
  const missing = [...new Set(apps.map((a) => a.requirementId).filter((id) => id && !reqById.has(id)))];
  (await chunked(missing, (part) => prisma.requirement.findMany({ where: { id: { in: part } }, select: REQ_SELECT }))).forEach((r) => reqById.set(r.id, r));
  const clientIds = [...new Set([...reqById.values()].map((r) => r.clientId).filter(Boolean))];
  const candIds = [...new Set(apps.map((a) => a.candidateId))];
  const appIds = apps.map((a) => a.id);
  // Everything in the company: read the tables whole (faster than id lists).
  const whole = appIds.length > 4000;
  const idIn = (part) => ({ applicationId: { in: part } });
  // eslint-disable-next-line global-require
  const W = require('./workers');
  const FU_SELECT = { applicationId: true, ownerUserId: true, ownerName: true, ownerRole: true, ownerPositionCode: true, tlUserId: true, tlName: true, bdeUserId: true, bdeName: true, createdAt: true };
  const EV_SELECT = { applicationId: true, fromStage: true, toStage: true, action: true, actorUserId: true, actorName: true, actorRole: true, actorPositionCode: true, actorSide: true, createdAt: true };
  const [clients, cands, dir, fus, evs] = await Promise.all([
    chunked(clientIds, (part) => prisma.client.findMany({ where: { id: { in: part } }, select: { id: true, name: true, bdeOwner: true, ownerDepartment: true } })),
    whole ? rawAll('Candidate', ['id', 'name'], []) : chunked(candIds, (part) => prisma.candidate.findMany({ where: { id: { in: part } }, select: { id: true, name: true } })),
    W.loadDirectory(),
    whole
      ? rawAll('ApplicationFollowUp', Object.keys(FU_SELECT), ['createdAt'], 'createdAt')
      : chunked(appIds, (part) => prisma.applicationFollowUp.findMany({ where: idIn(part), select: FU_SELECT, orderBy: { createdAt: 'asc' } })),
    whole
      ? rawAll('ApplicationStageEvent', Object.keys(EV_SELECT), ['createdAt'], 'createdAt')
      : chunked(appIds, (part) => prisma.applicationStageEvent.findMany({ where: idIn(part), select: EV_SELECT, orderBy: { createdAt: 'asc' } })),
  ]);
  const clientById = new Map(clients.map((x) => [x.id, x]));
  reqById.forEach((r) => { r.client = clientById.get(r.clientId) || null; });
  const candName = new Map(cands.map((x) => [x.id, x.name]));
  const group = (list) => { const m = new Map(); list.forEach((x) => { if (!m.has(x.applicationId)) m.set(x.applicationId, []); m.get(x.applicationId).push(x); }); return m; };
  const fuBy = group(fus);
  const evBy = group(evs);
  // handovers (utils/handover.js): a Joined candidate counts for who got them Selected, read from before any handover
  const HO = await require('./handover').handoversFor(whole ? null : apps.filter((a) => JOINED.includes(a.stage)).map((a) => a.id)); // eslint-disable-line global-require
  const recruiterOfReq = (r) => (r && (r.recruiterId || String(r.recruiterIds || '').split(',').filter(Boolean)[0])) || null;
  const rows = apps.map((a) => {
    const r = reqById.get(a.requirementId) || null;
    a.requirement = r; // nextAction / isInternal read it
    const req = r || {};
    const attrReq = { recruiterId: recruiterOfReq(r), tlId: req.tlId, tl: req.tl, bdeId: req.bdeId, positionCode: req.positionCode, department: req.department, ownerId: a.ownerRecruiterId || null };
    const who = W.attribute(attrReq, fuBy.get(a.id) || [], evBy.get(a.id) || [], dir.person);
    // THE JOINING'S CREDIT (founder 2026-11-10): a Joined row is shown and counted under who got them Selected, not under whoever has
    // the candidate now; live rows stay with who follows them up now (they are the one to act)
    if (JOINED.includes(a.stage)) {
      const jd = /^\d{4}-\d{2}-\d{2}/.test(String(a.joiningDate || '')) ? `${String(a.joiningDate).slice(0, 10)}T23:59:59+05:30` : (a.joinedAt || null);
      const credit = W.joinCredit(attrReq, fuBy.get(a.id) || [], evBy.get(a.id) || [], dir.person, jd, HO.get(a.id));
      // nobody on record had joined the company by then: an earlier recruiter's work - never the one who has the candidate now
      who.recruiter = credit || W.uncredited(req.internal, dir.person, jd);
      // ...and under that recruiter's own team lead (founder 2026-11-25), not the requirement's
      const ownTl = credit ? W.teamLeadOf(dir.person, credit, W.joinCreditTime(evBy.get(a.id) || [], jd)) : null;
      if (ownTl) who.tl = ownTl;
    }
    const live = !CLOSED.includes(a.stage);
    return {
      a,
      who: { recruiter: who.recruiter || null, tl: who.tl || null, bde: who.bde || null },
      live,
      pre: V.isPreAtsApplication(a),
      internal: NA.isInternal(a),
      na: live ? NA.nextActionFor(a, { today }) : null,
      cand: candName.get(a.candidateId) || '—',
      evs: (evBy.get(a.id) || []).map((e) => ({ to: e.toStage, from: e.fromStage, at: msOf(e.createdAt), actor: e.actorUserId || null, actorName: e.actorName || null, side: e.actorSide || null, role: e.actorRole || null, imp: /import/i.test(e.action || '') || /^imported from/i.test(e.actorName || '') })), // a sheet import: its action or its actor says so
    };
  });
  // THE RECRUITER'S SEAT beside their name (founder 2026-11-30: "recruiters names pakkaney valla positions kuda raavali - MED 4 ah, EDU 3
  // ah"): the seat they hold today, else the last one they held (a person who has left).
  require('./sameName').onePerName(rows, ['recruiter', 'tl', 'bde']); // one line per person in the lists // eslint-disable-line global-require
  const eduTeamOfUser = new Map(); // userId -> 'A' | 'B' (Education seats EDU-1..5 / EDU-6..10)
  try {
    const asg = await prisma.positionAssignment.findMany({ select: { fromDate: true, toDate: true, position: { select: { code: true } }, employee: { select: { userId: true } } }, orderBy: { fromDate: 'asc' } });
    const seatOf = new Map();
    asg.forEach((a) => {
      const uid = a.employee && a.employee.userId;
      if (!uid || (a.toDate && a.toDate < a.fromDate) || a.fromDate > today) return;
      const cur = seatOf.get(uid);
      const live = !a.toDate || a.toDate >= today;
      if (!cur || live || !cur.live) seatOf.set(uid, { code: a.position.code, live });
    });
    rows.forEach((x) => { const r = x.who.recruiter; if (r && r.userId && seatOf.has(r.userId)) x.who.recruiter = { ...r, seat: seatOf.get(r.userId).code }; });
    // the candidate's department: whose medical work it is (utils/workDept.js - MFG seats Non IT Medical, MED seats Medical), by the seat shown
    // beside the recruiter
    const WDp = require('./workDept'); // eslint-disable-line global-require
    rows.forEach((x) => { x.wdept = WDp.of(x.a.id, (x.a.requirement && x.a.requirement.department) || null, x.a.ownerRecruiterId, x.who.recruiter ? x.who.recruiter.seat : null); });
    // EDUCATION TEAM A / TEAM B (founder 2026-12-04: "education ki dashboard lo, candidates pipeline lo, interview calendar lo, team a team b
    // vundali"): an Education candidate belongs to the team of the seat shown beside its recruiter (EDU-1..5 Team A, EDU-6..10 Team B)
    const AS = require('./applicationSeat'); // eslint-disable-line global-require
    const letter = (seat) => { const t = AS.eduTeamOfSeat(AS.normSeat(seat)); return t ? t.slice(-1) : null; };
    seatOf.forEach((v, uid) => { const l = letter(v.code); if (l) eduTeamOfUser.set(uid, l); });
    // the SAME rule as the Candidates chip and the Interview Calendar: the profile's own seat (its latest follow-up), else its owner's
    // Education seat (utils/applicationSeat.js eduTeamOfApp); only then the seat shown beside the recruiter
    await AS.seatMap();
    rows.forEach((x) => {
      const dep = x.wdept !== undefined && x.wdept !== null ? x.wdept : (x.a.requirement && x.a.requirement.department);
      x.isEdu = /^education$/i.test(dep || '');
      if (!x.isEdu) { x.eduTeam = null; return; }
      const own = AS.eduTeamOfApp(x.a.id, x.a.ownerRecruiterId);
      x.eduTeam = own ? own.slice(-1) : (x.who.recruiter ? letter(x.who.recruiter.seat) : null);
    });
  } catch (err) { console.error('[atsHome] recruiter seats:', err.message); } // eslint-disable-line no-console
  // Per job: who worked on it and the sources on it (the person / source filters on jobs).
  const reqPeople = new Map();
  const reqSources = new Map();
  const reqCands = new Map(); // per job: the people on it (the Candidate filter on jobs)
  rows.forEach((x) => {
    if (!reqCands.has(x.a.requirementId)) reqCands.set(x.a.requirementId, new Set());
    reqCands.get(x.a.requirementId).add(x.a.candidateId);
    const id = x.a.requirementId;
    if (!reqPeople.has(id)) reqPeople.set(id, { recruiter: new Set(), tl: new Set(), bde: new Set() });
    const p = reqPeople.get(id);
    ['recruiter', 'tl', 'bde'].forEach((k) => { if (x.who[k]) p[k].add(x.who[k].key); });
    if (x.a.source) { if (!reqSources.has(id)) reqSources.set(id, new Set()); reqSources.get(id).add(x.a.source); }
  });
  return {
    rows, byId: new Map(rows.map((x) => [x.a.id, x])), reqs, reqById, reqPeople, reqSources, reqCands, eduTeamOfUser,
    builtAt: Date.now(), buildMs: Date.now() - t0, today,
  };
}

async function worldFor(user, opts = {}) {
  // NISH (shared pool, utils/scope.js): the dashboard stays the login's own work - "My interviews" are theirs, not the whole pool's
  return worldOf(applicationWhere(user, { sharedPool: false }), requirementWhere(user, { sharedPool: false }), opts);
}
// A DEPARTMENT'S ONLY LEAD SEES WHAT THE SUPER ADMIN SEES OF IT (founder 2026-12-12, Bhavana: Super Admin Non IT Medical 15 clients / 49 in process,
// her login 6 / 10): a TL / STL / Manager with departments and no team of their own also gets every row the company counts in those departments
// (the work department, utils/workDept.js - an MFG seat on a Medical job is Non IT Medical), not only the rows their login reaches. Education
// TLs with a team keep their own rows. The indexes of the world are made again with the added rows.
async function withDeptRows(user, layout, w0) {
  const s = scopeOf(user);
  const depts = (s.departments || []).filter(Boolean);
  if (!['tl', 'stl', 'manager', 'asstmanager'].includes(layout) || !depts.length || (s.teams || []).length) return w0;
  const want = new Set(depts.map((d) => String(d || '').toLowerCase().replace(/[^a-z]/g, '')));
  const cw = await companyWorld();
  const extra = cw.rows.filter((x) => !w0.byId.has(x.a.id) && want.has(String((x.wdept !== undefined && x.wdept !== null ? x.wdept : (x.a.requirement && x.a.requirement.department)) || '').toLowerCase().replace(/[^a-z]/g, '')));
  if (!extra.length) return w0;
  const rows = [...w0.rows, ...extra];
  const reqById = new Map(w0.reqById);
  const reqs = [...w0.reqs];
  extra.forEach((x) => { const r = cw.reqById.get(x.a.requirementId); if (r && !reqById.has(r.id)) { reqById.set(r.id, r); reqs.push(r); } });
  const reqPeople = new Map([...w0.reqPeople].map(([k, v]) => [k, { recruiter: new Set(v.recruiter), tl: new Set(v.tl), bde: new Set(v.bde) }]));
  const reqSources = new Map([...w0.reqSources].map(([k, v]) => [k, new Set(v)]));
  const reqCands = new Map([...w0.reqCands].map(([k, v]) => [k, new Set(v)]));
  extra.forEach((x) => {
    const id = x.a.requirementId;
    if (!reqCands.has(id)) reqCands.set(id, new Set());
    reqCands.get(id).add(x.a.candidateId);
    if (!reqPeople.has(id)) reqPeople.set(id, { recruiter: new Set(), tl: new Set(), bde: new Set() });
    ['recruiter', 'tl', 'bde'].forEach((k) => { if (x.who[k]) reqPeople.get(id)[k].add(x.who[k].key); });
    if (x.a.source) { if (!reqSources.has(id)) reqSources.set(id, new Set()); reqSources.get(id).add(x.a.source); }
  });
  return { ...w0, rows, byId: new Map(rows.map((x) => [x.a.id, x])), reqs, reqById, reqPeople, reqSources, reqCands };
}
// The whole company's rows (the same cached copy the Super Admin page reads): the department TL's results boxes read their
// department out of it (dropsAndMonths), so a TL sees every joining / drop / replacement of their department.
const companyWorld = (opts = {}) => worldOf({}, {}, opts);
async function worldOf(appWhere, reqWhere, { fresh = false } = {}) {
  await JRULE.refresh({ fresh }); // who is a dropped person (utils/joinedRule.js): the Joined counts below read it synchronously
  // ?fresh=1 (a bulk action, the reminders, the tests): the next-action snapshot must be current too, not only the rows.
  if (fresh) await NA.ensureNextActionContext({ fresh: true });
  const today = NA.todayIst();
  const key = crypto.createHash('md5').update(JSON.stringify([appWhere, reqWhere, today])).digest('hex');
  const stamp = await dataStamp();
  const hit = WORLDS.get(key);
  const age = hit && hit.w ? Date.now() - hit.at : Infinity;
  if (!fresh && hit && hit.w && hit.stamp === stamp && age < WORLD_MAX_AGE_MS) return hit.w;
  const start = () => {
    const entry = WORLDS.get(key) || {};
    if (entry.building) return entry.building;
    const p = loadWorld(appWhere, reqWhere, today).then((w) => {
      WORLDS.delete(key);
      WORLDS.set(key, { key, stamp, at: Date.now(), w, building: null });
      while (WORLDS.size > WORLD_MAX) WORLDS.delete(WORLDS.keys().next().value);
      return w;
    }).catch((err) => { const e = WORLDS.get(key); if (e) e.building = null; throw err; });
    WORLDS.set(key, { ...entry, key, building: p });
    return p;
  };
  // Nothing was written since this copy was read (same stamp) and it is only
  // "old": serve it and read a new one behind it, never make a person wait for
  // a rebuild that would come back identical.
  if (!fresh && hit && hit.w && hit.stamp === stamp) {
    start().catch((err) => console.error('[atsHome] world refresh failed:', err.message)); // eslint-disable-line no-console
    return hit.w;
  }
  // Changed since: serve the young copy and read a fresh one behind it.
  if (!fresh && hit && hit.w && age < WORLD_STALE_OK_MS) {
    start().catch((err) => console.error('[atsHome] world refresh failed:', err.message)); // eslint-disable-line no-console
    return hit.w;
  }
  // a read asked for right after a save must not be answered by a copy that started reading before it
  if (fresh) { const going = (WORLDS.get(key) || {}).building; if (going) await going.catch(() => {}); }
  return start();
}

// Warm the company-wide copy shortly after start-up, so the first Super
// Admin / Admin dashboard after a restart does not wait for it.
// SPEED (2026-10-03): it now starts after 0.5 s instead of 6 s, and it
// registers itself as the copy being built — a dashboard request that comes
// in meanwhile JOINS this read (worldFor's start() returns entry.building)
// instead of reading the whole company a second time alongside it. Then the
// board is built once for a real Super Admin, so its code is compiled when
// the first person asks. Same functions, same rows: nothing is computed
// differently. utils/candidateWarmup.js waits for this before its own work.
let WARM = null;
function warmCompanyWorld() {
  if (WARM) return WARM;
  WARM = (async () => {
    await NA.ensureNextActionContext();
    const today = NA.todayIst();
    const key = crypto.createHash('md5').update(JSON.stringify([{}, {}, today])).digest('hex');
    if (!WORLDS.has(key)) {
      const stamp = await dataStamp();
      const p = loadWorld({}, {}, today).then((w) => {
        const e = WORLDS.get(key);
        // A request may have finished a newer copy meanwhile: keep that one.
        if (!e || e.building === p) WORLDS.set(key, { key, stamp, at: Date.now(), w, building: null });
        return w;
      }).catch((err) => { const e = WORLDS.get(key); if (e && e.building === p) WORLDS.delete(key); throw err; });
      if (!WORLDS.has(key)) WORLDS.set(key, { key, building: p });
      await p;
    }
    const sa = (await prisma.user.findMany({
      where: { role: 'SUPER_ADMIN', status: 'Active' }, select: { id: true, name: true, email: true }, take: 20,
    })).find((u) => !/zztest|example\.test/i.test(`${u.name} ${u.email}`));
    // eslint-disable-next-line global-require
    const user = sa ? await require('./identity').resolveIdentity(sa.id) : null;
    // The page asks for range=month by default: keep THAT board (same cache key) and its
    // Team leads list, so the first dashboard after a restart is served from memory.
    if (user) {
      const b0 = await buildHomeCached(user, { query: { range: 'month' } });
      await homeList(user, b0, '__tls').catch(() => null); // reads the team world (4-15 s the first time)
    }
    // Batch 1 perf: the copies of the people who signed in lately (a BDE's or a
    // Manager's copy is the slow one: 7-15 s). Read one at a time, a few at most,
    // behind the company copy, so their first dashboard after a restart is quick.
    // Same worldFor() the dashboard uses; a test login is never warmed.
    const recent = await prisma.user.findMany({
      where: { status: 'Active', atsAccess: true, lastLoginAt: { gte: new Date(Date.now() - 3 * DAY) } },
      select: { id: true, name: true, email: true }, orderBy: { lastLoginAt: 'desc' }, take: 12,
    }).catch(() => []);
    const seen = new Set();
    for (const u of recent) {
      if (seen.size >= 6) break;
      if (isTest(`${u.name} ${u.email}`)) continue;
      // eslint-disable-next-line no-await-in-loop, global-require
      const idn = await require('./identity').resolveIdentity(u.id).catch(() => null);
      if (!idn) continue;
      const wk = JSON.stringify([applicationWhere(idn), requirementWhere(idn)]);
      if (seen.has(wk)) continue;
      seen.add(wk);
      // eslint-disable-next-line no-await-in-loop
      await worldFor(idn).catch(() => null);
      // eslint-disable-next-line no-await-in-loop
      const bw = await buildHomeCached(idn, { query: { range: 'month' } }).catch(() => null);
      // eslint-disable-next-line no-await-in-loop
      if (bw) await homeList(idn, bw, '__tls').catch(() => null);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 1500));
    }
  })().catch((err) => console.error('[atsHome] warm-up failed:', err.message)); // eslint-disable-line no-console
  return WARM;
}
setTimeout(warmCompanyWorld, 500).unref?.();

// ===========================================================================
// THE DASHBOARD FILTERS (user feedback 2026-10-03 #4 + the FILTER RULE)
// ===========================================================================
// Date range (only the "In range" cards) · Department · Client · TL ·
// Recruiter · BDE · Job · Hiring type · Priority · Source. Each one only
// NARROWS the login's role scope; the URL carries them. The options are
// worked out from the rows matching every OTHER filter (cascading), with
// counts, never a zero option. People filters use the Recruiter & BDE
// attribution (utils/workers.js), so they match the names on the rows.
// jobType (NISH, IT staffing: Contract / Full Time / Contract to Hire = the requirement's employmentType) is only ever sent by a screen built
// with VITE_ATS_PROFILE=it-staffing; TeamLink's never sends it.
// (the employment type is checked by atsMoreFilters appOk / reqOk below, with what each joining was marked as)
const MORE_KEYS = ['city', 'positions', 'exp', 'immediate', 'expYears', 'expFrom', 'expTo', 'locCur', 'locPref', 'noticeIn'];
const FILTER_KEYS = ['department', 'clientId', 'candidateId', 'tl', 'recruiter', 'bde', 'requirementId', 'hiring', 'priority', 'source', 'jobType', 'eduTeam', ...MORE_KEYS];
// THE REQUIREMENTS PAGE'S FILTERS (founder 2026-12-09, utils/atsReqFilters.js): Search, Specialization, Qualification, Designation, Status,
// State, District, Work status, Agreement - the ids of the matching requirements, kept on the filters (not enumerable) by context()
const RQF = require('./atsReqFilters');
const reqOn = (f, except) => !!(f && f.__req) && !except.includes('req');
// THE CANDIDATES PAGE'S FILTERS (founder 2026-12-09, utils/atsCandFilters.js): the matching applications, kept on the filters by context()
const CQF = require('./atsCandFilters');
const candOn = (f, except) => !!(f && f.__cand) && !except.includes('cand');
// MORE FILTERS (founder 2026-12-09, utils/atsMoreFilters.js): Location (where the person lives OR where the job is), Positions,
// Freshers / Experienced, Immediate joiners. context() reads their index once and keeps it on the filters (not enumerable).
const MF = require('./atsMoreFilters');
const CFIL = require('./candidateFilters');
const moreOn = (f) => !!(f && f.__more);
// Filters a role does not get: a recruiter never picks (or sees) other people.
const HIDDEN_FILTERS = {
  recruiter: ['recruiter', 'tl', 'bde'],
  hr: ['recruiter', 'tl', 'bde', 'clientId'],
  bde: ['bde'],
  tl: ['tl'],
  // THE BDE TL (user, 2026-10-10) leads the client managers: no Recruiter / Team lead pickers,
  // and she may pick a client manager (BDE).
  // 2026-11-11: she gets the Super Admin's page, so the Super Admin's filters too (Recruiter / BDE, Team lead)
  bdetl: [],
};
// SEVERAL VALUES PER FILTER (founder 2026-11-20): each filter holds a comma list (or a repeated parameter); a row stays when it has ANY of them,
// the filters are AND-ed. The list is kept as the cleaned csv (cache keys, links) and read with multiHas() / parseMulti().
const MPH = require('./multiParam');
const csvQ = (v) => MPH.multiCsv(Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : (typeof v === 'string' ? v : ''));
const hasAnyOf = (raw, values) => MPH.multiHasAny(raw, values);
function readFilters(layout, q) {
  const s = (v) => csvQ(v);
  const f = {};
  FILTER_KEYS.forEach((k) => { if (s(q[k]) && !(HIDDEN_FILTERS[layout] || []).includes(k)) f[k] = s(q[k]).slice(0, 1500); });
  // The v3 filter bar (components/ui/PageFilterBar.jsx) sends ONE person as
  // recruiterId / bdeId: a user id, or an attribution key ("n:…") as is.
  const asKey = (v) => (v.includes(':') ? v : `u:${v}`);
  [['recruiterId', 'recruiter'], ['bdeId', 'bde']].forEach(([qk, k]) => {
    if (s(q[qk]) && !f[k] && !(HIDDEN_FILTERS[layout] || []).includes(k)) f[k] = MPH.multiCsv(MPH.parseMulti(s(q[qk]).slice(0, 1500)).map(asKey));
  });
  if (f.hiring) { const h = MPH.parseMulti(f.hiring).filter((x) => ['client', 'internal'].includes(x)); if (h.length === 1) f.hiring = h[0]; else delete f.hiring; } // both ticked = no filter
  return f;
}
// INTERNAL HIRING SHOWS ONLY IN HR (founder 2026-12-11: "internal vi dheenlo asalu mix cheyyoddhu", "internal related mottham hr dhaanlo ney
// kanipinchali"): our own staff's hiring is left out of every number and list of the dashboard, until HR is asked for - the HR department,
// Client / Internal = Internal, an HR recruiter, or that very person / requirement picked. The HR login's own page is not touched.
const INTERNAL_IN_LISTS = ['department', 'hiring', 'recruiter']; // these dropdowns still offer HR
const noInternal = (f, except) => !!(f && f.__noInt) && !INTERNAL_IN_LISTS.some((k) => except.includes(k));
function hidesInternal(user, layout, f) {
  if (layout === 'hr' || f.hiring || f.recruiter || f.candidateId || f.requirementId || f.clientId) return false;
  if (MPH.parseMulti(f.department).some((d) => /^hr$/i.test(d))) return false;
  const own = (scopeOf(user).departments || []).filter(Boolean);
  return !(own.length && own.every((d) => /^hr$/i.test(d)));
}
// An application row against the filters (except some).
function rowMatches(x, f, except = []) {
  const { a } = x;
  if (x.internal && noInternal(f, except)) return false;
  const r = a.requirement || {};
  if (f.__noMed && /^medical$/i.test((x.wdept !== undefined ? x.wdept : r.department) || '')) return false; // the Non IT desk (ctx __noMed)
  if (f.__onlyDepts && !f.__onlyDepts.has(String((x.wdept !== undefined && x.wdept !== null ? x.wdept : r.department) || '').toLowerCase().replace(/[^a-z]/g, ''))) return false; // a department lead (ctx)
  const on = (k) => !!f[k] && !except.includes(k);
  if (on('department') && !MPH.multiHas(f.department, (x.wdept !== undefined ? x.wdept : r.department) || '__none__')) return false;
  if (on('clientId') && !MPH.multiHas(f.clientId, r.clientId)) return false;
  if (on('requirementId') && !MPH.multiHas(f.requirementId, a.requirementId)) return false;
  if (on('hiring') && x.internal !== (f.hiring === 'internal')) return false;
  if (on('priority') && !MPH.multiHas(f.priority, r.priority)) return false;
  if (on('source') && !MPH.multiHas(f.source, a.source)) return false;
  for (const k of ['recruiter', 'tl', 'bde']) if (on(k) && !(x.who && x.who[k] && MPH.multiHas(f[k], x.who[k].key))) return false;
  if (moreOn(f) && !except.includes('more') && !MF.appOk(f.__more.ix, f.__more.mf, a.candidateId, a.requirementId)) return false;
  if (reqOn(f, except) && !f.__req.ids.has(a.requirementId)) return false;
  if (candOn(f, except) && !f.__cand.ids.has(a.id)) return false;
  // THE CANDIDATE TICK-LIST (founder 2026-12-09, like the Client list): only the picked people's applications
  if (on('candidateId') && !MPH.multiHas(f.candidateId, a.candidateId)) return false;
  // Education Team A / B (2026-12-04): narrows the EDUCATION rows only (Medical + "Education · Team A" keeps all of Medical)
  if (on('eduTeam') && x.isEdu && !MPH.multiHas(f.eduTeam, x.eduTeam || '__none__')) return false;
  return true;
}
// A job against the filters: its own fields, or (people / source) the
// applications on it — a job counts for a person who worked on it, or who it names.
const PERSON_FIELD = { recruiter: 'recruiterId', tl: 'tlId', bde: 'bdeId' };
function reqMatches(w, r, f, except = []) {
  const on = (k) => !!f[k] && !except.includes(k);
  if ((r.internal || r.hiringType === INTERNAL_HIRE) && noInternal(f, except)) return false;
  if (f.__noMed && /^medical$/i.test(r.department || '')) return false; // the Non IT desk (ctx __noMed)
  if (f.__onlyDepts && !f.__onlyDepts.has(String(r.department || '').toLowerCase().replace(/[^a-z]/g, ''))) return false; // a department lead (ctx)
  if (on('department') && !MPH.multiHas(f.department, r.department || '__none__')) return false;
  if (on('clientId') && !MPH.multiHas(f.clientId, r.clientId)) return false;
  if (on('requirementId') && !MPH.multiHas(f.requirementId, r.id)) return false;
  if (on('hiring') && (!!r.internal || r.hiringType === INTERNAL_HIRE) !== (f.hiring === 'internal')) return false;
  if (on('priority') && !MPH.multiHas(f.priority, r.priority)) return false;
  if (on('source') && !hasAnyOf(f.source, [...(w.reqSources.get(r.id) || new Set())])) return false;
  if (moreOn(f) && !except.includes('more') && !MF.reqOk(f.__more.ix, f.__more.mf, r.id)) return false;
  if (reqOn(f, except) && !f.__req.ids.has(r.id)) return false;
  if (candOn(f, except) && !f.__cand.reqIds.has(r.id)) return false;
  if (on('candidateId') && !hasAnyOf(f.candidateId, [...((w.reqCands && w.reqCands.get(r.id)) || new Set())])) return false;
  for (const k of ['recruiter', 'tl', 'bde']) {
    if (!on(k)) continue;
    const worked = (w.reqPeople.get(r.id) || {})[k];
    const wantKeys = MPH.parseMulti(f[k]);
    const named = wantKeys.some((key) => key.startsWith('u:') && (r[PERSON_FIELD[k]] === key.slice(2) || (k === 'recruiter' && String(r.recruiterIds || '').split(',').includes(key.slice(2)))));
    // a recruiter's OPEN requirements are the ones named to them (founder 2026-12-11, one number everywhere: the Recruiters table and the
    // person's own page count these); a closed one also counts for whoever worked on it
    if (k === 'recruiter' && !named && isLiveReq(r)) return false;
    if (!(worked && wantKeys.some((key) => worked.has(key))) && !named) return false;
  }
  // Education Team A / B: an Education job worked on (or named) by a recruiter on that team's seats
  if (on('eduTeam') && /^education$/i.test(r.department || '')) {
    const want = MPH.parseMulti(f.eduTeam);
    const team = w.eduTeamOfUser || new Map();
    const people = [...(((w.reqPeople.get(r.id) || {}).recruiter) || new Set())].map((key) => String(key).replace(/^u:/, ''));
    String(r.recruiterIds || '').split(',').concat(r.recruiterId || []).filter(Boolean).forEach((id) => people.push(id));
    if (!people.some((id) => want.includes(team.get(id)))) return false;
  }
  return true;
}
const isLiveReq = (r) => V.REQUIREMENT_LIVE_STATUSES.includes(r.status);
const recruiterOf = (r) => (r && (r.recruiterId || String(r.recruiterIds || '').split(',').filter(Boolean)[0])) || null;
const ids = (list) => list.map((x) => (x.a ? x.a.id : x.id));

function filterOptions(c, base, every = base) {
  const hidden = HIDDEN_FILTERS[c.filterLayout || c.layout] || [];
  // rows: which rows to count (default: every step); distinct: count each value once per requirement
  // every step counts (founder 2026-12-10: a person sent to 4 clients, but the Client list said only the one still in process): rejected,
  // joined and left rows too, so each list agrees with the candidate box and the candidate list
  const facet = (key, valueOf, labelOf, { limit = 300, rows = every, distinct = null } = {}) => {
    if (hidden.includes(key)) return null;
    const m = new Map();
    const seen = new Set();
    rows.forEach((x) => {
      if (!rowMatches(x, c.f, [key])) return;
      const v = valueOf(x);
      if (!v) return;
      const label = labelOf(x);
      if (isTest(label)) return;
      if (distinct) { const k = `${v}|${distinct(x)}`; if (seen.has(k)) return; seen.add(k); }
      const e = m.get(v) || { value: v, label, count: 0 };
      e.count += 1;
      m.set(v, e);
    });
    const list = [...m.values()].sort((x, y) => y.count - x.count || String(x.label).localeCompare(String(y.label)));
    const out = list.slice(0, limit);
    // The picked value always stays listed, so its chip can be read.
    MPH.parseMulti(c.f[key]).forEach((pv) => { if (!out.some((o) => o.value === pv)) out.push({ value: pv, label: (list.find((o) => o.value === pv) || {}).label || pv, count: 0 }); });
    return out;
  };
  const r = (x) => x.a.requirement || {};
  const person = (k) => (x) => (x.who && x.who[k] ? x.who[k].key : null);
  const personLabel = (k) => (x) => x.who[k].label;
  return {
    department: facet('department', (x) => r(x).department || '__none__', (x) => r(x).department || 'No department'),
    clientId: facet('clientId', (x) => (!x.internal && r(x).clientId) || null, (x) => (r(x).client ? r(x).client.name : '—')),
    // the candidates, most applications first (founder 2026-12-09: "ilaaga candidates list display avvali" - like the Client list)
    // the person's number = every requirement they are on, any step (the same number the candidate box shows; founder 2026-12-09:
    // "data correct ga vundali, asalu mismatch avvakudadhu") - not only the ones open in the ATS today
    candidateId: facet('candidateId', (x) => x.a.candidateId || null, (x) => x.cand || '—', { limit: 5000, rows: every, distinct: (x) => x.a.requirementId }),
    tl: facet('tl', person('tl'), personLabel('tl')),
    recruiter: facet('recruiter', person('recruiter'), personLabel('recruiter')),
    bde: facet('bde', person('bde'), personLabel('bde')),
    // THE REQUIREMENT LIST (founder 2026-12-10: "dashboard lo reqs filter kuda vundali"): code, title and client, so two "Faculty requirement" can be told apart
    requirementId: facet('requirementId', (x) => x.a.requirementId, (x) => [r(x).reqCode, r(x).title, x.internal ? 'TeamLink' : (r(x).client || {}).name].filter(Boolean).join(' · ') || '—', { limit: 1500, rows: every }),
    hiring: facet('hiring', (x) => (x.internal ? 'internal' : 'client'), (x) => (x.internal ? 'Internal hiring' : 'Client hiring')),
    priority: facet('priority', (x) => r(x).priority || null, (x) => r(x).priority),
    source: facet('source', (x) => (x.a.source && x.a.source.length <= 60 ? x.a.source : null), (x) => x.a.source),
    eduTeam: facet('eduTeam', (x) => x.eduTeam || null, (x) => `Education Team ${x.eduTeam}`),
    // where the picked clients / requirements are (the boxes beside Client and Requirement)
    clientPlace: (c.f.__places && c.f.__places.client) || null,
    reqPlace: (c.f.__places && c.f.__places.req) || null,
  };
}
// THE PICKED CLIENT'S OFFICIAL LOCATION, AND THE PICKED REQUIREMENT'S (founder 2026-12-11: "client ni select chesinappudu official client
// location ani ravali, reqs kuda ... pakkana location filter kuda ravali"): the client's town and state from its agreement's address
// (utils/clientPlaces.js); a requirement's own location, else its client's. Ticking a place keeps only the picked ones that are there.
const NO_PLACE = 'Location not given';
const placeText = (p) => [p && (p.city || p.district), p && p.state].filter(Boolean).join(', ') || NO_PLACE;
// a requirement's own place, else its client's
function reqPlaceText(r, places) {
  const own = String(r.location || '').replace(/\s+/g, ' ').trim();
  const city = own && MF.cityOf(own);
  const at = placeText(places.get(r.clientId));
  if (!own || (city && at.startsWith(`${city},`))) return at;
  if (!city) return own.slice(0, 60);
  const st = require('./clientPlaceTable').placeFromTable({ street: city }, '').state; // "Hyderabad, Telangana", as the clients' places are written // eslint-disable-line global-require
  return st ? `${city}, ${st}` : city;
}
// THE LOCATIONS IN EVERY LIST (founder 2026-12-11, on the lists of requirements and of candidates: "ee reqs yokka locations?"): the place of the
// requirement (or client), and where the candidate lives. For the column, the Location filters and the Excel file.
async function putPlaces(kind, rows) {
  if (!['app', 'req', 'client'].includes(kind) || !rows.length) return;
  const places = await require('./clientPlaces').all(); // eslint-disable-line global-require
  if (kind === 'client') { rows.forEach((r) => { r.place = placeText(places.get(r.id)); }); return; }
  const idOf = (r) => (kind === 'req' ? r.id : r.requirementId);
  const uniq = (key) => [...new Set(rows.map(key).filter(Boolean))];
  const reqs = await chunked(uniq(idOf), (part) => prisma.requirement.findMany({ where: { id: { in: part } }, select: { id: true, location: true, clientId: true } }));
  const of = new Map(reqs.map((r) => [r.id, reqPlaceText(r, places)]));
  rows.forEach((r) => { r.place = of.get(idOf(r)) || NO_PLACE; });
  if (kind !== 'app') return;
  const people = await chunked(uniq((r) => r.candidateId), (part) => prisma.candidate.findMany({ where: { id: { in: part } }, select: { id: true, location: true } }));
  const lives = new Map(people.map((p) => [p.id, CFIL.cityOf(p.location) || null]));
  rows.forEach((r) => { r.lives = lives.get(r.candidateId) || null; });
}
async function applyPlaces(f, q) {
  if (!f.clientId && !f.requirementId) return;
  const clientIds = MPH.parseMulti(f.clientId).slice(0, 200);
  const reqIds = MPH.parseMulti(f.requirementId).slice(0, 200);
  const places = await require('./clientPlaces').all(); // eslint-disable-line global-require
  const ofClient = (id) => placeText(places.get(id));
  const listOf = (idList, of) => {
    const m = new Map();
    idList.forEach((id) => m.set(of(id), (m.get(of(id)) || 0) + 1));
    return [...m.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([value, count]) => ({ value, label: value, count }));
  };
  const out = {};
  if (clientIds.length) {
    out.client = listOf(clientIds, ofClient);
    const want = csvQ(q.clientPlace);
    if (want) f.clientId = MPH.multiCsv(clientIds.filter((id) => MPH.multiHas(want, ofClient(id)))) || '__none__';
  }
  if (reqIds.length) {
    const rows = await prisma.requirement.findMany({ where: { id: { in: reqIds } }, select: { id: true, location: true, clientId: true } });
    const of = new Map(rows.map((r) => [r.id, reqPlaceText(r, places)]));
    const ofReq = (id) => of.get(id) || NO_PLACE;
    out.req = listOf(reqIds, ofReq);
    const want = csvQ(q.reqPlace);
    if (want) f.requirementId = MPH.multiCsv(reqIds.filter((id) => MPH.multiHas(want, ofReq(id)))) || '__none__';
  }
  Object.defineProperty(f, '__places', { value: out, enumerable: false });
}

// ---- the request ----------------------------------------------------------------------
// ONE GLOBAL DATE FILTER (dashboard review #2): Today / This week / This
// month (default). It moves every "what happened" number (interviews,
// joinings, money, funnel, new jobs); the "as it stands" numbers (open jobs,
// in process, late…) are always now — and they say so in their own words.
const PERIODS = ['today', 'this_week', 'this_month'];
// The v3 filter bar's Date range also offers these (and a custom From → To).
const MORE_PERIODS = ['yesterday', 'last_7', 'last_week', 'last_month', 'this_quarter', 'this_year'];
const PERIOD_WORD = { today: 'today', this_week: 'this week', this_month: 'this month', yesterday: 'yesterday', last_7: 'in the last 7 days', last_week: 'last week', last_30: 'in the last 30 days', last_month: 'last month', this_quarter: 'this quarter', this_year: 'this year', all: 'so far' };
const PREV_WORD = { today: 'yesterday', this_week: 'last week', this_month: 'last month', yesterday: 'the day before', last_7: 'the 7 days before', last_week: 'the week before', last_30: 'the 30 days before', last_month: 'the month before', this_quarter: 'last quarter', this_year: 'last year', all: '' };
function previousPeriod(p) {
  if (p.key === 'last_month') {
    const [y, m] = p.from.split('-').map(Number);
    return { from: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10), key: 'prev' };
  }
  if (p.key === 'this_quarter' || p.key === 'this_year') {
    const [y, m] = p.from.split('-').map(Number);
    const back = p.key === 'this_year' ? 12 : 3;
    const from = new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    const len = Math.round((new Date(`${p.to}T00:00:00Z`) - new Date(`${p.from}T00:00:00Z`)) / DAY);
    const to = addDays(from, len);
    return { from, to: to < end ? to : end, key: 'prev' };
  }
  if (p.key === 'this_month') {
    const [y, m] = p.from.split('-').map(Number);
    const from = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    const sameDay = `${from.slice(0, 8)}${p.to.slice(8, 10)}`;
    return { from, to: sameDay < end ? sameDay : end, key: 'prev' };
  }
  const len = Math.round((new Date(`${p.to}T00:00:00Z`) - new Date(`${p.from}T00:00:00Z`)) / DAY) + 1;
  const shift = p.key === 'this_week' ? 7 : len;
  return { from: addDays(p.from, -shift), to: addDays(p.to, -shift), key: 'prev' };
}

async function context(user, req) {
  const { can } = require('../middleware/auth'); // eslint-disable-line global-require
  const s = scopeOf(user);
  const layout = layoutOf(user);
  const q = (req && req.query) || {};
  const today = NA.todayIst();
  const filterLayout = isBdeTl(user) ? 'bdetl' : layout;
  const f = readFilters(filterLayout, q);
  await applyPlaces(f, q);
  if (hidesInternal(user, layout, f)) Object.defineProperty(f, '__noInt', { value: true, enumerable: false });
  { const mf = MF.parse(q, user); if (MF.any(mf)) Object.defineProperty(f, '__more', { value: { mf, ix: await MF.index() }, enumerable: false }); }
  { const rq = RQF.parse(q); if (RQF.any(rq)) Object.defineProperty(f, '__req', { value: { rq, ids: await RQF.idSet(user, rq) }, enumerable: false }); }
  { const cq = CQF.parse(q); if (CQF.any(cq)) Object.defineProperty(f, '__cand', { value: { cq, ...(await CQF.sets(user, cq)) }, enumerable: false }); }
  // The v3 filter bar's ranges: week / month / 30d / custom / all ("Any time"). ONE alias table: utils/dateRange.js.
  const qRange = dateRange.canonKey(q.range);
  const known = PERIODS.includes(qRange) || MORE_PERIODS.includes(qRange) || ['last_30', 'all', 'custom'].includes(qRange);
  if (qRange && !known) throw new (dateRange.RangeError400)(`Unknown date range "${String(q.range).slice(0, 40)}"`);
  const custom = qRange === 'custom' || (!qRange && (q.from || q.to));
  const key = custom ? 'custom' : (qRange || 'this_month');
  let period;
  if (key === 'all') period = { from: '2000-01-01', to: today };
  else period = dateRange.resolve(key === 'custom' ? { range: 'custom', from: String(q.from || ''), to: String(q.to || '') } : { range: key }, today);
  period.key = key;
  const noPrev = key === 'all';
  const prev = noPrev ? { from: '1900-01-01', to: '1900-01-01', key: 'prev' } : previousPeriod(period);
  const [clientDesk, mayMoney, systemAlerts] = await Promise.all([
    can(user, null, 'clients', 'Client List', 'view'),
    can(user, 'accounts', 'accounts', 'Invoices', 'view'),
    // Integration / AI-credit alerts: Super Admin by default; an Admin only
    // when Role Catalog grants Dashboard / System Alerts.
    can(user, null, 'dashboard', 'System Alerts', 'view'),
  ]);
  // THE MEDICAL DESK THIS LOGIN SEES (founder 2026-12-04, scope.js medicalShownAs): for the Manufacturing / Non IT desk a Medical job it reaches
  // (a shared Medical client's) is "Non IT Medical" - in the department list and in the department filter
  const medAs = require('./scope').medicalShownAs(user); // eslint-disable-line global-require
  const deptAsked = f.department || '';
  // ...but on the DASHBOARD the same as the Super Admin's (founder 2026-12-12: "bhavana ki non it medical lo, em em vunnayo same avey, super admin
  // login lo, bhavana login lo vundali" - her Non IT Medical read 10 / 15 / 96 clients and 3 / 60 open requirements): the Medical department's
  // jobs and people are not counted here at all, and her Non IT Medical is exactly the Super Admin's Non IT Medical
  if (medAs) Object.defineProperty(f, '__noMed', { value: true, enumerable: false });
  // ...and a department's only lead counts their own departments only (founder 2026-12-12, "prathi okkari login lo pin to pin": Keerthana's
  // Medical login showed a Non IT Medical card of 10 clients / 2 requirements, the Super Admin's has 15 / 3) - each of their departments is then
  // the Super Admin's, row for row (withDeptRows adds the department's rows their login does not reach)
  {
    const sc = scopeOf(user);
    const own = (sc.departments || []).filter(Boolean);
    if (['tl', 'stl', 'manager', 'asstmanager'].includes(layout) && own.length && !(sc.teams || []).length) Object.defineProperty(f, '__onlyDepts', { value: new Set(own.map((d) => String(d).toLowerCase().replace(/[^a-z]/g, ''))), enumerable: false });
  }
  return {
    user, s, layout, filterLayout, today, f, dept: deptAsked, medAs, period, prev, noPrev, clientDesk, mayMoney, systemAlerts,
    word: PERIOD_WORD[key] || `in ${period.label || `${period.from} – ${period.to}`}`, prevWord: PREV_WORD[key] || 'the period before',
    screening: SCREENING.includes(layout),
    monthStart: `${today.slice(0, 7)}-01`, yearStart: `${today.slice(0, 4)}-01-01`,
  };
}

const inDay = (ms, day) => ms >= istStart(day).getTime() && ms < istStart(day).getTime() + DAY;
const BOUNDS = new Map();
const inPeriod = (ms, p) => {
  const k = `${p.from}|${p.to}`;
  let bd = BOUNDS.get(k);
  if (!bd) { bd = [istStart(p.from).getTime(), istStart(addDays(p.to, 1)).getTime()]; BOUNDS.set(k, bd); if (BOUNDS.size > 200) BOUNDS.clear(); }
  return ms >= bd[0] && ms < bd[1];
};
// AN INTERVIEW COUNTS ONE WAY EVERYWHERE (founder 2026-12-11: "ikkada oka count, paina inkoka count, cards meedha" - the card said 40, the recruiter
// table 17: the table left out everyone whose interview day passed without "Interview done" being pressed, the rejected ones mostly): a dated
// interview that was not cancelled and not a no-show, by its date.
const ivIn = (x, p) => !x.pre && !!x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), p);
const liveInterview = (a) => !DEAD_INTERVIEW.includes(a.interviewStatus);
// THE PICKED DATES, IN EVERY BOX (founder 2026-12-08: "dashboard lo vunna data mottham ee month dhey ayyi vundali ... paina filter petti select
// chesukunte, appudu aa respective dhaaniki related dhi raavali ... pin to pin"): with a date range picked, every box counts only what falls in
// it; All time shows everything, as before. wholeOf = the same dates to the END of the week / month / quarter / year, for what falls DUE (work
// due, agreements ending): "this month" then means the whole month, not only up to today.
const rangedOf = (c) => !!(c && c.period && c.period.key !== 'all');
const dayIn = (d, p) => { const v = d ? String(d).slice(0, 10) : ''; return !!v && v >= p.from && v <= p.to; };
function wholeOf(p) {
  if (!p || p.key === 'all') return p;
  const [y, m] = p.from.split('-').map(Number);
  const end = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
  if (p.key === 'this_month') return { ...p, to: end(y, m) };
  if (p.key === 'this_quarter') return { ...p, to: end(y, m + 2) };
  if (p.key === 'this_year') return { ...p, to: `${y}-12-31` };
  if (p.key === 'this_week') return { ...p, to: addDays(p.from, 6) };
  return p;
}
// A BULK IMPORT IS NOT "THIS MONTH" (the rule of Candidates by department and step, 46b8bc72): the day a person reached the step they are at
// now - the latest move into it, else the day they were added - is 0 (no day) when a sheet import wrote that step or the row came in with an
// import (created on an import day, no history). Late work, the team's work due and Ageing leave such rows out when a date range is picked.
function reachedStepAt(x) {
  const snap = NA.snapshot();
  let last = null;
  (x.evs || []).forEach((e) => { if (e.to === x.a.stage && (!last || e.at > last.at)) last = e; });
  // MOVED BY THE SYSTEM ON ARRIVAL (founder 2026-12-08: "ee board asalu tally avvatledhu, this month aney filter ki" - 779 Job Portal
  // applicants who applied in November were moved New -> With recruiter by the 65% rule in one run on 1 Dec and counted as December): an
  // automatic move out of New is not the day the person reached the step - the day they came in is.
  if (last && last.role === 'SYSTEM' && (!last.from || last.from === 'NEW')) last = null;
  if (last) return last.imp ? 0 : (x.a.stage === 'REJECTED' ? require('./rejections').actualRejectDay(last.at, x.a.interviewAt) : last.at); // eslint-disable-line global-require
  if (x.a.stage === 'REJECTED') { const at = msOf(x.a.updatedAt); return (snap.bulkDays || new Set()).has(NA.istDay(at)) ? 0 : at; }
  const at = msOf(x.a.createdAt);
  return (snap.importDays || new Set()).has(NA.istDay(at)) ? 0 : at;
}
const notImported = (x) => reachedStepAt(x) !== 0;
// The calendar months the picked dates touch (up to today), oldest first, each cut to the dates; at most `max` (the newest).
function monthsOfPeriod(p, today, max = 24) {
  const to = p.to < today ? p.to : today;
  const out = [];
  for (let m = to.slice(0, 7); out.length < max && m >= p.from.slice(0, 7); m = prevMonthOf(m)) {
    const first = `${m}-01`;
    const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
    out.unshift({ key: m, from: first < p.from ? p.from : first, to: last > to ? to : last });
  }
  return out;
}
// THE JOIN DAY — one rule for the whole product (2026-10-06 reconciliation):
// the same as utils/reportsPlus.js joinDayOf (ATS Reports: Joining, Time to
// fill, Targets; Recruiter joinings): the joining date (a year outside
// 2015–2100 is a typing slip, not a date), else joinedAt, else the first
// recorded move into Joined. 'Any time' counts every joined person, dated or not.
const joinDay = (x) => {
  const { a } = x;
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(a.joiningDate || ''));
  if (m && +m[1] >= 2015 && +m[1] <= 2100) return String(a.joiningDate).slice(0, 10);
  if (a.joinedAt) return NA.istDay(a.joinedAt);
  const evs = x.evs || [];
  const ev = evs.find((e) => JOINED.includes(e.to) && !JOINED.includes(e.from)) || [...evs].reverse().find((e) => JOINED.includes(e.to));
  return ev && ev.at ? NA.istDay(ev.at) : null;
};
const joinDayIn = (x, dayFrom, dayTo, any = false) => {
  if (any) return true;
  const d = joinDay(x);
  return !!d && d >= dayFrom && d <= dayTo;
};
const joinedSince = (x, dayFrom, dayTo, any = false) => isJoined(x) && joinDayIn(x, dayFrom, dayTo, any);
// Joined in the period and since left (a Dropped record), while the Joined count leaves them out: "N left after joining" under the Joined card.
const leftSince = (x, dayFrom, dayTo, any = false) => JOINED.includes(x.a.stage) && JRULE.excluded(x.a.id) && joinDayIn(x, dayFrom, dayTo, any);
// WHERE A JOINED PERSON'S DAY COMES FROM (2026-10-10, "why is Joined empty?"):
//   entered  a joining date someone typed (year 2015–2100)
//   stamp    the joinedAt stamp
//   moved    only the day somebody moved the person to Joined (a guess from history)
//   none     no day at all — counted in the TOTAL, in no month
//   wrong    a joining date WAS typed but it is not a date (2203-05-12, 1954-10-03);
//            such a row only has a day when joinedAt / the move gives one
const joinFacts = (x) => {
  const { a } = x;
  const raw = String(a.joiningDate || '').trim();
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(raw);
  const entered = !!m && +m[1] >= 2015 && +m[1] <= 2100;
  const day = joinDay(x);
  const how = entered ? 'entered' : a.joinedAt ? 'stamp' : day ? 'moved' : 'none';
  return { day, how, wrong: !!raw && !entered ? raw.slice(0, 10) : null };
};
// The extra the lists behind the Joined numbers carry: the day used and where it came from.
const joinExtraOf = (list) => new Map(list.map((x) => { const f = joinFacts(x); return [x.a.id, { joinDay: f.day, joinHow: f.how, joinWrong: f.wrong }]; }));
// A LATE ENTRY NEVER COUNTS AFTER THE JOINING (founder 2026-12-03: four candidates who joined in October / November were added and
// clicked through to Joined on 3 Dec, and showed as added and selected in December): someone who has joined was added and selected on
// or before their joining day. So for a person who reached Joined with a typed joining date, the day they were added and the day they
// were selected are capped at that joining day. Everyone else keeps the day the step was clicked.
const joinCapMs = (x) => {
  if (!(JOINED.includes(x.a.stage) || (x.evs || []).some((e) => JOINED.includes(e.to)))) return null;
  const f = joinFacts(x);
  return f.how === 'entered' && f.day ? msOf(`${f.day}T23:59:59+05:30`) : null;
};
const capAt = (x, ms) => { const cap = joinCapMs(x); return cap != null && ms > cap ? cap : ms; };
const enteredIn = (x, stages, p) => x.evs.some((e) => stages.includes(e.to) && !(e.from && stages.includes(e.from)) && inPeriod(e.at, p));

// ▲▼ against the period before ("▲ 12 vs last month").
function delta(c, cur, prev) {
  if (prev === null || prev === undefined || c.noPrev) return null;
  const d = cur - prev;
  // pct: the % change the v3 StatCard draws (null when the period before had none).
  if (!d) return { dir: 'same', text: `same as ${c.prevWord}`, pct: 0, prev };
  return { dir: d > 0 ? 'up' : 'down', text: `${d > 0 ? '▲' : '▼'} ${fmtN(Math.abs(d))} vs ${c.prevWord}`, pct: prev > 0 ? Math.round((d / prev) * 1000) / 10 : null, prev };
}

// A job is BACKLOG when it has been open 30+ days, or came in with a bulk
// import (an IST day with hundreds of rows — utils/nextAction.js bulkDays):
// the imported trackers name no recruiter, so those are not today's work.
function isBacklogJob(r) {
  const bulk = NA.snapshot().bulkDays || new Set();
  return msOf(r.createdAt) < Date.now() - 30 * DAY || bulk.has(NA.istDay(r.createdAt));
}

// Everyone marked Joined in `rows`, split by where their joining day comes from.
// Makes the lists: joined-total, joined-nodate, joined-wrongdate.
function joinedFigures(b, rows) {
  const joined = rows.filter(isJoined);
  const facts = joined.map((x) => ({ x, f: joinFacts(x) }));
  const noDate = facts.filter(({ f }) => !f.day && !f.wrong).map(({ x }) => x);
  const wrong = facts.filter(({ f }) => f.wrong).map(({ x }) => x);
  const moved = facts.filter(({ f }) => f.how === 'moved').map(({ x }) => x);
  const noMonth = facts.filter(({ f }) => !f.day).length;
  const set = (id, title, list) => addSet(b, id, { kind: 'app', title, ids: ids(list), extra: joinExtraOf(list) });
  set('joined-total', 'Joined in total', joined);
  set('joined-nodate', 'Marked Joined, but no joining date', noDate);
  set('joined-wrongdate', 'Marked Joined, joining date looks wrong', wrong);
  set('joined-history', 'Marked Joined, day taken from when they were moved', moved);
  const out = {
    total: joined.length, noDate: noDate.length, wrong: wrong.length, moved: moved.length, noMonth,
    drills: { total: 'joined-total', noDate: noDate.length ? 'joined-nodate' : null, wrong: wrong.length ? 'joined-wrongdate' : null, moved: moved.length ? 'joined-history' : null },
  };
  b.joinFigures = out;
  return out;
}

// ---- DROPS & REPLACEMENTS (founder 2026-11-10: "dropped history kuda dashboard lo anipinchela pettu. & also, replacement related dhi kuda..
// chusey vallaki clumzy avvakunda easy vundali") -------------------------------------------------------------------------------------------
// Five cards, each opening its own list (Joined · Dropped · Reason · Replacement), on the same filters and period as the rest of the page:
//   Left after joining    joined, then left: a drop recorded on the joining (joindrop/core.js reportDrop), the drop day in the period
//   Did not join          selected / offered, then dropped before joining (step closed with joining status Dropped), in the period
//   Replacement to give   the client asked for a replacement and the new person has not joined yet (any day: open work)
//   Client to decide      left inside the replacement period in the period, and the client has not said yes or no
//   Replaced              the replacement joined in the period
// Hidden when all five are 0.
const istDayOf = (v) => { const t = msOf(v); return t ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : null; };
const dmyShort = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${+m[3]} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[2] - 1]}` : ''; };
function replacementWord(r) {
  if (r.replacementStatus === 'Closed') return ['Replaced', 'green'];
  if (r.replacementStatus === 'New candidate added') return ['New candidate added', 'blue'];
  if (r.replacementStatus === 'Requested' || r.replacementDecision === 'NEEDED') return ['Replacement to give', 'red'];
  if (r.replacementStatus === 'Not needed' || r.replacementDecision === 'NOT_NEEDED') return ['Not needed', 'grey'];
  if (r.replacementDecision === 'LATER') return ['Client will decide later', 'amber'];
  if (r.dropWithinGuarantee === 0) return ['Outside the replacement period', 'grey'];
  if (Number(r.backfilled)) return ['Not recorded', 'grey']; // an old drop brought in from the sheets
  return ['Waiting for the client', 'amber'];
}
async function droppedRecords() {
  try {
    const S = require('../joindrop/schema'); // eslint-disable-line global-require
    if (await S.ensure()) {
      const rows = await S.rows('SELECT "applicationId", "backfilled", "joinedOn", "droppedOn", "dropReason", "dropReasonDetail", "dropWithinGuarantee", "guaranteeEndsOn", "replacementDecision", "replacementStatus", "replacementApplicationId", "updatedAt", "dropReportedAt" FROM "JoiningRecord" WHERE "status" = \'Dropped\'');
      // AN OLD JOINING MARKED DROPPED WITH THE DAY IT WAS MARKED (founder 2026-12-05: "vallu ey dates na drop ayyaro adhey vundali, last month dhi
      // kaadhu"): twelve sheet joinings from March - September were marked Dropped on 18 Nov with 18 Nov as the drop day. For a joining brought in
      // from the sheets, a drop day equal to the day somebody recorded it is not the day they left: it counts as "day not recorded" (the "so far"
      // figure only, never in a month or a date range) until the real day is put in with Correct on the Joining & Drop record.
      return rows.map((r) => (Number(r.backfilled) && r.droppedOn && r.dropReportedAt && String(r.droppedOn).slice(0, 10) === istDayOf(r.dropReportedAt)
        ? { ...r, droppedOn: null, markedOn: String(r.droppedOn).slice(0, 10) } : r));
    }
  } catch (err) { console.error('[atsHome] drops failed:', err.message); } // eslint-disable-line no-console
  return [];
}
// the day a "did not join" was closed: the last move to a closed step, else the last change
const closedDayOf = (x) => { const e = [...x.evs].reverse().find((v) => v.to === 'REJECTED'); return istDayOf(e ? e.at : x.a.updatedAt); };
// a replacement given with no new candidate linked on an old sheet joining (founder 2026-12-07: the dropped & replaced sheet) has no day:
// it counts under "so far" only, never in the month it was typed in
const replacedDayOf = (w, r) => { const x = r.replacementApplicationId && w.byId.get(r.replacementApplicationId); if (x) return joinFacts(x).day || null; if (Number(r.backfilled) && !r.replacementApplicationId) return null; return String(r.updatedAt || '').slice(0, 10); };
function dropExtra(r) {
  const [repl, replTone] = replacementWord(r);
  const reason = r.dropReason && /^other/i.test(r.dropReason) && r.dropReasonDetail ? r.dropReasonDetail : (r.dropReason && !/^not recorded$/i.test(r.dropReason) ? r.dropReason : null);
  return {
    dropKind: 'left', joinedOn: r.joinedOn || null, droppedOn: r.droppedOn || null, dropReason: reason,
    inGuarantee: r.dropWithinGuarantee === 1 ? true : (r.dropWithinGuarantee === 0 ? false : null), guaranteeEndsOn: r.guaranteeEndsOn || null,
    replacement: repl, replTone, note: `Left ${r.droppedOn ? dmyShort(r.droppedOn) : `(day not recorded${r.markedOn ? ` - marked dropped on ${dmyShort(r.markedOn)}` : ''})`}${reason ? ` · ${reason}` : ''} · ${repl}`, tone: replTone === 'red' ? 'red' : 'amber',
  };
}
// The list behind "N left after joining" on a joinings card credited by utils/recruiterJoinings.js (ids only): the drop day and reason from the record.
const leftExtraOfIds = (appIds) => new Map(appIds.map((id) => {
  const d = JRULE.dropInfo(id) || {};
  const within = d.within === true ? ' · inside the replacement period' : (d.within === false ? ' · after the replacement period' : '');
  return [id, { dropKind: 'left', droppedOn: d.droppedOn || null, dropReason: d.reason || null, inGuarantee: d.within === undefined ? null : d.within, note: `Left ${d.droppedOn ? dmyShort(d.droppedOn) : '(day not recorded)'}${d.reason ? ` · ${d.reason}` : ''}${within}`, tone: 'amber' }];
}));
const nojoinExtra = (day) => ({ dropKind: 'nojoin', droppedOn: day, joinedOn: null, dropReason: null, replacement: null, note: `Did not join · ${dmyShort(day)}`, tone: 'amber' });
// a set over these rows (the department / company copy for a TL, the BDE TL and the admins: setRows reads set.world)
const recSetOf = (b, w, id, title, list) => {
  const sorted = [...list].sort((x, y) => String(y.droppedOn || '').localeCompare(String(x.droppedOn || '')));
  return addSet(b, id, { kind: 'app', title, world: w, ids: sorted.map((r) => r.applicationId).filter((a) => w.byId.has(a)), extra: new Map(sorted.map((r) => [r.applicationId, dropExtra(r)])) });
};
const noJoinOf = (rows, recs) => {
  const recorded = new Set(recs.map((r) => r.applicationId));
  return rows.filter((x) => x.a.joiningStatus === 'Dropped' && !JOINED.includes(x.a.stage) && !recorded.has(x.a.id)).map((x) => ({ x, day: closedDayOf(x) }));
};

async function dropsWidget(c, b, k, rowsIn = k.sel, w = b.world, recsIn = null, scopeWord = '') {
  const rows = rowsIn.filter((x) => !x.internal); // our own people who left are not a client's drops
  const recs = recsIn || await droppedRecords();
  const inSel = new Set(rows.map((x) => x.a.id));
  const p = c.period;
  const inP = (d) => !!d && d >= p.from && d <= p.to;
  const left = recs.filter((r) => inSel.has(r.applicationId));
  // an old drop brought in from the sheets has no drop day: it counts under "so far" only
  const leftP = left.filter((r) => (r.droppedOn ? inP(r.droppedOn) : p.key === 'all'));
  const noJoin = noJoinOf(rows, recs).filter((o) => inP(o.day));
  const toGive = left.filter((r) => (r.replacementDecision === 'NEEDED' || r.replacementStatus === 'Requested' || r.replacementStatus === 'New candidate added') && !['Closed', 'Not needed'].includes(r.replacementStatus));
  const toDecide = leftP.filter((r) => !r.replacementDecision && !r.replacementStatus && r.dropWithinGuarantee !== 0 && !Number(r.backfilled));
  const replaced = left.filter((r) => { if (r.replacementStatus !== 'Closed') return false; const d = replacedDayOf(w, r); return d ? inP(d) : p.key === 'all'; });
  const sfx = scopeWord ? ` · ${scopeWord}` : '';
  recSetOf(b, w, 'drop-left', `Left after joining ${c.word}${sfx}`, leftP);
  recSetOf(b, w, 'repl-todo', `Replacement to give${sfx}`, toGive);
  recSetOf(b, w, 'repl-wait', `Client to decide on a replacement (left ${c.word})${sfx}`, toDecide);
  recSetOf(b, w, 'repl-done', `Replaced ${c.word}${sfx}`, replaced);
  const nj = [...noJoin].sort((x, y) => String(y.day).localeCompare(String(x.day)));
  addSet(b, 'drop-nojoin', { kind: 'app', world: w, title: `Did not join ${c.word}${sfx}`, ids: nj.map((o) => o.x.a.id), extra: new Map(nj.map((o) => [o.x.a.id, nojoinExtra(o.day)])) });
  const cards = [
    { id: 'drop-left', label: 'Left after joining', hint: `Joined, then left ${c.word}`, value: leftP.length, tone: 'red', drill: 'drop-left', button: 'See who', zero: `Nobody left ${c.word}` },
    { id: 'drop-nojoin', label: 'Did not join', hint: `Selected, then dropped before joining ${c.word}`, value: noJoin.length, tone: 'yellow', drill: 'drop-nojoin', button: 'See who', zero: `No drops before joining ${c.word}` },
    { id: 'repl-todo', label: 'Replacement to give', hint: 'The client asked for a replacement; the new person has not joined yet', value: toGive.length, tone: 'red', drill: 'repl-todo', button: 'Open', zero: 'No replacement pending' },
    { id: 'repl-wait', label: 'Client to decide', hint: `Left inside the replacement period ${c.word}; the client has not said if they want a replacement`, value: toDecide.length, tone: 'yellow', drill: 'repl-wait', button: 'Chase', zero: 'No decision pending' },
    { id: 'repl-done', label: 'Replaced', hint: `The replacement joined ${c.word}`, value: replaced.length, tone: 'green', drill: 'repl-done', button: 'See who', zero: `No replacement joined ${c.word}` },
  ];
  if (!cards.some((x) => x.value)) return null;
  return { id: 'drops', type: 'alerts', size: 'full', title: `Drops & replacements${scopeWord ? ` — ${scopeWord}` : ''}`, cards };
}

// THE COMPLETE ATS PICTURE (founder 2026-12-09: "candidates report, joinings report, rejected report, interviews report, positions,
// reqs, clients, droppeds, replacement, candidates openings, qualifications, specializations, designations etc... mottham complete ats
// related anni dashboard lo kanipinchali"). The pieces the other boxes do not already show: requirements by status, positions (openings)
// filled and still open, clients, rejections by reason, and the people by qualification / specialization / designation / experience.
// Over the same rows and filters as Drops & replacements; every number opens its list.
const PIC_JUNK = /^(none|null|nil|na|n\/a|0|-|—|\.|other|others|nan|undefined)$/i;
const picClean = (v) => String(v || '').split(',').map((t) => t.trim()).filter((t) => t && !PIC_JUNK.test(t)).join(', ');
const PIC_ALIAS = { btechbe: 'btech', be: 'btech', mtechme: 'mtech', me: 'mtech', computerscienceandengineering: 'cse', computerscienceengineering: 'cse', computerscienceandengineeringcse: 'cse' };
const picKey = (v) => { const k = picClean(v).toLowerCase().replace(/[^a-z0-9]/g, ''); return PIC_ALIAS[k] || k; };
// a job-portal education line is "Degree, Specialization, College[, City]": the degree is the first part, the subject the second
const picPart = (v, i) => { const t = String(v || '').split(',').map((x) => x.trim())[i] || ''; return PIC_JUNK.test(t) ? '' : t; };
const picDegree = (v) => { const t = String(v || '').split(',')[0].trim(); if (/^others?$/i.test(t)) return 'Other degree'; return PIC_JUNK.test(t) ? '' : t; };
// one bar per value, the same spelling counted once (B.Tech / BTECH / B tech), the most used spelling shown; the rest under "Other"
function picBars(b, w, prefix, title, people, valueOf, top = 10) {
  const groups = new Map();
  const none = [];
  people.forEach((p) => {
    const raw = valueOf(p);
    const key = picKey(raw);
    if (!key) { none.push(p); return; }
    if (!groups.has(key)) groups.set(key, { spell: new Map(), list: [] });
    const g = groups.get(key);
    const sp = picClean(raw);
    g.spell.set(sp, (g.spell.get(sp) || 0) + 1);
    g.list.push(p);
  });
  const all = [...groups.entries()].map(([key, g]) => ({ key, label: [...g.spell.entries()].sort((x, y) => y[1] - x[1])[0][0], list: g.list }))
    .sort((x, y) => y.list.length - x.list.length);
  const shown = all.slice(0, top);
  const rest = all.slice(top).flatMap((g) => g.list);
  const set = (id, label, list) => addSet(b, `${prefix}-${id}`.slice(0, 120), { kind: 'app', world: w, title: `${title}: ${label}`, ids: list.map((p) => p.appId) });
  const rows = shown.map((g) => ({ key: g.key, label: g.label, value: g.list.length, drill: set(g.key, g.label, g.list) }));
  if (rest.length) rows.push({ key: '__other', label: `Other (${all.length - top} more)`, value: rest.length, drill: set('__other', 'Other', rest) });
  if (none.length) rows.push({ key: '__none', label: 'Not recorded', value: none.length, tone: 'grey', drill: set('__none', 'Not recorded', none) });
  return { rows, kinds: all.length, total: people.length };
}

// A PROFILE REALLY ADDED (not brought in together from an old sheet): somebody added it in the app, or its day is not a sheet day. Sheet day =
// 30 or more profiles with nobody's name on the adding, since the app started (Oct 2026); older dates are the sheets' own dates.
let SHEET_DAYS = { at: 0, days: new Set() };
async function sheetDays() {
  if (Date.now() - SHEET_DAYS.at < 5 * 60000) return SHEET_DAYS.days;
  try {
    const rows = await prisma.$queryRawUnsafe('SELECT (a."createdAt" + 19800000) / 86400000 AS d, COUNT(*) AS n FROM "Application" a WHERE a."createdAt" >= 1790812800000 '
      + 'AND NOT EXISTS (SELECT 1 FROM "ApplicationStageEvent" e WHERE e."applicationId" = a."id" AND e."fromStage" IS NULL AND e."actorUserId" IS NOT NULL) GROUP BY 1 HAVING n >= 30');
    SHEET_DAYS = { at: Date.now(), days: new Set(rows.map((r) => Math.floor(Number(r.d)))) };
  } catch (err) { console.error('[atsHome] sheet days:', err.message); } // eslint-disable-line no-console
  return SHEET_DAYS.days;
}
// one person once: the row `better` likes most
const onePer = (list, better) => {
  const m = new Map();
  list.forEach((x) => { const k = x.a.candidateId || x.a.id; const o = m.get(k); if (!o || better(x, o)) m.set(k, x); });
  return [...m.values()];
};
// the profiles put on a requirement in the dates: the one rule of the Added card, the Profiles box, Hiring progress and Profile details
// (founder 2026-12-11: one question, one number): not the old-sheet imports, not a Job Portal applicant nobody has taken yet
const addedIn = (x, p, days) => !x.pre && inPeriod(msOf(x.a.createdAt), p) && reallyAdded(x, days);
const reallyAdded = (x, days) => (x.evs || []).some((e) => !e.from && e.actor && !e.imp) || !days.has(Math.floor((msOf(x.a.createdAt) + 19800000) / DAY));

// UNIQUE, NEW AND REPEAT PROFILES, AND EACH RECRUITER'S (founder 2026-12-10: "existing profiles enni process avuthunnai", "repeat avuthunna
// profiles, unique profiles count clear ga kanipinchali; ey recruiter enni repeated profiles use chesthunnaru, enni unique profiles
// theeskocharu"): the profiles put on a requirement in the dates.
//   times    every time a profile was put on a requirement
//   unique   people who have gone to one client only            repeat   the same profile with two or more clients (founder 2026-12-10, markRepeats)
// and the same numbers for one department at a time (founder 2026-12-11: "ey dept nunchi enni unique, enni repeated").
async function profilesWidget(c, b, rows, w, scopeWord = '') {
  const ranged = rangedOf(c);
  const sfx = scopeWord ? ` · ${scopeWord}` : '';
  const days = ranged ? await sheetDays() : new Set();
  // a recruiter's own page: their own profiles only, never another recruiter's
  const mine = c.layout === 'recruiter' ? `u:${c.user.id}` : null;
  const real = rows.filter((x) => x.a.candidateId && !isTest(x.cand) && (!mine || (x.who && x.who.recruiter && x.who.recruiter.key === mine)));
  const used = real.filter((x) => !ranged || addedIn(x, c.period, days));
  const inProc = new Map();
  real.forEach((x) => { if (!x.pre && !NOT_ACTIVE.includes(x.a.stage)) { if (!inProc.has(x.a.candidateId)) inProc.set(x.a.candidateId, []); inProc.get(x.a.candidateId).push(x.a.id); } });
  const candIds = [...new Set(used.map((x) => x.a.candidateId))];
  const bornFor = ranged ? [...new Set([...candIds, ...inProc.keys()])] : candIds;
  const big = bornFor.length > 4000;
  const [apps, born] = await Promise.all([
    big ? rawAll('Application', ['id', 'candidateId', 'createdAt'], ['createdAt']) : chunked(candIds, (part) => prisma.application.findMany({ where: { candidateId: { in: part } }, select: { id: true, candidateId: true, createdAt: true } })),
    big ? rawAll('Candidate', ['id', 'createdAt'], ['createdAt']) : chunked(bornFor, (part) => prisma.candidate.findMany({ where: { id: { in: part } }, select: { id: true, createdAt: true } })),
  ]);
  const timesAll = new Map();
  apps.forEach((a) => timesAll.set(a.candidateId, (timesAll.get(a.candidateId) || 0) + 1));
  const bornAt = new Map(born.map((x) => [x.id, msOf(x.createdAt)]));
  let went; // candidate -> the clients they have gone to
  if (big) {
    went = new Map();
    real.forEach((x) => { const cl = wentTo(x.a); if (cl) { if (!went.has(x.a.candidateId)) went.set(x.a.candidateId, new Map()); addWent(went.get(x.a.candidateId), cl); } });
  } else went = await clientsOfPeople(candIds);
  const isRepeat = (x) => (went.get(x.a.candidateId) || new Map()).size >= 2;
  const isAgain = (x) => againOf(went.get(x.a.candidateId)).length > 0; // sent again to the same client
  const extra = new Map(used.map((x) => [x.a.id, { note: `On ${timesAll.get(x.a.candidateId) || 1} requirement${(timesAll.get(x.a.candidateId) || 1) === 1 ? '' : 's'} in all`, tone: 'amber' }]));
  let n = 0;
  const cell = (title, list) => ({ v: 0, drill: null, ...(list.length ? { drill: addSet(b, `prf-${n++}`, { kind: 'app', world: w, title: `${title}${sfx}`, ids: ids(list), extra: new Map(list.filter((x) => extra.has(x.a.id)).map((x) => [x.a.id, extra.get(x.a.id)])) }) } : {}) });
  // one person once: their first row of this list says new or repeat
  const split = (list, who) => {
    const per = new Map();
    list.forEach((x) => { const k = x.a.candidateId; const o = per.get(k); if (!o) per.set(k, { at: msOf(x.a.createdAt), x, all: [x] }); else { o.all.push(x); if (msOf(x.a.createdAt) < o.at) { o.at = msOf(x.a.createdAt); o.x = x; } } });
    const ppl = [...per.values()];
    const rep = ppl.filter((o) => isRepeat(o.x)); const again = ppl.filter((o) => isAgain(o.x)); const nw = ppl.filter((o) => !isRepeat(o.x) && !isAgain(o.x));
    const flat = (l) => l.flatMap((o) => o.all);
    const word = who ? `${who}: ` : '';
    return {
      times: { ...cell(`${word}profiles put on requirements ${c.word}`, list), v: list.length },
      unique: { ...cell(`${word}unique profiles ${c.word}`, flat(nw)), v: nw.length },
      again: { ...cell(`${word}sent again to the same client ${c.word}`, flat(again)), v: again.length },
      repeat: { ...cell(`${word}with multiple clients ${c.word}`, flat(rep)), v: rep.length },
    };
  };
  const all = split(used, '');
  const card = (key, label, o, tone) => ({ key, label, value: o.v, drill: o.drill, ...(tone ? { tone } : {}) });
  const procIds = [...inProc.keys()];
  const oldProc = ranged ? procIds.filter((id) => (bornAt.get(id) || 0) < istStart(c.period.from).getTime()) : [];
  const procSet = (id, title, list) => addSet(b, `prf-${id}`, { kind: 'app', world: w, title: `${title}${sfx}`, ids: list.flatMap((cid) => inProc.get(cid)) });
  const cards = [
    card('unique', `Unique profiles ${c.word}`, all.unique, 'green'),
    card('again', 'Same client again', all.again, 'yellow'),
    card('repeat', 'Multiple clients', all.repeat, 'yellow'),
    { key: 'proc', label: 'In process now (people)', value: procIds.length, drill: procSet('proc', 'In process now', procIds) },
    ...(ranged ? [{ key: 'procold', label: 'In process now, existing profiles', value: oldProc.length, drill: procSet('procold', 'In process now, existing profiles', oldProc) }] : []),
  ];
  let people = [];
  let depts = [];
  if (c.layout !== 'bde') {
    const by = new Map();
    const rowOf = (x) => {
      const r = x.who && x.who.recruiter && x.who.recruiter.key ? x.who.recruiter : { key: '__none__', label: 'No recruiter recorded' };
      if (isTest(r.label)) return null;
      if (!by.has(r.key)) by.set(r.key, { key: r.key, name: r.label, seat: r.seat || null, none: r.key === '__none__', list: [], iv: [], sel: [], jn: [], rej: [] });
      return by.get(r.key);
    };
    used.forEach((x) => { const R = rowOf(x); if (R) R.list.push(x); });
    // WHAT CAME OF THEM (founder 2026-12-10: "recruiter name click cheyyagaaney entha mandhi select, join, reject ayyaru ani kanipinchali"): the same
    // dates, counted as the Recruiters box counts them (interview held, selected, joined); rejected on the day of the decision, imports left out
    const p = c.period;
    const inP = (d) => !!d && d >= p.from && d <= p.to;
    const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
    real.forEach((x) => {
      if (x.pre) return;
      const so = SO.get(x.a.id);
      const on = {
        iv: ivIn(x, p), sel: so != null && inPeriod(so, p), jn: isJoined(x) && inP(joinDay(x)),
        rej: rejectedIn(x, p),
      };
      if (!on.iv && !on.sel && !on.jn && !on.rej) return;
      const R = rowOf(x); if (!R) return;
      Object.keys(on).forEach((key) => { if (on[key]) R[key].push(x); });
    });
    const res = (word, title, list) => ({ ...cell(`${word}${title} ${c.word}`, list), v: list.length });
    const results = (o, word) => ({ iv: res(word, 'interviews held', o.iv), sel: res(word, 'selected', o.sel), jn: res(word, 'joined', o.jn), rej: res(word, 'rejected', o.rej) });
    const sum = { iv: [], sel: [], jn: [], rej: [] };
    by.forEach((r) => Object.keys(sum).forEach((key) => sum[key].push(...r[key])));
    Object.assign(all, results(sum, ''));
    const rowsOf = (list) => list.map((r) => ({ name: r.name, seat: r.seat, none: r.none, ...split(r.list, r.name), ...results(r, `${r.name}: `) }))
      .sort((x, y) => (x.none - y.none) || y.times.v - x.times.v || String(x.name).localeCompare(String(y.name)));
    people = rowsOf([...by.values()]);
    // one department at a time: the profiles of its own requirements
    const deptOf = (x) => x.wdept || 'No department';
    const names = [...new Set(used.map(deptOf))];
    if (names.length > 1) {
      depts = names.map((dept) => {
        const only = (l) => l.filter((x) => deptOf(x) === dept);
        const rs = [...by.values()].map((r) => ({ ...r, list: only(r.list), iv: only(r.iv), sel: only(r.sel), jn: only(r.jn), rej: only(r.rej) })).filter((r) => r.list.length || r.iv.length || r.sel.length || r.jn.length || r.rej.length);
        const t = { ...split(only(used), dept), ...results({ iv: only(sum.iv), sel: only(sum.sel), jn: only(sum.jn), rej: only(sum.rej) }, `${dept}: `) };
        return { dept, total: t, rows: rowsOf(rs), cards: [card('unique', `Unique profiles ${c.word}`, t.unique, 'green'), card('again', 'Same client again', t.again, 'yellow'), card('repeat', 'Multiple clients', t.repeat, 'yellow')] };
      }).sort((x, y) => (y.total.unique.v + y.total.repeat.v) - (x.total.unique.v + x.total.repeat.v));
    }
  }
  return { id: 'profiles', type: 'profiles', size: 'full', title: 'Profiles: unique and repeated', word: c.word, ranged, cards, rows: people, total: all, depts };
}

async function pictureWidget(c, b, k, rows, w, scopeWord = '') {
  const p = c.period;
  const ranged = p.key !== 'all';
  const sfx = scopeWord ? ` · ${scopeWord}` : '';
  const real = rows.filter((x) => !isTest(x.cand));
  // ---- the people: one row per person (their latest application), added in the period ----
  const latest = new Map();
  const sheet = ranged ? await sheetDays() : null;
  real.forEach((x) => {
    if (ranged && !addedIn(x, p, sheet)) return;
    const have = latest.get(x.a.candidateId);
    if (!have || msOf(x.a.updatedAt) > msOf(have.a.updatedAt)) latest.set(x.a.candidateId, x);
  });
  const candIds = [...latest.keys()];
  const CAND_COLS = ['id', 'education', 'specialization', 'currentDesignation', 'experienceYears', 'currentCompany', 'noticePeriod', 'location', 'preferredLocation'];
  const candRows = candIds.length > 4000
    ? await rawAll('Candidate', CAND_COLS, [])
    : (candIds.length ? await chunked(candIds, (part) => prisma.candidate.findMany({ where: { id: { in: part } }, select: Object.fromEntries(CAND_COLS.map((x) => [x, true])) })) : []);
  const candById = new Map(candRows.map((x) => [x.id, x]));
  const people = candIds.map((id) => ({ ...(candById.get(id) || { id }), appId: latest.get(id).a.id }));
  const yrs = (pp) => (pp.experienceYears === null || pp.experienceYears === undefined || pp.experienceYears === '' ? null : Number(pp.experienceYears));
  const fresher = people.filter((pp) => MF.expOf(pp.experienceYears, pp) === 'fresher'); // the Experience filter's own rule
  const freshIds = new Set(fresher.map((pp) => pp.id));
  const expd = people.filter((pp) => !freshIds.has(pp.id) && yrs(pp) > 0);
  const expNone = people.filter((pp) => !freshIds.has(pp.id) && !(yrs(pp) > 0));
  const immediate = people.filter((pp) => /^(immediate|0\b|0 days|serving)/i.test(String(pp.noticePeriod || '').trim()));
  const band = (pp) => { const y = yrs(pp); if (freshIds.has(pp.id)) return 'Fresher'; if (!(y > 0)) return ''; if (y < 2) return 'Under 2 years'; if (y < 5) return '2 to 5 years'; if (y < 10) return '5 to 10 years'; return '10+ years'; };
  const pSet = (id, title, list) => addSet(b, `pic-${id}`, { kind: 'app', world: w, title: `${title}${sfx}`, ids: list.map((pp) => pp.appId) });
  const added = ranged ? ` added ${c.word}` : '';
  const peopleCards = [
    { key: 'all', label: `Candidates${added}`, value: people.length, drill: pSet('people', `Candidates${added}`, people) },
    { key: 'fresh', label: 'Freshers', value: fresher.length, drill: pSet('fresh', `Freshers${added}`, fresher) },
    { key: 'exp', label: 'Experienced', value: expd.length, drill: pSet('exp', `Experienced${added}`, expd) },
    { key: 'expnone', label: 'Experience not recorded', value: expNone.length, tone: 'grey', drill: pSet('expnone', `Experience not recorded${added}`, expNone) },
    { key: 'imm', label: 'Immediate joiners', value: immediate.length, drill: pSet('imm', `Immediate joiners${added}`, immediate) },
  ];
  const ORDER = ['Fresher', 'Under 2 years', '2 to 5 years', '5 to 10 years', '10+ years'];
  const expBars = picBars(b, w, 'pic-band', `Experience${added}`, people, band, 6);
  expBars.rows.sort((x, y) => (ORDER.indexOf(x.label) + 1 || 99) - (ORDER.indexOf(y.label) + 1 || 99));
  const qual = picBars(b, w, 'pic-q', `Qualification${added}`, people, (pp) => require('./qualName').canon(pp.education)); // eslint-disable-line global-require
  const spec = picBars(b, w, 'pic-s', `Specialization${added}`, people, (pp) => picPart(pp.specialization, 0) || picPart(pp.education, 1));
  const desig = picBars(b, w, 'pic-d', `Designation${added}`, people, (pp) => pp.currentDesignation);
  const loc = picBars(b, w, 'pic-l', `Current location${added}`, people, (pp) => CFIL.cityOf(pp.location)); // the Current location filter's own places
  const ploc = picBars(b, w, 'pic-pl', `Preferred location${added}`, people, (pp) => CFIL.citiesOf(pp.preferredLocation)[0] || '');

  // ---- requirements and positions: the jobs under the filters (status is today's, not the period's) ----
  const reqs = (k.reqs || []).filter((r) => !isTest(r.title));
  const live = reqs.filter(isLiveReq);
  // people see only Open or Closed (atsVocab requirementStatusUser, user 2026-10-13)
  const byStatus = new Map([['Open', []], ['Closed', []]]);
  reqs.forEach((r) => byStatus.get(V.requirementStatusUser(r.status)).push(r));
  const rSet = (id, title, list) => addSet(b, `pic-r-${id}`, { kind: 'req', title: `${title}${sfx}`, ids: list.map((r) => r.id) });
  const reqBars = [...byStatus.entries()].sort((x, y) => y[1].length - x[1].length)
    .map(([st, list]) => ({ key: st, label: st, value: list.length, tone: st === 'Closed' ? 'grey' : 'green', drill: rSet(st, `${st} requirements`, list) }));
  const joinedOf = new Map();
  real.forEach((x) => { if (JOINED.includes(x.a.stage) && x.a.joiningStatus !== 'Dropped') joinedOf.set(x.a.requirementId, (joinedOf.get(x.a.requirementId) || 0) + 1); });
  const posOf = (r) => Math.max(1, Number(r.openings) || 1);
  const livePos = live.reduce((n, r) => n + posOf(r), 0);
  const liveFilled = live.reduce((n, r) => n + Math.min(posOf(r), joinedOf.get(r.id) || 0), 0);
  const withRemaining = live.filter((r) => posOf(r) > (joinedOf.get(r.id) || 0));
  const reqWithCand = new Set(real.map((x) => x.a.requirementId));
  const noCand = live.filter((r) => !reqWithCand.has(r.id));
  const posCards = [
    { key: 'open-req', label: 'Open requirements', value: live.length, drill: rSet('open', 'Open requirements', live) },
    { key: 'open-pos', label: 'Positions on open requirements', value: livePos, drill: rSet('open-pos', 'Open requirements (positions)', live) },
    { key: 'filled', label: 'Positions filled', value: liveFilled, tone: 'green', drill: rSet('filled', 'Open requirements with joinings', live.filter((r) => joinedOf.get(r.id))) },
    { key: 'remaining', label: 'Positions still to fill', value: Math.max(0, livePos - liveFilled), tone: 'yellow', drill: rSet('remaining', 'Open requirements with positions still to fill', withRemaining) },
    { key: 'nocand', label: 'Open, no candidate yet', value: noCand.length, tone: 'red', drill: rSet('nocand', 'Open requirements with no candidate yet', noCand) },
    { key: 'all-req', label: 'All requirements', value: reqs.length, drill: rSet('all', 'All requirements', reqs) },
  ];

  // ---- clients: the clients on these jobs, plus every client the login may see when no client / department filter is on ----
  let clientCards = [];
  try {
    // A CLIENT'S OWN FACTS - which client, department, state, district, city, work status, agreement - are asked of every client, also one with
    // no requirement (founder 2026-12-11: "clients in Tamil Nadu", "no requirement clients", "unsigned"); the job and people filters, of its jobs
    const rq = (c.f.__req && c.f.__req.rq) || {};
    const mf = (c.f.__more && c.f.__more.mf) || {};
    const ownRq = ['clientState', 'clientDistrict', 'workStatus', 'agreement'];
    const narrowed = !!(Object.keys(rq).some((key) => !ownRq.includes(key)) || mf.positions || mf.jobType || MF.candidateOnly(mf) || c.f.__cand
      || ['candidateId', 'requirementId', 'recruiter', 'tl', 'bde', 'eduTeam', 'jobType', 'priority', 'source', 'hiring'].some((key) => c.f[key]));
    const places = await require('./clientPlaces').all(); // eslint-disable-line global-require
    const wanted = c.f.department ? MPH.parseMulti(c.f.department).map((d) => d.toLowerCase()) : null;
    const jobsIn = new Set(reqs.map((r) => r.clientId));
    const ownOk = (x) => {
      const pl = places.get(x.id) || {};
      if (c.f.clientId && !MPH.multiHas(c.f.clientId, x.id)) return false;
      if (wanted && !wanted.includes(String(x.ownerDepartment || '').toLowerCase()) && !jobsIn.has(x.id)) return false;
      if (rq.clientState && !MPH.multiHas(rq.clientState, pl.state || 'Not given')) return false;
      if (rq.clientDistrict && !MPH.multiHas(rq.clientDistrict, pl.district || 'Not given')) return false;
      if (rq.workStatus && !MPH.multiHas(rq.workStatus, pl.desk || 'Not given')) return false;
      if (rq.agreement && V.agreementIsSigned(x.agreementStatus)) return false;
      if (mf.location && !mf.location.has(String(((c.f.__more.ix.client.get(x.id)) || {}).city || '').toLowerCase())) return false;
      return true;
    };
    const isOurs = require('./clientDedupe').isInternalClient; // TeamLink itself is not a client // eslint-disable-line global-require
    const onJobs = [...new Set(reqs.filter((r) => !r.internal && r.clientId).map((r) => r.clientId))];
    const SEL = { id: true, name: true, status: true, agreementStatus: true, bdeOwner: true, createdAt: true, marketingOnly: true, clientType: true, ownerDepartment: true };
    const cls = (narrowed
      ? (onJobs.length ? await chunked(onJobs, (part) => prisma.client.findMany({ where: and(clientWhere(c.user), { id: { in: part } }), select: SEL })) : [])
      : await prisma.client.findMany({ where: clientWhere(c.user), select: SEL })).filter((x) => !isTest(x.name) && !x.marketingOnly && !isOurs(x) && (narrowed || ownOk(x)));
    const openPer = new Map();
    live.forEach((r) => { if (r.clientId) openPer.set(r.clientId, (openPer.get(r.clientId) || 0) + 1); });
    const cSet = (id, title, list) => addSet(b, `pic-c-${id}`, { kind: 'client', title: `${title}${sfx}`, rows: list.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus), owner: x.bdeOwner, openJobs: openPer.get(x.id) || 0 })).sort((x, y) => y.openJobs - x.openJobs) });
    // ACTIVE OR NOT (founder 2026-12-10: "clients active, inactive proper ga ledu"): the Clients page's own word for each client (Running /
    // On hold / Stopped / No requirement, utils/clientFollowLog.js) - "Active" used to be 246 of 251, most of them with nothing open
    const desk = await require('./clientFollowLog').workStatuses(cls); // eslint-disable-line global-require
    const deskIs = (word) => cls.filter((x) => (desk.get(x.id) || '') === word);
    const act = deskIs('Running');
    const inact = cls.filter((x) => desk.get(x.id) !== 'Running');
    const INACT = [['hold', 'On hold', 'On hold'], ['stopped', 'Stopped', 'Stopped'], ['noreq', 'No requirement', 'No requirement'], ['notset', 'Status not set', '']];
    const withOpen = cls.filter((x) => openPer.get(x.id));
    const unsigned = withOpen.filter((x) => !V.agreementIsSigned(x.agreementStatus));
    const newIn = ranged ? cls.filter((x) => x.createdAt && inPeriod(msOf(x.createdAt), p)) : [];
    clientCards = [
      { key: 'all', label: 'Clients', value: cls.length, drill: cSet('all', 'Clients', cls) },
      { key: 'active', label: 'Active (running)', value: act.length, tone: 'green', drill: cSet('active', 'Active clients', act) },
      { key: 'inactive', label: 'Inactive', value: inact.length, tone: 'grey', drill: cSet('inactive', 'Inactive clients', inact) },
      { key: 'open', label: 'With open requirements', value: withOpen.length, drill: cSet('open', 'Clients with open requirements', withOpen) },
      ...INACT.map(([key, label, word]) => ({ key, label: `Inactive: ${label.toLowerCase()}`, value: deskIs(word).length, tone: 'yellow', drill: cSet(key, `Inactive clients: ${label.toLowerCase()}`, deskIs(word)) })),
      { key: 'unsigned', label: 'Open requirements, agreement not signed', value: unsigned.length, tone: 'red', drill: cSet('unsigned', 'Clients with open requirements and no signed agreement', unsigned) },
      ...(ranged ? [{ key: 'new', label: `New ${c.word}`, value: newIn.length, drill: cSet('new', `New clients ${c.word}`, newIn) }] : []),
    ];
  } catch (err) { console.error('[atsHome] picture clients failed:', err.message); } // eslint-disable-line no-console

  // ---- rejections by reason and by who decided, in the period (a bulk import's old rejections left out, as in the donut) ----
  const rej = real.filter((x) => rejectedIn(x, p));
  let reasonOf = () => '';
  try {
    const ix = await require('./rejections').index(); // eslint-disable-line global-require
    if (ix && ix.byApplication) reasonOf = (x) => { const rec = ix.byApplication.get(x.a.id); return (rec && rec.reason) || ''; };
  } catch { /* the reasons stay "Not recorded" */ }
  const rejPeople = rej.map((x) => ({ appId: x.a.id, reason: reasonOf(x), side: rejectionSide(x) }));
  const rejReason = picBars(b, w, 'pic-rr', `Rejected ${c.word} · reason`, rejPeople, (pp) => pp.reason, 8);
  const SIDE_WORD = { TL: 'Team lead', BDE: 'Client manager (BDE)' };
  const rejSide = picBars(b, w, 'pic-rs', `Rejected ${c.word} · decided by`, rejPeople, (pp) => (pp.side === 'Not recorded' ? '' : (SIDE_WORD[pp.side] || pp.side)), 8);
  const timesOf = new Map();
  rej.forEach((x) => timesOf.set(x.a.candidateId, (timesOf.get(x.a.candidateId) || 0) + 1));
  const twice = rej.filter((x) => timesOf.get(x.a.candidateId) > 1);

  // ---- THE SAME PERSON MORE THAN ONCE (founder's note 2026-12-09: "multiple times rejected / select ayyi join avvani / interviews attend
  // ayyi join avvani count, unique profiles count, okate profile multiple interviews ki attend ayina, select ayina, join ayina count"):
  // every application under the filters, all dates; each number opens those people's applications ----
  const nowMs = Date.now();
  const ivAttended = (x) => (x.evs || []).some((e) => e.to === 'INTERVIEW_COMPLETED')
    || (!!x.a.interviewAt && msOf(x.a.interviewAt) <= nowMs && !DEAD_INTERVIEW.includes(String(x.a.interviewStatus || '').toUpperCase()) && INTERVIEW_ON.concat(['REJECTED', 'HOLD']).includes(x.a.stage));
  const selEver = (x) => SELECTED_ON.includes(x.a.stage) || (x.evs || []).some((e) => SELECTED_ON.includes(e.to));
  const per = new Map();
  real.forEach((x) => {
    const id = x.a.candidateId;
    if (!per.has(id)) per.set(id, { apps: [], iv: 0, sel: 0, join: 0, rej: 0 });
    const o = per.get(id);
    o.apps.push(x);
    if (ivAttended(x)) o.iv += 1;
    if (selEver(x)) o.sel += 1;
    if (isJoined(x)) o.join += 1;
    if (x.a.stage === 'REJECTED' && !x.pre) o.rej += 1;
  });
  const persons = [...per.values()];
  const rpSet = (id, title, list) => addSet(b, `pic-rp-${id}`, { kind: 'app', world: w, title: `${title}${sfx}`, ids: list.flatMap((o) => o.apps.map((x) => x.a.id)) });
  const rp = (key, label, list, tone) => ({ key, label, value: list.length, ...(tone ? { tone } : {}), drill: rpSet(key, label, list) });
  const multiIv = persons.filter((o) => o.iv >= 2);
  const repeatCards = [
    { key: 'unique', label: 'Different people', value: persons.length, drill: rpSet('unique', 'Different people', persons) },
    { key: 'apps', label: 'Applications (a person on two requirements counts twice)', value: real.length, tone: 'grey', drill: rpSet('apps', 'Applications', persons) },
    rp('multi-req', 'On 2+ requirements', persons.filter((o) => o.apps.length >= 2)),
    rp('rej2', 'Rejected 2+ times', persons.filter((o) => o.rej >= 2), 'red'),
    rp('iv2', 'Attended 2+ interviews', multiIv),
    rp('iv2-sel', '2+ interviews, selected at least once', multiIv.filter((o) => o.sel >= 1), 'green'),
    rp('iv2-join', '2+ interviews, joined', multiIv.filter((o) => o.join >= 1), 'green'),
    rp('iv2-nojoin', '2+ interviews, never joined', multiIv.filter((o) => o.join === 0), 'yellow'),
    rp('sel2', 'Selected 2+ times', persons.filter((o) => o.sel >= 2), 'green'),
    rp('sel2-nojoin', 'Selected 2+ times, never joined', persons.filter((o) => o.sel >= 2 && o.join === 0), 'red'),
    rp('sel-nojoin', 'Selected, never joined', persons.filter((o) => o.sel >= 1 && o.join === 0), 'yellow'),
    rp('join2', 'Joined 2+ times', persons.filter((o) => o.join >= 2), 'green'),
  ];

  const groups = [
    { id: 'people', title: `Candidates${added}`, sub: 'One person once, however many requirements', cards: peopleCards },
    { id: 'repeat', title: 'The same person more than once', sub: 'Every application under the filters, all dates', cards: repeatCards },
    { id: 'experience', title: 'Experience', sub: `${fmtN(expBars.total)} candidates`, bars: expBars.rows, showShare: true },
    { id: 'positions', title: 'Requirements & positions', sub: 'Today, under the filters', cards: posCards },
    { id: 'req-status', title: 'Requirements by status', sub: `${fmtN(reqs.length)} requirements`, bars: reqBars },
    ...(clientCards.length ? [{ id: 'clients', title: 'Clients', sub: 'Today, under the filters', cards: clientCards }] : []),
    { id: 'rej-reason', title: `Rejected ${c.word} — reason`, sub: `${fmtN(rej.length)} rejections${twice.length ? ` · ${fmtN(new Set(twice.map((x) => x.a.candidateId)).size)} people rejected more than once` : ''}`, bars: rejReason.rows, more: twice.length ? { label: 'Rejected more than once', drill: addSet(b, 'pic-rej-twice', { kind: 'app', world: w, title: `Rejected more than once ${c.word}${sfx}`, ids: twice.map((x) => x.a.id) }) } : null },
    { id: 'rej-side', title: `Rejected ${c.word} — decided by`, sub: `${fmtN(rej.length)} rejections`, bars: rejSide.rows },
    { id: 'qualification', title: 'Qualification', sub: `${fmtN(qual.total)} candidates · ${fmtN(qual.kinds)} qualifications`, bars: qual.rows },
    { id: 'specialization', title: 'Specialization', sub: `${fmtN(spec.total)} candidates · ${fmtN(spec.kinds)} specializations`, bars: spec.rows },
    { id: 'designation', title: 'Designation', sub: `${fmtN(desig.total)} candidates · ${fmtN(desig.kinds)} designations`, bars: desig.rows },
    { id: 'location', title: 'Current location', sub: `${fmtN(loc.total)} candidates`, bars: loc.rows },
    { id: 'pref-location', title: 'Preferred location', sub: `${fmtN(ploc.total)} candidates · the first place they named`, bars: ploc.rows },
  ];
  // the number cards first (each a full row), then the bar charts three to a row
  groups.sort((x, y) => (x.cards ? 0 : 1) - (y.cards ? 0 : 1));
  return { id: 'picture', type: 'picture', size: 'full', title: `Complete ATS picture${scopeWord ? ` — ${scopeWord}` : ''}`, period: c.word, groups };
}

// MONTH BY MONTH (founder 2026-11-10: "department joiings ahh dep tl ki kanipinchali, monthly wise etc... joiings, drops, replcements
// respective dep tls ki, evarivi vallakey; overall bde tl ki"): the last six months - Joined, Left after joining, Did not join,
// Replacement asked, Replaced - over the same rows as the Drops & replacements box. Every number opens its list.
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const prevMonthOf = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };
function monthsWidget(c, b, rows, w, recs, scopeWord = '') {
  const ids = new Set(rows.map((x) => x.a.id));
  const left = recs.filter((r) => ids.has(r.applicationId));
  const joined = rows.filter(isJoined).map((x) => ({ x, day: joinFacts(x).day }));
  const noJoin = noJoinOf(rows, recs);
  // SELECTED (founder 2026-12-03: "ikkada selected kuda pettu"): the day the selection was decided (utils/selectedOn.js) - the same day the
  // Selected card and the Interview Calendar use
  const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
  const selected = rows.filter((x) => !x.pre).map((x) => {
    const t = SO.get(x.a.id);
    return t != null ? { x, day: istDayOf(t) } : null;
  }).filter(Boolean);
  // Every month that has anything in it, newest first: at least six, at most 24 (founder 2026-11-20: a "More" button shows the remaining months;
  // the screen draws the first six and reveals the rest on click)
  let first = c.today.slice(0, 7);
  [...joined.map((o) => o.day), ...left.map((r) => r.droppedOn), ...noJoin.map((o) => o.day), ...selected.map((o) => o.day)].forEach((d) => {
    const mo = String(d || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(mo) && mo < first) first = mo;
  });
  let months = [];
  for (let m = c.today.slice(0, 7), i = 0; i < 24; i += 1, m = prevMonthOf(m)) { months.push(m); if (i >= 5 && m <= first) break; }
  // a date range picked: only the months in the dates (newest first), each counting only the days inside the dates
  const cutOf = new Map();
  if (rangedOf(c)) { const mp = monthsOfPeriod(c.period, c.today).reverse(); months = mp.map((o) => o.key); mp.forEach((o) => cutOf.set(o.key, o)); }
  const asked = (r) => r.replacementDecision === 'NEEDED' || ['Requested', 'New candidate added', 'Closed'].includes(r.replacementStatus);
  const sfx = scopeWord ? ` · ${scopeWord}` : '';
  const out = months.map((m) => {
    const label = `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
    const inM = (d) => !!d && String(d).slice(0, 7) === m && (!cutOf.has(m) || dayIn(d, cutOf.get(m)));
    const S = selected.filter((o) => inM(o.day)).map((o) => o.x);
    const J = joined.filter((o) => inM(o.day)).map((o) => o.x);
    const L = left.filter((r) => inM(r.droppedOn));
    const N = noJoin.filter((o) => inM(o.day));
    const A = L.filter(asked);
    const R = left.filter((r) => r.replacementStatus === 'Closed' && inM(replacedDayOf(w, r)));
    const cell = (n, id) => ({ n, drill: n ? id : null });
    addSet(b, `mon-${m}-selected`, { kind: 'app', world: w, title: `Selected in ${label}${sfx}`, ids: ids2(S) });
    addSet(b, `mon-${m}-joined`, { kind: 'app', world: w, title: `Joined in ${label}${sfx}`, ids: ids2(J), extra: joinExtraOf(J) });
    recSetOf(b, w, `mon-${m}-left`, `Left after joining in ${label}${sfx}`, L);
    addSet(b, `mon-${m}-nojoin`, { kind: 'app', world: w, title: `Did not join in ${label}${sfx}`, ids: N.map((o) => o.x.a.id), extra: new Map(N.map((o) => [o.x.a.id, nojoinExtra(o.day)])) });
    recSetOf(b, w, `mon-${m}-asked`, `Replacement asked (left in ${label})${sfx}`, A);
    recSetOf(b, w, `mon-${m}-replaced`, `Replaced in ${label}${sfx}`, R);
    return {
      month: m, label, selected: cell(S.length, `mon-${m}-selected`), joined: cell(J.length, `mon-${m}-joined`), left: cell(L.length, `mon-${m}-left`), nojoin: cell(N.length, `mon-${m}-nojoin`),
      asked: cell(A.length, `mon-${m}-asked`), replaced: cell(R.length, `mon-${m}-replaced`),
    };
  });
  if (!out.some((r) => r.selected.n || r.joined.n || r.left.n || r.nojoin.n || r.asked.n || r.replaced.n)) return null;
  return { id: 'drops-months', type: 'months', size: 'full', title: `Joinings, drops & replacements — month by month${scopeWord ? ` · ${scopeWord}` : ''}`, rows: out };
}
const ids2 = (list) => list.map((x) => x.a.id);

// WHOSE RESULTS A PAGE SHOWS: a department TL (TL / STL / Manager / Asst Manager with departments) - their departments across the
// whole company, Medical and Non IT Medical never mixed (the department must match exactly); the BDE TL and the admins - every
// department; anyone else - their own rows. The page's filters (department, client …) still apply.
const deptKey = (d) => String(d || '').toLowerCase().replace(/[^a-z]/g, '');
const DEPT_LEADS = ['tl', 'stl', 'manager', 'asstmanager'];
async function resultsScope(c, k) {
  const s = scopeOf(c.user);
  const depts = (s.departments || []).filter(Boolean);
  const deptLead = DEPT_LEADS.includes(c.layout) && depts.length > 0;
  const overall = COMPANY.includes(c.layout) || (c.layout === 'bde' && isBdeTl(c.user));
  if (!deptLead && !overall) return { rows: k.sel, w: null, word: '' };
  const cw = await companyWorld();
  let rows = cw.rows.filter((x) => rowMatches(x, c.f));
  let word = MPH.parseMulti(c.f.department).map((d) => (d === '__none__' ? 'No department' : d)).join(' · ');
  if (deptLead) {
    const want = new Set(depts.map(deptKey));
    rows = rows.filter((x) => want.has(deptKey(x.a.requirement && x.a.requirement.department)));
    // a TL with a team (Education: Usha's Team-A, Sirisha's Team-B): only the rows that are theirs - the team lead named on the
    // candidate (the sheets' "TL Name", the follow-up, the requirement: the dashboard's Team lead filter) or in their own scope;
    // a department's only lead (Keerthana - Medical, Bhavana - Non IT Medical / Manufacturing) sees the whole department
    if ((s.teams || []).length) {
      const own = new Set(k.sel.map((x) => x.a.id));
      rows = rows.filter((x) => own.has(x.a.id) || (x.who.tl && x.who.tl.userId === c.user.id));
      word = word || `${depts.join(' · ')} · my team`;
    } else word = word || depts.join(' · ');
  } else word = word || 'All departments';
  return { rows, w: cw, word };
}

// ---- the cleanup bucket (Administration → Company Setup → Data cleanup) ---------------
// The old backlog is OFF the dashboard (review #2): nothing happening for
// 30+ days (Stale) and jobs open 30+ days with no recruiter. The sets are
// still built here, so Data cleanup opens the same lists.
function cleanupSets(c, b, k) {
  const stale = k.rows.filter((x) => x.na.dueStatus === 'stale');
  const byStage = new Map();
  stale.forEach(({ a }) => byStage.set(a.stage, (byStage.get(a.stage) || 0) + 1));
  const days = NA.staleAfterDays();
  addSet(b, 'stale', { kind: 'app', title: `Not moving (${days}+ days)`, ids: ids(stale), extra: extraOf(stale) });
  const oldUnassigned = k.jobsNoRecruiter.filter(isBacklogJob);
  addSet(b, 'old-unassigned', { kind: 'req', title: 'Old requirements with no recruiter (imported or open 30+ days)', ids: oldUnassigned.map((r) => r.id) });
  // Joined people whose joining date is missing / not a date: in the Joined TOTAL,
  // but in no month (the lists open from the department table's note and from here).
  const jf = joinedFigures(b, k.sel);
  b.cleanup = {
    stale: stale.length,
    days,
    oldUnassigned: oldUnassigned.length,
    joinedNoDate: jf.noDate, joinedWrongDate: jf.wrong, joinedFromHistory: jf.moved, joinedTotal: jf.total,
    stages: [...byStage.entries()].sort((x, y) => y[1] - x[1]).map(([stage, n]) => ({ stage, label: stepWord(stage), count: n })),
    canClose: COMPANY.includes(c.layout),
    targets: Object.entries(STALE_TARGETS).map(([id, label]) => ({ id, label })),
    to: COMPANY.includes(c.layout) ? '/admin/data-cleanup' : null,
  };
}

// ---- money (Super Admin) --------------------------------------------------------------
// The Requirements page's filters (utils/atsReqFilters.js) on money: the invoices of the matching requirements; an invoice with no
// requirement on it counts only when every picked filter is about the client (State / District / Work status) and its client has one.
async function reqMoneyWhere(c) {
  const R = c.f && c.f.__req;
  const K = c.f && c.f.__cand;
  // candidate filters: the invoices of the requirements with a matching candidate
  if (K && !R) return { requirementId: { in: K.reqIds.size ? [...K.reqIds] : ['__none__'] } };
  if (!R) return null;
  const ids = [...R.ids];
  const clientOnly = Object.keys(R.rq).every((key) => ['clientState', 'clientDistrict', 'workStatus'].includes(key));
  if (!clientOnly) return { requirementId: { in: ids.length ? ids : ['__none__'] } };
  const cl = ids.length ? (await chunked(ids, (part) => prisma.requirement.findMany({ where: { id: { in: part } }, select: { clientId: true } }))).map((r) => r.clientId).filter(Boolean) : [];
  return { OR: [{ requirementId: { in: ids.length ? ids : ['__none__'] } }, { requirementId: null, clientId: { in: cl.length ? [...new Set(cl)] : ['__none__'] } }] };
}
async function moneyPanel(c, b) {
  if (!c.mayMoney) return null;
  // The Client / Department filters apply to money too (the client's owning department).
  const invWhere = and(invoiceWhere(c.user), c.f.clientId ? { clientId: { in: MPH.parseMulti(c.f.clientId) } } : null,
    c.f.candidateId ? { candidateId: { in: MPH.parseMulti(c.f.candidateId) } } : null, // the Candidate list: that person's invoices
    MPH.parseMulti(c.f.department).filter((d) => d !== '__none__').length ? { client: { is: { ownerDepartment: { in: MPH.parseMulti(c.f.department).filter((d) => d !== '__none__') } } } } : null,
    await reqMoneyWhere(c));
  // RECEIVED = utils/moneyFacts.js (the same rule as Reports): payment rows,
  // else receivedAmount of a Paid / Partially paid invoice (old imports), on its paid date.
  const MF = require('./moneyFacts'); // eslint-disable-line global-require
  const invs = await prisma.invoice.findMany({
    where: invWhere,
    select: {
      ...MF.INVOICE_SELECT, invoiceNumber: true, amount: true, gst: true, tds: true, dueDate: true, client: { select: { name: true } },
      payments: { select: { id: true, date: true, amount: true, method: true, reference: true } },
    },
  });
  // After issued credit / debit notes — the same reading as the Accounts Dashboard and the Invoices page.
  const CNU = require('./creditNotes'); // eslint-disable-line global-require
  await CNU.decorateNet(invs);
  const payById = new Map(invs.flatMap((i) => (i.payments || []).map((p) => [p.id, p])));
  const pays = invs.flatMap((i) => MF.receiptsOf(i).map((r) => {
    const p = payById.get(r.id) || {};
    return { id: r.id, date: r.date, amount: r.amount, method: p.method || (r.from === 'invoice' ? 'Marked paid' : null), reference: p.reference || null, invoiceId: i.id, invoice: { invoiceNumber: i.invoiceNumber, client: i.client } };
  })).sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const live = invs.filter((i) => A.deriveInvoiceStatus(i) !== 'Cancelled');
  const day = (v) => String(v || '').slice(0, 10);
  // 'Any time' is everything on record — a receipt with a mistyped future date still counts.
  const within = (v, p) => (p === c.period && c.period.key === 'all') || (day(v) >= p.from && day(v) <= p.to);
  const inRange = live.filter((i) => within(i.invoiceDate, c.period));
  const prevInv = live.filter((i) => within(i.invoiceDate, c.prev));
  const paid = pays.filter((p) => within(p.date, c.period));
  const prevPaid = pays.filter((p) => within(p.date, c.prev));
  const pending = live.filter((i) => CNU.pendingOf(i) > 0.5);
  const late = pending.filter((i) => i.dueDate && A.daysOverdue(i.dueDate) > 0);
  const invRow = (i) => ({ id: i.id, invoiceNumber: i.invoiceNumber, client: i.client ? i.client.name : '—', invoiceDate: i.invoiceDate, dueDate: i.dueDate, amount: A.ROUND(CNU.billedOf(i)), outstanding: A.ROUND(CNU.pendingOf(i)), status: A.deriveInvoiceStatus(i), daysOverdue: A.daysOverdue(i.dueDate), to: `/invoices/${i.id}` });
  addSet(b, 'money-invoiced', { kind: 'inv', title: `Invoiced ${c.word}`, rows: inRange.map(invRow).sort((x, y) => String(y.invoiceDate).localeCompare(String(x.invoiceDate))) });
  addSet(b, 'money-received', { kind: 'pay', title: `Received ${c.word}`, rows: paid.map((p) => ({ id: p.id, date: p.date, amount: p.amount, method: p.method, reference: p.reference, invoiceId: p.invoiceId, invoiceNumber: p.invoice ? p.invoice.invoiceNumber : null, client: p.invoice && p.invoice.client ? p.invoice.client.name : null, to: `/invoices/${p.invoiceId}` })) });
  addSet(b, 'money-pending', { kind: 'inv', title: 'Pending payments', rows: pending.map(invRow).sort((x, y) => (y.daysOverdue || 0) - (x.daysOverdue || 0)) });
  const sum = (list, f) => A.ROUND(list.reduce((s, x) => s + Number(f(x) || 0), 0));
  const markedPaid = new Set(paid.filter((p) => String(p.id).startsWith('inv:')).map((p) => p.invoiceId)).size;
  const tracked = invs.length > 0;
  const inv = sum(inRange, (i) => CNU.billedOf(i));
  const rec = sum(paid, (p) => p.amount);
  const pend = sum(pending, (i) => CNU.pendingOf(i));
  const moneyDelta = (cur, prev) => { const d = delta(c, Math.round(cur), Math.round(prev)); if (d && d.dir !== 'same') d.text = `${d.dir === 'up' ? '▲' : '▼'} ₹${Math.abs(Math.round(cur - prev)).toLocaleString('en-IN')} vs ${c.prevWord}`; return d; };
  return {
    id: 'money', type: 'money', size: 'narrow', title: 'Money',
    rows: [
      { id: 'invoiced', label: `Invoiced ${c.word} (before GST)`, value: inv, money: true, drill: 'money-invoiced', delta: moneyDelta(inv, sum(prevInv, (i) => CNU.billedOf(i))), zero: tracked ? `No invoices ${c.word}` : 'Not tracked yet' },
      { id: 'received', label: `Received ${c.word}`, value: rec, money: true, drill: 'money-received', delta: moneyDelta(rec, sum(prevPaid, (p) => p.amount)), zero: tracked ? `Nothing received ${c.word}` : 'Not tracked yet', sub: markedPaid ? `Includes ${plural(markedPaid, 'invoice', 'invoices')} marked paid without a payment entry` : null },
      { id: 'pending', label: 'Pending (all dates, with GST, less TDS)', value: pend, money: true, drill: 'money-pending', sub: late.length ? `${plural(late.length, 'invoice', 'invoices')} past due` : null, tone: late.length ? 'red' : null, zero: tracked ? 'Nothing pending' : 'Not tracked yet' },
    ],
  };
}

// Integration / system errors — the Admin health dot (top bar) and the Admin board.
async function healthRows() {
  const since30 = new Date(Date.now() - 30 * DAY);
  const [integrations, syncFailed, portalFailed] = await Promise.all([
    prisma.integration.findMany({ select: { id: true, recordsFailed: true, state: true, error: true } }),
    prisma.syncLog.count({ where: { status: 'Failed', createdAt: { gte: since30 } } }),
    prisma.requirement.findMany({ where: { portalSyncStatus: 'Failed' }, select: { id: true, title: true, reqCode: true } }),
  ]);
  const intFailed = integrations.filter((i) => i.recordsFailed > 0 || /reconnect|expired/i.test(i.state) || i.error);
  const rows = [
    ...intFailed.map((i) => ({ id: `int-${i.id}`, what: `Integration: ${i.id}`, detail: i.error || i.state || `${fmtN(i.recordsFailed)} records failed`, to: '/admin/integrations' })),
    ...(syncFailed ? [{ id: 'sync', what: 'Sync failures (last 30 days)', detail: plural(syncFailed, 'failed sync', 'failed syncs'), to: '/admin/integrations' }] : []),
    ...portalFailed.map((r) => ({ id: `job-${r.id}`, what: `Requirement did not post: ${r.title || r.reqCode || 'job'}`, detail: 'Job portal posting failed', to: `/requirements/${r.id}` })),
  ];
  // One problem per failing thing, not one per failed record.
  return { problems: intFailed.length + (syncFailed ? 1 : 0) + portalFailed.length, rows };
}

// Departments (review #2: max 5 columns — Open jobs, Active, Late, Selected,
// Joined). Shown in the "All departments" view only (deptsWidget — user,
// 2026-10-05: a picked department shows ONLY that department); the rows are
// every department in the login's area, the counts follow the other filters.
//
// 2026-10-10 ("Joined shows nothing although the joining sheet is loaded"): the
// table mixed three bases without saying so. Now every column names its basis in
// plain words (second line of the header):
//   as of today  Open jobs · In process · Selected · Late
//   <the dates>  Interviews · Joined  (follows the date range; default "this month")
//   in total     Joined  (everyone marked Joined, whatever the date)
// A last row adds the departments up (= the tiles / the Candidates strip), and the
// widget carries joinNote: how many joined people have no joining date.
const NOW_WORD = 'as of today';
function deptColumns(c) {
  const all = c.period.key === 'all';
  return [
    { key: 'openJobs', label: 'Open requirements', basis: NOW_WORD, kind: 'now', hint: 'Requirements open now that still need people.' },
    { key: 'active', label: 'In process', basis: NOW_WORD, kind: 'now', hint: 'People on a requirement now (not rejected, on hold or joined).' },
    { key: 'interviews', label: 'Interviews', basis: c.word, kind: 'period', hint: `Client interviews ${c.word}.` },
    { key: 'selected', label: 'Selected', basis: NOW_WORD, kind: 'now', hint: 'Selected or given an offer, not joined yet.' },
    ...(all ? [] : [{ key: 'joined', label: 'Joined', basis: c.word, kind: 'period', hint: `People whose joining date is ${c.word}.` }]),
    { key: 'joinedTotal', label: 'Joined', basis: 'in total', kind: 'total', hint: 'Everyone marked Joined, whatever the joining date.' },
    { key: 'late', label: 'Late', basis: NOW_WORD, kind: 'now', hint: 'Work past its due date.' },
  ];
}
function joinNoteOf(c, k, b) {
  const jf = b.joinFigures || joinedFigures(b, k.sel);
  return { total: jf.total, noDate: jf.noDate, wrong: jf.wrong, moved: jf.moved, noMonth: jf.noMonth, drills: jf.drills };
}
function departmentsTable(c, b, k) {
  const { w, all, inAts } = k;
  const nd = all.filter((x) => rowMatches(x, c.f, ['department']));
  const ndReqs = w.reqs.filter((r) => reqMatches(w, r, c.f, ['department']));
  const t = new Map();
  const METRICS = ['openJobs', 'active', 'interviews', 'late', 'selected', 'joined', 'joinedTotal'];
  const row = (d) => {
    const key = d || '';
    if (!t.has(key)) t.set(key, { department: key || null, ...Object.fromEntries(METRICS.map((m) => [m, []])) });
    return t.get(key);
  };
  w.reqs.forEach((r) => { if (r.department) row(r.department); });
  ndReqs.filter(isLiveReq).forEach((r) => { row(r.department).openJobs.push(r.id); });
  nd.forEach((x) => {
    const dep = deptOfRow(x);
    if (!x.pre && !NOT_ACTIVE.includes(x.a.stage)) row(dep).active.push(x.a.id);
    if (!x.pre && x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), c.period)) row(dep).interviews.push(x.a.id);
    if (x.live && inAts(x)) {
      if (x.na.dueStatus === 'overdue') row(dep).late.push(x.a.id);
      if (SELECTED_NOT_JOINED.includes(x.a.stage)) row(dep).selected.push(x.a.id);
    }
    if (isJoined(x)) row(dep).joinedTotal.push(x.a.id);
    if (joinedSince(x, c.period.from, c.period.to, c.period.key === 'all')) row(dep).joined.push(x.a.id);
  });
  const TITLE = {
    openJobs: 'Open requirements', active: 'People in process', interviews: `Interviews ${c.word}`, late: 'Late', selected: 'Selected, not joined',
    joined: `Joined ${c.word}`, joinedTotal: 'Joined in total',
  };
  const setFor = (id, name, m, idList) => {
    const apps = m === 'openJobs' ? null : idList.map((id2) => w.byId.get(id2)).filter(Boolean);
    let extra = null;
    if (m === 'late') extra = extraOf(apps);
    if (m === 'joined' || m === 'joinedTotal') extra = joinExtraOf(apps);
    return addSet(b, id, { kind: m === 'openJobs' ? 'req' : 'app', title: `${name} — ${TITLE[m]}`, ids: idList, extra });
  };
  const kept = [...t.values()]
    .filter((r) => !isTest(r.department))
    .filter((r) => r.department || METRICS.some((m) => r[m].length))
    .sort((x, y) => (!x.department) - (!y.department) || y.active.length - x.active.length || String(x.department).localeCompare(String(y.department)));
  const out = kept.map((r, i) => {
    const name = r.department || 'No department';
    const drills = {};
    METRICS.forEach((m) => { drills[m] = setFor(`dept-${i}-${m}`, name, m, r[m]); });
    return {
      department: r.department, fixNeeded: !r.department, picked: !!c.f.department && MPH.multiHas(c.f.department, r.department || '__none__'),
      ...Object.fromEntries(METRICS.map((m) => [m, r[m].length])), drills,
    };
  });
  // The last row: the departments added up (every person is in ONE department).
  const totals = {};
  const totalDrills = {};
  METRICS.forEach((m) => {
    const idList = kept.flatMap((r) => r[m]);
    totals[m] = idList.length;
    totalDrills[m] = setFor(`dept-all-${m}`, 'All departments', m, idList);
  });
  return {
    id: 'departments', type: 'depts', size: 'full', title: "What's happening in the company", joinedWord: c.word, word: c.word,
    periodAll: c.period.key === 'all', columns: deptColumns(c), rows: out, totals, totalDrills, joinNote: joinNoteOf(c, k, b),
  };
}

// Per-person waiting / due today / late (Stale left out).
// The rows behind those numbers, per person (the pending-work digest / reminders read
// the SAME groups: utils/pendingWork.js via pendingLoad() below). `testViewer`: a test
// login (the automated tests) also sees test people.
function personGroups(rows, keyOf, testViewer = false) {
  const m = new Map();
  rows.forEach((x) => {
    if (x.na.dueStatus === 'stale') return;
    const p = keyOf(x);
    if (!p || !p.key || (!testViewer && isTest(p.label))) return;
    const e = m.get(p.key) || { key: p.key, userId: p.userId || null, name: p.label, pending: [], overdue: [], dueToday: [] };
    e.pending.push(x);
    if (x.na.dueStatus === 'overdue') e.overdue.push(x);
    if (x.na.dueStatus === 'due_today') e.dueToday.push(x);
    m.set(p.key, e);
  });
  return [...m.values()];
}
function perPersonLoad(rows, keyOf, b = null, prefix = 'load') {
  const testViewer = !!(b && b.testViewer);
  return personGroups(rows, keyOf, testViewer).map((e) => {
    const drills = {};
    if (b) {
      [['pending', 'waiting'], ['dueToday', 'due today'], ['overdue', 'late']].forEach(([k, word]) => {
        drills[k] = addSet(b, `${prefix}-${e.key}-${k}`, { kind: 'app', title: `${e.name} — ${word}`, ids: ids(e[k]), extra: extraOf(e[k]) });
      });
    }
    return { key: e.key, userId: e.userId, name: e.name, pending: e.pending.length, overdue: e.overdue.length, dueToday: e.dueToday.length, drills };
  }).sort((x, y) => y.overdue - x.overdue || y.pending - x.pending || String(x.name).localeCompare(String(y.name)));
}
// Top 5 + "View all N recruiters →" (the full table lives in Recruiter & BDE).
function teamSnapshot(c, b, k, { title = 'Team snapshot', who = 'Recruiter', keyOf = (x) => x.who.recruiter } = {}) {
  // a date range picked: only the work DUE in the dates (this month = the whole month)
  const ranged = rangedOf(c);
  const due = wholeOf(c.period);
  const rows = perPersonLoad(ranged ? k.live.filter((x) => dayIn(x.na.dueAt, due) && notImported(x)) : k.live, keyOf, b, 'team');
  return { id: 'team', type: 'people', size: 'full', title, who, rows: rows.slice(0, 5), total: rows.length, to: '/ats/team', toLabel: `View all ${fmtN(rows.length)} →`, ...(ranged ? { sub: `Work due ${due.from} to ${due.to}` } : {}) };
}

// "Activity not logged" — ONE banner (review #2), not a row per recruiter.
function activityBanner(c, k) {
  const users = NA.snapshot().activeUsers || new Map();
  const worked = new Map();
  const moved = new Set();
  k.sel.forEach((x) => {
    const r = x.who.recruiter;
    if (r && r.key && !isTest(r.label) && (inPeriod(msOf(x.a.createdAt), c.period) || (x.a.interviewAt && inPeriod(msOf(x.a.interviewAt), c.period)))) worked.set(r.key, r.label);
    x.evs.forEach((e) => { if (e.from && e.actor && e.from !== e.to && inPeriod(e.at, c.period) && users.has(e.actor)) moved.add(`u:${e.actor}`); });
  });
  const n = [...worked.keys()].filter((key) => !moved.has(key)).length;
  if (!n) return null;
  return { id: 'banner', type: 'banner', size: 'full', text: `${plural(n, 'recruiter', 'recruiters')} worked ${c.word} but moved no step in TeamLink.`, to: '/reports/ats?tab=daily', toLabel: 'See the daily report →' };
}

// Hiring funnel (in the date filter): applications ADDED in the period and
// how far each one got. The imported trackers carry no step history for
// rejected rows, so an interview DATE counts as proof the person was sent
// and interviewed (definitions in `def`).
function funnel(c, b, sel, { title = 'Hiring progress' } = {}) {
  // with dates picked: the people added in them, one person once (the Added card's number); any time: every application, as before
  const ranged = rangedOf(c) && c.sheet;
  const apps = ranged
    ? onePer(sel.filter((x) => addedIn(x, c.period, c.sheet)), (x, o) => funnelLevel(x) > funnelLevel(o))
    : sel.filter((x) => !x.pre && inPeriod(msOf(x.a.createdAt), c.period));
  const hit = (x, set) => set.includes(x.a.stage) || x.evs.some((e) => set.includes(e.to));
  const interviewed = (x) => !!x.a.interviewAt && liveInterview(x.a);
  // a cancelled / no-show interview that never went further is not an interview (ATS dashboard check 2026-12-02)
  const ivDead = (x) => ['CANCELLED', 'NO_SHOW'].includes(String(x.a.interviewStatus || '').toUpperCase()) && x.a.stage !== 'INTERVIEW_COMPLETED' && !x.evs.some((e) => e.to === 'INTERVIEW_COMPLETED') && !hit(x, SELECTED_ON);
  const steps = [
    ['Added', () => true, `People added ${c.word}.`],
    ['Sent to client', (x) => hit(x, CLIENT_CHAIN) || interviewed(x), 'Reached "Sent to client" or any later step, or has an interview date.'],
    ['Interview', (x) => !ivDead(x) && (hit(x, INTERVIEW_ON) || interviewed(x)), 'Has an interview date, or reached "Interview fixed" or later (a cancelled or no-show interview that went no further is not counted).'],
    ['Selected', (x) => hit(x, SELECTED_ON), 'Reached Selected, Offer, Waiting to join or Joined.'],
    ['Joined', (x) => hit(x, JOINED) && !JRULE.excluded(x.a.id), 'Joined.'],
  ];
  const n0 = apps.length;
  return {
    id: 'funnel', type: 'funnel', size: 'half', title, period: c.word,
    rows: steps.map(([label, test, def], i) => {
      const list = apps.filter(test);
      const drill = addSet(b, `funnel-${i}`, { kind: 'app', title: `${label} — of people added ${c.word}`, ids: ids(list) });
      return { label, value: list.length, pct: n0 && i ? Math.round((list.length / n0) * 100) : null, drill, def, n: list.length };
    }).map((r, i, all) => {
      // CONVERSION AND DROP-OFF PER STEP (ATS gap report 2026-12-02): of the people at the step before, how many reached this one
      if (!i) return r;
      const before = all[i - 1].n;
      const conv = before ? Math.round((r.n / before) * 100) : null;
      return { ...r, conv, drop: conv === null ? null : 100 - conv };
    }),
    zero: `Nobody added ${c.word}`,
  };
}

// ---- RECRUITMENT ANALYTICS (ATS gap report 2026-12-02: "Build them") --------------------------------------------------------------
// Three panels the market dashboards have and this one lacked; every number opens its own list.
//   Source effectiveness   per source (the tidy source name): applications in the dates picked -> in the ATS -> sent to client ->
//                          interview -> selected -> joined, and the joined % of applications
//   Ageing                 candidates waiting at their current step (0-2, 3-7, 8-15, 16-30, 30+ days) and open requirements by days
//                          open (0-7, 8-15, 16-30, 31-60, 60+)
//   Fill rate              requirements raised in the last 6 months: positions, filled (joined, not dropped, up to the openings), fill %
//                          by department and by recruiter
function sourcesWidget(c, b, sel) {
  const CS = require('./candidateSource'); // eslint-disable-line global-require
  const apps = sel.filter((x) => inPeriod(msOf(x.a.createdAt), c.period));
  const hit = (x, set) => set.includes(x.a.stage) || x.evs.some((e) => set.includes(e.to));
  const ivDead = (x) => ['CANCELLED', 'NO_SHOW'].includes(String(x.a.interviewStatus || '').toUpperCase()) && x.a.stage !== 'INTERVIEW_COMPLETED' && !x.evs.some((e) => e.to === 'INTERVIEW_COMPLETED') && !hit(x, SELECTED_ON);
  const STEPS = [
    ['apps', 'Applications', () => true],
    ['ats', 'In the ATS', (x) => !x.pre],
    ['sent', 'Sent to client', (x) => !x.pre && (hit(x, CLIENT_CHAIN) || (!!x.a.interviewAt && liveInterview(x.a)))],
    ['iv', 'Interview', (x) => !x.pre && !ivDead(x) && (hit(x, INTERVIEW_ON) || (!!x.a.interviewAt && liveInterview(x.a)))],
    ['sel', 'Selected', (x) => !x.pre && hit(x, SELECTED_ON)],
    ['joined', 'Joined', (x) => !x.pre && hit(x, JOINED) && !JRULE.excluded(x.a.id)],
  ];
  const by = new Map();
  apps.forEach((x) => { const k = CS.canonicalSource(x.a.source) || 'Other'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
  const rows = [...by.entries()].sort((a, z) => z[1].length - a[1].length).slice(0, 14).map(([src, list], n) => {
    const cells = {};
    STEPS.forEach(([key, label, test]) => {
      const l = list.filter(test);
      cells[key] = { value: l.length, drill: l.length ? addSet(b, `src-${n}-${key}`, { kind: 'app', title: `${src} — ${label.toLowerCase()} (applications ${c.word})`, ids: ids(l) }) : null };
    });
    return { source: src, ...cells, conv: list.length ? Math.round((cells.joined.value / list.length) * 1000) / 10 : null };
  });
  return { id: 'sources', type: 'sources', size: 'half', title: 'Source effectiveness', period: c.word, steps: STEPS.map(([k, l]) => ({ key: k, label: l })), rows, zero: `No application ${c.word}` };
}

const AGE_PEOPLE = [['0-2 days', 0, 2], ['3-7 days', 3, 7], ['8-15 days', 8, 15], ['16-30 days', 16, 30], ['More than 30 days', 31, 1e6]];
const AGE_JOBS = [['0-7 days', 0, 7], ['8-15 days', 8, 15], ['16-30 days', 16, 30], ['31-60 days', 31, 60], ['More than 60 days', 61, 1e6]];
function ageingWidget(c, b, k) {
  const now = Date.now();
  const atStepSince = (x) => { let t = 0; (x.evs || []).forEach((e) => { if (e.to === x.a.stage && e.at > t) t = e.at; }); return t || msOf(x.a.createdAt); };
  // a date range picked: the candidates who REACHED their step in the dates, the open requirements RAISED in them
  const ranged = rangedOf(c);
  const people = (ranged ? k.people.filter((x) => notImported(x) && inPeriod(atStepSince(x), c.period)) : k.people).map((x) => ({ x, d: Math.floor((now - atStepSince(x)) / 86400000) }));
  const jobs = (ranged ? k.openJobs.filter((r) => inPeriod(msOf(r.createdAt), c.period)) : k.openJobs).map((r) => ({ r, d: Math.floor((now - msOf(r.createdAt)) / 86400000) }));
  const band = (list, bands, kind, pre) => bands.map(([label, lo, hi], i) => {
    const l = list.filter((y) => y.d >= lo && y.d <= hi);
    return { label, value: l.length, tone: i >= 4 ? 'red' : i === 3 ? 'amber' : null, drill: l.length ? addSet(b, `${pre}-${i}`, { kind, title: `${kind === 'req' ? 'Open requirements open' : 'Candidates waiting at their step'} ${label.toLowerCase()}`, ids: l.map((y) => (y.x ? y.x.a.id : y.r.id)) }) : null };
  });
  return {
    id: 'ageing', type: 'ageing', size: 'half', title: 'Ageing',
    people: band(people, AGE_PEOPLE, 'app', 'age-p'), jobs: band(jobs, AGE_JOBS, 'req', 'age-j'),
    peopleTotal: people.length, jobsTotal: jobs.length,
    peopleNote: `Candidates in process (not rejected, on hold or joined)${ranged ? ` who reached their current step ${c.word}` : ''}, by days since they reached it`,
    jobsNote: `Open requirements${ranged ? ` raised ${c.word}` : ''}, by days since they were raised`,
  };
}

async function fillWidget(c, b, k) {
  // OPEN requirements only (founder 2026-12-02: "mfg lo 127 reqs ekkada vunnai, only 29 ey kadha, medical lo 134 ey kadha?" - "raised in the
  // last 6 months" took in every old requirement the October imports added, closed ones too): the open jobs, their openings, and how many
  // of those are filled by a joining that was not dropped
  // POSITIONS AND VACANCIES AS THEY STAND TODAY (founder 2026-12-10: "oka department lo enni positions, enni vacant clear ga kanipinchali"): a vacancy
  // is today's, whenever its requirement was added; with dates picked, the requirements added in them are their own column
  const reqs = k.reqs.filter(isLiveReq);
  const newIn = (r) => rangedOf(c) && inPeriod(msOf(r.createdAt), c.period);
  const joinedBy = new Map();
  k.sel.forEach((x) => { if (JOINED.includes(x.a.stage) && !JRULE.excluded(x.a.id)) { const id = x.a.requirementId; if (!joinedBy.has(id)) joinedBy.set(id, []); joinedBy.get(id).push(x); } });
  const fold = (keyOf, labelOf) => {
    const m = new Map();
    reqs.forEach((r) => {
      const key = keyOf(r) || '—';
      const g = m.get(key) || { label: labelOf(r) || 'Not set', reqs: [], positions: 0, filled: 0, people: [], vac: [], fresh: [] };
      const open = Math.max(1, Number(r.openings) || 1);
      const j = joinedBy.get(r.id) || [];
      if (newIn(r)) g.fresh.push(r.id);
      g.reqs.push(r.id); g.positions += open; g.filled += Math.min(open, j.length); if (j.length < open) g.vac.push(r.id); g.people.push(...j.slice(0, open));
      m.set(key, g);
    });
    return [...m.entries()].map(([key, g], n) => ({
      label: g.label, requirements: g.reqs.length, positions: g.positions, filled: g.filled,
      rate: g.positions ? Math.round((g.filled / g.positions) * 100) : null,
      // every number of this table opens its list (founder 2026-12-11): positions = the requirements they are on, openings beside each
      drillPos: addSet(b, `fill-${keyOf.name}-${n}-p`, { kind: 'req', title: `${g.label} — ${fmtN(g.positions)} position${g.positions === 1 ? '' : 's'} on ${fmtN(g.reqs.length)} open requirement${g.reqs.length === 1 ? '' : 's'}`, ids: g.reqs }),
      raw: g,
      drillReqs: addSet(b, `fill-${keyOf.name}-${n}-r`, { kind: 'req', title: `${g.label} — open requirements`, ids: g.reqs }),
      vacant: g.positions - g.filled,
      fresh: g.fresh.length,
      drillFresh: g.fresh.length ? addSet(b, `fill-${keyOf.name}-${n}-n`, { kind: 'req', title: `${g.label} — requirements added ${c.word}`, ids: g.fresh }) : null,
      drillVacant: g.vac.length ? addSet(b, `fill-${keyOf.name}-${n}-v`, { kind: 'req', title: `${g.label} — requirements with positions still to fill`, ids: g.vac }) : null,
      drillFilled: g.people.length ? addSet(b, `fill-${keyOf.name}-${n}-f`, { kind: 'app', title: `${g.label} — positions filled (joined)`, ids: ids(g.people) }) : null,
    })).sort((a, z) => z.positions - a.positions);
  };
  const byDept = function dept(r) { return r.department; };
  // the requirement's recruiter: the single field, else the first of its recruiter list (as the rest of the dashboard reads it)
  const firstRec = (r) => r.recruiterId || String(r.recruiterIds || '').split(',').map((x) => x.trim()).filter(Boolean)[0] || null;
  const recIds = [...new Set(reqs.map(firstRec).filter(Boolean))];
  const recName = new Map((recIds.length ? await prisma.user.findMany({ where: { id: { in: recIds } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  const byRec = function rec(r) { return firstRec(r); };
  const departments = fold(byDept, (r) => r.department || 'No department');
  const recruiters = fold(byRec, (r) => recName.get(firstRec(r)) || (r.recruiter && r.recruiter.name) || 'No recruiter').slice(0, 12);
  const positions = departments.reduce((n, d) => n + d.positions, 0);
  const filled = departments.reduce((n, d) => n + d.filled, 0);
  // the "All departments" row
  const every = (key) => departments.flatMap((d) => d.raw[key]);
  const drillAll = {
    reqs: addSet(b, 'fill-all-r', { kind: 'req', title: 'All departments — open requirements', ids: every('reqs') }),
    pos: addSet(b, 'fill-all-p', { kind: 'req', title: `All departments — ${fmtN(positions)} positions on ${fmtN(reqs.length)} open requirements`, ids: every('reqs') }),
    filled: addSet(b, 'fill-all-f', { kind: 'app', title: 'All departments — positions filled (joined)', ids: ids(every('people')) }),
    vacant: addSet(b, 'fill-all-v', { kind: 'req', title: 'All departments — requirements with positions still to fill', ids: every('vac') }),
    fresh: addSet(b, 'fill-all-n', { kind: 'req', title: `All departments — requirements added ${c.word}`, ids: every('fresh') }),
  };
  [...departments, ...recruiters].forEach((d) => { delete d.raw; });
  return { id: 'fill', type: 'fill', size: 'half', title: 'Positions and vacancies', requirements: reqs.length, fresh: reqs.filter(newIn).length, freshWord: rangedOf(c) ? c.word : null, note: 'open requirements as they stand today; filled = joined and not dropped', departments, recruiters, drillAll, positions, filled, rate: positions ? Math.round((filled / positions) * 100) : null };
}

// Joinings — last 6 months (a line).
function joinTrend(c, b, sel) {
  const [y, m] = c.today.split('-').map(Number);
  const ranged = rangedOf(c);
  // a date range picked: the months in the dates, each cut to them; All time: the last 6 months
  const monthLabel = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  const months = ranged ? monthsOfPeriod(c.period, c.today).map((mo) => ({ from: mo.from, to: mo.to, label: monthLabel(mo.key) })) : Array.from({ length: 6 }, (_, i) => {
    const d0 = new Date(Date.UTC(y, m - 6 + i, 1));
    const from = d0.toISOString().slice(0, 10);
    const to = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    return { from, to, label: d0.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) };
  });
  return {
    id: 'joinTrend', type: 'line', size: 'half', title: ranged ? `Joinings by month — ${c.word}` : 'Joinings — last 6 months', zero: ranged ? `No joinings ${c.word}` : null,
    points: months.map((mo, i) => {
      const list = sel.filter((x) => joinedSince(x, mo.from, mo.to));
      return { label: mo.label, value: list.length, drill: addSet(b, `joins-${i}`, { kind: 'app', title: `Joined in ${mo.label}`, ids: ids(list), extra: joinExtraOf(list) }) };
    }),
    // By JOINING date (the same day rule as the department table): people with no usable date are in no month.
    sub: 'By joining date',
    note: b.joinFigures && b.joinFigures.noMonth ? `${fmtN(b.joinFigures.noMonth)} marked Joined have no usable joining date and are in no month.` : null,
    noMonthDrill: b.joinFigures && b.joinFigures.drills.noDate ? 'joined-nodate' : null,
  };
}

// INTERVIEWS COMPLETED, MONTH BY MONTH (founder 2026-12-03: "interviews ey month lo ey department vallavi enni complete ayyayi ani kuda dashboard
// lo vundali" + "ey department, ey teamlead, ey recruiter dhi filter pettina kuda raavali"): the last 6 months. An interview is COMPLETED when the
// application reached "Interview done" or later (or the interview is marked Completed); a cancelled / no-show one that went no further is not.
// Its month is the interview date (else the day it was marked done). The page groups and filters by department / team lead / recruiter
// (credited as on every other card): each finest group (department + team lead + recruiter + month) is one list, and a number on the page
// opens the union of the groups it adds up (homeList "u~" sets).
// ===========================================================================
// THREE OPERATIONS WIDGETS (founder 2026-12-03, the dashboard audit: "Yes, build 3"):
//   Hiring funnel       people added in the period: each step reached, % that moved on / dropped, now at the step, late at the step
//   Interviews & feedback   today, tomorrow, next 7 days, feedback pending / late, no-shows in the period, rescheduled
//   Offer to joining    waiting for the offer, offer with the candidate, accepted, declined, joining this week / month, joining date passed
// Every number opens its list (addSet). The same rules as the rest of the board: liveInterview, NA.isClientFeedbackPending, the offer and
// joining-letter record (NA.snapshot().tracks), a typed joining date.
// ===========================================================================
const dayPlus = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const typedDay = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '').trim()); return m && +m[1] >= 2015 && +m[1] <= 2100 ? m[0] : null; };
const NOW_LEVEL_STEP = (x) => { const v = FUNNEL_LEVEL.get(x.a.stage); return v === undefined ? (x.a.stage === 'NEW' || /REVIEW|AI_/.test(x.a.stage || '') ? 0 : null) : v; };
function opsWidgets(c, b, k) {
  const out = [];
  try {
    // ---- 1. Hiring funnel --------------------------------------------------
    const bulk = NA.snapshot().importDays || new Set();
    const apps = rangedOf(c) && c.sheet
      ? onePer(k.sel.filter((x) => addedIn(x, c.period, c.sheet)), (x, o) => funnelLevel(x) > funnelLevel(o))
      : k.sel.filter((x) => !x.pre && inPeriod(capAt(x, msOf(x.a.createdAt)), c.period) && !bulk.has(NA.istDay(x.a.createdAt)));
    const lv = new Map(apps.map((x) => [x.a.id, funnelLevel(x)]));
    let prev = null;
    const rows = FUNNEL_V3.map(([label, , def], i) => {
      const reached = apps.filter((x) => lv.get(x.a.id) >= i);
      // "now at Joined" = still joined (a person who left after joining is not), the Joined card's own rule
      const now = apps.filter((x) => (!CLOSED.includes(x.a.stage) || isJoined(x)) && NOW_LEVEL_STEP(x) === i);
      const late = now.filter((x) => x.na && x.na.dueStatus === 'overdue');
      const drill = addSet(b, `hf-${i}`, { kind: 'app', title: `${label}: reached, of people added ${c.word}`, ids: ids(reached), extra: extraOf(reached.filter((x) => x.na)) });
      const nowDrill = now.length ? addSet(b, `hf-${i}-now`, { kind: 'app', title: `At ${label} now, of people added ${c.word}`, ids: ids(now), extra: extraOf(now.filter((x) => x.na)) }) : null;
      const lateDrill = late.length ? addSet(b, `hf-${i}-late`, { kind: 'app', title: `Late at ${label}, of people added ${c.word}`, ids: ids(late), extra: extraOf(late) }) : null;
      const moved = prev && prev.length ? Math.round((reached.length / prev.length) * 100) : null;
      const row = { label, def, reached: reached.length, drill, moved, dropped: moved == null ? null : 100 - moved, now: now.length, nowDrill, late: late.length, lateDrill };
      prev = reached;
      return row;
    });
    out.push({ id: 'hfunnel', type: 'hfunnel', size: 'third', title: 'Hiring funnel', period: c.word, note: `People added ${c.word} (not bulk imports): how many reached each step, moved on, are there now and are late there`, rows, zero: `Nobody added ${c.word}` });

    // ---- 2. Interviews & feedback --------------------------------------------
    const live = k.sel.filter((x) => !x.pre && !CLOSED.includes(x.a.stage));
    const today = c.today;
    const ivDay = (x) => (x.a.interviewAt ? istDayOf(x.a.interviewAt) : null);
    const booked = live.filter((x) => x.a.interviewAt && liveInterview(x.a) && !['COMPLETED', 'FEEDBACK_SUBMITTED'].includes(String(x.a.interviewStatus || '').toUpperCase()));
    const fbPending = live.filter((x) => NA.isClientFeedbackPending(x.a));
    const lateCut = msOf(`${dayPlus(today, -1)}T00:00:00+05:30`);
    const ivRows = [
      ['today', 'Today', booked.filter((x) => ivDay(x) === today), 'Interviews booked for today'],
      ['tomorrow', 'Tomorrow', booked.filter((x) => ivDay(x) === dayPlus(today, 1)), 'Interviews booked for tomorrow'],
      ['week', 'Next 7 days', booked.filter((x) => { const d = ivDay(x); return d && d > today && d <= dayPlus(today, 7); }), 'Booked from tomorrow to 7 days ahead'],
      ['fb', 'Feedback pending', fbPending, 'The interview is done and the client has not given feedback'],
      ['fblate', 'Feedback late', fbPending.filter((x) => msOf(x.a.interviewAt) && msOf(x.a.interviewAt) < lateCut), 'Feedback pending for more than a day after the interview'],
      ['noshow', `No-shows ${c.word}`, k.sel.filter((x) => !x.pre && String(x.a.interviewStatus || '').toUpperCase() === 'NO_SHOW' && x.a.interviewAt && inPeriod(msOf(x.a.interviewAt), c.period)), 'The candidate did not attend'],
      ['moved', 'Rescheduled', live.filter((x) => String(x.a.interviewStatus || '').toUpperCase() === 'RESCHEDULED'), 'Interviews moved to a new time and not held yet'],
    ].map(([id, label, list, def]) => ({ id, label, def, value: list.length, drill: list.length ? addSet(b, `ivo-${id}`, { kind: 'app', title: label, ids: ids(list), extra: extraOf(list.filter((x) => x.na)) }) : null, tone: (id === 'fblate' || id === 'noshow') && list.length ? 'red' : (id === 'fb' && list.length ? 'amber' : null) }));
    out.push({ id: 'ivops', type: 'ivops', size: 'third', title: 'Interviews & feedback', rows: ivRows, to: '/ats/interviews' });

    // ---- 3. Offer to joining --------------------------------------------------
    const tracks = NA.snapshot().tracks || new Map();
    const offerOf = (x) => { const t = tracks.get(x.a.id); return t && t.offer ? String(t.offer.state || '').toUpperCase() : ''; };
    // a date range picked: the people SELECTED in the dates (the day the selection was decided, utils/selectedOn.js)
    const SOj = require('./selectedOn').peek(); // eslint-disable-line global-require
    const ranged = rangedOf(c);
    const selIn = (x) => { if (!ranged) return true; const t = SOj.get(x.a.id); return t != null && inPeriod(t, c.period); };
    const pool = k.sel.filter((x) => !x.pre && ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'].includes(x.a.stage) && selIn(x));
    const accepted = (x) => x.a.stage === 'OFFER_ACCEPTED' || x.a.offerStatus === 'Offer Accepted' || ['ACCEPTED', 'ACKNOWLEDGED'].includes(offerOf(x));
    const withCand = (x) => !accepted(x) && (x.a.stage === 'OFFER' || ['RELEASED', 'SHARED'].includes(offerOf(x)));
    const declined = (x) => x.a.offerStatus === 'Offer Declined' || offerOf(x) === 'DECLINED';
    const jd = (x) => typedDay(x.a.joiningDate);
    const d0 = new Date(`${today}T00:00:00Z`); const dow = (d0.getUTCDay() + 6) % 7; const wkFrom = dayPlus(today, -dow); const wkTo = dayPlus(wkFrom, 6);
    const moFrom = `${today.slice(0, 7)}-01`; const moTo = dayPlus(`${dayPlus(moFrom, 32).slice(0, 7)}-01`, -1);
    const ojRows = [
      ['waiting', 'Waiting for the offer', pool.filter((x) => !accepted(x) && !withCand(x) && !declined(x)), 'Selected; the offer letter is not out yet'],
      ['with', 'Offer with the candidate', pool.filter(withCand), 'The offer is released or shared; the answer is pending'],
      ['accepted', 'Accepted, not joined yet', pool.filter(accepted), 'Accepted the offer; waiting for the joining day'],
      // founder's note 2026-12-09: "will joinings lo vundey count, dates kooda confirm cheyyaru but join avuthaaru"
      ['nodate', 'Will join, date not confirmed', pool.filter((x) => accepted(x) && !jd(x)), 'Accepted the offer; no joining date entered yet'],
      ['declined', 'Declined the offer', k.sel.filter((x) => !x.pre && x.a.stage !== 'JOINED' && declined(x) && selIn(x)), ranged ? `Selected ${c.word}, then said no to the offer` : 'Said no to the offer (all dates)'],
      ['jweek', 'Joining this week', pool.filter((x) => { const d = jd(x); return d && d >= wkFrom && d <= wkTo; }), 'Joining date this week (Mon to Sun), not joined yet'],
      ['jmonth', 'Joining this month', pool.filter((x) => { const d = jd(x); return d && d >= moFrom && d <= moTo; }), 'Joining date this month, not joined yet'],
      ['jlate', 'Joining date passed', pool.filter((x) => { const d = jd(x); return d && d < today; }), 'The joining date has gone and the person is not marked Joined'],
    ].map(([id, label, list, def]) => ({ id, label, def, value: list.length, drill: list.length ? addSet(b, `oj-${id}`, { kind: 'app', title: label, ids: ids(list), extra: id.startsWith('j') ? joinExtraOf(list) : extraOf(list.filter((x) => x.na)) }) : null, tone: id === 'jlate' && list.length ? 'red' : (id === 'declined' && list.length ? 'amber' : null) }));
    out.push({ id: 'offerjoin', type: 'offerjoin', size: 'third', title: 'Offer to joining', rows: ojRows, to: '/ats/offers', ...(ranged ? { note: `People selected ${c.word}` } : {}) });
  } catch (err) { console.error('[atsHome] ops widgets:', err.message); } // eslint-disable-line no-console
  return out;
}
// the day an interview was held: its date, once that day has come (a cancelled / no-show one is not)
function ivHeldDay(x, today) {
  const day = !x.pre && x.a.interviewAt && liveInterview(x.a) ? istDayOf(x.a.interviewAt) : null;
  return day && day <= today ? day : null;
}
// the day a person dropped: left after joining (the Joining & Drop record's drop day) or did not join (the step closed as Dropped)
function dropDayOf(x, recById) {
  const r = recById.get(x.a.id);
  if (r) return r.droppedOn ? String(r.droppedOn).slice(0, 10) : null;
  if (x.a.joiningStatus === 'Dropped' && !JOINED.includes(x.a.stage)) return closedDayOf(x);
  return null;
}

// TEAM / DEPARTMENT BY MONTH (founder 2026-12-03 interviews; 2026-12-04 "ey team or ey dept vallu ey month lo enni joinings icharu, enni interviews
// conduct chepincharu" and the note "Team wise, Department wise, joinings, Replacements, Dropped, interviews, selected - all should be in
// dashboard"): one cell per department + team + team lead + recruiter + month + kind:
//   iv  interview held          sel  selected (the day it was decided, utils/selectedOn.js)     jn  joined (joining day, still working)
//   dr  dropped (left after joining, or did not join, by the drop day)                           rp  replaced (the replacement joined)
async function ivMonthsWidget(c, b, k) {
  const sel = k.sel;
  const [y, m] = c.today.split('-').map(Number);
  // a date range picked: the months in the dates, counting only the days inside them; All time: the last 6 months
  const ranged = rangedOf(c);
  const months = ranged
    ? monthsOfPeriod(c.period, c.today, 180).map((mo) => ({ key: mo.key, label: new Date(`${mo.key}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) }))
    : Array.from({ length: 6 }, (_, i) => {
      const d0 = new Date(Date.UTC(y, m - 6 + i, 1));
      return { key: d0.toISOString().slice(0, 7), label: d0.toLocaleString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) };
    });
  const mIdx = new Map(months.map((mo, i) => [mo.key, i]));
  const monthOf = (day) => (day && day <= c.today && (!ranged || dayIn(day, c.period)) ? mIdx.get(String(day).slice(0, 7)) : undefined);
  const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
  const recs = await droppedRecords();
  const recById = new Map(recs.map((r) => [r.applicationId, r]));
  const groups = new Map();
  const put = (x, mi, kind) => {
    if (mi === undefined) return;
    const dep = (x.wdept !== undefined && x.wdept !== null ? x.wdept : (x.a.requirement && x.a.requirement.department)) || 'No department';
    if (isTest(dep)) return;
    const t = (x.who && x.who.tl && x.who.tl.label) || 'No team lead';
    const r = (x.who && x.who.recruiter && x.who.recruiter.label) || 'No recruiter';
    // the TEAM: Education by the profile's seat (EDU-1..5 Team A, EDU-6..10 Team B - the same rule as the Department filter's Team A / B)
    const g = /^education$/i.test(dep) ? (x.eduTeam ? `Education Team ${x.eduTeam}` : 'Education (no seat)') : dep;
    const key = [dep, g, t, r, mi, kind].join('\u0001');
    if (!groups.has(key)) groups.set(key, { d: dep, g, t, r, m: mi, k: kind, ids: [] });
    groups.get(key).ids.push(x.a.id);
  };
  const byIdSel = new Map(sel.map((x) => [x.a.id, x]));
  sel.forEach((x) => {
    if (x.pre) return;
    put(x, monthOf(ivHeldDay(x, c.today)), 'iv');
    // INTERVIEW DATE NOT KNOWN (founder 2026-12-04, "Mark 'date not known'": old imported people at an interview step whose date nobody
    // knows) - counted on their own line (month -1), so dated + not known = everyone at the interview step
    if (['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(x.a.stage) && !x.a.interviewAt) put(x, -1, 'ivx');
    const so = SO.get(x.a.id);
    if (so != null) put(x, monthOf(istDayOf(so)), 'sel');
    if (isJoined(x)) put(x, monthOf(joinDay(x)), 'jn');
    put(x, monthOf(dropDayOf(x, recById)), 'dr');
  });
  // replaced: the replacement joined in the month, counted under the team of the person who left
  recs.forEach((r) => {
    if (r.replacementStatus !== 'Closed') return;
    const x = byIdSel.get(r.applicationId);
    if (x) put(x, monthOf(replacedDayOf(k.w, r)), 'rp');
  });
  let n = 0;
  const TITLE = { iv: 'Interviews held', sel: 'Selected', jn: 'Joined', dr: 'Dropped', rp: 'Replaced', ivx: 'At the interview step - interview date not known' };
  const cells = [...groups.values()].map((g) => ({
    d: g.d, g: g.g, t: g.t, r: g.r, m: g.m, k: g.k, n: g.ids.length,
    set: addSet(b, `ivm-${n++}`, {
      kind: 'app', title: TITLE[g.k], ids: g.ids,
      ...(g.k === 'jn' ? { extra: joinExtraOf(g.ids.map((id) => byIdSel.get(id)).filter(Boolean)) } : {}),
      ...(g.k === 'dr' || g.k === 'rp' ? { extra: new Map(g.ids.map((id) => [id, recById.get(id) ? dropExtra(recById.get(id)) : nojoinExtra(dropDayOf(byIdSel.get(id), recById))])) } : {}),
    }),
  }));
  return {
    id: 'ivMonths', type: 'ivmonths', size: 'full', title: 'Team & department results by month', months: months.map((mo) => mo.label), ranged, cells,
    kinds: [['iv', 'Interviews'], ['sel', 'Selected'], ['jn', 'Joined'], ['dr', 'Dropped'], ['rp', 'Replaced']],
    note: 'Interviews = by interview date, up to today; cancelled / no-show not counted. Selected = the day the selection was decided. Joined = joining date, still working. Dropped = left after joining or did not join, by the drop day. Replaced = the replacement joined. Interview date not known = at an interview step, but nobody knows the date (old imports, confirmed by the team) - in no month.',
  };
}

// RECRUITER RESULTS (founder 2026-12-04, the note: "ey recruiter ki enni reqs assign chesaru, enni open vunnai, enni closed vunnai. ey year / ey
// month lo, ey date lo enni interviews ki share chesaru, enni selected ayyayi, entha mandhi join ayyaru, entha mandhi drop ayyaru - all this
// should be visible in dashboard"): one row per recruiter. Requirements = as they stand now (named on the requirement); the rest in the
// dashboard's date range (Today / this month / this year / From - To): sent to the client, interviews held, selected, joined, dropped.
async function recruiterWorkWidget(c, b, k) {
  try {
    const p = c.period;
    const inP = (d) => !!d && d >= p.from && d <= p.to;
    const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
    const sheet = rangedOf(c) ? await sheetDays() : null; // the profiles of an old-sheet import are not this month's (the Profiles box's rule)
    const recs = await droppedRecords();
    const recById = new Map(recs.map((r) => [r.applicationId, r]));
    const rows = new Map();
    const rowOf = (key, label, seat) => {
      if (!rows.has(key)) rows.set(key, { key, label, seat: seat || null, reqAll: [], reqOpen: [], reqClosed: [], pf: new Map(), sh: [], iv: [], sel: [], jn: [], dr: [] });
      const r = rows.get(key);
      if (!r.label && label) r.label = label;
      if (!r.seat && seat) r.seat = seat;
      return r;
    };
    k.sel.forEach((x) => {
      if (x.pre) return;
      // a candidate with no recruiter recorded (old imported work) gets its own row, so the table's totals match the dashboard's numbers
      // (founder 2026-12-04: "count proper ga tally avvali")
      const rec = x.who && x.who.recruiter && x.who.recruiter.key ? x.who.recruiter : { key: '__none__', label: 'No recruiter recorded', seat: null };
      const R = rowOf(rec.key, rec.label, rec.seat);
      // PROFILES: different people the recruiter added in the dates, each person once (founder's note 2026-12-09: "oka recruiter oka month lo
      // enni unique profiles theechaaru, enni interviews conduct chesaaru")
      if (x.a.candidateId && inPeriod(msOf(x.a.createdAt), p) && (!sheet || reallyAdded(x, sheet)) && !R.pf.has(x.a.candidateId)) R.pf.set(x.a.candidateId, x.a.id);
      if (k.submittedIn(x, p)) R.sh.push(x.a.id);
      if (ivIn(x, p)) R.iv.push(x.a.id);
      const so = SO.get(x.a.id);
      if (so != null && inPeriod(so, p)) R.sel.push(x.a.id);
      if (isJoined(x) && inP(joinDay(x))) R.jn.push(x.a.id);
      if (inP(dropDayOf(x, recById))) R.dr.push(x.a.id);
    });
    // requirements naming the recruiter (as they stand now)
    const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(k.reqs.flatMap((r) => [r.recruiterId, ...String(r.recruiterIds || '').split(',')]).filter(Boolean))] } }, select: { id: true, name: true } }).catch(() => [])).map((u) => [u.id, u.name]));
    k.reqs.forEach((r) => {
      if (r.status === 'DRAFT') return;
      new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((s) => String(s || '').trim()).filter(Boolean)).forEach((uid) => {
        if (!names.has(uid) && !rows.has(`u:${uid}`)) return;
        const R = rowOf(`u:${uid}`, names.get(uid) || null, null);
        R.reqAll.push(r.id);
        (isLiveReq(r) ? R.reqOpen : R.reqClosed).push(r.id);
      });
    });
    let n = 0;
    const cell = (kind, title, list) => ({ v: list.length, drill: list.length ? addSet(b, `rw-${n++}`, { kind, title, ids: list }) : null });
    // A RECRUITER PICKED AT THE TOP = only that recruiter's row (founder 2026-12-04: "sai kumar dhi drop down pedithey, thanaki related kaanivi kuda
    // endhuku display avuthunnai" - a requirement that names several recruiters brought the others in)
    const pickedRec = MPH.parseMulti(c.f.recruiter || '');
    // EDUCATION TEAM A / B PICKED (founder 2026-12-04: "team a drop down pettinappudu, team b vaallu endhuku kanipisthunnaru" - a Team A job also
    // names Team B recruiters): only that team's recruiters; someone with no Education seat stays only when their own candidates are in the rows
    const pickedTeams = MPH.parseMulti(c.f.eduTeam || '');
    const teamOf = k.w.eduTeamOfUser || new Map();
    const teamOk = (r) => {
      if (!pickedTeams.length) return true;
      const t = teamOf.get(String(r.key).replace(/^u:/, ''));
      return t ? pickedTeams.includes(t) : (r.pf.size + r.sh.length + r.iv.length + r.sel.length + r.jn.length + r.dr.length) > 0;
    };
    const out = [...rows.values()].filter((r) => r.label && !isTest(r.label) && (!pickedRec.length || pickedRec.includes(r.key)) && teamOk(r)).map((r) => ({
      none: r.key === '__none__',
      name: r.label, seat: r.seat,
      reqAll: cell('req', `${r.label}: requirements assigned`, r.reqAll), reqOpen: cell('req', `${r.label}: open requirements`, r.reqOpen), reqClosed: cell('req', `${r.label}: closed requirements`, r.reqClosed),
      pf: cell('app', `${r.label}: different people added ${c.word}`, [...r.pf.values()]),
      sh: cell('app', `${r.label}: sent to the client ${c.word}`, r.sh), iv: cell('app', `${r.label}: interviews held ${c.word}`, r.iv),
      sel: cell('app', `${r.label}: selected ${c.word}`, r.sel), jn: cell('app', `${r.label}: joined ${c.word}`, r.jn), dr: cell('app', `${r.label}: dropped ${c.word}`, r.dr),
    })).filter((r) => r.reqAll.v || r.pf.v || r.sh.v || r.iv.v || r.sel.v || r.jn.v || r.dr.v)
      .sort((a, z) => (a.none - z.none) || z.jn.v - a.jn.v || z.sel.v - a.sel.v || z.iv.v - a.iv.v || z.reqOpen.v - a.reqOpen.v || String(a.name).localeCompare(String(z.name)));
    if (!out.length) return null;
    return {
      id: 'recWork', type: 'recwork', size: 'full', title: 'Recruiters — requirements and results', period: c.word, rows: out,
      note: `Requirements: named on the requirement, as they stand now (closed = filled, closed or stopped). Sent, interviews, selected, joined and dropped: ${c.word} (change the date range at the top: a day, a month, a year or From - To).`,
    };
  } catch (err) { console.error('[atsHome] recruiter results:', err.message); return null; } // eslint-disable-line no-console
}

// AGREEMENTS ENDING / RENEWING (founder 2026-12-04, the note: "ey agreements expire avuthunnai, renewal date etc - idhi dashboard lo kanipinchali"):
// every signed client agreement in the login's client scope with the end of its current term - the written end date, else 12, 24 ... months
// from its start (or the signing day), the first one today or later (utils/agreementLifecycle.js endOf). Never for a login that may not see
// agreements (utils/agreementPrivacy.js: TL / recruiter / HR).
async function renewalsWidget(c, b, k) {
  try {
    if (require('./agreementPrivacy').notificationFilter(c.user)) return null; // eslint-disable-line global-require
    const AL = require('./agreementLifecycle'); // eslint-disable-line global-require
    const clients = await prisma.client.findMany({
      where: and(clientWhere(c.user), { OR: [{ agreementSignedAt: { not: null } }, { agreementStatus: { in: ['SIGNED', 'ACTIVE', 'EXPIRED'] } }] }),
      select: { id: true, name: true, status: true, agreementStatus: true, agreementStart: true, agreementEnd: true, agreementSignedAt: true, bdeOwner: true, ownerDepartment: true },
    });
    const todayD = new Date(`${c.today}T00:00:00Z`);
    const plus = (n) => { const d = new Date(todayD.getTime() + n * DAY); return d.toISOString().slice(0, 10); };
    // THE FILTERS AT THE TOP APPLY (founder 2026-12-04): a picked department, client, recruiter / BDE or team lead keeps only the clients of the
    // requirements and candidates the dashboard shows for it
    const f = c.f || {};
    const narrowed = ['department', 'clientId', 'candidateId', 'recruiter', 'bde', 'tl', 'requirementId', 'eduTeam', 'jobType', 'priority', 'source', ...MORE_KEYS].some((key) => f[key]) || !!f.__req || !!f.__cand;
    const keep = narrowed && k ? new Set([...k.reqs.map((r) => r.clientId), ...k.sel.map((x) => x.a.requirement && x.a.requirement.clientId)].filter(Boolean)) : null;
    // a date range picked: the agreements that END or RENEW in the dates (this month = the whole month)
    const ranged = rangedOf(c);
    const span = wholeOf(c.period);
    const refD = ranged ? new Date(`${span.from}T00:00:00Z`) : todayD;
    const rows = clients.filter((x) => !isTest(x.name) && x.status !== 'Archived' && (!keep || keep.has(x.id))).map((x) => {
      const signed = x.agreementSignedAt ? istDayOf(x.agreementSignedAt) : null;
      const e = AL.endOf({ agreementEnd: x.agreementEnd, agreementStart: x.agreementStart || signed }, refD);
      if (!e || (ranged && !dayIn(e.end, span))) return null;
      const days = Math.round((new Date(`${e.end}T00:00:00Z`) - todayD) / DAY);
      return { id: x.id, name: x.name, department: x.ownerDepartment || null, bde: x.bdeOwner || null, signed, ends: e.end, explicit: !!e.explicit, days, inactive: x.status === 'Inactive' };
    }).filter(Boolean).sort((a, z) => a.ends.localeCompare(z.ends));
    const ended = rows.filter((r) => r.days < 0);
    const in30 = rows.filter((r) => r.days >= 0 && r.days <= 30);
    const in90 = rows.filter((r) => r.days > 30 && r.days <= 90);
    const later = rows.filter((r) => r.days > 90);
    return {
      id: 'renewals', type: 'renewals', size: 'full', title: 'Agreements — ending and renewing', today: c.today, rows: rows.filter((r) => r.days <= 90).slice(0, 60),
      counts: { ended: ended.length, in30: in30.length, in90: in90.length, later: later.length, all: rows.length },
      upto: plus(90),
      note: `${ranged ? `Ending or renewing ${span.from} to ${span.to}. ` : ''}Ends = the end date written on the agreement; renews = 12 months from its start (or the day it was signed), repeated until today. A renewing agreement goes on by itself unless notice is given.`,
    };
  } catch (err) { console.error('[atsHome] renewals:', err.message); return null; } // eslint-disable-line no-console
}

// A short list widget: the top 5 rows + "See all N".
function listWidget(b, id, title, list, { size = 'half', zero, setId, setTitle, row } = {}) {
  const sid = addSet(b, setId || `w-${id}`, { kind: 'app', title: setTitle || title, ids: ids(list), extra: extraOf(list.filter((x) => x.na)) });
  return {
    id, type: 'list', size, title, total: list.length, drill: sid, zero,
    rows: list.slice(0, 5).map((x) => (row ? row(x) : workRow(x))),
  };
}

// UPCOMING AND RESCHEDULED INTERVIEWS (founder 2026-12-11: "upcoming interviews count, rescheduled count kuda dashboard lo raavali"), on the team
// lead's and the recruiter's simple page. Upcoming = booked for a time still to come, today's too; rescheduled = moved to another time in the
// dates picked (each person once).
async function interviewCounts(c, b, sel) {
  const now = Date.now();
  const status = (x) => String(x.a.interviewStatus || '').toUpperCase();
  const pool = sel.filter((x) => !x.pre && x.a.interviewAt);
  const up = pool.filter((x) => !CLOSED.includes(x.a.stage) && liveInterview(x.a) && !['COMPLETED', 'FEEDBACK_SUBMITTED', 'PENDING_FEEDBACK'].includes(status(x)) && msOf(x.a.interviewAt) >= now)
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const all = c.period.key === 'all';
  const evs = await prisma.interviewEvent.findMany({ where: { status: 'RESCHEDULED', ...(all ? {} : { createdAt: { gte: new Date(`${c.period.from}T00:00:00+05:30`) } }) }, select: { applicationId: true, createdAt: true } });
  const when = new Set(evs.filter((e) => all || inPeriod(msOf(e.createdAt), c.period)).map((e) => e.applicationId));
  const moved = pool.filter((x) => when.has(x.a.id) || (status(x) === 'RESCHEDULED' && (all || inPeriod(msOf(x.a.interviewAt), c.period))))
    .sort((x, y) => msOf(y.a.interviewAt) - msOf(x.a.interviewAt));
  const at = (x) => new Date(x.a.interviewAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const note = (list) => new Map(list.map((x) => [x.a.id, { ...(x.na ? dueExtra(x.na) : {}), note: `Interview ${at(x)}`, tone: 'amber' }]));
  return [['iv-upcoming', 'Upcoming interviews', up], ['iv-moved', `Rescheduled ${c.word}`, moved]]
    .map(([id, label, list]) => ({ key: id, label, value: list.length, drill: list.length ? addSet(b, id, { kind: 'app', title: label, ids: ids(list), extra: note(list) }) : null }));
}

// "N candidates not followed up yet" — the follow-ups agent's rule
// (utils/followupVisibility.js notFollowedUpSummary), on the same rows.
async function notFollowed(c, b, sel) {
  // eslint-disable-next-line global-require
  const FV = require('./followupVisibility');
  const snap = NA.snapshot();
  const [idx, rules] = await Promise.all([FV.contactIndex(snap.stamp), FV.loadRules()]);
  const seen = new Set();
  const pick = [];
  sel.forEach((x) => {
    const { a } = x;
    if (!x.live || a.stage === 'HOLD' || x.pre || seen.has(a.candidateId)) return;
    const fu = snap.openFu.get(a.id) || null;
    const st = FV.contactStatus({
      stage: a.stage, contact: FV.lastContactOf(idx, a.id, a.candidateId), followUpDue: fu && fu.dueDate, rules,
      enteredAt: NA.stageEnteredAt(a, snap), interviewAt: a.interviewAt, joiningDate: a.joiningDate, today: c.today,
    });
    if (st.contactBadge && st.contactBadge.key === 'not_followed') { seen.add(a.candidateId); pick.push({ x, why: st.contactBadge.why }); }
  });
  addSet(b, 'not-followed', { kind: 'app', title: 'Candidates not followed up yet', ids: pick.map((p) => p.x.a.id), extra: new Map(pick.map((p) => [p.x.a.id, { note: p.why || 'Not followed up', tone: 'amber' }])) });
  return pick.length;
}

const workRow = (x) => ({
  id: x.a.id, candidateId: x.a.candidateId, candidate: x.cand, requirementId: x.a.requirementId,
  requirement: x.a.requirement ? x.a.requirement.title : '—',
  client: x.internal ? 'TeamLink Internal' : (x.a.requirement && x.a.requirement.client ? x.a.requirement.client.name : null),
  step: stepWord(x.a.stage), action: x.na ? x.na.action : null, ...(x.na ? dueExtra(x.na) : {}),
  at: x.a.interviewAt || null,
});

async function targetFor(user, month) {
  if (!user.employeeId) return { joinings: null };
  const rows = await prisma.employeeRecord.findMany({ where: { type: 'TARGET', employeeId: user.employeeId, date: { startsWith: month } }, select: { title: true, unit: true, amount: true } });
  const hit = rows.filter((r) => /join|placement|hire/i.test(`${r.unit || ''} ${r.title || ''}`));
  return { joinings: hit.length ? hit.reduce((n, r) => n + (Number(r.amount) || 0), 0) : null };
}

// ===========================================================================
// THE BUILDERS — one widget list per role (review #2: a widget registry +
// role config, max 5 widgets after the numbers; the browser draws each type
// from one registry, components/dashboard/AtsHome.jsx).
// ===========================================================================
// ATS_HOME_PROFILE=1 logs where the time goes.
const profiler = () => { const t0 = Date.now(); let t = t0; const marks = []; return { mark: (n) => { const now = Date.now(); marks.push(`${n} ${now - t}`); t = now; }, done: (who) => { if (process.env.ATS_HOME_PROFILE) console.log(`[atsHome] ${who} ${Date.now() - t0} ms: ${marks.join(' · ')}`); } }; }; // eslint-disable-line no-console
const SCOPE_CHIP = { recruiter: 'Me', hr: 'Me', bde: 'My clients', tl: 'My team', stl: 'My team', asstmanager: 'My team', manager: 'My team', superadmin: 'All', admin: 'All' };

// when the profile went to the client: the days of every move into "Sent to client" or later (not an import's), as submittedIn counts them
const sentDays = (x) => x.evs.filter((e) => CLIENT_CHAIN.includes(e.to) && !(e.from && CLIENT_CHAIN.includes(e.from)) && e.at && !e.imp).map((e) => istDayOf(e.at));
// the day they were rejected, as rejectedIn counts it; null = an import's old row, or not rejected
function rejectDay(x) {
  if (x.pre || x.a.stage !== 'REJECTED') return null;
  const e = [...(x.evs || [])].reverse().find((v) => v.to === 'REJECTED');
  if (e) return e.imp ? null : istDayOf(require('./rejections').actualRejectDay(e.at, x.a.interviewAt)); // eslint-disable-line global-require
  const at = msOf(x.a.updatedAt);
  return (NA.snapshot().bulkDays || new Set()).has(NA.istDay(at)) ? null : istDayOf(at);
}
async function buildHome(user, req) {
  const P = profiler();
  await RT.load().catch(() => null); // how many times each person was rejected (utils/rejectTimes.js)
  const c = await context(user, req);
  P.mark('context');
  // ?fresh=1 right after a bulk action: read the rows again, now.
  const w = await withDeptRows(user, c.layout, await worldFor(user, { fresh: !!(req && req.query && req.query.fresh === '1') }));
  P.mark('world');
  await require('./selectedOn').map({ fresh: !!(req && req.query && req.query.fresh === '1') }); // eslint-disable-line global-require
  const b = newBoard(c.layout);
  b.world = w;
  // A test login (ZZTEST) also sees the test rows (the automated tests), like the Team page does.
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  b.testViewer = testViewer;
  b.clientDesk = c.clientDesk;
  b.scopeChip = SCOPE_CHIP[c.layout] || 'Me';
  if (c.layout === 'bde' && isBdeTl(user)) { b.title = 'BDE Team'; b.scopeChip = 'All clients'; b.about = 'All the BDE clients: who has work waiting, feedback to chase and open requirements.'; }
  if (c.layout === 'manager') { b.scopeChip = 'All departments'; b.title = 'Company overview'; b.about = 'Every department: requirements, candidates, team leads and what is late. You view and approve; the work is done by the teams.'; }
  b.department = c.dept ? MPH.parseMulti(c.dept).map((d) => (d === '__none__' ? 'No department' : d)).join(', ') : null;
  b.period = { from: c.period.from, to: c.period.to, key: c.period.key, word: c.word, prevWord: c.prevWord, noPrev: !!c.noPrev };
  b.periods = PERIODS.map((k) => ({ id: k, label: { today: 'Today', this_week: 'This week', this_month: 'This month' }[k] }));
  b.today = c.today;
  b.asOf = new Date(w.builtAt).toISOString();
  const inAts = (x) => c.screening || !x.pre;
  const all = w.rows.filter((x) => testViewer || !isTest(x.cand));
  const sel = all.filter((x) => rowMatches(x, c.f)); // filtered, every stage
  const base = all.filter((x) => x.live && inAts(x)); // role scope, live
  const rows = base.filter((x) => rowMatches(x, c.f)); // filtered, live
  const live = rows.filter((x) => x.na.dueStatus !== 'stale');
  b.filters = c.f;
  b.filterOptions = filterOptions(c, base, all);
  await require('./bdeSeats').labelBdeOptions(b.filterOptions.bde); // "Name · BDE MED"; the value stays as it is
  b.filtersHidden = HIDDEN_FILTERS[c.filterLayout || c.layout] || [];
  // the Agreement filter (utils/atsReqFilters.js) only for a login that may hear about agreements (utils/agreementPrivacy.js)
  b.agreementFilter = !require('./agreementPrivacy').blindTo(user); // eslint-disable-line global-require
  const reqs = w.reqs.filter((r) => reqMatches(w, r, c.f));
  const openJobs = reqs.filter(isLiveReq);
  const people = sel.filter((x) => !x.pre && !NOT_ACTIVE.includes(x.a.stage));
  const interviewsIn = (p) => sel.filter((x) => !x.pre && x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), p))
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const interviews = interviewsIn(c.period);
  const joined = sel.filter((x) => joinedSince(x, c.period.from, c.period.to, c.period.key === 'all'));
  const joinedPrev = sel.filter((x) => joinedSince(x, c.prev.from, c.prev.to)).length;
  const selected = rows.filter(({ a }) => SELECTED_NOT_JOINED.includes(a.stage));
  const everTracked = sel.some((x) => x.a.interviewAt);
  addSet(b, 'interviews', { kind: 'app', title: `Interviews ${c.word}`, ids: ids(interviews) });
  // DID NOT ATTEND (founder 2026-12-12, Team B: "33 kaadhu, inka ekkuva"): booked in these dates, the person did not come - not an interview
  // held, so not in the number, but said beside it so the team's own count (held + did not attend) can be read too
  const noShows = sel.filter((x) => !x.pre && x.a.interviewAt && x.a.interviewStatus === 'NO_SHOW' && inPeriod(msOf(x.a.interviewAt), c.period));
  addSet(b, 'interviews-noshow', { kind: 'app', title: `Did not attend the interview ${c.word}`, ids: ids(noShows) });
  addSet(b, 'open-jobs', { kind: 'req', title: 'Open requirements', ids: openJobs.map((r) => r.id) });
  // the Open requirements box with a date range picked: the open ones ADDED in the dates
  const openIn = c.period.key !== 'all' ? openJobs.filter((r) => inPeriod(msOf(r.createdAt), c.period)) : openJobs;
  if (openIn !== openJobs) addSet(b, 'open-jobs-in', { kind: 'req', title: `Open requirements added ${c.word}`, ids: openIn.map((r) => r.id) });
  addSet(b, 'people', { kind: 'app', title: 'Applications in process', ids: ids(people), extra: extraOf(people.filter((x) => x.na)) });
  // WILL JOIN (founder 2026-12-10: "dashboard lo, will joins card, adhi recruiter ledha tls enter chestharu"): the selected people who said
  // they will join - the nearest day first, those with no day last. Entered on this list or the Selected list (utils/willJoin.js).
  const wjExtra = (list, withDue = true) => new Map(list.map((x) => [x.a.id, { ...(withDue && x.na ? dueExtra(x.na) : {}), ...(WJ.canBe(x.a) ? { wj: true } : {}) }]));
  const mayJoin = selected.filter((x) => WJ.canBe(x.a));
  const wjDay = (x) => WJ.dayOf(x.a.joiningDate);
  const willJoin = mayJoin.filter((x) => WJ.isWillJoin(x.a, c.today)).sort((x, y) => String(wjDay(x) || '9999').localeCompare(String(wjDay(y) || '9999')));
  const wjSet = new Set(willJoin.map((x) => x.a.id));
  const wjNo = mayJoin.filter((x) => WJ.saidNo(x.a)); // said they are not interested to join (founder 2026-12-11)
  const wjNone = mayJoin.filter((x) => !wjSet.has(x.a.id) && !WJ.saidNo(x.a));
  const wjLink = (...links) => { const also = links.filter(([, n]) => n).map(([drill, , text]) => ({ drill, text })); return also.length ? { also } : {}; };
  const wjOn = ['will-join', willJoin.length, `${fmtN(willJoin.length)} will join →`];
  const wjOpen = ['will-join-none', wjNone.length, `${fmtN(wjNone.length)} selected, will join not entered →`];
  const wjNoLink = ['will-join-no', wjNo.length, `${fmtN(wjNo.length)} not interested to join →`];
  addSet(b, 'will-join', { kind: 'app', title: 'Will join', ids: ids(willJoin), extra: wjExtra(willJoin), ...wjLink(wjOpen, wjNoLink) });
  addSet(b, 'will-join-none', { kind: 'app', title: 'Selected — will join not entered', ids: ids(wjNone), extra: wjExtra(wjNone), ...wjLink(wjOn, wjNoLink) });
  addSet(b, 'will-join-no', { kind: 'app', title: 'Not interested to join', ids: ids(wjNo), extra: wjExtra(wjNo), ...wjLink(wjOn, wjOpen) });
  addSet(b, 'selected', { kind: 'app', title: 'Selected — not joined yet', ids: ids(selected), extra: wjExtra(selected) });
  // Joined in the period and left since (their record says Dropped): not in the Joined number, listed under Dropped; the card says how many and opens them.
  const leftOfJoined = sel.filter((x) => leftSince(x, c.period.from, c.period.to, c.period.key === 'all'));
  addSet(b, 'joined', {
    kind: 'app', title: `Joined ${c.word}`, ids: ids(joined), extra: joinExtraOf(joined),
    ...(leftOfJoined.length ? { stillWorking: joined.length, left: { n: leftOfJoined.length, drill: 'joined-left', text: `${fmtN(leftOfJoined.length)} left after joining (shown under Dropped)` } } : {}),
  });
  if (leftOfJoined.length) {
    const leftIds = new Set(leftOfJoined.map((x) => x.a.id));
    const leftRecs = (await droppedRecords()).filter((r) => leftIds.has(r.applicationId));
    recSetOf(b, w, 'joined-left', `Left after joining · joined ${c.word}`, leftRecs);
  }
  // Everyone marked Joined in this view, whatever the date: the tile says so under the number.
  const joinedEver = sel.filter(isJoined).length;
  // "New" / "added" never count a bulk import's own rows (they are not work): a row created on an import day (hundreds of NEW rows that
  // day - not a day of many updates), and a step that a sheet import wrote (its history says Imported).
  const importDays = NA.snapshot().importDays || new Set();
  const real = (v) => !importDays.has(NA.istDay(v));
  const realEv = (e) => !e.imp;
  const newJobs = (p) => reqs.filter((r) => inPeriod(msOf(r.createdAt), p) && real(r.createdAt)).length;
  const sheet = await sheetDays();
  c.sheet = sheet;
  const added = (p) => new Set(sel.filter((x) => addedIn(x, p, sheet)).map((x) => x.a.candidateId || x.a.id)).size;
  // SELECTED IN A PERIOD = the day the selection was decided (utils/selectedOn.js): the same day on the Interview Calendar, the months table
  // and every list
  const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
  const soIn = (x, p) => { const t = SO.get(x.a.id); return t != null && inPeriod(t, p); };
  const selectedIn = (p) => sel.filter((x) => soIn(x, p)).length;
  // THE PICKED PERIOD FIRST (founder 2026-12-03: "this month ani drop down vundhi ... asalu ee month lo anni selected ey levu"): with a date
  // range picked, these cards count that period and say the all-time total under the number; with All time they are as before
  const ranged = c.period.key !== 'all';
  const newJobList = reqs.filter((r) => inPeriod(msOf(r.createdAt), c.period) && real(r.createdAt));
  const addedList = onePer(sel.filter((x) => addedIn(x, c.period, sheet)), (x, o) => msOf(x.a.updatedAt) > msOf(o.a.updatedAt));
  const selectedList = sel.filter((x) => soIn(x, c.period));
  if (ranged) {
    addSet(b, 'open-jobs-new', { kind: 'req', title: `Requirements added ${c.word}`, ids: newJobList.map((r) => r.id) });
    addSet(b, 'people-added', { kind: 'app', title: `Added ${c.word}`, ids: ids(addedList), extra: extraOf(addedList.filter((x) => x.na)) });
    addSet(b, 'selected-in', { kind: 'app', title: `Selected ${c.word}`, ids: ids(selectedList), extra: wjExtra(selectedList) });
  }
  // REJECTED (founder 2026-12-07: "rejected card kuda vundali ... dashboard lo kuda vundali"): applications rejected in the dates picked - the
  // day of the move to Rejected (rejectedAt), a bulk import's old rejected rows left out - the same people as "Rejections — whose decision".
  const rejectedList = sel.filter((x) => rejectedIn(x, c.period));
  addSet(b, 'rejected-in', { kind: 'app', title: `Rejected ${c.word}`, ids: ids(rejectedList) });
  // the people among them rejected on two or more requirements (utils/rejectTimes.js) - the card says how many
  const rejRepeatIds = new Set(rejectedList.filter((x) => RT.peek(x.a.candidateId)).map((x) => x.a.candidateId));
  const rejRepeat = rejRepeatIds.size;
  // ...and their list (founder 2026-12-09: "multiple times reject ayia profiles"): every rejection of those people this login can see,
  // whatever its date, the most-rejected person first, each person's rows together
  if (rejRepeat) {
    const everRejected = (x) => x.a.stage === 'REJECTED' || (x.evs || []).some((v) => v.to === 'REJECTED');
    const rows = sel.filter((x) => rejRepeatIds.has(x.a.candidateId) && everRejected(x))
      .sort((p, q) => (RT.peek(q.a.candidateId).n - RT.peek(p.a.candidateId).n) || String(p.cand || "").localeCompare(String(q.cand || "")) || String(p.a.candidateId).localeCompare(String(q.a.candidateId)));
    addSet(b, 'rejected-repeat', { kind: 'app', title: `Rejected more than once (${fmtN(rejRepeat)} ${rejRepeat === 1 ? 'person' : 'people'})`, ids: ids(rows) });
  }
  const T = {
    ...(ranged ? {
      openJobs: (label = `Requirements added ${c.word}`) => tile('open-jobs', label, newJobList.length, 'range', { drill: 'open-jobs-new', sub: `${fmtN(openJobs.length)} open right now (all dates)`, zero: `No new requirements ${c.word}` }),
      people: (label = `Added ${c.word}`) => tile('people', label, addedList.length, 'range', { drill: 'people-added', sub: `${fmtN(people.length)} in process right now (all dates)`, zero: `Nobody added ${c.word}` }),
      selected: (label = `Selected ${c.word}`) => tile('selected', label, selectedList.length, 'range', { drill: 'selected-in', sub: `${fmtN(selected.length)} selected, not joined yet (all dates)`, zero: `Nobody selected ${c.word}` }),
    } : {}),
    openJobs0: (label = 'Open requirements') => tile('open-jobs', label, openJobs.length, 'now', { drill: 'open-jobs', sub: newJobs(c.period) ? `${fmtN(newJobs(c.period))} new ${c.word}` : null, zero: 'No open requirements' }) /* stock tile: NO delta (a count of new jobs is not comparable to the stock) */,
    people0: (label = 'In process') => tile('people', label, people.length, 'now', { drill: 'people', sub: added(c.period) ? `${fmtN(added(c.period))} added ${c.word}` : null, zero: 'Nobody in process' }),
    interviews: (label = `Interviews ${c.word}`) => tile('interviews', label, interviews.length, 'range', { drill: 'interviews', delta: delta(c, interviews.length, interviewsIn(c.prev).length), zero: everTracked ? 'No interviews scheduled' : 'Not tracked yet' }),
    willJoin: (label = 'Will join') => {
      const week = willJoin.filter((x) => { const d = wjDay(x); return d && d >= c.today && d <= dayPlus(c.today, 6); }).length;
      const passed = willJoin.filter((x) => { const d = wjDay(x); return d && d < c.today; }).length;
      const open = willJoin.filter((x) => !wjDay(x)).length;
      return tile('will-join', label, willJoin.length, 'now', {
        drill: 'will-join', zero: 'Nobody entered yet',
        sub: [week ? `${fmtN(week)} in 7 days` : null, passed ? `${fmtN(passed)} date passed` : null, open ? `${fmtN(open)} date not fixed` : null, wjNo.length ? `${fmtN(wjNo.length)} not interested` : null].filter(Boolean).join(' · ') || null,
        more: wjNone.length ? { drill: 'will-join-none', text: `${fmtN(wjNone.length)} selected${c.layout === 'bde' ? ", not entered yet" : ": enter will join"} →`, always: true, tone: 'blue' } : null,
      });
    },
    selected0: (label = 'Selected, not joined') => tile('selected', label, selected.length, 'now', { drill: 'selected', sub: selectedIn(c.period) ? `${fmtN(selectedIn(c.period))} selected ${c.word}` : null, zero: 'Nobody waiting to join' }),
    rejected: (label = `Rejected ${c.word}`) => tile('rejected', label, rejectedList.length, 'range', { drill: 'rejected-in', goodWhen: 'down', zero: `Nobody rejected ${c.word}`, more: rejRepeat ? { drill: 'rejected-repeat', text: `${fmtN(rejRepeat)} of them rejected more than once →` } : null }),
    joined: (label = `Joined ${c.word}`) => tile('joined', label, joined.length, 'range', {
      drill: 'joined', delta: delta(c, joined.length, joinedPrev),
      ...(leftOfJoined.length ? { stillWorking: joined.length, left: { n: leftOfJoined.length, drill: 'joined-left', text: `${fmtN(leftOfJoined.length)} left after joining (shown under Dropped)` } } : {}),
      sub: c.period.key !== 'all' && joinedEver ? `${fmtN(joinedEver)} joined in total` : null,
      zero: c.period.key !== 'all' && joinedEver ? `None ${c.word} · ${fmtN(joinedEver)} in total` : `No joinings ${c.word}`,
    }),
  };
  if (!ranged) { T.openJobs = T.openJobs0; T.people = T.people0; T.selected = T.selected0; }

  // Shared problem sets.
  const jobsNoRecruiter = openJobs.filter((r) => !recruiterOf(r));
  const newUnassigned = jobsNoRecruiter.filter((r) => !isBacklogJob(r));
  addSet(b, 'new-unassigned', { kind: 'req', title: 'New requirements without a recruiter (last 30 days)', ids: newUnassigned.map((r) => r.id) });
  const clientDecision = live.filter((x) => CLIENT_DECISION.includes(x.a.stage) && !x.internal);
  addSet(b, 'client-feedback', { kind: 'app', title: 'Client has not replied', ids: ids(clientDecision), extra: extraOf(clientDecision) });
  const overdueRows = live.filter((x) => x.na.dueStatus === 'overdue');
  addSet(b, 'overdue', { kind: 'app', title: 'Late', ids: ids(overdueRows), extra: extraOf(overdueRows) });
  const reviewWaiting = live.filter(({ a }) => [...REVIEW_STAGES, 'TL_REVIEW'].includes(a.stage));
  addSet(b, 'review-waiting', { kind: 'app', title: 'Waiting for a review (recruiter / team lead)', ids: ids(reviewWaiting), extra: extraOf(reviewWaiting) });
  P.mark('common');

  // Sent to the client in a period: a step move INTO "Sent to client" or later
  // (not a bulk import's own rows) — the v3 Department overview "Submitted".
  const submittedIn = (x, p) => !x.pre && x.evs.some((e) => CLIENT_CHAIN.includes(e.to) && !(e.from && CLIENT_CHAIN.includes(e.from)) && inPeriod(e.at, p) && realEv(e));
  addSet(b, 'sent-in', { kind: 'app', title: `Sent to client ${c.word}`, ids: ids(sel.filter((x) => submittedIn(x, c.period))) }); // the one-place line
  const k = {
    P, w, all, sel, base, rows, live, reqs, openJobs, openIn, people, interviews, selected, inAts, T,
    jobsNoRecruiter, newUnassigned, clientDecision, overdueRows, reviewWaiting, submittedIn,
  };
  // Team leads / Open jobs / one job read this request's filters + rows (never sent).
  b.kx = { c, k };
  cleanupSets(c, b, k);
  // The department chooser on top (shown when the login has 2+ departments).
  b.deptChoices = deptChoices(c, k);
  // While the new page is being built, the old one stays the default (?v3=1 opts in).
  // Q2 (user, 2026-10-09): the Manager's default page IS the company overview
  // (the v3 layout, every department); ?v3=0 gives the older lead page.
  const askV3 = req && req.query && req.query.v3;
  if (V3.includes(c.layout) && (c.layout === 'manager' ? askV3 !== '0' : (V3_DEFAULT ? askV3 !== '0' : askV3 === '1'))) await v3Home(c, b, k);
  // THE BDE TL GETS THE SUPER ADMIN'S PAGE (founder 2026-11-11: "super admin ats dashboard idhi... same ilaagey, bde tl ki
  // kanipinchali"): the same cards, Needs attention, top requirements, departments, team leads, drops and joinings - over what
  // she may see (every client's jobs; candidates from BDE review on). Money only when her login has Accounts money.
  else if (COMPANY.includes(c.layout) || (c.layout === 'bde' && isBdeTl(user))) await companyHome(c, b, k);
  else if (c.layout === 'manager' || c.layout === 'asstmanager' || c.layout === 'stl' || c.layout === 'tl') await leadHome(c, b, k);
  else if (c.layout === 'bde') await bdeHome(c, b, k);
  else if (c.layout === 'hr') await hrHome(c, b, k);
  else await recruiterHome(c, b, k);
  P.mark('layout');
  // Drops & replacements: right under Needs attention (or the first box), on every page but HR's internal hiring
  // + the month-by-month box under it. A department TL: their department's; the BDE TL and the admins: every department.
  if (c.layout !== 'hr' && Array.isArray(b.widgets)) {
    try {
      const rs = await resultsScope(c, k);
      const w = rs.w || b.world;
      const recs = await droppedRecords();
      const dw = await dropsWidget(c, b, k, rs.rows, w, recs, rs.word);
      const mw = monthsWidget(c, b, rs.rows, w, recs, rs.word);
      let pw = null;
      try { pw = await pictureWidget(c, b, k, rs.rows, w, rs.word); } catch (err) { console.error('[atsHome] picture widget failed:', err.message); } // eslint-disable-line no-console
      const add = [dw, mw].filter(Boolean);
      try { b.widgets.push(await profilesWidget(c, b, rs.rows, w, rs.word)); } catch (err) { console.error('[atsHome] profiles widget failed:', err.message); } // eslint-disable-line no-console
      if (pw) b.widgets.push(pw);
      if (add.length) {
        const at = b.widgets.findIndex((x) => x && (x.id === 'attention' || x.type === 'missed'));
        const kp = b.widgets.findIndex((x) => x && x.type === 'kpis');
        b.widgets.splice(at >= 0 ? at + 1 : (kp >= 0 ? kp + 1 : 0), 0, ...add);
      }
    } catch (err) { console.error('[atsHome] drops widgets failed:', err.message); } // eslint-disable-line no-console
  }
  // THE ONE LINE ON TOP (founder 2026-12-11, Sir: no cards, "okate daggara mottham"): the same numbers as the cards, in the order of the work; each
  // opens its list right under the line (components/dashboard/OnePlace.jsx). A number on a card of this login is that card's own.
  {
    const cardOf = new Map([...(b.top || []), ...(b.widgets || []).filter((x) => x && x.type === 'kpis').flatMap((x) => x.tiles || [])].filter((t) => t && t.drill).map((t) => [t.drill, t]));
    const mine = ['recruiter', 'tl', 'stl'].includes(c.layout) && b.sets.has('my-joins');
    const when = ranged ? ` ${c.word}` : '';
    k.sheet = sheet;
    // the Open requirements card keeps its number as of today and, with dates picked, adds how many were added and closed in them; if the
    // audit read fails the card simply shows no such line
    k.reqMoves = null;
    if (ranged) {
      try {
        const addedIds = new Set(w.reqs.filter((r) => inPeriod(msOf(r.createdAt), c.period) && real(r.createdAt)).map((r) => r.id));
        k.reqMoves = { word: c.word, added: addedIds, closed: await closedIdsIn(c.period) };
      } catch (err) { console.error('[atsHome] requirement moves failed:', err.message); } // eslint-disable-line no-console
    }
    const dn = await DEPT.sets(DEPT_H, c, b, k);
    b.depts = DEPT.cards(DEPT_H, c, b, k, b.deptChoices, mine);
    b.flow = [
      ['clients', 'Clients', 'dp-clients'],
      ['req', 'Open requirements', 'open-jobs'],
      ['cand', ranged ? `Candidates added${when}` : 'Candidates', ranged ? (c.layout === 'recruiter' && b.sets.has('added-range') ? 'added-range' : 'people-added') : 'dp-cand'],
      ['proc', 'In process now', 'people'],
      ['sent', `Sent to client${when}`, c.layout === 'recruiter' && b.sets.has('sent-range') ? 'sent-range' : 'sent-in'],
      ['iv', `Interviews${when}`, 'interviews'],
      ['sel', ranged ? `Selected${when}` : 'Selected, not joined', ranged ? 'selected-in' : 'selected'],
      ['will', 'Will join', 'will-join'],
      ['join', `Joined${when}`, mine ? 'my-joins' : 'joined'],
      ['drop', `Dropped${when}`, 'dp-drop'],
      ['rej', `Rejected${when}`, 'rejected-in'],
    ].map(([key, label, drill]) => {
      const set = b.sets.get(drill);
      const card = cardOf.get(drill);
      const ns = key === 'iv' ? ((b.sets.get('interviews-noshow') || {}).ids || []).length : 0;
      return { key, label, drill, value: key === 'cand' && drill === 'dp-cand' ? dn.cand : key === 'clients' ? dn.clients : card ? card.value : ((set && set.ids) || []).length, ...(ns ? { also: { n: ns, word: 'did not attend', drill: 'interviews-noshow' } } : {}) };
    });
    // EDUCATION = TEAM A + TEAM B (founder 2026-12-12: "interviews count, selected count tally avtledhu" - Education 73 interviews, Team A 38 +
    // Team B 33): on a department page with teams, each step number says how the teams make it up, and each part opens its own list
    if (c.f.department && !c.f.eduTeam && k.all.some((x) => x.isEdu && x.eduTeam)) {
      const teamOf = new Map(k.all.map((x) => [x.a.id, x.eduTeam || null]));
      const WORD = { A: 'Team A', B: 'Team B', none: 'no team' };
      b.flow.forEach((it) => {
        if (['clients', 'req', 'cand'].includes(it.key)) return; // the cards above already split these
        const set = b.sets.get(it.drill);
        if (!set || set.kind !== 'app' || !set.ids || set.ids.length !== it.value || !it.value) return;
        const parts = { A: [], B: [], none: [] };
        set.ids.forEach((id) => { const t = teamOf.get(id); parts[t === 'A' || t === 'B' ? t : 'none'].push(id); });
        if (!parts.A.length && !parts.B.length) return;
        it.split = Object.entries(parts).filter(([, ids]) => ids.length).map(([t, ids]) => {
          const id = addSet(b, `${it.drill}~team${t}`, { ...set, ids, title: `${set.title || it.label}: ${WORD[t]} (${ids.length})` });
          return { team: t, word: WORD[t], n: ids.length, drill: id };
        });
      });
    }
  }
  // The follow-ups line: "N candidates not followed up yet" (the role views;
  // the v3 page keeps to its fixed layout — max 6 cards).
  if (!b.v3) {
    try {
      const nf = await notFollowed(c, b, sel);
      b.extras.unshift({ id: 'not-followed', label: nf ? 'candidates not followed up yet' : 'Everyone is followed up', value: nf, drill: nf ? 'not-followed' : null, tone: nf ? 'blue' : 'green' });
    } catch (err) {
      console.error('[atsHome] not-followed line failed:', err.message); // eslint-disable-line no-console
    }
  }
  // The ? on every card: what the number means, in plain words.
  (b.top || []).forEach((t) => { if (!t.help && TILE_HELP[t.id]) t.help = TILE_HELP[t.id]; });
  b.main = b.v3 ? b.main : mainButton(c, b);
  P.mark('followups');
  P.done(c.layout);
  return b;
}

// Needs attention: ranked by impact (red — late — first, then the biggest),
// top 5 only. Normal lines are blue; only urgent work is red.
function topLines(lines, max = 5) {
  const live = lines.filter((l) => l.count > 0).sort((x, y) => ((y.tone === 'red') - (x.tone === 'red')) || y.count - x.count);
  return { lines: live.slice(0, max), more: Math.max(0, live.length - max) };
}

// THE ONE BIG BUTTON (spec §3): what to open first, by role.
function mainButton(c, b) {
  const L = c.layout;
  const att = (b.widgets || []).find((x) => x.type === 'lines' || x.type === 'review');
  if (L === 'recruiter') {
    const t = (b.widgets || []).find((x) => x.type === 'tasks');
    const r = t && t.rows[0];
    return r ? { label: 'Do this now', to: `/candidates/${r.candidateId}` } : null;
  }
  if (L === 'tl' && att && att.type === 'review' && att.total) return { label: 'Check now', drill: att.drill };
  if (['tl', 'stl', 'asstmanager'].includes(L)) {
    const team = (b.widgets || []).find((x) => x.type === 'people');
    const p = team && (team.rows.find((r) => r.overdue) || team.rows.find((r) => r.pending));
    if (p) return { label: L === 'tl' ? 'Open team tasks' : L === 'stl' ? 'Open section' : 'Open team', drill: p.overdue ? p.drills.overdue : p.drills.pending };
  }
  if (L === 'manager') {
    const d = (b.widgets || []).find((x) => x.type === 'depts');
    const slow = d && d.rows.filter((r) => r.late > 0).sort((x, y) => y.late - x.late)[0];
    if (slow) return { label: 'Open slow department', drill: slow.drills.late };
  }
  const first = att && att.type === 'lines' ? att.lines[0] : null;
  if (!first || !first.drill) return null;
  const label = {
    superadmin: 'Open the biggest problem', admin: 'Open the biggest problem', manager: 'Open the biggest problem',
    asstmanager: 'Open team', stl: 'Open section', tl: 'Open team tasks', bde: 'Follow up', hr: 'Review now',
  }[L] || 'Open';
  return { label, drill: first.drill };
}
const kpis = (list) => ({ id: 'kpis', type: 'kpis', size: 'full', tiles: list });

// ---- SIMPLER DASHBOARD (user, 2026-10-05: "simplify the dashboard even more … when a
// department is selected, ONLY that department must open") -----------------------------
// First screen = greeting with the real pending numbers · max 5 cards · Needs
// attention (top 5) · Team snapshot (top 5) · Departments (All view only, and
// only when the login has 2+ departments). Everything else is marked `more`
// and sits in the collapsed "More" section (components/dashboard/AtsHome.jsx).
const moreOf = (list) => list.filter(Boolean).map((x) => ({ ...x, more: true }));
// The Departments table only in the "All departments" view (a picked
// department's numbers are the cards themselves).
function deptsWidget(c, b, k) {
  if (c.f.department) return null;
  const d = departmentsTable(c, b, k);
  return d.rows.length > 1 ? d : null;
}
// ---- Candidates by department and step (founder 2026-11-28: "super admin ki, developer ki, ey dept lo candidates ey stage lo vunnaro,
// clear ga visible avvali ... filters pettukunna, drop down, dates filter pettukunna, rejected, joined, interview completed ilaa stage lo
// ey dept valla candidates ekkada vunnaru ani clear ga telsukuneyy laaga vundali") -----------------------------------------------------
// One row per department, one column per step, every number opens the list. It follows the page's filters (department, client, BDE ...)
// and its dates: with dates picked, a person counts when they REACHED their present step in those dates (Joined: the joining date, as
// everywhere); "Any time" counts everyone where they are now. Job Portal responses not yet sent to the ATS are left out, as on the cards.
const DS_STEPS = [
  // whose desk a person is on, in the founder's words (2026-11-30: "with TL, with BDE, with client, with BDE TL")
  ['new', 'New', ['NEW']],
  ['ai', 'AI interview', ['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED']],
  ['rec', 'With recruiter', ['RECRUITER_REVIEW', 'RECRUITER_APPROVED']],
  ['tl', 'With TL', ['TL_REVIEW']],
  ['bde', 'With BDE', ['WITH_BDE']],
  ['bdetl', 'With BDE TL', ['BDE_APPROVED']],
  ['sent', 'With client', ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW']],
  ['short', 'Client shortlisted', ['CLIENT_SHORTLISTED']],
  ['ivb', 'Interview booked', ['INTERVIEW_SCHEDULED']],
  ['ivd', 'Interview done', ['INTERVIEW_COMPLETED']],
  ['sel', 'Selected', ['SELECTED']],
  ['offer', 'Offer', ['OFFER', 'OFFER_ACCEPTED']],
  ['joined', 'Joined', ['JOINED', 'HIRED']],
  ['dropped', 'Dropped', []],
  ['rejected', 'Rejected', ['REJECTED']],
  ['hold', 'Hold', ['HOLD']],
];
const DS_OF = new Map(DS_STEPS.flatMap(([key, , codes]) => codes.map((code) => [code, key])));
// whose work a candidate is (utils/workDept.js, founder 2026-12-03): a Medical job worked from an MFG seat is Non IT Medical - the same department
// the Department filter and every list already show
const deptOfRow = (x) => (x.wdept !== undefined && x.wdept !== null ? x.wdept : (x.a.requirement && x.a.requirement.department)) || '';
async function deptStagesWidget(c, b, k) {
  const { sel } = k;
  const anyTime = c.period.key === 'all';
  // DROPPED = THE DAY THEY LEFT (founder 2026-12-08: "ee month lo endhuku chupisthundhi" - Dr. Praneeth left 15 Apr and Dr. Sandip 3 Oct, both
  // recorded as dropped on 4 Dec and counted in December): the drop day on the Joining & Drop record, the same day the Drops cards use. A drop
  // with no day recorded counts under "Any time" only. Someone with no Joining & Drop record keeps the day the step changed.
  const dropRecs = anyTime ? new Map() : new Map((await droppedRecords()).map((r) => [r.applicationId, r]));
  const p = c.period;
  const droppedIn = (x) => {
    const r = dropRecs.get(x.a.id);
    if (!r) return inPeriod(reachedAt(x), p);
    const d = r.droppedOn ? String(r.droppedOn).slice(0, 10) : null;
    return !!d && d >= p.from && d <= p.to;
  };
  // The day a person reached the step they are at now: the latest move into it, else (no history) the day they were added.
  // A BULK IMPORT IS NOT "THIS MONTH" (founder 2026-12-08: "this month ani drop down pettinappudu this month dhey raavali" - HR showed 2,487
  // New and Education 696 With recruiter for this month): a step a sheet import wrote (its history says Imported), or a row with no history
  // created on an import day, has no "reached" day (0), so it counts under "Any time" only - the same rule as the "Added" and "Rejected" cards.
  // Rejected with no history: the day it was last changed, as the Rejected card reads it (reachedStepAt)
  const reachedAt = reachedStepAt;
  const SO = require('./selectedOn').peek(); // eslint-disable-line global-require
  const t = new Map();
  const row = (d) => {
    const key = d || '';
    if (!t.has(key)) t.set(key, { department: key || null, ...Object.fromEntries(DS_STEPS.map(([s]) => [s, []])) });
    return t.get(key);
  };
  sel.forEach((x) => {
    if (x.pre && !c.screening) return;
    const dep = deptOfRow(x);
    if (isTest(dep)) return;
    let step = DS_OF.get(x.a.stage);
    if (!step) return;
    if (step === 'joined') {
      if (V.leftAfterJoining(x.a)) {
        step = 'dropped';
        if (!anyTime && !droppedIn(x)) return;
      } else if (!joinedSince(x, c.period.from, c.period.to, anyTime)) return;
    } else if (step === 'sel') {
      // SELECTED = THE DAY IT WAS DECIDED (utils/selectedOn.js), the day the "Selected" card counts: a Selected typed in weeks after the
      // interview, or written by a sheet import, counts on the interview day
      if (!anyTime) { const t = SO.get(x.a.id); if (t == null || !inPeriod(t, c.period)) return; }
    } else if (!anyTime && !inPeriod(reachedAt(x), c.period)) return;
    row(dep)[step].push(x.a.id);
  });
  // EVERY DEPARTMENT IS A ROW (founder 2026-12-07: "where is non it medical ???"): a department with requirements in this view shows even when
  // none of its people moved in the dates picked - its row reads 0, it does not vanish.
  (k.reqs || []).forEach((r) => { if (r.department && !isTest(r.department)) row(r.department); });
  const kept = [...t.values()].sort((x, y) => (!x.department) - (!y.department) || String(x.department).localeCompare(String(y.department)));
  if (!kept.length) return null;
  const rows = kept.map((r, i) => {
    const name = r.department || 'No department';
    const drills = {};
    const counts = {};
    let total = [];
    DS_STEPS.forEach(([s, label]) => {
      counts[s] = r[s].length;
      total = total.concat(r[s]);
      if (r[s].length) drills[s] = addSet(b, `ds-${i}-${s}`, { kind: 'app', title: `${name} — ${label}`, ids: r[s] });
    });
    counts.total = total.length;
    if (total.length) drills.total = addSet(b, `ds-${i}-total`, { kind: 'app', title: `${name} — every step`, ids: total });
    return { department: r.department, ...counts, drills };
  });
  const totals = {};
  const totalDrills = {};
  let everyone = [];
  DS_STEPS.forEach(([s, label]) => {
    const idList = kept.flatMap((r) => r[s]);
    totals[s] = idList.length;
    everyone = everyone.concat(idList);
    if (idList.length) totalDrills[s] = addSet(b, `ds-all-${s}`, { kind: 'app', title: `All departments — ${label}`, ids: idList });
  });
  totals.total = everyone.length;
  if (everyone.length) totalDrills.total = addSet(b, 'ds-all-total', { kind: 'app', title: 'All departments — every step', ids: everyone });
  return {
    id: 'dept-stages', type: 'deptStages', size: 'full', title: 'Candidates by department and step',
    basis: anyTime ? 'where everyone is now' : `where people are now · reached that step ${c.word} (bulk imports and automatic moves left out; Selected = the day it was decided, as on the Selected card; the interview columns hold only people still at that step, the Interviews card counts every interview held)`,
    word: c.word, anyTime,
    steps: DS_STEPS.map(([key, label]) => ({ key, label })), rows, totals, totalDrills,
  };
}
const TILE_HELP = {
  'open-jobs': 'Requirements open now that still need people.',
  rejected: 'Applications moved to Rejected in the dates you picked (the day of the move). Old rows brought in by a bulk import are left out.',
  people: 'Applications still moving: not rejected, on hold or joined. The same as "Active" on Candidates & Pipeline (a person on two requirements counts twice).',
  interviews: 'Client interviews in the dates you picked.',
  selected: 'People selected or given an offer who have not joined yet.',
  'will-join': 'Selected people who said they will join, with the day they said. The recruiter or the team lead enters it here.',
  joined: 'People whose joining date is in the dates you picked. The department table also shows everyone marked Joined, whatever the date.',
  'my-review': 'People waiting for a team lead check.',
  overdue: 'Work that is past its due date.',
  clients: 'The clients you look after.',
  submitted: 'People sent to your clients who are still in process.',
  'client-feedback': 'People sent to the client with no reply yet (the client has not answered).',
  feedback: 'Interview done, no feedback: the interview has happened and nobody has recorded the feedback yet. Old imported rows with no recent activity are not counted here; Candidates & Pipeline shows every one.',
  'feedback-7': 'Interviews done more than 7 days ago with no feedback recorded: the late part of "Interview done, no feedback".',
  positions: 'Open requirements inside TeamLink.',
  'to-review': 'People waiting for your check.',
  'iv-internal': 'Interviews for TeamLink requirements today.',
  offers: 'Offers made, waiting for a yes.',
  joining: 'Said yes, waiting for the joining day.',
};
// The sections shown directly under the first screen (user feedback 2026-10-05):
// Today · What's happening (All view) · Team leads · Open jobs. The Team leads
// and Open jobs rows load on their own (homeList "__tls" / "__jobs").
function sectionsOf(c, b, k, dep, { today = true } = {}) {
  return [
    today ? todayWidget(c, b, k) : null,
    dep,
    { id: 'tls', type: 'tls', size: 'full', title: c.layout === 'tl' ? 'My team' : (b.department ? `Team leads in ${b.department}` : 'Team leads'), word: c.word },
    (() => {
      const inP = k.openIn && k.openIn !== k.openJobs ? k.openIn : null;
      const title = `${b.department ? `Open requirements in ${b.department}` : 'Open requirements'}${inP ? ` added ${c.word}` : ''}`;
      return { id: 'openjobs', type: 'openjobs', size: 'full', title, total: (inP || k.openJobs).length, drill: inP ? 'open-jobs-in' : 'open-jobs', allTotal: k.openJobs.length, steps: STEP5 };
    })(),
  ].filter(Boolean);
}
// The greeting's numbers ("12 late, 30 client feedback pending"), each opening its list.
function greetingOf(items) {
  return { items: items.filter((x) => x && x.value > 0).map((x) => ({ ...x })), any: items.some((x) => x && x.value > 0) };
}
// A WORKING LOGIN'S LINE (recruiter, BDE): "N tasks, M late". Each number opens exactly its own rows, as the team lead's numbers do
// (user 2026-12-23: the line was plain text for them). `mine` = the live rows that need this login's action.
function myTaskGreeting(b, mine) {
  const today = mine.filter((x) => ['overdue', 'due_today'].includes(x.na.dueStatus));
  const late = today.filter((x) => x.na.dueStatus === 'overdue');
  addSet(b, 'my-today', { kind: 'app', title: 'My tasks - late or due today', ids: ids(today), extra: extraOf(today) });
  addSet(b, 'my-late', { kind: 'app', title: 'Late', ids: ids(late), extra: extraOf(late) });
  b.greeting = greetingOf([
    { id: 'tasks', label: today.length === 1 ? 'task' : 'tasks', value: today.length, drill: 'my-today', tone: 'amber' },
    { id: 'late', label: 'late', value: late.length, drill: 'my-late', tone: 'red' },
  ]);
}
// The department chooser: the departments in the login's area, with how many
// people are in process there (= the "In process" card once it is picked), or
// the open jobs when nobody is in process yet. Cascades with the other filters.
function deptChoices(c, k) {
  const m = new Map();
  const add = (d0, key) => {
    const d = d0; // (the Non IT desk's Medical jobs are left out by ctx __noMed, 2026-12-12)
    const v = d || '__none__';
    if (isTest(v)) return;
    const e = m.get(v) || { value: v, label: d || 'No department', count: 0, jobs: 0, every: 0, ...(c.f.__noInt && /^hr$/i.test(v) ? { apart: true } : {}) };
    e[key] += 1;
    m.set(v, e);
  };
  k.all.forEach((x) => {
    if (x.pre || NOT_ACTIVE.includes(x.a.stage) || !rowMatches(x, c.f, ['department'])) return;
    add(deptOfRow(x), 'count');
  });
  k.w.reqs.forEach((r) => { if (isLiveReq(r) && reqMatches(k.w, r, c.f, ['department'])) add(r.department, 'jobs'); });
  // a department with only finished work (rejected, joined, a closed requirement) is still listed (2026-12-10)
  k.all.forEach((x) => { if (rowMatches(x, c.f, ['department'])) add(deptOfRow(x), 'every'); });
  const out = [...m.values()].sort((x, y) => (x.value === '__none__') - (y.value === '__none__') || y.count - x.count || y.jobs - x.jobs || String(x.label).localeCompare(String(y.label)));
  MPH.parseMulti(c.dept || c.f.department).forEach((pd) => { if (!m.has(pd)) out.push({ value: pd, label: pd === '__none__' ? 'No department' : pd, count: 0, jobs: 0 }); });
  return out;
}

// Needs attention (top 5) — Super Admin / Admin / Manager / Asst Manager / STL.
async function attentionWidget(c, b, k, { unsigned: withUnsigned = true } = {}) {
  const { live } = k;
  // A DATE RANGE PICKED: only what falls in it - late work that fell DUE in the dates, late feedback for interviews held in them, joinings
  // dated in them, client replies awaited for profiles SENT in them, requirements added and agreements signed in them. All time: everything.
  const ranged = rangedOf(c);
  const P = c.period;
  const sentAt = (x) => { const e = [...(x.evs || [])].reverse().find((v) => CLIENT_DECISION.includes(v.to)); return e ? e.at : msOf(x.a.createdAt); };
  const createdIn = (r) => inPeriod(msOf(r.createdAt), P);
  const overdueRows = ranged ? k.overdueRows.filter((x) => dayIn(x.na.dueAt, P) && notImported(x)) : k.overdueRows;
  const clientDecision = ranged ? k.clientDecision.filter((x) => inPeriod(sentAt(x), P)) : k.clientDecision;
  const newUnassigned = ranged ? k.newUnassigned.filter(createdIn) : k.newUnassigned;
  const openJobs = ranged ? k.openJobs.filter(createdIn) : k.openJobs;
  if (ranged) {
    addSet(b, 'overdue-in', { kind: 'app', title: `Late - fell due ${c.word}`, ids: ids(overdueRows), extra: extraOf(overdueRows) });
    addSet(b, 'client-feedback-in', { kind: 'app', title: `Sent to the client ${c.word}, no reply yet`, ids: ids(clientDecision), extra: extraOf(clientDecision) });
    addSet(b, 'new-unassigned-in', { kind: 'req', title: `Requirements added ${c.word} without a recruiter`, ids: newUnassigned.map((r) => r.id) });
  }
  b.attIn = { ranged, overdue: overdueRows.length, decision: clientDecision.length };
  const fb7 = live.filter(({ a, na, internal }) => (NA.isClientFeedbackPending(a) || (internal && a.stage === 'INTERVIEW_COMPLETED'))
    && (NA.feedbackWait(a, na, c.today).daysWaiting || 0) > 7 && (!ranged || (a.interviewAt && inPeriod(msOf(a.interviewAt), P))));
  addSet(b, 'feedback-7', { kind: 'app', title: 'Interview feedback late (7+ days)', ids: ids(fb7), extra: new Map(fb7.map((x) => [x.a.id, { note: `Waiting ${NA.feedbackWait(x.a, x.na, c.today).daysWaiting} days`, tone: 'red', dueKey: x.na.dueStatus }])) });
  const joinStuck = live.filter(({ a, na }) => SELECTED_NOT_JOINED.includes(a.stage) && na.dueStatus === 'overdue' && (!ranged || dayIn(typedDay(a.joiningDate) || na.dueAt, P)));
  addSet(b, 'joining-stuck', { kind: 'app', title: 'Waiting to join — past the date', ids: ids(joinStuck), extra: extraOf(joinStuck) });
  let unsigned = [];
  if (withUnsigned) {
    const clientIds = [...new Set(openJobs.filter((r) => !r.internal && r.clientId).map((r) => r.clientId))];
    const clients = clientIds.length ? await chunked(clientIds, (part) => prisma.client.findMany({ where: and(clientWhere(c.user), { id: { in: part } }), select: { id: true, name: true, agreementStatus: true, bdeOwner: true, status: true } })) : [];
    unsigned = clients.filter((x) => !V.agreementIsSigned(x.agreementStatus) && (x.status || 'Active') === 'Active' && !isTest(x.name));
    const jobsPer = new Map();
    openJobs.forEach((r) => { if (r.clientId) jobsPer.set(r.clientId, (jobsPer.get(r.clientId) || 0) + 1); });
    addSet(b, 'unsigned', { kind: 'client', title: 'Clients with open requirements and no signed agreement', rows: unsigned.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus), owner: x.bdeOwner, openJobs: jobsPer.get(x.id) || 0 })).sort((x, y) => y.openJobs - x.openJobs) });
    // 2026-10-05 (user): the client signed — TeamLink still has to sign & stamp
    // and make it Active.
    const waitingActive = (await prisma.client.findMany({ where: and(clientWhere(c.user), { agreementStatus: 'SIGNED' }), select: { id: true, name: true, agreementStatus: true, bdeOwner: true, status: true, agreementSignedAt: true } }))
      .filter((x) => !isTest(x.name) && (x.status || 'Active') !== 'Archived' && (!ranged || (x.agreementSignedAt && inPeriod(msOf(x.agreementSignedAt), P))));
    b.signedWaiting = waitingActive.length;
    addSet(b, 'signed-waiting', { kind: 'client', title: 'Signed agreements waiting to be made Active', rows: waitingActive.map((x) => ({ id: x.id, name: x.name, agreement: `Signed ${x.agreementSignedAt ? new Date(x.agreementSignedAt).toISOString().slice(0, 10) : ''} — waiting`, owner: x.bdeOwner, openJobs: jobsPer.get(x.id) || 0 })) });
  }
  const lines = topLines([
    line('overdue', 'Late', overdueRows.length, { sub: ranged ? `fell due ${c.word}` : 'past the due date', button: 'Open', drill: ranged ? 'overdue-in' : 'overdue', tone: 'red' }),
    line('feedback-7', 'Feedback late (7+ days)', fb7.length, { button: 'Chase', drill: 'feedback-7', tone: 'blue' }),
    line('joining-stuck', 'Waiting to join — past the date', joinStuck.length, { button: 'Confirm', drill: 'joining-stuck', tone: 'blue' }),
    line('client-feedback', 'Client has not replied', clientDecision.length, { ...(ranged ? { sub: `sent ${c.word}` } : {}), button: 'Chase', drill: ranged ? 'client-feedback-in' : 'client-feedback', tone: 'blue' }),
    line('new-unassigned', 'New requirements without a recruiter', newUnassigned.length, { sub: ranged ? `added ${c.word}` : 'opened in the last 30 days', button: 'Assign', drill: ranged ? 'new-unassigned-in' : 'new-unassigned', tone: 'blue' }),
    withUnsigned ? line('unsigned', 'Clients with unsigned agreement', unsigned.length, { button: 'Review', drill: 'unsigned', tone: 'blue' }) : null,
    withUnsigned ? line('signed-waiting', 'Signed agreements waiting to be made Active', b.signedWaiting || 0, { button: 'Make active', drill: 'signed-waiting', tone: 'red' }) : null,
  ].filter(Boolean));
  return { id: 'attention', type: 'lines', size: 'half', title: 'Needs attention', ...lines, empty: 'Nothing needs attention. All caught up 🎉' };
}

// CLIENT HAS NOT REPLIED, for the picked period: sent to the client in the period and still without a reply; the all-time total under it.
// All time: every one waiting, as before.
function clientWaitTile(c, b, clientDecision) {
  if (c.period.key === 'all') return tile('client-feedback', 'Client has not replied', clientDecision.length, 'now', { drill: 'client-feedback', zero: 'Every client has replied' });
  const sentAt = (x) => { const e = [...(x.evs || [])].reverse().find((v) => CLIENT_DECISION.includes(v.to)); return e ? e.at : msOf(x.a.createdAt); };
  const inP = clientDecision.filter((x) => inPeriod(sentAt(x), c.period));
  addSet(b, 'client-feedback-in', { kind: 'app', title: `Sent to the client ${c.word}, no reply yet`, ids: ids(inP), extra: extraOf(inP.filter((x) => x.na)) });
  return tile('client-feedback', `Sent ${c.word}, no reply`, inP.length, 'range', { drill: 'client-feedback-in', sub: `${fmtN(clientDecision.length)} waiting in all (all dates)`, zero: `Nothing sent ${c.word} is waiting` });
}

// ---- Super Admin / Admin ---------------------------------------------------------------
async function companyHome(c, b, k) {
  const { T, clientDecision, overdueRows } = k;
  b.top = [T.openJobs(), T.people(), T.interviews(), clientWaitTile(c, b, clientDecision), T.selected(), T.willJoin(), T.joined(), T.rejected()];
  b.greeting = greetingOf([
    { id: 'late', label: 'late', value: overdueRows.length, drill: 'overdue', tone: 'red' },
    { id: 'client-feedback', label: 'waiting for a client reply', value: clientDecision.length, drill: 'client-feedback', tone: 'amber' },
  ]);
  b.moreExtras = true;
  const att = await attentionWidget(c, b, k);
  if (b.attIn && b.attIn.ranged) {
    b.greeting = greetingOf([
      { id: 'late', label: `late (fell due ${c.word})`, value: b.attIn.overdue, drill: 'overdue-in', tone: 'red' },
      { id: 'client-feedback', label: `waiting for a client reply (sent ${c.word})`, value: b.attIn.decision, drill: 'client-feedback-in', tone: 'amber' },
    ]);
  }
  const team = { ...teamSnapshot(c, b, k), size: 'half' };
  const dep = deptsWidget(c, b, k);
  const happening = sectionsOf(c, b, k, dep);
  if (c.layout === 'superadmin' || isBdeTl(c.user)) {
    const money = await memoPanel('money', c, b, moneyPanel);
    b.widgets = [
      kpis(b.top), att, team, ...happening, await deptStagesWidget(c, b, k), ...opsWidgets(c, b, k),
      ...moreOf([money && { ...money, size: 'half' }, funnel(c, b, k.sel), joinTrend(c, b, k.sel), activityBanner(c, k)]),
      sourcesWidget(c, b, k.sel), ageingWidget(c, b, k), await fillWidget(c, b, k), await ivMonthsWidget(c, b, k), await recruiterWorkWidget(c, b, k), await renewalsWidget(c, b, k),
      rejectionsBox(c, b, k.sel),
    ].filter(Boolean);
  } else {
    // Admin / Ops — "is the system and data healthy?" (no revenue).
    const h = c.systemAlerts ? await healthRows() : null;
    if (h) addSet(b, 'health', { kind: 'integ', title: 'System problems', rows: h.rows });
    b.widgets = [
      kpis(b.top), att, team, ...happening, await deptStagesWidget(c, b, k), ...opsWidgets(c, b, k),
      ...moreOf([{ id: 'cleanup', type: 'cleanup', size: 'half', title: 'Data cleanup', stale: b.cleanup.stale, oldUnassigned: b.cleanup.oldUnassigned, days: b.cleanup.days, joinedNoDate: b.cleanup.joinedNoDate, joinedWrongDate: b.cleanup.joinedWrongDate, to: b.cleanup.to, health: h ? { problems: h.problems, drill: h.problems ? 'health' : null } : null }]),
      sourcesWidget(c, b, k.sel), ageingWidget(c, b, k), await fillWidget(c, b, k), await ivMonthsWidget(c, b, k), await recruiterWorkWidget(c, b, k), await renewalsWidget(c, b, k),
      rejectionsBox(c, b, k.sel),
    ].filter(Boolean);
  }
}

// ===========================================================================
// ATS LAYOUT v3 (user, 2026-10-03 — scratchpad ats-layout-spec-v3.md §1 and
// USER DECISION 4): Super Admin / Admin / Manager / Asst Manager get this
// page, top → bottom:
//   greeting with the real pending numbers + ONE button
//   6 cards (▲▼ vs the period before) · Needs attention (4 red / yellow cards)
//   3 charts: Pipeline funnel · Joinings (6 months) · Rejections by side
//   Department overview · Today's interviews · Team snapshot · Money · Activity
// Every number names a set (`drill`) that /ats/home/list opens — counted by
// this same code, so the number always equals its rows. Colours: green good ·
// yellow pending · red late / rejected · blue in process · grey closed.
// ===========================================================================
const V3 = ['superadmin', 'admin', 'manager', 'asstmanager'];
const V3_DEFAULT = false; // user, 2026-10-03: "dashboard ... previous laaga marchu" — back to the earlier layout (v3 only with ?v3=1)

// THE FUNNEL STEPS (decision 1: the TL check stays). A person counts on a step
// when they reached it OR ANY LATER STEP (now, or in their step history) — so
// the bars never grow downwards. An interview date counts as proof of
// "Interview" (the imported trackers carry no step history).
const FUNNEL_V3 = [
  ['Sourced', [], 'Every person added in the period.'],
  ['Verified', ['RECRUITER_APPROVED', 'TL_REVIEW'], 'The recruiter checked the person and sent them on (to the team lead check or later).'],
  ['TL check', ['WITH_BDE', 'BDE_APPROVED'], 'The team lead approved the person (reached the client manager (BDE) check or later).'],
  ['Shared', ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'], 'Sent to the client, or any later step.'],
  ['Interview', ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'], 'Has an interview date, or reached "Interview fixed" or later.'],
  ['Selected', ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'], 'Reached Selected, Offer, Waiting to join or Joined.'],
  ['Joined', ['JOINED', 'HIRED'], 'Joined.'],
];
const FUNNEL_LEVEL = new Map(FUNNEL_V3.flatMap(([, stages], i) => stages.map((s) => [s, i])));
function funnelLevel(x) {
  let lv = 0;
  const up = (s) => { const v = FUNNEL_LEVEL.get(s); if (v !== undefined && v > lv) lv = v; };
  up(x.a.stage);
  x.evs.forEach((e) => up(e.to));
  if (x.a.interviewAt && liveInterview(x.a) && lv < 4) lv = 4;
  return lv;
}
function funnelV3(c, b, sel) {
  // A bulk import's own rows are not sourcing work (the same rule as "N added").
  const bulk = NA.snapshot().importDays || new Set();
  const apps = sel.filter((x) => !x.pre && inPeriod(capAt(x, msOf(x.a.createdAt)), c.period) && !bulk.has(NA.istDay(x.a.createdAt)));
  const lv = new Map(apps.map((x) => [x.a.id, funnelLevel(x)]));
  const n0 = apps.length;
  return {
    id: 'funnel', type: 'funnel3', size: 'third', title: 'Pipeline funnel', period: c.word,
    note: `People added ${c.word} (not bulk imports) and how far each one got`,
    rows: FUNNEL_V3.map(([label, , def], i) => {
      const list = apps.filter((x) => lv.get(x.a.id) >= i);
      const drill = addSet(b, `funnel-${i}`, { kind: 'app', title: `${label} — of people added ${c.word}`, ids: ids(list), extra: extraOf(list.filter((x) => x.na)) });
      return { label, value: list.length, pct: n0 && i ? Math.round((list.length / n0) * 100) : null, drill, def };
    }),
    zero: `Nobody added ${c.word}`,
  };
}

// WHOSE DECISION A REJECTION WAS (the donut). The reject popup saves the side
// (Client / Candidate / TeamLink) and the person's role; a TeamLink rejection
// with no role saved goes to the owner of the step it was rejected at.
const REJ_SIDE_ORDER = ['Recruiter', 'TL', 'BDE', 'Client', 'Candidate', 'Not recorded'];
const STEP_OWNER = (stage) => {
  if (stage === 'TL_REVIEW') return 'TL';
  if (['WITH_BDE', 'BDE_APPROVED', ...CLIENT_CHAIN].includes(stage)) return 'BDE';
  return 'Recruiter';
};
function rejectionSide(x) {
  const e = [...x.evs].reverse().find((v) => v.to === 'REJECTED');
  if (!e || !e.side) return 'Not recorded';
  if (e.side === 'Client' || e.side === 'Candidate') return e.side;
  const r = String(e.role || '').toUpperCase();
  if (/RECRUITER/.test(r)) return 'Recruiter';
  if (/^(S?TL|TEAM ?LEAD|SENIOR TL)/.test(r)) return 'TL';
  if (/BDE|CLIENT MANAGER/.test(r)) return 'BDE';
  return STEP_OWNER(e.from);
}
function rejectedAt(x) {
  const e = [...x.evs].reverse().find((v) => v.to === 'REJECTED');
  return require('./rejections').actualRejectDay(e ? e.at : msOf(x.a.updatedAt), x.a.interviewAt); // eslint-disable-line global-require
}
// Rejected in the dates picked - one rule for the Rejected card, the recruiters' counts, the reasons and whose decision it was (they used to
// differ: 22 on the card, 6 in the boxes). A person's move to Rejected counts on its day even on a busy day (a day of many record changes is
// not an import); only an IMPORT's rejected rows, or a row with no move at all on a bulk day, are left out.
function rejectedIn(x, p) {
  if (x.pre || x.a.stage !== 'REJECTED') return false;
  const e = [...(x.evs || [])].reverse().find((v) => v.to === 'REJECTED');
  if (e) return !e.imp && inPeriod(require('./rejections').actualRejectDay(e.at, x.a.interviewAt), p); // eslint-disable-line global-require
  const at = msOf(x.a.updatedAt);
  return inPeriod(at, p) && !(NA.snapshot().bulkDays || new Set()).has(NA.istDay(at));
}
function rejectionDonut(c, b, sel) {
  // A bulk import's rejected rows are old history, not decisions made in the period.
  const list = sel.filter((x) => rejectedIn(x, c.period));
  const by = new Map(REJ_SIDE_ORDER.map((s) => [s, []]));
  list.forEach((x) => by.get(rejectionSide(x)).push(x));
  return {
    id: 'rejections', type: 'donut', size: 'half', title: 'Rejections — whose decision', period: c.word,
    total: list.length,
    totalDrill: addSet(b, 'rej-all', { kind: 'app', title: `Rejected ${c.word}`, ids: ids(list) }),
    slices: REJ_SIDE_ORDER.map((side) => {
      const rowsOf = by.get(side);
      return { label: side === 'TL' ? 'Team lead' : side === 'BDE' ? 'Client manager (BDE)' : side, key: side, value: rowsOf.length, tone: side === 'Not recorded' ? 'grey' : null, drill: addSet(b, `rej-${side}`, { kind: 'app', title: `Rejected ${c.word} — ${side}`, ids: ids(rowsOf) }) };
    }).filter((s) => s.value > 0),
    zero: `Nobody rejected ${c.word}`,
  };
}

// REJECTIONS, IN ONE PLACE (founder 2026-12-09: "ey application ki entha mandhi reject ayyaru, ey candidate enni clients ki reject ayyaru.
// etc... mottham info raavali"): every rejection the filters reach, whatever its date (an old rejection still says something about the
// person and the job). By requirement: how many people were rejected on it and whose decision it was. By person: how many times and by
// how many different clients. Each number opens its rows. The people list keeps those rejected twice or more.
const REJ_GROUP = { Client: 'Client', Candidate: 'Candidate', 'Not recorded': 'Not recorded' };
function rejectionsBox(c, b, sel) {
  const rej = sel.filter((x) => x.a.stage === 'REJECTED' || (x.evs || []).some((v) => v.to === 'REJECTED'));
  const clientOf = (x) => (x.internal ? 'TeamLink Internal' : ((x.a.requirement || {}).client || {}).name || 'No client');
  const byReq = new Map(); const byCand = new Map();
  rej.forEach((x) => {
    const rid = x.a.requirementId || '__none__';
    if (!byReq.has(rid)) byReq.set(rid, []);
    byReq.get(rid).push(x);
    if (!byCand.has(x.a.candidateId)) byCand.set(x.a.candidateId, []);
    byCand.get(x.a.candidateId).push(x);
  });
  const TOP = 40;
  // the latest rejection: its day and whose decision it was (founder 2026-12-10: "ey date na reject ayyaru, evaru reject chesaro kuda teliyali")
  const lastRej = (rows) => {
    let best = null;
    rows.forEach((x) => { const at = rejectedAt(x); if (Number.isFinite(at) && (!best || at > best.at)) best = { at, x }; });
    if (!best) return null;
    const sd = rejectionSide(best.x);
    return { on: NA.istDay(best.at), by: sd === 'TL' ? 'Team lead' : sd === 'Not recorded' ? null : sd };
  };
  const reqs = [...byReq.entries()].sort((p, q) => q[1].length - p[1].length).slice(0, TOP).map(([rid, rows], i) => {
    const r = rows[0].a.requirement || {};
    const sides = { Client: 0, TeamLink: 0, Candidate: 0, 'Not recorded': 0 };
    const last = lastRej(rows);
    rows.forEach((x) => { const sd = rejectionSide(x); sides[REJ_GROUP[sd] || 'TeamLink'] += 1; });
    return {
      id: rid, code: r.reqCode || null, title: r.title || '—', client: clientOf(rows[0]), n: rows.length, sides, last,
      drill: addSet(b, `rejbox-req-${i}`, { kind: 'app', title: `Rejected on ${r.reqCode || r.title || 'this requirement'} (${fmtN(rows.length)})`, ids: ids(rows) }),
    };
  });
  // every rejected person, for their own list and the name search (homeList "rejbox-c:" / "rejbox-find:", made when asked); newest first
  const newest = (x) => Math.max(msOf(x.a.updatedAt), ...(x.evs || []).filter((v) => v.to === 'REJECTED').map((v) => Number(v.at) || 0));
  b.rejByCand = new Map([...byCand.entries()].map(([cid, rows]) => {
    const sorted = [...rows].sort((p, q) => newest(q) - newest(p));
    return [cid, { name: rows[0].cand || 'Candidate', n: rows.length, k: new Set(rows.map(clientOf)).size, ids: ids(sorted) }];
  }));
  const repeat = [...byCand.entries()].filter(([, rows]) => rows.length >= 2);
  // EVERYONE rejected twice or more (the box filters them: at least 2 / 3 / 5 / a number typed - founder 2026-12-09 "most rejected persons,
  // count ani filter pedithey, count & vati details raavali"); each count opens that person's rejections
  const people = repeat.map(([cid, rows]) => ({ cid, rows, clients: [...new Set(rows.map(clientOf))] }))
    .sort((p, q) => (q.rows.length - p.rows.length) || (q.clients.length - p.clients.length) || String(p.rows[0].cand || '').localeCompare(String(q.rows[0].cand || '')))
    .map((p) => ({ id: p.cid, name: p.rows[0].cand || 'Candidate', n: p.rows.length, clientCount: p.clients.length, clients: p.clients, last: lastRej(p.rows), drill: `rejbox-c:${p.cid}` }));
  return {
    id: 'rejections-all', type: 'rejections', size: 'full', title: 'Rejections — by requirement and by person',
    basis: 'All dates · follows the filters above',
    total: rej.length,
    totalDrill: rej.length ? addSet(b, 'rejbox-all', { kind: 'app', title: `Everyone rejected (${fmtN(rej.length)})`, ids: ids(rej) }) : null,
    reqCount: byReq.size, peopleCount: byCand.size, repeatCount: repeat.length,
    repeatDrill: repeat.length ? addSet(b, 'rejbox-repeat', { kind: 'app', title: `Rejected more than once (${fmtN(repeat.length)} people)`, ids: ids(repeat.sort((p, q) => q[1].length - p[1].length).flatMap(([, rows]) => rows)) }) : null,
    reqs, people,
    zero: 'Nobody rejected',
  };
}

// DEPARTMENT OVERVIEW (v3): Open · Submitted · Interviews · Selected · Joined ·
// Late. The rows are every department in the login's area; the counts follow
// every filter but the department one, and each column means exactly what
// its card means (Submitted = sent to the client in the period).
function departmentsV3(c, b, k) {
  const { w, all, inAts } = k;
  const nd = all.filter((x) => rowMatches(x, c.f, ['department']));
  const ndReqs = w.reqs.filter((r) => reqMatches(w, r, c.f, ['department']));
  const METRICS = ['openJobs', 'submitted', 'interviews', 'selected', 'joined', 'joinedTotal', 'late'];
  const t = new Map();
  const row = (d) => {
    const key = d || '';
    if (!t.has(key)) t.set(key, { department: key || null, ...Object.fromEntries(METRICS.map((m) => [m, []])) });
    return t.get(key);
  };
  w.reqs.forEach((r) => { if (r.department) row(r.department); });
  ndReqs.filter(isLiveReq).forEach((r) => { row(r.department).openJobs.push(r.id); });
  nd.forEach((x) => {
    const dep = deptOfRow(x);
    if (k.submittedIn(x, c.period)) row(dep).submitted.push(x.a.id);
    if (!x.pre && x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), c.period)) row(dep).interviews.push(x.a.id);
    if (x.live && inAts(x)) {
      if (x.na.dueStatus === 'overdue') row(dep).late.push(x.a.id);
      if (SELECTED_NOT_JOINED.includes(x.a.stage)) row(dep).selected.push(x.a.id);
    }
    if (isJoined(x)) row(dep).joinedTotal.push(x.a.id);
    if (joinedSince(x, c.period.from, c.period.to, c.period.key === 'all')) row(dep).joined.push(x.a.id);
  });
  const TITLE = { openJobs: 'Open requirements', submitted: `Sent to client ${c.word}`, interviews: `Interviews ${c.word}`, selected: 'Selected, not joined', joined: `Joined ${c.word}`, joinedTotal: 'Joined in total', late: 'Late' };
  const kept = [...t.values()]
    .filter((r) => !isTest(r.department))
    .filter((r) => r.department || METRICS.some((m) => r[m].length))
    .sort((x, y) => (!x.department) - (!y.department) || y.openJobs.length - x.openJobs.length || String(x.department).localeCompare(String(y.department)));
  const out = kept
    .map((r, i) => {
      const name = r.department || 'No department';
      const drills = {};
      METRICS.forEach((m) => {
        const apps = m === 'openJobs' ? [] : r[m].map((id) => w.byId.get(id)).filter(Boolean);
        const extra = ['late', 'selected'].includes(m) ? extraOf(apps) : ['joined', 'joinedTotal'].includes(m) ? joinExtraOf(apps) : null;
        drills[m] = addSet(b, `dept-${i}-${m}`, { kind: m === 'openJobs' ? 'req' : 'app', title: `${name} — ${TITLE[m]}`, ids: r[m], extra });
      });
      return {
        department: r.department, fixNeeded: !r.department, picked: !!c.f.department && MPH.multiHas(c.f.department, r.department || '__none__'),
        ...Object.fromEntries(METRICS.map((m) => [m, r[m].length])), drills,
      };
    });
  const max = Object.fromEntries(METRICS.map((m) => [m, Math.max(0, ...out.map((r) => r[m]))]));
  // The departments added up (every person is in ONE department).
  const totals = Object.fromEntries(METRICS.map((m) => [m, out.reduce((n, r) => n + r[m], 0)]));
  const totalDrills = {};
  METRICS.forEach((m) => {
    const idList = kept.flatMap((r) => r[m]);
    const apps = m === 'openJobs' ? [] : idList.map((id) => w.byId.get(id)).filter(Boolean);
    const extra = ['late', 'selected'].includes(m) ? extraOf(apps) : ['joined', 'joinedTotal'].includes(m) ? joinExtraOf(apps) : null;
    totalDrills[m] = addSet(b, `dept-all-${m}`, { kind: m === 'openJobs' ? 'req' : 'app', title: `All departments — ${TITLE[m]}`, ids: idList, extra });
  });
  return {
    id: 'departments', type: 'depts3', size: 'full', title: 'Department overview', word: c.word,
    periodAll: c.period.key === 'all',
    columns: METRICS.filter((m) => !(m === 'joined' && c.period.key === 'all')).map((m) => ({
      key: m,
      label: { openJobs: 'Open', submitted: 'Submitted', interviews: 'Interviews', selected: 'Selected', joined: 'Joined', joinedTotal: 'Joined', late: 'Late' }[m],
      basis: { openJobs: NOW_WORD, selected: NOW_WORD, late: NOW_WORD, joinedTotal: 'in total' }[m] || c.word,
      kind: ['openJobs', 'selected', 'late'].includes(m) ? 'now' : m === 'joinedTotal' ? 'total' : 'period',
      hint: TITLE[m],
      tone: m === 'late' ? 'red' : m === 'joined' || m === 'joinedTotal' ? 'green' : m === 'selected' ? 'yellow' : 'blue',
    })),
    max, rows: out, totals, totalDrills, joinNote: joinNoteOf(c, k, b),
  };
}

// TODAY'S INTERVIEWS (always today, whatever the date filter): time,
// candidate, client, round.
function todaysInterviews(c, b, sel) {
  const list = sel.filter((x) => !x.pre && x.a.interviewAt && liveInterview(x.a) && inDay(msOf(x.a.interviewAt), c.today))
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const drill = addSet(b, 'iv-today', { kind: 'app', title: 'Interviews today', ids: ids(list) });
  return {
    id: 'iv-today', type: 'interviews', size: 'half', title: "Today's interviews", total: list.length, drill,
    zero: 'No interviews today',
    rows: list.slice(0, 6).map((x) => ({
      id: x.a.id, candidateId: x.a.candidateId, candidate: x.cand, at: x.a.interviewAt,
      client: x.internal ? 'TeamLink Internal' : (x.a.requirement && x.a.requirement.client ? x.a.requirement.client.name : null),
      job: x.a.requirement ? x.a.requirement.title : null,
      round: Number(x.a.interviewRound) || 1, mode: x.a.interviewMode || null,
      done: x.a.stage !== 'INTERVIEW_SCHEDULED' || ['COMPLETED', 'PENDING_FEEDBACK'].includes(x.a.interviewStatus),
    })),
  };
}

// TEAM SNAPSHOT (v3): recruiters AND client managers (BDE) — Waiting, Due
// today, Late (Not-moving rows left out) and an "on time" bar
// (= waiting that is not late). Top 5 of each + "View all".
function teamV3(c, b, k) {
  const pack = (keyOf, role, prefix) => perPersonLoad(k.live, keyOf, b, prefix).map((r) => ({
    ...r, role, onTime: r.pending ? Math.round(((r.pending - r.overdue) / r.pending) * 100) : 100,
  }));
  const recs = pack((x) => x.who.recruiter, 'Recruiter', 'team');
  const bdes = pack((x) => x.who.bde, 'Client manager (BDE)', 'teamb');
  return {
    id: 'team', type: 'team', size: 'half', title: 'Team snapshot',
    groups: [
      { id: 'rec', title: 'Recruiters', total: recs.length, rows: recs.slice(0, 5) },
      { id: 'bde', title: 'Client managers (BDE)', total: bdes.length, rows: bdes.slice(0, 5) },
    ].filter((g) => g.total),
    to: '/ats/team', toLabel: `View all ${fmtN(recs.length + bdes.length)} →`,
    zero: 'Nobody has work waiting. All caught up',
  };
}

// RECENT ACTIVITY: "Ravi sent Suresh to Apollo" — real step moves made by a
// person in the period (imports, which carry no person, are left out).
function activityText(e, x) {
  const who = e.actorName;
  const cand = x.cand;
  const client = x.internal ? 'TeamLink Internal' : (x.a.requirement && x.a.requirement.client ? x.a.requirement.client.name : 'the client');
  const job = x.a.requirement ? x.a.requirement.title : 'the requirement';
  switch (e.to) {
    case 'SHARED_WITH_CLIENT': case 'CLIENT_REVIEW': return { text: `${who} sent ${cand} to ${client}`, tone: 'blue' };
    case 'CLIENT_SHORTLISTED': return { text: `${client} shortlisted ${cand} (${who})`, tone: 'blue' };
    case 'INTERVIEW_SCHEDULED': return { text: `${who} fixed an interview for ${cand} at ${client}`, tone: 'blue' };
    case 'INTERVIEW_COMPLETED': return { text: `${cand} finished the interview at ${client}`, tone: 'blue' };
    case 'SELECTED': case 'OFFER': return { text: `${cand} was selected at ${client} (${who})`, tone: 'green' };
    case 'OFFER_ACCEPTED': return { text: `${cand} accepted the offer from ${client}`, tone: 'green' };
    case 'JOINED': case 'HIRED': return { text: `${cand} joined ${client}`, tone: 'green' };
    case 'REJECTED': return { text: `${who} rejected ${cand} for ${job}`, tone: 'red' };
    case 'HOLD': return { text: `${who} put ${cand} on hold for ${job}`, tone: 'grey' };
    case 'TL_REVIEW': return { text: `${who} verified ${cand} and sent them for the team lead check`, tone: 'blue' };
    case 'WITH_BDE': case 'BDE_APPROVED': return { text: `${who} passed ${cand} to the client manager (BDE)`, tone: 'blue' };
    default: return { text: `${who} moved ${cand} to ${stepWord(e.to)}`, tone: 'blue' };
  }
}
function activityV3(c, b, sel) {
  const ev = [];
  sel.forEach((x) => {
    x.evs.forEach((e, i) => {
      if (!e.from || e.from === e.to || !e.actor || !e.actorName || /^imported\b/i.test(e.actorName) || isTest(e.actorName) || !inPeriod(e.at, c.period)) return;
      ev.push({ x, e, i });
    });
  });
  ev.sort((p, q) => q.e.at - p.e.at);
  const top = ev.slice(0, 500);
  const rows = top.map(({ x, e, i }) => ({
    id: `${x.a.id}:${i}`, candidateId: x.a.candidateId, candidate: x.cand, requirement: x.a.requirement ? x.a.requirement.title : '—',
    from: stepWord(e.from), to: stepWord(e.to), at: new Date(e.at).toISOString(), by: e.actorName,
  }));
  const drill = addSet(b, 'activity', { kind: 'event', title: `Recent activity ${c.word}${ev.length > 500 ? ' (latest 500)' : ''}`, rows });
  return {
    id: 'activity', type: 'activity', size: 'full', title: 'Recent activity', total: ev.length, drill,
    zero: `Nobody moved a step ${c.word}`,
    rows: top.slice(0, 8).map(({ x, e, i }) => ({ id: `${x.a.id}:${i}`, candidateId: x.a.candidateId, at: new Date(e.at).toISOString(), ...activityText(e, x) })),
  };
}

async function v3Home(c, b, k) {
  const { live, openJobs, T, clientDecision, overdueRows } = k;
  // Needs attention — the same rows the old Super Admin board used.
  const fb7 = live.filter(({ a, na, internal }) => (NA.isClientFeedbackPending(a) || (internal && a.stage === 'INTERVIEW_COMPLETED'))
    && (NA.feedbackWait(a, na, c.today).daysWaiting || 0) > 7);
  addSet(b, 'feedback-7', { kind: 'app', title: 'Interview feedback late (7+ days)', ids: ids(fb7), extra: new Map(fb7.map((x) => [x.a.id, { note: `Waiting ${NA.feedbackWait(x.a, x.na, c.today).daysWaiting} days`, tone: 'red', dueKey: x.na.dueStatus }])) });
  const clientIds = [...new Set(openJobs.filter((r) => !r.internal && r.clientId).map((r) => r.clientId))];
  const clients = clientIds.length ? await chunked(clientIds, (part) => prisma.client.findMany({ where: and(clientWhere(c.user), { id: { in: part } }), select: { id: true, name: true, agreementStatus: true, bdeOwner: true, status: true } })) : [];
  const unsigned = clients.filter((x) => !V.agreementIsSigned(x.agreementStatus) && (x.status || 'Active') === 'Active' && !isTest(x.name));
  const jobsPer = new Map();
  openJobs.forEach((r) => { if (r.clientId) jobsPer.set(r.clientId, (jobsPer.get(r.clientId) || 0) + 1); });
  addSet(b, 'unsigned', { kind: 'client', title: 'Clients with open requirements and no signed agreement', rows: unsigned.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus), owner: x.bdeOwner, openJobs: jobsPer.get(x.id) || 0 })).sort((x, y) => y.openJobs - x.openJobs) });

  // The 6 cards. "Late" ▲▼: how many went late in this period vs the one
  // before (among the rows that are late now — a lower arrow is better).
  const wentLate = (p) => overdueRows.filter((x) => { if (!x.na.dueAt) return false; const d = addDays(String(x.na.dueAt).slice(0, 10), 1); return d >= p.from && d <= p.to; }).length;
  const lateTile = tile('overdue', 'Late', overdueRows.length, 'now', {
    drill: 'overdue', tone: overdueRows.length ? 'red' : 'green',
    sub: wentLate(c.period) ? `${fmtN(wentLate(c.period))} went late ${c.word}` : null, zero: 'Nothing is late', goodWhen: 'down',
  });
  const tone = (t, tn) => ({ ...t, tone: tn });
  b.top = [
    tone(T.openJobs(), 'blue'), tone(T.people(), 'blue'), tone(T.interviews(), 'blue'),
    tone(T.selected(), 'yellow'), T.willJoin(), tone(T.joined(), 'green'), tone(T.rejected(), 'red'), lateTile,
  ];
  b.top.forEach((t) => { if (!t.goodWhen) t.goodWhen = 'up'; });

  const attention = {
    id: 'attention', type: 'alerts', size: 'full', title: 'Needs attention',
    cards: [
      { id: 'overdue', label: 'Late', hint: 'Past the due date of their step', value: overdueRows.length, tone: 'red', drill: 'overdue', button: 'Open', zero: 'Nothing is late' },
      { id: 'feedback-7', label: 'Feedback late', hint: 'Interview done 7+ days ago, no feedback yet', value: fb7.length, tone: 'red', drill: 'feedback-7', button: 'Chase', zero: 'No late feedback' },
      { id: 'unsigned', label: 'Unsigned agreement', hint: 'Clients with open requirements and no signed agreement', value: unsigned.length, tone: 'yellow', drill: 'unsigned', button: 'Review', zero: 'All agreements signed' },
      { id: 'client-feedback', label: 'Client has not replied', hint: 'Sent to the client, no reply yet', value: clientDecision.length, tone: 'yellow', drill: 'client-feedback', button: 'Chase', zero: 'Every client has replied' },
    ],
  };
  // The greeting line: the real pending numbers ("19 late, 77 feedback
  // pending" = the Late and Feedback late cards) + one button.
  b.greeting = {
    late: overdueRows.length, lateDrill: overdueRows.length ? 'overdue' : null,
    feedback: fb7.length, feedbackDrill: fb7.length ? 'feedback-7' : null,
  };
  b.main = overdueRows.length ? { label: 'Open late work', drill: 'overdue' }
    : fb7.length ? { label: 'Chase feedback', drill: 'feedback-7' }
      : clientDecision.length ? { label: 'Chase client feedback', drill: 'client-feedback' } : null;

  const money = COMPANY.includes(c.layout) && c.mayMoney ? await memoPanel('money', c, b, moneyPanel) : null;
  b.widgets = [
    kpis(b.top), attention,
    funnelV3(c, b, k.sel), { ...joinTrend(c, b, k.sel), type: 'bars', size: 'third' }, { ...rejectionDonut(c, b, k.sel), size: 'third' },
    departmentsV3(c, b, k),
    todaysInterviews(c, b, k.sel), teamV3(c, b, k),
    ...(money ? [{ ...money, type: 'money3', size: 'full' }] : []),
    activityV3(c, b, k.sel),
    rejectionsBox(c, b, k.sel),
  ];
  b.v3 = true;
}

// ONE JOININGS CARD PER TEAM (utils/teamJoinCards.js): the tile, and the two lists behind it (kind 'tjoin': safe columns only).
function addTeamJoinCards(b, c, cards) {
  cards.forEach((t) => {
    const id = `team-joins-${String(t.label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`; // the same id in every lead's login (Team A is team-joins-team-a)
    const leftId = `${id}-left`;
    const left = t.leftCount ? { n: t.leftCount, drill: leftId, text: `${fmtN(t.leftCount)} left after joining` } : null;
    addSet(b, id, { kind: 'tjoin', title: `${t.label} joinings ${c.word}`, rows: t.rows, ...(left ? { stillWorking: t.count, left } : {}) });
    if (left) addSet(b, leftId, { kind: 'tjoin', title: `${t.label}: left after joining (joined ${c.word})`, rows: t.leftRows });
    b.top.push(tile(id, `${t.label} joinings`, t.count, 'range', {
      drill: id, teamJoin: true, mine: t.mine, teamName: t.label, delta: delta(c, t.count, t.prevCount), zero: `No joinings ${c.word}`,
      help: `People who joined ${c.word} on ${t.label} seats${t.mine ? ' (your team)' : ''}. Only people still working are counted.`,
      ...(left ? { stillWorking: t.count, left } : {}),
    }));
  });
}

// A JOININGS CARD FOLLOWS THE PAGE'S FILTERS (founder 2026-12-11: one recruiter picked, the card still said the whole team's 35): the joinings of this
// login's rows that the filters leave; one that is not among its rows is kept only when the filters can say it fits (teamJoinCards passes).
function joinKeep(c, k) {
  if (k.sel.length === k.all.length) return null; // nothing is filtered
  const inWorld = new Set(k.all.map((x) => x.a.id));
  const left = new Set(k.sel.map((x) => x.a.id));
  const askable = new Set(['clientId', 'requirementId', 'department', 'hiring', 'recruiter']);
  const other = Object.keys(c.f).some((key) => !askable.has(key)) || c.f.__more || c.f.__req || c.f.__cand;
  const { passes } = require('./teamJoinCards'); // eslint-disable-line global-require
  return (a) => (inWorld.has(a.id) ? left.has(a.id) : !other && passes(a, c.f));
}
const keepJoinings = (cj, keep) => {
  if (!keep) return cj;
  const list = cj.list.filter(keep); const left = (cj.left || []).filter(keep);
  return { ...cj, list, appIds: list.map((a) => a.id), count: list.length, left, leftAppIds: left.map((a) => a.id), leftCount: left.length };
};

// ---- Leads: Manager / Asst Manager / STL / TL — "is my team on target?" ------------------
async function leadHome(c, b, k) {
  const { live, T, rows } = k;
  const L = c.layout;
  const weekP = dateRange.resolve({ range: 'this_week' });
  const weekEnd = addDays(weekP.from, 6);
  const week = k.sel.filter((x) => !x.pre && x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), { from: weekP.from, to: weekEnd }))
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const review = live.filter(({ a }) => (L === 'tl' ? a.stage === 'TL_REVIEW' : [...REVIEW_STAGES, 'TL_REVIEW'].includes(a.stage)))
    .sort((x, y) => String(x.na.dueAt || '9999').localeCompare(String(y.na.dueAt || '9999')));
  addSet(b, 'my-review', { kind: 'app', title: L === 'tl' ? 'Waiting for my check' : 'Waiting for a review', ids: ids(review), extra: extraOf(review) });
  b.top = [
    T.openJobs(), T.people(),
    tile('my-review', L === 'tl' ? 'Waiting for my check' : 'Waiting for a review', review.length, 'now', { drill: 'my-review', zero: 'Nothing to check' }),
    T.interviews(), T.selected(), T.willJoin(), T.rejected(),
  ];
  // THE TEAM'S JOININGS THIS MONTH (TL / STL): utils/recruiterJoinings.js creditedJoinings - the joinings credited to the
  // recruiters under this lead (and their own), the same rows as their Recruiter joinings screen and their team reports.
  if (L === 'tl' || L === 'stl') {
    try {
      // A department split into 2+ teams (Education Team A / Team B): one joinings card per team, in every lead's login of it (utils/teamJoinCards.js).
      const keep = joinKeep(c, k);
      const teamCards = await require('./teamJoinCards').cardsFor({ ...c, keep }); // eslint-disable-line global-require
      if (teamCards) addTeamJoinCards(b, c, teamCards);
      // the picked days (was: the current month whatever was picked)
      const team = teamCards ? null : keepJoinings(await require('./recruiterJoinings').creditedJoinings(c.user, { ...creditRange(c), level: 'team' }), keep); // eslint-disable-line global-require
      // ... and every joining of the lead's own department, whoever it is credited to (founder 2026-12-11: Manufacturing had 7, the team lead's card
      // said 6; a department's team lead sees the whole department)
      const ownDepts = new Set((scopeOf(c.user).departments || []).map((d) => String(d).toLowerCase()));
      const deptJoined = team && L === 'tl' && b.sets.get('joined');
      if (deptJoined) {
        const out = new Set([...team.appIds, ...(team.leftAppIds || [])]);
        team.appIds.push(...deptJoined.ids.filter((id) => { const x = k.w.byId.get(id); return !out.has(id) && x && ownDepts.has(String(x.wdept || '').toLowerCase()); }));
      }
      if (team) addSet(b, 'my-joins', {
        kind: 'app', title: `My team's joinings ${c.word}`, ids: team.appIds,
        ...(team.leftCount ? { stillWorking: team.appIds.length, left: { n: team.leftCount, drill: 'my-joins-left', text: `${fmtN(team.leftCount)} left after joining (shown under Dropped)` } } : {}),
      });
      if (team && team.leftCount) addSet(b, 'my-joins-left', { kind: 'app', title: `My team: left after joining (joined ${c.word})`, ids: team.leftAppIds, extra: leftExtraOfIds(team.leftAppIds) });
      if (team) b.top.push(tile('my-joins', `My team's joinings ${c.word}`, team.appIds.length, 'range', {
        drill: 'my-joins', zero: `No joinings ${c.word}`,
        ...(team.leftCount ? { stillWorking: team.appIds.length, left: { n: team.leftCount, drill: 'my-joins-left', text: `${fmtN(team.leftCount)} left after joining (shown under Dropped)` } } : {}),
      }));
    } catch (err) { console.error('[atsHome] team joinings failed:', err.message); } // eslint-disable-line no-console
  }
  const workload = { ...teamSnapshot(c, b, k, { title: L === 'tl' ? 'My recruiters' : 'Team snapshot' }), size: 'half' };
  // PENDING ON MY TEAM (user, 2026-10-10): approvals and overdue follow-ups waiting on the people under this lead: who, and since when.
  let chainW = null;
  try {
    // eslint-disable-next-line global-require
    const view = await require('./chainAlerts').chainView(c.user);
    chainW = {
      id: 'chain', type: 'chain', size: 'full', title: 'Pending on my team', total: view.rows.length, mine: view.mine, team: view.team,
      rows: view.rows.slice(0, 8).map((r) => ({ id: r.id, kind: r.kind, mine: r.mine, text: r.text, waitingOn: r.waitingOn, waited: r.waited, to: r.link })),
      more: Math.max(0, view.rows.length - 8), zero: 'Nothing is waiting on your team.',
    };
  } catch (err) { console.error('[atsHome] pending on my team failed:', err.message); } // eslint-disable-line no-console
  // today's interviews, for the team lead's simple page (TlHome.jsx, founder 2026-12-11)
  const todayW = L === 'tl' ? listWidget(b, 'iv-today', 'Interviews today', week.filter((x) => istDayOf(x.a.interviewAt) === c.today), { zero: 'No interviews today' }) : null;
  if (todayW) todayW.counts = await interviewCounts(c, b, k.sel);
  const weekW = listWidget(b, 'week', 'Interviews this week', week, { size: 'half', zero: 'No interviews scheduled this week', setTitle: 'Interviews this week' });
  const fun = funnel(c, b, k.sel, { title: L === 'manager' ? 'My departments — progress' : 'Team progress' });
  if (L === 'tl') {
    // The TL keeps its own short page (user, 2026-10-05).
    b.greeting = greetingOf([
      { id: 'late', label: 'late', value: k.overdueRows.length, drill: 'overdue', tone: 'red' },
      { id: 'my-review', label: 'waiting for your check', value: review.length, drill: 'my-review', tone: 'amber' },
    ]);
    const second = { id: 'review', type: 'review', size: 'full', title: 'Waiting for my check', total: review.length, drill: 'my-review', rows: review.slice(0, 5).map(workRow), empty: 'Nothing is waiting for your check.' };
    // NEW REQUIREMENTS TO POST (founder 2026-10-29): the BDE raises the requirement and assigns this TL; the TL posts it
    // anywhere and, while posting, picks the recruiter who gets every response (PostStepDialog). Gone once it is posted on
    // a job site (our own Job Portal / Website get it by themselves, so they do not count).
    let postW = null;
    try {
      // Every team lead the BDE ticked sees it (not only the main one), and the 30 days count from when it was sent / last
      // changed, not from the client's first request (2026-11-03, the client -> BDE -> TL flow).
      const RT = require('./reqTeamLeads'); // eslint-disable-line global-require
      await RT.ensure();
      const since = new Date(Date.now() - 30 * 86400000);
      const fresh = await prisma.requirement.findMany({
        where: {
          AND: [RT.tlArm([c.user.id]), { OR: [{ createdAt: { gte: since } }, { updatedAt: { gte: since } }] }],
          status: { in: V.REQUIREMENT_LIVE_STATUSES },
          NOT: { postings: { some: { source: { notIn: ['jobportal', 'website'] }, status: { in: ['Posted', 'Submitted to feed'] } } } },
        },
        select: { id: true, title: true, client: { select: { name: true } }, recruiter: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      if (fresh.length) {
        postW = {
          id: 'new-reqs', type: 'chain', size: 'full', title: 'New requirements — post them', total: fresh.length, mine: fresh.length, team: 0,
          rows: fresh.slice(0, 8).map((r) => ({
            id: r.id, kind: 'post', mine: true, to: `/requirements/${r.id}`,
            text: `You got a new requirement: ${r.title}${r.client ? ` (${r.client.name})` : ''}. Post it anywhere you want${r.recruiter ? ` — responses go to ${r.recruiter.name}` : ', and pick the recruiter who gets the responses'}.`,
          })),
          more: Math.max(0, fresh.length - 8),
        };
      }
    } catch (err) { console.error('[atsHome] new requirements to post failed:', err.message); } // eslint-disable-line no-console
    b.widgets = [kpis(b.top), ...(postW ? [postW] : []), ...(chainW ? [chainW] : []), second, workload, ...sectionsOf(c, b, k, null, { today: false }), ...moreOf([todayW, weekW, fun]), await fillWidget(c, b, k)];
    return;
  }
  // Manager / Asst Manager / STL: the same short first screen as the Super Admin.
  b.greeting = greetingOf([
    { id: 'late', label: 'late', value: k.overdueRows.length, drill: 'overdue', tone: 'red' },
    { id: 'client-feedback', label: 'waiting for a client reply', value: k.clientDecision.length, drill: 'client-feedback', tone: 'amber' },
  ]);
  b.moreExtras = true;
  // Clients (agreements) are for Manager / Asst Manager only, not an STL.
  const att = await attentionWidget(c, b, k, { unsigned: L !== 'stl' });
  b.widgets = [kpis(b.top), ...(chainW ? [chainW] : []), att, workload, ...sectionsOf(c, b, k, deptsWidget(c, b, k)), ...moreOf([weekW, fun]), await fillWidget(c, b, k)].filter(Boolean);
  void rows;
}

// ---- Recruiter — "what do I do today?" (a to-do checklist, not charts) --------------------
// The picked period as creditedJoinings takes it ("Any time" = no dates, the function's own 36 months). One place, so the
// recruiter's card, the TL's team card and the lists they open follow the same days (2026-11-20: they were fixed to "this month").
const creditRange = (c) => (c.period.key === 'all' ? {} : { from: c.period.from, to: c.period.to });
// A joining target is a MONTH's target: shown only while the picked days are exactly one calendar month.
function wholeMonthOf(p) {
  if (!p || p.key === 'all') return null;
  const m = p.from.slice(0, 7);
  const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
  if (p.from !== `${m}-01`) return null;
  const today = NA.todayIst();
  return p.to === last || (p.to === today && today.slice(0, 7) === m) ? m : null;
}

async function recruiterHome(c, b, k) {
  const { live, sel, openJobs } = k;
  const me = { id: c.user.id, atsRole: c.s.atsRole };
  const mine = live.filter(({ a, na }) => NA.needsActionBy(a, na, me));
  const ORDER = { overdue: 0, due_today: 1, upcoming: 2, no_due: 3 };
  mine.sort((x, y) => (ORDER[x.na.dueStatus] - ORDER[y.na.dueStatus]) || String(x.na.dueAt || '9999').localeCompare(String(y.na.dueAt || '9999')));
  addSet(b, 'my-action', { kind: 'app', title: 'My tasks', ids: ids(mine), extra: extraOf(mine) });
  // My follow-ups due today (calls).
  const fus = await prisma.applicationFollowUp.findMany({
    where: { completedAt: null, ownerUserId: c.user.id, dueDate: { startsWith: c.today } },
    select: { applicationId: true, nextAction: true, purpose: true },
  });
  const fuRows = [...new Map(fus.map((f) => [f.applicationId, f])).values()]
    .map((f) => ({ f, x: k.w.byId.get(f.applicationId) })).filter(({ x }) => x && x.live && rowMatches(x, c.f));
  addSet(b, 'followups-today', { kind: 'app', title: 'My follow-ups due today', ids: fuRows.map(({ x }) => x.a.id) });
  const today = mine.filter((x) => ['overdue', 'due_today'].includes(x.na.dueStatus));
  const taskRows = [
    ...fuRows.map(({ f, x }) => ({ ...workRow(x), kind: 'call', action: f.nextAction || f.purpose || 'Call — follow-up due', tone: 'amber', due: c.today, dueKey: 'due_today' })),
    ...today.map((x) => ({ ...workRow(x), kind: 'step' })),
  ];
  const tasks = { id: 'tasks', type: 'tasks', size: 'full', title: 'My tasks today', total: taskRows.length, drill: 'my-action', more: mine.length, rows: taskRows.slice(0, 8), empty: 'Nothing is due today. 🎉' };
  // My interviews today.
  const ivToday = sel.filter((x) => !x.pre && x.a.interviewAt && liveInterview(x.a) && inDay(msOf(x.a.interviewAt), c.today)).sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const iv = listWidget(b, 'iv-today', 'My interviews today', ivToday, { zero: 'No interviews today' });
  iv.counts = await interviewCounts(c, b, sel);
  // Feedback pending.
  const feedback = live.filter(({ a }) => NA.isClientFeedbackPending(a));
  const fb = listWidget(b, 'feedback', 'Interview done, no feedback', feedback, { zero: 'Every interview has its feedback' });
  // My jobs by priority.
  const PRI = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
  const perJob = new Map();
  k.people.forEach((x) => perJob.set(x.a.requirementId, (perJob.get(x.a.requirementId) || []).concat(x)));
  // MINE = the open requirements that name me, as the Recruiters table and the team page count them (founder 2026-12-11: 33 here, 25 there)
  const jobs = openJobs.filter((r) => r.recruiterId === c.user.id || String(r.recruiterIds || '').includes(c.user.id)).sort((x, y) => ((PRI[x.priority] ?? 2) - (PRI[y.priority] ?? 2)) || ((perJob.get(y.id) || []).length - (perJob.get(x.id) || []).length));
  addSet(b, 'my-jobs', { kind: 'req', title: 'My open requirements', ids: jobs.map((r) => r.id) });
  const jobsW = {
    id: 'jobs', type: 'jobs', size: 'half', title: 'My requirements by priority', total: jobs.length, drill: 'my-jobs', zero: 'No open requirements',
    rows: jobs.slice(0, 5).map((r) => ({
      id: r.id, title: r.title, client: r.internal ? 'TeamLink Internal' : (r.client ? r.client.name : null), priority: r.priority || 'Medium',
      inProcess: (perJob.get(r.id) || []).length, drill: addSet(b, `job-${r.id}`, { kind: 'app', title: `${r.title} — people in process`, ids: ids(perJob.get(r.id) || []) }),
    })),
  };
  // My joinings in the picked period (this month by default) vs the month's target.
  const month = wholeMonthOf(c.period) || c.today.slice(0, 7);
  let myJoinIds = [];
  let myLeft = null;
  const tg = await targetFor(c.user, month);
  // JOININGS CREDITED TO THIS LOGIN (utils/recruiterJoinings.js creditedJoinings, the ONE function): the card, the list it
  // opens and My results / the reports read the same rows, so they always agree - a joining credited by name, or on a job
  // outside this recruiter's seat, included. Its target (4 unless Super Admin set another) when no Monthly Target is set.
  try {
    const own = keepJoinings(await require('./recruiterJoinings').creditedJoinings(c.user, { ...creditRange(c), level: 'self' }), joinKeep(c, k)); // eslint-disable-line global-require
    myJoinIds = own.appIds;
    if (own.leftCount) { myLeft = { n: own.leftCount, drill: 'my-joins-left', text: `${fmtN(own.leftCount)} left after joining (shown under Dropped)` }; addSet(b, 'my-joins-left', { kind: 'app', title: `Left after joining (joined ${c.word})`, ids: own.leftAppIds, extra: leftExtraOfIds(own.leftAppIds) }); }
    if (tg.joinings == null && own.target != null) tg.joinings = own.target;
  } catch (err) { console.error('[atsHome] my joinings failed:', err.message); } // eslint-disable-line no-console
  addSet(b, 'my-joins', { kind: 'app', title: `My joinings ${c.word}`, ids: myJoinIds, ...(myLeft ? { stillWorking: myJoinIds.length, left: myLeft } : {}) });
  const onlyMonth = !!wholeMonthOf(c.period);
  const target = { id: 'target', type: 'target', size: 'half', title: `My joinings ${c.word}`, value: myJoinIds.length, target: onlyMonth ? tg.joinings : null, drill: 'my-joins', zero: `No joinings ${c.word}`, noTarget: onlyMonth ? 'No target set yet' : 'The target is for a whole month', ...(myLeft ? { stillWorking: myJoinIds.length, left: myLeft } : {}) };
  // THE RANGE'S OWN NUMBERS (2026-11-20: a recruiter's date filter used to change nothing on this page): what happened in the
  // picked days, over this login's own people. Every number opens its list.
  const addedMine = rangedOf(c) && c.sheet
    ? onePer(sel.filter((x) => addedIn(x, c.period, c.sheet)), (x, o) => msOf(x.a.updatedAt) > msOf(o.a.updatedAt)) // the same count as My profiles
    : sel.filter((x) => !x.pre && inPeriod(msOf(x.a.createdAt), c.period));
  addSet(b, 'added-range', { kind: 'app', title: `People I added ${c.word}`, ids: ids(addedMine) });
  const sentMine = sel.filter((x) => k.submittedIn(x, c.period));
  addSet(b, 'sent-range', { kind: 'app', title: `Sent to the client ${c.word}`, ids: ids(sentMine) });
  b.top = [
    tile('added-range', `Added ${c.word}`, addedMine.length, 'range', { drill: 'added-range', zero: `Nobody added ${c.word}` }),
    tile('sent-range', `Sent to client ${c.word}`, sentMine.length, 'range', { drill: 'sent-range', zero: `Nothing sent ${c.word}` }),
    k.T.interviews(`My interviews ${c.word}`),
    k.T.willJoin(),
    tile('my-joins', `My joinings ${c.word}`, myJoinIds.length, 'range', { drill: 'my-joins', zero: `No joinings ${c.word}`, ...(myLeft ? { stillWorking: myJoinIds.length, left: myLeft } : {}) }),
  ];
  // MY MISSED ITEMS (user, 2026-10-12): what I missed - follow-ups, tasks and to-dos, late steps, feedback not recorded, calls not made - with an Open button each.
  // The box asks for its own rows (GET /pending-work/my-missed, utils/missedItems.js), so the reminders have a place to land.
  const missedBox = { id: 'missed', type: 'missed', size: 'full', title: 'My missed items' };
  b.widgets = [kpis(b.top), missedBox, tasks, iv, fb, jobsW, target];
  myTaskGreeting(b, mine);
  b.extras.push({ id: 'daily-report', label: 'My daily report', button: true, to: '/reports/my-results' });
}

// ---- BDE — "are my clients happy?" -------------------------------------------------------
// THE BDE TEAM (user, 2026-10-12): the BDE TL's "BDE team" box. The people are the BDE team from HRMS
// (utils/bdeTeam.js: active employees of the BDE department / BDE seats, never a recruiter, never anyone
// who only reports to her by name). What it shows is BDE WORK, not recruiter workload:
//   Clients          the clients they own (Owner BDE / second BDE / assigned)
//   Open jobs        the jobs they raised that are live; Awaiting approval = their job requests still draft
//   Waiting / Due today / Late   the follow-ups and client steps waiting on THAT client manager
// A client manager with nothing shows 0, never somebody else's work.
async function bdeTeamWidget(c, b, k) {
  const team = await require('./bdeTeam').bdeTeamMembers({ includeTest: isTest(c.user && c.user.name) }); // eslint-disable-line global-require
  const members = team.members.filter((m) => m.userId);
  const idList = members.map((m) => m.userId);
  const byApp = new Map(k.live.map((x) => [x.a.id, x]));
  const [fus, reqs, clients] = idList.length ? await Promise.all([
    prisma.applicationFollowUp.findMany({ where: { completedAt: null, OR: [{ ownerUserId: { in: idList } }, { bdeUserId: { in: idList } }] }, select: { applicationId: true, ownerUserId: true, bdeUserId: true, dueDate: true } }),
    prisma.requirement.findMany({ where: { bdeId: { in: idList }, internal: false }, select: { bdeId: true, status: true } }),
    prisma.client.findMany({ where: { OR: [{ bdeOwner: { not: null } }, { secondaryBde: { not: null } }] }, select: { id: true, bdeOwner: true, secondaryBde: true } }),
  ]) : [[], [], []];
  const scoped = await prisma.user.findMany({ where: { id: { in: idList } }, select: { id: true, atsScopeClients: true } });
  const lcn = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const today = c.today;
  const rows = members.map((m) => {
    const mine = new Map(); // application id -> 'late' | 'today' | 'wait'
    const mark = (id, st) => { const rank = { late: 3, today: 2, wait: 1 }; if (!mine.has(id) || rank[st] > rank[mine.get(id)]) mine.set(id, st); };
    k.live.forEach((x) => {
      if (x.na && x.na.dueStatus === 'stale') return;
      const owner = (x.na && x.na.ownerUserId === m.userId) || (x.who.bde && x.who.bde.userId === m.userId);
      if (owner) mark(x.a.id, x.na && x.na.dueStatus === 'overdue' ? 'late' : x.na && x.na.dueStatus === 'due_today' ? 'today' : 'wait');
    });
    fus.filter((fu) => (fu.ownerUserId === m.userId || fu.bdeUserId === m.userId) && byApp.has(fu.applicationId)).forEach((fu) => {
      const d = String(fu.dueDate || '').slice(0, 10);
      mark(fu.applicationId, d && d < today ? 'late' : d === today ? 'today' : 'wait');
    });
    const pick = (st) => [...mine.entries()].filter(([, v]) => (st ? v === st : true)).map(([id]) => byApp.get(id)).filter(Boolean);
    const all = pick(); const late = pick('late'); const due = pick('today');
    const drill = (key, word, list) => (list.length ? addSet(b, `teamb-${m.userId}-${key}`, { kind: 'app', title: `${m.name} — ${word}`, ids: ids(list), extra: extraOf(list) }) : null);
    const nm = lcn(m.name);
    const scopedIds = new Set(String(((scoped.find((u) => u.id === m.userId) || {}).atsScopeClients) || '').split(',').map((v) => v.trim()).filter(Boolean));
    const owned = clients.filter((cl) => lcn(cl.bdeOwner) === nm || lcn(cl.secondaryBde) === nm || scopedIds.has(cl.id)).length;
    const myReqs = reqs.filter((r) => r.bdeId === m.userId);
    const pending = all.length;
    return {
      key: `u:${m.userId}`, userId: m.userId, name: m.seatLabel ? `${m.name} · ${m.seatLabel}` : m.name,
      clients: owned, jobs: myReqs.filter((r) => V.REQUIREMENT_LIVE_STATUSES.includes(r.status)).length, approvals: myReqs.filter((r) => r.status === 'DRAFT').length,
      pending, dueToday: due.length, overdue: late.length, showZero: true,
      drills: { pending: drill('pending', 'waiting', all), dueToday: drill('dueToday', 'due today', due), overdue: drill('overdue', 'late', late) },
      onTime: pending ? Math.round(((pending - late.length) / pending) * 100) : 100,
    };
  }).sort((x, y) => y.overdue - x.overdue || y.pending - x.pending || String(x.name).localeCompare(String(y.name)));
  return {
    id: 'team', type: 'team', size: 'full', title: 'BDE team',
    groups: rows.length ? [{ id: 'bde', title: 'Client managers (BDE team)', total: rows.length, rows }] : [],
    to: '/ats/team', toLabel: `View all ${rows.length} →`,
    zero: 'No client managers in the BDE department yet.',
  };
}

async function bdeHome(c, b, k) {
  const { rows, sel, openJobs, T, clientDecision } = k;
  // A picked department: only clients of that department (their own department,
  // or a job of theirs in it) — user, 2026-10-05.
  const wantDepts = c.f.department ? new Set(MPH.parseMulti(c.f.department).map((d) => (d === '__none__' ? '' : d))) : null;
  const deptClients = wantDepts === null ? null : new Set(k.w.reqs.filter((r) => wantDepts.has(r.department || '')).map((r) => r.clientId));
  const myClients = (await prisma.client.findMany({ where: clientWhere(c.user), select: { id: true, name: true, agreementStatus: true, status: true, createdAt: true, ownerDepartment: true } })).filter((x) => !isTest(x.name))
    .filter((x) => !c.f.clientId || MPH.multiHas(c.f.clientId, x.id))
    .filter((x) => !c.f.__req || k.w.reqs.some((r) => r.clientId === x.id && c.f.__req.ids.has(r.id)))
    .filter((x) => !c.f.__cand || k.w.reqs.some((r) => r.clientId === x.id && c.f.__cand.reqIds.has(r.id)))
    .filter((x) => !c.f.candidateId || k.w.reqs.some((r) => r.clientId === x.id && MPH.parseMulti(c.f.candidateId).some((id) => ((k.w.reqCands && k.w.reqCands.get(r.id)) || new Set()).has(id))))
    .filter((x) => !deptClients || wantDepts.has(x.ownerDepartment || '') || deptClients.has(x.id));
  const submitted = rows.filter((x) => CLIENT_CHAIN.includes(x.a.stage) && !x.internal);
  addSet(b, 'submitted', { kind: 'app', title: 'People sent to clients (in process)', ids: ids(submitted), extra: extraOf(submitted) });
  addSet(b, 'my-clients', { kind: 'client', title: 'My clients', rows: myClients.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus) })) });
  b.top = [
    tile('clients', 'My clients', myClients.length, 'now', { drill: 'my-clients', zero: 'No clients yet' }),
    T.openJobs(),
    tile('submitted', 'Sent to client', submitted.length, 'now', { drill: 'submitted', zero: 'Nobody sent yet' }),
    tile('client-feedback', 'Client has not replied', clientDecision.length, 'now', { drill: 'client-feedback', zero: 'Every client has replied' }),
    T.selected('Selected'),
    T.willJoin(),
    // the picked days (2026-11-20: every tile here was "now", so a BDE's date filter changed nothing in the number row)
    T.interviews(`Interviews ${c.word}`),
    T.joined(`Joined ${c.word}`),
  ];
  const liveJobClientIds = new Set(openJobs.filter((r) => !r.internal).map((r) => r.clientId));
  const unsigned = myClients.filter((x) => liveJobClientIds.has(x.id) && !V.agreementIsSigned(x.agreementStatus));
  const jobsPer = new Map();
  openJobs.forEach((r) => { if (r.clientId) jobsPer.set(r.clientId, (jobsPer.get(r.clientId) || []).concat(r.id)); });
  addSet(b, 'agreement-pending', { kind: 'client', title: 'Unsigned agreements (clients with open requirements)', rows: unsigned.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus), openJobs: (jobsPer.get(x.id) || []).length })) });
  const fbW = listWidget(b, 'client-fb', 'Client has not replied', clientDecision.sort((x, y) => String(x.na.dueAt || '').localeCompare(String(y.na.dueAt || ''))), { zero: 'Every client has replied', setId: 'client-feedback-list' });
  const unsignedW = {
    id: 'unsigned', type: 'clients', size: 'half', title: 'Unsigned agreements', total: unsigned.length, drill: 'agreement-pending', zero: 'All agreements are signed',
    rows: unsigned.slice(0, 5).map((x) => ({ id: x.id, name: x.name, sub: V.agreementStatusLabel(x.agreementStatus), to: c.clientDesk ? `/clients/${x.id}` : null })),
  };
  const perClient = myClients.map((x) => ({ id: x.id, name: x.name, jobs: jobsPer.get(x.id) || [] })).filter((x) => x.jobs.length).sort((x, y) => y.jobs.length - x.jobs.length);
  const perW = {
    id: 'per-client', type: 'clients', size: 'half', title: 'Open requirements per client', total: perClient.length, zero: 'No open requirements',
    rows: perClient.slice(0, 5).map((x) => ({ id: x.id, name: x.name, count: x.jobs.length, drill: addSet(b, `cl-${x.id}-jobs`, { kind: 'req', title: `${x.name} — open requirements`, ids: x.jobs }) })),
  };
  const leads = myClients.filter((x) => inPeriod(msOf(x.createdAt), c.period));
  addSet(b, 'new-clients', { kind: 'client', title: `New clients ${c.word}`, rows: leads.map((x) => ({ id: x.id, name: x.name, agreement: V.agreementStatusLabel(x.agreementStatus) })) });
  const leadsW = {
    id: 'leads', type: 'clients', size: 'half', title: `New clients ${c.word}`, total: leads.length, drill: 'new-clients', zero: `No new clients ${c.word}`,
    rows: leads.slice(0, 5).map((x) => ({ id: x.id, name: x.name, sub: V.agreementStatusLabel(x.agreementStatus), to: c.clientDesk ? `/clients/${x.id}` : null })),
  };
  // FOLLOW-UPS DUE (user, 2026-10-09): the client chases that are due today or
  // late: their own clients' people, where the next step is the BDE's.
  const chase = k.live.filter((x) => !x.internal && x.na && x.na.ownerRole === 'BDE' && ['overdue', 'due_today'].includes(x.na.dueStatus))
    .sort((x, y) => String(x.na.dueAt || '').localeCompare(String(y.na.dueAt || '')));
  const chaseW = listWidget(b, 'followups-due', 'Follow-ups due', chase, { zero: 'No follow-ups due. All caught up', setId: 'followups-due-list', setTitle: 'Follow-ups due' });
  // MY MEETINGS: the client interviews coming up on their clients' jobs (today
  // and the next 7 days), in time order.
  const meetEnd = addDays(c.today, 7);
  const meetings = k.sel.filter((x) => !x.pre && !x.internal && x.a.interviewAt && liveInterview(x.a)
    && x.a.interviewAt && NA.istDay(x.a.interviewAt) >= c.today && NA.istDay(x.a.interviewAt) <= meetEnd)
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt));
  const meetW = listWidget(b, 'my-meetings', 'My meetings', meetings, { zero: 'No client interviews in the next 7 days', setId: 'my-meetings-list', setTitle: 'My meetings: client interviews, next 7 days' });
  // BD PERFORMANCE: the BDE's own business this period: clients won, jobs raised, joinings.
  const jobsRaised = k.reqs.filter((r) => !r.internal && inPeriod(msOf(r.createdAt), c.period));
  addSet(b, 'jobs-raised', { kind: 'req', title: `Requirements raised ${c.word}`, ids: jobsRaised.map((r) => r.id) });
  const joinedNow = k.sel.filter((x) => !x.internal && joinedSince(x, c.period.from, c.period.to, c.period.key === 'all'));
  addSet(b, 'bd-joined', { kind: 'app', title: `Joined ${c.word}`, ids: ids(joinedNow) });
  const perfLines = [
    line('new-clients', `New clients ${c.word}`, leads.length, { drill: 'new-clients', tone: 'blue', button: 'Open' }),
    line('jobs-raised', `Requirements raised ${c.word}`, jobsRaised.length, { drill: 'jobs-raised', tone: 'blue', button: 'Open' }),
    line('bd-joined', `People joined ${c.word}`, joinedNow.length, { drill: 'bd-joined', tone: 'green', button: 'Open' }),
  ].filter((l) => l.count > 0);
  const perfW = { id: 'bd-performance', type: 'lines', size: 'half', title: `BD performance ${c.word}`, lines: perfLines, more: 0, empty: `Nothing yet ${c.word}. A new client or a new requirement shows up here.` };
  // CLIENT WORK (user, 2026-10-10): everything waiting on the clients in one box, each line opening its list
  // (the same numbers as the BDE digest — utils/clientWork.js).
  let cwW = null;
  try {
    // eslint-disable-next-line global-require
    const CW = require('./clientWork');
    const cw = await CW.bdePending(c.user, { load: { today: c.today, world: k.w, live: k.live, notMoving: new Map() } });
    const L = cw.lists;
    addSet(b, 'cw-noreply', { kind: 'app', title: `Client has not replied for ${cw.feedbackDays}+ days`, ids: L.noReply.map((i) => i.applicationId), extra: new Map(L.noReply.map((i) => [i.applicationId, { note: `Waiting ${i.waitedDays} days`, tone: 'amber' }])) });
    addSet(b, 'cw-feedback', { kind: 'app', title: 'Interview done, no client feedback', ids: L.feedback.map((i) => i.applicationId) });
    addSet(b, 'cw-shortlisted', { kind: 'app', title: 'Interviews to book: client shortlisted, no interview fixed yet', ids: L.shortlisted.map((i) => i.applicationId), extra: new Map(L.shortlisted.filter((i) => i.requestedBy).map((i) => [i.applicationId, { note: `Interview requested by ${i.requestedBy}`, tone: 'blue' }])) });
    addSet(b, 'cw-agreements', { kind: 'client', title: 'Agreements not signed (clients with open requirements)', rows: L.agreement.map((i) => ({ id: i.clientId, name: i.client, agreement: i.notSent ? 'Not sent yet' : i.agreement })) });
    addSet(b, 'cw-requests', { kind: 'req', title: 'Requirement requests waiting to be opened', ids: L.requests.map((i) => i.requirementId) });
    const cwLines = [
      line('cw-noreply', `Client has not replied for ${cw.feedbackDays}+ days`, cw.counts.noReply, { drill: 'cw-noreply', tone: 'amber', button: 'Chase' }),
      line('cw-feedback', 'Interview done, no client feedback', cw.counts.feedback, { drill: 'cw-feedback', tone: 'amber', button: 'Ask' }),
      line('cw-shortlisted', 'Interviews to book (client shortlisted)', cw.counts.shortlisted, { drill: 'cw-shortlisted', tone: 'blue', button: 'Book', sub: L.shortlisted.some((i) => i.requestedBy) ? `${L.shortlisted.filter((i) => i.requestedBy).length} asked for by a recruiter` : undefined }),
      line('cw-agreements', 'Agreements not signed', cw.counts.agreement, { drill: 'cw-agreements', tone: 'red', button: 'Open', sub: cw.counts.agreementNotSent ? `${cw.counts.agreementNotSent} not sent yet` : undefined }),
      line('cw-requests', 'Requirement requests waiting to be opened', cw.counts.requests, { drill: 'cw-requests', tone: 'blue', button: 'Open' }),
      line('cw-logins', 'Client logins waiting for approval', cw.counts.logins, { to: L.logins[0] ? `/clients/${L.logins[0].clientId}` : '/clients', tone: 'blue', button: 'Open' }),
      line('cw-invoices', 'Invoices past due (for your information)', cw.counts.invoices, { to: L.invoices[0] ? `/clients/${L.invoices[0].clientId}?tab=performance` : '/clients', tone: 'grey', button: 'See' }),
    ].filter((l) => l.count > 0);
    cwW = { id: 'client-work', type: 'lines', size: 'half', title: 'Client work waiting', lines: cwLines, more: 0, empty: 'Nothing is waiting on your clients. All caught up.' };
  } catch (err) { console.error('[atsHome] client work failed:', err.message); } // eslint-disable-line no-console
  // MY BUSINESS WORKSPACE (user spec 2026-10-10): four tiles (my clients, my jobs, follow-ups due, my pending requests)
  // and the quick-action buttons, from the real records (utils/clientBusiness.js). The BDE TL keeps the team page.
  let wsW = null;
  if (!isBdeTl(c.user)) {
    try {
      // eslint-disable-next-line global-require
      const ws = await require('./clientBusiness').workspaceFor(c.user);
      wsW = {
        id: 'workspace', type: 'workspace', size: 'full', title: 'My Business Workspace', ws,
        tiles: [
          { id: 'clients', label: 'My clients', count: ws.counts.clients, sub: `Desk clients: ${ws.counts.deskClients}`, to: '/clients?view=mine' },
          { id: 'jobs', label: 'My requirements', count: ws.counts.requirements, sub: ws.counts.requirementsPaused ? `${ws.counts.requirementsPaused} paused` : (ws.counts.requirements ? 'Open and waiting' : 'No requirements yet'), to: '/requirements' },
          { id: 'followups', label: 'Follow-ups due', count: ws.counts.followUpsDue, tone: ws.counts.followUpsDue ? 'amber' : 'green', sub: ws.counts.followUpsDue ? `${ws.counts.followUpsClient} client · ${ws.counts.followUpsPeople} candidate` : 'Nothing due today', to: '/clients?panel=followups' },
          { id: 'pending', label: 'Pending approvals', count: ws.counts.pending, tone: ws.counts.pending ? 'amber' : 'green', sub: ws.counts.pending ? 'Waiting for a Manager or Admin' : 'Nothing waiting', to: '/clients?panel=requests' },
        ],
      };
    } catch (err) { console.error('[atsHome] workspace failed:', err.message); } // eslint-disable-line no-console
  }
  const widgets = [...(wsW ? [wsW] : []), kpis(b.top), ...(cwW ? [cwW] : []), fbW, chaseW, meetW, perfW, unsignedW, perW, leadsW];
  if (isBdeTl(c.user)) widgets.splice(1, 0, await bdeTeamWidget(c, b, k));
  b.widgets = widgets;
  const me = { id: c.user.id, atsRole: c.s.atsRole };
  myTaskGreeting(b, k.live.filter(({ a, na }) => NA.needsActionBy(a, na, me))
    .sort((x, y) => String(x.na.dueAt || '9999').localeCompare(String(y.na.dueAt || '9999'))));
  void sel;
}

// ---- Internal HR (internal hiring) ------------------------------------------------------------
async function hrHome(c, b, k) {
  const { rows, sel, openJobs } = k;
  const internal = rows.filter((x) => x.internal);
  const liveInt = internal.filter((x) => x.na.dueStatus !== 'stale');
  const positions = openJobs.filter((r) => r.internal || r.hiringType === INTERNAL_HIRE);
  addSet(b, 'positions', { kind: 'req', title: 'Open internal positions', ids: positions.map((r) => r.id) });
  const toReview = liveInt.filter(({ a }) => REVIEW_STAGES.includes(a.stage) || a.stage === 'AI_INTERVIEW_REQUIRED' || a.stage === 'AI_INTERVIEW_SCHEDULED');
  addSet(b, 'to-review', { kind: 'app', title: 'People to check', ids: ids(toReview), extra: extraOf(toReview) });
  const offers = internal.filter(({ a }) => ['SELECTED', 'OFFER'].includes(a.stage));
  addSet(b, 'offers', { kind: 'app', title: 'Offers pending', ids: ids(offers), extra: extraOf(offers) });
  const joining = internal.filter(({ a }) => a.stage === 'OFFER_ACCEPTED');
  addSet(b, 'joining', { kind: 'app', title: 'Waiting to join', ids: ids(joining), extra: extraOf(joining) });
  const ivInt = sel.filter((x) => x.internal && x.a.interviewAt && liveInterview(x.a) && inDay(msOf(x.a.interviewAt), c.today));
  addSet(b, 'iv-internal', { kind: 'app', title: 'Internal interviews today', ids: ids(ivInt) });
  b.top = [
    tile('positions', 'Open positions', positions.length, 'now', { drill: 'positions', zero: 'No open positions' }),
    tile('to-review', 'People to check', toReview.length, 'now', { drill: 'to-review', zero: 'Nobody to check' }),
    tile('iv-internal', 'Interviews today', ivInt.length, 'now', { drill: 'iv-internal', zero: 'No interviews today' }),
    tile('offers', 'Offers pending', offers.length, 'now', { drill: 'offers', zero: 'No offers pending' }),
    tile('joining', 'Waiting to join', joining.length, 'now', { drill: 'joining', zero: 'Nobody waiting to join' }),
    k.T.willJoin(),
    k.T.interviews(`Interviews ${c.word}`),
    k.T.joined(`Joined ${c.word}`),
  ];
  const att = { id: 'attention', type: 'lines', size: 'half', title: 'Needs attention', ...topLines([
    line('offers', 'Offers pending', offers.length, { button: 'Open', drill: 'offers', tone: 'blue' }),
    line('joining', 'Waiting to join', joining.length, { button: 'Confirm', drill: 'joining', tone: 'blue' }),
  ]), empty: 'Nothing needs attention. All caught up 🎉' };
  const weekEnd = addDays(c.today, 6);
  const thisWeek = internal.filter(({ a }) => { const d = String(a.joiningDate || '').slice(0, 10); return d >= c.today && d <= weekEnd; });
  const jw = listWidget(b, 'joining-week', 'Joining this week', thisWeek, { zero: 'Nobody joins this week' });
  b.widgets = [kpis(b.top), att, jw, funnel(c, b, sel, { title: 'Internal hiring progress' })];
}

// Money is slow to change: one read per login + filters per minute (its lists
// are kept with it, so the numbers still open them).
const PANEL_MEMO = new Map();
async function memoPanel(name, c, b, fn) {
  const key = `${name}|${c.user.id}|${JSON.stringify(c.f)}|${c.f.__req ? JSON.stringify(c.f.__req.rq) : ''}|${c.f.__cand ? JSON.stringify(c.f.__cand.cq) : ''}|${c.period.from}|${c.period.to}`;
  const hit = PANEL_MEMO.get(key);
  if (hit && Date.now() - hit.at < 60000) {
    hit.sets.forEach((v, kk) => b.sets.set(kk, v));
    return hit.panel;
  }
  const before = new Set(b.sets.keys());
  const panel = await fn(c, b);
  const sets = new Map([...b.sets.entries()].filter(([kk]) => !before.has(kk)));
  PANEL_MEMO.set(key, { at: Date.now(), panel, sets });
  if (PANEL_MEMO.size > 60) PANEL_MEMO.delete(PANEL_MEMO.keys().next().value);
  return panel;
}

// The Admin health dot (top bar): problems + where to fix them.
async function healthDot(user) {
  const { can } = require('../middleware/auth'); // eslint-disable-line global-require
  if (!await can(user, null, 'dashboard', 'System Alerts', 'view')) return { show: false };
  const h = await healthRows();
  return { show: true, problems: h.problems, rows: h.rows.slice(0, 8), to: '/admin/integrations' };
}

// ===========================================================================
// WHAT'S HAPPENING (user feedback 2026-10-05 on Company · Education: "when I
// select a department, the TLs should come, the open requirements should
// come; clicking a requirement should show who is handling it; everything
// happening in the whole company should be on the dashboard"). Shown on the
// page, not in More: Today · Departments (All view) · Team leads · Open jobs.
// The Team leads rows, the Open jobs rows and one job's detail load on their
// own through homeList's special sets "__tls", "__jobs" and "__job:<id>",
// from the same board (b.kx = this request's filters + rows), so a number
// and its list are always the same rows.
// ===========================================================================
// 'On this job' = every person put on the job; each later step counts the people who reached it OR went further.
const STEP5 = ['On this requirement', 'Sent to client', 'Interview', 'Selected', 'Joined'];
// How far a person on a job got (0 Added … 4 Joined): now OR in their history;
// an interview date counts as proof of the interview (old imported trackers).
function stepLevel(x) {
  const hit = (set) => set.includes(x.a.stage) || x.evs.some((e) => set.includes(e.to));
  if (hit(JOINED) && !JRULE.excluded(x.a.id)) return 4;
  if (hit(SELECTED_ON)) return 3;
  const ivDead = ['CANCELLED', 'NO_SHOW'].includes(String(x.a.interviewStatus || '').toUpperCase()) && x.a.stage !== 'INTERVIEW_COMPLETED' && !x.evs.some((e) => e.to === 'INTERVIEW_COMPLETED');
  if (!ivDead && (hit(INTERVIEW_ON) || (x.a.interviewAt && liveInterview(x.a)))) return 2;
  if (hit(CLIENT_CHAIN)) return 1;
  return 0;
}
const stepCounts = (apps) => {
  const s = [0, 0, 0, 0, 0];
  apps.forEach((x) => { const lv = stepLevel(x); for (let i = 0; i <= lv; i += 1) s[i] += 1; });
  return s;
};
const userName = (id) => (id ? (NA.snapshot().activeUsers || new Map()).get(id) || null : null);

// TODAY: what happened today (always today, whatever the date filter), each opening its list.
function todayWidget(c, b, k) {
  if (rangedOf(c) && !(c.period.from <= c.today && c.today <= c.period.to)) return null; // dates that do not include today: no "Today" box
  const day = { from: c.today, to: c.today };
  const bulk = NA.snapshot().bulkDays || new Set();
  const sel = k.sel.filter((x) => !x.pre);
  const list = [
    ['added', 'Added today', 'People added to a requirement today (not bulk imports).', sel.filter((x) => inDay(capAt(x, msOf(x.a.createdAt)), c.today) && !(NA.snapshot().importDays || new Set()).has(NA.istDay(x.a.createdAt))), 'blue'],
    ['sent', 'Sent to client today', 'People moved to "Sent to client" today.', sel.filter((x) => k.submittedIn(x, day)), 'blue'],
    ['interviews', 'Interviews today', 'Interviews booked for today.', sel.filter((x) => x.a.interviewAt && liveInterview(x.a) && inDay(msOf(x.a.interviewAt), c.today)), 'blue'],
    ['offers', 'Selected / offer today', 'People selected or given an offer today.', sel.filter((x) => enteredIn(x, SELECTED_NOT_JOINED, day)), 'orange'],
    ['joined', 'Joined today', 'People who joined today.', k.sel.filter((x) => joinedSince(x, c.today, c.today)), 'green'],
  ];
  const dept = b.department;
  return {
    id: 'today', type: 'today', size: 'full', title: dept ? `Today in ${dept}` : 'Today in the company',
    items: list.map(([id, label, hint, rows, tone]) => ({
      id, label, hint, tone, value: rows.length,
      drill: addSet(b, `today-${id}`, { kind: 'app', title: label, ids: ids(rows), extra: extraOf(rows.filter((x) => x.na)) }),
    })),
  };
}

// THE OPEN JOBS rows (one per open job = the "Open jobs" card = Jobs › Open
// with the same filters), with the people on each job by step.
// MY TEAM board (user, 2026-10-12, "looking too clumsy"): every row also says what
// the viewer must DO about the job (bucket: needs / progress / waiting / done),
// who the client manager is, how many people wait for the client, the coming
// interviews and how late the oldest late person is. The old fields are unchanged.
const BUCKETS = ['needs', 'progress', 'waiting', 'idle', 'done'];
const DONE_DAYS = 14;
// What the viewer must do about a job. An old job nobody works on (the imported backlog) is not
// "needs you" unless the viewer leads it: it sits in "Not started yet" so it cannot bury the real work.
function bucketOf(r, ownsIt) {
  if (r.late > 0 || r.ivSoon > 0 || (r.noRecruiter && (!r.backlog || ownsIt))) return 'needs';
  if (r.noRecruiter) return 'idle';
  return r.waitingAll ? 'waiting' : 'progress';
}
function jobsIndex(b) {
  if (b._jobs) return b._jobs;
  const { c, k } = b.kx;
  const by = new Map();
  k.sel.forEach((x) => {
    if (x.pre) return;
    const id = x.a.requirementId;
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(x);
  });
  b._jobApps = by;
  const today = c.today;
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, 6);
  const dayNo = (day) => Math.floor(new Date(`${day}T00:00:00Z`).getTime() / DAY);
  const shape = (r) => {
    const apps = by.get(r.id) || [];
    const internal = !!r.internal || r.hiringType === INTERNAL_HIRE;
    const recIds = [...new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((v) => String(v || '').trim()).filter(Boolean))];
    const named = recIds.map((id) => ({ id, name: userName(id) || (r.recruiterId === id && r.recruiter ? r.recruiter.name : null) })).filter((p) => p.name && !isTest(p.name));
    const liveApps = apps.filter((x) => x.live && x.na);
    const lateApps = liveApps.filter((x) => x.na.dueStatus === 'overdue');
    const ivDays = liveApps.filter((x) => x.a.interviewAt && liveInterview(x.a)).map((x) => NA.istDay(x.a.interviewAt)).filter(Boolean);
    const row = {
      id: r.id, reqCode: r.reqCode || null, title: r.title || '—', department: r.department || null, priority: r.priority || null,
      client: internal ? 'TeamLink Internal' : (r.client ? r.client.name : null),
      clientId: b.clientDesk && !internal ? r.clientId || null : null,
      location: r.location || null,
      tlId: r.tlId || null, tl: userName(r.tlId) || (typeof r.tl === 'string' ? r.tl : null) || null,
      extraTlIds: require('./reqTeamLeads').extrasOf(r.id), // other team leads on the job (2026-10-14) // eslint-disable-line global-require
      bde: internal ? null : (userName(r.bdeId) || (r.client && r.client.bdeOwner) || null),
      recruiters: named.map((p) => p.name),
      recruiterIds: named.map((p) => p.id),
      createdAt: r.createdAt, ageDays: r.createdAt ? Math.max(0, Math.floor((Date.now() - msOf(r.createdAt)) / DAY)) : null,
      openings: r.openings ?? null,
      steps: stepCounts(apps),
      inProcess: apps.filter((x) => !NOT_ACTIVE.includes(x.a.stage)).length,
      late: apps.filter((x) => x.live && x.na && x.na.dueStatus === 'overdue').length,
      // --- the My Team board ---
      waiting: liveApps.filter((x) => x.na.waitingOn === 'Client').length,
      ivSoon: ivDays.filter((d) => d >= today && d <= tomorrow).length,
      ivWeek: ivDays.filter((d) => d >= today && d <= weekEnd).length,
      lateDays: lateApps.reduce((m, x) => Math.max(m, x.na.dueAt ? dayNo(today) - dayNo(x.na.dueAt) : 0), 0),
      noRecruiter: !named.length,
    };
    row.waitingAll = liveApps.length > 0 && row.waiting === liveApps.length;
    row.backlog = isBacklogJob(r);
    row.bucket = bucketOf(row, false);
    return row;
  };
  b._jobs = k.openJobs.map(shape);
  // Done recently: jobs CLOSED in the last two weeks (not part of the open-jobs total).
  const since = Date.now() - DONE_DAYS * DAY;
  b._jobsDone = k.reqs.filter((r) => r.status === 'CLOSED' && msOf(r.updatedAt) >= since).map((r) => ({
    ...shape(r), bucket: 'done', closedAt: r.updatedAt || null,
  }));
  return b._jobs;
}
const JOB_SORTS = {
  late: (x, y) => y.late - x.late || y.inProcess - x.inProcess,
  busy: (x, y) => y.inProcess - x.inProcess || y.late - x.late,
  newest: (x, y) => msOf(y.createdAt) - msOf(x.createdAt),
  oldest: (x, y) => msOf(x.createdAt) - msOf(y.createdAt),
  title: (x, y) => String(x.title).localeCompare(String(y.title)),
  // MY TEAM: the job that most needs the viewer first (late, then no recruiter, then interviews coming).
  attention: (x, y) => (y.late > 0) - (x.late > 0) || y.lateDays - x.lateDays || y.late - x.late
    || (y.noRecruiter - x.noRecruiter) || y.ivSoon - x.ivSoon || y.inProcess - x.inProcess,
};
// The four cascading filters of the board (Department · Client · Team lead · Recruiter).
const NONE = '__none__';
const JOB_FACETS = {
  department: { keys: (r) => [r.department || NONE], label: (v) => (v === NONE ? 'No department' : v), q: 'd_dept' },
  client: { keys: (r) => [r.client || NONE], label: (v) => (v === NONE ? 'No client' : v), q: 'd_client' },
  tl: { keys: (r) => [r.tlId || NONE], label: (v, r) => (v === NONE ? 'No team lead yet' : (r.tl || 'Team lead')), q: 'd_tl' },
  rec: { keys: (r) => (r.recruiterIds.length ? r.recruiterIds : [NONE]), label: (v, r) => (v === NONE ? 'No recruiter yet' : (r.recruiters[r.recruiterIds.indexOf(v)] || 'Recruiter')), q: 'd_rec' },
};
async function jobsList(user, b, q) {
  const s = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  const all = jobsIndex(b);
  let rows = all;
  const tlId = s(q.d_tlid);
  let title = 'Open requirements';
  if (tlId) {
    const t = await tlsList(user, b);
    const set = b._tlJobs.get(tlId);
    rows = rows.filter((r) => (set ? set.has(r.id) : (r.tlId === tlId || (r.extraTlIds || []).includes(tlId))));
    const who = t.rows.find((r) => r.id === tlId);
    title = `Open requirements — ${who ? who.name : 'team lead'}`;
  }
  // the dashboard's Open requirements box with a date range picked: the open ones added in the dates (the team lead lists and the board keep every one)
  const kOpen = b.kx && b.kx.k;
  if (!tlId && s(q.d_view) !== 'board' && kOpen && kOpen.openIn && kOpen.openIn !== kOpen.openJobs) {
    const keep = new Set(kOpen.openIn.map((r) => r.id));
    rows = rows.filter((r) => keep.has(r.id));
    title = `Open requirements added ${b.kx.c.word}`;
  }
  const scoped = rows.length;
  const term = s(q.d_q).toLowerCase();
  // Opened on From / To (IST days, both ends included; founder 2026-11-20: a date range on every list)
  const oFrom = dateRange.validIso(s(q.d_from)) ? s(q.d_from) : '';
  const oTo = dateRange.validIso(s(q.d_to)) ? s(q.d_to) : '';
  const opened = (r) => { if (!oFrom && !oTo) return true; const day = r.createdAt ? dateRange.istDayOf(r.createdAt) : null; return !!day && (!oFrom || day >= oFrom) && (!oTo || day <= oTo); };
  if (oFrom || oTo) rows = rows.filter(opened);
  // THE BDE TEAM (client managers and their lead) sees BDE work per client, never the recruiter / team lead.
  const noPeople = b.layout === 'bde';
  const strip = (r) => (noPeople ? { ...r, tl: null, tlId: null, recruiters: [], recruiterIds: [] } : r);
  // The client's OLD names (ClientAlias) are searched too (the row still shows the official name).
  const oldNames = term ? await require('./clientSearch').aliasNameMap().catch(() => new Map()) : new Map(); // eslint-disable-line global-require
  const matchTerm = (r) => [r.title, r.reqCode, r.client, ...(oldNames.get(String(r.client || '').trim().toLowerCase()) || []), ...(noPeople ? [r.bde] : [r.tl, r.bde, ...r.recruiters])].some((v) => v && String(v).toLowerCase().includes(term));
  const sort = JOB_SORTS[s(q.d_sort)] ? s(q.d_sort) : 'late';
  const size = Math.max(5, Math.min(100, Number(q.d_size) || 5));
  const page = Math.max(1, Math.min(10000, Number(q.d_page) || 1));
  const board = s(q.d_view) === 'board';
  const out = { id: '__jobs', kind: 'jobs', title, total: scoped, sort, search: term, page, pageSize: size, steps: STEP5 };
  if (!board && !s(q.d_bucket) && !s(q.d_flag) && !Object.values(JOB_FACETS).some((f) => MPH.hasMulti(q[f.q]))) {
    // The classic flat list (unchanged).
    if (term) rows = rows.filter(matchTerm);
    rows = [...rows].sort((x, y) => JOB_SORTS[sort](x, y) || String(x.title).localeCompare(String(y.title)));
    return { ...out, peopleHidden: noPeople, filtered: rows.length, rows: rows.slice((page - 1) * size, page * size).map(strip), _all: rows };
  }

  // ---- the board: filters, tiles, sections ----------------------------------------------------
  const { c } = b.kx;
  const facetKeys = Object.keys(JOB_FACETS).filter((key) => !(noPeople && (key === 'tl' || key === 'rec')));
  const done = (b._jobsDone || []).filter((r) => (!tlId || r.tlId === tlId) && opened(r));
  const pool = [...rows, ...done];
  // "Jobs I handle": the viewer's own team lead jobs (a TL), else everything in their area.
  let mineIds = null;
  let mineLabel = 'Open requirements';
  try {
    const TW = require('./teamWorkload'); // eslint-disable-line global-require
    const tw = await TW.teamWorld(user);
    const me = (tw.people || []).find((p) => p.id === user.id && p.role === 'TL');
    if (me) { mineIds = new Set(TW.personSets(tw, me).requirements.ids); mineLabel = 'Requirements I handle'; }
  } catch { /* the board still works without it */ }
  const ownsIt = (r) => (mineIds ? mineIds.has(r.id) : (r.tlId === user.id || (r.extraTlIds || []).includes(user.id)));
  pool.forEach((r) => { if (r.bucket !== 'done') r.bucket = bucketOf(r, ownsIt(r)); });
  const fv = {};
  // several values per filter (founder 2026-11-20: checkboxes everywhere): OR inside one filter, AND across filters
  Object.entries(JOB_FACETS).forEach(([key, f]) => { fv[key] = facetKeys.includes(key) ? MPH.parseMulti(q[f.q]) : []; });
  const hit = (r, skip) => Object.entries(JOB_FACETS).every(([key, f]) => key === skip || !fv[key].length || f.keys(r).some((v) => fv[key].includes(v)));
  const facets = {};
  Object.entries(JOB_FACETS).filter(([key]) => facetKeys.includes(key)).forEach(([key, f]) => {
    const n = new Map();
    const sample = new Map();
    pool.filter((r) => r.bucket !== 'done' && hit(r, key) && (!term || matchTerm(r))).forEach((r) => f.keys(r).forEach((v) => { n.set(v, (n.get(v) || 0) + 1); if (!sample.has(v)) sample.set(v, r); }));
    // a ticked value stays in the list even when nothing is behind it now (so it can be seen and unticked)
    fv[key].forEach((v) => { if (!n.has(v)) { n.set(v, 0); const r0 = pool.find((r) => f.keys(r).includes(v)); if (r0) sample.set(v, r0); } });
    facets[key] = [...n.entries()].map(([value, count]) => ({ value, count, label: sample.has(value) || value === NONE ? f.label(value, sample.get(value)) : value }))
      .sort((x, y) => (x.value === NONE) - (y.value === NONE) || y.count - x.count || String(x.label).localeCompare(String(y.label)));
  });
  const base = pool.filter((r) => hit(r) && (!term || matchTerm(r)));
  const openBase = base.filter((r) => r.bucket !== 'done');
  const mine = (r) => (mineIds ? mineIds.has(r.id) : true);
  const flagOf = {
    mine: (r) => mine(r),
    late: (r) => r.late > 0,
    norec: (r) => r.noRecruiter,
    iv: (r) => r.ivWeek > 0,
  };
  const summary = {
    mineLabel, mineOnly: !!mineIds,
    mine: openBase.filter(flagOf.mine).length,
    open: openBase.length,
    late: openBase.filter(flagOf.late).length,
    lateRows: openBase.reduce((n, r) => n + r.late, 0),
    noRecruiter: openBase.filter(flagOf.norec).length,
    interviewsWeekJobs: openBase.filter(flagOf.iv).length,
    interviewsWeek: openBase.reduce((n, r) => n + r.ivWeek, 0),
    buckets: Object.fromEntries(BUCKETS.map((k2) => [k2, base.filter((r) => r.bucket === k2).length])),
  };
  const flag = s(q.d_flag);
  const bucket = BUCKETS.includes(s(q.d_bucket)) ? s(q.d_bucket) : '';
  let shown = base;
  if (flag && flagOf[flag]) shown = shown.filter(flagOf[flag]);
  const order = (list) => [...list].sort((x, y) => JOB_SORTS[sort](x, y) || String(x.title).localeCompare(String(y.title)));
  const mark = (r) => ({ ...strip(r), mine: mine(r) });
  const assign = noPeople ? { allowed: false, global: false, asTl: false, meId: user.id } : await assignRights(user);
  if (board && !bucket) {
    const per = Math.max(3, Math.min(25, Number(q.d_per) || 6));
    const sections = Object.fromEntries(BUCKETS.map((k2) => {
      const list = order(shown.filter((r) => r.bucket === k2));
      return [k2, { total: list.length, rows: list.slice(0, per).map(mark) }];
    }));
    return {
      ...out, board: true, peopleHidden: noPeople, filtered: shown.length, sections, summary, facets, flag, today: c.today, assign, _all: order(shown),
    };
  }
  const list = order(bucket ? shown.filter((r) => r.bucket === bucket) : shown);
  return {
    ...out, board, bucket, peopleHidden: noPeople, filtered: list.length, rows: list.slice((page - 1) * size, page * size).map(mark), summary, facets, flag, assign, _all: list,
  };
}
// Who may give a job to a recruiter from this board: the same permission POST /requirements/:id/assign checks.
async function assignRights(user) {
  try {
    const { can } = require('../middleware/auth'); // eslint-disable-line global-require
    const { isBdeTl, atsViewRole } = require('./scope'); // eslint-disable-line global-require
    // the BDE side assigns team leads, not recruiters (founder 2026-11-05)
    const allowed = !!(await can(user, 'ats', 'requirements', 'Requirement Detail', 'assign')) && !isBdeTl(user) && atsViewRole(user) !== 'bde';
    const s = scopeOf(user);
    const asTl = String(user.atsRole || user.role || '') === 'TL' || !!(user.scopeRoles && user.scopeRoles.ats === 'TL');
    return { allowed, global: !!s.global, asTl, meId: user.id };
  } catch { return { allowed: false, global: false, asTl: false, meId: user.id }; }
}

// THE TEAM LEADS: the same team and the same sets as Reports & Team › Team
// (utils/teamWorkload.js — a TL's team = the recruiters whose seat reports to
// them; their jobs = live jobs they lead or their recruiters hold; their work
// = applications attributed to them or their recruiters), counted on this
// dashboard's rows, so every filter applies and every number opens its list.
async function tlsList(user, b) {
  if (b._tls) return b._tls;
  // eslint-disable-next-line global-require
  const TW = require('./teamWorkload');
  const { c, k } = b.kx;
  // the BDE TL's dashboard is the Super Admin's page: every team lead, not only her BDE desk (2026-11-11)
  const tw = await TW.teamWorld(user, isBdeTl(user) ? { company: true } : {});
  const open = new Set(k.openJobs.map((r) => r.id));
  const work = k.sel.filter((x) => !x.pre);
  const anyOther = ['clientId', 'candidateId', 'tl', 'recruiter', 'bde', 'requirementId', 'hiring', 'priority', 'source'].some((key) => c.f[key]) || !!c.f.__req || !!c.f.__cand;
  b._tlJobs = new Map();
  const counts = (prefix, name, test, reqIds) => {
    const mine = work.filter(test);
    const sets = {
      openJobs: { kind: 'req', ids: reqIds.filter((id) => open.has(id)), title: 'Open requirements' },
      inProcess: { kind: 'app', ids: ids(mine.filter((x) => !NOT_ACTIVE.includes(x.a.stage))), title: 'People in process' },
      interviews: { kind: 'app', ids: ids(mine.filter((x) => x.a.interviewAt && liveInterview(x.a) && inPeriod(msOf(x.a.interviewAt), c.period))), title: `Interviews ${c.word}` },
      selected: { kind: 'app', ids: ids(mine.filter((x) => SELECTED_NOT_JOINED.includes(x.a.stage))), title: 'Selected, not joined' },
      joined: { kind: 'app', ids: ids(mine.filter((x) => joinedSince(x, c.period.from, c.period.to, c.period.key === 'all'))), title: `Joined ${c.word}` },
      joinedTotal: { kind: 'app', ids: ids(mine.filter(isJoined)), title: 'Joined in total' },
      late: { kind: 'app', ids: ids(mine.filter((x) => x.live && x.na && x.na.dueStatus === 'overdue')), title: 'Late' },
    };
    const out = { drills: {} };
    Object.entries(sets).forEach(([m, st]) => {
      out[m] = st.ids.length;
      const apps = st.kind === 'app' ? st.ids.map((id) => b.world.byId.get(id)).filter(Boolean) : [];
      const extra = st.kind !== 'app' ? null : (m === 'joined' || m === 'joinedTotal') ? joinExtraOf(apps) : extraOf(apps.filter((x) => x.na));
      out.drills[m] = addSet(b, `${prefix}-${m}`, { kind: st.kind, title: `${name} — ${st.title}`, ids: st.ids, extra });
    });
    return out;
  };
  const people = tw.people.filter((p) => p.status === 'Active' && !isTest(p.name));
  const wantD = c.f.department ? new Set(MPH.parseMulti(c.f.department).map((d) => (d === '__none__' ? '' : d))) : null;
  const rows = people.filter((p) => p.role === 'TL').map((p) => {
    // (The BDE TL is not a recruiting team lead: utils/teamWorkload.js leaves her out of this list.)
    const team = people.filter((r) => r.roleGroup === 'RECRUITER' && r.tlUserId === p.id);
    const teamIds = new Set(team.map((r) => r.id));
    const reqIds = TW.personSets(tw, p).requirements.ids;
    b._tlJobs.set(p.id, new Set(reqIds.filter((id) => open.has(id))));
    const own = counts(`tl-${p.id}`, p.name, (x) => (x.who.tl && x.who.tl.userId === p.id) || (x.who.recruiter && teamIds.has(x.who.recruiter.userId)), reqIds);
    const recruiters = team.map((r) => ({
      id: r.id, name: r.name,
      ...counts(`tlr-${r.id}`, r.name, (x) => !!(x.who.recruiter && x.who.recruiter.userId === r.id), TW.personSets(tw, r).openRequirements.ids),
    })).sort((x, y) => y.late - x.late || y.inProcess - x.inProcess || String(x.name).localeCompare(String(y.name)));
    return { id: p.id, name: p.name, department: p.department || null, teamSize: team.length, ...own, recruiters };
  }).filter((r) => {
    const busy = r.openJobs + r.inProcess + r.interviews + r.selected + r.joined + r.joinedTotal + r.late > 0;
    if (wantD !== null && !wantD.has(r.department || '') && !busy) return false;
    if (anyOther && !busy) return false;
    return true;
  }).sort((x, y) => String(x.department || '~').localeCompare(String(y.department || '~')) || y.late - x.late || y.inProcess - x.inProcess || String(x.name).localeCompare(String(y.name)));
  const groups = [];
  rows.forEach((r) => {
    const d = r.department || 'No department';
    let g = groups.find((x) => x.department === d);
    if (!g) { g = { department: d, rows: [] }; groups.push(g); }
    g.rows.push(r);
  });
  b._tls = { id: '__tls', kind: 'tls', title: 'Team leads', total: rows.length, word: c.word, periodAll: c.period.key === 'all', rows, groups, _all: rows };
  return b._tls;
}

// ONE JOB, opened in place: who is handling it, the people on it by step,
// the coming interviews and the last 5 things that happened.
function jobDetail(b, reqId) {
  const w = b.world;
  const r = w.reqs.find((x) => x.id === reqId);
  if (!r) return null;
  jobsIndex(b);
  const apps = (b._jobApps.get(reqId) || []).slice();
  const internal = !!r.internal || r.hiringType === INTERNAL_HIRE;
  const assigned = [...new Set([r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((v) => String(v || '').trim()).filter(Boolean))];
  const byRec = new Map();
  apps.forEach((x) => {
    const p = x.who.recruiter;
    const key = p ? p.key : '__none__';
    if (!byRec.has(key)) byRec.set(key, { key, userId: p ? p.userId : null, name: p ? p.label : 'Nobody named yet', apps: [] });
    byRec.get(key).apps.push(x);
  });
  const allRecruiters = assigned.map((id) => {
    const e = byRec.get(`u:${id}`);
    if (e) byRec.delete(`u:${id}`);
    return { id, name: userName(id) || (e && e.name) || (r.recruiterId === id && r.recruiter ? r.recruiter.name : 'Recruiter'), assigned: true, apps: e ? e.apps : [] };
  }).concat([...byRec.values()].map((e) => ({ id: e.userId, name: e.name, assigned: false, apps: e.apps })))
    .filter((x) => !isTest(x.name))
    .map((x) => ({
      id: x.id, name: x.name, assigned: x.assigned, steps: stepCounts(x.apps),
      inProcess: x.apps.filter((a) => !NOT_ACTIVE.includes(a.a.stage)).length,
      late: x.apps.filter((a) => a.live && a.na && a.na.dueStatus === 'overdue').length,
    }));
  // Everyone assigned, then the 8 busiest who only worked on it ('Nobody named yet' last).
  const others = allRecruiters.filter((x) => !x.assigned).sort((x, y) => (!x.id) - (!y.id) || y.inProcess - x.inProcess || y.steps[0] - x.steps[0]);
  const recruiters = [...allRecruiters.filter((x) => x.assigned), ...others.slice(0, 8)];
  const othersMore = Math.max(0, others.length - 8);
  const bdeName = internal ? null : (userName(r.bdeId) || (r.client && r.client.bdeOwner) || null);
  const ORDER = [...STEP_ORDER.filter((s) => !['On hold', 'Rejected', 'Joined'].includes(s)), 'Joined', 'On hold', 'Rejected'];
  const steps = new Map();
  apps.forEach((x) => {
    const sw = stepWord(x.a.stage);
    if (!steps.has(sw)) steps.set(sw, []);
    steps.get(sw).push(x);
  });
  const pipeline = [...steps.entries()].sort((x, y) => ORDER.indexOf(x[0]) - ORDER.indexOf(y[0])).map(([step, list]) => ({
    step, count: list.length,
    people: list.sort((x, y) => msOf(y.a.updatedAt) - msOf(x.a.updatedAt)).slice(0, 20).map((x) => ({
      id: x.a.id, candidateId: x.a.candidateId, name: x.cand, recruiter: x.who.recruiter ? x.who.recruiter.label : null,
      late: !!(x.live && x.na && x.na.dueStatus === 'overdue'),
    })),
  }));
  const now = Date.now();
  const interviews = apps.filter((x) => x.a.interviewAt && liveInterview(x.a) && msOf(x.a.interviewAt) >= now - 2 * 3600000)
    .sort((x, y) => msOf(x.a.interviewAt) - msOf(y.a.interviewAt)).slice(0, 8)
    .map((x) => ({ id: x.a.id, candidateId: x.a.candidateId, name: x.cand, at: x.a.interviewAt, round: Number(x.a.interviewRound) || 1, mode: x.a.interviewMode || null }));
  const ev = [];
  apps.forEach((x) => x.evs.forEach((e) => {
    if (!e.from || e.from === e.to || !e.actorName || /^imported\b/i.test(e.actorName) || isTest(e.actorName)) return;
    ev.push({ x, e });
  }));
  ev.sort((p, q) => q.e.at - p.e.at);
  const activity = ev.slice(0, 5).map(({ x, e }) => ({ id: `${x.a.id}:${e.at}`, candidateId: x.a.candidateId, applicationId: x.a.id, at: new Date(e.at).toISOString(), by: e.actorName, ...activityText(e, x) }));
  // WHAT IS STUCK (My Team board): the late people on this job, worst first, each with the step,
  // how long past the allowed time, and who has to move it.
  const todayNo = Math.floor(new Date(`${b.kx.c.today}T00:00:00Z`).getTime() / DAY);
  const stuckAll = apps.filter((x) => x.live && x.na && x.na.dueStatus === 'overdue').map((x) => {
    const daysLate = x.na.dueAt ? Math.max(1, todayNo - Math.floor(new Date(`${x.na.dueAt}T00:00:00Z`).getTime() / DAY)) : null;
    const rule = AS.stageRule(x.a.stage) || {};
    return {
      id: x.a.id, candidateId: x.a.candidateId, name: x.cand, step: stepWord(x.a.stage), daysLate, allowedDays: Number.isFinite(rule.days) ? rule.days : null,
      waitingOnClient: x.na.waitingOn === 'Client', action: x.na.action || null, owner: x.na.ownerName || x.na.ownerRole || null,
    };
  }).sort((p, q) => (q.daysLate || 0) - (p.daysLate || 0));
  const stuck = stuckAll.slice(0, 8);
  const stuckMore = Math.max(0, stuckAll.length - stuck.length);
  const row = (b._jobs || []).find((j) => j.id === reqId);
  const tlName = userName(r.tlId) || (typeof r.tl === 'string' ? r.tl : null);
  const out = {
    id: `__job:${reqId}`, kind: 'job', title: r.title || 'Requirement',
    job: row || { id: r.id, reqCode: r.reqCode || null, title: r.title, client: internal ? 'TeamLink Internal' : (r.client ? r.client.name : null), steps: stepCounts(apps) },
    status: V.requirementStatusUser(r.status) || r.status,
    handlers: { tl: tlName, tlWorked: [...new Set(apps.map((x) => x.who.tl && x.who.tl.label).filter((n) => n && !isTest(n) && n !== tlName))].slice(0, 3), bde: bdeName, recruiters, othersMore },
    steps: STEP5, pipeline, interviews, activity, stuck, stuckMore, total: apps.length,
    _all: [],
  };
  // THE BDE TEAM sees the job by client, never the recruiter / team lead / who moved what.
  if (b.layout === 'bde') {
    out.handlers = { tl: null, tlWorked: [], bde: out.handlers.bde, recruiters: [], othersMore: 0 };
    out.pipeline = out.pipeline.map((st) => ({ ...st, people: st.people.map((p) => ({ ...p, recruiter: null })) }));
    out.stuck = out.stuck.map((x) => ({ ...x, owner: null }));
    out.activity = out.activity.map((x) => ({ ...x, by: 'Team' }));
  }
  return out;
}

// ===========================================================================
// THE ROWS BEHIND A NUMBER — with their own search, filters and Export
// (the user: "veetilo kuda filters raavali"). The server filters WITHIN the
// set (which is already inside the role scope and the dashboard filters).
// Query: d_q (search) · d_client · d_job · d_rec · d_tl · d_step · d_due ·
// d_dept · d_page. The filters cascade: each one's options are counted over
// the rows matching every other one, and an option with nothing behind it
// is not offered.
// ===========================================================================
const DRILL_PAGE = 25;
const DRILL_KEYS = ['d_now', 'd_loc', 'd_lives', 'd_client', 'd_job', 'd_rec', 'd_seat', 'd_tl', 'd_bde', 'd_step', 'd_due', 'd_dept', 'd_agr', 'd_renew', 'd_fee', 'd_repl', 'd_pay', 'd_gst', 'd_tds'];
// Which drill filters a role gets (a recruiter never sees other people).
// THE BDE TEAM (user, 2026-10-10): the client managers and their lead see client work by CLIENT MANAGER;
// no recruiter or team-lead column, name or filter anywhere in their lists. Only the BDE team gets d_bde.
const DRILL_HIDDEN = {
  recruiter: ['d_rec', 'd_seat', 'd_tl', 'd_bde'], hr: ['d_rec', 'd_seat', 'd_tl', 'd_client', 'd_bde'], tl: ['d_tl', 'd_bde'], bde: ['d_rec', 'd_seat', 'd_tl'],
};
const DRILL_NO_BDE = ['d_bde'];
const RECRUITER_FIELDS = ['recruiter', 'recruiterSeat', 'recKey', 'tl', 'tlKey'];
const withoutPeople = (r) => { const o = { ...r }; RECRUITER_FIELDS.forEach((k) => { delete o[k]; }); if (o.next && o.next.who !== 'BDE') o.next = { ...o.next, name: null, also: null }; return o; };
// ... and a recruiter / team lead reads no client manager's name in the next step (the company-wide logins do), as on every list
const withoutBde = (r) => (r.next && r.next.who === 'BDE' ? { ...r, next: { ...r.next, name: null } } : r);

function appRowOf(x, extra, clientDesk) {
  const r = x.a.requirement || {};
  return {
    id: x.a.id,
    candidateId: x.a.candidateId,
    candidate: x.cand,
    requirementId: x.a.requirementId,
    requirement: r.title || '—',
    reqCode: r.reqCode || null,
    department: (x.wdept !== undefined ? x.wdept : r.department) || null,
    eduTeam: x.eduTeam || null, // Education Team A / B by the profile's seat (the Department filter of the list, 2026-12-04)
    client: x.internal ? 'TeamLink Internal' : (r.client ? r.client.name : null),
    clientKey: x.internal ? '__internal__' : (r.clientId || null),
    clientId: clientDesk && !x.internal ? r.clientId || null : null,
    recruiter: x.who.recruiter ? x.who.recruiter.label : null,
    recruiterSeat: x.who.recruiter ? x.who.recruiter.seat || null : null,
    recKey: x.who.recruiter ? x.who.recruiter.key : null,
    tl: x.who.tl ? x.who.tl.label : null,
    tlKey: x.who.tl ? x.who.tl.key : null,
    bde: x.who.bde && !x.internal ? x.who.bde.label : null,
    bdeKey: x.who.bde && !x.internal ? x.who.bde.key : null,
    stage: x.a.stage,
    // a person who joined and then left: the step says Dropped (the stage code stays Joined for billing, the guarantee and history)
    step: V.stepShown(x.a, stepWord(x.a.stage)),
    stageLabel: V.stepShown(x.a, V.stageLabelFor(x.a.stage, { internal: x.internal })),
    ...(V.leftAfterJoining(x.a) ? { left: true, dropNote: V.dropWords(x.a.id) } : {}),
    interviewAt: x.a.interviewAt,
    interviewStatus: x.a.interviewStatus || null,
    // what the Due date is for (founder 2026-12-03: "due today ani endhuku vasthundhi"): the next step's own words, shown under the Due chip
    nextStep: x.na && x.na.action ? x.na.action : null,
    // who does it, and whether it waits on someone outside (founder 2026-12-03: "mention the clear info in the due today")
    nextOwner: x.na ? (x.na.ownerName || x.na.ownerRole || null) : null,
    nextOwnerRole: x.na && x.na.ownerName && x.na.ownerRole ? x.na.ownerRole : null,
    waitingOn: x.na && x.na.waitingOn ? x.na.waitingOn : null,
    joiningDate: x.a.joiningDate,
    rollStatus: x.a.rollStatus || null,
    // ROLL STATUS FROM THE REQUIREMENT (founder 2026-12-12, "roll status ... dhaani reqs lo vunna dhaanlo consider cheskoni, automatic ga status
    // vacheyyali"): a joined person with nothing picked shows the requirement's job type - Full Time -> Full time, Part Time -> Part time.
    // Shown only; nothing is saved until somebody picks one.
    rollAuto: !x.a.rollStatus && JOINED.includes(x.a.stage) ? (/part/i.test(r.employmentType || '') ? 'Part time' : /full/i.test(r.employmentType || '') ? 'Full time' : null) : null,
    // where they are now, what is next, and the days it went through (utils/onePlace.js); a selected person's joining is entered in any list
    ...ONE.placeOf(x, NA.todayIst(), joinDay(x)),
    ...(WJ.canBe(x.a) ? { wj: true } : {}),
    // UPDATED = the latest real step move, else the day it was added (founder 2026-12-03: old candidates showed under "Last updated
    // 1-3 Dec" because data corrections changed their records' own change time, which is not work)
    updatedAt: new Date(Math.max(msOf(x.a.createdAt), ...(x.evs || []).map((e) => Number(e.at) || 0))),
    createdAt: x.a.createdAt,
    ...(x.na ? dueExtra(x.na) : { dueKey: 'closed' }),
    // rejected on two or more requirements, anywhere in the company (founder 2026-12-09: "enni times reject ayyaaru ani teliyali")
    ...(RT.peek(x.a.candidateId) ? { rejectedTimes: RT.peek(x.a.candidateId).n, rejectedClients: RT.peek(x.a.candidateId).clients, rejectedClientNames: (RT.peek(x.a.candidateId).clientNames || []).slice(0, 10), rejectedOn: RT.peek(x.a.candidateId).list.slice(0, 10) } : {}),
    ...(extra || {}),
  };
}
function reqRowOf(w, r, clientDesk) {
  const internal = !!r.internal || r.hiringType === INTERNAL_HIRE;
  const users = NA.snapshot().activeUsers || new Map();
  const rid = recruiterOf(r);
  return {
    id: r.id, title: r.title, reqCode: r.reqCode, status: V.requirementStatusUser(r.status) || r.status,
    openings: r.openings, department: r.department || null,
    client: internal ? 'TeamLink Internal' : (r.client ? r.client.name : null),
    clientKey: internal ? '__internal__' : (r.clientId || null),
    clientId: clientDesk && !internal ? r.clientId : null,
    recruiter: rid ? ((r.recruiter && r.recruiter.name) || users.get(rid) || 'Named') : null,
    recKey: rid ? `u:${rid}` : '__none__',
    bde: internal ? null : (r.bdeId ? (users.get(r.bdeId) || null) : null) || (r.client && r.client.bdeOwner) || null,
    createdAt: r.createdAt,
  };
}

// The drill facets each list kind offers.
function facetDefs(kind) {
  if (kind === 'app') {
    return [
      // Department too (founder 2026-11-27: "department filter kuda vundali" on Joined this month and every list behind a dashboard number)
      // Education split into Team A / Team B (founder 2026-12-04: "team a team b ane drop down raavali"), by the profile's seat
      ['d_dept', 'Department', (r) => (/^education$/i.test(r.department || '') ? `Education:${r.eduTeam || '-'}` : (r.department || '__none__')),
        (r) => (/^education$/i.test(r.department || '') ? (r.eduTeam ? `Education · Team ${r.eduTeam}` : 'Education · no seat') : (r.department || 'No department'))],
      ['d_client', 'Client', (r) => r.clientKey, (r) => r.client || '—'],
      ['d_job', 'Requirement', (r) => r.requirementId, (r) => r.requirement],
      ['d_loc', 'Requirement location', (r) => r.place, (r) => r.place],
      ['d_lives', 'Candidate location', (r) => r.lives || '__none__', (r) => r.lives || 'Not recorded'],
      ['d_rec', 'Recruiter', (r) => r.recKey || '__none__', (r) => r.recruiter || 'Nobody named'],
      // POSITION (founder 2026-12-04: "ikkada positions filters kuda vundali"): the seat shown beside the recruiter (EDU-3, MED-4, MFG-2 ...)
      ['d_seat', 'Position', (r) => r.recruiterSeat || '__none__', (r) => r.recruiterSeat || 'No position'],
      ['d_tl', 'Team lead', (r) => r.tlKey || '__none__', (r) => r.tl || 'Nobody named'],
      ['d_bde', 'Client manager (BDE)', (r) => r.bdeKey || '__none__', (r) => r.bde || 'Nobody named'],
      ['d_now', 'Where they are now', (r) => r.nowG, (r) => ONE.labelOf(r.nowG)],
      ['d_step', 'Step', (r) => r.step, (r) => r.step],
      ['d_due', 'Due', (r) => r.dueKey || 'no_due', (r) => DUE_WORDS[r.dueKey || 'no_due']],
    ];
  }
  if (kind === 'client') {
    // THE AGREEMENT'S TERMS (founder 2026-12-12, "ikkada filters lo, agrreemnets lo vundey terms & conditins filters anni vundali"): the Clients
    // page's own filters and words; a login that may not see agreements gets no terms on its rows, so no such filter shows (no value, no option)
    const monthW = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const nowYm = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
    return [
      ['d_loc', 'Location', (r) => r.place, (r) => r.place],
      ['d_agr', 'Agreement', (r) => (r.terms ? r.agreement || 'Not signed' : null), (r) => r.agreement || 'Not signed'],
      ['d_renew', 'Renews / ends', (r) => (r.terms ? (r.renews ? r.renews.slice(0, 7) : '__none__') : null), (r) => (!r.renews ? 'No renew date' : r.renews.slice(0, 7) < nowYm() ? `Ended ${monthW(r.renews.slice(0, 7))}` : `Renews ${monthW(r.renews.slice(0, 7))}`)],
      ['d_fee', 'Commission', (r) => r.fee || null, (r) => r.fee],
      ['d_repl', 'Replacement', (r) => r.repl || null, (r) => r.repl],
      ['d_pay', 'Payment due', (r) => r.pay || null, (r) => r.pay],
      ['d_gst', 'GST %', (r) => r.gst || null, (r) => (r.gst === 'Not set' ? 'GST not set' : `${r.gst}% GST`)],
      ['d_tds', 'TDS %', (r) => r.tds || null, (r) => (r.tds === 'Not set' ? 'TDS not set' : `${r.tds}% TDS`)],
    ];
  }
  if (kind === 'req') {
    return [
      ['d_client', 'Client', (r) => r.clientKey, (r) => r.client || '—'],
      ['d_loc', 'Location', (r) => r.place, (r) => r.place],
      ['d_dept', 'Department', (r) => r.department || '__none__', (r) => r.department || 'No department'],
      ['d_rec', 'Recruiter', (r) => r.recKey, (r) => r.recruiter || 'No recruiter'],
      ['d_step', 'Status', (r) => r.status, (r) => r.status],
    ];
  }
  return [];
}
const SEARCH_OF = {
  app: (r) => [r.candidate, r.requirement, r.reqCode, r.client, r.recruiter, r.tl, r.bde, r.place, r.lives],
  tjoin: (r) => [r.candidate, r.requirement, r.reqCode, r.client, r.recruiter],
  req: (r) => [r.title, r.reqCode, r.client, r.recruiter, r.department, r.bde, r.place],
  client: (r) => [r.name, r.owner, r.agreement, r.place],
  inv: (r) => [r.invoiceNumber, r.client, r.status],
  pay: (r) => [r.invoiceNumber, r.client, r.method, r.reference],
  emp: (r) => [r.name, r.department, r.designation, r.status],
  user: (r) => [r.name, r.role],
  event: (r) => [r.candidate, r.requirement, r.from, r.to, r.by],
  integ: (r) => [r.what, r.detail],
};

// A FROM / TO DAY on each list (founder 2026-11-20: a date range on every list): d_from / d_to, IST days, both ends included,
// over the date that list is about (utils/dateParamGuard answers 400 on a bad day before the route runs).
const DATE_OF = {
  app: ['Last updated', (r) => r.updatedAt], tjoin: ['Joining date', (r) => r.joiningDate], req: ['Opened', (r) => r.createdAt],
  event: ['When', (r) => r.at], inv: ['Invoice date', (r) => r.invoiceDate], pay: ['Paid on', (r) => r.date], user: ['Last sign-in', (r) => r.at],
};

async function setRows(user, b, set) {
  const w = set.world || b.world; // the drops / month lists of a department TL read the company copy
  if (set.kind === 'app') {
    const extra = set.extra || new Map();
    let get = (id) => w.byId.get(id);
    const missing = set.ids.filter((id) => !w.byId.has(id));
    if (missing.length) {
      // A joining credited to this person by name (utils/workers CONFIRMED_NAMES)
      // can sit outside the board's own scope (worldOf(applicationWhere(user))),
      // so it is counted but not in w.byId. Load just those apps on their own —
      // without touching the shared cached world — so the drill lists the same
      // rows the tile counts. (founder: "3 ani chupisthundhi but open chesthey empty")
      const ew = await loadWorld({ id: { in: missing.slice(0, 2000) } }, { id: { in: [] } }, w.today || NA.todayIst());
      get = (id) => w.byId.get(id) || ew.byId.get(id);
      // the drill must list exactly what the card counts (creditedJoinings): note any id that could not be loaded
      const lost = missing.filter((id) => !ew.byId.has(id));
      if (lost.length) console.error(`[atsHome] ${lost.length} id(s) of "${set.id}" could not be loaded for the list`); // eslint-disable-line no-console
    }
    return set.ids.map(get).filter(Boolean).map((x) => appRowOf(x, extra.get(x.a.id), b.clientDesk));
  }
  if (set.kind === 'req') {
    const missing = set.ids.filter((id) => !w.reqById.has(id));
    if (missing.length) (await chunked(missing, (part) => prisma.requirement.findMany({ where: { id: { in: part } }, select: REQ_SELECT }))).forEach((r) => w.reqById.set(r.id, r));
    return set.ids.map((id) => w.reqById.get(id)).filter(Boolean).map((r) => reqRowOf(w, r, b.clientDesk));
  }
  if (set.kind === 'user') {
    const us = await prisma.user.findMany({ where: { id: { in: set.ids.slice(0, 2000) } }, select: { id: true, name: true, role: true, atsRole: true, lastLoginAt: true, status: true }, orderBy: { lastLoginAt: 'desc' } });
    return us.map((u) => ({ id: u.id, name: u.name, role: u.atsRole && u.atsRole !== 'NONE' ? u.atsRole : u.role, at: u.lastLoginAt, status: u.status }));
  }
  if (set.kind === 'client') return set.rows.map((r) => ({ ...r, to: b.clientDesk ? `/clients/${r.id}` : null }));
  return set.rows || [];
}

// UNIQUE AND REPEATED PROFILES (founder 2026-12-10: "unique okate profile ani, kothaga; repeated ante okate profile multiple clients"):
//   unique     a profile that has gone to one client only
//   repeated   the same profile with two or more clients, in any list and at any date (sent, interviewed, selected, joined or rejected there)
// and, since 2026-12-11 (Sir: repeated = "okate client ki malli pampina profile"; founder: "vidiga chupinchu"), the third one by itself:
//   same client again   the same profile sent two or more times to ONE client (on two of its requirements)
// Every row says which one it is; d_people=unique | same | repeat lists only those, a person's rows side by side.
const WENT = new Set(['WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'REJECTED']);
const wentTo = (a) => { const c = a.requirement && !a.requirement.internal && a.requirement.client; return c && !isTest(c.name) && (WENT.has(a.stage) || a.interviewAt) ? c : null; };
// candidate -> client id -> its name, from everybody's applications; the clients they went to more than once are on the map's own .again
const addWent = (m, c) => { if (m.has(c.id)) { m.again = m.again || new Set(); m.again.add(c.name); } m.set(c.id, c.name); };
const againOf = (m) => (m && m.again ? [...m.again] : []);
async function clientsOfPeople(ids) {
  const went = new Map(ids.map((id) => [id, new Map()]));
  for (let i = 0; i < ids.length; i += 2000) {
    const apps = await prisma.application.findMany({ // eslint-disable-line no-await-in-loop
      where: { candidateId: { in: ids.slice(i, i + 2000) } },
      select: { id: true, candidateId: true, stage: true, interviewAt: true, createdAt: true, requirement: { select: { id: true, title: true, internal: true, client: { select: { id: true, name: true } } } } },
    });
    apps.forEach((a) => {
      const c = wentTo(a);
      if (!c) return;
      const m = went.get(a.candidateId);
      addWent(m, c);
      // each time they went, to say it beside "Same client again" (founder 2026-12-12: "akkada kanipinchali kadha, clear ga")
      m.visits = m.visits || new Map();
      if (!m.visits.has(c.name)) m.visits.set(c.name, []);
      m.visits.get(c.name).push({ id: a.id, title: a.requirement.title || 'Requirement', step: stepWord(a.stage), at: a.interviewAt || a.createdAt });
    });
  }
  return went;
}
async function markRepeats(rows) {
  const by = new Map();
  rows.forEach((r) => { if (!by.has(r.candidateId)) by.set(r.candidateId, []); by.get(r.candidateId).push(r); });
  const went = await clientsOfPeople([...by.keys()].filter(Boolean));
  by.forEach((list, id) => {
    const names = new Set((went.get(id) || new Map()).values());
    const again = againOf(went.get(id));
    const visits = (went.get(id) || {}).visits || new Map();
    // the other times at a client they went to more than once: which requirement, when, where it stopped
    const againWith = (r) => again.flatMap((cl) => (visits.get(cl) || []).filter((v) => v.id !== r.id).map((v) => ({ client: cl, title: v.title, step: v.step, at: v.at })));
    if (names.size < 2) { list.forEach((r) => { r.same = { n: names.size, again, againWith: againWith(r) }; }); return; }
    list.forEach((r) => { r.same = { n: names.size, again, againWith: againWith(r), others: [...names].filter((n) => n !== r.client) }; });
  });
  return { by };
}
async function homeList(user, b, setId, q = {}) {
  await RT.load().catch(() => null); // the "Rejected N times" chip on each person's row (utils/rejectTimes.js)
  // The sections that load on their own (Team leads · Open jobs · one job).
  if (setId === '__tls' && b.kx) return tlsList(user, b);
  if (setId === '__jobs' && b.kx) return jobsList(user, b, q);
  if (setId.startsWith('__job:') && b.kx) return jobDetail(b, setId.slice(6));
  // A Team leads number on a board rebuilt since: make its sets again.
  if (!b.sets.has(setId) && /^tlr?-/.test(setId) && b.kx) await tlsList(user, b);
  // "u~a~b~c": the union of lists a, b, c of this board (a filtered number on the Interviews completed card adds up several groups)
  if (!b.sets.has(setId) && setId.startsWith('u~')) {
    const parts = setId.slice(2).split('~').filter((x) => x && !x.startsWith('u~')).slice(0, 400).map((x) => b.sets.get(x)).filter((x) => x && x.kind === 'app');
    if (!parts.length) return null;
    b.sets.set(setId, { id: setId, kind: 'app', title: parts[0].title, ids: [...new Set(parts.flatMap((x) => x.ids))] });
  }
  // the Rejections box (rejectionsBox): one person's rejections ("rejbox-c:<candidateId>"), or everyone rejected whose name has the
  // words typed ("rejbox-find:<words>") - made when asked, from the board's own rejected rows
  if (!b.sets.has(setId) && b.rejByCand && /^rejbox-(c|find):/.test(setId)) {
    if (setId.startsWith('rejbox-c:')) {
      const p = b.rejByCand.get(setId.slice(9));
      if (!p) return null;
      b.sets.set(setId, { id: setId, kind: 'app', title: `${p.name}: rejected ${fmtN(p.n)} ${p.n === 1 ? 'time' : 'times'} by ${fmtN(p.k)} ${p.k === 1 ? 'client' : 'clients'}`, ids: p.ids });
    } else {
      const term = setId.slice(12).trim().toLowerCase().slice(0, 60);
      if (!term) return null;
      const hits = [...b.rejByCand.values()].filter((p) => String(p.name || '').toLowerCase().includes(term)).sort((x, y) => y.n - x.n);
      b.sets.set(setId, { id: setId, kind: 'app', title: `Rejections of people named "${term}" (${fmtN(hits.length)} ${hits.length === 1 ? 'person' : 'people'})`, ids: hits.flatMap((p) => p.ids) });
    }
  }
  // A CLIENT'S OPEN REQUIREMENTS: the list behind the Open requirements number of any list of clients (founder 2026-12-12, "ee reqs meedha click
  // chesthey open avvali") - the same open requirements the number counts
  if (!b.sets.has(setId) && setId.startsWith('creq~')) {
    const cid = setId.slice(5, 80);
    const live = (b.kx && b.kx.k && b.kx.k.openJobs) || (b.world.reqs || []).filter(isLiveReq);
    const mine = live.filter((r) => r.clientId === cid);
    const nm = (mine[0] && mine[0].client && mine[0].client.name) || ((await prisma.client.findUnique({ where: { id: cid }, select: { name: true } }).catch(() => null)) || {}).name || 'Client';
    b.sets.set(setId, { id: setId, kind: 'req', title: `${nm}: open requirements`, ids: mine.map((r) => r.id) });
  }
  // a number of the department tables (utils/deptHome.js): its list is made when it is asked for
  if (!b.sets.has(setId) && setId.startsWith('dp~') && b.kx) { await deptParts(b); DEPT.listOf(b, setId); }
  const set = b.sets.get(setId);
  if (!set) return null;
  const layout = b.layout;
  const bdeTeam = layout === 'bde';
  const all0 = await setRows(user, b, set);
  await putPlaces(set.kind, all0);
  if (set.kind === 'client' && all0.length && !require('./agreementPrivacy').blindTo(user)) { // the agreement's terms on each client row (facetDefs client) // eslint-disable-line global-require
    const cs = await chunked([...new Set(all0.map((r) => r.id))], (part) => prisma.client.findMany({ where: { id: { in: part } }, select: { id: true, agreementStatus: true, agreementEnd: true, agreementStart: true, agreementSignedAt: true, agreementActivatedAt: true, agreementFeePercent: true, feeType: true, feeAmount: true, gstPercent: true, tdsPercent: true, guaranteePeriod: true, paymentDue: true } }));
    const tm = new Map(cs.map((x) => [x.id, DEPT.termsOf(x)]));
    all0.forEach((r) => { const t = tm.get(r.id); if (t) Object.assign(r, t, { terms: true }); });
  }
  // WHO REPLACED WHOM on every row of an application list (linked pairs); the page of rows below adds the due / expired sentence of the dropped ones
  if (set.kind === 'app' && all0.length) {
    const RPm = require('../joindrop/replacement'); // eslint-disable-line global-require
    const idx = await RPm.linkIndex(user).catch(() => new Map());
    all0.forEach((r) => RPm.put(r, idx.get(r.id)));
  }
  // The BDE team's lists carry no recruiter / team lead at all (they are not searched either).
  const all = bdeTeam ? all0.map(withoutPeople) : COMPANY.includes(layout) ? all0 : all0.map(withoutBde);
  const s = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  const hidden = DRILL_HIDDEN[layout] || DRILL_NO_BDE;
  const picked = {};
  // several values per filter (a comma list or a repeated parameter; utils/multiParam.js): OR inside one, AND across
  DRILL_KEYS.forEach((k) => { const vs = MPH.parseMulti(q[k]); if (vs.length && !hidden.includes(k)) picked[k] = vs; });
  const term = s(q.d_q).toLowerCase();
  const search = SEARCH_OF[set.kind] || (() => []);
  const dateDef = DATE_OF[set.kind] || null;
  const dFrom = dateDef && dateRange.validIso(s(q.d_from)) ? s(q.d_from) : '';
  const dTo = dateDef && dateRange.validIso(s(q.d_to)) ? s(q.d_to) : '';
  const inDays = (r) => {
    if (!dFrom && !dTo) return true;
    const v = dateDef[1](r);
    const day = v ? (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : dateRange.istDayOf(v)) : null;
    return !!day && (!dFrom || day >= dFrom) && (!dTo || day <= dTo);
  };
  const searched = (term ? all.filter((r) => search(r).some((v) => v && String(v).toLowerCase().includes(term))) : all).filter(inDays);
  const defs = facetDefs(set.kind).filter(([k]) => !hidden.includes(k));
  // a link that picks the whole department ("Education") still opens both teams' rows ("Education:A", "Education:B")
  const hitPick = (k, v) => picked[k].includes(v) || (k === 'd_dept' && v.includes(':') && picked[k].includes(v.split(':')[0]));
  const matches = (r, except) => defs.every(([k, , val]) => k === except || !picked[k] || hitPick(k, String(val(r) ?? '')));
  let rows = searched.filter((r) => matches(r, null));
  let people = null;
  let now = null;
  let cross = null;
  if (set.kind === 'app') {
    // ... and how many of each a department has (founder 2026-12-11: "ey dept nunchi enni unique profiles, enni repeated profiles adi kuda drop down
    // or filter pedithe teliyali"): counted under the other filters, whatever department is picked
    const base = hidden.includes('d_dept') ? rows : searched.filter((r) => matches(r, 'd_dept'));
    const m = await markRepeats(searched);
    const isA = { unique: (r) => r.same.n < 2 && !r.same.again.length, same: (r) => r.same.again.length > 0, repeat: (r) => r.same.n > 1 };
    const show = isA[s(q.d_people)] ? s(q.d_people) : '';
    const count = (list) => { const one = [...new Map(list.map((r) => [r.candidateId, r])).values()]; return { people: one.length, unique: one.filter(isA.unique).length, same: one.filter(isA.same).length, repeat: one.filter(isA.repeat).length }; };
    if (base.length) {
      const deptVal = (defs.find(([k]) => k === 'd_dept') || [])[2];
      const byDept = new Map();
      if (deptVal) base.forEach((r) => { const v = String(deptVal(r)); const d = v.split(':')[0]; if (!byDept.has(d)) byDept.set(d, { list: [], values: new Set() }); byDept.get(d).list.push(r); byDept.get(d).values.add(v); });
      people = {
        rows: rows.length, ...count(rows), show,
        depts: byDept.size > 1 ? [...byDept.entries()].map(([d, o]) => ({ dept: d === '__none__' ? 'No department' : d, values: [...o.values], ...count(o.list) })).sort((x, y) => (y.unique + y.repeat) - (x.unique + x.repeat)) : [],
      };
    }
    if (show === 'unique') rows = rows.filter(isA.unique);
    else if (show) { const keep = new Set(rows); rows = [...m.by.values()].flat().filter((r) => keep.has(r) && isA[show](r)); }
    // WHERE THEY ARE NOW, and the same client by client / place by place ... (utils/onePlace.js): over the list with its other filters on
    const there = searched.filter((r) => matches(r, 'd_now') && (!show || isA[show](r)));
    const nowOf = new Map();
    there.forEach((r) => nowOf.set(r.nowG, (nowOf.get(r.nowG) || 0) + 1));
    now = [...nowOf].sort((x, y) => ONE.orderOf(x[0]) - ONE.orderOf(y[0])).map(([key, n]) => ({ key, label: ONE.labelOf(key), n }));
    const ways = [['client', 'Client', 'd_client'], ['place', 'Location', 'd_loc'], ['job', 'Requirement', 'd_job'], ['rec', 'Recruiter', 'd_rec'], ['dept', 'Department', 'd_dept']].filter(([, , k]) => defs.some(([d]) => d === k));
    if (there.some((r) => r.nowG === 'rejected')) ways.push(['reason', 'Why rejected', null]);
    const way = ways.find(([k]) => k === s(q.d_by));
    cross = { by: way ? way[0] : '', ways: ways.map(([k, l]) => ({ key: k, label: l })) };
    if (way && way[0] === 'reason') {
      const ix = await require('./rejections').index().catch(() => null); // eslint-disable-line global-require
      const why = (r) => { const rec = ix && ix.byApplication && ix.byApplication.get(r.id); return (rec && rec.reason) || 'No reason recorded'; };
      const pickedWhy = s(q.d_why);
      Object.assign(cross, { facet: 'd_why', ...ONE.crossOf(there.filter((r) => r.nowG === 'rejected'), { val: why, lab: why }) });
      if (pickedWhy) rows = rows.filter((r) => r.nowG === 'rejected' && why(r) === pickedWhy);
    } else if (way) {
      const def = defs.find(([d]) => d === way[2]);
      Object.assign(cross, { facet: way[2], ...ONE.crossOf(there.filter((r) => !isTest(def[3](r))), { val: def[2], lab: def[3] }) });
    }
  }
  // Cascading options with counts; none at zero (the picked one stays).
  const facets = {};
  defs.forEach(([k, label, val, lab]) => {
    const m = new Map();
    searched.forEach((r) => {
      if (!matches(r, k)) return;
      const v = val(r);
      if (v === null || v === undefined || v === '') return;
      const e = m.get(String(v)) || { value: String(v), label: lab(r), count: 0 };
      e.count += 1;
      m.set(String(v), e);
    });
    let opts = [...m.values()];
    if (k === 'd_step') opts.sort((x, y) => (STEP_ORDER.indexOf(x.value) - STEP_ORDER.indexOf(y.value)) || y.count - x.count);
    else if (k === 'd_due') opts.sort((x, y) => DUE_ORDER.indexOf(x.value) - DUE_ORDER.indexOf(y.value));
    else if (k === 'd_renew') opts.sort((x, y) => (x.value === '__none__') - (y.value === '__none__') || String(x.value).localeCompare(String(y.value)));
    else if (k === 'd_seat') opts.sort((x, y) => (x.value === '__none__') - (y.value === '__none__') || String(x.value).localeCompare(String(y.value), 'en', { numeric: true })); // EDU-1, EDU-2 ... EDU-10, then MED, MFG
    else opts.sort((x, y) => y.count - x.count || String(x.label).localeCompare(String(y.label)));
    opts = opts.filter((o) => !isTest(o.label)).slice(0, 300);
    // every ticked value stays offered, even at 0 (its own label when another row of the set carries it)
    (picked[k] || []).forEach((pv) => {
      if (opts.some((o) => o.value === pv)) return;
      const r0 = all.find((r) => String(val(r) ?? '') === pv);
      opts.push({ value: pv, label: r0 ? lab(r0) : pv, count: 0 });
    });
    if (opts.length) facets[k] = { label, options: opts };
  });
  const page = Math.max(1, Math.min(10000, Number(q.d_page) || 1));
  const size = Math.max(10, Math.min(200, Number(q.d_size) || DRILL_PAGE));
  if (set.kind === 'app') {
    const droppedIds = rows.slice((page - 1) * size, page * size).filter((r) => r.left || r.dropKind === 'left').map((r) => r.id);
    if (droppedIds.length) {
      const RPm = require('../joindrop/replacement'); // eslint-disable-line global-require
      const tg = await RPm.tags(user, droppedIds).catch(() => new Map());
      rows.forEach((r) => { if (droppedIds.includes(r.id)) RPm.put(r, tg.get(r.id)); });
    }
    // WHY REJECTED (founder 2026-12-04: "reject ithey, endhuku reject ani reason vundali kadha"): who rejected, the reason and the step it was
    // rejected at, from the rejection record (utils/rejections.js) - on the rejected rows of this page
    const pageRej = rows.slice((page - 1) * size, page * size).filter((r) => r.stage === 'REJECTED' || /^rejected$/i.test(String(r.step || '')));
    if (pageRej.length) {
      const ix = await require('./rejections').index().catch(() => null); // eslint-disable-line global-require
      if (ix && ix.byApplication) {
        pageRej.forEach((r) => {
          const rec = ix.byApplication.get(r.id);
          if (!rec) return;
          r.rejectWhy = {
            by: rec.byLabel || null,
            reason: rec.reason || null,
            detail: rec.detail || null,
            clientSaid: rec.clientSaid || null,
            at: rec.fromStage || null,
            // WHICH DAY AND WHO (founder 2026-12-10: "ey date na reject ayyaru ani kuda teliyali, evaru reject chesaro kuda teliyali")
            ...(() => { const x = require('./reqPeople').rejectedOf(rec); return { on: x.on, side: x.side, who: x.by, sheet: x.sheet }; })(), // eslint-disable-line global-require
          };
        });
      }
    }
  }
  // A LIST OF REJECTED PEOPLE: every rejection of each person, client by client (rejections.js historyOf); the whole list for the Excel / CSV file
  if (set.kind === 'app') {
    const pageRows = q.format ? rows : rows.slice((page - 1) * size, page * size);
    if (!q.format) await require('./sheetWords').apply(pageRows).catch((err) => { console.error('[atsHome] sheet words:', err.message); }); // eslint-disable-line global-require, no-console
    const isRej = (r) => r.stage === 'REJECTED' || /^rej(ected|box)/.test(setId);
    if (pageRows.length && pageRows.every(isRej)) {
      const hist = await require('./rejections').historyOf(pageRows.map((r) => r.candidateId)).catch((err) => { console.error('[atsHome] rejections:', err.message); return new Map(); }); // eslint-disable-line global-require, no-console
      pageRows.forEach((r) => { r.rejections = hist.get(r.candidateId) || []; });
    }
  }
  // WILL JOIN (utils/willJoin.js): the answers of this page read fresh, so a day just typed shows at once, and whether this login may type one
  let willJoinMay = false;
  if (set.kind === 'app') {
    const pageWj = rows.slice((page - 1) * size, page * size).filter((r) => r.wj);
    if (pageWj.length) {
      willJoinMay = await WJ.mayEnter(user).catch(() => false);
      const now = await prisma.application.findMany({ where: { id: { in: pageWj.map((r) => r.id) } }, select: { id: true, stage: true, rollStatus: true, joiningStatus: true, joiningDate: true } });
      const nowOf = new Map(now.map((a) => [a.id, a]));
      const noWhy = await WJ.reasonsOf(prisma, now.filter((a) => WJ.saidNo(a)).map((a) => a.id));
      const openWhy = await WJ.reasonsOf(prisma, now.filter((a) => WJ.isWillJoin(a) && !WJ.dayOf(a.joiningDate)).map((a) => a.id), WJ.OPEN_KEY);
      pageWj.forEach((r) => {
        const a = nowOf.get(r.id);
        if (!a) return;
        r.joiningDate = a.joiningDate;
        r.willJoin = { may: WJ.canBe(a), on: WJ.isWillJoin(a), date: WJ.isWillJoin(a) ? WJ.dayOf(a.joiningDate) : null, fixed: a.joiningStatus === 'Joining Scheduled', ...(WJ.saidNo(a) ? { no: true, reason: (noWhy.get(a.id) || {}).reason || '' } : openWhy.has(a.id) ? { reason: openWhy.get(a.id).reason || '' } : {}) };
      });
    }
  }
  // THE INVOICE BESIDE A JOINING (founder 2026-12-07: "joined daggara ... respective client dhi invoice pakkana display avvali, vallu pay chesara
  // ledha ani kuda kanipinchali"): the joined rows of this page carry their invoice (number, date, due by the client's payment terms, amount,
  // received, paid or not), or "no invoice yet" with the client's terms - only for the logins that see client money (clientRedact full / billing)
  let invoiceCol = false;
  if (set.kind === 'app') {
    const pageJoined = rows.slice((page - 1) * size, page * size).filter((r) => ['JOINED', 'HIRED'].includes(r.stage));
    const level = (() => { try { return require('./clientRedact').clientLevelFor(user); } catch { return 'min'; } })(); // eslint-disable-line global-require
    if (pageJoined.length && ['full', 'billing'].includes(level)) {
      invoiceCol = true;
      const prisma = require('../db'); // eslint-disable-line global-require
      const cands = [...new Set(pageJoined.map((r) => r.candidateId).filter(Boolean))];
      const clientIds = [...new Set(pageJoined.map((r) => r.clientKey).filter((v) => v && v !== '__internal__'))];
      const [invs, cls, apps] = await Promise.all([
        prisma.invoice.findMany({ where: { candidateId: { in: cands }, status: { not: 'Cancelled' } }, select: { id: true, candidateId: true, requirementId: true, clientId: true, invoiceNumber: true, invoiceDate: true, dueDate: true, amount: true, gst: true, tds: true, gstPercent: true, tdsPercent: true, feePercent: true, offeredCtc: true, notes: true, receivedAmount: true, status: true, paidDate: true, createdAt: true } }).catch(() => []),
        prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, paymentDue: true, paymentTerms: true, invoiceTrigger: true, guaranteePeriod: true, agreementFeePercent: true, feeType: true, feeAmount: true, gstApplicable: true, gstPercent: true, tdsApplicable: true, tdsPercent: true, commercialNotes: true, replacementTerms: true, specialTerms: true, agreementStatus: true } }).catch(() => []),
        prisma.application.findMany({ where: { id: { in: pageJoined.map((r) => r.id) } }, select: { id: true, offeredCtc: true, joiningDate: true } }).catch(() => []),
      ]);
      const dueOf = new Map(cls.map((c) => [c.id, c.paymentDue || null]));
      // WHAT THE CLIENT OWES FOR THIS JOINING (founder 2026-12-08: "client GST, TDS terms, invoice raise, replacement ... agreement related vi anni
      // calculate cheskoni, entha amount ravaalo akkada chupinchali, thana salary base cheskoni"): salary (CTC) x the agreement's fee (%, fixed or
      // slab - atsFlowConfig.feeFor, the same rule that raises the invoice), + GST, - TDS (invoiceTax, the same sums), and the replacement window
      // from the agreement's guarantee period - by EACH client's own agreement, with the invoice checked line by line against it and the agreement's
      // written terms checked against its fields (utils/joinFeeCheck.js, founder 2026-12-08 "andharki same vundavu"). Only read here; nothing is written.
      const FC = require('./atsFlowConfig'); // eslint-disable-line global-require
      const JF = require('./joinFeeCheck'); // eslint-disable-line global-require
      const clientOf = new Map(cls.map((c) => [c.id, c]));
      const appOf = new Map(apps.map((a) => [a.id, a]));
      // the client's credit period (Accounts -> client credit) decides the due day of its invoices; it is shown as the payment term
      const creditOf = new Map();
      try {
        await require('./clientDepth').ensure(); // eslint-disable-line global-require
        if (clientIds.length) {
          const cr = await prisma.$queryRawUnsafe(`SELECT "clientId","creditDays" FROM "ClientCredit" WHERE "clientId" IN (${clientIds.map(() => '?').join(',')})`, ...clientIds);
          cr.forEach((x) => { if (x.creditDays != null) creditOf.set(x.clientId, Number(x.creditDays)); });
        }
      } catch { /* no credit periods */ }
      const slabCache = new Map();
      const slabsFor = async (c) => {
        if (!c || c.feeType !== 'SLAB') return null;
        if (!slabCache.has(c.id)) slabCache.set(c.id, await FC.slabsOf(c.id).catch(() => null));
        return slabCache.get(c.id);
      };
      // each client's agreement step (Draft / With HR / With BDE TL / Sent / Signed / Active): only Signed or Active is a signed agreement
      const AW = require('./agreementWorkflow'); // eslint-disable-line global-require
      const wfOf = await AW.loadRows(clientIds).catch(() => new Map());
      const stageInfo = (c) => { const st = AW.stageOf(c, wfOf.get(c.id) || null); return { stage: st, label: AW.labelOf(st, null) }; };
      const today = dateRange.istDayOf(new Date());
      for (const r of pageJoined) { // eslint-disable-line no-restricted-syntax
        if (r.clientKey === '__internal__') continue; // eslint-disable-line no-continue
        const c = clientOf.get(r.clientKey) || null;
        const a = appOf.get(r.id) || {};
        const ctcNow = Number(a.offeredCtc) > 0 ? Number(a.offeredCtc) : null;
        // eslint-disable-next-line no-await-in-loop
        const slabs = await slabsFor(c);
        const agreement = c ? { ...JF.termsOf(c, creditOf.has(c.id) ? creditOf.get(c.id) : null, stageInfo(c)), replacement: JF.replacementOf(c, a.joiningDate || r.joiningDate, today) } : null;
        const mine = invs.filter((v) => v.candidateId === r.candidateId && (!v.requirementId || v.requirementId === r.requirementId) && (!r.clientKey || v.clientId === r.clientKey))
          .sort((x, y) => String(y.invoiceDate || '').localeCompare(String(x.invoiceDate || '')) || (y.createdAt - x.createdAt));
        const terms = dueOf.get(r.clientKey) || null;
        const v = mine[0];
        if (!v) { r.invoice = { none: true, terms, expected: JF.expectedFor(c, ctcNow, slabs), agreement }; continue; } // eslint-disable-line no-continue
        const total = Math.round(((Number(v.amount) || 0) + (Number(v.gst) || 0)) * 100) / 100;
        const net = Math.max(0, total - (Number(v.tds) || 0));
        const got = Number(v.receivedAmount) || 0;
        const paid = v.status === 'Paid' || (net > 0 && got >= net - 1);
        const state = paid ? 'Paid' : got > 0 ? 'Part paid' : (v.dueDate && String(v.dueDate).slice(0, 10) < today ? 'Overdue' : 'Not paid');
        // what THIS invoice says (its own saved figures - never re-priced), and line by line where it differs from its agreement today; the
        // agreement's sums use the invoice's salary when the ATS has none
        const billed = JF.billedOf(v, ctcNow);
        const expected = JF.expectedFor(c, ctcNow || billed.ctc, slabs);
        const checks = JF.checkInvoice(billed, expected, ctcNow, !agreement || agreement.signed !== false);
        r.invoice = { id: v.id, number: v.invoiceNumber || null, date: v.invoiceDate || null, due: v.dueDate || null, total, received: got, state, paidDate: v.paidDate || null, terms, more: mine.length - 1, billed, expected: checks.length ? expected : null, checks, agreement };
      }
    }
  }
  // THE MONEY OF THE WHOLE LIST (founder 2026-12-08, on "Joined last month": "last lo enni paid, enni due, entha amount received, entha due
  // ilaaga clear ga vundey laaga kuda pettu"): every client joining in the list after its search / filters (not only this page), each with
  // its latest invoice as the Invoice column reads it - how many paid, part paid, overdue, not due yet, no invoice yet, and the amounts
  // invoiced (with GST), received and still due. Only for the logins that see client money; nothing is written.
  let moneySum = null;
  if (set.kind === 'app') {
    const allJ = rows.filter((r) => ['JOINED', 'HIRED'].includes(r.stage) && r.clientKey && r.clientKey !== '__internal__');
    const level = (() => { try { return require('./clientRedact').clientLevelFor(user); } catch { return 'min'; } })(); // eslint-disable-line global-require
    if (allJ.length && ['full', 'billing'].includes(level)) {
      const prisma = require('../db'); // eslint-disable-line global-require
      const cands = [...new Set(allJ.map((r) => r.candidateId).filter(Boolean))];
      const invs = cands.length ? await chunked(cands, (part) => prisma.invoice.findMany({ where: { candidateId: { in: part }, status: { not: 'Cancelled' } }, select: { candidateId: true, requirementId: true, clientId: true, invoiceDate: true, dueDate: true, amount: true, gst: true, tds: true, receivedAmount: true, status: true, createdAt: true } })) : [];
      const byCand = new Map();
      invs.forEach((v) => { if (!byCand.has(v.candidateId)) byCand.set(v.candidateId, []); byCand.get(v.candidateId).push(v); });
      const today = dateRange.istDayOf(new Date());
      const S = { joinings: allJ.length, paid: 0, part: 0, overdue: 0, notDue: 0, noInvoice: 0, invoiced: 0, received: 0, due: 0, overdueAmount: 0 };
      const r2 = (n) => Math.round(n * 100) / 100;
      allJ.forEach((r) => {
        const v = (byCand.get(r.candidateId) || []).filter((x) => (!x.requirementId || x.requirementId === r.requirementId) && x.clientId === r.clientKey)
          .sort((x, y) => String(y.invoiceDate || '').localeCompare(String(x.invoiceDate || '')) || (y.createdAt - x.createdAt))[0];
        if (!v) { S.noInvoice += 1; return; }
        const total = r2((Number(v.amount) || 0) + (Number(v.gst) || 0));
        const net = Math.max(0, total - (Number(v.tds) || 0));
        const got = Number(v.receivedAmount) || 0;
        const paid = v.status === 'Paid' || (net > 0 && got >= net - 1);
        S.invoiced += total; S.received += got;
        if (paid) { S.paid += 1; return; }
        const left = Math.max(0, net - got);
        S.due += left;
        const late = v.dueDate && String(v.dueDate).slice(0, 10) < today;
        // the same words as the Invoice column: part paid first, then overdue / not paid; any late money counts in the overdue amount
        if (got > 0) S.part += 1; else if (late) S.overdue += 1; else S.notDue += 1;
        if (late) S.overdueAmount += left;
      });
      ['invoiced', 'received', 'due', 'overdueAmount'].forEach((k) => { S[k] = r2(S[k]); });
      moneySum = S;
    }
  }
  return {
    id: setId, title: set.title, kind: set.kind === 'event' ? 'event' : set.kind,
    total: all.length, filtered: rows.length, people, now, cross, page, pageSize: size, invoiceCol, moneySum, willJoinMay, ...(set.also ? { also: set.also } : {}),
    rows: rows.slice((page - 1) * size, page * size).map(({ clientKey, recKey, tlKey, bdeKey, ...r }) => (bdeTeam ? r : (({ bde, ...rest }) => rest)(r))), // eslint-disable-line no-unused-vars
    facets, picked, search: term, searchable: !!SEARCH_OF[set.kind],
    dateField: dateDef ? dateDef[0] : null, dateFrom: dFrom || null, dateTo: dTo || null,
    // "Still working: N" and "N left after joining (shown under Dropped)" on a Joined list (utils/joinedRule.js)
    ...(set.left ? { stillWorking: set.stillWorking, left: set.left } : {}),
    _all: rows, _bdeTeam: bdeTeam,
  };
}

// The same list as a file (Excel / CSV), exactly the filtered rows.
// the IST day of a moment (a plain YYYY-MM-DD stays as it is): an interview at 02:00 IST on the 21st exports as the 21st
const DAYF = (v) => { if (!v) return ''; if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v); const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : dateRange.istDayOf(d); };
const EXPORT_COLUMNS = {
  app: [['Candidate', (r) => r.candidate], ['Requirement', (r) => r.requirement], ['Requirement code', (r) => r.reqCode || ''], ['Client', (r) => r.client || ''], ['Requirement location', (r) => r.place || ''], ['Candidate location', (r) => r.lives || ''], ['Department', (r) => r.department || ''],
    ['Recruiter', (r) => r.recruiter || ''], ['Team lead', (r) => r.tl || ''], ['Step', (r) => r.step], ['Due', (r) => (r.note ? r.note : `${DUE_WORDS[r.dueKey || 'no_due']}${r.due ? ` · ${r.due}` : ''}`)],
    ['Interview', (r) => DAYF(r.interviewAt)], ['Joining date', (r) => DAYF(r.joiningDate)], ['Roll status', (r) => r.rollStatus || r.rollAuto || ''], ['Updated', (r) => DAYF(r.updatedAt)],
    ['Replaced by', (r) => (r.replacedBy ? (r.replacedBy.hidden ? 'another candidate' : r.replacedBy.candidateName) : '')], ['Replacement for', (r) => (r.replacementFor || []).map((f) => (f.hidden ? 'another candidate' : f.candidateName)).join('; ')],
    ['Dropped (day and reason)', (r) => (r.left ? (r.dropNote || 'Dropped') : '')]],
  tjoin: [['Candidate', (r) => r.candidate], ['Requirement', (r) => r.requirement], ['Requirement code', (r) => r.reqCode || ''], ['Client', (r) => r.client || ''], ['Recruiter', (r) => r.recruiter || ''], ['Joining date', (r) => DAYF(r.joiningDate)]],
  req: [['Requirement', (r) => r.title], ['Requirement code', (r) => r.reqCode || ''], ['Client', (r) => r.client || ''], ['Location', (r) => r.place || ''], ['Department', (r) => r.department || ''], ['Recruiter', (r) => r.recruiter || 'No recruiter'], ['Status', (r) => r.status], ['Openings', (r) => r.openings ?? ''], ['Created', (r) => DAYF(r.createdAt)]],
  client: [['Client', (r) => r.name], ['Location', (r) => r.place || ''], ['Agreement', (r) => r.agreement || ''], ['Client manager (BDE)', (r) => r.owner || ''], ['Open requirements', (r) => r.openJobs ?? '']],
  inv: [['Invoice', (r) => r.invoiceNumber || ''], ['Client', (r) => r.client], ['Invoice date', (r) => DAYF(r.invoiceDate)], ['Due', (r) => DAYF(r.dueDate)], ['Status', (r) => r.status], ['Amount (before GST)', (r) => r.amount], ['Unpaid', (r) => r.outstanding]],
  pay: [['Date', (r) => DAYF(r.date)], ['Invoice', (r) => r.invoiceNumber || ''], ['Client', (r) => r.client || ''], ['Method', (r) => r.method || ''], ['Reference', (r) => r.reference || ''], ['Amount', (r) => r.amount]],
  emp: [['Employee', (r) => r.name], ['Department', (r) => r.department || ''], ['Designation', (r) => r.designation || ''], ['Today', (r) => r.status || '']],
  user: [['User', (r) => r.name], ['Role', (r) => r.role], ['Last sign-in', (r) => DAYF(r.at)]],
  event: [['Candidate', (r) => r.candidate], ['Requirement', (r) => r.requirement], ['From step', (r) => r.from], ['To step', (r) => r.to], ['By', (r) => r.by || ''], ['When', (r) => DAYF(r.at)]],
  integ: [['What', (r) => r.what], ['Detail', (r) => r.detail]],
  jobs: [['Job ID', (r) => r.reqCode || ''], ['Requirement', (r) => r.title], ['Client', (r) => r.client || ''], ['Department', (r) => r.department || ''], ['Team lead', (r) => r.tl || ''], ['Recruiters', (r) => (r.recruiters || []).join(', ')], ['Opened', (r) => DAYF(r.createdAt)], ['Days open', (r) => r.ageDays ?? ''],
    ...['On this requirement', 'Sent to client', 'Interview', 'Selected', 'Joined'].map((l, i) => [l, (r) => r.steps[i]]), ['In process', (r) => r.inProcess], ['Late', (r) => r.late]],
  tls: [['Team lead', (r) => r.name], ['Department', (r) => r.department || ''], ['Recruiters', (r) => r.teamSize], ['Open requirements', (r) => r.openJobs], ['In process', (r) => r.inProcess], ['Interviews (in the dates picked)', (r) => r.interviews], ['Selected (as of today)', (r) => r.selected], ['Joined (in the dates picked)', (r) => r.joined], ['Joined (in total)', (r) => r.joinedTotal], ['Late (as of today)', (r) => r.late]],
};
// How a joined person's day was found (see joinFacts): said in words in the file.
const JOIN_HOW = { entered: 'Joining date entered', stamp: 'Day recorded when marked Joined', moved: 'Day taken from when moved to Joined (no joining date entered)', none: 'No joining date' };
const joinNoteOfRow = (r) => (r.joinWrong ? `Date looks wrong: ${r.joinWrong}${r.joinDay ? '' : ' (not in any month)'}` : JOIN_HOW[r.joinHow] || '');
function exportTable(list) {
  let cols = EXPORT_COLUMNS[list.kind] || [['Item', (r) => r.name || r.id]];
  if (list._bdeTeam && ['app', 'req'].includes(list.kind)) {
    cols = cols.filter((c) => !['Recruiter', 'Team lead'].includes(c[0]));
    cols = [...cols.slice(0, list.kind === 'app' ? 7 : 5), ['Client manager (BDE)', (r) => r.bde || ''], ...cols.slice(list.kind === 'app' ? 7 : 5)];
  }
  if (list.kind === 'app' && (list._all || []).some((r) => r.same)) cols = [cols[0], ['Profile', (r) => [r.same && r.same.n > 1 ? `Multiple clients (${r.same.n})` : '', r.same && (r.same.again || []).length ? `Same client again (${r.same.again.join(', ')})` : ''].filter(Boolean).join('; ') || 'Unique'], ...cols.slice(1)];
  // The lists behind the Joined numbers: the joining day used, and where it came from.
  if (list.kind === 'app' && (list._all || []).some((r) => r.joinHow)) {
    cols = [...cols.filter((c) => !['Due', 'Joining date'].includes(c[0])), ['Joining date as typed', (r) => (r.joiningDate ? String(r.joiningDate).slice(0, 10) : '')], ['Joining day used', (r) => r.joinDay || ''], ['Joining date note', joinNoteOfRow]];
  }
  // Rejected people: the day, whose decision, who entered it and why - and each of the person's rejections, client by client
  if (list.kind === 'app' && (list._all || []).some((r) => r.rejections)) {
    const own = (r) => (r.rejections || []).find((v) => v.appId === r.id) || {};
    const by = (v) => (v.side === 'Candidate' ? 'Candidate said no' : v.side || 'Not recorded');
    const entered = (v) => (v.who ? v.who : v.sheet ? 'Imported sheet' : '');
    cols = [...cols.filter((c) => !['Due', 'Joining date', 'Roll status', 'Replaced by', 'Replacement for', 'Dropped (day and reason)'].includes(c[0])),
      ['Rejected on', (r) => own(r).on || ''], ['Rejected by', (r) => (own(r).appId ? by(own(r)) : '')], ['Entered by', (r) => entered(own(r))], ['Reason', (r) => own(r).reason || ''],
      ['Detail', (r) => own(r).detail || ''], ['Note', (r) => own(r).clientSaid || ''], ['Rejected at step', (r) => own(r).at || ''], ['Times rejected', (r) => (r.rejections || []).length || ''],
      ['All rejections', (r) => (r.rejections || []).map((v) => [v.client, v.reqCode, v.on, by(v), v.reason].filter(Boolean).join(' - ')).join(' | ')]];
  }
  return { headers: cols.map((c) => c[0]), rows: (list._all || []).map((r) => cols.map((c) => { const v = c[1](r); return v === undefined || v === null ? '' : v; })) };
}

// the department page (utils/deptHome.js): made once for a board, on first ask
function deptParts(b) {
  if (!b.kx) return Promise.resolve(null);
  if (!b._deptParts) b._deptParts = DEPT.parts(DEPT_H, b).catch((err) => { b._deptParts = null; throw err; });
  return b._deptParts;
}
function publicHome(b) {
  const out = { ...b };
  delete out.sets;
  delete out.world;
  ["kx", "_dept", "_deptParts", "_jobs", "_jobApps", "_tls", "_tlJobs"].forEach((key) => { delete out[key]; });
  return out;
}

// ===========================================================================
// BULK "CLOSE STALE…" (Super Admin / Admin) — moves the stale rows to an
// existing terminal / hold stage. Never deletes. Each moved application gets a
// Progress history row (who, when, why) and one audit row records the batch.
// No candidate message and no notification is sent (a clean-up, not a
// hiring decision); open follow-ups of a closed (Rejected) row are completed.
// ===========================================================================
async function closeStale(user, { target, reason, stages, expected }) {
  const layout = layoutOf(user);
  if (!COMPANY.includes(layout)) return { status: 403, error: 'Only a Super Admin or Admin can close old applications.' };
  if (!STALE_TARGETS[target]) return { status: 400, error: 'Pick what they become: Rejected or On Hold.' };
  const why = String(reason || '').trim();
  if (why.length < 5) return { status: 400, error: 'Write a reason (5+ letters). It is saved on each one.' };
  const w = await worldFor(user, { fresh: true });
  const rows = w.rows.filter((x) => x.live && !x.pre && x.na.dueStatus === 'stale' && x.a.stage !== target && !isTest(x.cand)
    && (!Array.isArray(stages) || !stages.length || stages.includes(x.a.stage)));
  if (expected != null && Number(expected) !== rows.length) {
    return { status: 409, error: `The list changed: ${fmtN(rows.length)} now, ${fmtN(expected)} before. Open it again.`, count: rows.length };
  }
  if (!rows.length) return { status: 200, moved: 0 };
  const now = new Date();
  const label = STALE_TARGETS[target];
  const CHUNK = 400;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const partIds = part.map((x) => x.a.id);
    // eslint-disable-next-line no-await-in-loop
    await prisma.$transaction([
      prisma.application.updateMany({ where: { id: { in: partIds } }, data: { stage: target } }),
      prisma.applicationStageEvent.createMany({
        data: part.map(({ a, internal }) => ({
          applicationId: a.id, candidateId: a.candidateId, fromStage: a.stage, toStage: target,
          action: `Closed as stale — ${label}`, comment: why,
          actorUserId: user.id, actorName: user.name, actorRole: user.atsRole || user.role, actorSide: 'Internal',
          requirementId: a.requirementId, requirementTitle: a.requirement ? a.requirement.title : null,
          clientId: a.requirement ? a.requirement.clientId : null,
          clientName: internal ? 'TeamLink Internal' : (a.requirement && a.requirement.client ? a.requirement.client.name : null),
          reasonCategory: 'Stale — no activity', reasonDetail: why, createdAt: now,
        })),
      }),
      ...(target === 'REJECTED' ? [prisma.applicationFollowUp.updateMany({
        where: { applicationId: { in: partIds }, completedAt: null },
        data: { completedAt: now, completedById: user.id, completedNote: 'Closed automatically — application closed as stale.' },
      })] : []),
    ]);
  }
  const byStage = {};
  rows.forEach(({ a }) => { byStage[a.stage] = (byStage[a.stage] || 0) + 1; });
  await prisma.auditLog.create({
    data: {
      userId: user.id, actorName: user.name, action: 'Bulk closed stale applications', entity: 'Application', entityId: 'bulk',
      fromValue: Object.entries(byStage).map(([st, n]) => `${stepWord(st)} ${n}`).join(', '),
      toValue: `${rows.length} → ${label}`, reason: why,
    },
  }).catch((err) => console.error('[atsHome] audit failed:', err.message)); // eslint-disable-line no-console
  return { status: 200, moved: rows.length, target: label };
}

// ---------------------------------------------------------------------------
// THE BOARD, KEPT FOR A FEW MINUTES (Batch 1 perf, 2026-10-09).
// buildHome() recomputes every tile and panel from the world on each request:
// 1-2.6 s warm for a Super Admin / BDE / Manager, and the dashboard's Team
// leads / Open jobs panels (homeList "__tls", "__jobs") and the lists behind the
// numbers each ask for the board again. The board is a pure function of
//   (this login, the filters in the URL, the world it was drawn from)
// plus a few small DB reads (money panels, alert settings, permissions), so a
// finished board is reused while the WORLD IT WAS DRAWN FROM is still the
// current one (a write makes the world change within worldFor()'s rules) and
// for at most BOARD_MAX_AGE_MS. ?fresh=1 (right after a bulk action) skips it.
// The key holds the login id, the "view as" flag and every non-drill query
// parameter, so one login can never be handed another's board.
// ---------------------------------------------------------------------------
const BOARDS = new Map(); // key -> { at, b }
const BOARD_MAX = 60;
const BOARD_MAX_AGE_MS = 120 * 1000;
// a drop reported / withdrawn, or the Joined-count switch changed (utils/joinedRule.js): every finished board was counted under the old rule
const forgetBoards = () => BOARDS.clear();
const DRILL_KEY = (k) => k.startsWith('d_') || ['set', 'limit', 'format', 'fresh'].includes(k);
function boardKey(user, req) {
  const q = (req && req.query) || {};
  const keys = Object.keys(q).filter((k) => !DRILL_KEY(k)).sort();
  return `${user.id}|${req && req.viewAs ? 'va' : ''}|${JSON.stringify(keys.map((k) => [k, q[k]]))}`;
}
async function buildHomeCached(user, req) {
  const fresh = !!(req && req.query && req.query.fresh === '1');
  const key = boardKey(user, req);
  if (!fresh) {
    const hit = BOARDS.get(key);
    if (hit && Date.now() - hit.at < BOARD_MAX_AGE_MS) {
      const w = await worldFor(user); // (also reloads utils/joinedRule.js, so stateKey() below is current)
      if (w === hit.b.world && hit.sk === JRULE.stateKey()) return hit.b;
    }
  }
  const b = await buildHome(user, req);
  BOARDS.delete(key);
  BOARDS.set(key, { at: Date.now(), b, sk: JRULE.stateKey() });
  while (BOARDS.size > BOARD_MAX) BOARDS.delete(BOARDS.keys().next().value);
  return b;
}

// ---------------------------------------------------------------------------
// PENDING WORK per person — the SAME rows and groups as the Team snapshot
// (Waiting / Due today / Late; Not-moving rows left out) for one viewer's scope.
// utils/pendingWork.js (the daily digest, the escalation, the "Remind" button and
// the Pending-work tab) reads this, so those numbers equal the dashboard's.
//   by: 'recruiter' | 'bde'  — whose work the rows are attributed to.
// Returns { today, builtAt, people: [{ key, userId, name, pending[], overdue[], dueToday[] }],
//           notMoving: Map(personKey -> n), live, world }.
// ---------------------------------------------------------------------------
async function pendingLoad(user, { by = 'recruiter', fresh = false } = {}) {
  const w = await worldFor(user, { fresh });
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  const screening = SCREENING.includes(layoutOf(user));
  const all = w.rows.filter((x) => testViewer || !isTest(x.cand));
  const base = all.filter((x) => x.live && (screening || !x.pre));
  const live = base.filter((x) => x.na.dueStatus !== 'stale');
  const keyOf = (x) => x.who[by];
  const people = personGroups(live, keyOf, testViewer);
  const notMoving = new Map();
  base.filter((x) => x.na.dueStatus === 'stale').forEach((x) => {
    const p = keyOf(x);
    if (p && p.key) notMoving.set(p.key, (notMoving.get(p.key) || 0) + 1);
  });
  return { today: w.today, builtAt: w.builtAt, people, notMoving, live, world: w };
}

// EVERY DROPDOWN FOLLOWS WHAT IS PICKED (founder 2026-12-10: "nenu qualification select chesukunnappudu, prathi drop down dhaani related ey
// vundali"): the dashboard's own rows and requirements for these filters, for the dropdowns that get their choices elsewhere (the Candidates and
// Requirements filter rows, Location / Experience / Notice ...). null = no filter picked. except: the filters a dropdown must not count itself by.
async function narrowTo(user, query, { force = false } = {}) {
  const q = { ...(query || {}) };
  ['range', 'from', 'to', 'asUser', 'fresh'].forEach((k) => { delete q[k]; });
  const c = await context(user, { query: q });
  const picked = !!(Object.keys(c.f).length || c.f.__more || c.f.__req || c.f.__cand);
  if (!picked && !force) return null;
  const w = await worldFor(user);
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  const all = w.rows.filter((x) => testViewer || !isTest(x.cand));
  return {
    rows: (except = []) => all.filter((x) => rowMatches(x, c.f, except)).map((x) => x.a),
    reqs: (except = []) => w.reqs.filter((r) => reqMatches(w, r, c.f, except)),
    // every requirement on the page: the login's own, and the ones their candidates are on (2026-12-10: a candidate sent to 4 clients gave
    // a list of 1, because the other 3 jobs are named to somebody else)
    reqIds: () => new Set([...w.reqs.filter((r) => reqMatches(w, r, c.f)).map((r) => r.id), ...all.filter((x) => rowMatches(x, c.f)).map((x) => x.a.requirementId)].filter(Boolean)),
  };
}

// COMPLETE HISTORY (founder 2026-12-10): this dashboard's own rows, filters and dates, as one list newest first (utils/atsFeed.js).
// the clients whose active / inactive changes the history shows: those of the filtered requirements, or every client of the login when no filter is on
async function feedClients(user, c, w) {
  const ids2 = [...new Set(w.reqs.filter((r) => !r.internal && r.clientId && reqMatches(w, r, c.f)).map((r) => r.clientId))];
  const SEL = { id: true, name: true, marketingOnly: true };
  const any = !!(c.f.__req || c.f.__cand || c.f.__more) || Object.keys(c.f).length > 0;
  const list = any
    ? await chunked(ids2, (part) => prisma.client.findMany({ where: { id: { in: part } }, select: SEL }))
    : await prisma.client.findMany({ where: clientWhere(user), select: SEL });
  return list.filter((x) => !x.marketingOnly);
}
async function historyFeed(user, query) {
  const c = await context(user, { query: query || {} });
  const w = await worldFor(user);
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  const bulk = NA.snapshot().bulkDays || new Set();
  const days = await sheetDays();
  return require('./atsFeed').feed({ // eslint-disable-line global-require
    rows: w.rows.filter((x) => (testViewer || !isTest(x.cand)) && rowMatches(x, c.f) && (c.screening || !x.pre)),
    reqs: w.reqs.filter((r) => reqMatches(w, r, c.f)),
    inDates: rangedOf(c) ? (ms) => inPeriod(ms, c.period) : () => true,
    isTest: (s) => !testViewer && isTest(s),
    clients: await feedClients(user, c, w),
    stepWord,
    bulk: (ms) => bulk.has(NA.istDay(ms)),
    added: (x) => reallyAdded(x, days),
    viewer: { bdeTeam: c.layout === 'bde', company: COMPANY.includes(c.layout), me: user.id },
  }, query).then((out) => ({ ...out, word: c.word }));
}

// THE ROWS THE DAILY REPORTS ARE COUNTED FROM (utils/dayReports.js): this login's own rows, with the dashboard's own rules for a day.
// ONE CANDIDATE / REQUIREMENT / CLIENT, WHEREVER IT IS OPENED (founder 2026-12-11: "okati open chesthe ... previous em jarigindhi, ippudu em jaruguthondhi,
// next em jaruguthundhi, mottham akkade teliyali"): its applications inside what this login may see - the days each went through, where it is now,
// what is next and who does it. kind = candidate | requirement | client; q.g = only the people at that place
const STORY_ROWS = 60;
// where it came from: a person's source and the day the profile came; a requirement's opening day and how many positions are filled
async function storyFrom(kind, id, rows) {
  if (kind === 'candidate') {
    const p = await prisma.candidate.findUnique({ where: { id }, select: { source: true, firstSource: true, createdAt: true, location: true } });
    return p ? [['Came from', p.source || p.firstSource], ['Came on', NA.istDay(p.createdAt)], ['Lives in', CFIL.cityOf(p.location)]].filter(([, v]) => v) : [];
  }
  if (kind === 'requirement') {
    const r = await prisma.requirement.findUnique({ where: { id }, select: { createdAt: true, openings: true, status: true } });
    if (!r) return [];
    const joined = rows.filter((x) => x.nowG === 'joined').length;
    return [['Status', V.requirementStatusUser(r.status)], ['Opened on', NA.istDay(r.createdAt)], ['Positions', `${r.openings || 1}`], ['Joined', String(joined)]];
  }
  return [];
}
// EVERYBODY CONNECTED TO IT, with their part (founder 2026-12-11, the one-page record): the same name rules as the lists - the BDE team reads no
// recruiter / team lead, a recruiter or team lead reads no client manager. A client's own people come from the client record (contact rules there).
async function storyPeople(user, kind, id, rows) {
  const lay = layoutOf(user);
  const bdeTeam = lay === 'bde';
  const seesBde = bdeTeam || COMPANY.includes(lay);
  const people = new Map();
  const put = (role, names) => names.map((n) => String(n || '').trim()).filter(Boolean).forEach((n) => { if (!people.has(role)) people.set(role, []); if (!people.get(role).includes(n)) people.get(role).push(n); });
  let reqs = [];
  const onNow = rows.filter((r) => !['rejected', 'notint', 'left'].includes(r.nowG)).map((r) => r.requirementId);
  if (kind !== 'candidate' || (seesBde && onNow.length)) {
    reqs = await prisma.requirement.findMany({
      where: { AND: [kind === 'client' ? { clientId: id } : { id: kind === 'candidate' ? { in: onNow.slice(0, 100) } : id }, requirementWhere(user)] },
      select: { id: true, status: true, openings: true, tl: true, tlId: true, recruiterId: true, recruiterIds: true, bdeId: true, client: { select: { name: true, bdeOwner: true } } },
      take: 400,
    });
  }
  const live = reqs.filter((r) => kind !== 'client' || isLiveReq(r));
  if (kind === 'requirement') put('Client', reqs.map((r) => r.client && r.client.name));
  if (seesBde) { put('Client manager (BDE)', live.map((r) => userName(r.bdeId) || (r.client && r.client.bdeOwner))); put('Client manager (BDE)', rows.map((r) => r.bde)); }
  if (!bdeTeam) {
    if (kind !== 'candidate') put('Team lead', live.map((r) => userName(r.tlId) || r.tl));
    const active = rows.filter((r) => kind === 'candidate' || ['team', 'client', 'ivsoon', 'feedback', 'selected', 'will'].includes(r.nowG)); // who works on it now, not everybody who ever did
    put('Team lead', active.map((r) => r.tl));
    if (kind !== 'candidate') live.forEach((r) => put('Recruiter', [r.recruiterId, ...String(r.recruiterIds || '').split(',')].map((x) => userName(String(x || '').trim()))));
    put('Recruiter', active.map((r) => r.recruiter));
  }
  return { people: [...people].map(([role, names]) => [role, names]), reqs };
}
// WHAT IS PENDING on it, in words, the late ones first: "Get the feedback from the client: 5 candidates, 3 late" (the next steps of its rows, counted)
function storyTodo(rows) {
  const by = new Map();
  rows.forEach((r) => {
    if (!r.next) return;
    const late = !!r.next.late || r.dueKey === 'overdue';
    const key = [r.nowG, r.next.text, r.next.name || '', r.next.who || ''].join('|');
    if (!by.has(key)) by.set(key, { g: r.nowG, text: r.next.text, who: r.next.who || null, name: r.next.name || null, n: 0, late: 0, names: [] });
    const o = by.get(key);
    o.n += 1; if (late) o.late += 1;
    if (o.names.length < 3) o.names.push(r.candidate);
  });
  return [...by.values()].sort((x, y) => y.late - x.late || y.n - x.n).slice(0, 10);
}
async function story(user, kind, id, q = {}) {
  const only = { candidate: { candidateId: id }, requirement: { requirementId: id }, client: { requirement: { is: { clientId: id } } } }[kind];
  if (!only) return null;
  await context(user, { query: {} });
  await require('./selectedOn').map(); // eslint-disable-line global-require
  const mine = applicationWhere(user, { sharedPool: false });
  const w = await loadWorld(Object.keys(mine || {}).length ? { AND: [only, mine] } : only, { id: { in: [] } }, NA.todayIst());
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  const bdeTeam = layoutOf(user) === 'bde';
  let rows = w.rows.filter((x) => testViewer || !isTest(x.cand)).map((x) => appRowOf(x)).map((r) => (bdeTeam ? withoutPeople(r) : (({ bde, ...rest }) => rest)(COMPANY.includes(layoutOf(user)) ? r : withoutBde(r)))); // eslint-disable-line no-unused-vars
  await putPlaces('app', rows);
  const now = new Map();
  rows.forEach((r) => now.set(r.nowG, (now.get(r.nowG) || 0) + 1));
  const groups = [...now].sort((x, y) => ONE.orderOf(x[0]) - ONE.orderOf(y[0])).map(([key, n]) => ({ key, label: ONE.labelOf(key), n }));
  const total = rows.length;
  const rows0 = rows;
  const { people, reqs } = await storyPeople(user, kind, id, rows0);
  const todo = storyTodo(rows0);
  if (kind === 'requirement' && !total && reqs.some(isLiveReq)) todo.push({ g: '', text: people.some(([r]) => r === 'Recruiter') || layoutOf(user) === 'bde' ? 'Add the first candidate' : 'Give it to a recruiter', who: null, name: null, n: 0, late: 0, names: [] });
  if (q.g) rows = rows.filter((r) => r.nowG === q.g);
  // what still has work first: late, then today, then the newest
  const rank = (r) => (r.next && r.next.late ? 0 : r.dueKey === 'overdue' ? 1 : r.next ? 2 : 3);
  rows.sort((x, y) => rank(x) - rank(y) || y.updatedAt - x.updatedAt);
  const shown = rows.slice(0, q.all ? 600 : STORY_ROWS);
  await require('./sheetWords').apply(shown).catch((err) => { console.error('[atsHome] sheet words:', err.message); }); // eslint-disable-line global-require, no-console
  const ix = await require('./rejections').index().catch(() => null); // eslint-disable-line global-require
  shown.forEach((r) => {
    const rec = r.nowG === 'rejected' && ix && ix.byApplication && ix.byApplication.get(r.id);
    if (rec) r.why = [rec.byLabel ? `by ${rec.byLabel}` : '', rec.reason || 'No reason recorded'].filter(Boolean).join(': ');
  });
  return {
    kind, id, total, groups, people, todo, openReqs: kind === 'client' ? reqs.filter(isLiveReq).length : undefined, from: total ? await storyFrom(kind, id, rows0) : [], matched: rows.length,
    rows: shown.map((r) => ({ id: r.id, candidateId: r.candidateId, candidate: r.candidate, requirementId: r.requirementId, requirement: r.requirement, reqCode: r.reqCode, client: r.client, place: r.place, recruiter: r.recruiter, step: r.step, now: r.now, nowG: r.nowG, nowDay: r.nowDay, next: r.next, track: r.track, sheet: r.sheet || null, why: r.why || null, dropNote: r.dropNote || null, dueKey: r.dueKey, due: r.due || null })),
  };
}

async function reportBase(user, query) {
  await context(user, { query });
  const w = await worldFor(user);
  await require('./selectedOn').map(); // eslint-disable-line global-require
  const testViewer = isTest(`${user.name || ''} ${user.email || ''}`);
  return {
    reqs: w.reqs, recs: await droppedRecords(), SO: require('./selectedOn').peek(), // eslint-disable-line global-require
    rows: w.rows.filter((x) => (testViewer || !isTest(x.cand)) && !x.internal),
    markRepeats, H: { dropExtra, inPeriod, joinDay, isJoined, rejectedIn, rejectedAt, liveInterview, noJoinOf, istDayOf, msOf, stepWord, isTest },
  };
}

const DEPT_H = {
  rowMatches, reqMatches, hidesInternal, isLiveReq, isTest, rangedOf, addedIn, reallyAdded, joinedSince, isJoined, joinDay, dayIn, onePer, msOf, istDayOf, liveInterview, dropDayOf, dropExtra, nojoinExtra, joinExtraOf, addSet,
  droppedRecords, chunked, clientsOfPeople, againOf, placeText, reqPlaceText, sentDays, rejectDay, JOINED, NO_PLACE, MONTH_NAMES,
  seesBde: (c) => COMPANY.includes(c.layout) || c.layout === 'bde', // the BDE team and the company's logins see the client manager
  // a recruiter's joinings, every month: the same credited rows as the Joined number on top (recruiterJoinings.creditedJoinings)
  myJoinings: async (c, k) => keepJoinings(await require('./recruiterJoinings').creditedJoinings(c.user, { level: 'self' }), joinKeep(c, k)).list, // eslint-disable-line global-require
};
module.exports = {
  narrowTo, historyFeed, reportBase, story, deptParts,
  pendingLoad, personGroups,
  forgetBoards, healthDot, buildHome, buildHomeCached, homeList, exportTable, publicHome, closeStale, layoutOf, worldFor, STALE_TARGETS, STEP_WORDS, stepWord, DUE_WORDS,
  warmCompanyWorld, // utils/candidateWarmup.js runs after it (the dashboard is the first page)
  // Reports hide test / demo rows by this same rule (routes/atsReports.js, 2026-10-03).
  isTest,
};

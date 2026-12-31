const express = require('express');
const DR = require('../utils/dateRange'); // ONE date reader: IST days, whole To day, 400 on a bad range
const prisma = require('../db');
const RT = require('../utils/reqTeamLeads');
const { requireAuth, requirePerm } = require('../middleware/auth');
const {
  ROUND, invoiceTotal, invoiceOutstanding, deriveInvoiceStatus, txnState,
} = require('../utils/accounts');
const { requirementIsLive, stageLabel, stepShown, interviewStatusNow } = require('../utils/atsVocab');
const { applicationWhere, scopeLabel } = require('../utils/scope');
const CSRC = require('../utils/candidateSource'); // the clean source list (one word per place, never free text)

const router = express.Router();
router.use(requireAuth);
// A RECRUITER'S REPORTS ARE THEIR OWN (user, 2026-10-12; utils/ownOnly.js): these older team / client / owner groupings
// count whole jobs, other recruiters included, so a plain Recruiter is sent to My results instead.
router.use(require('../utils/ownOnly').refuseOwnOnly());

// A REPORT IS DATA, SO IT IS GUARDED LIKE DATA.  (§20)
//
// These three endpoints sat behind requireAuth and nothing else, which meant
// any signed-in login — an HRMS-only employee, the HR desk (§6), a client —
// could read the whole client pipeline and the whole ledger by typing the URL,
// however carefully the sidebar hid the screen. The `reports` matrix already
// said who may read each one (utils/permissions.js: the ATS and Job Portal
// reports to the ATS roles, the Accounts reports to the accounts roles); it
// was simply never asked. It is asked now, through the same
// (module, feature, action) guard every other route uses.
// ---------------------------------------------------------------------------
// ATS REPORTS (§18).
//
// "specialization wise data kaavali antey yelaaga? team wise report,
//  individual report kaavali."
//
// ONE endpoint, and the question it answers is chosen by `groupBy`. Every
// grouping is the SAME scoped set of applications counted a different way, so
// a department total and the sum of its recruiters can never disagree:
//
//   department  specialization-wise — Medical, IT, Manufacturing, …
//   team        team-wise
//   recruiter   individual-wise, and likewise tl / stl / bde
//   client      client-wise (what this endpoint used to be, and only that)
//   source      where the candidate came from
//   stage       the pipeline, counted
//
// FILTERS stack on top of any grouping: from / to, department, team, location,
// clientId, requirementId, recruiterId, tlId, stlId, bdeId, source, stage,
// status. So "Medical department, this month, by recruiter" is one request.
//
// SCOPED, which it was not. This read every client in the database regardless
// of who asked, so a Medical TL opening ATS Reports saw every client's
// pipeline — the numbers the lists beside it correctly refused them. It now
// counts over utils/scope.js applicationWhere(), the same rule the pipeline
// uses, so a report can never be a way around a scope.
// ---------------------------------------------------------------------------
const GROUPINGS = {
  department: { label: 'Department / Specialization', of: (a) => a.requirement?.department || '—' },
  team: { label: 'Team', of: (a) => a.requirement?.team || a.recruiterTeam || '—' },
  recruiter: { label: 'Recruiter', of: (a) => a.requirement?.recruiter?.name || '—' },
  tl: { label: 'TL', of: (a) => a.requirement?.tlName || a.requirement?.tl || '—' },
  stl: { label: 'STL', of: (a) => a.requirement?.stlName || a.requirement?.stl || '—' },
  bde: { label: 'BDE', of: (a) => a.requirement?.bde?.name || '—' },
  client: {
    label: 'Client',
    of: (a) => (a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'),
  },
  source: { label: 'Source', of: (a) => CSRC.sourceOfApplication(a, a.candidate).key },
  location: { label: 'Location', of: (a) => a.requirement?.location || '—' },
  stage: { label: 'Stage', of: (a) => stepShown(a, stageLabel(a.stage)) }, // a person who joined and then left is under Dropped
};

const IN_PIPELINE_OUT = ['JOINED', 'HIRED', 'REJECTED'];

// P3 (user, 2026-10-09): the BDE team sees client acquisition and client-wise
// outcomes: never a recruiter-wise / TL-wise / team-wise / other-BDE breakdown.
const bdeTeam = (u) => { const f = require('../utils/clientRedact').privacyFlagsFor(u); return !!(f && f.bde); }; // eslint-disable-line global-require
const PEOPLE_GROUPS = ['recruiter', 'tl', 'stl', 'team', 'bde', 'interviewer', 'owner'];

router.get('/ats', requirePerm(null, 'reports', 'ATS Reports', 'view'), async (req, res) => {
  const q = { ...(req.query || {}) };
  const bdeOnly = bdeTeam(req.user);
  if (bdeOnly) { delete q.recruiterId; delete q.tlId; delete q.stlId; delete q.bdeId; if (PEOPLE_GROUPS.includes(q.groupBy)) delete q.groupBy; }
  const groupBy = GROUPINGS[q.groupBy] ? q.groupBy : 'client';

  // SCOPED, then filtered. The scope is not negotiable; the filters only ever
  // narrow what is already allowed.
  const where = { ...applicationWhere(req.user) };
  const reqWhere = {};
  if (q.department) reqWhere.department = q.department;
  if (q.location) reqWhere.location = q.location;
  if (q.clientId) reqWhere.clientId = q.clientId;
  if (q.recruiterId) reqWhere.recruiterId = q.recruiterId;
  if (q.bdeId) reqWhere.bdeId = q.bdeId;
  if (q.tlId) Object.assign(reqWhere, { AND: [...(reqWhere.AND || []), RT.tlArm([q.tlId])] });
  if (q.stlId) reqWhere.stlId = q.stlId;
  if (q.requirementId) where.requirementId = q.requirementId;
  // AND, never an assignment: `where.requirement` may be the caller's own scope.
  if (Object.keys(reqWhere).length) where.AND = [...(where.AND || []), { requirement: { is: reqWhere } }];
  if (q.stage) where.stage = q.stage;
  // (Source is filtered below, on the clean list: the stored words are free text.)
  { const w = DR.windowIn(DR.dayWindow(q.from, q.to)); if (w) where.createdAt = w; } // IST days, the whole To day, a bad range is a 400

  const sourceWanted = q.source ? CSRC.parseSourceFilter(q.source) : null;
  let applications = await prisma.application.findMany({
    where,
    include: {
      candidate: { select: { id: true, source: true, firstSource: true } },
      requirement: {
        include: { client: true, recruiter: true, bde: true },
      },
    },
  });

  if (sourceWanted) applications = applications.filter((a) => sourceWanted.has(CSRC.sourceOfApplication(a, a.candidate).key));

  // tlId / stlId are plain scalars, so the names are resolved in one query
  // rather than joined — the same reason utils/followups.js does it.
  const ids = new Set();
  applications.forEach((a) => {
    if (a.requirement?.tlId) ids.add(a.requirement.tlId);
    if (a.requirement?.stlId) ids.add(a.requirement.stlId);
  });
  const names = ids.size
    ? new Map((await prisma.user.findMany({
      where: { id: { in: [...ids] } }, select: { id: true, name: true, team: true },
    })).map((u) => [u.id, u]))
    : new Map();
  applications.forEach((a) => {
    if (!a.requirement) return;
    const tl = names.get(a.requirement.tlId);
    const stl = names.get(a.requirement.stlId);
    a.requirement.tlName = tl ? tl.name : a.requirement.tl;
    a.requirement.stlName = stl ? stl.name : a.requirement.stl;
    a.recruiterTeam = a.requirement.recruiter ? a.requirement.recruiter.team : null;
  });

  const of = GROUPINGS[groupBy].of;
  const buckets = new Map();
  applications.forEach((a) => {
    const key = of(a) || '—';
    if (!buckets.has(key)) {
      buckets.set(key, {
        group: key, applications: 0, inPipeline: 0, recruiterReview: 0, tlReview: 0,
        bdeReview: 0, clientReview: 0, interview: 0, selected: 0, offer: 0,
        joined: 0, rejected: 0, hold: 0,
      });
    }
    const b = buckets.get(key);
    b.applications += 1;
    if (!IN_PIPELINE_OUT.includes(a.stage)) b.inPipeline += 1;
    if (['RECRUITER_REVIEW', 'RECRUITER_APPROVED'].includes(a.stage)) b.recruiterReview += 1;
    if (a.stage === 'TL_REVIEW') b.tlReview += 1;
    if (['WITH_BDE', 'BDE_APPROVED'].includes(a.stage)) b.bdeReview += 1;
    if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED'].includes(a.stage)) b.clientReview += 1;
    if (['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(a.stage)) b.interview += 1;
    if (a.stage === 'SELECTED') b.selected += 1;
    if (['OFFER', 'OFFER_ACCEPTED'].includes(a.stage)) b.offer += 1;
    if (['JOINED', 'HIRED'].includes(a.stage)) b.joined += 1;
    if (a.stage === 'REJECTED') b.rejected += 1;
    if (a.stage === 'HOLD') b.hold += 1;
  });

  const rows = [...buckets.values()]
    .map((b) => ({
      ...b,
      // The number every one of these reports is actually read for.
      conversionPct: b.applications ? Math.round((b.joined / b.applications) * 100) : 0,
    }))
    .sort((x, y) => y.applications - x.applications);

  const totals = rows.reduce((t, r) => {
    Object.keys(r).forEach((k) => {
      if (typeof r[k] === 'number' && k !== 'conversionPct') t[k] = (t[k] || 0) + r[k];
    });
    return t;
  }, {});
  totals.conversionPct = totals.applications
    ? Math.round((totals.joined / totals.applications) * 100) : 0;

  // What this login may filter BY — the same scoped sets, so the dropdowns
  // cannot offer a department or a person the report would then refuse.
  const seen = (fn) => [...new Set(applications.map(fn).filter((v) => v && v !== '—'))].sort();

  res.json({
    groupBy,
    groupLabel: GROUPINGS[groupBy].label,
    scope: scopeLabel(req.user),
    groupings: Object.entries(GROUPINGS).filter(([id]) => !(bdeOnly && PEOPLE_GROUPS.includes(id))).map(([id, g]) => ({ id, label: g.label })),
    filterOptions: {
      departments: seen((a) => a.requirement?.department),
      locations: seen((a) => a.requirement?.location),
      teams: bdeOnly ? [] : seen((a) => a.requirement?.team || a.recruiterTeam),
      clients: [...new Map(applications
        .filter((a) => a.requirement?.client)
        .map((a) => [a.requirement.client.id, { id: a.requirement.client.id, name: a.requirement.client.name }]))
        .values()],
      recruiters: bdeOnly ? [] : [...new Map(applications
        .filter((a) => a.requirement?.recruiter)
        .map((a) => [a.requirement.recruiterId, { id: a.requirement.recruiterId, name: a.requirement.recruiter.name }]))
        .values()],
      bdes: bdeOnly ? [] : [...new Map(applications
        .filter((a) => a.requirement?.bde)
        .map((a) => [a.requirement.bdeId, { id: a.requirement.bdeId, name: a.requirement.bde.name }]))
        .values()],
      sources: seen((a) => CSRC.sourceOfApplication(a, a.candidate).key),
      stages: [...new Set(applications.map((a) => a.stage))].map((s) => ({ id: s, label: stageLabel(s) })),
    },
    rows,
    totals,
  });
});


// ---------------------------------------------------------------------------
// INTERVIEW REPORTS (§18).
//
// Same shape as /reports/ats and for the same reason: one scoped set counted
// by whichever grouping is asked for, so a department total and the sum of its
// interviewers always agree.
//
// AI interviews are counted SEPARATELY and never mixed in — an AI screening
// score is not a client interview outcome, which is the one rule the interview
// half of this product is built on.
// ---------------------------------------------------------------------------
const INTERVIEW_GROUPINGS = {
  department: { label: 'Department / Specialization', of: (a) => a.requirement?.department || '—' },
  client: {
    label: 'Client',
    of: (a) => (a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'),
  },
  interviewer: { label: 'Interviewer', of: (a) => a.interviewer || '—' },
  recruiter: { label: 'Recruiter', of: (a) => a.requirement?.recruiter?.name || '—' },
  bde: { label: 'BDE', of: (a) => a.requirement?.bde?.name || '—' },
  type: { label: 'Interview Type', of: (a) => a.interviewType || '—' },
  mode: { label: 'Mode', of: (a) => a.interviewMode || '—' },
};

router.get('/interviews', requirePerm(null, 'reports', 'ATS Reports', 'view'), async (req, res) => {
  const q = { ...(req.query || {}) };
  if (bdeTeam(req.user) && PEOPLE_GROUPS.includes(q.groupBy)) delete q.groupBy;
  const groupBy = INTERVIEW_GROUPINGS[q.groupBy] ? q.groupBy : 'department';

  const where = { ...applicationWhere(req.user), interviewStatus: { not: null } };
  const reqWhere = {};
  if (q.department) reqWhere.department = q.department;
  if (q.clientId) reqWhere.clientId = q.clientId;
  if (Object.keys(reqWhere).length) where.AND = [...(where.AND || []), { requirement: { is: reqWhere } }];
  { const w = DR.windowIn(DR.dayWindow(q.from, q.to)); if (w) where.interviewAt = w; }

  const rows = await prisma.application.findMany({
    where,
    include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
  });

  const of = INTERVIEW_GROUPINGS[groupBy].of;
  const buckets = new Map();
  rows.forEach((a) => {
    const key = of(a) || '—';
    if (!buckets.has(key)) {
      buckets.set(key, {
        group: key, scheduled: 0, completed: 0, cancelled: 0,
        noShow: 0, rescheduled: 0, feedbackPending: 0, selected: 0, rejected: 0,
      });
    }
    const b = buckets.get(key);
    const s = interviewStatusNow(a.interviewStatus, a.stage);
    if (['SCHEDULED', 'CONFIRMED', 'STARTED'].includes(s)) b.scheduled += 1;
    if (['COMPLETED', 'FEEDBACK_SUBMITTED'].includes(s)) b.completed += 1;
    if (s === 'CANCELLED') b.cancelled += 1;
    if (s === 'NO_SHOW') b.noShow += 1;
    if (s === 'RESCHEDULED') b.rescheduled += 1;
    if (s === 'PENDING_FEEDBACK') b.feedbackPending += 1;
    if (a.stage === 'SELECTED') b.selected += 1;
    if (a.stage === 'REJECTED') b.rejected += 1;
  });

  // AI interviews, kept apart on purpose.
  const ai = await prisma.application.count({
    where: { ...applicationWhere(req.user), aiInterviewStatus: { not: null } },
  });

  res.json({
    groupBy,
    groupLabel: INTERVIEW_GROUPINGS[groupBy].label,
    scope: scopeLabel(req.user),
    groupings: Object.entries(INTERVIEW_GROUPINGS).map(([id, g]) => ({ id, label: g.label })),
    rows: [...buckets.values()].sort((x, y) => (y.scheduled + y.completed) - (x.scheduled + x.completed)),
    aiInterviews: ai,
    note: 'AI interviews are counted separately and never mixed into client interview outcomes.',
  });
});

// ---------------------------------------------------------------------------
// FOLLOW-UP REPORTS (§18).
//
// The half that was missing entirely. Owner-wise, department-wise and
// client-wise, plus the outcome mix — which is the only way to see whether
// chasing people is actually working rather than merely happening.
// ---------------------------------------------------------------------------
router.get('/followups', requirePerm(null, 'reports', 'ATS Reports', 'view'), async (req, res) => {
  const q = { ...(req.query || {}) };
  if (bdeTeam(req.user) && PEOPLE_GROUPS.includes(q.groupBy)) delete q.groupBy;
  const scopedApps = await prisma.application.findMany({
    where: applicationWhere(req.user),
    select: { id: true, requirement: { select: { department: true, client: { select: { name: true } } } } },
  });
  const byApp = new Map(scopedApps.map((a) => [a.id, a]));
  if (!byApp.size) {
    return res.json({ scope: scopeLabel(req.user), rows: [], outcomes: [], totals: {} });
  }

  const where = { applicationId: { in: [...byApp.keys()] } };
  { const w = DR.windowIn(DR.dayWindow(q.from, q.to)); if (w) where.createdAt = w; }
  const followUps = await prisma.applicationFollowUp.findMany({ where });

  const today = new Date().toISOString().slice(0, 10);
  const GROUP = {
    owner: (f) => f.ownerName || 'Unassigned',
    department: (f) => byApp.get(f.applicationId)?.requirement?.department || '—',
    client: (f) => byApp.get(f.applicationId)?.requirement?.client?.name || 'TeamLink Internal',
  };
  const groupBy = GROUP[q.groupBy] ? q.groupBy : (bdeTeam(req.user) ? 'client' : 'owner');
  const of = GROUP[groupBy];

  const buckets = new Map();
  const outcomes = new Map();
  followUps.forEach((f) => {
    const key = of(f);
    if (!buckets.has(key)) {
      buckets.set(key, { group: key, total: 0, completed: 0, due: 0, overdue: 0, escalated: 0 });
    }
    const b = buckets.get(key);
    b.total += 1;
    if (f.completedAt) b.completed += 1;
    else if (f.dueDate && f.dueDate < today) b.overdue += 1;
    else if (f.dueDate === today) b.due += 1;
    if (f.escalationLevel > 0) b.escalated += 1;
    if (f.outcome) outcomes.set(f.outcome, (outcomes.get(f.outcome) || 0) + 1);
  });

  const rows = [...buckets.values()].sort((x, y) => y.overdue - x.overdue || y.total - x.total);
  res.json({
    scope: scopeLabel(req.user),
    groupBy,
    groupLabel: { owner: 'Owner', department: 'Department / Specialization', client: 'Client' }[groupBy],
    groupings: [
      { id: 'owner', label: 'Owner' },
      { id: 'department', label: 'Department / Specialization' },
      { id: 'client', label: 'Client' },
    ],
    rows,
    // §8's outcome list, counted — "did the chasing actually achieve anything".
    outcomes: [...outcomes.entries()].map(([outcome, count]) => ({ outcome, count }))
      .sort((a, b) => b.count - a.count),
    totals: rows.reduce((t, r) => ({
      total: (t.total || 0) + r.total,
      completed: (t.completed || 0) + r.completed,
      due: (t.due || 0) + r.due,
      overdue: (t.overdue || 0) + r.overdue,
      escalated: (t.escalated || 0) + r.escalated,
    }), { total: 0, completed: 0, due: 0, overdue: 0, escalated: 0 }),
  });
  return undefined;
});

// The prototype's Job Portal Reports: four synced-from-the-integration counts
// above the source table. "Synced" means the record reached us through the
// connected Job Portal rather than being keyed in here.
// OPTIONAL DATE RANGE on the Job Portal and Accounts reports (the list filter
// standard, user notes #1 / #11): ?from=YYYY-MM-DD&to=YYYY-MM-DD, both
// inclusive, either may be left out. A report without them reads exactly as
// before. A malformed date is a 400, never silently ignored.
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function reportRange(q) {
  const from = q.from ? String(q.from) : '';
  const to = q.to ? String(q.to) : '';
  const bad = (d) => d && (!ISO_DAY.test(d) || Number.isNaN(new Date(`${d}T00:00:00.000Z`).getTime()));
  if (bad(from) || bad(to)) return { error: 'from / to must be YYYY-MM-DD' };
  if (from && to && from > to) return { error: 'from must be on or before to' };
  return { from, to, on: !!(from || to) };
}
// Is a YYYY-MM-DD… string (or Date) inside the range? No date = outside a set range.
function inReportRange(r, v) {
  if (!r.on) return true;
  const d = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
  if (!ISO_DAY.test(d)) return false;
  return (!r.from || d >= r.from) && (!r.to || d <= r.to);
}

router.get('/job-portal', requirePerm(null, 'reports', 'Job Portal Reports', 'view'), async (req, res) => {
  const range = reportRange(req.query);
  if (range.error) return res.status(400).json({ error: range.error });
  // Registered in the range: the candidate's createdAt (when it was synced in).
  const createdAt = {};
  if (range.from) createdAt.gte = new Date(`${range.from}T00:00:00.000Z`);
  if (range.to) createdAt.lte = new Date(`${range.to}T23:59:59.999Z`);
  const [candidates, applications] = await Promise.all([
    prisma.candidate.findMany({ where: range.on ? { createdAt } : undefined, select: { id: true, source: true } }),
    prisma.application.findMany({ select: { candidateId: true } }),
  ]);
  const sources = [CSRC.JOB_PORTAL, CSRC.NAUKRI, CSRC.INDEED, CSRC.LINKEDIN, CSRC.WEBSITE];
  const linked = new Set(candidates.filter((c) => c.source === 'Job Portal').map((c) => c.id));
  res.json({
    registrationsSynced: linked.size,
    applicationsSynced: applications.filter((a) => linked.has(a.candidateId)).length,
    fromNaukri: candidates.filter((c) => CSRC.canonicalSource(c.source) === CSRC.NAUKRI).length,
    fromLinkedIn: candidates.filter((c) => CSRC.canonicalSource(c.source) === CSRC.LINKEDIN).length,
    rows: sources.map((s) => ({ source: s, candidates: candidates.filter((c) => CSRC.canonicalSource(c.source) === s).length })),
    range: { from: range.from || null, to: range.to || null },
  });
});

// PROFIT & LOSS + FORECAST (founder 2026-11-25: "i need this in accounts"): Accounts > Reports > Profit & Loss. Read-only; the money of
// the whole company, so it asks for both Accounts Reports and Invoices (the same pair the Placement margin view asks for).
const pnlCache = new Map();
router.get('/accounts/pnl', requirePerm(null, 'reports', 'Accounts Reports', 'view'), requirePerm('accounts', 'accounts', 'Invoices', 'view'), async (req, res) => {
  try {
    // Working it out takes long on the live server and the Invoices page asks for it too (2026-12-03): the same question
    // within 3 minutes gets the same answer, and people asking together share one working.
    const q = {
      fy: req.query.fy, month: req.query.month, from: req.query.from, to: req.query.to, yearly: req.query.yearly,
    };
    const key = JSON.stringify(q);
    let hit = pnlCache.get(key);
    if (!hit || Date.now() - hit.at > 180000) {
      hit = { at: Date.now(), p: require('../utils/profitLoss').buildProfitLoss(q) }; // eslint-disable-line global-require
      if (pnlCache.size > 50) pnlCache.clear();
      pnlCache.set(key, hit);
      hit.p.catch(() => pnlCache.delete(key));
    }
    res.json(await hit.p);
  } catch (e) {
    console.error('[reports] profit & loss', e); // eslint-disable-line no-console
    res.status(500).json({ error: 'The profit and loss could not be worked out.' });
  }
});

router.get('/accounts', requirePerm(null, 'reports', 'Accounts Reports', 'view'), async (req, res) => {
  const range = reportRange(req.query);
  if (range.error) return res.status(400).json({ error: range.error });
  const [allInvoices, allExpenses, allTransactions] = await Promise.all([
    prisma.invoice.findMany({ include: { client: true } }),
    prisma.officeExpense.findMany(),
    prisma.bankTransaction.findMany(),
  ]);
  // The date range narrows each source by its own date: an invoice by its
  // invoice date, a bill by its expense date (else when it was entered), a
  // statement line by its date.
  const invoices = allInvoices.filter((i) => inReportRange(range, i.invoiceDate));
  // The Office page's own rule: a hand loan / the owner's money and a REJECTED bill are not costs (routes/office.js officeScope).
  const expenses = allExpenses.filter((e) => e.entryKind !== 'hand' && e.approvalStatus !== 'REJECTED' && !require('../utils/cardPayment').isCardPayment(e)).filter((e) => inReportRange(range, e.expenseDate || e.createdAt));
  const transactions = allTransactions.filter((t) => inReportRange(range, t.date));
  // B2 — issued credit / debit notes (utils/invoiceTax.js withNotes): the
  // receivable, income and GST below are after them; an invoice without a
  // note reads exactly as before.
  const notesOf = await require('../utils/creditNotes').notesByInvoice(invoices.map((i) => i.id), { issuedOnly: true }); // eslint-disable-line global-require
  const NT = require('../utils/invoiceTax'); // eslint-disable-line global-require
  const rows = invoices.map((i) => {
    const wn = NT.withNotes(i, notesOf.get(i.id) || []);
    return {
      ...i,
      derived: deriveInvoiceStatus(i),
      total: wn.hasNotes ? wn.receivable : invoiceTotal(i),
      outstanding: invoiceOutstanding(i),
      netAmount: wn.hasNotes ? wn.billing : Number(i.amount || 0),
      netGst: wn.hasNotes ? wn.gst : Number(i.gst || 0),
      refundDue: wn.refundDue,
    };
  });

  // Totals use amount + GST - TDS, so they match what the client actually pays.
  const byStatus = ['Pending', 'Partially Paid', 'Overdue', 'Paid', 'Cancelled'].map((status) => {
    const list = rows.filter((i) => i.derived === status);
    return {
      status,
      count: list.length,
      amount: ROUND(list.reduce((sum, i) => sum + i.total, 0)),
      outstanding: ROUND(list.reduce((sum, i) => sum + i.outstanding, 0)),
    };
  });

  // Receivables ageing on the open invoices, by days past the due date.
  const today = new Date();
  const days = (d) => Math.floor((today - new Date(d)) / 86400000);
  const open = rows.filter((i) => i.derived !== 'Paid' && i.derived !== 'Cancelled');
  const bucketTests = [
    { bucket: 'Not yet due', test: (i) => !i.dueDate || days(i.dueDate) < 0 },
    { bucket: '0–30 days', test: (i) => i.dueDate && days(i.dueDate) >= 0 && days(i.dueDate) <= 30 },
    { bucket: '31–60 days', test: (i) => i.dueDate && days(i.dueDate) > 30 && days(i.dueDate) <= 60 },
    { bucket: '60+ days', test: (i) => i.dueDate && days(i.dueDate) > 60 },
  ];
  const buckets = bucketTests.map(({ bucket, test }) => {
    const list = open.filter(test);
    return { bucket, count: list.length, outstanding: ROUND(list.reduce((s, i) => s + i.outstanding, 0)) };
  });

  const byClientMap = new Map();
  open.forEach((i) => {
    const k = i.client?.name || '—';
    const cur = byClientMap.get(k) || { client: k, count: 0, outstanding: 0 };
    cur.count += 1;
    cur.outstanding = ROUND(cur.outstanding + i.outstanding);
    byClientMap.set(k, cur);
  });

  const gstCharged = ROUND(rows.filter((i) => i.derived !== 'Cancelled').reduce((s, i) => s + Number(i.netGst || 0), 0));
  const gstPaid = ROUND(expenses.reduce((s, e) => s + Number(e.gstAmount || 0), 0));
  const incomeNet = ROUND(rows.filter((i) => i.derived !== 'Cancelled').reduce((s, i) => s + Number(i.netAmount || 0), 0));
  const spendNet = ROUND(expenses.reduce((s, e) => s + (Number(e.monthlyAmount || 0) - Number(e.gstAmount || 0)), 0));

  // The prototype's own Accounts Reports table: one row per client that has
  // been invoiced, with Invoiced / Paid / Pending. The prototype totals the
  // bare `amount` and counts a whole invoice as paid the moment its status
  // says Paid; here Invoiced is amount + GST − TDS and Paid is the money
  // actually received, so a part-paid invoice reads correctly.
  const receivableMap = new Map();
  rows.filter((i) => i.derived !== 'Cancelled').forEach((i) => {
    const k = i.client?.name || '—';
    const cur = receivableMap.get(k) || { client: k, invoiced: 0, paid: 0, pending: 0 };
    cur.invoiced = ROUND(cur.invoiced + i.total);
    cur.paid = ROUND(cur.paid + Number(i.receivedAmount || 0));
    cur.refundDue = ROUND((cur.refundDue || 0) + Number(i.refundDue || 0));
    cur.pending = ROUND(cur.invoiced - cur.paid + cur.refundDue);
    receivableMap.set(k, cur);
  });

  res.json({
    receivables: [...receivableMap.values()].sort((a, b) => b.pending - a.pending),
    byStatus,
    ageing: buckets,
    byClient: [...byClientMap.values()].sort((a, b) => b.outstanding - a.outstanding),
    gstPosition: { charged: gstCharged, paid: gstPaid, payable: ROUND(gstCharged - gstPaid) },
    tdsDeducted: ROUND(rows.filter((i) => i.derived !== 'Cancelled').reduce((s, i) => s + Number(i.tds || 0), 0)),
    profitAndLoss: { incomeNet, spendNet, profit: ROUND(incomeNet - spendNet) },
    reconciliation: {
      total: transactions.length,
      unmatched: transactions.filter((t) => txnState(t) === 'Unmatched').length,
      matched: transactions.filter((t) => txnState(t) === 'Matched').length,
      reconciled: transactions.filter((t) => txnState(t) === 'Reconciled').length,
      ignored: transactions.filter((t) => txnState(t) === 'Ignored').length,
    },
    range: { from: range.from || null, to: range.to || null },
    // EVERY NUMBER OPENS ITS LIST (reconciliation 2026-10-06): the rows the figures above add up,
    // in the same words the Accounts Dashboard lists use (pages/accounts/dash/Drill.jsx).
    drill: {
      invoices: rows.filter((i) => i.derived !== 'Cancelled').map((i) => ({
        id: i.id,
        client: i.client?.name || '—',
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.invoiceDate,
        dueDate: i.dueDate,
        billing: ROUND(i.netAmount),
        gst: ROUND(i.netGst),
        invoiceValue: ROUND(i.netAmount + i.netGst),
        tds: ROUND(i.tds),
        receivable: ROUND(i.total),
        received: ROUND(i.receivedAmount),
        pending: ROUND(i.outstanding),
        status: i.derived,
        bucket: i.derived !== 'Paid' ? (bucketTests.find((b) => b.test(i)) || {}).bucket || null : null,
      })),
      bills: expenses.map((e) => {
        const gross = ROUND(e.monthlyAmount);
        const gstAmt = ROUND(e.gstAmount);
        const tdsAmt = ROUND(e.tdsAmount);
        return {
          id: e.id, date: e.expenseDate || null, category: e.category || '—', vendor: e.vendor || null, billNumber: e.billNumber || null, code: e.expenseCode || null,
          base: ROUND(gross - gstAmt), gst: gstAmt, tds: tdsAmt, afterGst: gross, net: ROUND(gross - tdsAmt),
          pending: e.paidStatus === 'Unpaid' ? ROUND(gross - tdsAmt) : 0, payStatus: e.paidStatus === 'Unpaid' ? 'Waiting for payment' : 'Paid',
        };
      }),
      bank: transactions.map((t) => ({ id: t.id, date: t.date, description: t.description, type: t.type, amount: ROUND(t.amount), state: txnState(t) })),
    },
  });
});

module.exports = router;

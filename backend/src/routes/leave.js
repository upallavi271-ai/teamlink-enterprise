const express = require('express');
const prisma = require('../db');
const { withWorkDetails } = require('../utils/workDetails'); // lists send work fields only, never bank / PAN / address
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { employeeWhere, employeeRecordWhere, employeeInScope, scopeDepartments, OUT_OF_SCOPE } = require('../utils/scope');
const workflow = require('../utils/approvalWorkflow');
const { withoutSystemAccounts, systemRequesterError } = require('../utils/systemAccounts');
const { can } = require('../middleware/auth');
const leaveText = require('../utils/leaveText');
const OH = require('../utils/optionalHoliday'); // one optional holiday of each pair: a paid holiday, not leave
const policy = require('../utils/leavePolicy');
const { pushNotification } = require('../utils/notify');
const { toXlsxBook } = require('../utils/tabularExport');
const { notifyDataIo } = require('../utils/dataIoNotify');
const leaveCharge = require('../utils/leaveCharge');
const attendancePolicy = require('../utils/attendancePolicy');
const hrmsNotify = require('../utils/hrmsNotify');
const earlyLogout = require('../utils/earlyLogoutCheck');
const genuine = require('../utils/leaveGenuine');
const onLeave = require('../utils/onLeaveToday');
const leaveMeta = require('../utils/leaveMeta');
const attachments = require('../utils/attachments'); // leave work-handover documents (2026-11-04)
const leadRule = require('../utils/leadLeave');
const markedLeave = require('../utils/markedLeave');
const leaveSplit = require('../utils/leaveSplit'); // pay-month rule: first days Team Lead then HR, the rest Super Admin (2026-11-27)
const PC = require('../utils/payrollCycle');
const P27 = require('../utils/policy2027'); // the leave policy of 16 Dec 2026
const { employeeStatusMatches } = require('../utils/hrStatus'); // the Employee status choice (Active / Exited / Relieved ...) every people list offers
const sickFirst = require('../utils/sickFirst'); // the first leave of every pay month counts as Sick Leave (2026-12-04)
const deadline = require('../utils/leaveDeadline'); // a leave not decided by its date is rejected (policy of 16 Dec 2026)
const accrual = require('../utils/leaveAccrual'); // Casual / Sick are earned one a month (2026-12-12)
const MR = require('../utils/leaveMonthly'); // a monthly release typed on a leave type (2026-12-29)
const applyLock = require('../utils/leaveApplyLock'); // the last duplicate check and the save, one person at a time (2026-12-07)

const router = express.Router();
router.use(requireAuth);
// Pulse HRMS sync, old-pending list, early-logout live check (routes/leavePulse.js). Mounted first so
// /pulse/... never meets the /:id/... routes below.
router.use('/pulse', require('./leavePulse'));

// An existing Pending / Approved request of ANY leave type on overlapping dates (opposite half days do not clash).
// Founder 2026-11-13: "leave okka employee apply chestey ahh roju malli apply chesukokudadhu, duplicate ani ravali" - a day already
// applied for (Casual, Sick, Planned, ...) cannot be applied for again under another type either. Rejected / Cancelled ones do not count.
async function duplicateOf({ employeeId, fromDate, toDate, halfDay = null, ignoreId = null }) {
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId, status: { in: ['Pending', 'Approved', 'Cancellation Requested'] }, fromDate: { lte: String(toDate).slice(0, 10) }, toDate: { gte: String(fromDate).slice(0, 10) }, ...(ignoreId ? { id: { not: ignoreId } } : {}) },
    select: { id: true, type: true, status: true, reason: true, fromDate: true, toDate: true },
    orderBy: { fromDate: 'asc' },
  });
  return rows.find((r) => {
    const h = leaveText.halfOf(r);
    return !(halfDay && h && h.toLowerCase() !== String(halfDay).toLowerCase());
  }) || null;
}
// The "already applied" answer, the same for the first check and the last one (made one person at a time, utils/leaveApplyLock.js).
function duplicateReply(res, clash) {
  const ex = require('../utils/exitDate'); // eslint-disable-line global-require
  const when = clash.fromDate === clash.toDate ? ex.dmy(clash.fromDate) : `${ex.dmy(clash.fromDate)} to ${ex.dmy(clash.toDate)}`;
  const half = leaveText.halfOf(clash);
  return res.status(409).json({
    error: `Duplicate leave: you already applied for ${OH.is(clash.type) ? 'an Optional Holiday' : /leave$/i.test(clash.type) ? clash.type : `${clash.type} leave`}${half ? ` (${half})` : ''} on ${when} (${clash.status === 'Cancellation Requested' ? 'Approved' : clash.status}). You cannot apply again for the same day.`,
    code: 'DUPLICATE_LEAVE',
    duplicateOf: clash.id,
  });
}

// ---------------------------------------------------------------------------
// THE APPROVAL CHAIN (§15). Leave is the FIRST workflow wired to the shared
// engine in utils/approvalWorkflow.js, not a leave-shaped feature:
//
//   Employee → TL → STL → HR → Assistant Manager → Manager → Super Admin
//
// The chain is resolved from the real reporting data (Employee.tl / .stl /
// .reportingManagerId, the department and team, and the configured scope
// departments of the Manager / Assistant Manager logins). Each level is
// configured as a REQUIRED approver or VISIBILITY-ONLY — see
// /leave/approval-levels below.
//
// NOTHING BELOW REPLACES THE EXISTING BEHAVIOUR. A leave still ends up
// Approved / Rejected / Cancelled on the LeaveRequest row, the balance is
// still drawn down once, and a request with no chain (anything raised before
// this shipped, until it is materialised) still decides in one step.
// ---------------------------------------------------------------------------
const WF = 'leave';
// Marker written by the PulseHRM leave import on Pending requests whose days
// the imported balance already counts as availed (see /:id/decision).
const LEAVE_PRECOUNTED = 'Leave imported — days already counted in PulseHRM availed';

// Lay the chain down for a request that predates it, so a pending leave
// raised before this shipped still shows a workflow rather than a blank. Same
// lazy pattern as ensureBalances() — no backfill migration, and it can never
// take a request that is already decided back to Pending.
async function ensureWorkflow(request) {
  if (!request || request.status !== 'Pending') return null;
  const existing = await prisma.approvalStep.findFirst({ where: { workflow: WF, recordId: request.id }, select: { id: true } });
  if (existing) return null;
  const employee = request.employee || await prisma.employee.findUnique({ where: { id: request.employeeId } });
  if (!employee) return null;
  const laid = await workflow.start({
    workflow: WF,
    recordId: request.id,
    employee,
    applicantUserId: employee.userId || null,
    applicantName: employee.name,
  });
  // A leave under the pay-month rule keeps its approvers (utils/leaveSplit.js), however late its chain is laid down.
  const split = await leaveSplit.of(request.id);
  if (split) await leaveSplit.shapeChain(request.id, split);
  return laid;
}

// Who may split a waiting leave by the pay-month rule: the Team Lead / STL named on its chain, or a login that decides any step
// (a Super Admin, an Internal HR admin).
const maySplit = (user, steps) => (steps || []).some((s) => ['TL', 'STL'].includes(s.level) && s.approverUserId === user.id)
  || leadRule.isRealSuperAdmin(user) || workflow.hasDirectPower(user, WF, steps || []);

// Never let a chain problem take an existing screen down — unhandled
// rejections have exited this process before.
async function safeEnsureWorkflow(request) {
  try { await ensureWorkflow(request); } catch (err) { console.error('[leave] workflow materialise failed', err.message); }
}

// A LEAVE THAT NO LONGER USES DAYS OF THE PAY MONTH (rejected, cancelled or deleted; founder 2026-12-09): a waiting leave of the same
// person that went to the Super Admin only because of it goes back to the Team Lead (utils/leaveSplit.js rebalance), who is told like for
// any new request. Never lets a problem here break the screen that cancelled / rejected the leave.
async function backToTeamLead(employeeId, user) {
  try {
    const moved = await leaveSplit.rebalance(employeeId, { by: user ? (user.name || user.email) : null, byUserId: user ? user.id : null });
    moved.forEach((m) => {
      if (!m.first || !m.first.approverUserId) return;
      hrmsNotify.leaveRaised({
        leave: m.leave, employee: m.employee, toUserId: m.first.approverUserId,
        note: `An earlier leave of this pay month is no longer counted, so this leave is now within the first days: ${leaveSplit.noticeFor(m.split)}`,
      }).catch((e) => console.error('[leave] telling the Team Lead failed', e.message));
    });
    return moved;
  } catch (err) {
    console.error('[leave] sending a waiting leave back to the Team Lead failed', err.message);
    return [];
  }
}


// Inclusive calendar-day span of a leave request, used when the client doesn't
// send an explicit `days` (e.g. a half-day request that overrides it).
// Who may take back an approval: HR and the Super Admin (an HR-super delegate is HR).
const REVOKERS = ['SUPER_ADMIN', 'ADMIN', 'HR'];
// a leave the system rejected because nobody decided it by its date (utils/leaveDeadline.js): frozen, until HR / Super Admin revoke that
const autoRejected = (l) => !!l && l.status === 'Rejected' && l.decidedBy === deadline.BY;
const mayRevoke = (u) => !!u && (!!u.hrSuper || REVOKERS.includes(u.hrmsRole && u.hrmsRole !== 'NONE' ? u.hrmsRole : u.role));

function daySpan(fromDate, toDate) {
  const from = new Date(fromDate);
  const to = new Date(toDate || fromDate);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 1;
  return Math.max(1, Math.round((to - from) / 86400000) + 1);
}

async function getConfig() {
  let cfg = await prisma.hrConfig.findFirst();
  if (!cfg) cfg = await prisma.hrConfig.create({ data: {} });
  return cfg;
}

// A leave type's entitlement expressed as days for the current year, so a monthly
// cap (e.g. 1 Sick Leave/month) turns into a comparable annual balance.
function annualEntitlement(type) {
  if (!type || type.unit === 'unpaid') return 0;
  return type.unit === 'month' ? Number(type.cap || 0) * 12 : Number(type.cap || 0);
}

// Balances are created lazily from the active leave types the first time an
// employee's balance is read or decremented, so adding a leave type later just
// works and no backfill migration is needed.
async function ensureBalances(employeeIds) {
  const types = (await prisma.leaveType.findMany()).filter((t) => t.active);
  if (!types.length || !employeeIds.length) return;
  const existing = await prisma.leaveBalance.findMany({ where: { employeeId: { in: employeeIds } } });
  const have = new Set(existing.map((b) => `${b.employeeId}|${b.type}`));
  const missing = [];
  employeeIds.forEach((employeeId) => {
    types.forEach((t) => {
      if (!have.has(`${employeeId}|${t.name}`)) missing.push({ employeeId, type: t.name, total: annualEntitlement(t), taken: 0 });
    });
  });
  if (!missing.length) return;
  try {
    await prisma.leaveBalance.createMany({ data: missing });
  } catch (err) {
    // two requests at the same moment (2026-12-07): the other one made some of these rows first - make the rest one by one
    if (err.code !== 'P2002') throw err;
    for (const row of missing) { // eslint-disable-line no-restricted-syntax
      await prisma.leaveBalance.create({ data: row }).catch((e) => { if (e.code !== 'P2002') throw e; }); // eslint-disable-line no-await-in-loop
    }
  }
}

// DEPARTMENT-SCOPED. employeeRecordWhere() already resolves the three tiers —
// global / this user's departments / themselves only — so the self-only branch
// that used to live here is gone rather than duplicated.
//
// VISIBILITY HAS TWO HALVES NOW. Department scope, unchanged — and CHAIN
// MEMBERSHIP: "everyone above in the chain can see the request". A TL named
// on a request's chain sees it even when the applicant sits in a department
// they are not scoped to; a TL from another team is on neither half and the
// request simply is not in their list. Being able to SEE it is still not
// being able to ACT on it — that is the current owner only (see /decision).
router.get('/', async (req, res, next) => {
  try {
    const scoped = employeeRecordWhere(req.user);
    const ownEmp = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
    const onMyChain = await workflow.recordIdsForParticipant(WF, req.user.id);
    const where = {};
    if (Object.keys(scoped).length) {
      where.OR = onMyChain.length ? [scoped, { id: { in: onMyChain } }] : [scoped];
    }
    if (req.query.employeeId) where.employeeId = req.query.employeeId;
    if (req.query.status) where.status = req.query.status;
    const leave = await prisma.leaveRequest.findMany({ where, include: { employee: true }, orderBy: { createdAt: 'desc' } });
    // Materialise the chain for any pending request raised before this
    // shipped, then summarise. Both are best-effort: the list must render.
    await Promise.all(leave.filter((l) => l.status === 'Pending').map(safeEnsureWorkflow));
    let summaries = {};
    try {
      summaries = await workflow.summariesFor(WF, leave.map((l) => l.id));
    } catch (err) {
      console.error('[leave] workflow summaries failed', err.message);
    }
    // The reason, the employee's comments and the half-day session come apart
    // for the list and its tooltip (utils/leaveText.js), and every row says
    // who approved / decided it — or whom it is waiting on.
    let charged = new Map();
    try { charged = await leaveCharge.chargedMap(leave.filter((l) => l.status !== 'Pending').map((l) => l.id)); } catch { charged = new Map(); }
    // HRMS item 8: genuine pending vs not (left / duplicate / old); item 4: the early-logout chip. Same truth on every screen.
    let pendingState = new Map();
    try { pendingState = await genuine.classify(leave.filter((l) => l.status === 'Pending')); } catch { pendingState = new Map(); }
    let earlyOf = new Map();
    const showEarly = !req.user.caps.hrmsSelfOnly || !!ownEmp;
    if (showEarly) { try { earlyOf = await earlyLogout.snapshotsOf(leave.map((l) => l.id)); } catch { earlyOf = new Map(); } }
    let metaOf = new Map();
    try { metaOf = await leaveMeta.metaMap(leave.map((l) => l.id)); } catch { metaOf = new Map(); }
    // ?genuine=1 : the Pending Approvals view - leavers' / duplicate / old pending requests are left out (HR sees them under Old pending).
    const shown = String(req.query.genuine || '') === '1' ? leave.filter((l) => l.status !== 'Pending' || !pendingState.has(l.id)) : leave;
    res.json(shown.map((l) => {
      const t = leaveText.parse(l.reason);
      const ev = earlyOf.get(l.id);
      const mine = !!(ownEmp && l.employeeId === ownEmp.id);
      return {
        ...withWorkDetails(l),
        // The person's own request: they may cancel it (POST /:id/cancel), whatever their role.
        mine,
        canSelfCancel: mine && (l.status === 'Pending' || ((l.status === 'Approved' || l.status === 'Cancellation Requested') && String(l.fromDate || '') > istToday())),
        canRevoke: !mine && (l.status === 'Approved' || autoRejected(l)) && mayRevoke(req.user),
        pendingState: l.status === 'Pending' ? (pendingState.get(l.id) || 'genuine') : null,
        source: (metaOf.get(l.id) || {}).source || 'TeamLink',
        // Under the pay-month rule (utils/leaveSplit.js): who approves this row, and which part of the application it is.
        split: (() => { const sp = (metaOf.get(l.id) || {}).split; return sp ? { kind: sp.kind, hr: sp.hr, leadOnly: !!sp.leadOnly, part: sp.part, of: sp.of, limit: sp.limit, carried: sp.carried || 0, totalDays: sp.totalDays, fromDate: sp.fromDate, toDate: sp.toDate } : null; })(),
        earlyLogout: ev && (mine || !req.user.caps.hrmsSelfOnly) ? { state: ev.state, chip: ev.chip || null, text: ev.text, date: ev.date || null } : null,
        // Days really taken from the balance (items 4/6), when the ledger has it.
        chargedDays: charged.has(l.id) ? charged.get(l.id) : null,
        reasonText: t.reasonText,
        employeeComments: t.employeeComments || null,
        halfDay: leaveText.halfOf(l),
        details: t.details,
        decision: policy.decisionInfo(l, summaries[l.id] || null),
        workflow: summaries[l.id] || null,
      };
    }));
  } catch (err) {
    next(err);
  }
});

// ---- The approval chain for ONE request -----------------------------------
// Current Owner · Current Status · Next Approver · Previous Approvers ·
// Pending Since · Due Date — plus every step with its state, which is what the
// Approval Workflow panel draws.
// ---- WORK HANDOVER (2026-11-04) ----------------------------------------------------------------------------------------------------------
const HANDOVER_MAX_FILES = 10;
const HANDOVER_LEFT = ['Relieved', 'Exited'];
// WHO MAY TAKE OVER (founder 2026-11-04: "TLs leave apply chestey handover only TLs ki and valla department employees ki matrame cheyali,
// employee handover chestey valla department vallu matram kanipinchali, multiple employees ki handover cheyochu"):
//   the applicant is a TL / STL  -> the TLs (and STLs) of any department + the people of their own department
//   anybody else                 -> the people of their own department
// never the applicant, never people who left.
const LEAD_ROLES = ['TL', 'STL'];
async function handoverPool(applicant) {
  if (!applicant) return [];
  const u = applicant.userId ? await prisma.user.findUnique({ where: { id: applicant.userId }, select: { hrmsRole: true, role: true } }) : null;
  const lead = !!u && (LEAD_ROLES.includes(u.hrmsRole) || LEAD_ROLES.includes(u.role));
  const rows = await prisma.employee.findMany({
    where: { employmentStatus: { notIn: HANDOVER_LEFT }, id: { not: applicant.id } },
    select: { id: true, name: true, employeeCode: true, department: true, userId: true, user: { select: { hrmsRole: true, role: true } } },
    orderBy: { name: 'asc' },
  });
  const sameDept = (e) => !!applicant.department && e.department === applicant.department;
  const isLead = (e) => !!e.user && (LEAD_ROLES.includes(e.user.hrmsRole) || LEAD_ROLES.includes(e.user.role));
  return rows.filter((e) => sameDept(e) || (lead && isLead(e)))
    .map((e) => ({ id: e.id, name: e.name, employeeCode: e.employeeCode, department: e.department, userId: e.userId, lead: isLead(e) }))
    .sort((a, b) => (sameDept(b) - sameDept(a)) || (b.lead - a.lead) || a.name.localeCompare(b.name));
}
async function saveHandover(leave, employee, b, user) {
  const ids = [...new Set([...(Array.isArray(b.handoverToIds) ? b.handoverToIds : []), b.handoverToId].map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 20);
  const notes = String(b.handoverNotes || '').trim().slice(0, 3000);
  if (!ids.length && !notes) return null;
  const pool = ids.length ? await handoverPool(employee) : [];
  const to = pool.filter((p) => ids.includes(p.id));
  const first = to[0] || null;
  const h = {
    to: to.map((t) => ({ id: t.id, name: t.name, code: t.employeeCode, department: t.department })),
    toId: first ? first.id : null, toName: first ? to.map((t) => t.name).join(', ') : null, toCode: first && to.length === 1 ? first.employeeCode : null,
    notes, files: [], at: new Date().toISOString(), by: user.name,
  };
  await leaveMeta.setMeta(leave.id, { handover: h });
  const who = employee ? employee.name : 'A colleague';
  for (const t of to) { // eslint-disable-line no-restricted-syntax
    if (!t.userId) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    await prisma.notification.create({ data: {
      userId: t.userId, channel: 'In-App', status: 'Delivered', recipient: t.name,
      title: `${who} handed over work to you (leave ${leave.fromDate}${leave.toDate !== leave.fromDate ? ` to ${leave.toDate}` : ''})`.slice(0, 190),
      message: `${notes ? `What to take over: ${notes}\n` : ''}${to.length > 1 ? `Also given to: ${to.filter((x) => x.id !== t.id).map((x) => x.name).join(', ')}\n` : ''}Open: /leave?tab=requests&open=${leave.id}`,
    } }).catch(() => {});
  }
  return h;
}
const publicHandover = (h, id) => (h ? { ...h, files: (h.files || []).map((f, i) => ({ n: i, name: f.name, size: f.size, type: f.type, at: f.at, url: `/leave/${id}/handover-files/${i}` })) } : null);

// the people this applicant may hand work over to (handoverPool above)
router.get('/handover-people', async (req, res, next) => {
  try {
    const me = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true, department: true, userId: true } });
    const forId = String(req.query.employeeId || '') || (me && me.id) || '';
    const of = forId ? await prisma.employee.findUnique({ where: { id: forId }, select: { id: true, department: true, userId: true } }) : me;
    const people = (await handoverPool(of)).map(({ userId, ...rest }) => rest); // eslint-disable-line no-unused-vars
    res.json({ people });
  } catch (err) { next(err); }
});

// a document for the handover, one per request (PDF, picture, Word, Excel; 10 MB): the applicant or whoever applied for them
router.post('/:id/handover-files', async (req, res, next) => {
  try {
    const request = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!request) return res.status(404).json({ error: 'Leave request not found' });
    const mine = request.employee && request.employee.userId === req.user.id;
    if (!mine && !employeeInScope(req.user, request.employee)) return res.status(403).json(OUT_OF_SCOPE);
    const meta = (await leaveMeta.getMeta(request.id)) || {};
    const h = meta.handover || { toId: null, toName: null, notes: '', files: [], at: new Date().toISOString(), by: req.user.name };
    if ((h.files || []).length >= HANDOVER_MAX_FILES) return res.status(400).json({ error: `At most ${HANDOVER_MAX_FILES} documents for one leave.` });
    let stored;
    try {
      const parsed = await attachments.parseMultipart(req, { maxBytes: 10 * 1024 * 1024 });
      stored = attachments.store(parsed.file, { maxBytes: 10 * 1024 * 1024, allowWord: true, allowSheet: true });
    } catch (err) {
      return res.status(err.code === 'TOO_LARGE' ? 413 : 400).json({ error: err.code === 'BAD_TYPE' ? 'Add a PDF, a picture, a Word or an Excel file.' : (attachments.MESSAGE[err.code] || 'The file could not be added.') });
    }
    h.files = [...(h.files || []), { stored: stored.billFile, name: stored.billName, type: stored.billMime, size: stored.billSize, at: new Date().toISOString(), by: req.user.name }];
    await leaveMeta.setMeta(request.id, { handover: h });
    await logAudit({ userId: req.user.id, action: 'Leave handover document added', entity: 'LeaveRequest', entityId: request.id, toValue: stored.billName });
    return res.status(201).json({ handover: publicHandover(h, request.id) });
  } catch (err) { return next(err); }
});

// open a handover document: whoever may see the leave, and the person taking over
router.get('/:id/handover-files/:n', async (req, res, next) => {
  try {
    const request = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!request) return res.status(404).json({ error: 'Leave request not found' });
    const meta = (await leaveMeta.getMeta(request.id)) || {};
    const h = meta.handover;
    const f = h && (h.files || [])[Number(req.params.n)];
    if (!f) return res.status(404).json({ error: 'Document not found' });
    let taker = false;
    const takerIds = (h.to && h.to.length ? h.to.map((t) => t.id) : [h.toId]).filter(Boolean);
    if (takerIds.length) { const me = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } }); taker = !!(me && takerIds.includes(me.id)); }
    if (!taker && !await workflow.canSee(WF, request.id, req.user, request.employee)) return res.status(403).json(OUT_OF_SCOPE);
    const full = attachments.resolveStored(f.stored);
    if (!full) return res.status(404).json({ error: 'The file is no longer on the server' });
    res.setHeader('Content-Type', f.type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(f.name || 'document').replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(full);
  } catch (err) { return next(err); }
});

router.get('/:id/workflow', async (req, res, next) => {
  try {
    const request = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!request) return res.status(404).json({ error: 'Leave request not found' });
    if (!await workflow.canSee(WF, request.id, req.user, request.employee)) {
      return res.status(403).json(OUT_OF_SCOPE);
    }
    await safeEnsureWorkflow(request);
    const steps = await workflow.loadSteps(WF, request.id);
    const current = steps.find((s) => s.status === 'Pending');
    const { mayAct } = await workflow.permissionFor(WF, req.user);
    // The button is drawn only for the login that owns this step. A Super
    // Admin who is not the owner gets the separate "decide directly" buttons
    // (view.canDirect). The refusal itself comes from the API — see /decision.
    // Days beyond the pay month's first days (utils/leaveSplit.js) are the Super Admin's alone, so no button is drawn for anybody else.
    const split = await leaveSplit.of(request.id);
    const superOnly = !!(split && split.kind === 'sa') && !leadRule.isRealSuperAdmin(req.user);
    const canAct = !!(current && mayAct && current.approverUserId === req.user.id) && !superOnly;
    const view = await workflow.view(WF, request.id, req.user, { canAct });
    if (view && superOnly) view.canDirect = false;
    const text = leaveText.parse(request.reason);
    // THE TL RULE, for the login looking at it: may they approve this one?
    let tl = null;
    if (current && (canAct || !view)) {
      if (policy.actingAsTl(req.user, current)) {
        const thenHr = steps.some((s) => s.level === 'HR' && s.status === 'Waiting');
        tl = split && split.kind === 'tl'
          ? { allowed: true, note: `${leaveSplit.explain({ ...split, hr: thenHr })} ${thenHr ? 'After your approval it goes to HR. ' : ''}A reason is required to approve.` }
          : await policy.evaluateTlRule(await policy.getTlRule(), request);
      }
    }
    // REASSIGN — the current owner (or a Super Admin) may hand it on.
    const mayReassign = !!(current && mayAct && !superOnly && (current.approverUserId === req.user.id || workflow.hasDirectPower(req.user, WF, steps)));
    let reassignTargets = mayReassign ? await policy.reassignTargets(steps, request.employee ? request.employee.userId : null, { allowTemp: !!(request.employee && policy.isTempAccount(request.employee.name, request.employee.employeeCode)) }) : [];
    if (split && split.kind === 'sa') reassignTargets = reassignTargets.filter((t) => t.level === 'SUPER_ADMIN');
    // Department of every possible new approver, so the picker can narrow by department (cascading filter rule).
    if (reassignTargets.length) {
      const emps = await prisma.employee.findMany({ where: { userId: { in: reassignTargets.map((t) => t.userId) } }, select: { userId: true, department: true } });
      const deptOf = new Map(emps.map((e) => [e.userId, e.department || null]));
      reassignTargets.forEach((t) => { t.department = deptOf.get(t.userId) || null; });
    }
    // HRMS item 4: the early-logout check, for the applicant and for approvers only (never a plain colleague).
    const isApplicant = !!(request.employee && request.employee.userId === req.user.id);
    let early = null;
    // The early-logout check and the handover of a leave in parts were saved on its first part.
    const firstId = split ? split.group : request.id;
    if (isApplicant || !req.user.caps.hrmsSelfOnly) {
      early = await earlyLogout.snapshotOf(firstId);
      if (early) early = { ...early, snapshot: true };
      else if (request.employee && firstId === request.id) { try { early = { ...(await earlyLogout.compute(request.employee, request.fromDate)), snapshot: false }; } catch { early = null; } }
    }
    const meta = await leaveMeta.getMeta(request.id);
    const firstMeta = firstId === request.id ? meta : await leaveMeta.getMeta(firstId);
    const handover = publicHandover(firstMeta && firstMeta.handover, firstId);
    // THE EMPLOYEE'S LEAVES, ON THE APPROVE / REJECT SCREEN (founder 2026-11-25): for the person themselves and for approvers only.
    let employeeLeave = null;
    if (request.employee && (isApplicant || mayAct || await workflow.isParticipant(WF, request.id, req.user.id))) {
      try { employeeLeave = await employeeLeaveFor(request, split); } catch (e) { console.error('[leave] employee history failed', e.message); }
    }
    // how many days of THIS request count as Sick Leave (the first leave of its pay month)
    const sickDays = employeeLeave ? (await sickDaysOf(request.employeeId).catch(() => new Map())).get(request.id) || 0 : 0;
    // A LEAVE APPLIED BEFORE THE PAY-MONTH RULE: offered to be split by it, to those who may press the button (utils/leaveSplit.js movable).
    let canSplit = null;
    if (!split && mayAct && maySplit(req.user, steps)) {
      const p = await leaveSplit.movable(request, request.employee).catch((e) => { console.error('[leave] split offer failed', e.message); return null; });
      if (p) canSplit = { limit: p.limit, totalDays: p.totalDays, parts: p.parts, hr: leaveSplit.firstApprovers(steps).some((s) => s.level === 'HR') };
    }
    const handoffs = (await prisma.auditLog.findMany({
      where: { entity: 'LeaveRequest', entityId: request.id, action: policy.REASSIGNED },
      orderBy: { createdAt: 'asc' },
    })).map((a) => ({ from: a.fromValue, to: a.toValue, by: a.actorName, reason: a.reason, at: a.createdAt }));
    // THE CHAIN SCREEN (founder 2026-10-28: "chain ani vere screen open avvali, dantlo evaru e dates lo approve chesaru ani detail ga,
    // leave reason kuda"): every recorded event of this request, oldest first, with who and when.
    const audit = await prisma.auditLog.findMany({ where: { entity: 'LeaveRequest', entityId: request.id }, orderBy: { createdAt: 'asc' } });
    const whoIds = [...new Set(audit.filter((a) => !a.actorName && a.userId).map((a) => a.userId))];
    const whoName = new Map((whoIds.length ? await prisma.user.findMany({ where: { id: { in: whoIds } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
    const history = audit.map((a) => ({
      at: a.createdAt, action: a.action, by: a.actorName || whoName.get(a.userId) || null,
      from: a.fromValue || null, to: a.toValue || null, reason: a.reason || null,
    }));
    return res.json({
      handover,
      history,
      canSplit,
      sickDays,
      carry: await carryOf(request.employee),
      leave: {
        id: request.id,
        employee: request.employee ? {
          id: request.employee.id, name: request.employee.name, code: request.employee.employeeCode,
          department: request.employee.department, team: request.employee.team, designation: request.employee.designation,
          joinedOn: request.employee.dateOfJoining ? new Date(request.employee.dateOfJoining).toISOString().slice(0, 10) : null,
        } : null,
        type: request.type,
        fromDate: request.fromDate,
        toDate: request.toDate,
        days: request.days,
        reason: request.reason,
        reasonText: text.reasonText,
        employeeComments: text.employeeComments || null,
        halfDay: leaveText.halfOf(request),
        details: text.details,
        status: request.status,
        rejectReason: request.rejectReason,
        approvalReason: request.approvalReason,
        decidedBy: request.decidedBy,
        decidedAt: request.decidedAt,
        appliedAt: request.createdAt,
        canRevoke: (request.status === 'Approved' || autoRejected(request)) && mayRevoke(req.user) && (!request.employee || request.employee.userId !== req.user.id),
        cancelledBy: request.cancelledBy || null,
        cancelledAt: request.cancelledAt || null,
        cancelReason: request.cancelReason || null,
        decision: policy.decisionInfo(request, view ? { currentOwnerName: view.currentOwner && view.currentOwner.name, currentLabel: view.currentLabel } : null),
      },
      workflow: view,
      tl,
      split: split ? { kind: split.kind, leadOnly: !!split.leadOnly, part: split.part, of: split.of, limit: split.limit, carried: split.carried || 0, totalDays: split.totalDays, fromDate: split.fromDate, toDate: split.toDate, months: split.months, parts: await leaveSplit.parts(split) } : null,
      employeeLeave,
      reassign: { allowed: mayReassign && reassignTargets.length > 0, targets: reassignTargets },
      earlyLogout: early,
      source: (meta && meta.source) || 'TeamLink',
      pulse: meta && meta.pulseStatus ? { status: meta.pulseStatus, by: meta.pulseBy || null, at: meta.pulseAt || null } : null,
      handoffs,
    });
  } catch (err) {
    return next(err);
  }
});

// ---- REQUIRED vs VISIBILITY-ONLY, per level -------------------------------
// "each level approval required aa / visibility-only aa separate ga define
// cheyyali". Anyone who can read the leave screen reads the policy; only a
// login the matrix grants `configure` on Leave & Holidays changes it.
router.get('/approval-levels', async (req, res, next) => {
  try {
    res.json({ workflow: WF, levels: await workflow.levelConfigList(WF) });
  } catch (err) {
    next(err);
  }
});

router.put('/approval-levels/:level', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res, next) => {
  try {
    const { mode, slaHours, active } = req.body;
    const row = await workflow.setLevelConfig(WF, req.params.level, { mode, slaHours, active });
    await logAudit({ userId: req.user.id, action: 'Leave approval level updated', entity: 'ApprovalLevelConfig', entityId: row.id, toValue: `${row.level}: ${row.mode}${row.slaHours ? ` / ${row.slaHours}h` : ''}` });
    // A policy change applies to the NEXT request. Live requests keep the
    // slaHours they were raised with, so nothing silently re-dates itself.
    res.json({ workflow: WF, levels: await workflow.levelConfigList(WF) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

// Says (no longer blocks - founder 2026-10-26) when too much of the employee's department would be on
// leave for the same dates at once — whichever cap (% or flat headcount) is
// stricter wins, matching the reference app's Concurrent Leave Cap policy.
async function wouldExceedConcurrentCap(employee, fromDate, toDate) {
  if (!employee.department) return null;
  const cfg = await prisma.hrConfig.findFirst();
  if (!cfg) return null;
  const deptSize = await prisma.employee.count({ where: { department: employee.department, employmentStatus: { not: 'Relieved' } } });
  if (!deptSize) return null;
  const overlapping = await prisma.leaveRequest.findMany({
    where: { status: { in: ['Approved', 'Pending'] }, fromDate: { lte: toDate }, toDate: { gte: fromDate }, employee: { department: employee.department } },
  });
  const projected = overlapping.length + 1;
  const pctCap = Math.floor((deptSize * cfg.concurrentLeaveCapPct) / 100);
  const cap = Math.min(pctCap || deptSize, cfg.concurrentLeaveCapFlat || deptSize);
  if (projected > cap) return `This would put ${projected} of ${deptSize} ${employee.department} employees on leave at once (cap: ${cap}).`;
  return null;
}

// OVER THE TL LIMIT = NO TL DECISION AT ALL (founder 2026-10-28: "2 days kante ekkuva TL asala approve cheyaledu, HR, Super Admin
// matram chestaru"). An employee's request longer than the TL limit (HR leave settings, default 2 days) skips the TL: every step
// before HR is shown as Visibility and HR decides (the Super Admin may decide directly, as always). Returns the HR step or null.
// A TL's OWN leave keeps its own rule (utils/leadLeave.js: only the Super Admin approves it).
const sendPastTl = (leaveId) => policy.routePastTl(leaveId); // utils/leavePolicy.js (also used by bulk Leave marks)
const overTlLimit = (leave, employee) => policy.isOverTlLimit(leave, employee);

router.post('/', async (req, res, next) => {
  try {
  const { fromDate, reason } = req.body;
  let { type, toDate } = req.body;
  // AN OPTIONAL HOLIDAY (utils/optionalHoliday.js): one whole day, a paid holiday - no balance, no pay-month quota, no handover.
  const optional = OH.is(type);
  if (optional) {
    type = OH.TYPE;
    if (req.body.halfDay) return res.status(400).json({ error: 'An optional holiday is a whole day.' });
    toDate = fromDate;
  }
  // FULL DAY / HALF DAY. A half day is one date, 0.5 day, First or Second half.
  const halfDay = leaveText.HALF_DAYS.find((h) => h.toLowerCase() === String(req.body.halfDay || '').trim().toLowerCase()) || null;
  if (req.body.halfDay && !halfDay) return res.status(400).json({ error: 'Half day must be First Half or Second Half.' });
  if (halfDay) toDate = fromDate;
  let employeeId = req.body.employeeId;
  let employee;
  if (!employeeId && !req.user.caps.hrmsSelfOnly) {
    // Applying for yourself from an HR login.
    employee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
    if (employee) employeeId = employee.id;
  }
  if (req.user.caps.hrmsSelfOnly) {
    employee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
    if (!employee) return res.status(404).json({ error: 'No employee record linked to this account' });
    employeeId = employee.id;
  } else if (employeeId) {
    employee = await prisma.employee.findUnique({ where: { id: employeeId } });
  }
  if (!employeeId || !type || !fromDate || !toDate) {
    return res.status(400).json({ error: 'employeeId, type, fromDate and toDate are required' });
  }
  if (employee) {
    // Applying on somebody else's behalf stays inside the caller's scope.
    if (employee.userId !== req.user.id && !employeeInScope(req.user, employee)) return res.status(403).json(OUT_OF_SCOPE);
    // Super Admin is a system account: never a requester on the chain.
    const sys = await systemRequesterError(employee, 'leave');
    if (sys) return res.status(403).json({ error: sys });
    // how far back leave may be asked (utils/everydayControls.js; no limit until the Super Admin sets one)
    const old = await require('../utils/everydayControls').oldDateRefusal(req.user, 'leave', fromDate, reason); // eslint-disable-line global-require
    if (old) return res.status(400).json({ error: old, code: 'OLD_DATE' });
    // NO DUPLICATES (HRMS item 8): the same person cannot apply again for a day that already has a leave (any type) waiting or approved.
    {
      const clash = await duplicateOf({ employeeId, fromDate, toDate, halfDay });
      if (clash) return duplicateReply(res, clash);
    }
    if (optional) {
      const no = await OH.refusal({ employeeId, date: fromDate, self: employee.userId === req.user.id });
      if (no) return res.status(400).json({ error: no, code: 'OPTIONAL_HOLIDAY' });
    }
    // A REMINDER, NOT A BLOCK (founder 2026-10-26: "employee apply cheyochu, leave apply avali, valla department lo leave lo unna kuda"):
    // the employee may apply even when colleagues are away; the cap is only said back with the saved request.
    req.leaveTeamNotice = await wouldExceedConcurrentCap(employee, fromDate, toDate);
    // THE TEAM LIMIT (founder 2026-11-25, utils/teamLeaveLimit.js): at most N people of ONE team (same department + team name) on leave
    // on the same day, counted day by day. A third person in Education Team-A cannot apply for a day when two are already away; Team-B is
    // counted on its own. Whoever holds Leave & Holidays / configure (HR, Admin, Super Admin) may apply beyond it on purpose.
    {
      const tl = await require('../utils/teamLeaveLimit').check(employee, fromDate, toDate); // eslint-disable-line global-require
      if (tl && tl.blocked) {
        const mayOverride = req.body.overrideTeamLimit && await can(req.user, 'hrms', 'hrms', 'Leave & Holidays', 'configure');
        if (!mayOverride) return res.status(409).json({ error: tl.message, code: 'TEAM_LEAVE_FULL', teamLimit: tl });
        req.leaveTeamLimitOverride = tl;
      }
    }
  }
  if (String(toDate) < String(fromDate)) return res.status(400).json({ error: 'To date cannot be before From date.' });
  // LEAVE ENDS WITH THE JOB (HRMS spec item 7, utils/exitDate.js): no leave for days after the last working day.
  {
    const exitDate = require('../utils/exitDate'); // eslint-disable-line global-require
    const exitOn = await exitDate.effectiveExitDate(employeeId).catch(() => null);
    if (exitOn && String(fromDate) > exitOn) {
      return res.status(400).json({ error: `${employee ? employee.name : 'This person'}'s last working day is ${exitDate.dmy(exitOn)}, so leave cannot start after it.`, code: 'AFTER_EXIT' });
    }
    if (exitOn && String(toDate) > exitOn) {
      return res.status(400).json({ error: `${employee ? employee.name : 'This person'}'s last working day is ${exitDate.dmy(exitOn)}. Leave can run only until that day: change the end date to ${exitOn}.`, code: 'AFTER_EXIT' });
    }
  }
  // Sundays (week off) and company festival / holiday dates are NOT counted (founder, 2026-10-15; utils/leaveDays.js).
  let counted = null;
  if (!halfDay) {
    try { counted = await require('../utils/leaveDays').countFor(fromDate, toDate); } catch (e) { console.error('[leave] day count failed', e.message); } // eslint-disable-line global-require
    if (counted && counted.calendarDays > 0 && counted.countedDays === 0) {
      return res.status(400).json({ error: 'These dates are all Sundays or company holidays, so no leave is needed for them.', code: 'ALL_OFF', skipped: counted.skipped });
    }
  }
  const askedDays = req.body.days != null ? Number(req.body.days) : null;
  const days = halfDay ? 0.5 : Math.min(
    askedDays != null && Number.isFinite(askedDays) ? askedDays : Infinity,
    counted ? counted.countedDays : daySpan(fromDate, toDate),
  );
  if (!Number.isFinite(days) || days <= 0) return res.status(400).json({ error: 'Days must be more than 0.' });
  if (!halfDay && days > daySpan(fromDate, toDate)) return res.status(400).json({ error: `${days} days do not fit between ${fromDate} and ${toDate}.` });

  // THE LEAVE POLICY OF 16 DEC 2026 (utils/policy2027.js): what a person's own application has to meet. HR / Admin recording a leave
  // for somebody else is not held to the notice and handover rules.
  const policyLeave = await P27.appliesTo(fromDate);
  const selfApply = !!employee && employee.userId === req.user.id;
  if (policyLeave && selfApply && !optional) {
    const late = P27.noticeProblem({ type, fromDate });
    if (late) return res.status(400).json({ error: late, code: 'LEAVE_NOTICE' });
    const { cycle } = await require('../utils/leaveMonths').load(); // eslint-disable-line global-require
    const mine = await prisma.leaveRequest.findMany({
      where: { employeeId, type: OH.NOT_LEAVE, status: { in: ['Pending', 'Approved', 'Cancellation Requested'] }, toDate: { gte: P27.FROM } },
      select: { type: true, fromDate: true, toDate: true, days: true, reason: true },
    });
    const laid = async (r, half) => (await leaveSplit.daysOnDates({ fromDate: r.fromDate, toDate: r.toDate, days: r.days, halfDay: half }))
      .map((d) => ({ ...d, type: r.type }));
    const existing = (await Promise.all(mine.map((r) => laid(r, leaveText.halfOf(r))))).flat();
    const wantedDays = await laid({ type, fromDate, toDate, days }, halfDay);
    // Casual and Sick are released one a pay month, in turn, and unused days are saved until 15 Dec (founder 2026-12-29): only days
    // already released and not booked can be applied for
    const person = (await P27.people([employeeId], cycle)).get(employeeId);
    const short = P27.carryProblem({ type, wanted: wantedDays, existing, person });
    if (short) return res.status(400).json({ error: short, code: 'LEAVE_NOT_RELEASED' });
    // a team mate takes over first (for Sick Leave it is told with the message to the approver)
    if (P27.kindOf(type) !== 'sick') {
      const pool = await handoverPool(employee);
      const asked = [...(Array.isArray(req.body.handoverToIds) ? req.body.handoverToIds : []), req.body.handoverToId].filter(Boolean);
      if (pool.length && (!pool.some((p) => asked.includes(p.id)) || !String(req.body.handoverNotes || '').trim())) {
        return res.status(400).json({ error: 'Before leave, name the team mate who takes over your work and write what is pending.', code: 'HANDOVER_NEEDED' });
      }
    }
  }

  // VALIDATION AGAINST THE BALANCE. A type with an entitlement (cap > 0) may
  // not be applied for beyond what is available (balance minus pending). HR
  // (Leave configure) may override for a deliberate exception.
  const allAvail = await availabilityFor(employeeId, { on: fromDate });
  const avail = allAvail.find((t) => t.type === type);
  // the first leave day of a pay month comes out of Sick Leave, not out of this type (utils/sickFirst.js)
  const asSick = await sickFirst.portionFor(employeeId, { type, fromDate, toDate, days, halfDay }).catch(() => ({ days: 0 }));
  // Sick balance used up: the month's first day then has to fit in this type too (founder 2026-12-12: "else apply Planned Leave")
  const sickAvail = asSick.days ? allAvail.find((t) => t.type === asSick.sick) : null;
  const notInSick = sickAvail && sickAvail.earned ? Math.max(0, asSick.days - sickAvail.available) : 0;
  if (avail && avail.limited && days - asSick.days + notInSick > avail.available) {
    const mayOverride = req.body.overrideBalance && await can(req.user, 'hrms', 'hrms', 'Leave & Holidays', 'configure');
    if (!mayOverride) {
      return res.status(409).json({
        error: `${avail.earned && allAvail.some((t) => t.type === 'Planned Leave') ? 'Apply Planned Leave instead. ' : ''}Not enough ${type} balance: ${avail.available} day(s) available (${avail.remaining} left, ${avail.pending} pending), ${days} requested${asSick.days ? ` (${asSick.days} of them counted as ${asSick.sick})` : ''}.`,
        availability: avail,
      });
    }
  }
  const storedReason = leaveText.compose({ reason, comments: req.body.comments, details: [['Half day', halfDay]] });
  // THE LAST CHECK AND THE SAVE, ONE PERSON AT A TIME (founder 2026-12-07, utils/leaveApplyLock.js): Submit pressed twice used to
  // save the same leave twice, because both presses passed the check above before either was saved.
  const saving = await applyLock.oneAtATime(employeeId, async () => {
    const clash = await duplicateOf({ employeeId, fromDate, toDate, halfDay });
    if (clash) return { clash };
    // the partner of the pair may have been taken a moment ago
    const no = optional ? await OH.refusal({ employeeId, date: fromDate }) : null;
    if (no) return { refused: no };
    return { leave: await prisma.leaveRequest.create({ data: { employeeId, type, fromDate, toDate, days, reason: storedReason } }) };
  });
  if (saving.clash) return duplicateReply(res, saving.clash);
  if (saving.refused) return res.status(400).json({ error: saving.refused, code: 'OPTIONAL_HOLIDAY' });
  const { leave } = saving;
  await logAudit({ userId: req.user.id, action: 'Leave requested', entity: 'LeaveRequest', entityId: leave.id });
  if (req.leaveTeamLimitOverride) {
    await logAudit({ userId: req.user.id, action: 'Leave applied beyond the team limit', entity: 'LeaveRequest', entityId: leave.id, toValue: `${req.leaveTeamLimitOverride.teamName}: limit ${req.leaveTeamLimitOverride.limit}, full on ${req.leaveTeamLimitOverride.fullDates.join(', ')}` });
  }

  // THE CHAIN IS LAID DOWN THE MOMENT THE REQUEST IS RAISED, so "where does
  // this sit and who has acted" has an answer from second zero. A failure
  // here must not lose the employee's application — the request exists, and
  // the chain is materialised again on the next read (ensureWorkflow above).
  let chain = null;
  // The rows of this application: one, or one per kind of approval (utils/leaveSplit.js, the pay-month rule).
  let saved = [leave];
  let split = null;
  try {
    if (!employee) employee = await prisma.employee.findUnique({ where: { id: employeeId } });
    if (employee) {
      await workflow.start({
        workflow: WF,
        recordId: leave.id,
        employee,
        applicantUserId: employee.userId || null,
        applicantName: employee.name,
      });
      // WHO APPROVES, BY THE PAY MONTH (founder 2026-11-25 / 27, utils/leaveSplit.js): the first days of leave in the month need the Team
      // Lead and then HR, every further day the Super Admin. Not under that rule (switched off, a TL's own leave): as before.
      try {
        const hasBelowSuperAdmin = leaveSplit.firstApprovers(await workflow.loadSteps(WF, leave.id)).length > 0;
        const plan = hasBelowSuperAdmin && !optional ? await leaveSplit.plan({ employee, type, fromDate, toDate, days, halfDay, excludeId: leave.id }) : null;
        if (plan) { saved = await leaveSplit.divide(leave, plan); split = await leaveSplit.of(leave.id); }
      } catch (err) {
        console.error('[leave] the pay-month approval rule failed', err.message);
      }
      if (split) await leaveSplit.shapeChain(leave.id, split);
      else if (optional) await leaveSplit.optionalChain(leave, employee);
      else if (await overTlLimit(leave, employee)) await sendPastTl(leave.id);
      chain = workflow.summarize(await workflow.loadSteps(WF, leave.id));
    }
  } catch (err) {
    console.error('[leave] could not start the approval chain', err.message);
  }
  const [mine, ...more] = saved;
  // The other parts get their own chain. If that fails now it is laid down on the next read (ensureWorkflow).
  for (const row of more) { // eslint-disable-line no-restricted-syntax
    await logAudit({ userId: req.user.id, action: 'Leave requested', entity: 'LeaveRequest', entityId: row.id }); // eslint-disable-line no-await-in-loop
    await safeEnsureWorkflow({ ...row, employee }); // eslint-disable-line no-await-in-loop
  }
  const splits = new Map();
  for (const row of saved) { // eslint-disable-line no-restricted-syntax
    const sp = split ? await leaveSplit.of(row.id) : null; // eslint-disable-line no-await-in-loop
    if (!sp) continue; // eslint-disable-line no-continue
    splits.set(row.id, sp);
    await logAudit({ // eslint-disable-line no-await-in-loop
      userId: req.user.id, action: 'Leave approval by pay month', entity: 'LeaveRequest', entityId: row.id,
      toValue: `Part ${sp.part} of ${sp.of} (${row.fromDate} to ${row.toDate}, ${row.days} of ${days}): ${sp.kind === 'sa' ? 'Super Admin' : sp.leadOnly ? 'Team Lead' : sp.hr === false ? 'Team Lead (no HR set)' : 'Team Lead then HR'}; pay month ${sp.months.map((m) => `${m.label}: ${m.usedBefore} day(s) applied before`).join(', ')}`,
    });
  }
  // HRMS item 4: what the previous working day's attendance said, frozen with the request (approvers see this snapshot).
  let early = null;
  try { if (employee) early = await earlyLogout.snapshot(mine, employee); } catch (err) { console.error('[leave] early-logout check failed', err.message); }
  // HRMS item 2: the first approver of each part hears at once, bell + email, once per request.
  hrmsNotify.leaveRaised({ leave: mine, employee, early, note: splits.has(mine.id) ? leaveSplit.noticeFor(splits.get(mine.id)) : null })
    .catch((e) => console.error('[leave] notify approver failed', e.message));
  for (const row of more) { // eslint-disable-line no-restricted-syntax
    const first = (await workflow.loadSteps(WF, row.id).catch(() => [])).find((s) => s.status === 'Pending'); // eslint-disable-line no-await-in-loop
    if (first && first.approverUserId) {
      hrmsNotify.leaveRaised({ leave: row, employee, early, toUserId: first.approverUserId, note: splits.has(row.id) ? leaveSplit.noticeFor(splits.get(row.id)) : null })
        .catch((e) => console.error('[leave] notify approver failed', e.message));
    }
  }
  // WORK HANDOVER (founder 2026-11-04: "leave ki apply chesetappudu work handover employee assign ... reports and documents upload ki apply
  // chese daggare evvu"): who takes over, what to hand over, and (uploaded right after) the documents. Kept in leave meta; the person told.
  // A leave in parts keeps one handover (on the first part) for the whole dates.
  const handover = await saveHandover({ ...mine, toDate }, employee, req.body || {}, req.user).catch((e) => { console.error('[leave] handover', e.message); return null; });
  const parts = split ? saved.map((r) => ({ id: r.id, part: splits.get(r.id) ? splits.get(r.id).part : 1, kind: splits.get(r.id) ? splits.get(r.id).kind : null, fromDate: r.fromDate, toDate: r.toDate, days: r.days })) : null;
  return res.status(201).json({ ...mine, workflow: chain, ...(parts ? { split: { limit: split.limit, totalDays: split.totalDays, months: split.months, parts } } : {}), ...(handover ? { handover } : {}), ...(req.leaveTeamNotice ? { teamNotice: req.leaveTeamNotice } : {}), ...(asSick.days ? { sickDays: asSick.days } : {}) });
  } catch (err) {
    return next(err);
  }
});

// Approving a request of leaveReasonThresholdDays or more requires picking one of
// the configured approval reasons; rejecting always requires free text. Approvals
// draw the days down from the employee's balance for that leave type.
router.patch('/:id/decision', requirePerm(null, 'hrms', 'Leave & Holidays', 'approve'), async (req, res, next) => {
  try {
  const { status, approvalReason, rejectReason } = req.body; // Approved | Rejected | Cancelled
  // The approver's own remarks on an approval (required from a TL).
  const comment = String(req.body.comment || req.body.remarks || '').trim();
  if (!['Approved', 'Rejected', 'Cancelled'].includes(status)) return res.status(400).json({ error: 'status must be Approved, Rejected or Cancelled' });
  const existing = await prisma.leaveRequest.findUnique({
    where: { id: req.params.id }, include: { employee: true },
  });
  if (!existing) return res.status(404).json({ error: 'Leave request not found' });
  // A Medical TL does not decide an IT employee's leave. Scope, or being
  // named on this request's own approval chain — an approver two levels up
  // whose department scope does not cover the applicant is still an approver.
  if (!employeeInScope(req.user, existing.employee)
    && !await workflow.isParticipant(WF, existing.id, req.user.id)) {
    return res.status(403).json(OUT_OF_SCOPE);
  }

  // FROZEN (founder 2026-12-17: "automatic approve kakudadhu, only reject"): a leave rejected because nobody decided it by its
  // date stays rejected. Nothing and nobody changes it afterwards.
  if (existing.status === 'Rejected' && existing.decidedBy === deadline.BY) {
    return res.status(409).json({ error: 'This leave was not decided by its date, so it was rejected automatically. It cannot be changed now.', code: 'LEAVE_EXPIRED' });
  }

  // THE PAYROLL LOCK (utils/payrollFreeze.js): while a pay period is locked, only the Super Admin decides leave for its days.
  const locked = await require('../utils/payrollFreeze').refusal(req.user, existing.fromDate, existing.toDate);
  if (locked) return res.status(409).json({ error: locked, code: 'PAYROLL_LOCKED' });

  // A REPEATED REQUEST IS NOT APPROVED (2026-12-07): the same leave saved twice by pressing Submit twice. Approving the copy
  // would take the days from the balance a second time. Cancel the copy (a REJECTED day can cost loss of pay in payroll);
  // the first request is decided as usual.
  if (status === 'Approved' && existing.status === 'Pending' && (await genuine.classify([existing])).get(existing.id) === 'duplicate') {
    const twin = await genuine.keptTwinOf(existing);
    const ex = require('../utils/exitDate'); // eslint-disable-line global-require
    const when = twin ? (twin.fromDate === twin.toDate ? ex.dmy(twin.fromDate) : `${ex.dmy(twin.fromDate)} to ${ex.dmy(twin.toDate)}`) : '';
    return res.status(409).json({
      error: `This is a repeat of ${existing.employee ? `${existing.employee.name}'s` : 'the'} other request for the same days${twin ? ` (${twin.type}, ${when}, ${twin.status === 'Cancellation Requested' ? 'Approved' : twin.status})` : ''}. One person has one leave request for a day, so it cannot be approved as well: cancel this copy (Leave & Holidays → Leave Requests → Cancel copy), and decide the other one.`,
      code: 'DUPLICATE_LEAVE',
      duplicateOf: twin ? twin.id : null,
    });
  }

  // DECIDED BY THE LEAVE DATE (Leave Policy of 16 Dec 2026, utils/leaveDeadline.js): after it, only the automatic rejection is left.
  if (status !== 'Cancelled' && await deadline.isOverdue(existing)) {
    await deadline.reject(existing);
    return res.status(409).json({ error: 'This leave was not decided by its date, so it is rejected automatically and cannot be approved now.', code: 'LEAVE_EXPIRED' });
  }

  const cfg = await getConfig();
  const days = existing.days != null ? existing.days : daySpan(existing.fromDate, existing.toDate);

  // THE PAY-MONTH RULE (utils/leaveSplit.js): days beyond the month's first days are the Super Admin's alone - HR, Internal HR,
  // an HR-super delegate and the TL cannot approve or reject it. Cancelling an approved part stays as for any leave.
  const split = await leaveSplit.of(existing.id);
  if (split && split.kind === 'sa' && existing.status === 'Pending' && status !== 'Cancelled' && !leadRule.isRealSuperAdmin(req.user)) {
    return res.status(403).json({ error: leaveSplit.refusal(split), waitingFor: 'Super Admin' });
  }
  // The approval-reason rule counts the whole application the Super Admin is finishing, not just the part in front of them.
  const reasonDays = split && split.kind === 'sa' ? split.totalDays : days;

  // ---- THE CHAIN -----------------------------------------------------------
  // A request that is climbing the chain is decided ONE STEP AT A TIME.
  // APPROVING OUT OF TURN IS REFUSED HERE, BY THE API. The STL cannot approve
  // while the request sits with the TL, however the browser is persuaded to
  // send the request: workflow.act() reads the pending step and answers 403.
  //
  // Cancellation is NOT a chain step — it is HR closing a request out — so it
  // keeps the single-step path it always had.
  await safeEnsureWorkflow(existing);
  const steps = status === 'Cancelled' ? [] : await workflow.loadSteps(WF, existing.id);
  const pendingStep = steps.find((s) => s.status === 'Pending');

  // ---- THE TL APPROVAL RULE (HR leave settings, utils/leavePolicy.js) ------
  // A TL approving: within the configured limit (default: requests of at most
  // 2 days), and never without a reason. Past the limit the TL reassigns the
  // request to HR / their manager instead. Enforced HERE, whatever the screen.
  // WHERE THE APPROVAL STOPS (founder 2026-10-26: "TL ki 2 day leave approvals untai; once TL approve chesthe HR, Super Admin malli approve
  // cheyyakkarledu kani chain lo kanipinchali"; a leave TL and HR approved must not stay Pending): a TL approving within the TL rule, or HR
  // approving, GRANTS the leave. The levels above are then shown in the chain as Visibility (they see it, they need not act).
  // OVER THE TL LIMIT (founder 2026-10-26, again: "2 days kante ekkuva untey HR, Super Admin daggaraki vellali approvals ki"): the TL may approve
  // it, and it then goes straight to HR (levels between TL and HR are shown as Visibility); HR's (or the Super Admin's) approval grants it.
  let stopsHere = false;
  let toHrNext = false;
  if (status === 'Approved' && existing.status === 'Pending' && pendingStep && pendingStep.level === 'HR') stopsHere = true;
  // THE LEAD STEP (founder 2026-10-28: "TL approve chesthe approve ani ravali, Super Admin kosam wait cheyakudadu"): the TL rule is about the
  // first LEAD level of the chain - TL, or STL when the TL rung is paused / empty - and it holds for whoever acts there as a lead (the
  // TL named on the step, or another TL / STL who may act on it), not only the one login named on the step. A Super Admin is never
  // "a TL" here: their decision is the direct one.
  const LEAD_STEPS = ['TL', 'STL'];
  const leadRoleOf = (u) => ['TL', 'STL'].includes(u.hrmsRole && u.hrmsRole !== 'NONE' ? u.hrmsRole : u.role);
  const atLeadStep = !!pendingStep && LEAD_STEPS.includes(pendingStep.level) && !leadRule.isRealSuperAdmin(req.user)
    && (pendingStep.approverUserId === req.user.id || policy.actingAsTl(req.user, pendingStep) || leadRoleOf(req.user));
  // OVER THE TL LIMIT (founder 2026-10-28, sendPastTl above): the TL neither approves nor rejects it. A request raised before
  // this rule that still waits on the TL is moved to HR now, and the TL is told so.
  // (A leave under the pay-month rule already has its approvers, so the per-request limit does not move it.)
  if (['Approved', 'Rejected'].includes(status) && existing.status === 'Pending' && atLeadStep && !split
    && await overTlLimit(existing, existing.employee)) {
    // Applied before the pay-month rule: it is not moved away from the TL - the screen offers to split it by the rule.
    const offer = await leaveSplit.movable(existing, existing.employee).catch(() => null);
    if (offer) {
      return res.status(409).json({
        error: `This leave was applied before the ${offer.limit}-day rule. Press "Split by the ${offer.limit}-day rule" on this screen first, then approve the Team Lead's days.`,
        overTlLimit: true, canSplit: true,
      });
    }
    const hr = await sendPastTl(existing.id);
    if (hr) hrmsNotify.leaveRaised({ leave: existing, employee: existing.employee, toUserId: hr.approverUserId }).catch(() => {});
    const rule = await policy.getTlRule();
    return res.status(409).json({
      error: `This leave is longer than ${rule.limit} day${rule.limit === 1 ? '' : 's'}, so a TL cannot approve or reject it. It is now with HR / the Super Admin.`,
      overTlLimit: true, sentTo: hr ? 'HR' : null,
    });
  }
  if (status === 'Approved' && existing.status === 'Pending' && atLeadStep) {
    // Pay-month rule, the month's first days: the Team Lead's approval is the first of two, it goes on to HR and never stops here.
    if (!(split && split.kind === 'tl')) {
      const verdict = await policy.evaluateTlRule(await policy.getTlRule(), existing);
      if (verdict.allowed && verdict.rule && verdict.rule.enabled) stopsHere = true;
      if (!verdict.allowed) toHrNext = true;
    }
    if (!comment && !String(approvalReason || '').trim()) {
      return res.status(400).json({ error: 'A reason is required when a TL approves a leave request.', tlReasonRequired: true });
    }
  }
  // A TL'S LEAVE (founder 2026-10-28, utils/leadLeave.js): only the real Super Admin's approval grants it. Anybody else approving
  // (HR, STL, Internal HR ...) records their approval and sends it to the Super Admin; the request stays Pending.
  const leadLeave = status === 'Approved' && existing.status === 'Pending' && !!pendingStep && await leadRule.isLeadEmployee(existing.employee);
  const bySuperAdmin = leadRule.isRealSuperAdmin(req.user);
  if (leadLeave) {
    stopsHere = bySuperAdmin; toHrNext = false;
    if (!bySuperAdmin && pendingStep.level === 'SUPER_ADMIN') {
      return res.status(409).json({ error: `This TL's leave is already with the Super Admin for final approval. Only the Super Admin can approve it.`, waitingFor: 'Super Admin', sentToSuperAdmin: true });
    }
  }

  let chainOutcome = null;
  if (pendingStep) {
    if (status === 'Rejected' && !String(rejectReason || '').trim()) {
      return res.status(400).json({ error: 'A rejection reason is required.' });
    }
    // The approval-reason rule bites where it means something: on the step
    // that actually GRANTS the leave. Asking a TL and then an STL each to pick
    // the same reason off the same list would be noise, not a control.
    // A Super Admin deciding directly (out of turn) IS the final step.
    const isDirect = workflow.hasDirectPower(req.user, WF, steps) && pendingStep.approverUserId !== req.user.id;
    const isFinalStep = leadLeave ? bySuperAdmin : (isDirect || stopsHere || !steps.some((s) => s.seq > pendingStep.seq && s.status === 'Waiting' && s.mode === workflow.MODE_REQUIRED));
    if (status === 'Approved' && isFinalStep) {
      const reasons = (await prisma.leaveReason.findMany()).filter((r) => r.active);
      if (reasonDays >= cfg.leaveReasonThresholdDays && reasons.length) {
        if (!approvalReason) return res.status(400).json({ error: `Approvals of ${cfg.leaveReasonThresholdDays} days or more need an approval reason.`, reasons: reasons.map((r) => r.label) });
        if (!reasons.some((r) => r.label === approvalReason)) return res.status(400).json({ error: 'approvalReason must be one of the configured leave approval reasons', reasons: reasons.map((r) => r.label) });
      }
    }
    const stepNote = status === 'Rejected' ? String(rejectReason).trim() : ([comment, approvalReason].filter(Boolean).join(' — ') || null);
    let result;
    if (leadLeave && !bySuperAdmin && pendingStep.approverUserId !== req.user.id && workflow.hasDirectPower(req.user, WF, steps)) {
      // Internal HR / an HR-super delegate approving out of turn: their approval is written on the step it sits at
      // (never as a "Direct Super Admin Approval"), and the request goes on to the Super Admin below.
      await prisma.approvalStep.update({
        where: { id: pendingStep.id },
        data: { status: 'Approved', actedAt: new Date(), actedByUserId: req.user.id, actedByName: req.user.name || req.user.email, note: stepNote || `Approved by ${req.user.name || req.user.email} out of turn` },
      });
      result = { complete: false, outcome: 'Pending', level: pendingStep.level, nextLevel: null };
    } else {
      result = await workflow.act(WF, existing.id, req.user, { decision: status, note: stepNote });
    }
    if (result.error) return res.status(result.error.status).json(result.error.body);
    let sentToSuperAdmin = false;
    if (leadLeave && !bySuperAdmin) {
      const saStep = await leadRule.sendToSuperAdmin(WF, existing.id, { by: req.user.name || req.user.email });
      result.complete = false; result.outcome = 'Pending'; result.nextLevel = 'SUPER_ADMIN';
      sentToSuperAdmin = true;
      if (saStep && saStep.approverUserId) hrmsNotify.leaveRaised({ leave: existing, employee: existing.employee, toUserId: saStep.approverUserId }).catch(() => {});
    }
    if (toHrNext && !result.complete) {
      const hrStep = steps.find((s) => s.level === 'HR' && s.seq > pendingStep.seq && ['Waiting', 'Pending'].includes(s.status));
      if (hrStep) {
        await prisma.approvalStep.updateMany({
          where: { workflow: WF, recordId: existing.id, seq: { gt: pendingStep.seq, lt: hrStep.seq }, status: { in: ['Pending', 'Waiting'] } },
          data: { status: 'Visibility', note: 'Not needed - a leave over the TL limit goes from the TL to HR. Shown for information.' },
        });
        await prisma.approvalStep.update({ where: { id: hrStep.id }, data: { status: 'Pending', activatedAt: new Date() } });
        result.nextLevel = 'HR';
        if (hrStep.approverUserId) hrmsNotify.leaveRaised({ leave: existing, employee: existing.employee, toUserId: hrStep.approverUserId }).catch(() => {});
      }
    }
    if (stopsHere && !result.complete) {
      const who = leadLeave ? 'the Super Admin' : pendingStep.level === 'HR' ? 'HR' : 'the TL (within the TL leave limit)';
      await prisma.approvalStep.updateMany({
        where: { workflow: WF, recordId: existing.id, status: { in: ['Pending', 'Waiting'] } },
        data: { status: 'Visibility', note: `Not needed - approved by ${who}. Shown for information.` },
      });
      result.complete = true; result.outcome = 'Approved'; result.nextLevel = null;
    }
    chainOutcome = result;

    await logAudit({
      userId: req.user.id,
      action: `Leave ${status.toLowerCase()} at ${result.level}`,
      entity: 'LeaveRequest',
      entityId: existing.id,
      fromValue: result.level,
      toValue: result.nextLevel || result.outcome,
    });

    // STILL CLIMBING — the LeaveRequest stays Pending and no balance moves.
    if (!result.complete) {
      // Pay-month rule: the second approver (HR) hears as soon as the Team Lead has approved.
      if (split && split.kind === 'tl' && status === 'Approved') {
        const next = (await workflow.loadSteps(WF, existing.id)).find((s) => s.status === 'Pending');
        if (next && next.approverUserId) {
          hrmsNotify.leaveRaised({ leave: existing, employee: existing.employee, toUserId: next.approverUserId, note: `${req.user.name || 'The Team Lead'} has approved; your approval is needed too.` })
            .catch((e) => console.error('[leave] notify next approver failed', e.message));
        }
      }
      const view = await workflow.view(WF, existing.id, req.user, { canAct: false });
      return res.json(withWorkDetails({ ...existing, status: 'Pending', workflow: view, ...(sentToSuperAdmin ? { sentToSuperAdmin: true, waitingFor: 'Super Admin', message: `${leadRule.SENT_MESSAGE}.` } : {}) }));
    }
  }

  // Either the chain just completed, or this request has no chain (a
  // cancellation, or a record raised before the workflow shipped) and decides
  // in one step exactly as it always did.
  if (status === 'Approved' && !chainOutcome) {
    const reasons = (await prisma.leaveReason.findMany()).filter((r) => r.active);
    if (reasonDays >= cfg.leaveReasonThresholdDays && reasons.length) {
      if (!approvalReason) return res.status(400).json({ error: `Approvals of ${cfg.leaveReasonThresholdDays} days or more need an approval reason.`, reasons: reasons.map((r) => r.label) });
      if (!reasons.some((r) => r.label === approvalReason)) return res.status(400).json({ error: 'approvalReason must be one of the configured leave approval reasons', reasons: reasons.map((r) => r.label) });
    }
  }
  if (status === 'Rejected' && !String(rejectReason || '').trim()) {
    return res.status(400).json({ error: 'A rejection reason is required.' });
  }

  const leave = await prisma.leaveRequest.update({
    where: { id: req.params.id },
    data: {
      status,
      decidedAt: new Date(),
      decidedBy: req.user.name || req.user.email,
      approvalReason: status === 'Approved' ? ([approvalReason, comment].filter(Boolean).join(' — ') || null) : undefined,
      rejectReason: status === 'Rejected' ? String(rejectReason).trim() : undefined,
    },
  });

  // PulseHRM's "Leaves Availed" already counted some Pending requests (Casual
  // Leave) when the export was imported, so the imported balance holds those
  // days as taken. Such a request carries a marker audit row: approving it
  // must not draw the days down again, and rejecting/cancelling it while still
  // Pending hands them back.
  const preCounted = existing.status === 'Pending' && !!await prisma.auditLog.findFirst({
    where: { entity: 'LeaveRequest', entityId: existing.id, action: LEAVE_PRECOUNTED },
    select: { id: true },
  });

  // Draw down on approval; hand the days back if an approved leave is later cancelled.
  if (status === 'Approved' && existing.status !== 'Approved') {
    await ensureBalances([existing.employeeId]);
    const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
    // HRMS items 4/6: take what the leave really uses (utils/leaveCharge.js) —
    // e.g. 0.5 when a full-day leave was approved but the morning was worked —
    // not blindly `days`. Falls back to `days` if that read fails.
    if (balance && !preCounted) {
      try { await leaveCharge.onApprove(leave, req.user.id); } catch (e) {
        console.error('[leave] charge failed, taking the applied days', e.message);
        await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: balance.taken + days } });
      }
    }
  } else if (status === 'Cancelled' && ['Approved', 'Cancellation Requested'].includes(existing.status) && !preCounted && await leaveCharge.lastCharge(existing.id) != null) {
    // Charged by the ledger: give back exactly what was taken.
    await leaveCharge.onCancel(existing, req.user.id);
  } else if ((status === 'Rejected' || status === 'Cancelled') && preCounted) {
    const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
    if (balance) await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: Math.max(0, balance.taken - days) } });
  } else if (status === 'Cancelled' && existing.status === 'Approved') {
    const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
    if (balance) await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: Math.max(0, balance.taken - days) } });
  }

  require('../utils/payrollLeaveCarry').forget(existing.employeeId);
  await logAudit({ userId: req.user.id, action: 'Leave ' + status.toLowerCase(), entity: 'LeaveRequest', entityId: leave.id, fromValue: existing.status, toValue: status });
  // A leave HR marked in Daily marking that is rejected / cancelled: the day's "Leave" mark goes too (utils/markedLeave.js).
  if (status === 'Rejected' || status === 'Cancelled') await markedLeave.clearMarks(existing, req.user, status).catch((e) => console.error('[leave] clearing the leave mark failed', e.message));
  // Its days are free again: a later waiting leave of this pay month that only the Super Admin could decide may now be the Team Lead's.
  if ((status === 'Rejected' || status === 'Cancelled') && ['Pending', 'Approved', 'Cancellation Requested'].includes(existing.status)) await backToTeamLead(existing.employeeId, req.user);
  // Item 14: tell the employee (in-app, and email per the Admin setting).
  if (status === 'Approved') require('../utils/attendanceTasks').closeFixedFor(existing.employeeId); // an approved leave fixes the day: its attendance task closes
  if (status === 'Approved' || status === 'Rejected') hrmsNotify.leaveDecided({ leave, employee: existing.employee, by: req.user }).catch((e) => console.error('[leave] notify failed', e.message));
  // Payroll hears about it now (utils/payrollLeaveRefresh.js): a draft record is recalculated, a hand-set one is flagged. After the response; never throws.
  require('../utils/payrollLeaveRefresh').afterLeaveChange(leave.id);
  let view = null;
  try { view = await workflow.view(WF, leave.id, req.user, { canAct: false }); } catch { view = null; }
  return res.json({ ...leave, workflow: view });
  } catch (err) {
    return next(err);
  }
});

// ---- REASSIGN --------------------------------------------------------------
// SPLIT A LEAVE THAT WAS ALREADY WAITING (founder 2026-11-27), by the pay-month rule: the Team Lead named on it, a Super Admin or an
// Internal HR admin presses the button on its screen. Nothing is approved or rejected here; each part then waits for its own approvers.
const splitting = new Set(); // one split at a time per leave (a double click must not make the parts twice)
router.post('/:id/apply-split', requirePerm(null, 'hrms', 'Leave & Holidays', 'approve'), async (req, res, next) => {
  const { id } = req.params;
  if (splitting.has(id)) return res.status(409).json({ error: 'This leave is being split now.' });
  splitting.add(id);
  try {
    const request = await prisma.leaveRequest.findUnique({ where: { id }, include: { employee: true } });
    if (!request) return res.status(404).json({ error: 'Leave request not found' });
    if (!employeeInScope(req.user, request.employee) && !await workflow.isParticipant(WF, id, req.user.id)) return res.status(403).json(OUT_OF_SCOPE);
    await safeEnsureWorkflow(request);
    const steps = await workflow.loadSteps(WF, id);
    if (!maySplit(req.user, steps)) return res.status(403).json({ error: "Only the Team Lead of this leave or a Super Admin can split it." });
    const plan = await leaveSplit.movable(request, request.employee);
    if (!plan) return res.status(409).json({ error: 'This leave cannot be split by the pay-month rule (it may already be decided or split).' });
    const { employee, ...row } = request;
    const saved = await leaveSplit.divide(row, plan);
    const who = req.user.name || req.user.email;
    const done = [];
    for (let i = 0; i < saved.length; i += 1) {
      const part = saved[i];
      if (i > 0) {
        await logAudit({ userId: req.user.id, action: 'Leave requested', entity: 'LeaveRequest', entityId: part.id }); // eslint-disable-line no-await-in-loop
        await safeEnsureWorkflow({ ...part, employee }); // eslint-disable-line no-await-in-loop
      }
      if (i === 0) await leaveSplit.shapeChain(part.id, await leaveSplit.of(part.id)); // eslint-disable-line no-await-in-loop
      const sp = await leaveSplit.of(part.id); // eslint-disable-line no-await-in-loop
      done.push(sp);
      await logAudit({ // eslint-disable-line no-await-in-loop
        userId: req.user.id, actorName: who, action: 'Leave approval by pay month', entity: 'LeaveRequest', entityId: part.id,
        fromValue: `${request.fromDate} to ${request.toDate}, ${request.days} days, applied before the rule`,
        toValue: `Part ${sp.part} of ${sp.of} (${part.fromDate} to ${part.toDate}, ${part.days}): ${sp.kind === 'sa' ? 'Super Admin' : sp.leadOnly ? 'Team Lead' : sp.hr === false ? 'Team Lead (no HR set)' : 'Team Lead then HR'}; split by ${who}`,
      });
      const first = (await workflow.loadSteps(WF, part.id)).find((s) => s.status === 'Pending'); // eslint-disable-line no-await-in-loop
      if (first && first.approverUserId && first.approverUserId !== req.user.id) {
        hrmsNotify.leaveRaised({ leave: part, employee, toUserId: first.approverUserId, note: leaveSplit.noticeFor(sp) })
          .catch((e) => console.error('[leave] notify approver failed', e.message));
      }
    }
    if (employee.userId && saved.length > 1) {
      pushNotification({ userId: employee.userId, title: `Your leave is now in ${saved.length} parts`, message: `${request.type} ${request.fromDate} to ${request.toDate}: ${saved.map((p, i) => `${p.fromDate}${p.toDate !== p.fromDate ? ` to ${p.toDate}` : ''} (${done[i].kind === 'sa' ? 'Super Admin' : done[i].leadOnly || done[i].hr === false ? 'Team Lead' : 'Team Lead, then HR'})`).join('; ')}. Each part is approved or rejected on its own.` }).catch(() => {});
    }
    return res.json({ ok: true, parts: saved.map((p, i) => ({ id: p.id, part: i + 1, kind: plan.parts[i].kind, fromDate: p.fromDate, toDate: p.toDate, days: p.days })) });
  } catch (err) {
    return next(err);
  } finally {
    splitting.delete(id);
  }
});

// Approve / Reject / REASSIGN. The current owner of the pending step (or a
// Super Admin) hands the request to another valid approver — one further up
// this request's own chain (the TL's STL), HR or the Super Admin — with a
// reason. The step history shows the hand-off, the audit trail records it and
// the new approver gets an in-app notification (never an email).
router.post('/:id/reassign', requirePerm(null, 'hrms', 'Leave & Holidays', 'approve'), async (req, res, next) => {
  try {
    const reason = String((req.body && req.body.reason) || '').trim();
    const toUserId = String((req.body && req.body.toUserId) || '').trim();
    if (!toUserId) return res.status(400).json({ error: 'Choose who to reassign this request to.' });
    // 2026-10-13: the reason is optional (it is still recorded when given).
    const request = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!request) return res.status(404).json({ error: 'Leave request not found' });
    if (request.status !== 'Pending') return res.status(409).json({ error: `This request is ${request.status} — only a pending request can be reassigned.` });
    await safeEnsureWorkflow(request);
    const steps = await workflow.loadSteps(WF, request.id);
    const current = steps.find((s) => s.status === 'Pending');
    if (!current) return res.status(409).json({ error: 'This request is not waiting on anybody.' });
    const isOwner = current.approverUserId === req.user.id;
    if (!isOwner && !workflow.hasDirectPower(req.user, WF, steps)) {
      return res.status(403).json({ error: `Only the current approver${current.approverName ? ` (${current.approverName})` : ''} can reassign this request.` });
    }
    let targets = await policy.reassignTargets(steps, request.employee ? request.employee.userId : null, { allowTemp: !!(request.employee && policy.isTempAccount(request.employee.name, request.employee.employeeCode)) });
    const split = await leaveSplit.of(request.id);
    if (split && split.kind === 'sa') targets = targets.filter((t) => t.level === 'SUPER_ADMIN'); // these days stay with a Super Admin
    const target = targets.find((t) => t.userId === toUserId);
    if (!target) return res.status(400).json({ error: split && split.kind === 'sa' ? leaveSplit.refusal(split) : "That person is not a valid approver for this request (the TL's manager on its chain, HR or the Super Admin)." });
    const moved = await policy.performReassign(request.id, steps, target, req.user, reason || 'No reason given');
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: policy.REASSIGNED, entity: 'LeaveRequest', entityId: request.id,
      fromValue: `${moved.from} (${moved.fromLevel})`, toValue: `${moved.to} (${moved.toLevel})`, reason: reason || null,
    });
    // BOTH hear about it (HRMS item 2): the new approver gets the bell + the email with the early-logout line,
    // the one it was taken from gets a bell saying who has it now.
    const early = await earlyLogout.snapshotOf(request.id).catch(() => null);
    hrmsNotify.leaveRaised({ leave: request, employee: request.employee, early, reassignedBy: req.user.name || req.user.email, toUserId: target.userId })
      .catch((e) => console.error('[leave] reassign notify failed', e.message));
    if (request.employee && request.employee.userId && request.employee.userId !== target.userId) {
      pushNotification({ userId: request.employee.userId, title: 'Your leave request is with someone else now', message: `${request.type} ${request.fromDate}${request.toDate && request.toDate !== request.fromDate ? ` to ${request.toDate}` : ''} is now waiting for ${target.name}.` }).catch(() => {});
    }
    if (current.approverUserId && current.approverUserId !== req.user.id) {
      pushNotification({
        userId: current.approverUserId,
        title: 'Leave request moved to someone else',
        message: `${request.employee ? request.employee.name : 'An employee'} · ${request.type} ${request.fromDate} is now with ${target.name} (moved by ${req.user.name || req.user.email}${reason ? `: ${reason}` : ''}).`,
      }).catch(() => {});
    }
    const view = await workflow.view(WF, request.id, req.user, { canAct: false });
    return res.json({ ok: true, reassignedTo: target.name, workflow: view });
  } catch (err) {
    return next(err);
  }
});

// ---- THE TL APPROVAL RULE (HR leave settings) ------------------------------
router.get('/tl-rule', async (req, res, next) => {
  try { res.json({ ...(await policy.getTlRule()), canConfigure: await mayConfigureTlRule(req.user) }); } catch (err) { next(err); }
});
// HR leave settings: the HR desk (HRMS role HR, with approve on Leave) or a
// login holding Leave & Holidays configure (Super Admin / Admin).
async function mayConfigureTlRule(user) {
  if (await can(user, 'hrms', 'hrms', 'Leave & Holidays', 'configure')) return true;
  const hrms = user.hrmsRole && user.hrmsRole !== 'NONE' ? user.hrmsRole : user.role;
  return hrms === 'HR' && can(user, 'hrms', 'hrms', 'Leave & Holidays', 'approve');
}
router.put('/tl-rule', require('../utils/internalHr').blockRoute('settings'), async (req, res, next) => {
  try {
    if (!await mayConfigureTlRule(req.user)) return res.status(403).json({ error: "This action isn't included in your role's permissions" });
    const before = await policy.getTlRule();
    const rule = await policy.setTlRule(req.body || {});
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Leave TL approval rule updated', entity: 'ApprovalLevelConfig', entityId: 'leave-tl-rule',
      fromValue: JSON.stringify(before), toValue: JSON.stringify(rule),
    });
    res.json(rule);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

// ---- WHO THE CALLER MAY READ BALANCES FOR ---------------------------------
// Own record always; somebody else's only inside the caller's employee scope.
async function balanceSubject(req, res) {
  const own = await prisma.employee.findUnique({ where: { userId: req.user.id } });
  const wanted = req.query.employeeId ? String(req.query.employeeId) : (own ? own.id : null);
  if (!wanted) { res.status(404).json({ error: 'No employee record linked to this account — choose an employee.' }); return null; }
  if (own && wanted === own.id) return own;
  if (req.user.caps && req.user.caps.hrmsSelfOnly) { res.status(403).json({ error: "This isn't included in your role's permissions" }); return null; }
  const target = await prisma.employee.findUnique({ where: { id: wanted } });
  if (!target) { res.status(404).json({ error: 'Employee not found' }); return null; }
  if (!employeeInScope(req.user, target)) { res.status(403).json(OUT_OF_SCOPE); return null; }
  return target;
}

// What is available to apply for right now, per active type: balance on
// record minus the days still pending (a pending day PulseHRM already counted
// as availed is not subtracted twice).
async function availabilityFor(employeeId, { on = null } = {}) {
  const types = (await prisma.leaveType.findMany({ orderBy: { name: 'asc' } })).filter((t) => t.active);
  await ensureBalances([employeeId]);
  const [balances, pending] = await Promise.all([
    prisma.leaveBalance.findMany({ where: { employeeId } }),
    prisma.leaveRequest.findMany({ where: { employeeId, status: 'Pending' }, select: { id: true, type: true, days: true, fromDate: true, toDate: true, reason: true } }),
  ]);
  // Casual / Sick earned one a month (utils/leaveAccrual.js), read for the leave year of `on`
  const earned = await accrual.context();
  const year = earned ? accrual.yearFor(on, earned) : null;
  // Casual / Sick are released a pay month at a time (utils/policy2027.js): read for the pay month of the leave date, else the running one
  const readMonth = earned && earned.policy ? (on ? PC.monthOfDate(String(on).slice(0, 10), earned.cycle).month : earned.month) : null;
  // a monthly release typed on a type is read up to the month of the leave date too (a later month has released more by then)
  const leaveMonth = earned && on && (earned.policy || earned.monthly.size) ? PC.monthOfDate(String(on).slice(0, 10), earned.cycle).month : null;
  const rows = earned ? await accrual.apply(balances, { ctx: earned, year, month: leaveMonth }) : balances;
  const counted = new Set((await prisma.auditLog.findMany({
    where: { action: LEAVE_PRECOUNTED, entityId: { in: pending.map((p) => p.id) } }, select: { entityId: true },
  })).map((a) => a.entityId));
  // first leave of the pay month = Sick Leave: the balance reads with those days moved (utils/sickFirst.js)
  const sick = await sickFirst.context();
  const shift = accrual.capShift(sickFirst.shiftOf((await sickFirst.movesFor([employeeId], sick)).get(employeeId), sick ? (year || sickFirst.balanceYear(sick)) : 0), rows, earned);
  // Casual / Sick days are saved until 15 Dec: what can still be used is what is released and neither taken nor waiting, without
  // starving a leave already booked for a later month (utils/policy2027.js freeDays)
  let free = null;
  if (readMonth) {
    const person = (await P27.people([employeeId], earned.cycle)).get(employeeId);
    const booked = (await P27.approvedDays([employeeId])).get(employeeId);
    for (const p of pending.filter((x) => !counted.has(x.id) && ['casual', 'sick'].includes(P27.kindOf(x.type)))) { // eslint-disable-line no-restricted-syntax
      const laid = await leaveSplit.daysOnDates({ fromDate: p.fromDate, toDate: p.toDate, days: p.days, halfDay: leaveText.halfOf(p) }); // eslint-disable-line no-await-in-loop
      laid.forEach((d) => booked.push({ ...d, type: p.type }));
    }
    const month = readMonth < P27.FIRST_MONTH ? P27.FIRST_MONTH : readMonth;
    free = (kind) => P27.freeDays({ kind, month, booked, person });
  }
  return types.map((t) => {
    const b = sickFirst.adjustBalance(rows.find((x) => x.type === t.name), shift, sick);
    const pend = sickFirst.adjustPending(t.name, pending.filter((p) => p.type === t.name && !counted.has(p.id) && accrual.pendingCounts(p, earned, year)).reduce((s, p) => s + Number(p.days ?? 1), 0), shift, sick);
    const remaining = b ? Math.max(0, b.total - b.taken) : 0;
    // Only a type with an entitlement (cap > 0, not unpaid) is held to it.
    const limited = t.unit !== 'unpaid' && (Number(t.cap || 0) > 0 || !!(earned && earned.monthly.has(t.name)) || (b && b.every != null));
    return {
      type: t.name, code: t.code, unit: t.unit, limited, ...(b && b.every != null ? { every: b.every } : {}), earned: !!(earned && earned.types.has(t.name)),
      total: b ? b.total : 0, taken: b ? b.taken : 0, remaining, pending: pend,
      ...(b && b.yearTotal != null ? { yearTotal: b.yearTotal, used: b.used, lapsed: b.lapsed, releaseMonths: b.months, ...(readMonth ? { readMonth } : {}) } : {}), // Casual / Sick: released one a pay month
      ...(b && b.carried != null ? { carried: b.carried, added: b.added } : {}), // Earned Leave: brought in from the year before + added in this one
      available: limited ? (b && b.yearTotal != null && free ? Math.min(free(P27.kindOf(t.name)), Math.max(0, remaining)) : Math.max(0, Math.round((remaining - pend) * 100) / 100)) : null,
    };
  });
}

// Days of each of this employee's requests that count as Sick Leave although applied as another type. Map(leaveId -> days)
async function sickDaysOf(employeeId) {
  const out = new Map();
  ((await sickFirst.movesFor([employeeId])).get(employeeId) || []).forEach((m) => out.set(m.id, Math.round(((out.get(m.id) || 0) + m.days) * 100) / 100));
  return out;
}

// THE LEAVE YEAR OF THE LEAVE POLICY (founder 2026-12-18: "wherever it says this year for an employee it is from 16 Dec, with the new
// rules"): 16 Dec 2026 - 15 Dec 2027 is leave year 2027. { year, from, to, label } for the leave year `year`, or null while the policy is off
// (NISH) or for a year before it. Read with accrual.context(), so it follows the company's leave months.
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${Number(d)} ${SHORT_MONTHS[Number(m) - 1]} ${y}`; };
function leaveYearBounds(year, ctx) {
  if (!ctx || !ctx.policy || year < P27.FIRST_YEAR) return null;
  const a = PC.cycleOf(`${year}-01`, ctx.cycle);
  const z = PC.cycleOf(`${year}-12`, ctx.cycle);
  return { year, from: a.from, to: z.to, label: `${niceDate(a.from)} – ${niceDate(z.to)}` };
}
// The leave year running today: the policy's own year while it is on, else the calendar year as before.
async function currentLeaveYear() {
  const c = await accrual.context();
  return c && c.policy && c.year >= P27.FIRST_YEAR ? c.year : new Date().getFullYear();
}
// The year the history of one request is read for: the leave year of the request when it is dated inside the policy, otherwise the leave
// year running now (a leave from before 16 Dec 2026 still waiting is then seen against the new year, not the old calendar one).
async function leaveYearFor(refDate) {
  const c = await accrual.context();
  if (!c || !c.policy) return null;
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const ref = refDate && String(refDate).slice(0, 10) >= P27.FROM ? String(refDate).slice(0, 10) : today;
  return leaveYearBounds(Number(PC.monthOfDate(ref, c.cycle).month.slice(0, 4)), c);
}

// EVERY OTHER LEAVE OF ONE EMPLOYEE, with what was decided, plus the balance - shown where the approver decides (GET /:id/workflow).
// `recent` = the last 3 months month by month (founder 2026-11-27); totals are for the calendar year of the request being decided; the
// list is the latest 60, newest dates first, and every leave of the last 3 months is always in it (marked `recent`).
async function employeeLeaveFor(request, current = null) {
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId: request.employeeId, id: { not: request.id } },
    orderBy: [{ fromDate: 'desc' }, { createdAt: 'desc' }],
  });
  // the leave policy of 16 Dec 2026: the totals and the balance are for ITS leave year (16 Dec - 15 Dec), not the calendar year
  const span = await leaveYearFor(request.fromDate);
  const year = span ? String(span.year) : String(request.fromDate).slice(0, 4);
  const inYear = (r) => (span ? String(r.fromDate).slice(0, 10) >= span.from && String(r.fromDate).slice(0, 10) <= span.to : String(r.fromDate).slice(0, 4) === year);
  const totals = { approved: { requests: 0, days: 0 }, pending: { requests: 0, days: 0 }, rejected: { requests: 0, days: 0 }, cancelled: { requests: 0, days: 0 } };
  const BUCKET = { Approved: 'approved', 'Cancellation Requested': 'approved', Pending: 'pending', Rejected: 'rejected', Cancelled: 'cancelled' };
  rows.filter((r) => inYear(r) && !OH.is(r.type)).forEach((r) => {
    const b = totals[BUCKET[r.status]];
    if (!b) return;
    b.requests += 1;
    b.days = Math.round((b.days + Number(r.days ?? 1)) * 100) / 100;
  });
  const { ids: recentList, ...recent } = await leaveSplit.recentMonths(rows);
  const isRecent = new Set(recentList);
  const older = rows.filter((r) => !isRecent.has(r.id)).slice(0, Math.max(0, 60 - isRecent.size));
  const shown = [...rows.filter((r) => isRecent.has(r.id)), ...older];
  const ids = shown.map((r) => r.id);
  const summaries = await workflow.summariesFor(WF, shown.filter((r) => r.status === 'Pending').map((r) => r.id)).catch(() => ({}));
  const charged = await leaveCharge.chargedMap(ids).catch(() => new Map());
  const metaOf = await leaveMeta.metaMap(ids).catch(() => new Map());
  const approvals = await leaveSplit.approvalsFor(ids).catch(() => new Map()); // everyone who approved or rejected, level by level
  const sickDays = await sickDaysOf(request.employeeId).catch(() => new Map());
  let balances = await availabilityFor(request.employeeId, { on: span ? span.from : request.fromDate });
  if (span) {
    // a type with no yearly limit (Planned Leave) keeps no balance of its own: its days are counted from the leave of this leave year
    const sum = (list) => Math.round(list.reduce((s, r) => s + Number(r.days ?? 1), 0) * 100) / 100;
    const waiting = request.status === 'Pending' ? [...rows, request] : rows;
    balances = balances.map((b) => (b.limited || b.unit === 'unpaid' ? b : {
      ...b,
      taken: sum(rows.filter((r) => r.type === b.type && inYear(r) && (r.status === 'Approved' || r.status === 'Cancellation Requested'))),
      pending: sum(waiting.filter((r) => r.type === b.type && r.status === 'Pending' && inYear(r))),
    }));
  }
  return {
    year,
    ...(span ? { yearLabel: span.label, policyNote: P27.NOTE, requestInYear: inYear(request) } : {}),
    totals,
    count: rows.length,
    recent: { ...recent, count: isRecent.size },
    balances,
    requests: shown.map((r) => {
      const sp = (metaOf.get(r.id) || {}).split;
      return {
        id: r.id, type: r.type, fromDate: r.fromDate, toDate: r.toDate, days: r.days, halfDay: leaveText.halfOf(r), status: r.status,
        recent: isRecent.has(r.id),
        chargedDays: charged.has(r.id) ? charged.get(r.id) : null,
        reasonText: leaveText.parse(r.reason).reasonText,
        decision: policy.decisionInfo(r, summaries[r.id] || null),
        appliedAt: r.createdAt,
        approvals: approvals.get(r.id) || [],
        sickDays: sickDays.get(r.id) || 0,
        split: sp ? { kind: sp.kind, part: sp.part, of: sp.of, sameApplication: !!(current && current.group === sp.group) } : null,
      };
    }),
  };
}

router.get('/availability', async (req, res, next) => {
  try {
    const emp = await balanceSubject(req, res);
    if (!emp) return undefined;
    const on = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.on || '')) ? String(req.query.on) : null;
    return res.json({ employeeId: emp.id, name: emp.name, types: await availabilityFor(emp.id, { on }) });
  } catch (err) { return next(err); }
});

// ---- MONTH-WISE BALANCE ----------------------------------------------------
// Opening · Credited · Taken (approved, half days as 0.5) · Pending · Closing,
// month by month for one leave year (calendar year), per leave type.
// The days a leave year covers: the twelve pay months (16th - 15th) while pay months are in use, else the calendar year.
async function yearRange(year, sick = undefined) {
  const s = sick === undefined ? await sickFirst.context() : sick;
  return s ? { from: PC.cycleOf(`${year}-01`, s.cycle).from, to: PC.cycleOf(`${year}-12`, s.cycle).to } : { from: `${year}-01-01`, to: `${year}-12-31` };
}

// WHO WAS HERE IN A LEAVE YEAR (founder 2026-12-18: "2027 fresh; 2026 in detail for those who exited then and those who did not"): everybody
// who was on the rolls at any time of the year - joined by its end, and not gone before its start. A leaver's last working day is read
// from the resignation record (utils/exitDate.js); a leaver with no date on record counts for the years up to the day their record was last
// changed. Anybody with leave in the year is listed whatever the dates say, so no history is ever hidden.
const LEFT = ['Relieved', 'Exited', 'Terminated'];
async function onTheRollsIn(employees, year) {
  if (!employees.length) return employees;
  const range = await yearRange(year);
  const current = await currentLeaveYear();
  const day = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
  const exits = await require('../utils/exitDate').exitDatesFor(employees.map((e) => e.id)).catch(() => new Map()); // eslint-disable-line global-require
  const here = (e) => {
    const joined = day(e.dateOfJoining);
    if (joined && joined > range.to) return false;
    const left = (exits.get(e.id) || {}).date;
    if (left) return left >= range.from;
    if (!LEFT.includes(e.employmentStatus)) return true;
    return Number(year) < current && day(e.updatedAt) >= range.from;
  };
  const rest = employees.filter((e) => !here(e));
  if (!rest.length) return employees;
  const had = new Set((await prisma.leaveRequest.findMany({
    where: { employeeId: { in: rest.map((e) => e.id) }, status: { in: ['Approved', 'Pending', 'Cancellation Requested'] }, fromDate: { lte: range.to }, toDate: { gte: range.from } },
    select: { employeeId: true },
  })).map((r) => r.employeeId));
  return employees.filter((e) => here(e) || had.has(e.id));
}

async function monthlyData(employees, year) {
  const types = (await prisma.leaveType.findMany({ orderBy: { name: 'asc' } })).filter((t) => t.active);
  const ids = employees.map((e) => e.id);
  // With the first-leave-is-Sick rule the twelve months are pay months (utils/sickFirst.js).
  const sick = await sickFirst.context();
  const range = await yearRange(year, sick);
  const [balances, requests] = await Promise.all([
    prisma.leaveBalance.findMany({ where: { employeeId: { in: ids } } }),
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, type: OH.NOT_LEAVE, status: { in: ['Approved', 'Pending'] }, fromDate: { lte: range.to }, toDate: { gte: range.from } },
      select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, status: true, reason: true },
    }),
  ]);
  // Items 4/6: an approved request charged through the ledger counts what it
  // really took (e.g. 0.5 of a full day worked in the morning).
  const charged = await leaveCharge.chargedMap(requests.filter((r) => r.status === 'Approved').map((r) => r.id));
  requests.forEach((r) => { if (r.status === 'Approved' && charged.has(r.id)) r.days = charged.get(r.id); });
  const now = new Date();
  const running = sick ? sickFirst.currentMonthKey(sick) : null;
  const currentYear = running ? Number(running.slice(0, 4)) : now.getFullYear();
  const currentMonth = running ? Number(running.slice(5)) : now.getMonth() + 1;
  const moves = await sickFirst.movesFor(ids, sick);
  const earned = await accrual.context();
  const shown = earned ? await accrual.apply(balances, { ctx: earned }) : balances;
  const gaps = earned ? await require('../utils/attendanceDays').rejoinGapsFor(prisma, ids) : new Map(); // eslint-disable-line global-require
  // the last working day of those who have left: the pay months after it earn nothing
  const exits = earned ? await require('../utils/exitDate').exitDatesFor(ids).catch(() => new Map()) : new Map(); // eslint-disable-line global-require
  // the leave policy of 16 Dec 2026 (utils/policy2027.js): its own month by month
  const policyMonth = earned && earned.policy ? (earned.month < P27.FIRST_MONTH ? P27.FIRST_MONTH : earned.month) : null;
  const ledgers = policyMonth ? await P27.ledgers(ids, policyMonth, earned.cycle) : null;
  return employees.map((e) => {
    const mine = requests.filter((r) => r.employeeId === e.id);
    const inList = new Set(mine.map((r) => r.id));
    const moved = moves.get(e.id) || [];
    const shift = accrual.capShift(sickFirst.shiftOf(moved, currentYear), shown.filter((b) => b.employeeId === e.id), earned);
    const byType = policy.monthlyFor({
      year,
      types,
      balances: shown.filter((b) => b.employeeId === e.id).map((b) => sickFirst.adjustBalance(b, shift, sick)),
      ...(earned && Number(year) >= earned.ledgerYear ? {
        earned: { types: new Set(earned.types.keys()), perMonth: earned.perMonth, months: new Set(accrual.monthKeys(e.dateOfJoining, Number(year), earned, gaps.get(e.id) || [], (exits.get(e.id) || {}).date || null)) },
      } : {}),
      requests: mine,
      currentYear,
      currentMonth,
      ...(ledgers && ledgers.get(e.id) ? { ledger: P27.monthView(ledgers.get(e.id), Number(year)) } : {}),
      // types with a monthly release typed on them: what each month released to this person
      ...(earned && earned.monthly.size && Number(year) >= earned.ledgerYear ? {
        typed: new Map([...earned.monthly].map(([name, entries]) => {
          const list = accrual.releasedMonths(entries, e.dateOfJoining, Number(year), earned, gaps.get(e.id) || [], (exits.get(e.id) || {}).date || null);
          return [name, { start: MR.firstFrom(entries), months: Object.fromEntries(list.map((m) => [m.key, m.days])), carried: MR.carryFor(earned.carried, name, e.id, Number(year)) }];
        })),
      } : {}),
      ...(sick ? { portionsOf: (r) => sickFirst.byMonth(r, sick), moves: moved.filter((m) => inList.has(m.id)), sickType: sick.sick } : {}),
    });
    if (sick) {
      byType.forEach((t) => t.months.forEach((m) => { const c = PC.cycleOf(m.month, sick.cycle); if (c.custom) m.range = c.rangeText; }));
    }
    return { employee: { id: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, team: e.team, designation: e.designation, employmentStatus: e.employmentStatus }, types: byType };
  });
}
// CARRY-FORWARD LEAVE, TO BE SEEN (founder 2026-12-04: "where do I see that this employee has carry forward leaves"): the days saved from
// the earlier pay months of this year, exactly as salary and the approval rule work them out (utils/payrollLeaveCarry.js). Map(id -> {
// saved, months }) for the running pay month, or null while the carry-forward rule is off.
async function carryNow(employees) {
  const settings = await PC.getSettings();
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const month = PC.monthOfDate(today, settings.cycle).month;
  if (!PC.carryRuleFor(month, settings.carry).active || await P27.appliesMonth(month)) return null;
  const policyCfg = (await prisma.hrConfig.findFirst()) || {};
  const LC = require('../utils/payrollLeaveCarry'); // eslint-disable-line global-require
  const of = await LC.carryIn(employees, month, policyCfg, settings);
  // DAYS LEFT NOW (founder 2026-12-10, Bhavana: approved leave must show at once): the days saved at the start of this month minus the ones
  // this month's approved leave already uses. `saved` stays the start-of-month figure; someone away this month has none left.
  const now = await LC.thisMonth(employees, month, policyCfg, settings, of);
  const left = (id) => {
    const t = now.get(id);
    if (t && (t.away || t.rejoined)) return 0;
    return Math.round((((of.get(id) || {}).saved || 0) - ((t && t.fromSaved) || 0)) * 100) / 100;
  };
  return { month, label: PC.cycleOf(month, settings.cycle).label, until: await LC.endsOn(month, settings), of, now, left };
}

// one person's carry-forward leave as it stands now, for the leave screen; null while the rule is off
async function carryOf(employee) {
  if (!employee) return null;
  try {
    const c = await carryNow([employee]);
    return c ? { saved: (c.of.get(employee.id) || {}).saved || 0, left: c.left(employee.id), until: c.until } : null;
  } catch (e) { console.error('[leave] carry-forward failed', e.message); return null; }
}

router.get('/carry-forward', async (req, res, next) => {
  try {
    const includeRelieved = req.query.includeRelieved === '1' || req.query.includeRelieved === 'true';
    const scope = withoutSystemAccounts({ ...employeeWhere(req.user), ...(includeRelieved ? {} : { employmentStatus: { notIn: ['Relieved', 'Exited'] } }) });
    const one = String(req.query.employeeId || '');
    // one person: within the same scope, never instead of it
    const employees = await prisma.employee.findMany({ where: one ? { AND: [scope, { id: one }] } : scope });
    const c = await carryNow(employees);
    if (!c) return res.json({ active: false, rows: {} });
    const rows = {};
    employees.forEach((e) => {
      const v = c.of.get(e.id);
      const t = c.now.get(e.id);
      if (v) rows[e.id] = { saved: v.saved, left: c.left(e.id), ...(t && (t.away || (t.rejoined && v.saved > 0)) ? { away: true } : {}), months: v.months.filter((m) => m.saved > 0 || m.covered > 0 || m.away || m.ended > 0 || m.sandwich > 0 || m.cut > 0).map((m) => ({ month: m.month, label: m.label, used: m.used, saved: m.saved, covered: m.covered, away: !!m.away, ended: m.ended || 0, sandwich: m.sandwich || 0, cut: m.cut || 0, late: m.late || 0 })), ...(one && t ? { current: t } : {}) };
    });
    return res.json({ active: true, month: c.month, label: c.label, until: c.until, rows });
  } catch (err) { return next(err); }
});

// The year asked for; none asked = the leave year running now (the leave policy's own year from 16 Dec 2026, see currentLeaveYear).
const yearOf = async (q) => {
  const y = Number(q.year);
  return Number.isInteger(y) && y > 2000 && y < 2100 ? y : currentLeaveYear();
};
// The years the month-wise screens offer, newest first, with a name for each leave year of the policy (null = the screen's usual name).
async function leaveYearChoices(shown) {
  const c = await accrual.context();
  const top = Math.max(await currentLeaveYear(), Number(shown) || 0);
  const years = [];
  for (let y = top; y >= 2025; y -= 1) {
    const span = leaveYearBounds(y, c);
    years.push({ year: y, label: span ? `Leave year ${y} · ${span.label} · new rules` : null });
  }
  return { currentYear: await currentLeaveYear(), years };
}

router.get('/monthly', async (req, res, next) => {
  try {
    const emp = await balanceSubject(req, res);
    if (!emp) return undefined;
    const year = await yearOf(req.query);
    const [data] = await monthlyData([emp], year);
    const sick = await sickFirst.context();
    // from the leave year 16 Dec 2026 - 15 Dec 2027 the new policy counts (utils/policy2027.js): no "first leave is Sick"
    const policyYear = Number(year) >= P27.FIRST_YEAR && (await P27.isOn());
    return res.json({ year, leaveYear: policyYear ? `16 Dec ${year - 1} – 15 Dec ${year}` : `Jan – Dec ${year}`, sickFirst: sick && !policyYear ? { sickType: sick.sick } : null, ...(policyYear ? { policyYear } : {}), ...(await leaveYearChoices(year)), ...data });
  } catch (err) { return next(err); }
});

// THE HR REPORT — everyone in the caller's scope, one row per employee and
// leave type, taken per month; ?format=xlsx downloads it.
router.get('/monthly-report', async (req, res, next) => {
  try {
    const year = await yearOf(req.query);
    if (req.query.format === 'xlsx' && !await can(req.user, 'hrms', 'hrms', 'Leave & Holidays', 'export')) {
      return res.status(403).json({ error: "Export isn't included in your role's permissions" });
    }
    const includeRelieved = req.query.includeRelieved === '1' || req.query.includeRelieved === 'true';
    // EMPLOYEE STATUS FILTER (founder 2026-12-18): ?status=Active | Exited | Relieved | ... ('' = everybody) picks the people by the same
    // choice every people list offers (utils/hrStatus.js). Without ?status the old rule stays: the people still here, and includeRelieved=1 adds the rest.
    const statusAsked = req.query.status !== undefined;
    const statusChoice = String(req.query.status || '');
    // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the report opens with the people who are still here; Exited and Relieved come back with includeRelieved=1.
    // Every figure is per person, so nothing else on the sheet moves.
    const where = withoutSystemAccounts({ ...employeeWhere(req.user), ...(includeRelieved || statusAsked ? {} : { employmentStatus: { notIn: ['Relieved', 'Exited'] } }) });
    if (req.query.department) where.department = String(req.query.department);
    let employees = await prisma.employee.findMany({ where, orderBy: { name: 'asc' } });
    if (statusAsked && statusChoice) employees = employees.filter((e) => employeeStatusMatches(statusChoice, e.employmentStatus));
    employees = await onTheRollsIn(employees, year); // only the people who were here in that leave year (those who left earlier have nothing in it)
    const data = await monthlyData(employees, year);
    const typeFilter = req.query.type ? String(req.query.type) : null;
    const combined = typeFilter === policy.COMBINED; // Casual + Sick + Planned on one line (utils/leavePolicy.js)
    const rows = [];
    const policyYear = year >= P27.FIRST_YEAR && (await P27.isOn()); // the leave policy's year: Planned Leave has no balance to count down
    data.forEach((d) => (combined ? [policy.combineTypes(d.types)].filter(Boolean) : d.types.filter((t) => !typeFilter || t.type === typeFilter)).forEach((t) => rows.push({
      ...d.employee, type: t.type, ...(t.combined ? { typeKey: policy.COMBINED } : {}), ...(policyYear && !t.combined && t.unit !== 'unpaid' && !Number(t.cap) ? { noLimit: true } : {}), creditKnown: t.creditKnown, months: t.months.map((m) => ({ month: m.month, taken: m.taken, pending: m.pending, closing: m.closing })),
      totals: t.totals, onRecord: t.onRecord,
    })));
    if (req.query.format === 'xlsx') {
      const monthKeys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
      const carry = year === new Date().getFullYear() ? await carryNow(employees) : null; // saved days end with the leave year
      const headers = ['Employee ID', 'Name', 'Department', 'Team', 'Designation', 'Leave type', 'Credited',
        ...monthKeys.map((k) => `Taken ${policy.monthLabel(k)}`), 'Taken (year)', 'Pending', 'Closing', 'Balance on record', ...(carry ? ['Carry-forward left'] : [])];
      const body = rows.map((r) => [r.employeeCode, r.name, r.department || '', r.team || '', r.designation || '', r.type,
        r.creditKnown ? r.totals.credited : 'not on record', ...r.months.map((m) => m.taken), r.totals.taken, r.totals.pending,
        r.creditKnown && !r.noLimit ? r.totals.closing : '', r.onRecord ? r.onRecord.remaining : '', ...(carry ? [carry.left(r.id)] : [])]);
      await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Leave month-wise report exported (XLSX)', entity: 'LeaveBalance', toValue: `${year} · ${rows.length} rows` });
      await notifyDataIo(req, { kind: 'export', module: 'Leave', count: rows.length, what: 'rows of the leave month-wise report', format: 'xlsx', detail: `year ${year}` });
      res.setHeader('Content-Disposition', `attachment; filename="leave-monthly-${year}.xlsx"`);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.send(toXlsxBook([{ name: `Leave ${year}`, headers, rows: body }]));
    }
    return res.json({ year, ...(await leaveYearChoices(year)), rows });
  } catch (err) { return next(err); }
});

// THE LEAVES BEHIND A MONTH-WISE NUMBER (founder 2026-11-13: "planned leave 1 medha click chestey ahh leave yepudu thisukunaru, chain open
// avali"): the requests that make up one person's Taken / Pending for one leave type in one month - the same requests and the same split
// of a leave across months as the month-wise report (policy.allocate), so the list always adds up to the number that was clicked.
// Who may ask: the person themselves, or anyone who may see them in Leave (balanceSubject). A read: nothing is written.
router.get('/monthly-requests', async (req, res, next) => {
  try {
    const emp = await balanceSubject(req, res);
    if (!emp) return undefined;
    const month = String(req.query.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'Pick a month, like 2026-10.' });
    const [y, m] = month.split('-').map(Number);
    const sick = await sickFirst.context();
    const range = sick ? PC.cycleOf(month, sick.cycle) : { from: `${month}-01`, to: `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
    // 'combined' = the Casual + Sick + Planned line: every one of those leaves, with all its days in the month.
    const combined = req.query.type === policy.COMBINED;
    const type = req.query.type && !combined ? String(req.query.type) : null;
    // The Sick Leave number also holds the first days that were applied as Casual / Planned Leave.
    const wanted = combined
      ? { type: { in: (await prisma.leaveType.findMany({ select: { name: true } })).map((t) => t.name).filter((n) => policy.COMBINED_NAMES.test(n)) } }
      : sick && type === sick.sick ? { type: { in: [sick.sick, ...sick.movable] } } : type ? { type } : { type: OH.NOT_LEAVE };
    const rows = await prisma.leaveRequest.findMany({
      where: { employeeId: emp.id, ...wanted, status: { in: ['Approved', 'Pending'] }, fromDate: { lte: range.to }, toDate: { gte: range.from } },
      orderBy: [{ fromDate: 'asc' }, { createdAt: 'asc' }],
    });
    const moved = new Map();
    ((await sickFirst.movesFor([emp.id], sick)).get(emp.id) || []).filter((x) => x.month === month).forEach((x) => moved.set(x.id, (moved.get(x.id) || 0) + x.days));
    let charged = new Map();
    try { charged = await leaveCharge.chargedMap(rows.filter((r) => r.status === 'Approved').map((r) => r.id)); } catch { charged = new Map(); }
    const requests = rows.map((r) => {
      const days = r.status === 'Approved' && charged.has(r.id) ? charged.get(r.id) : r.days;
      const t = leaveText.parse(r.reason);
      return {
        id: r.id,
        type: r.type,
        status: r.status,
        fromDate: r.fromDate,
        toDate: r.toDate || r.fromDate,
        days: r.days == null ? 1 : r.days,
        inMonth: (() => {
          const own = sick ? sickFirst.byMonth(r, sick, days)[month] || 0 : policy.allocate({ ...r, days })[month] || 0;
          const asSick = moved.get(r.id) || 0;
          if (!sick || !type) return own;
          if (type === sick.sick) return r.type === sick.sick ? own : asSick;
          return Math.max(0, Math.round((own - asSick) * 100) / 100);
        })(),
        asSick: moved.get(r.id) || 0,
        halfDay: leaveText.halfOf(r),
        reasonText: t.reasonText || '',
        decidedBy: r.decidedBy || null,
        decidedAt: r.decidedAt ? new Date(r.decidedAt).toISOString() : null,
      };
    }).filter((r) => r.inMonth > 0);
    return res.json({ month, type, employee: { id: emp.id, name: emp.name, employeeCode: emp.employeeCode }, requests });
  } catch (err) { return next(err); }
});

// ---- Balances ----
// remaining = total - taken, per active leave type. Employees see their own row.

router.get('/balances', async (req, res) => {
  try {
  const types = (await prisma.leaveType.findMany({ orderBy: { name: 'asc' } })).filter((t) => t.active);
  // ?includeRelieved=1 adds people who have left. Their balances are READ as
  // they are — nothing is created for them (ensureBalances runs only for the
  // people still here).
  const includeRelieved = req.query.includeRelieved === '1' || req.query.includeRelieved === 'true';
  const employees = await prisma.employee.findMany({
    where: withoutSystemAccounts({ ...employeeWhere(req.user), ...(includeRelieved ? {} : { employmentStatus: { not: 'Relieved' } }) }), // no leave balances for Super Admin
    orderBy: { name: 'asc' },
  });
  await ensureBalances(employees.filter((e) => e.employmentStatus !== 'Relieved').map((e) => e.id));
  const balances = await prisma.leaveBalance.findMany({ where: { employeeId: { in: employees.map((e) => e.id) } } });
  // Days still pending per employee + type (a pending day the PulseHRM import
  // already counted as availed is not shown twice).
  const pendingRows = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: employees.map((e) => e.id) }, status: 'Pending' },
    select: { id: true, employeeId: true, type: true, days: true, fromDate: true },
  });
  const earned = await accrual.context();
  const shownRows = earned ? await accrual.apply(balances, { ctx: earned }) : balances;
  const counted = new Set((await prisma.auditLog.findMany({
    where: { action: LEAVE_PRECOUNTED, entityId: { in: pendingRows.map((r) => r.id) } }, select: { entityId: true },
  })).map((a) => a.entityId));
  // first leave of the pay month = Sick Leave: balances read with those days moved (utils/sickFirst.js)
  const sick = await sickFirst.context();
  const moves = await sickFirst.movesFor(employees.map((e) => e.id), sick);
  const year = sick ? sickFirst.balanceYear(sick) : 0;
  const shifts = new Map(employees.map((e) => [e.id, accrual.capShift(sickFirst.shiftOf(moves.get(e.id), year), shownRows.filter((b) => b.employeeId === e.id), earned)]));
  const pendingOf = (empId, type) => sickFirst.adjustPending(type, pendingRows.filter((r) => r.employeeId === empId && r.type === type && !counted.has(r.id) && accrual.pendingCounts(r, earned, earned && earned.year))
    .reduce((sum, r) => sum + Number(r.days ?? 1), 0), shifts.get(empId), sick);
  const balanceOf = (empId, type) => sickFirst.adjustBalance(shownRows.find((x) => x.employeeId === empId && x.type === type), shifts.get(empId), sick);

  if (req.query.format === 'xlsx') {
    if (!await can(req.user, 'hrms', 'hrms', 'Leave & Holidays', 'export')) return res.status(403).json({ error: "Export isn't included in your role's permissions" });
    let list = employees;
    if (req.query.department) list = list.filter((e) => e.department === req.query.department);
    if (req.query.team) list = list.filter((e) => (e.team || '') === req.query.team);
    if (req.query.status) list = list.filter((e) => (e.employmentStatus || 'Active') === req.query.status);
    const headers = ['Employee ID', 'Name', 'Department', 'Team', 'Designation', 'Status',
      ...types.flatMap((t) => [`${t.code} entitled`, `${t.code} taken`, `${t.code} pending`, `${t.code} balance`])];
    const body = list.map((e) => [e.employeeCode, e.name, e.department || '', e.team || '', e.designation || '', e.employmentStatus || '',
      ...types.flatMap((t) => {
        const b = balanceOf(e.id, t.name);
        return b ? [b.total, b.taken, pendingOf(e.id, t.name), Math.max(0, b.total - b.taken)] : ['', '', '', ''];
      })]);
    await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Leave balances exported (XLSX)', entity: 'LeaveBalance', toValue: `${body.length} employees` });
    res.setHeader('Content-Disposition', 'attachment; filename="leave-balances.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsxBook([{ name: 'Leave balances', headers, rows: body }]));
  }

  res.json({
    ...(earned ? { note: accrual.noteFor(earned) } : {}),
    types: types.map((t) => ({ code: t.code, name: t.name, cap: t.cap, unit: t.unit, carries: t.carries })),
    rows: employees.map((e) => ({
      employeeId: e.id,
      employeeCode: e.employeeCode,
      name: e.name,
      department: e.department,
      team: e.team,
      designation: e.designation,
      // For the Employee status filter on the balance grid.
      employmentStatus: e.employmentStatus,
      balances: types.map((t) => {
        const b = balanceOf(e.id, t.name);
        return b
          ? { type: t.name, code: t.code, total: b.total, taken: b.taken, remaining: Math.max(0, b.total - b.taken), pending: pendingOf(e.id, t.name) }
          : { type: t.name, code: t.code, total: null, taken: null, remaining: null, pending: 0 };
      }),
    })),
  });
  } catch (err) {
    res.status(500).json({ error: 'Could not read leave balances' });
    console.error('[leave] balances', err.message);
  }
});

// PER-EMPLOYEE ROLLUP (founder 2026-11-12): one row per person - ID, name, department, status, their leave counts by status
// (Approved / Pending / Rejected / Cancelled), days taken, and the balance - so everything about one employee is in one place.
// Same scoping and employee set as /balances; the screen filters by department / employee status / balance on top.
router.get('/rollup', async (req, res) => {
  try {
    const includeRelieved = req.query.includeRelieved === '1' || req.query.includeRelieved === 'true';
    const employees = await prisma.employee.findMany({
      where: withoutSystemAccounts({ ...employeeWhere(req.user), ...(includeRelieved ? {} : { employmentStatus: { not: 'Relieved' } }) }),
      orderBy: { name: 'asc' },
      select: { id: true, employeeCode: true, name: true, department: true, team: true, designation: true, employmentStatus: true },
    });
    const ids = employees.map((e) => e.id);
    await ensureBalances(employees.filter((e) => e.employmentStatus !== 'Relieved').map((e) => e.id));
    const [reqs, balances] = await Promise.all([
      prisma.leaveRequest.findMany({ where: { employeeId: { in: ids } }, select: { employeeId: true, type: true, status: true, days: true } }),
      prisma.leaveBalance.findMany({ where: { employeeId: { in: ids } } }),
    ]);
    const agg = new Map();
    const g = (id) => { if (!agg.has(id)) agg.set(id, { approved: 0, pending: 0, rejected: 0, cancelled: 0, requests: 0, daysTaken: 0 }); return agg.get(id); };
    reqs.forEach((r) => {
      const a = g(r.employeeId); a.requests += 1; const d = Number(r.days == null ? 1 : r.days); const st = String(r.status || '');
      if (st === 'Approved') { a.approved += 1; if (!OH.is(r.type)) a.daysTaken += d; }
      else if (st === 'Pending' || st === 'Cancellation Requested') a.pending += 1;
      else if (st === 'Rejected') a.rejected += 1;
      else if (st === 'Cancelled') a.cancelled += 1;
    });
    const bal = new Map();
    (await accrual.apply(balances)).forEach((b) => { const o = bal.get(b.employeeId) || { entitled: 0, taken: 0 }; o.entitled += Number(b.total || 0); o.taken += Number(b.taken || 0); bal.set(b.employeeId, o); });
    const rows = employees.map((e) => {
      const a = agg.get(e.id) || { approved: 0, pending: 0, rejected: 0, cancelled: 0, requests: 0, daysTaken: 0 };
      const b = bal.get(e.id) || { entitled: 0, taken: 0 };
      return {
        employeeId: e.id, employeeCode: e.employeeCode, name: e.name, department: e.department, team: e.team, designation: e.designation, employmentStatus: e.employmentStatus,
        approved: a.approved, pending: a.pending, rejected: a.rejected, cancelled: a.cancelled, requests: a.requests, daysTaken: Math.round(a.daysTaken * 100) / 100,
        entitled: b.entitled, used: b.taken, balance: Math.max(0, b.entitled - b.taken),
      };
    });
    res.json({ rows });
  } catch (err) {
    res.status(500).json({ error: 'Could not build the leave rollup' });
    console.error('[leave] rollup', err.message); // eslint-disable-line no-console
  }
});

// Adjust an employee's entitlement for one leave type (e.g. an opening balance
// carried over from last year).
router.put('/balances/:employeeId', requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { type, total, taken } = req.body;
  if (!type) return res.status(400).json({ error: 'type is required' });
  const target = await prisma.employee.findUnique({ where: { id: req.params.employeeId } });
  if (!target) return res.status(404).json({ error: 'Employee not found' });
  if (!employeeInScope(req.user, target)) return res.status(403).json(OUT_OF_SCOPE);
  // an earned type (Casual / Sick): the number not given is kept as it reads today, then the row is marked "set by hand"
  const earned = await accrual.context();
  const byHand = !!(earned && (earned.types.has(type) || earned.monthly.has(type) || earned.typed.has(type)));
  const stored = byHand ? await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: req.params.employeeId, type } } }) : null;
  const [shown] = stored ? await accrual.apply([stored], { ctx: earned }) : [null];
  const newTotal = total != null ? Number(total) : (shown ? shown.total : undefined);
  const newTaken = taken != null ? Number(taken) : (shown ? shown.taken : undefined);
  const balance = await prisma.leaveBalance.upsert({
    where: { employeeId_type: { employeeId: req.params.employeeId, type } },
    update: { total: newTotal, taken: newTaken },
    create: { employeeId: req.params.employeeId, type, total: Number(total) || 0, taken: Number(taken) || 0 },
  });
  if (byHand) await logAudit({ userId: req.user.id, actorName: req.user.name, action: accrual.HAND, entity: 'LeaveBalance', entityId: balance.id, toValue: `${type}: ${balance.taken}/${balance.total}` });
  await logAudit({ userId: req.user.id, action: 'Leave balance adjusted', entity: 'LeaveBalance', entityId: balance.id, toValue: `${type}: ${balance.taken}/${balance.total}` });
  res.json(balance);
});

// ---- Department-wise "who is on leave today" ----

router.get('/on-leave-today', requirePerm(null, 'hrms', 'Leave & Holidays', 'export'), async (req, res) => {
  const today = req.query.date || new Date().toISOString().slice(0, 10);
  const employees = await prisma.employee.findMany({
    where: { ...employeeWhere(req.user), employmentStatus: { not: 'Relieved' } },
  });
  // The "who is on leave today" board is DEPARTMENT-WISE, so it is also
  // department-SCOPED: a Medical TL counts Medical, not the whole company.
  const away = await onLeave.onLeaveRows(today, employeeRecordWhere(req.user)); // approved + still waiting
  const departments = [...new Set(employees.map((e) => e.department).filter(Boolean))].sort();
  res.json({
    date: today,
    total: away.length,
    waiting: onLeave.waitingIn(away),
    departments: departments.map((d) => ({ department: d, onLeave: away.filter((l) => l.employee?.department === d).length })),
    employees: away.map((l) => ({ id: l.id, name: l.employee?.name, department: l.employee?.department, type: l.type, fromDate: l.fromDate, toDate: l.toDate, waiting: l.status === 'Pending' })),
  });
});

// Employee requests cancellation of an already-approved leave; HR decides via /decision above.
router.patch('/:id/cancel-request', async (req, res) => {
  const own = await prisma.employee.findUnique({ where: { userId: req.user.id } });
  const existing = await prisma.leaveRequest.findUnique({
    where: { id: req.params.id }, include: { employee: true },
  });
  if (!existing) return res.status(404).json({ error: 'Leave request not found' });
  if (req.user.caps.hrmsSelfOnly && (!own || existing.employeeId !== own.id)) {
    return res.status(403).json({ error: "This isn't included in your role's permissions" });
  }
  if (!req.user.caps.hrmsSelfOnly && !employeeInScope(req.user, existing.employee)) {
    return res.status(403).json(OUT_OF_SCOPE);
  }
  const leave = await prisma.leaveRequest.update({ where: { id: req.params.id }, data: { status: 'Cancellation Requested' } });
  await logAudit({ userId: req.user.id, action: 'Leave cancellation requested', entity: 'LeaveRequest', entityId: leave.id });
  res.json(leave);
});

// ---- THE EMPLOYEE CANCELS THEIR OWN LEAVE (founder 2026-10-30: "employee thana leave cancel chesukovachu, avvi kuda history lo record avvali") ----
// Only on the person's OWN request, whatever their role. No approver is needed for:
//   Pending                                   -> Cancelled at once; the approval steps still open are closed with a note.
//   Approved / Cancellation Requested, not yet started (from date after today, IST) -> Cancelled at once; the days go back.
// A leave that has already started stays with HR: it becomes "Cancellation Requested" (the existing flow, HR confirms).
// History: cancelledAt / cancelledBy / cancelReason on the request, the closed steps' note and an audit row.
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const SELF_CANCEL_NOTE = 'Not needed - the employee cancelled this leave.';
// DELETE a leave request (founder 2026-11-09: one person applied twice for the same day - "sick leave dhi remove cheyyu"). Super Admin only, signed in as
// themselves. An approved leave is cancelled first (its days go back that way); a pending one that already took its days gives them back here.
router.delete('/:id', async (req, res, next) => {
  try {
    if (req.viewAs || req.actingAs || !req.user || req.user.role !== 'SUPER_ADMIN' || req.user.hrSuper) {
      return res.status(403).json({ error: 'Only a Super Admin can delete a leave request.' });
    }
    const existing = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, select: { id: true, employeeId: true, type: true, fromDate: true, toDate: true, days: true, status: true, employee: { select: { name: true, employeeCode: true } } } });
    if (!existing) return res.status(404).json({ error: 'Leave request not found' });
    if (['Approved', 'Cancellation Requested'].includes(existing.status)) {
      return res.status(409).json({ error: 'This leave is approved. Cancel it first so the days go back, then delete it.' });
    }
    if (existing.status === 'Pending') {
      const preCounted = !!await prisma.auditLog.findFirst({ where: { entity: 'LeaveRequest', entityId: existing.id, action: LEAVE_PRECOUNTED }, select: { id: true } });
      if (preCounted) {
        const days = existing.days != null ? existing.days : daySpan(existing.fromDate, existing.toDate);
        const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
        if (balance) await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: Math.max(0, balance.taken - days) } });
      }
    }
    await markedLeave.clearMarks(existing, req.user, 'Deleted').catch(() => null);
    await prisma.approvalStep.deleteMany({ where: { workflow: WF, recordId: existing.id } });
    await prisma.leaveRequest.deleteMany({ where: { id: existing.id } });
    await logAudit({
      userId: req.user.id, action: 'Leave request deleted', entity: 'LeaveRequest', entityId: existing.id,
      fromValue: `${existing.employee ? existing.employee.name : ''} · ${existing.type} · ${existing.fromDate} to ${existing.toDate} · ${existing.status}`,
    });
    if (existing.status === 'Pending') await backToTeamLead(existing.employeeId, req.user); // a waiting leave used days of its pay month
    return res.json({ ok: true, message: `${existing.type} of ${existing.employee ? existing.employee.name : 'this employee'} (${existing.fromDate}) is deleted.` });
  } catch (err) {
    return next(err);
  }
});

// ---- REVOKE AN APPROVAL (founder 2026-12-11: "revoke the approval for leave") ----
// HR or the Super Admin take back an APPROVED leave, with a reason (founder 2026-12-12: an approval given by mistake, by somebody who
// was not the employee's own approver). The leave goes back to WAITING with a fresh chain, so the employee's own Team Lead / Super
// Admin decide it; the days are back in the balance until then, the history says who had approved, who took it back and why, and the
// employee is told. The payroll lock applies as it does to approving (the Super Admin passes it). Salary already worked out changes
// only when it is calculated again.
// ALSO THE AUTOMATIC REJECTION (founder 2026-12-29): a leave frozen as rejected because nobody decided it by its date is revoked the same
// way - back to waiting, and it is not rejected by itself again (utils/leaveDeadline.js). It never took days, so none are given back.
router.post('/:id/revoke', requirePerm(null, 'hrms', 'Leave & Holidays', 'approve'), async (req, res, next) => {
  try {
    if (!mayRevoke(req.user)) return res.status(403).json({ error: 'Only HR or the Super Admin can revoke a leave.' });
    const existing = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!existing) return res.status(404).json({ error: 'Leave request not found' });
    if (!employeeInScope(req.user, existing.employee)) return res.status(403).json(OUT_OF_SCOPE);
    const own = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
    if (own && own.id === existing.employeeId) return res.status(403).json({ error: 'This is your own leave: use Cancel leave.' });
    const frozen = autoRejected(existing);
    if (existing.status !== 'Approved' && !frozen) return res.status(409).json({ error: `This leave is ${existing.status}, so there is no approval to revoke.` });
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: 'A reason is needed to revoke a leave.' });
    const locked = await require('../utils/payrollFreeze').refusal(req.user, existing.fromDate, existing.toDate);
    if (locked) return res.status(409).json({ error: locked, code: 'PAYROLL_LOCKED' });
    // the employee may have applied for the same days again after the automatic rejection: two waiting requests are never made
    if (frozen && await duplicateOf({ employeeId: existing.employeeId, fromDate: existing.fromDate, toDate: existing.toDate || existing.fromDate, halfDay: leaveText.halfOf(existing), ignoreId: existing.id })) {
      return res.status(409).json({ error: 'This employee has another request for these days, so this one is not brought back. Decide the other request.', code: 'DUPLICATE_LEAVE' });
    }
    const by = req.user.name || req.user.email;
    // who had approved it, for the history (the chain is laid down again below)
    const approvedBy = [...new Set((await workflow.loadSteps(WF, existing.id).catch(() => [])).filter((s) => s.status === 'Approved').map((s) => s.actedByName || s.approverName).filter(Boolean))];
    // only while it is still Approved: two presses must not give the days back twice
    const done = await prisma.leaveRequest.updateMany({
      where: { id: existing.id, status: existing.status },
      data: { status: 'Pending', decidedAt: null, decidedBy: null, approvalReason: null, ...(frozen ? { rejectReason: null } : {}) },
    });
    if (!done.count) return res.status(409).json({ error: 'This leave was just changed by somebody else. Open it again.' });
    if (frozen) { /* a rejected leave took no days */ } else if (await leaveCharge.lastCharge(existing.id) != null) await leaveCharge.onCancel(existing, req.user.id);
    else {
      const days = existing.days != null ? existing.days : daySpan(existing.fromDate, existing.toDate);
      const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
      if (balance) await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: Math.max(0, balance.taken - days) } });
    }
    require('../utils/payrollLeaveCarry').forget(existing.employeeId);
    await logAudit({ userId: req.user.id, action: frozen ? deadline.REVOKED_REJECTION : deadline.REVOKED_APPROVAL, entity: 'LeaveRequest', entityId: existing.id, fromValue: frozen ? 'Rejected automatically (not decided by the leave date)' : `Approved${approvedBy.length ? ` by ${approvedBy.join(', ')}` : ''}`, toValue: `Waiting again - ${reason}` });
    // A FRESH CHAIN, from the employee's own Team Lead up (a failure here is laid down again on the next read, ensureWorkflow above).
    const waiting = { ...existing, status: 'Pending', decidedAt: null, decidedBy: null, approvalReason: null };
    let steps = [];
    try {
      await prisma.approvalStep.deleteMany({ where: { workflow: WF, recordId: existing.id } });
      await workflow.start({ workflow: WF, recordId: existing.id, employee: existing.employee, applicantUserId: existing.employee.userId || null, applicantName: existing.employee.name });
      const split = await leaveSplit.of(existing.id); // a leave under the pay-month rule keeps its approvers
      if (split) await leaveSplit.shapeChain(existing.id, split);
      else if (await overTlLimit(waiting, existing.employee)) await sendPastTl(existing.id);
      steps = await workflow.loadSteps(WF, existing.id);
    } catch (err) { console.error('[leave] laying the chain again after a revoke failed', err.message); }
    const waitingFor = markedLeave.waitingForOf(steps);
    const when = existing.toDate && existing.toDate !== existing.fromDate ? `${existing.fromDate} to ${existing.toDate}` : existing.fromDate;
    if (existing.employee && existing.employee.userId) {
      await require('../utils/notify').notifyUsers([existing.employee.userId], {
        title: `${frozen ? 'Leave is waiting again' : 'Leave approval taken back'}: ${existing.type}, ${when}`, message: `Your ${existing.type} for ${when} is waiting for approval again. ${by} took back the ${frozen ? 'automatic rejection' : 'approval'}. Reason: ${reason}`, open: `/leave?open=${existing.id}`,
      }).catch((e) => console.error('[leave] notify failed', e.message));
    }
    const first = steps.find((s) => s.status === 'Pending');
    if (first && first.approverUserId) {
      hrmsNotify.leaveRaised({ leave: waiting, employee: existing.employee, toUserId: first.approverUserId, note: `The ${frozen ? 'automatic rejection' : 'earlier approval'} was taken back by ${by}. Reason: ${reason}` })
        .catch((e) => console.error('[leave] telling the approver failed', e.message));
    }
    // Payroll hears about it now (utils/payrollLeaveRefresh.js): a draft record is recalculated, a hand-set one is flagged. After the response; never throws.
    require('../utils/payrollLeaveRefresh').afterLeaveChange(existing.id);
    return res.json({ ok: true, waitingFor, message: `${existing.employee ? `${existing.employee.name}'s` : 'The'} ${existing.type} of ${when} is waiting for approval again${waitingFor ? `, now with ${waitingFor}` : ''}. The days are back in the balance.` });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const own = await prisma.employee.findUnique({ where: { userId: req.user.id } });
    const existing = await prisma.leaveRequest.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!existing) return res.status(404).json({ error: 'Leave request not found' });
    if (!own || existing.employeeId !== own.id) return res.status(403).json({ error: 'You can cancel only your own leave.' });
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500) || null;
    const started = String(existing.fromDate || '') <= istToday();

    if (existing.status === 'Approved' && started) {
      const leave = await prisma.leaveRequest.update({ where: { id: existing.id }, data: { status: 'Cancellation Requested', cancelReason: reason } });
      await logAudit({ userId: req.user.id, action: 'Leave cancellation requested', entity: 'LeaveRequest', entityId: leave.id, fromValue: existing.status, toValue: reason || undefined });
      return res.json({ ...leave, message: 'This leave has already started, so HR confirms the cancellation. Your request is sent.' });
    }
    if (!(existing.status === 'Pending' || (['Approved', 'Cancellation Requested'].includes(existing.status) && !started))) {
      return res.status(400).json({ error: `A ${existing.status.toLowerCase()} leave cannot be cancelled.` });
    }

    const days = existing.days != null ? existing.days : daySpan(existing.fromDate, existing.toDate);
    const preCounted = existing.status === 'Pending' && !!await prisma.auditLog.findFirst({
      where: { entity: 'LeaveRequest', entityId: existing.id, action: LEAVE_PRECOUNTED }, select: { id: true },
    });
    const by = own.name || req.user.name || req.user.email;
    const now = new Date();
    const leave = await prisma.leaveRequest.update({
      where: { id: existing.id },
      data: { status: 'Cancelled', cancelledAt: now, cancelledBy: by, cancelReason: reason, decidedAt: now, decidedBy: `${by} (cancelled by the employee)` },
    });
    if (existing.status === 'Pending') {
      await prisma.approvalStep.updateMany({
        where: { workflow: WF, recordId: existing.id, status: { in: ['Pending', 'Waiting'] } },
        data: { status: 'Visibility', note: SELF_CANCEL_NOTE },
      });
    }
    // The days go back exactly as when HR cancels (PATCH /:id/decision, status Cancelled).
    if (['Approved', 'Cancellation Requested'].includes(existing.status) && await leaveCharge.lastCharge(existing.id) != null) {
      await leaveCharge.onCancel(existing, req.user.id);
    } else if (preCounted || ['Approved', 'Cancellation Requested'].includes(existing.status)) {
      const balance = await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: existing.employeeId, type: existing.type } } });
      if (balance) await prisma.leaveBalance.update({ where: { id: balance.id }, data: { taken: Math.max(0, balance.taken - days) } });
    }
    require('../utils/payrollLeaveCarry').forget(existing.employeeId);
    await logAudit({ userId: req.user.id, action: 'Leave cancelled by the employee', entity: 'LeaveRequest', entityId: leave.id, fromValue: existing.status, toValue: reason ? `Cancelled - ${reason}` : 'Cancelled' });
    await markedLeave.clearMarks(existing, req.user, 'Cancelled').catch((e) => console.error('[leave] clearing the leave mark failed', e.message));
    await backToTeamLead(existing.employeeId, req.user); // its days are free again for the employee's other waiting leave of the pay month
    // Payroll hears about it now (utils/payrollLeaveRefresh.js): a draft record is recalculated, a hand-set one is flagged. After the response; never throws.
    require('../utils/payrollLeaveRefresh').afterLeaveChange(leave.id);
    return res.json({ ...leave, message: 'Your leave is cancelled.' });
  } catch (err) {
    return next(err);
  }
});

// ---- Leave policy: types, reasons, holidays (configurable by Super Admin/Admin) ----


// The leave month running today, by the company's leave months (never before the policy's first month while the policy is on).
async function runningLeaveMonth() {
  const { cycle } = await require('../utils/leaveMonths').load(); // eslint-disable-line global-require
  const month = PC.monthOfDate(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), cycle).month;
  return (await P27.isOn()) && month < P27.FIRST_MONTH ? P27.FIRST_MONTH : month;
}

router.get('/types', async (req, res) => {
  const [types, policy, rules, month] = await Promise.all([prisma.leaveType.findMany({ orderBy: { name: 'asc' } }), P27.isOn(), MR.rules(), runningLeaveMonth()]);
  // the leave policy of 16 Dec 2026 fixes these three, whatever the limit typed on the type says (utils/policy2027.js)
  const FIXED = policy ? { casual: ['6 a year', false], sick: ['6 a year', false], earned: ['12 a year (1 a month)', true] } : {};
  return res.json(types.map((t) => {
    const fixed = FIXED[P27.kindOf(t.name)];
    const every = MR.daysFor(rules.get(t.name), month);
    const label = every != null ? `${Math.round(every * 1200) / 100}/yr` : (fixed && fixed[0]);
    return { ...t, monthlyRelease: every, ...(label ? { policyLabel: label } : {}), ...(fixed ? { carries: fixed[1] } : {}) };
  }));
});

router.post('/types', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { code, name, cap, unit, carries } = req.body;
  if (!code || !name) return res.status(400).json({ error: 'code and name are required' });
  const type = await prisma.leaveType.create({ data: { code, name, cap: Number(cap) || 0, unit: unit || 'yr', carries: !!carries } });
  res.status(201).json(type);
});

router.put('/types/:id', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { cap, active, monthlyRelease } = req.body;
  const before = await prisma.leaveType.findUnique({ where: { id: req.params.id } });
  if (!before) return res.status(404).json({ error: 'Leave type not found' });
  // the days released to every employee every month, from the running leave month (utils/leaveMonthly.js). Empty = stop.
  if (monthlyRelease !== undefined) {
    if (before.unit === 'unpaid') return res.status(400).json({ error: 'An unpaid leave type has no days to release.' });
    const clear = monthlyRelease === null || String(monthlyRelease).trim() === '';
    const days = clear ? null : Number(monthlyRelease);
    if (!clear && !(days >= 0 && days <= MR.MAX && Number.isInteger(days * 2))) return res.status(400).json({ error: `Days a month must be from 0 to ${MR.MAX}, in whole or half days.` });
    const month = await runningLeaveMonth();
    await MR.save(before.name, days, month, { keepPast: await P27.isOn() });
    await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Leave monthly release set', entity: 'LeaveType', entityId: before.id, toValue: `${before.name}: ${clear ? 'stopped' : `${days} a month`} from ${month}` });
  }
  const type = await prisma.leaveType.update({ where: { id: req.params.id }, data: { cap: cap != null ? Number(cap) : undefined, active } });
  if (cap != null || active !== undefined) await logAudit({ userId: req.user.id, action: 'Leave type updated', entity: 'LeaveType', entityId: type.id });
  return res.json(type);
});

router.get('/reasons', async (req, res) => {
  const reasons = await prisma.leaveReason.findMany({ orderBy: { label: 'asc' } });
  res.json(reasons);
});

router.post('/reasons', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { label } = req.body;
  if (!label) return res.status(400).json({ error: 'label is required' });
  const reason = await prisma.leaveReason.create({ data: { label } });
  res.status(201).json(reason);
});

router.put('/reasons/:id', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { active } = req.body;
  const reason = await prisma.leaveReason.update({ where: { id: req.params.id }, data: { active } });
  res.json(reason);
});

router.get('/concurrency-policy', async (req, res) => {
  let cfg = await prisma.hrConfig.findFirst();
  if (!cfg) cfg = await prisma.hrConfig.create({ data: {} });
  res.json({
    concurrentLeaveCapPct: cfg.concurrentLeaveCapPct,
    concurrentLeaveCapFlat: cfg.concurrentLeaveCapFlat,
    leaveReasonThresholdDays: cfg.leaveReasonThresholdDays,
    // The approval escalation order, which the Leave Approval Chain panel
    // prints as its first three links.
    escalationOrder: String(cfg.escalationOrder || '').split(',').map((r) => r.trim()).filter(Boolean),
    // Item 6: the sandwich rule (utils/attendancePolicy.js).
    sandwichLeave: (await attendancePolicy.readExtras()).sandwichLeave !== false,
    // founder 2026-11-25: how many people of one team may be on leave at once (utils/teamLeaveLimit.js)
    teamLeaveLimit: await require('../utils/teamLeaveLimit').getSettings(), // eslint-disable-line global-require
    // founder 2026-11-25: the TL approves the first days of a long leave, the Super Admin the rest (utils/leaveSplit.js)
    splitApproval: await leaveSplit.status(),
    // founder 2026-12-04: the first leave of every pay month counts as Sick Leave (utils/sickFirst.js)
    // the first-leave-is-Sick rule is the 2026 rule: it ends on 15 Dec 2026, when the leave policy (utils/policy2027.js) takes over
    sickFirst: { ...(await sickFirst.getSettings()), ...((await P27.isOn()) ? { endsOn: '2026-12-15' } : {}) },
    policy2027: (await P27.isOn()) ? { from: P27.FROM } : null,
  });
});

// LONG LEAVE: TL FIRST DAYS + SUPER ADMIN THE REST, on / off (Leave policy). The number of days is the TL Approval Rule's limit.
// It changes who approves and so what pay sees: the same right as the other leave policy settings (Super Admin / Admin).
router.put('/split-approval', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res, next) => {
  try {
    const r = await leaveSplit.saveSettings({ enabled: (req.body || {}).enabled }, { id: req.user.id, name: req.user.name || req.user.email });
    if (r.error) return res.status(400).json({ error: r.error });
    await logAudit({ userId: req.user.id, action: 'Leave split approval updated', entity: 'AppSetting', entityId: leaveSplit.KEY, fromValue: JSON.stringify(r.before), toValue: JSON.stringify(r.settings) });
    return res.json({ splitApproval: await leaveSplit.status() });
  } catch (err) { return next(err); }
});

// THE FIRST LEAVE OF THE MONTH COUNTS AS SICK LEAVE, on / off (Leave policy). It changes how balances read, nothing stored.
router.put('/sick-first', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res, next) => {
  try {
    const r = await sickFirst.saveSettings({ enabled: (req.body || {}).enabled }, { id: req.user.id, name: req.user.name || req.user.email });
    if (r.error) return res.status(400).json({ error: r.error });
    await logAudit({ userId: req.user.id, action: 'First leave counts as sick updated', entity: 'AppSetting', entityId: sickFirst.KEY, fromValue: JSON.stringify(r.before), toValue: JSON.stringify(r.settings) });
    return res.json({ sickFirst: r.settings });
  } catch (err) { return next(err); }
});

// Tells the Apply form how many of the days will count as Sick Leave. Changes nothing, never blocks.
router.get('/sick-preview', async (req, res) => {
  const from = String(req.query.from || '').slice(0, 10);
  const to = String(req.query.to || req.query.from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return res.status(400).json({ error: 'Send from and to dates (YYYY-MM-DD).' });
  try {
    const id = String(req.query.employeeId || '');
    const emp = await prisma.employee.findUnique({ where: id ? { id } : { userId: req.user.id } });
    if (!emp || (emp.userId !== req.user.id && !employeeInScope(req.user, emp))) return res.json({ sick: null });
    const halfDay = req.query.halfDay ? String(req.query.halfDay) : null;
    let days = 0.5;
    if (!halfDay) {
      const counted = (await require('../utils/leaveDays').countFor(from, to)).countedDays; // eslint-disable-line global-require
      days = Number(req.query.days) > 0 ? Math.min(Number(req.query.days), counted) : counted;
    }
    const portion = await sickFirst.portionFor(emp.id, { type: String(req.query.type || ''), fromDate: from, toDate: halfDay ? from : to, days, halfDay });
    return res.json({ sick: portion.days ? { days: portion.days, months: portion.months, type: portion.sick, ofDays: days } : null });
  } catch (e) { console.error('[leave] sick preview failed', e.message); return res.json({ sick: null }); }
});

// Item 6 — the SANDWICH RULE on / off (Leave Policy). On: a holiday or weekly
// off between two leave days counts as leave. Stored beside the attendance
// policy (utils/attendancePolicy.js), so the day rule reads the same switch.
router.put('/sandwich-policy', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  if (typeof (req.body || {}).sandwichLeave !== 'boolean') return res.status(400).json({ error: 'Say on or off (sandwichLeave: true / false).' });
  const r = await attendancePolicy.saveExtras({ sandwichLeave: req.body.sandwichLeave });
  if (r.error) return res.status(400).json({ error: r.error });
  if (r.changed.length) {
    await logAudit({ userId: req.user.id, action: 'Leave sandwich rule updated', entity: 'Integration', entityId: attendancePolicy.STORE_ID, toValue: req.body.sandwichLeave ? 'on' : 'off' });
  }
  res.json({ sandwichLeave: r.extras.sandwichLeave });
});

router.put('/concurrency-policy', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const { concurrentLeaveCapPct, concurrentLeaveCapFlat, leaveReasonThresholdDays } = req.body;
  let cfg = await prisma.hrConfig.findFirst();
  if (!cfg) cfg = await prisma.hrConfig.create({ data: {} });
  const updated = await prisma.hrConfig.update({
    where: { id: cfg.id },
    data: {
      concurrentLeaveCapPct: concurrentLeaveCapPct != null ? Number(concurrentLeaveCapPct) : undefined,
      concurrentLeaveCapFlat: concurrentLeaveCapFlat != null ? Number(concurrentLeaveCapFlat) : undefined,
      leaveReasonThresholdDays: leaveReasonThresholdDays != null ? Number(leaveReasonThresholdDays) : undefined,
    },
  });
  await logAudit({ userId: req.user.id, action: 'Leave concurrency policy updated', entity: 'HrConfig', entityId: updated.id });
  res.json(updated);
});

// THE TEAM LEAVE LIMIT, on / off and how many (Leave policy). Same right as the other leave policy settings.
router.put('/team-limit', require('../utils/internalHr').blockRoute('settings'), requirePerm(null, 'hrms', 'Leave & Holidays', 'configure'), async (req, res) => {
  const TL = require('../utils/teamLeaveLimit'); // eslint-disable-line global-require
  const body = req.body || {};
  const r = await TL.saveSettings({ enabled: body.enabled, limit: body.limit }, { id: req.user.id, name: req.user.name || req.user.email });
  if (r.error) return res.status(400).json({ error: r.error });
  await logAudit({ userId: req.user.id, action: 'Team leave limit updated', entity: 'AppSetting', entityId: TL.KEY, fromValue: JSON.stringify(r.before), toValue: JSON.stringify(r.settings) });
  return res.json({ teamLeaveLimit: r.settings });
});

// ---- HOLIDAYS ----------------------------------------------------------------
// The Holiday table holds name, date (YYYY-MM-DD) and type — nothing else. The
// Add Holiday form therefore stores exactly those: a multi-day holiday becomes
// one row per day, "repeat every year" creates next year's row on save (no
// background job), and an optional holiday is type "Optional". Branch /
// applicable-to / description have no column and are NOT stored (every
// employee is Hyderabad branch; a holiday applies to everyone).
const HOLIDAY_TYPES = ['National Holiday', 'Festival', 'Optional', 'Company', 'Restricted'];
// A typed own holiday type is kept (tidied; a case-insensitive match uses the listed spelling) - 2026-10-15.
function holidayTypeOf(raw, fallback) {
  const t = require('../utils/openVocab').clean(raw, 40); // eslint-disable-line global-require
  return HOLIDAY_TYPES.find((x) => x.toLowerCase() === t.toLowerCase()) || t || fallback;
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validIso = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nextYear = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y + 1, m - 1, d));
  // 29 Feb → 28 Feb in a non-leap year
  return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : new Date(Date.UTC(y + 1, m - 1, 28)).toISOString().slice(0, 10);
};
const dayName = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });

router.get('/holidays', async (req, res) => {
  const where = {};
  if (req.query.year && /^\d{4}$/.test(String(req.query.year))) where.date = { startsWith: String(req.query.year) };
  const holidays = await prisma.holiday.findMany({ where, orderBy: { date: 'asc' } });
  if (req.query.format === 'xlsx') {
    if (!await can(req.user, 'hrms', 'hrms', 'Leave & Holidays', 'export')) return res.status(403).json({ error: "Export isn't included in your role's permissions" });
    const body = holidays.map((h) => [h.date, dayName(h.date), h.name, h.type || '']);
    res.setHeader('Content-Disposition', `attachment; filename="holidays-${req.query.year || 'all'}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsxBook([{ name: `Holidays ${req.query.year || ''}`.trim(), headers: ['Date', 'Day', 'Holiday', 'Type'], rows: body }]));
  }
  // the optional ones: which others are the same choice, and what that means for the person looking (utils/optionalHoliday.js)
  const optional = holidays.some((h) => h.type === 'Optional') ? await OH.optionalRows() : [];
  let states = null;
  if (optional.length) {
    const me = await prisma.employee.findUnique({ where: { userId: req.user.id } });
    if (me && !await systemRequesterError(me, 'leave')) states = await OH.statesFor(me.id, optional);
  }
  return res.json(holidays.map((h) => ({
    ...h,
    day: validIso(h.date) ? dayName(h.date) : null,
    ...(h.type === 'Optional' ? {
      choiceWith: OH.partnersOf(h, optional).map((x) => ({ id: x.id, name: x.name, date: x.date })),
      ...(states ? { my: states.get(h.id) } : {}),
    } : {}),
  })));
});

router.get('/holiday-types', (req, res) => res.json(HOLIDAY_TYPES));

// How many days of from..to a leave request really uses: Sundays and company holidays are not counted.
// WHO ELSE IS ON LEAVE THEN (founder 2026-10-26: "when an employee applies, show a reminder like 'people in your team / department are on
// leave' - but they can still apply"). For the dates being applied for: the colleagues of the SAME TEAM, and of the same department,
// with an approved or pending leave overlapping them. A reminder only - the request is never blocked by it. Names, dates and status only
// (never the leave type or reason). The person themselves is left out. HR applying for somebody passes ?employeeId=.
router.get('/who-else', async (req, res, next) => {
  try {
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || req.query.from || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return res.status(400).json({ error: 'Send from and to dates (YYYY-MM-DD).' });
    let me = null;
    if (req.query.employeeId) {
      const e = await prisma.employee.findUnique({ where: { id: String(req.query.employeeId) } });
      if (e && employeeInScope(req.user, e)) me = e;
    }
    if (!me) me = await prisma.employee.findFirst({ where: { userId: req.user.id } });
    if (!me || !me.department) return res.json({ team: [], department: [], teamName: null, departmentName: null });
    const rows = await prisma.leaveRequest.findMany({
      where: {
        status: { in: ['Approved', 'Pending'] }, fromDate: { lte: to }, toDate: { gte: from }, employeeId: { not: me.id },
        employee: { is: { department: me.department, employmentStatus: { notIn: ['Relieved', 'Exited'] } } },
      },
      select: { fromDate: true, toDate: true, status: true, days: true, employee: { select: { id: true, name: true, team: true, designation: true } } },
      orderBy: { fromDate: 'asc' },
      take: 200,
    });
    const shape = (r) => ({ name: r.employee.name, designation: r.employee.designation || null, fromDate: r.fromDate, toDate: r.toDate, status: r.status, days: r.days });
    const team = me.team ? rows.filter((r) => r.employee.team && r.employee.team === me.team).map(shape) : [];
    const department = rows.filter((r) => !(me.team && r.employee.team === me.team)).map(shape);
    // the TEAM LIMIT for these dates (null = not in a team / switched off): slots taken and left, day by day
    const teamLimit = await require('../utils/teamLeaveLimit').check(me, from, to).catch(() => null); // eslint-disable-line global-require
    return res.json({ teamName: me.team || null, departmentName: me.department, team, department, teamLimit });
  } catch (err) { return next(err); }
});

router.get('/day-count', async (req, res) => {
  const from = String(req.query.from || '').slice(0, 10);
  const to = String(req.query.to || req.query.from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return res.status(400).json({ error: 'Send from and to dates (YYYY-MM-DD).' });
  try { return res.json(await require('../utils/leaveDays').countFor(from, to)); } catch (e) { return res.status(500).json({ error: 'Could not count the days.' }); } // eslint-disable-line global-require
});

// Tells the Apply form beforehand who will approve which days (the pay-month rule, utils/leaveSplit.js). Changes nothing, never blocks.
router.get('/split-preview', async (req, res) => {
  const from = String(req.query.from || '').slice(0, 10);
  const to = String(req.query.to || req.query.from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return res.status(400).json({ error: 'Send from and to dates (YYYY-MM-DD).' });
  try {
    const id = String(req.query.employeeId || '');
    const emp = await prisma.employee.findUnique({ where: id ? { id } : { userId: req.user.id } });
    if (!emp || (emp.userId !== req.user.id && !employeeInScope(req.user, emp))) return res.json({ split: null });
    const halfDay = req.query.halfDay ? String(req.query.halfDay) : null;
    let days = 0.5;
    if (!halfDay) {
      const counted = (await require('../utils/leaveDays').countFor(from, to)).countedDays; // eslint-disable-line global-require
      days = Number(req.query.days) > 0 ? Math.min(Number(req.query.days), counted) : counted;
    }
    const plan = await leaveSplit.plan({ employee: emp, type: req.query.type ? String(req.query.type) : null, fromDate: from, toDate: halfDay ? from : to, days, halfDay });
    if (!plan) return res.json({ split: null });
    const chain = await workflow.resolveChain(emp);
    const u = emp.userId ? await prisma.user.findUnique({ where: { id: emp.userId }, select: { role: true, hrmsRole: true } }) : null;
    const role = u ? (u.hrmsRole && u.hrmsRole !== 'NONE' ? u.hrmsRole : u.role) : null;
    // Nobody approves down the chain: HR's own leave has no HR step, and a Manager's has neither, so the rule is not applied to it.
    const high = ['MANAGER', 'ASSISTANT_MANAGER', 'SUPER_ADMIN'].includes(role);
    const lead = high ? null : (chain.TL || chain.STL);
    const hr = high || role === 'HR' ? null : chain.HR;
    if (!lead && !hr) return res.json({ split: null });
    return res.json({ split: { ...plan, leadName: lead ? lead.name : null, hrName: hr ? hr.name : null } });
  } catch (e) { console.error('[leave] split preview failed', e.message); return res.json({ split: null }); }
});

// Add: { name, date, toDate?, type?, optional?, repeatYearly? }
router.post('/holidays', requirePerm(null, 'hrms', 'Leave & Holidays', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const date = String(b.date || '').trim();
    const toDate = b.toDate ? String(b.toDate).trim() : date;
    if (!name) return res.status(400).json({ error: 'Holiday name is required.' });
    if (name.length > 120) return res.status(400).json({ error: 'Holiday name is too long (120 characters at most).' });
    if (!validIso(date)) return res.status(400).json({ error: 'Date is required (YYYY-MM-DD).' });
    if (!validIso(toDate) || toDate < date) return res.status(400).json({ error: 'The To date must be on or after the From date.' });
    const span = Math.round((Date.parse(toDate) - Date.parse(date)) / 86400000) + 1;
    if (span > 31) return res.status(400).json({ error: 'A multi-day holiday can cover at most 31 days.' });
    const type = b.optional ? 'Optional' : holidayTypeOf(b.type, 'Festival');
    const choiceWith = type === 'Optional' && span === 1 ? String(b.choiceWithId || '') : '';
    if (choiceWith && !await prisma.holiday.findFirst({ where: { id: choiceWith, type: 'Optional' } })) return res.status(400).json({ error: 'Pick another optional holiday to choose with.' });
    const dates = Array.from({ length: span }, (_, i) => addDays(date, i));
    const wanted = dates.map((d) => ({ name, date: d, type }));
    if (b.repeatYearly) dates.forEach((d) => wanted.push({ name, date: nextYear(d), type, repeat: true }));
    // No duplicate date + name (case-insensitive).
    const existing = await prisma.holiday.findMany({ where: { date: { in: wanted.map((w) => w.date) } } });
    const clash = (w) => existing.some((h) => h.date === w.date && h.name.trim().toLowerCase() === name.toLowerCase());
    const firstClash = wanted.filter((w) => !w.repeat).find(clash);
    if (firstClash) return res.status(409).json({ error: `"${name}" is already on the calendar for ${firstClash.date}.` });
    const toCreate = wanted.filter((w) => !clash(w)); // next year's copy is skipped if it exists already
    const created = await prisma.$transaction(toCreate.map((w) => prisma.holiday.create({ data: { name: w.name, date: w.date, type: w.type } })));
    if (choiceWith) await OH.setPartner(created[0].id, choiceWith);
    await logAudit({
      userId: req.user.id, actorName: req.user.name, action: 'Holiday added', entity: 'Holiday', entityId: created[0].id,
      toValue: `${name} (${date}${toDate !== date ? ` to ${toDate}` : ''}, ${type}${b.repeatYearly ? ', repeats next year' : ''}) — ${created.length} row(s)`,
    });
    return res.status(201).json({ created, skipped: wanted.length - toCreate.length, ...created[0] });
  } catch (err) { return next(err); }
});

router.put('/holidays/:id', requirePerm(null, 'hrms', 'Leave & Holidays', 'edit'), async (req, res, next) => {
  try {
    const h = await prisma.holiday.findUnique({ where: { id: req.params.id } });
    if (!h) return res.status(404).json({ error: 'Holiday not found' });
    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name).trim() : h.name;
    const date = b.date !== undefined ? String(b.date).trim() : h.date;
    const type = b.optional ? 'Optional' : (b.type !== undefined ? holidayTypeOf(b.type, h.type) : h.type);
    if (!name) return res.status(400).json({ error: 'Holiday name is required.' });
    if (!validIso(date)) return res.status(400).json({ error: 'Date is required (YYYY-MM-DD).' });
    const dup = await prisma.holiday.findFirst({ where: { date, id: { not: h.id } } });
    if (dup && dup.name.trim().toLowerCase() === name.toLowerCase()) return res.status(409).json({ error: `"${name}" is already on the calendar for ${date}.` });
    if (b.choiceWithId && type === 'Optional' && (String(b.choiceWithId) === h.id || !await prisma.holiday.findFirst({ where: { id: String(b.choiceWithId), type: 'Optional' } }))) {
      return res.status(400).json({ error: 'Pick another optional holiday to choose with.' });
    }
    const updated = await prisma.holiday.update({ where: { id: h.id }, data: { name, date, type } });
    if (type !== 'Optional') { await OH.dropFromChoice(h); if (h.choiceGroup) updated.choiceGroup = null; }
    else if (b.choiceWithId !== undefined) await OH.setPartner(h.id, String(b.choiceWithId || ''));
    await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Holiday updated', entity: 'Holiday', entityId: h.id, fromValue: `${h.name} (${h.date}, ${h.type})`, toValue: `${name} (${date}, ${type})` });
    return res.json(updated);
  } catch (err) { return next(err); }
});

router.delete('/holidays/:id', require('../utils/internalHr').blockRoute('delete'), requirePerm(null, 'hrms', 'Leave & Holidays', 'edit'), async (req, res) => {
  const holiday = await prisma.holiday.findUnique({ where: { id: req.params.id } });
  if (!holiday) return res.status(404).json({ error: 'Holiday not found' });
  await OH.dropFromChoice(holiday);
  await prisma.holiday.delete({ where: { id: req.params.id } });
  await logAudit({ userId: req.user.id, actorName: req.user.name, action: 'Holiday removed', entity: 'Holiday', entityId: req.params.id, fromValue: `${holiday.name} (${holiday.date})` });
  res.json({ ok: true });
});

module.exports = router;


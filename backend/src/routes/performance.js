const express = require('express');
const prisma = require('../db');
const { requireAuth, requirePerm, can } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { employeeRecordWhere, employeeInScope, OUT_OF_SCOPE, employeeWhere } = require('../utils/scope');
const { formatOf, sendTable } = require('../utils/exportKit');
const { NOT_SYSTEM_EMPLOYEE } = require('../utils/systemAccounts');
const chain = require('../utils/chainRoute');

// §13 — A RECOMMENDATION IS NOT AN AWARD.
//
// `recommendation` on the row is the reviewer's opinion, computed from the
// score. It used to be the whole story: a TL typed a review and the employee
// was Recommended, full stop. The spec says a recommendation CLIMBS:
//
//   TL recommends → STL → Assistant Manager → Manager → HR → Super Admin
//
// so `approvalStatus` is now whether the ladder AGREED. The two words stay
// different on purpose — "Recommended" is what the TL thinks, "Approved" is
// what the company has decided.
//
// THE APPLICANT IS THE REVIEWER, NOT THE SUBJECT. A TL recommending one of
// their team is the one raising the request, so the chain starts above the
// TL — and the TL cannot approve their own recommendation. The LADDER is
// still resolved from the SUBJECT employee, because it is their department
// and their reporting line the request travels up.
const WF_REWARD = 'reward';

const router = express.Router();
router.use(requireAuth);


router.get('/', async (req, res) => {
  // Scope, OR being named on the recommendation's own chain.
  const scoped = employeeRecordWhere(req.user);
  const onMyChain = await chain.participantIds(WF_REWARD, req.user.id);
  const where = Object.keys(scoped).length
    ? { OR: onMyChain.length ? [scoped, { id: { in: onMyChain } }] : [scoped] }
    : {};
  if (req.query.employeeId) where.employeeId = req.query.employeeId;
  const reviews = await prisma.performanceReview.findMany({ where, include: { employee: true }, orderBy: { createdAt: 'desc' } });
  res.json(await chain.decorate(WF_REWARD, reviews));
});

// CALCULATED PERFORMANCE (founder 2026-12-15): each person's attendance and monthly target for a month so far, and the score worked out
// from them (utils/performanceScore.js). Read only, same people as the reviews above: a person sees themselves, a lead their department,
// HR and Super Admin everyone. GET /performance/calculated?month=YYYY-MM[&format=xlsx|csv]
const CALC_CACHE = new Map();
router.get('/calculated', async (req, res) => {
  try {
    const D = require('../utils/attendanceDays'); // eslint-disable-line global-require
    const SCORE = require('../utils/performanceScore'); // eslint-disable-line global-require
    const thisMonth = D.localDate().slice(0, 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month || '')) ? String(req.query.month) : thisMonth;
    const scoped = employeeWhere(req.user);
    const employees = await prisma.employee.findMany({
      where: { AND: [scoped, NOT_SYSTEM_EMPLOYEE] },
      include: { user: { select: { status: true } } },
      orderBy: { employeeCode: 'asc' },
    });
    const cfg = (await prisma.hrConfig.findFirst()) || (await prisma.hrConfig.create({ data: {} }));
    const { carryPlanFor } = require('./recruiterJoinings'); // eslint-disable-line global-require
    // Working out a month reads every person's days, so the answer is kept for a minute (Month change or a re-open does not redo it).
    const cacheKey = `${month}|${employees.map((e) => e.id).join(',')}`;
    const kept = CALC_CACHE.get(cacheKey);
    let rows;
    if (kept && Date.now() - kept.at < 60000) rows = kept.rows;
    else {
      rows = await SCORE.calculate(prisma, { month, employees, cfg, carryPlanFor });
      if (CALC_CACHE.size > 30) CALC_CACHE.clear();
      CALC_CACHE.set(cacheKey, { at: Date.now(), rows });
    }
    const format = req.query.format ? formatOf(req.query) : null;
    if (req.query.format && !format) return res.status(400).json({ error: 'Pick xlsx, csv or pdf.' });
    if (format) {
      // The same rule as every other export: without the export permission a person can download only their own row.
      let list = rows;
      if (!(await can(req.user, null, 'hrms', 'Performance & Development', 'export'))) {
        if (!req.user.employeeId) return res.status(403).json({ error: 'Export is not included in your role’s permissions.' });
        list = rows.filter((r) => r.employee.id === req.user.employeeId);
      }
      return sendTable(req, res, {
        format,
        name: `performance-calculated-${month}`,
        title: `Calculated performance, ${month} so far`,
        headers: ['Employee ID', 'Name', 'Department', 'Employee status', 'Working days', 'Paid days', 'Attendance %', 'Joinings', 'Monthly target', 'Target %', 'Score', 'Band', 'How it was worked out'],
        rows: list.map((r) => [
          r.employee.employeeCode, r.employee.name, r.employee.department, r.employee.employmentStatus, r.attendance.workingDays, r.attendance.paidDays,
          r.attendance.pct, r.target ? r.target.joinings : '', r.target ? r.target.target : '', r.target ? r.target.pct : '', r.score, r.band, r.basis,
        ]),
        sheet: 'Calculated performance',
        entity: 'Performance',
        what: 'Calculated performance',
        scope: Object.keys(scoped).length ? 'own scope' : 'all employees',
        period: { from: `${month}-01`, to: D.monthRange(month).to },
        screen: 'Performance & Development > Reports',
      });
    }
    return res.json({ month, current: month === thisMonth, weights: SCORE.WEIGHTS, rows });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[performance calculated]', e);
    return res.status(500).json({ error: 'Could not work out the performance scores. Please try again.' });
  }
});

router.post('/', requirePerm(null, 'hrms', 'Performance & Development', 'create'), async (req, res) => {
  const { employeeId, period, score, notes } = req.body;
  if (!employeeId || !period || score == null) return res.status(400).json({ error: 'employeeId, period and score are required' });
  const target = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!target) return res.status(404).json({ error: 'Employee not found' });
  if (!employeeInScope(req.user, target)) return res.status(403).json(OUT_OF_SCOPE);
  const band = score >= 75 ? 'High' : score >= 50 ? 'Medium' : 'Low';
  const recommendation = score >= 60 ? 'Recommended' : 'Not Recommended';
  // The reviewer is the applicant. Their own employee row is what names
  // their rung on the ladder, which is how a TL's recommendation starts at
  // the STL rather than at themselves.
  const reviewer = await prisma.employee.findUnique({ where: { userId: req.user.id } });
  const review = await prisma.performanceReview.create({
    data: {
      employeeId, period, score: Number(score), band, recommendation, notes,
      raisedById: req.user.id,
      approvalStatus: 'Pending',
    },
  });
  // The chain travels up the SUBJECT's reporting line, raised by the REVIEWER.
  const started = await chain.raise(WF_REWARD, {
    recordId: review.id,
    employee: target,
    applicantUserId: req.user.id,
    applicantName: reviewer ? reviewer.name : req.user.name,
  });
  // NOBODY ABOVE THE REVIEWER TO ASK — a Super Admin writing a review, or a
  // department with no ladder configured. It stands as written, exactly as
  // every review did before this shipped.
  if (!started.pending) {
    await prisma.performanceReview.update({ where: { id: review.id }, data: { approvalStatus: 'Approved' } });
    review.approvalStatus = 'Approved';
  }
  await logAudit({ userId: req.user.id, action: 'Performance review recorded', entity: 'PerformanceReview', entityId: review.id });
  res.status(201).json({ ...review, workflow: started.summary });
});

// One rung of the ladder deciding on a recommendation. Same shape as every
// other chained decision: act, and only the LAST rung writes the outcome.
router.patch('/:id/decision', requirePerm(null, 'hrms', 'Performance & Development', 'approve'), async (req, res) => {
  const { status, reason } = req.body; // Approved | Rejected
  if (!['Approved', 'Rejected'].includes(status)) return res.status(400).json({ error: 'status must be Approved or Rejected' });
  const existing = await prisma.performanceReview.findUnique({ where: { id: req.params.id }, include: { employee: true } });
  if (!existing) return res.status(404).json({ error: 'Review not found' });
  if (existing.approvalStatus !== 'Pending') return res.status(409).json({ error: `This recommendation was already ${existing.approvalStatus.toLowerCase()}.` });
  if (!await chain.mayTouch(WF_REWARD, existing.id, req.user, existing.employee)) {
    return res.status(403).json(chain.OUT_OF_SCOPE);
  }

  await chain.ensure(WF_REWARD, { recordId: existing.id, employee: existing.employee, open: true });
  const step = await chain.decide(WF_REWARD, existing.id, req.user, { decision: status, note: reason });
  if (step.error) return res.status(step.error.status).json(step.error.body);

  if (step.chained) {
    await logAudit({
      userId: req.user.id,
      action: `Recommendation ${status.toLowerCase()} at ${step.result.level}`,
      entity: 'PerformanceReview',
      entityId: existing.id,
      fromValue: step.result.level,
      toValue: step.result.nextLevel || step.result.outcome,
    });
    // STILL CLIMBING — the recommendation stays Pending and nothing is
    // awarded. Only the top of the ladder turns it into an approval.
    if (!step.result.complete) return res.json({ ...existing, workflow: step.view });
  }

  const updated = await prisma.performanceReview.update({
    where: { id: existing.id },
    data: { approvalStatus: status === 'Rejected' ? 'Rejected' : 'Approved' },
  });
  res.json({ ...updated, workflow: step.view || null });
});

module.exports = router;

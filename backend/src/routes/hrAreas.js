// ---------------------------------------------------------------------------
// HR budget, internal moves and diversity, contract workers, remote and field work (HR gap areas 8-11, 2026-12-04). Each screen sits
// inside an existing module. Who may do what is decided in the utils files; employee-facing parts are switched off until turned on.
//   /api/hr-budget           utils/hrBudget.js          (Payroll & Compensation)
//   /api/mobility            utils/mobility.js          (Announcements, Help Desk, HR audit checks)
//   /api/contract-workforce  utils/contractWorkforce.js (HR audit checks)
//   /api/remote-work         utils/remoteWork.js        (Attendance & Time)
//   /api/pay-benefits        utils/payBenefits.js       (Payroll & Compensation; areas 12-13, 2026-12-05)
//   /api/exit-follow-up      utils/exitFollowUp.js      (Employee Services > Resignation)
//   /api/payroll-cutoff      utils/cutoffChecks.js      (Payroll & Compensation; areas 14-15)
//   /api/hr-summary          utils/hrSummary.js         (HRMS Dashboard)
//   /api/hr-controls         utils/everydayControls.js, promotions.js, shiftRequests.js (inside existing screens; area 16)
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { hrmsGlobal } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const B = require('../utils/hrBudget');
const M = require('../utils/mobility');
const C = require('../utils/contractWorkforce');
const R = require('../utils/remoteWork');
const P = require('../utils/payBenefits');
const X = require('../utils/exitFollowUp');
const Q = require('../utils/cutoffChecks');
const S = require('../utils/hrSummary');
const E = require('../utils/everydayControls');
const PR = require('../utils/promotions');
const SH = require('../utils/shiftRequests');
const { can, requirePerm } = require('../middleware/auth');

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (res.headersSent) return undefined;
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
async function sendTable(req, res, entity, t) {
  if (!t) return { error: 'There is no such list.', status: 404 };
  if (t.error) return t;
  const format = String(req.query.format || 'xlsx').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) return { error: 'format must be csv or xlsx.' };
  await logAudit({ userId: req.user.id, action: `${t.name} exported (${format})`, entity, entityId: 'export', toValue: `${t.rows.length} rows` });
  const name = t.name.replace(/[^A-Za-z0-9 ._-]+/g, '').slice(0, 80) || 'Export';
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(`﻿${toCsv(t.headers, t.rows)}`);
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  return res.send(toXlsx(t.headers, t.rows, name.slice(0, 30)));
}
const router = () => { const r = express.Router(); r.use(requireAuth); return r; };

const budget = router();
budget.get('/overview', run((req) => B.overview(req.user, { year: req.query.year })));
budget.get('/attrition-cost', run((req) => B.attritionCost(req.user)));
budget.get('/large-claims', run((req) => B.largeClaims(req.user)));
budget.put('/settings', run((req) => B.saveSettings(req.user, req.body)));
budget.post('/lines', run((req) => B.saveLine(req.user, null, req.body || {})));
budget.put('/lines/:id', run((req) => B.saveLine(req.user, req.params.id, req.body || {})));
budget.delete('/lines/:id', run((req) => B.removeLine(req.user, req.params.id)));
budget.post('/approve', run((req) => B.approve(req.user, req.body)));
budget.post('/spend', run((req) => B.saveSpend(req.user, null, req.body || {})));
budget.put('/spend/:id', run((req) => B.saveSpend(req.user, req.params.id, req.body || {})));
budget.delete('/spend/:id', run((req) => B.removeSpend(req.user, req.params.id)));
budget.get('/export', run(async (req, res) => sendTable(req, res, 'HrBudget', await B.table(req.user, { year: req.query.year, what: req.query.what }))));

const mobility = router();
mobility.get('/context', run((req) => M.context(req.user)));
mobility.put('/settings', run((req) => M.saveSettings(req.user, req.body)));
mobility.get('/openings', run((req) => M.openings(req.user)));
mobility.post('/openings', run((req) => M.saveJob(req.user, null, req.body || {})));
mobility.put('/openings/:id', run((req) => M.saveJob(req.user, req.params.id, req.body || {})));
mobility.post('/openings/:id/apply', run((req) => M.apply(req.user, req.params.id, req.body)));
mobility.post('/openings/:id/withdraw', run((req) => M.withdraw(req.user, req.params.id)));
mobility.put('/applications/:id', run((req) => M.decide(req.user, req.params.id, req.body)));
mobility.get('/accommodations', run((req) => M.accommodations(req.user)));
mobility.post('/accommodations', run((req) => M.askAccommodation(req.user, req.body)));
mobility.put('/accommodations/:id', run((req) => M.answerAccommodation(req.user, req.params.id, req.body)));
mobility.get('/report', run((req) => M.report(req.user, { months: req.query.months })));

const contract = router();
contract.use((req, res, next) => (hrmsGlobal(req.user) ? next() : res.status(403).json({ error: 'The contract worker register is for HR and Admin.' })));
contract.get('/overview', run(() => C.overview()));
contract.put('/settings', run((req) => C.saveSettings(req.user, req.body)));
contract.get('/export', run(async (req, res) => sendTable(req, res, 'Contractor', await C.table(String(req.query.what || '')))));
contract.post('/:kind', run((req) => C.save(req.user, req.params.kind, null, req.body || {})));
contract.put('/:kind/:id', run((req) => C.save(req.user, req.params.kind, req.params.id, req.body || {})));
contract.delete('/:kind/:id', run((req) => C.remove(req.user, req.params.kind, req.params.id)));

const remote = router();
remote.get('/context', run((req) => R.context(req.user)));
remote.put('/settings', run((req) => R.saveSettings(req.user, req.body)));
remote.get('/requests', run((req) => R.list(req.user, { scope: String(req.query.scope || 'mine') })));
remote.post('/requests', run((req) => R.ask(req.user, req.body)));
remote.put('/requests/:id', run((req) => R.decide(req.user, req.params.id, req.body)));
remote.post('/requests/:id/visits', run((req) => R.visit(req.user, req.params.id, req.body)));
remote.get('/reports', run((req) => R.reports(req.user)));
remote.get('/export', run(async (req, res) => sendTable(req, res, 'RemoteRequest', await R.table(req.user, String(req.query.what || 'register')))));

// Pay and benefits: managing it takes the same permission as editing salary structures. /mine is the person's own record only.
const payBenefits = router();
const managesPay = requirePerm(null, 'hrms', 'Payroll & Compensation', 'edit');
const hrOnly = (req, res, next) => (hrmsGlobal(req.user) ? next() : res.status(403).json({ error: 'Maternity records are for HR and Admin.' }));
payBenefits.get('/context', run(async (req) => P.context(req.user, { manage: await can(req.user, null, 'hrms', 'Payroll & Compensation', 'edit') })));
payBenefits.put('/settings', run((req) => P.saveSettings(req.user, req.body)));
payBenefits.get('/mine', run((req) => P.mine(req.user)));
payBenefits.post('/mine/benefits/:id/ask', run((req) => P.askToJoin(req.user, req.params.id, req.body)));
payBenefits.post('/mine/nominees', run((req) => P.saveMine(req.user, req.body)));
payBenefits.use(managesPay); // everything below is for whoever runs payroll
payBenefits.get('/benefits', run(() => P.benefits()));
payBenefits.post('/benefits', run((req) => P.saveBenefit(req.user, null, req.body || {})));
payBenefits.put('/benefits/:id', run((req) => P.saveBenefit(req.user, req.params.id, req.body || {})));
payBenefits.delete('/benefits/:id', run((req) => P.removeBenefit(req.user, req.params.id)));
payBenefits.post('/members', run((req) => P.saveMember(req.user, null, req.body || {})));
payBenefits.put('/members/:id', run((req) => P.saveMember(req.user, req.params.id, req.body || {})));
payBenefits.delete('/members/:id', run((req) => P.removeMember(req.user, req.params.id)));
payBenefits.post('/uses', run((req) => P.saveUse(req.user, null, req.body || {})));
payBenefits.put('/uses/:id', run((req) => P.saveUse(req.user, req.params.id, req.body || {})));
payBenefits.delete('/uses/:id', run((req) => P.removeUse(req.user, req.params.id)));
payBenefits.get('/nominations', run(() => P.nominations()));
payBenefits.post('/nominations/:employeeId', run((req) => P.saveNomineesFor(req.user, req.params.employeeId, req.body)));
payBenefits.get('/matrix', run(() => P.matrix()));
payBenefits.post('/bands', run((req) => P.saveBand(req.user, null, req.body || {})));
payBenefits.put('/bands/:id', run((req) => P.saveBand(req.user, req.params.id, req.body || {})));
payBenefits.delete('/bands/:id', run((req) => P.removeBand(req.user, req.params.id)));
payBenefits.get('/rounds', run(() => P.rounds()));
payBenefits.post('/rounds', run((req) => P.createRound(req.user, req.body)));
payBenefits.get('/rounds/:id', run((req) => P.round(req.params.id)));
payBenefits.delete('/rounds/:id', run((req) => P.removeRound(req.user, req.params.id)));
payBenefits.put('/rounds/:id/lines', run((req) => P.setLine(req.user, req.params.id, req.body)));
payBenefits.post('/rounds/:id/add-many', run((req) => P.addMany(req.user, req.params.id, req.body)));
payBenefits.delete('/rounds/:id/lines/:lineId', run((req) => P.removeLine(req.user, req.params.id, req.params.lineId)));
payBenefits.post('/rounds/:id/send', run((req) => P.sendRound(req.user, req.params.id)));
payBenefits.post('/rounds/:id/decide', run((req) => P.decideRound(req.user, req.params.id, req.body)));
payBenefits.get('/special', run(() => P.special()));
payBenefits.post('/special', run((req) => P.askSpecial(req.user, req.body)));
payBenefits.post('/special/:id/decide', run((req) => P.decideSpecial(req.user, req.params.id, req.body)));
payBenefits.post('/special/:id/entered', run((req) => P.markEntered(req.user, req.params.id)));
payBenefits.delete('/special/:id', run((req) => P.removeSpecial(req.user, req.params.id)));
payBenefits.get('/checks', run((req) => P.checks(req.user)));
payBenefits.post('/checks', run((req) => P.check(req.user, req.body)));
payBenefits.get('/maternity', hrOnly, run(() => P.maternity()));
payBenefits.post('/maternity', hrOnly, run((req) => P.saveMaternity(req.user, null, req.body || {})));
payBenefits.put('/maternity/:id', hrOnly, run((req) => P.saveMaternity(req.user, req.params.id, req.body || {})));
payBenefits.delete('/maternity/:id', hrOnly, run((req) => P.removeMaternity(req.user, req.params.id)));
payBenefits.get('/export', run(async (req, res) => sendTable(req, res, 'PayBenefits', await P.table(String(req.query.what || ''), { roundId: req.query.roundId }))));

const exitFollowUp = router();
exitFollowUp.get('/overview', run((req) => X.overview(req.user, { months: req.query.months })));
exitFollowUp.put('/:employeeId', run((req) => X.save(req.user, req.params.employeeId, req.body)));
exitFollowUp.get('/export', run(async (req, res) => sendTable(req, res, 'ExitFollowUp', await X.table(req.user, { months: req.query.months, what: req.query.what }))));

// Payroll cut-off checks: the same permission as editing salary structures; locking is the Super Admin's (decided in the utils).
const payrollCutoff = router();
payrollCutoff.use(managesPay);
payrollCutoff.get('/overview', run((req) => Q.overview(req.user, { month: req.query.month })));
payrollCutoff.post('/signoff', run((req) => Q.signoff(req.user, req.body)));
payrollCutoff.post('/salary-check/:id', run((req) => Q.checkSalary(req.user, req.params.id)));
payrollCutoff.post('/lock', run((req) => Q.lock(req.user, req.body)));
payrollCutoff.post('/unlock/:id', run((req) => Q.unlock(req.user, req.params.id)));
payrollCutoff.put('/settings', run((req) => Q.saveSettings(req.user, req.body)));
payrollCutoff.get('/export', run(async (req, res) => sendTable(req, res, 'PayrollCutoff', await Q.table(req.user, { month: req.query.month }))));

const hrSummary = router();
hrSummary.get('/', run((req) => S.pack(req.user, { month: req.query.month })));
hrSummary.put('/targets', run((req) => S.saveTargets(req.user, req.body)));
hrSummary.put('/note', run((req) => S.saveNote(req.user, req.body)));
hrSummary.get('/export', run(async (req, res) => sendTable(req, res, 'HrSummary', await S.table(req.user, { month: req.query.month, what: req.query.what }))));

// Everyday controls: who may do what is decided in the utils files.
const hrControls = router();
hrControls.get('/claim-rules', run(() => E.claimRules()));
hrControls.put('/claim-rules', run((req) => E.saveClaimRules(req.user, req.body)));
hrControls.get('/old-date-rules', run(async (req) => ({ ...(await E.oldRules()), canSet: req.user.role === 'SUPER_ADMIN' })));
hrControls.put('/old-date-rules', run((req) => E.saveOldRules(req.user, req.body)));
hrControls.get('/approval-pattern', run((req) => E.approvalPattern(req.user, { days: req.query.days })));
hrControls.get('/approval-pattern/export', run(async (req, res) => sendTable(req, res, 'ApprovalPattern', await E.patternTable(req.user, { days: req.query.days }))));
hrControls.get('/promotions', run((req) => PR.overview(req.user)));
hrControls.put('/promotions/rule', run((req) => PR.saveRule(req.user, req.body)));
hrControls.post('/promotions', run((req) => PR.propose(req.user, req.body)));
hrControls.post('/promotions/:id/decide', run((req) => PR.decide(req.user, req.params.id, req.body)));
hrControls.delete('/promotions/:id', run((req) => PR.remove(req.user, req.params.id)));
hrControls.get('/promotions/export', run(async (req, res) => sendTable(req, res, 'Promotion', await PR.table(req.user, { what: req.query.what }))));
hrControls.get('/shift/context', run((req) => SH.context(req.user)));
hrControls.put('/shift/settings', run((req) => SH.saveSettings(req.user, req.body)));
hrControls.get('/shift/requests', run((req) => SH.list(req.user)));
hrControls.post('/shift/requests', run((req) => SH.ask(req.user, req.body)));
hrControls.post('/shift/requests/:id/cancel', run((req) => SH.cancel(req.user, req.params.id)));
hrControls.post('/shift/requests/:id/decide', run((req) => SH.decide(req.user, req.params.id, req.body)));
hrControls.get('/shift/history/:employeeId', run((req) => SH.history(req.user, req.params.employeeId)));
hrControls.get('/shift/export', run(async (req, res) => sendTable(req, res, 'ShiftRequest', await SH.table(req.user))));

module.exports = { budget, mobility, contract, remote, payBenefits, exitFollowUp, payrollCutoff, hrSummary, hrControls };

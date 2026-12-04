// ---------------------------------------------------------------------------
// HR budget, internal moves and diversity, contract workers, remote and field work (HR gap areas 8-11, 2026-12-04). Each screen sits
// inside an existing module. Who may do what is decided in the utils files; employee-facing parts are switched off until turned on.
//   /api/hr-budget           utils/hrBudget.js          (Payroll & Compensation)
//   /api/mobility            utils/mobility.js          (Announcements, Help Desk, HR audit checks)
//   /api/contract-workforce  utils/contractWorkforce.js (HR audit checks)
//   /api/remote-work         utils/remoteWork.js        (Attendance & Time)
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

module.exports = { budget, mobility, contract, remote };

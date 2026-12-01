// ---------------------------------------------------------------------------
// GOALS, IMPROVEMENT PLANS, ONE-TO-ONES AND REVIEW CYCLES - the API behind the extra sections of Performance & Development
// (Monthly Targets and Reports tabs).
// Every rule about who may see or do something is in utils/goals.js (it works out the person once per request).
//
//   GET  /api/goals/context
//   GET  /api/goals/goals          POST /api/goals/goals          PATCH /api/goals/goals/:id      { action }
//   GET  /api/goals/plans          POST /api/goals/plans          PATCH /api/goals/plans/:id      { action }
//   GET  /api/goals/talks          POST /api/goals/talks          PATCH /api/goals/talks/:id      { action }
//   GET  /api/goals/cycles         POST /api/goals/cycles         PATCH /api/goals/cycles/:id     { status }
//   GET  /api/goals/cycles/:id     PATCH /api/goals/cycles/:id/people/:employeeId                 { action }
//   GET  /api/goals/appeals        POST /api/goals/appeals        PATCH /api/goals/appeals/:id    { status }
//   GET  /api/goals/kpis           POST /api/goals/kpis           PATCH /api/goals/kpis/:id       POST /api/goals/kpis/starter
//   GET  /api/goals/calibrations   POST /api/goals/calibrations
//   GET  /api/goals/reports/:key   (?format=xlsx|csv, audited)
//   PUT  /api/goals/settings       POST /api/goals/sweep
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const G = require('../utils/goals');

const router = express.Router();
router.use(requireAuth);
// the same door as the rest of Performance & Development
router.use(requirePerm(null, 'hrms', 'Performance & Development', 'view'));

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(await G.actor(req.user), req);
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
const query = (req, ...keys) => Object.fromEntries(keys.map((k) => [k, String(req.query[k] || '')]));

router.get('/context', run((a) => G.context(a)));
router.get('/goals', run((a, req) => G.listGoals(a, query(req, 'status', 'employeeId', 'q'))));
router.post('/goals', run((a, req) => G.createGoal(a, req.body)));
router.patch('/goals/:id', run((a, req) => G.updateGoal(a, req.params.id, req.body)));
router.get('/plans', run((a) => G.listPips(a)));
router.post('/plans', run((a, req) => G.createPip(a, req.body)));
router.patch('/plans/:id', run((a, req) => G.updatePip(a, req.params.id, req.body)));
router.get('/talks', run((a, req) => G.listNotes(a, query(req, 'kind', 'employeeId'))));
router.post('/talks', run((a, req) => G.createNote(a, req.body)));
router.patch('/talks/:id', run((a, req) => G.updateNote(a, req.params.id, req.body)));
router.get('/cycles', run((a) => G.listCycles(a)));
router.post('/cycles', run((a, req) => G.createCycle(a, req.body)));
router.get('/cycles/:id', run((a, req) => G.cycleDetail(a, req.params.id)));
router.patch('/cycles/:id', run((a, req) => G.setCycleStatus(a, req.params.id, req.body && req.body.status)));
router.patch('/cycles/:id/people/:employeeId', run((a, req) => G.updateEntry(a, req.params.id, req.params.employeeId, req.body)));
router.get('/appeals', run((a) => G.listAppeals(a)));
router.post('/appeals', run((a, req) => G.createAppeal(a, req.body)));
router.patch('/appeals/:id', run((a, req) => G.decideAppeal(a, req.params.id, req.body)));
router.get('/kpis', run((a, req) => G.listKpis(a, { all: req.query.all === '1' })));
router.post('/kpis/starter', run((a) => G.starterKpis(a)));
router.post('/kpis', run((a, req) => G.saveKpi(a, null, req.body)));
router.patch('/kpis/:id', run((a, req) => G.saveKpi(a, req.params.id, req.body)));
router.get('/calibrations', run((a) => G.listCalibrations(a)));
router.post('/calibrations', run((a, req) => G.addCalibration(a, req.body)));

router.get('/reports/:key', async (req, res, next) => {
  try {
    const a = await G.actor(req.user);
    const out = await G.report(a, req.params.key);
    if (out.error) return res.status(out.status || 400).json({ error: out.error });
    const format = String(req.query.format || '').toLowerCase();
    if (!format) return res.json(out);
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
    await logAudit({ userId: req.user.id, action: `Performance report downloaded (${format})`, entity: 'PerfReport', entityId: out.key, toValue: `${out.rows.length} rows` });
    const name = out.title.replace(/[^A-Za-z0-9 ._()-]+/g, '').slice(0, 90).trim() || 'Report';
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${format}"`);
    if (format === 'csv') { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); return res.send(`﻿${toCsv(out.columns, out.rows)}`); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsx(out.columns, out.rows, 'Report'));
  } catch (e) { return next(e); }
});

router.put('/settings', run((a, req) => G.saveSettings(a, req.body)));
router.post('/sweep', run(async (a) => (a.hr ? G.sweep({ force: true }) : { error: 'Only HR and Admin can do this.', status: 403 })));

module.exports = router;

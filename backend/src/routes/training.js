// ---------------------------------------------------------------------------
// TRAINING NEEDS, MANDATORY TRAINING, SESSIONS, SKILL MATRIX, DEVELOPMENT PLANS AND TRAINING COSTS - the API behind the extra sections of
// Performance & Development > LMS. Who may see or do what is worked out in utils/training.js (it uses the person asking, once per request).
//
//   GET  /api/training/context
//   GET  /api/training/settings            PUT /api/training/settings            POST /api/training/sweep
//   GET  /api/training/requests?status=&q= POST /api/training/requests           PATCH /api/training/requests/:id   { action }
//   GET  /api/training/mandatory?itemId=&status=&q=   POST /api/training/mandatory   PUT .../mandatory/:id   POST .../mandatory/starter   POST .../mandatory/:id/mark
//   GET  /api/training/sessions?when=upcoming|past|all&q=   POST /api/training/sessions   PATCH /api/training/sessions/:id   { action }
//   GET  /api/training/skills?department=&q=   POST /api/training/skills   PUT .../skills/:id   POST .../skills/starter   POST .../skills/rate
//   GET  /api/training/plans?q=            POST /api/training/plans              PATCH /api/training/plans/:id      { action }
//   GET  /api/training/costs?year=         POST /api/training/costs              DELETE /api/training/costs/:id     (HR)
//   GET  /api/training/results                                                   (HR)
//   GET  /api/training/export/:key?format=xlsx|csv     key: requests | mandatory | sessions | attendance | skills | costs   (audited)
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const T = require('../utils/training');

const router = express.Router();
router.use(requireAuth);
// the same door as the rest of Performance & Development
router.use(requirePerm(null, 'hrms', 'Performance & Development', 'view'));

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(await T.actor(req.user), req);
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
const q = (req, ...keys) => Object.fromEntries(keys.map((k) => [k, String(req.query[k] || '')]));

router.get('/context', run((a) => T.context(a)));
router.get('/settings', run(() => T.getSettings().then((settings) => ({ settings }))));
router.put('/settings', run((a, req) => T.saveSettings(a, req.body)));
router.post('/sweep', run(async (a) => (a.hr ? T.sweep({ force: true }) : { error: 'Only HR and Admin can do this.', status: 403 })));

router.get('/requests', run((a, req) => T.listRequests(a, q(req, 'status', 'q'))));
router.post('/requests', run((a, req) => T.createRequest(a, req.body)));
router.patch('/requests/:id', run((a, req) => T.updateRequest(a, req.params.id, req.body)));

router.get('/mandatory', run((a, req) => T.mandatoryView(a, q(req, 'itemId', 'status', 'q'))));
router.post('/mandatory/starter', run((a) => T.starterMandatory(a)));
router.post('/mandatory', run((a, req) => T.saveMandatory(a, null, req.body)));
router.put('/mandatory/:id', run((a, req) => T.saveMandatory(a, req.params.id, req.body)));
router.post('/mandatory/:id/mark', run((a, req) => T.markMandatory(a, req.params.id, req.body)));

router.get('/sessions', run((a, req) => T.listSessions(a, q(req, 'when', 'q'))));
router.post('/sessions', run((a, req) => T.createSession(a, req.body)));
router.patch('/sessions/:id', run((a, req) => T.updateSession(a, req.params.id, req.body)));

router.get('/skills', run((a, req) => T.skillMatrix(a, q(req, 'department', 'q'))));
router.post('/skills/starter', run((a) => T.starterSkills(a)));
router.post('/skills/rate', run((a, req) => T.rateSkill(a, req.body)));
router.post('/skills', run((a, req) => T.saveSkill(a, null, req.body)));
router.put('/skills/:id', run((a, req) => T.saveSkill(a, req.params.id, req.body)));

router.get('/plans', run((a, req) => T.listPlans(a, q(req, 'q'))));
router.post('/plans', run((a, req) => T.createPlan(a, req.body)));
router.patch('/plans/:id', run((a, req) => T.updatePlan(a, req.params.id, req.body)));

router.get('/costs', run((a, req) => T.costs(a, q(req, 'year'))));
router.post('/costs', run((a, req) => T.saveCost(a, req.body)));
router.delete('/costs/:id', run((a, req) => T.removeCost(a, req.params.id)));
router.get('/results', run((a) => T.results(a)));

router.get('/export/:key', async (req, res, next) => {
  try {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
    const a = await T.actor(req.user);
    if (req.params.key === 'costs' && !a.hr) return res.status(403).json({ error: 'Only HR and Admin can do this.' });
    const out = await T.exportRows(a, req.params.key);
    if (!out) return res.status(404).json({ error: 'There is no such list.' });
    await logAudit({ userId: req.user.id, action: `Training list downloaded (${format})`, entity: 'Training', entityId: req.params.key, toValue: `${out.rows.length} rows` });
    const name = out.title.replace(/[^A-Za-z0-9 ._()-]+/g, '').slice(0, 90).trim() || 'Training';
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${format}"`);
    if (format === 'csv') { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); return res.send(`﻿${toCsv(out.columns, out.rows)}`); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsx(out.columns, out.rows, 'Training'));
  } catch (e) { return next(e); }
});

module.exports = router;

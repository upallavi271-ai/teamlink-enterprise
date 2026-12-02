// ---------------------------------------------------------------------------
// COMPLIANCE CALENDAR, STATUTORY RECORDS, SELF-AUDITS, AUDIT FINDINGS AND THE GRATUITY REGISTER - the API behind the extra sections of
// Administration > HR audit checks. The rules are in utils/compliance.js. Reading: whoever may open the HR audit checks (hrmsGlobal).
// Changing: HR, Admin and Super Admin only.
//
//   GET  /api/compliance/overview
//   GET  /api/compliance/settings          PUT  /api/compliance/settings          POST /api/compliance/sweep
//   GET  /api/compliance/calendar?bucket=attention|overdue|next30|all|done&q=
//   GET  /api/compliance/items             POST /api/compliance/items             PUT /api/compliance/items/:id    POST /api/compliance/items/starter
//   POST /api/compliance/items/:id/done    DELETE /api/compliance/items/:id/done/:periodKey
//   GET  /api/compliance/people?q=         owners and escalation people
//   GET  /api/compliance/records?kind=&status=&period=12m&q=     POST /api/compliance/records    PUT /api/compliance/records/:id    POST .../records/:id/close
//   GET  /api/compliance/audits            POST /api/compliance/audits            PUT /api/compliance/audits/:id    POST /api/compliance/audits/starter
//   POST /api/compliance/audits/:id/run
//   GET  /api/compliance/findings?status=&q=   POST /api/compliance/findings      POST /api/compliance/findings/:id/action
//   GET  /api/compliance/gratuity
//   GET  /api/compliance/export/:key?format=xlsx|csv     key: calendar | records | findings | gratuity   (audited)
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const C = require('../utils/compliance');

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => (C.actor(req.user).read ? next() : res.status(403).json({ error: 'The compliance pages are for HR and Admin only.' })));

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(C.actor(req.user), req);
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
const q = (req, ...keys) => Object.fromEntries(keys.map((k) => [k, String(req.query[k] || '')]));

router.get('/overview', run((a) => C.overview(a)));
router.get('/settings', run(() => C.getSettings().then((settings) => ({ settings }))));
router.put('/settings', run((a, req) => C.saveSettings(a, req.body)));
router.post('/sweep', run(async (a) => (a.write ? C.sweep({ force: true }) : { error: 'Only HR and Admin can change this.', status: 403 })));
router.get('/calendar', run((a, req) => C.calendar(a, q(req, 'bucket', 'q'))));
router.get('/people', run((a, req) => C.peopleFind(req.query.q).then((rows) => ({ rows }))));
router.get('/items', run(() => C.listItems()));
router.post('/items/starter', run((a) => C.starterItems(a)));
router.post('/items', run((a, req) => C.createItem(a, req.body)));
router.put('/items/:id', run((a, req) => C.updateItem(a, req.params.id, req.body)));
router.post('/items/:id/done', run((a, req) => C.markDone(a, req.params.id, req.body)));
router.delete('/items/:id/done/:periodKey', run((a, req) => C.undoDone(a, req.params.id, req.params.periodKey)));
router.get('/records', run((a, req) => C.listRecords(a, q(req, 'kind', 'status', 'q', 'period'))));
router.post('/records', run((a, req) => C.saveRecord(a, null, req.body)));
router.put('/records/:id', run((a, req) => C.saveRecord(a, req.params.id, req.body)));
router.post('/records/:id/close', run((a, req) => C.closeRecord(a, req.params.id, req.body)));
router.get('/audits', run((a) => C.listAudits(a)));
router.post('/audits/starter', run((a) => C.starterAudits(a)));
router.post('/audits', run((a, req) => C.saveAudit(a, null, req.body)));
router.put('/audits/:id', run((a, req) => C.saveAudit(a, req.params.id, req.body)));
router.post('/audits/:id/run', run((a, req) => C.runAudit(a, req.params.id, req.body)));
router.get('/findings', run((a, req) => C.listFindings(a, q(req, 'status', 'q'))));
router.post('/findings', run((a, req) => C.createFinding(a, req.body)));
router.post('/findings/:id/action', run((a, req) => C.actOnFinding(a, req.params.id, req.body)));
router.get('/gratuity', run((a) => C.gratuity(a)));

router.get('/export/:key', async (req, res, next) => {
  try {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
    const out = await C.exportRows(C.actor(req.user), req.params.key);
    if (!out) return res.status(404).json({ error: 'There is no such list.' });
    await logAudit({ userId: req.user.id, action: `Compliance list downloaded (${format})`, entity: 'Compliance', entityId: req.params.key, toValue: `${out.rows.length} rows` });
    const name = out.title.replace(/[^A-Za-z0-9 ._()-]+/g, '').slice(0, 90).trim() || 'Compliance';
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${format}"`);
    if (format === 'csv') { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); return res.send(`﻿${toCsv(out.columns, out.rows)}`); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsx(out.columns, out.rows, 'Compliance'));
  } catch (e) { return next(e); }
});

module.exports = router;

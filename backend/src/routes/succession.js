// ---------------------------------------------------------------------------
// SUCCESSION PLANNING - the API behind the "Succession" view of the Organization Chart page. CONFIDENTIAL: whoever may open the chart AND is
// the Super Admin, Admin or HR; everybody else is refused (utils/succession.js decides, once per request).
//
//   GET  /api/succession/context                    PUT /api/succession/settings         POST /api/succession/sweep
//   GET  /api/succession/people?q=
//   GET  /api/succession/roles?q=&filter=gaps|leaving|review|nobackup|retired&department=     POST /api/succession/roles    PUT .../roles/:id    POST .../roles/:id/review
//   POST /api/succession/roles/:id/successors       PUT /api/succession/successors/:id   DELETE /api/succession/successors/:id
//   GET  /api/succession/potential?q=               POST /api/succession/potential       DELETE /api/succession/potential/:employeeId
//   GET  /api/succession/programs                   POST /api/succession/programs        PUT .../programs/:id    PATCH .../programs/:id   { action }
//   GET  /api/succession/fills                      POST /api/succession/fills
//   GET  /api/succession/effectiveness              GET  /api/succession/pipeline
//   GET  /api/succession/export/:key?format=xlsx|csv     key: matrix | plan | pipeline | potential | programs   (audited)
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const S = require('../utils/succession');

const router = express.Router();
router.use(requireAuth);
// the same door as the Organization Chart page itself ...
router.use(requirePerm(null, 'administration', 'Organization Structure', 'view'));

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(await S.actor(req.user), req);
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
const q = (req, ...keys) => Object.fromEntries(keys.map((k) => [k, String(req.query[k] || '')]));

router.get('/context', run((a) => S.context(a)));
router.put('/settings', run((a, req) => S.saveSettings(a, req.body)));
router.post('/sweep', run(async (a) => (a.hr ? S.sweep({ force: true }) : { error: 'Succession plans are for the Super Admin, Admin and HR only.', status: 403 })));
router.get('/people', run((a, req) => S.peopleFind(a, req.query.q)));

router.get('/roles', run((a, req) => S.listRoles(a, q(req, 'q', 'filter', 'department'))));
router.post('/roles', run((a, req) => S.createRole(a, req.body)));
router.put('/roles/:id', run((a, req) => S.updateRole(a, req.params.id, req.body)));
router.post('/roles/:id/review', run((a, req) => S.reviewRole(a, req.params.id, req.body)));
router.post('/roles/:id/successors', run((a, req) => S.addSuccessor(a, req.params.id, req.body)));
router.put('/successors/:id', run((a, req) => S.updateSuccessor(a, req.params.id, req.body)));
router.delete('/successors/:id', run((a, req) => S.removeSuccessor(a, req.params.id)));

router.get('/potential', run((a, req) => S.potentialView(a, q(req, 'q'))));
router.post('/potential', run((a, req) => S.ratePotential(a, req.body)));
router.delete('/potential/:employeeId', run((a, req) => S.removePotential(a, req.params.employeeId)));

router.get('/programs', run((a) => S.listPrograms(a)));
router.post('/programs', run((a, req) => S.saveProgram(a, null, req.body)));
router.put('/programs/:id', run((a, req) => S.saveProgram(a, req.params.id, req.body)));
router.patch('/programs/:id', run((a, req) => S.actOnProgram(a, req.params.id, req.body)));

router.get('/fills', run((a) => S.listFills(a)));
router.post('/fills', run((a, req) => S.addFill(a, req.body)));
router.get('/effectiveness', run((a) => S.effectiveness(a)));
router.get('/pipeline', run((a) => S.pipeline(a)));

router.get('/export/:key', async (req, res, next) => {
  try {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
    const a = await S.actor(req.user);
    if (!a.hr) return res.status(403).json({ error: 'Succession plans are for the Super Admin, Admin and HR only.' });
    const out = await S.exportRows(a, req.params.key);
    if (!out) return res.status(404).json({ error: 'There is no such list.' });
    await logAudit({ userId: req.user.id, action: `Succession list downloaded (${format})`, entity: 'Succession', entityId: req.params.key, toValue: `${out.rows.length} rows` });
    const name = out.title.replace(/[^A-Za-z0-9 ._()-]+/g, '').slice(0, 90).trim() || 'Succession';
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${format}"`);
    if (format === 'csv') { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); return res.send(`﻿${toCsv(out.columns, out.rows)}`); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsx(out.columns, out.rows, 'Succession'));
  } catch (e) { return next(e); }
});

module.exports = router;

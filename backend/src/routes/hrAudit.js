// ---------------------------------------------------------------------------
// HR AUDIT CHECKS (founder 2026-11-24). READ-ONLY: it lists what looks wrong in data the app already keeps; it changes nothing.
//
//   GET /api/hr-audit/summary[?refresh=1]       the headline HR numbers + every check with its count
//   GET /api/hr-audit/checks/:key               the rows of one check          { check, columns, rows }
//   GET /api/hr-audit/checks/:key?format=csv    the same as a CSV file    (audited)
//   GET /api/hr-audit/checks/:key?format=xlsx   the same as an Excel file (audited)
//
// WHO: HR and Admin with company-wide scope (utils/scope.js hrmsGlobal). Anyone else gets 403: the lists name people across all teams
// and include pay and access facts. Logic and the 19 checks live in utils/hrAuditChecks.js.
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { hrmsGlobal } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const checks = require('../utils/hrAuditChecks');
const notes = require('../utils/hrAuditNotes');
const attrition = require('../utils/attrition');
const attachments = require('../utils/attachments');

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => {
  if (hrmsGlobal(req.user)) return next();
  return res.status(403).json({ error: 'The HR audit checks are for HR and Admin only.' });
});

router.get('/summary', async (req, res, next) => {
  try {
    res.json(await checks.summary({ refresh: req.query.refresh === '1' }));
  } catch (e) { next(e); }
});

router.get('/checks/:key', async (req, res, next) => {
  try {
    const out = await checks.detail(req.params.key);
    if (!out) return res.status(404).json({ error: 'There is no such check.' });
    const format = String(req.query.format || 'json').toLowerCase();
    if (format === 'json') return res.json(out);
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be json, csv or xlsx.' });
    const headers = out.columns;
    const rows = out.rows.map((r) => [r.name, r.code, r.department, r.designation, r.detail]);
    await logAudit({ userId: req.user.id, action: `HR audit check exported (${format})`, entity: 'HrAudit', entityId: out.check.key, toValue: `${rows.length} rows` });
    const base = `HR audit - ${out.check.title}`.replace(/[^A-Za-z0-9 ._-]+/g, '').slice(0, 90).trim() || 'HR audit';
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
      return res.send(`﻿${toCsv(headers, rows)}`);
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
    return res.send(toXlsx(headers, rows, 'Audit check'));
  } catch (e) { return next(e); }
});

// ------------------------------------------------------------------------------------------------ attrition, notes and limits
// (HR gap area 5, 2026-12-03). Everyone who may open the page reads; only HR, Admin and Super Admin write. The early-signs list and
// exit interviews are personal, so only HR, Admin and Super Admin see them at all (a Manager can open this page).
const HR_ROLES = ['HR', 'ADMIN', 'SUPER_ADMIN'];
const canWrite = (u) => !!u && [u.role, u.hrmsRole].some((r) => HR_ROLES.includes(r));
const mayWrite = (req, res, next) => (canWrite(req.user) ? next() : res.status(403).json({ error: 'Only HR and Admin can change this.' }));
const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (res.headersSent) return undefined;
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};

function sendFile(res, format, base, headers, rows, sheet) {
  const name = base.replace(/[^A-Za-z0-9 ._-]+/g, '').slice(0, 90).trim() || 'HR audit';
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(`\ufeff${toCsv(headers, rows)}`);
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  return res.send(toXlsx(headers, rows, sheet.slice(0, 30)));
}

router.get('/context', run(async (req) => ({ canWrite: canWrite(req.user), limits: await notes.limits(), defaults: notes.DEFAULTS, bounds: notes.BOUNDS })));
router.put('/limits', mayWrite, run(async (req) => {
  const out = await notes.saveLimits(req.body || {}, req.user);
  checks.resetCache();
  return out;
}));

const PRIVATE = () => ({ error: 'This is for HR, Admin and Super Admin only.', status: 403 });
router.get('/attrition', run(async (req) => {
  const out = await attrition.overview({ months: req.query.months, department: String(req.query.department || '') });
  if (!canWrite(req.user)) { out.leavers.forEach((p) => { p.interview = null; }); out.interviewSummary = null; out.totals.interviewsDone = null; }
  return out;
}));
router.get('/attrition/absence', run((req) => attrition.absence({ months: req.query.months })));
router.get('/attrition/watch', run((req) => (canWrite(req.user) ? attrition.watch() : PRIVATE())));
router.get('/attrition/export', run(async (req, res) => {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) return { error: 'format must be csv or xlsx.' };
  const what = String(req.query.what || '');
  if (what === 'watch' && !canWrite(req.user)) return PRIVATE();
  const t = await attrition.table(what, { months: req.query.months, department: String(req.query.department || '') });
  if (!t) return { error: 'There is no such list.', status: 404 };
  // the last two columns of the leavers list come from the exit interviews
  if (what === 'leavers' && !canWrite(req.user)) { t.headers = t.headers.slice(0, -2); t.rows = t.rows.map((r) => r.slice(0, -2)); }
  await logAudit({ userId: req.user.id, action: `HR attrition list exported (${format})`, entity: 'HrAudit', entityId: what, toValue: `${t.rows.length} rows` });
  return sendFile(res, format, `HR attrition - ${t.name}`, t.headers, t.rows, t.name);
}));

router.get('/notes', run(async (req) => {
  const all = await notes.list(String(req.query.kind || ''), String(req.query.subjectId || ''));
  return { notes: canWrite(req.user) ? all : all.filter((n) => n.kind !== 'exitInterview') };
}));
router.post('/notes', mayWrite, run(async (req) => { const out = await notes.add(req.body || {}, req.user); checks.resetCache(); return out; }));
router.put('/notes/:id', mayWrite, run(async (req) => { const out = await notes.update(req.params.id, req.body || {}, req.user); checks.resetCache(); return out; }));
router.delete('/notes/:id', mayWrite, run(async (req) => { const out = await notes.remove(req.params.id, req.user); checks.resetCache(); return out; }));

router.post('/notes/:id/file', mayWrite, run(async (req) => {
  let parsed;
  try { parsed = await attachments.parseMultipart(req); } catch (e) { return { error: attachments.MESSAGE[e.code] || 'Choose a file to upload.' }; }
  if (!parsed.file) return { error: attachments.MESSAGE.NO_FILE };
  if (!(await notes.raw(req.params.id))) return { error: 'That note is not there any more.', status: 404 };
  let stored;
  try { stored = attachments.store(parsed.file); } catch (e) { return { error: attachments.MESSAGE[e.code] || 'That file could not be saved.' }; }
  return notes.setFile(req.params.id, stored, req.user);
}));
router.get('/notes/:id/file', run(async (req, res) => {
  const n = await notes.raw(req.params.id);
  if (n && n.kind === 'exitInterview' && !canWrite(req.user)) return PRIVATE();
  const full = n && n.fileStored ? attachments.resolveStored(n.fileStored) : null;
  if (!full) return { error: 'There is no file with this note.', status: 404 };
  await logAudit({ userId: req.user.id, action: 'HR audit note file opened', entity: 'HrAuditNote', entityId: n.id, toValue: n.fileName });
  res.setHeader('Content-Type', n.fileMime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(n.fileName)}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(full, { dotfiles: 'allow' });
}));

module.exports = router;

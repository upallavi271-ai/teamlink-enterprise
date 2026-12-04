// ---------------------------------------------------------------------------
// CONFIDENTIAL COMPLAINTS, POSH AND THE FAIR DISCIPLINARY PROCESS (HR gap area 7, founder 2026-12-04; switched off until the Super Admin
// turns each on). Screens: sections inside Employee Services > Help Desk and Performance & Development > Disciplinary Actions.
//   /api/complaints/...           utils/complaints.js (who may see a complaint is decided there) and utils/poshRecords.js
//   /api/discipline-process/...   utils/fairDiscipline.js
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const attachments = require('../utils/attachments');
const C = require('../utils/complaints');
const P = require('../utils/poshRecords');
const F = require('../utils/fairDiscipline');

const run = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (res.headersSent) return undefined;
    if (out && out.error) return res.status(out.status || 400).json({ error: out.error });
    return res.json(out);
  } catch (e) { return next(e); }
};
// a JSON body, or a form with one file
async function bodyAndFile(req) {
  if (!req.is('multipart/form-data')) return { body: req.body || {}, file: null };
  try { const p = await attachments.parseMultipart(req); return { body: p.fields, file: p.file }; } catch (e) { return { error: attachments.MESSAGE[e.code] || 'Could not read the upload.' }; }
}
function sendStored(res, row) {
  const full = attachments.resolveStored(row.fileStored);
  if (!full) return res.status(404).json({ error: 'The file is no longer on the server.' });
  res.setHeader('Content-Type', row.fileMime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(row.fileName || 'file')}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(full, { dotfiles: 'allow' });
}
async function sendTable(req, res, { name, headers, rows, entity }) {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
  await logAudit({ userId: req.user.id, action: `${name} exported (${format})`, entity, entityId: 'export', toValue: `${rows.length} rows` });
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(`﻿${toCsv(headers, rows)}`);
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  return res.send(toXlsx(headers, rows, name.slice(0, 30)));
}

// ------------------------------------------------------------------------------------------------------------ complaints
const complaints = express.Router();
complaints.use(requireAuth);
complaints.get('/context', run((req) => C.context(req.user)));
complaints.put('/settings', run((req) => C.saveSettings(req.user, req.body)));
complaints.get('/mine', run((req) => C.mine(req.user)));
complaints.post('/mine', run((req) => C.raise(req.user, req.body)));
complaints.post('/track', run((req) => C.track(req.user, req.body)));
complaints.post('/reply', run(async (req) => { const x = await bodyAndFile(req); return x.error ? x : C.reply(req.user, x.body, x.file); }));
// the secret travels in the body, never in an address
complaints.post('/entries/:id/file', run(async (req, res) => { const out = await C.entryFile(req.user, req.params.id, req.body || {}); return out.error ? out : sendStored(res, out.file); }));

const hrOnly = (req, res, next) => (C.isHr(req.user) ? next() : res.status(403).json({ error: 'Only HR and Admin can do this.' }));
complaints.get('/committee', hrOnly, run(() => C.committee()));
complaints.post('/committee', run((req) => C.saveMember(req.user, null, req.body)));
complaints.put('/committee/:id', run((req) => C.saveMember(req.user, req.params.id, req.body)));

complaints.get('/cases', run((req) => C.cases(req.user, { status: String(req.query.status || 'open'), q: String(req.query.q || '') })));
complaints.get('/cases/export', run(async (req, res) => { const out = await C.exportRows(req.user); return out.error ? out : sendTable(req, res, { name: 'Complaint register', entity: 'Complaint', ...out }); }));
complaints.get('/cases/:id', run((req) => C.detail(req.user, req.params.id)));
complaints.put('/cases/:id', run((req) => C.updateCase(req.user, req.params.id, req.body)));
complaints.post('/cases/:id/entries', run(async (req) => { const x = await bodyAndFile(req); return x.error ? x : C.addCaseEntry(req.user, req.params.id, x.body, x.file); }));
complaints.get('/summary', run((req) => C.summary(req.user)));
complaints.get('/repeated-tickets', hrOnly, run(() => C.repeatedTickets()));

complaints.get('/posh', hrOnly, run(() => P.list()));
complaints.post('/posh', hrOnly, run((req) => P.save(req.user, null, req.body)));
complaints.put('/posh/:id', hrOnly, run((req) => P.save(req.user, req.params.id, req.body)));
complaints.delete('/posh/:id', hrOnly, run((req) => P.remove(req.user, req.params.id)));
complaints.post('/posh/:id/file', hrOnly, run(async (req) => { const x = await bodyAndFile(req); return x.error ? x : P.attach(req.user, req.params.id, x.file); }));
complaints.get('/posh/:id/file', hrOnly, run(async (req, res) => {
  const r = await P.raw(req.params.id);
  if (!r || !r.fileStored) return { error: 'There is no file with this record.', status: 404 };
  return sendStored(res, r);
}));

// ------------------------------------------------------------------------------------------------------------ fair discipline
const process_ = express.Router();
process_.use(requireAuth);
process_.get('/context', run((req) => F.context(req.user)));
process_.put('/settings', run((req) => F.saveSettings(req.user, req.body)));
process_.put('/matrix', run((req) => F.saveMatrix(req.user, req.body)));
process_.get('/guidance', run(async (req) => (F.getSettings && C.isHr(req.user) ? F.guidance(String(req.query.employeeId || ''), String(req.query.violation || '')) : { error: 'Only HR and Admin can see this.', status: 403 })));
process_.get('/mine', run((req) => F.mine(req.user)));
process_.post('/cases/:id/acknowledge', run((req) => F.acknowledge(req.user, req.params.id, req.body)));
process_.post('/cases/:id/reply', run((req) => F.reply(req.user, req.params.id, req.body)));
process_.post('/cases/:id/appeal', run((req) => F.appeal(req.user, req.params.id, req.body)));
process_.get('/cases', run((req) => F.list(req.user, { status: String(req.query.status || 'open'), q: String(req.query.q || '') })));
process_.get('/cases/export', run(async (req, res) => { const out = await F.exportRows(req.user); return out.error ? out : sendTable(req, res, { name: 'Show-cause and decisions', entity: 'DisciplineCase', ...out }); }));
process_.post('/cases', run((req) => F.create(req.user, req.body)));
process_.get('/cases/:id', run((req) => F.detail(req.user, req.params.id)));
process_.post('/cases/:id/hearing', run((req) => F.hearing(req.user, req.params.id, req.body)));
process_.post('/cases/:id/propose', run((req) => F.propose(req.user, req.params.id, req.body)));
process_.post('/cases/:id/approve', run((req) => F.approve(req.user, req.params.id, req.body)));
process_.post('/cases/:id/appeal-decision', run((req) => F.decideAppeal(req.user, req.params.id, req.body)));
process_.post('/cases/:id/files', run(async (req) => { const x = await bodyAndFile(req); return x.error ? x : F.addFile(req.user, req.params.id, x.body, x.file); }));
process_.get('/files/:id', run(async (req, res) => { const out = await F.file(req.user, req.params.id); return out.error ? out : sendStored(res, out.file); }));

module.exports = { complaints, process: process_ };

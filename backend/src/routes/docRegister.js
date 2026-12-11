// ---------------------------------------------------------------------------
// DOCUMENT EXPIRY, NDAs AND POLICY VERSIONS (founder 2026-11-25). Logic: utils/docRegister.js and utils/policyRegister.js.
// ADDITIVE: it reads Employee, EmployeeDocument, PolicyDocument and Acknowledgment and writes only its own four tables.
//
// HR / Admin (company-wide scope, utils/scope.js hrmsGlobal):
//   GET  /api/doc-register/overview                       numbers for the top of the page
//   GET  /api/doc-register/settings   PUT .../settings    reminders on / off, "due soon" days, remind the employee too
//   POST /api/doc-register/sweep                          run the reminders now
//   GET  /api/doc-register/items?bucket=&q=&kind=         tracked documents and agreements
//   GET  /api/doc-register/items/export?format=&bucket=   the same as a file (audited)
//   GET  /api/doc-register/items/no-nda?q=                people with no NDA on record
//   POST /api/doc-register/items                          add one
//   PUT  /api/doc-register/items/:id                      edit name, dates, note, linked file
//   POST /api/doc-register/items/:id/renew                new expiry date
//   DELETE /api/doc-register/items/:id                    remove from the tracker (the history is kept)
//   GET  /api/doc-register/people?q=                      employee picker
//   GET  /api/doc-register/people/:employeeId/documents   that person's uploaded files, to link one
//   GET  /api/doc-register/policies?bucket=&q=            policy register
//   GET  /api/doc-register/policies/:id                   versions, review plan, history, who accepted which version
//   GET  /api/doc-register/policies/:id/people?format=    that last list as a file (audited)
//   POST /api/doc-register/policies/:id/version           record a new version
//   PUT  /api/doc-register/policies/:id/review            set the review plan
//   POST /api/doc-register/policies/:id/reviewed          mark as reviewed today
// Any logged-in employee (their own record only):
//   GET  /api/doc-register/my-policies                    policies with a newer version to accept again
//   POST /api/doc-register/policies/:id/reack             accept the current version
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { hrmsGlobal } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { toCsv, toXlsx } = require('../utils/tabularExport');
const DR = require('../utils/docRegister');
const PR = require('../utils/policyRegister');
const X = require('../utils/docExtras');
const attachments = require('../utils/attachments');
const { signatureOf } = require('../utils/policySign');

const router = express.Router();
router.use(requireAuth);

const hrOnly = (req, res, next) => (hrmsGlobal(req.user) ? next() : res.status(403).json({ error: 'Only HR and Admin can do this.' }));
const reply = (res, out) => (out && out.error ? res.status(out.status || 400).json({ error: out.error }) : res.json(out));
const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };

async function sendFile(req, res, { base, headers, rows, sheet, auditAction, auditId }) {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ error: 'format must be csv or xlsx.' });
  await logAudit({ userId: req.user.id, action: `${auditAction} (${format})`, entity: 'DocRegister', entityId: auditId, toValue: `${rows.length} rows` });
  const name = base.replace(/[^A-Za-z0-9 ._()-]+/g, '').slice(0, 90).trim() || 'Export';
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(`﻿${toCsv(headers, rows)}`);
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  return res.send(toXlsx(headers, rows, sheet));
}

// ---- employee side (any login, own record) -------------------------------------------------------------------------------
// (HR gap area 6, 2026-12-04) also: mandatory policies still to accept, the policy wording, and agreements sent to them. Logic utils/docExtras.js.
const isHr = (req) => hrmsGlobal(req.user);
function sendStored(res, row, fallbackName) {
  const full = attachments.resolveStored(row.fileStored);
  if (!full) return res.status(404).json({ error: 'The file is no longer on the server.' });
  res.setHeader('Content-Type', row.fileMime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(row.fileName || fallbackName)}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(full, { dotfiles: 'allow' });
}
router.get('/my-policies', wrap(async (req, res) => { res.json({ ...(await PR.myPending(req.user)), mandatory: await X.myMandatory(req.user) }); }));
router.post('/policies/:id/reack', wrap(async (req, res) => {
  const sig = await signatureOf(req.user, req.body);
  if (sig.error) return reply(res, sig);
  return reply(res, await PR.reack(req.user, req.params.id, sig.signedName));
}));
// ?meta=1 answers the wording as JSON (text and file name); otherwise the file itself
router.get('/policies/:id/file', wrap(async (req, res) => {
  const out = await X.readFile(req.user, req.params.id, req.query.version, isHr(req));
  if (out.error) return reply(res, out);
  if (req.query.meta === '1' || !out.file.fileStored) return res.json({ versionNo: out.file.versionNo, title: out.file.title || '', text: out.file.body || '', hasFile: !!out.file.fileStored, fileName: out.file.fileName || '' });
  return sendStored(res, out.file, 'policy');
}));
router.get('/wordings', wrap(async (req, res) => { res.json(await X.readable(req.user, isHr(req))); }));
router.get('/my-agreements', wrap(async (req, res) => { res.json(await X.myAgreements(req.user)); }));
router.post('/agreements/:id/accept', wrap(async (req, res) => { reply(res, await X.acceptAgreement(req.user, req.params.id, req.body, require('../utils/clientIp').ipOf(req))); }));
router.get('/agreements/:id/file', wrap(async (req, res) => {
  const out = await X.agreementFile(req.user, req.params.id, isHr(req));
  if (out.error) return reply(res, out);
  return sendStored(res, out.file, 'agreement');
}));

// ---- HR / Admin -------------------------------------------------------------------------------------------------------------
router.use(hrOnly);

router.get('/overview', wrap(async (req, res) => {
  const [items, policies, settings] = await Promise.all([DR.list({ bucket: 'all' }), PR.overview(), DR.getSettings()]);
  res.json({ settings, items: items.counts, policies });
}));
router.get('/settings', wrap(async (req, res) => { res.json(await DR.getSettings()); }));
router.put('/settings', wrap(async (req, res) => { reply(res, await DR.saveSettings(req.body, req.user)); }));
router.post('/sweep', wrap(async (req, res) => {
  const out = await DR.sweep({ force: true });
  await logAudit({ userId: req.user.id, action: 'Document and policy reminders run by hand', entity: 'DocRegister', entityId: 'sweep', toValue: out.skipped ? 'switched off' : `${(out.expiry.told || []).length} expiry, ${(out.reviews.told || []).length} review` });
  res.json(out);
}));

router.get('/items', wrap(async (req, res) => { res.json(await DR.list({ bucket: String(req.query.bucket || 'expired'), q: String(req.query.q || ''), kind: String(req.query.kind || '') })); }));
router.get('/items/no-nda', wrap(async (req, res) => { res.json(await DR.noNda({ q: String(req.query.q || '') })); }));
router.get('/items/export', wrap(async (req, res) => {
  const bucket = String(req.query.bucket || 'expired');
  if (bucket === 'noNda') {
    const out = await DR.noNda({ q: String(req.query.q || '') });
    return sendFile(req, res, { base: 'No NDA on record', headers: ['Code', 'Name', 'Department', 'Designation', 'Joined'], rows: out.rows.map((r) => [r.employeeCode || '', r.name, r.department || '', r.designation || '', r.joined || '']), sheet: 'No NDA', auditAction: 'No-NDA list exported', auditId: 'no-nda' });
  }
  const out = await DR.list({ bucket, q: String(req.query.q || ''), kind: String(req.query.kind || '') });
  return sendFile(req, res, {
    base: `Document expiry - ${out.bucket}`, sheet: 'Expiry',
    headers: ['Code', 'Name', 'Department', 'Kind', 'Title', 'Issued', 'Expires', 'Days left', 'Status', 'File', 'Note'],
    rows: out.rows.map((r) => [r.employeeCode || '', r.name, r.department || '', r.kind, r.title, r.issuedOn || '', r.expiresOn || '', r.daysLeft === null ? '' : r.daysLeft, r.status, r.file ? r.file.fileName : '', r.note || '']),
    auditAction: 'Document expiry list exported', auditId: out.bucket,
  });
}));
router.post('/items', wrap(async (req, res) => { reply(res, await DR.createItem(req.user, req.body)); }));
router.put('/items/:id', wrap(async (req, res) => { reply(res, await DR.updateItem(req.user, req.params.id, req.body)); }));
router.post('/items/:id/renew', wrap(async (req, res) => { reply(res, await DR.renewItem(req.user, req.params.id, req.body)); }));
router.delete('/items/:id', wrap(async (req, res) => { reply(res, await DR.removeItem(req.user, req.params.id, req.body)); }));

router.get('/people', wrap(async (req, res) => { res.json(await DR.peopleFind(String(req.query.q || ''))); }));
router.get('/people/:employeeId/documents', wrap(async (req, res) => { res.json(await DR.documentsOf(req.params.employeeId)); }));

router.get('/policies', wrap(async (req, res) => { res.json(await PR.listPolicies({ bucket: String(req.query.bucket || 'all'), q: String(req.query.q || '') })); }));
router.get('/policies/:id', wrap(async (req, res) => { reply(res, await PR.detail(req.params.id)); }));
router.get('/policies/:id/people', wrap(async (req, res) => {
  const out = await PR.detail(req.params.id);
  if (out.error) return reply(res, out);
  return sendFile(req, res, {
    base: `Policy acceptance - ${out.policy.title}`, sheet: 'Acceptance',
    headers: ['Code', 'Name', 'Department', 'Status', 'Version read', 'Accepted on', 'Signed as'],
    rows: out.people.map((p) => [p.employeeCode || '', p.name, p.department || '', p.state, p.versionRead || '', p.acknowledgedOn ? p.acknowledgedOn.slice(0, 10) : '', p.signedName || '']),
    auditAction: 'Policy acceptance list exported', auditId: out.policy.id,
  });
}));
router.post('/policies/:id/version', wrap(async (req, res) => { reply(res, await PR.recordVersion(req.user, req.params.id, req.body)); }));
router.put('/policies/:id/review', wrap(async (req, res) => { reply(res, await PR.setReview(req.user, req.params.id, req.body)); }));
router.post('/policies/:id/reviewed', wrap(async (req, res) => { reply(res, await PR.markReviewed(req.user, req.params.id, req.body)); }));

// ---- the remaining pieces (HR gap area 6) -------------------------------------------------------------------------------------
// A Manager passes the HR gate above but the screens give these tools to HR, Admin and Super Admin only; so does the server.
const writers = (req, res, next) => ([req.user.role, req.user.hrmsRole].some((r) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(r)) ? next() : res.status(403).json({ error: 'Only HR and Admin can do this.' }));
async function upload(req) {
  try { return { parsed: await attachments.parseMultipart(req) }; } catch (e) { return { error: attachments.MESSAGE[e.code] || 'Could not read the upload.', status: 400 }; }
}
router.get('/policies/:id/files', wrap(async (req, res) => { res.json({ files: await X.filesOf(req.params.id) }); }));
router.post('/policies/:id/files', writers, wrap(async (req, res) => {
  let body = req.body || {};
  let file = null;
  if (req.is('multipart/form-data')) {
    const u = await upload(req);
    if (u.error) return reply(res, u);
    body = u.parsed.fields; file = u.parsed.file;
  }
  return reply(res, await X.saveFile(req.user, req.params.id, { versionNo: body.versionNo, text: body.text, file }));
}));
router.get('/removed-policies', wrap(async (req, res) => { res.json(await X.removedPolicies()); }));
router.get('/policies/:id/acceptance', wrap(async (req, res) => { res.json(await X.acceptance(req.params.id)); }));
router.put('/policies/:id/acceptance', writers, wrap(async (req, res) => { reply(res, await X.setRule(req.user, req.params.id, req.body)); }));
router.post('/policies/:id/remind', writers, wrap(async (req, res) => { reply(res, await X.remindPolicy(req.user, req.params.id)); }));
router.post('/plan-all', writers, wrap(async (req, res) => { reply(res, await X.planAll(req.user, req.body)); }));
router.get('/new-joiners', wrap(async (req, res) => { res.json(await X.newJoiners()); }));
router.get('/new-joiners/export', wrap(async (req, res) => {
  const out = await X.newJoiners();
  return sendFile(req, res, { base: 'New joiners and mandatory policies', sheet: 'New joiners', headers: ['Code', 'Name', 'Department', 'Joined', 'Mandatory policies', 'Accepted', 'Waiting', 'Late'], rows: out.rows.map((r) => [r.employeeCode || '', r.name, r.department || '', r.joined, r.mandatory, r.accepted, r.waiting.join('; '), r.late]), auditAction: 'New joiner policy list exported', auditId: 'new-joiners' });
}));

router.get('/agreements', wrap(async (req, res) => { res.json(await X.agreements()); }));
router.post('/agreements', writers, wrap(async (req, res) => { reply(res, await X.createAgreement(req.user, req.body)); }));
router.get('/agreements/:id', wrap(async (req, res) => { reply(res, await X.agreementDetail(req.params.id)); }));
router.get('/agreements/:id/export', wrap(async (req, res) => {
  const out = await X.agreementDetail(req.params.id);
  if (out.error) return reply(res, out);
  return sendFile(req, res, { base: `Acceptance - ${out.agreement.title}`, sheet: 'Acceptance', headers: ['Code', 'Name', 'Department', 'Accepted on', 'Typed name'], rows: out.people.map((p) => [p.employeeCode || '', p.name, p.department || '', p.acceptedAt ? new Date(p.acceptedAt).toISOString().slice(0, 10) : '', p.typedName]), auditAction: 'Agreement acceptance list exported', auditId: out.agreement.id });
}));
router.post('/agreements/:id/file', writers, wrap(async (req, res) => {
  const u = await upload(req);
  if (u.error) return reply(res, u);
  return reply(res, await X.attachAgreementFile(req.user, req.params.id, u.parsed.file));
}));
router.post('/agreements/:id/remind', writers, wrap(async (req, res) => { reply(res, await X.remindAgreement(req.user, req.params.id)); }));
router.post('/agreements/:id/close', writers, wrap(async (req, res) => { reply(res, await X.closeAgreement(req.user, req.params.id)); }));

router.get('/pending', wrap(async (req, res) => { res.json(await X.pending({ q: String(req.query.q || '') })); }));
router.put('/pending/types', writers, wrap(async (req, res) => { res.json(await X.saveRequired(req.user, req.body)); }));
router.post('/pending/remind', writers, wrap(async (req, res) => { reply(res, await X.remindPendingDocs(req.user)); }));
router.get('/pending/export', wrap(async (req, res) => {
  const out = await X.pending({ q: String(req.query.q || '') });
  return sendFile(req, res, { base: 'Pending documents', sheet: 'Pending', headers: ['Code', 'Name', 'Department', 'Missing documents'], rows: out.rows.map((r) => [r.employeeCode || '', r.name, r.department || '', r.missing.join(', ')]), auditAction: 'Pending documents list exported', auditId: 'pending' });
}));
router.get('/no-expiry', wrap(async (req, res) => { res.json(await X.withoutExpiry()); }));

module.exports = router;

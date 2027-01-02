// ---------------------------------------------------------------------------
// FORMER EMPLOYEE SHELL API (founder, 2026-10-15). Mounted at /api/former. See utils/formerAccess.js.
// A Relieved / Exited employee keeps a LIMITED login: only to download their own payslips and letters (founder 2026-12-14),
// nothing else (the exact allow-list is utils/formerAccess.js pathAllowed).
// Everything is read from the SIGNED-IN person's own employee id; an id in the URL can never reach another
// person's letter or payslip.
//
//   GET /me                       { person, letters[] (only the kinds in utils/formerAccess.js LETTER_TYPES), message }
//   GET /letters/:docId/file      own letter download
//   GET /payslips                 own issued payslips [{ id, month, netPay }]
//   GET /payslips/:id/pdf         own payslip download
//   (Admin side, not for former employees)
//   GET /settings  PUT /settings  how long they keep this access (Admin / Super Admin change; HR desk reads)
//   POST /employee/:employeeId/switch-off  | /switch-on   Admin / Super Admin / HR desk, audited
// ---------------------------------------------------------------------------
const express = require('express');
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const former = require('../utils/formerAccess');
const exitDate = require('../utils/exitDate');
const attachments = require('../utils/attachments');
const selfLetters = require('../utils/selfLetters');
const { renderPayslip } = require('../utils/payslipPdf');

const router = express.Router();
router.use(requireAuth);

const plain = (res, status, error) => res.status(status).json({ error });
const isFormer = (req) => !!(req.user && req.user.formerAccess);
const isTop = (u) => !!u && !u.hrSuper && ['SUPER_ADMIN', 'ADMIN'].includes(u.role);
const deskOk = (u) => isTop(u) || exitDate.isHrDesk(u);

router.get('/me', async (req, res, next) => {
  try {
    if (!isFormer(req)) return plain(res, 403, 'This page is for former employees.');
    const employeeId = req.user.employeeId;
    if (!employeeId) return res.json({ person: await former.sessionPayload(req.user), letters: [], message: former.MESSAGE });
    const docs = await prisma.employeeDocument.findMany({ where: { employeeId, docType: { in: former.LETTER_TYPES } }, orderBy: { uploadedAt: 'desc' } });
    const filed = docs.filter(former.isLetter);
    // letters HR never filed but the record is enough for (utils/selfLetters.js); a fault there must not hide the filed ones
    const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
    const made = employee ? await selfLetters.readyFor(employee, filed.map((d) => d.docType)).catch((e) => { console.error('[former letters]', e.message); return []; }) : [];
    res.json({
      person: await former.sessionPayload(req.user),
      // the stored type keeps its old short name; the person reads it in full
      letters: filed.map((d) => ({ id: d.id, label: d.docType === 'TL Appointment Letter' ? 'Appointment Letter (Team Leader)' : d.docType, fileName: d.fileName, uploadedAt: d.uploadedAt }))
        .concat(made.map((m) => ({ id: m.id, label: m.docType, fileName: null, uploadedAt: null }))),
      message: former.MESSAGE,
    });
  } catch (err) { next(err); }
});

// ---- own payslips ----------------------------------------------------------------------------
const safeName = (s) => String(s || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'employee';
// Only payslips that were issued (a month calculated but not approved is not one). Always the SIGNED-IN person's own.
router.get('/payslips', async (req, res, next) => {
  try {
    if (!isFormer(req)) return plain(res, 403, former.MESSAGE);
    if (!req.user.employeeId) return res.json([]);
    const slips = await prisma.payslip.findMany({ where: { employeeId: req.user.employeeId }, orderBy: { month: 'desc' }, select: { id: true, month: true, netPay: true } });
    return res.json(slips);
  } catch (err) { return next(err); }
});

router.get('/payslips/:id/pdf', async (req, res, next) => {
  try {
    if (!isFormer(req) || !req.user.employeeId) return plain(res, 403, former.MESSAGE);
    const slip = await prisma.payslip.findUnique({ where: { id: req.params.id }, include: { employee: true } });
    if (!slip || slip.employeeId !== req.user.employeeId) return plain(res, 404, 'Payslip not found');
    // the same figures and the same page as the payslip they saw while working (routes/payroll.js)
    const payload = await require('./payroll').payslipPayload(slip); // eslint-disable-line global-require
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Payslip-${safeName(payload.employee.employeeCode || payload.employee.name)}-${payload.month}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    await logAudit({ userId: req.user.id, action: 'Payslip downloaded (former employee)', entity: 'Payslip', entityId: slip.id, toValue: payload.month });
    renderPayslip(payload, res);
    return undefined;
  } catch (err) { return next(err); }
});

router.get('/letters/:docId/file', async (req, res, next) => {
  try {
    if (!isFormer(req) || !req.user.employeeId) return plain(res, 403, former.MESSAGE);
    if (req.params.docId.startsWith('auto-')) {
      const employee = await prisma.employee.findUnique({ where: { id: req.user.employeeId } });
      if (!employee) return plain(res, 404, 'Letter not found');
      const made = await selfLetters.make(employee, req.params.docId.slice(5), req.user);
      if (made.error) return plain(res, made.status, made.error);
      res.setHeader('Content-Type', made.mime || 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(made.fileName)}"`);
      await logAudit({ userId: req.user.id, action: 'Letter downloaded (former employee)', entity: 'Employee', entityId: employee.id, toValue: made.docType });
      return res.send(made.pdf);
    }
    const doc = await prisma.employeeDocument.findUnique({ where: { id: req.params.docId } });
    if (!doc || doc.employeeId !== req.user.employeeId || !former.isLetter(doc)) return plain(res, 404, 'Letter not found');
    const full = attachments.resolveStored(doc.file);
    if (!full) return plain(res, 404, 'The file is no longer on the server. Please ask HR.');
    const mime = attachments.ALLOWED[doc.mime] ? doc.mime : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${attachments.safeDisplayName(doc.fileName)}"`);
    await logAudit({ userId: req.user.id, action: 'Letter downloaded (former employee)', entity: 'EmployeeDocument', entityId: doc.id, toValue: doc.docType });
    // a letter TeamLink made is drawn again from the record (utils/selfLetters.js); anything else is sent as filed
    const employee = await prisma.employee.findUnique({ where: { id: req.user.employeeId } });
    const fresh = employee ? await selfLetters.redrawn(employee, doc) : null;
    if (fresh) { res.setHeader('Content-Type', 'application/pdf'); return res.send(fresh); }
    return res.sendFile(full);
  } catch (err) { return next(err); }
});

// ---- admin side ---------------------------------------------------------------------------------
async function view(req) {
  const cfg = await former.settings();
  return { limitMonths: cfg.limitMonths, options: former.LIMITS, switchedOff: cfg.off.length, canChange: isTop(req.user) };
}
router.get('/settings', async (req, res, next) => {
  try {
    if (isFormer(req) || !deskOk(req.user)) return plain(res, 403, "This isn't included in your role's permissions");
    res.json(await view(req));
  } catch (err) { next(err); }
});
router.put('/settings', async (req, res, next) => {
  try {
    if (isFormer(req) || !isTop(req.user)) return plain(res, 403, 'Only an Admin or the Super Admin can change this.');
    const m = Number(req.body && req.body.limitMonths);
    if (!former.LIMITS.some((l) => l.months === m)) return plain(res, 400, 'Pick Forever, 1 year, 2 years or 3 years.');
    const cur = await former.settings();
    await former.save({ ...cur, limitMonths: m }, req.user);
    const label = (x) => (former.LIMITS.find((l) => l.months === x) || {}).label;
    await logAudit({ userId: req.user.id, actorName: req.user.name || req.user.email, action: 'Exit setting changed: how long former employees keep limited access', entity: 'AppSetting', entityId: former.KEY, fromValue: label(cur.limitMonths), toValue: label(m) });
    res.json(await view(req));
  } catch (err) { next(err); }
});

async function switchTo(req, res, next, off) {
  try {
    if (isFormer(req) || !deskOk(req.user)) return plain(res, 403, 'Only HR, an Admin or the Super Admin can do this.');
    const employee = await prisma.employee.findUnique({ where: { id: req.params.employeeId } });
    if (!employee) return plain(res, 404, 'Employee not found');
    if (!employee.userId) return plain(res, 409, `${employee.name} has no login.`);
    if (!['Relieved', 'Exited', 'Terminated'].includes(employee.employmentStatus)) return plain(res, 409, `${employee.name} still works here. This switch is only for people who have left.`);
    const cfg = await former.settings();
    const has = cfg.off.some((x) => x.userId === employee.userId);
    const who = req.user.name || req.user.email;
    if (off && !has) cfg.off.push({ userId: employee.userId, at: new Date().toISOString(), byName: who, reason: String((req.body && req.body.reason) || '').slice(0, 200) || null });
    if (!off) cfg.off = cfg.off.filter((x) => x.userId !== employee.userId);
    await former.save(cfg, req.user);
    await logAudit({
      userId: req.user.id, actorName: who, action: off ? 'Former employee access switched off' : 'Former employee access switched on', entity: 'Employee', entityId: employee.id,
      fromValue: has ? 'Off' : 'On', toValue: off ? 'Off' : 'On', reason: `${employee.name}: ${off ? 'cannot download their payslips and letters any more' : 'can download their payslips and letters again'}`,
    });
    res.json({ ok: true, switchedOff: off, message: off ? `${employee.name} can no longer sign in.` : `${employee.name} can sign in again to download their payslips and letters.` });
  } catch (err) { next(err); }
}
router.post('/employee/:employeeId/switch-off', (req, res, next) => switchTo(req, res, next, true));
router.post('/employee/:employeeId/switch-on', (req, res, next) => switchTo(req, res, next, false));
router.get('/employee/:employeeId/state', async (req, res, next) => {
  try {
    if (isFormer(req) || !deskOk(req.user)) return plain(res, 403, "This isn't included in your role's permissions");
    const employee = await prisma.employee.findUnique({ where: { id: req.params.employeeId }, select: { id: true, userId: true, employmentStatus: true } });
    if (!employee) return plain(res, 404, 'Employee not found');
    const cfg = await former.settings();
    const off = cfg.off.find((x) => x.userId === employee.userId) || null;
    res.json({ hasLogin: !!employee.userId, left: ['Relieved', 'Exited', 'Terminated'].includes(employee.employmentStatus), switchedOff: !!off, by: off ? off.byName : null, at: off ? off.at : null });
  } catch (err) { next(err); }
});

module.exports = router;

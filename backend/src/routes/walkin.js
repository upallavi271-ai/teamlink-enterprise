// ---------------------------------------------------------------------------
// WALK-IN REGISTRATION BY QR (founder 2026-12-05: "internal hiring ki, floor lo recruiters kosam, everyday interviews jaruguthai ... qr scan
// chesi details fill chestharu ... ahh qr ki internal hiring ats ki connect chesthey, ahh database antha ikkada store ayyelaaga vundali" ->
// "TeamLink's own QR form").
//
// HR / Admin makes a QR for an internal opening (Requirements -> Internal Hiring -> "Walk-in QR"). A walk-in candidate scans it and fills
// the same questions as the old Google form (interview date, name, phone, qualification, location, mail, experience and sector, parents'
// names and jobs, siblings, how they heard). Each submit lands at once in the ATS:
//   * the candidate - the existing one with that phone / mail, or a new one (source "Walk-in", first source "Walk-in QR");
//   * an application on that internal opening at New (source "Walk-in QR");
//   * a note on the candidate with every answer (family details included), and the job's TL / recruiter get a notice.
// The form is on/off; a closed or switched-off opening takes no more registrations.
// The forms live in appSetting 'walkin.form.<code>' (JSON).
//   staff   /api/walkin              GET (forms + open internal openings), POST {requirementId}, POST /:code {active?, requirementId?}
//   public  /api/public/walkin/:code GET (what the page shows), POST (one registration)
// ---------------------------------------------------------------------------
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const { ipOf } = require('../utils/candidatePortalAuth');
const WF = require('../utils/agreementWorkflow');

const PREFIX = 'walkin.form.';
const SOURCE = 'Walk-in QR';
const CLOSED = ['CLOSED', 'CANCELLED', 'FILLED'];
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const istDay = (d = new Date()) => new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10);

async function mayManage(user) {
  try { const r = await WF.rolesOf(user); return !!(r.admin || r.hr); } catch { return false; }
}
function publicBase(req) {
  if (process.env.APP_BASE_URL) return String(process.env.APP_BASE_URL).replace(/\/+$/, '');
  const origin = req.headers && req.headers.origin;
  if (origin) return String(origin).replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`.replace(':4010', ':5183');
}
const linkOf = (req, code) => `${publicBase(req)}/walkin/${code}`;

async function allForms() {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { value: true } });
  return rows.map((r) => { try { return JSON.parse(r.value); } catch { return null; } }).filter(Boolean);
}
async function formOf(code) {
  const row = await prisma.appSetting.findUnique({ where: { key: PREFIX + String(code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20) } });
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}
const saveForm = (f, user) => prisma.appSetting.upsert({
  where: { key: PREFIX + f.code },
  create: { key: PREFIX + f.code, value: JSON.stringify(f), updatedById: user ? user.id : null, updatedByName: user ? user.name || null : null },
  update: { value: JSON.stringify(f), updatedById: user ? user.id : null, updatedByName: user ? user.name || null : null },
});
const openInternal = () => prisma.requirement.findMany({
  where: { internal: true, status: { notIn: CLOSED } }, orderBy: { createdAt: 'desc' },
  select: { id: true, reqCode: true, title: true, status: true, location: true, tlId: true, recruiterId: true },
});

// ---- staff -------------------------------------------------------------------------------------
const staff = express.Router();
staff.use(requireAuth);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
staff.get('/access', wrap(async (req, res) => res.json({ canManage: await mayManage(req.user) })));
staff.use(wrap(async (req, res, next) => {
  if (!(await mayManage(req.user))) return res.status(403).json({ error: 'Walk-in QR forms are kept by HR and the Admin.' });
  return next();
}));

staff.get('/', wrap(async (req, res) => {
  const QR = require('qrcode'); // eslint-disable-line global-require
  const forms = await allForms();
  const reqs = await prisma.requirement.findMany({ where: { id: { in: forms.map((f) => f.requirementId) } }, select: { id: true, reqCode: true, title: true, status: true } });
  const today = istDay();
  const out = [];
  for (const f of forms.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))) { // eslint-disable-line no-restricted-syntax
    const r = reqs.find((x) => x.id === f.requirementId) || null;
    const apps = await prisma.application.findMany({ where: { requirementId: f.requirementId, source: SOURCE }, select: { createdAt: true } }); // eslint-disable-line no-await-in-loop
    const url = linkOf(req, f.code);
    out.push({
      ...f, url, qr: await QR.toDataURL(url, { margin: 1, width: 420, errorCorrectionLevel: 'M' }), // eslint-disable-line no-await-in-loop
      requirement: r, open: !!(f.active && r && !CLOSED.includes(r.status)),
      total: apps.length, today: apps.filter((a) => istDay(a.createdAt) === today).length,
    });
  }
  res.json({ forms: out, openings: await openInternal() });
}));

staff.post('/', wrap(async (req, res) => {
  const id = clip(req.body && req.body.requirementId, 40);
  const r = (await openInternal()).find((x) => x.id === id);
  if (!r) return res.status(400).json({ error: 'Pick an open internal opening.' });
  const forms = await allForms();
  if (forms.some((f) => f.requirementId === r.id)) return res.status(409).json({ error: `${r.reqCode || r.title} already has a walk-in QR.` });
  const f = { code: crypto.randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || crypto.randomBytes(4).toString('hex'), requirementId: r.id, active: true, createdById: req.user.id, createdByName: req.user.name || null, createdAt: new Date().toISOString() };
  await saveForm(f, req.user);
  await logAudit({ userId: req.user.id, action: 'Walk-in QR made', entity: 'Requirement', entityId: r.id, toValue: f.code, reason: r.title });
  res.status(201).json({ ok: true, code: f.code, message: `Walk-in QR made for ${r.title}.` });
}));

staff.post('/:code', wrap(async (req, res) => {
  const f = await formOf(req.params.code);
  if (!f) return res.status(404).json({ error: 'That walk-in QR is not there.' });
  const b = req.body || {};
  if (b.active !== undefined) f.active = !!b.active;
  if (b.requirementId) {
    const r = (await openInternal()).find((x) => x.id === String(b.requirementId));
    if (!r) return res.status(400).json({ error: 'Pick an open internal opening.' });
    f.requirementId = r.id;
  }
  f.updatedAt = new Date().toISOString(); f.updatedByName = req.user.name || null;
  await saveForm(f, req.user);
  await logAudit({ userId: req.user.id, action: f.active ? 'Walk-in QR on' : 'Walk-in QR off', entity: 'Requirement', entityId: f.requirementId, toValue: f.code });
  res.json({ ok: true, message: f.active ? 'The QR takes registrations.' : 'The QR is switched off: the page says registrations are closed.' });
}));

// ---- public ------------------------------------------------------------------------------------
const pub = express.Router();
const hits = new Map();
function allow(key, n, ms) {
  const now = Date.now(); const list = (hits.get(key) || []).filter((t) => now - t < ms);
  if (list.length >= n) { hits.set(key, list); return false; }
  list.push(now); hits.set(key, list); return true;
}
async function liveForm(code) {
  const f = await formOf(code);
  if (!f) return { error: 'This QR code is not in use.', status: 404 };
  const r = await prisma.requirement.findUnique({ where: { id: f.requirementId }, select: { id: true, title: true, status: true, internal: true, tlId: true, recruiterId: true, recruiterIds: true, location: true } });
  if (!f.active || !r || CLOSED.includes(r.status)) return { error: 'Registrations through this QR are closed. Please ask the person at the desk.', status: 410 };
  return { f, r };
}

pub.get('/:code', wrap(async (req, res) => {
  const lf = await liveForm(req.params.code);
  if (lf.error) return res.status(lf.status).json({ error: lf.error });
  const company = await prisma.company.findFirst({ select: { name: true } }).catch(() => null);
  res.json({ company: (company && company.name) || 'TeamLink Consultants', job: lf.r.title, location: lf.r.location || null, today: istDay() });
}));

const REQUIRED = [
  ['interviewDate', 'Interview date'], ['name', 'Name of the candidate'], ['phone', 'Contact number'], ['qualification', 'Qualification'],
  ['location', 'Current location'], ['motherName', 'Mother name'], ['fatherName', 'Father name'], ['motherOccupation', 'Mother occupation'],
  ['fatherOccupation', 'Father occupation'], ['siblings', 'Siblings'], ['heardFrom', 'From where you know about this job'],
];

pub.post('/:code', wrap(async (req, res) => {
  const ip = ipOf(req);
  if (!allow(`walkin|${ip}`, 40, 15 * 60000)) return res.status(429).json({ error: 'Too many forms from this network. Please wait a few minutes.' });
  const b = req.body || {};
  if (clip(b.website, 100)) return res.status(201).json({ ok: true, message: 'Thank you. Your details are saved.' }); // a bot filled the hidden box
  const lf = await liveForm(req.params.code);
  if (lf.error) return res.status(lf.status).json({ error: lf.error });
  const v = {};
  ['interviewDate', 'name', 'phone', 'qualification', 'location', 'email', 'experience', 'sector', 'motherName', 'fatherName', 'motherOccupation', 'fatherOccupation', 'siblings', 'heardFrom'].forEach((k) => { v[k] = clip(b[k], k === 'sector' || k === 'heardFrom' ? 300 : 160); });
  const missing = REQUIRED.filter(([k]) => !v[k]);
  if (missing.length) return res.status(400).json({ error: `Please fill: ${missing.map(([, l]) => l).join(', ')}.`, fields: missing.map(([k]) => k) });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.interviewDate)) return res.status(400).json({ error: 'Pick the interview date.', fields: ['interviewDate'] });
  const digits = v.phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) return res.status(400).json({ error: 'Enter a 10-digit mobile number.', fields: ['phone'] });
  v.phone = digits;
  v.email = v.email.toLowerCase();
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) return res.status(400).json({ error: 'That mail ID does not look right.', fields: ['email'] });
  if (!['Yes', 'No', ''].includes(v.experience)) v.experience = '';
  if (!allow(`walkin-phone|${v.phone}`, 5, 60 * 60000)) return res.status(429).json({ error: 'This number was registered just now. Please ask the person at the desk.' });

  const { r } = lf;
  const bridge = require('../utils/jobPortalBridge'); // eslint-disable-line global-require
  let candidate = await bridge.findCandidateByContact({ email: v.email || null, phone: v.phone });
  let created = false;
  if (!candidate) {
    candidate = await prisma.candidate.create({ data: { name: v.name, phone: v.phone, email: v.email || null, location: v.location, education: v.qualification, source: 'Walk-in', firstSource: SOURCE } });
    created = true;
  } else {
    const fill = {};
    if (!candidate.email && v.email) fill.email = v.email;
    if (!candidate.location) fill.location = v.location;
    if (!candidate.education) fill.education = v.qualification;
    if (Object.keys(fill).length) candidate = await prisma.candidate.update({ where: { id: candidate.id }, data: fill });
  }
  try { require('../utils/candidateListCache').markCandidateDirty(candidate.id); } catch { /* optional */ } // eslint-disable-line global-require
  let application = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId: r.id } } });
  const again = !!application;
  if (!application) {
    application = await prisma.application.create({ data: { candidateId: candidate.id, requirementId: r.id, stage: 'NEW', source: SOURCE, firstSource: SOURCE, applicationMethod: 'Walk-in', hiringType: 'TeamLink Internal Hire' } });
  }
  const dmy = (d) => d.split('-').reverse().join('/');
  const body = [
    `${again ? 'Came again - walk-in registration' : 'Walk-in registration'} (QR) for ${r.title} · interview date ${dmy(v.interviewDate)}`,
    `Qualification: ${v.qualification} · Current location: ${v.location}${v.email ? ` · Mail: ${v.email}` : ''}`,
    `Experience: ${v.experience || 'not said'}${v.sector ? ` (${v.sector})` : ''}`,
    `Mother: ${v.motherName} (${v.motherOccupation}) · Father: ${v.fatherName} (${v.fatherOccupation}) · Siblings: ${v.siblings}`,
    `Heard about the job from: ${v.heardFrom}`,
  ].join('\n');
  await prisma.candidateNote.create({ data: { candidateId: candidate.id, applicationId: application.id, body, authorName: 'Walk-in QR form', authorRole: 'Candidate' } });
  await logAudit({ action: again ? 'Walk-in came again' : 'Walk-in registered', entity: 'Application', entityId: application.id, toValue: `${candidate.name} · ${r.title}`, reason: `QR ${lf.f.code}${created ? ' · new candidate' : ' · existing candidate'}` });
  await notifyUsers([r.tlId, r.recruiterId, ...String(r.recruiterIds || '').split(',').map((x) => x.trim())], {
    title: again ? `Walk-in again: ${candidate.name}` : `Walk-in registered: ${candidate.name}`,
    message: `${r.title} · interview ${dmy(v.interviewDate)} · ${v.qualification}, ${v.location}`,
    open: `/candidates/${candidate.id}`,
  }).catch(() => null);
  return res.status(201).json({ ok: true, again, message: again ? 'Thank you. Your details are updated - please wait for your interview.' : 'Thank you. Your details are saved - please wait for your interview.' });
}));

module.exports = { staff, pub };

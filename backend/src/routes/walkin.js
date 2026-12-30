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

// HR (any HR login: internal hiring is theirs) and the Admin / Super Admin
async function mayManage(user) {
  try {
    const s = require('../utils/scope').atsScopeOf(user); // eslint-disable-line global-require
    if (s.global || [user.role, user.atsRole, user.hrmsRole, s.atsRole].includes('HR')) return true;
    const r = await WF.rolesOf(user); return !!(r.admin || r.hr);
  } catch { return false; }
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
    if (!f.secret) { f.secret = crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 24); await saveForm(f, req.user); } // eslint-disable-line no-await-in-loop
    out.push({
      ...f, url, qr: await QR.toDataURL(url, { margin: 1, width: 420, errorCorrectionLevel: 'M' }), // eslint-disable-line no-await-in-loop
      requirement: r, open: !!(f.active && r && !CLOSED.includes(r.status)), secret: undefined,
      googleScript: googleScript(`${publicBase(req)}/api/public/walkin/${f.code}/google`, f.secret),
      googleCount: await prisma.application.count({ where: { requirementId: f.requirementId, firstSource: 'Walk-in Google Form' } }), // eslint-disable-line no-await-in-loop
      total: apps.length, today: apps.filter((a) => istDay(a.createdAt) === today).length,
    });
  }
  res.json({ forms: out, openings: await openInternal() });
}));

// the Job Portal's Walk-in mark follows the QR at once (the hourly sync would do it too)
const tellPortal = (requirementId) => { require('../utils/jobPortalBridge').pushRequirement(requirementId).catch(() => {}); }; // eslint-disable-line global-require

staff.post('/', wrap(async (req, res) => {
  const id = clip(req.body && req.body.requirementId, 40);
  const r = (await openInternal()).find((x) => x.id === id);
  if (!r) return res.status(400).json({ error: 'Pick an open internal opening.' });
  const forms = await allForms();
  if (forms.some((f) => f.requirementId === r.id)) return res.status(409).json({ error: `${r.reqCode || r.title} already has a walk-in QR.` });
  const f = { code: crypto.randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || crypto.randomBytes(4).toString('hex'), requirementId: r.id, active: true, createdById: req.user.id, createdByName: req.user.name || null, createdAt: new Date().toISOString() };
  await saveForm(f, req.user);
  await logAudit({ userId: req.user.id, action: 'Walk-in QR made', entity: 'Requirement', entityId: r.id, toValue: f.code, reason: r.title });
  tellPortal(r.id);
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
  tellPortal(f.requirementId);
  await logAudit({ userId: req.user.id, action: f.active ? 'Walk-in QR on' : 'Walk-in QR off', entity: 'Requirement', entityId: f.requirementId, toValue: f.code });
  res.json({ ok: true, message: f.active ? 'The QR takes registrations.' : 'The QR is switched off: the page says registrations are closed.' });
}));

// ---- the interview RESULT on an internal hire (founder 2026-12-05: "already interview offline lo theeskuntaru. vallu selected ahh
// rejected ahh ani, joined ahh ani feedback pedtharu, rejected itey reason mention cheyyali, joined ithey, ey dept join avuthunnaro, add
// cheyyadaniki, assign a dept or add a dept ani raavali" + "vacancies data - hrms lo vundhi, ey dept nunchi ey vacancies vunnai ani").
// The interview happens in person, so HR records only the result:
//   Selected  the offline interview is written (booked + done, today, no notices / candidate messages) and the person moves to Selected.
//   Rejected  a reason is required (TeamLink's own decision or the candidate's), the normal Reject.
//   Joined    joining date + the department they join (the HRMS vacancy plan lists which department has seats open; a department not in
//             the list can be typed). Selected first if needed, then the normal Joined - which makes the HRMS employee as it always has -
//             and that employee gets the chosen department (and team).
// Every move goes through routes/applications.js applyStageMove: the same checks, history, audit and screens as any other move.
const RESULT_DEPTS_KEY = 'walkin.extraDepartments';
const PAST_INTERVIEW = ['INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
async function extraDepts() {
  try { const row = await prisma.appSetting.findUnique({ where: { key: RESULT_DEPTS_KEY } }); const v = row ? JSON.parse(row.value) : []; return Array.isArray(v) ? v : []; } catch { return []; }
}
staff.get('/result/options', wrap(async (req, res) => {
  const V = require('../utils/vacancies'); // eslint-disable-line global-require
  const view = await V.view().catch(() => ({ groups: [] }));
  const seen = new Set(); const out = [];
  const low = (s) => String(s || '').trim().toLowerCase();
  // one row per department of the plan (a group that covers two departments - one STL for Medical + Manufacturing - is not a department)
  view.groups.filter((g) => g.departments.length === 1).forEach((g) => {
    const name = g.departments[0]; seen.add(low(name));
    out.push({
      name, vacant: g.vacant, planned: g.planned, filled: g.filled,
      roles: g.rows.filter((r) => r.vacant > 0).map((r) => `${r.role} ${r.vacant}`),
      teams: (g.teams || []).map((t) => ({ name: t.name, vacant: t.vacant })),
    });
  });
  const more = [
    ...(await prisma.department.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } }).catch(() => [])).map((d) => d.name),
    ...(await extraDepts()),
  ];
  more.forEach((n) => { if (n && !seen.has(low(n))) { seen.add(low(n)); out.push({ name: n, vacant: null, roles: [], teams: [] }); } });
  out.sort((a, b) => (b.vacant || 0) - (a.vacant || 0) || (a.vacant == null) - (b.vacant == null) || a.name.localeCompare(b.name));
  res.json({ departments: out, reasons: ['Profile Not Matching', 'Communication', 'Insufficient Experience', 'Salary Expectation', 'Location / Relocation', 'Not Eligible', 'Culture Fit', 'Other'], candidateReasons: ['Not Interested', 'Did Not Attend Interview', 'Offer Declined', 'Accepted Another Offer', 'Salary Expectation', 'Not Reachable', 'Other'] });
}));

staff.post('/result/:id', wrap(async (req, res) => {
  const b = req.body || {};
  const result = String(b.result || '').toUpperCase();
  if (!['SELECTED', 'REJECTED', 'JOINED'].includes(result)) return res.status(400).json({ error: 'Pick Selected, Rejected or Joined.' });
  const app = await prisma.application.findUnique({ where: { id: String(req.params.id) }, include: { candidate: { select: { name: true } }, requirement: { select: { internal: true, hiringType: true, title: true } } } });
  if (!app) return res.status(404).json({ error: 'That candidate is not on this opening any more.' });
  const internal = app.hiringType ? app.hiringType === 'TeamLink Internal Hire' : !!(app.requirement && app.requirement.internal);
  if (!internal) return res.status(400).json({ error: 'The interview result here is for TeamLink\'s own openings (internal hiring).' });
  const who = app.candidate ? app.candidate.name : 'This person';
  const note = clip(b.note, 500);
  const { applyStageMove } = require('./applications'); // eslint-disable-line global-require
  const move = async (stage, body = {}, opts = {}) => {
    const out = await applyStageMove(req.user, app.id, { stage, ...body }, opts);
    if (out.status >= 300) { const e = new Error((out.body && out.body.error) || `Could not move ${who} to ${stage}.`); e.status = out.status; throw e; }
    return out.body;
  };
  const stageNow = async () => (await prisma.application.findUnique({ where: { id: app.id }, select: { stage: true } })).stage;
  // the interview took place in person: write it as booked and done today, without the booking's reminders or candidate messages
  const recordInterview = async () => {
    let s = await stageNow();
    if (['HOLD', 'REJECTED'].includes(s) || PAST_INTERVIEW.includes(s)) return;
    if (s !== 'INTERVIEW_SCHEDULED') { await move('INTERVIEW_SCHEDULED', { interviewAt: new Date().toISOString(), comment: 'Walk-in interview, in person (recorded with the result)' }, { silent: true, skipNotice: true }); s = 'INTERVIEW_SCHEDULED'; }
    await move('INTERVIEW_COMPLETED', { comment: 'Walk-in interview done, in person' }, { silent: true, skipNotice: true });
  };
  try {
    if (result === 'REJECTED') {
      const side = b.rejectedBy === 'Candidate' ? 'Candidate' : 'Internal';
      const reason = clip(b.reasonCategory, 60); const detail = clip(b.reasonDetail, 500);
      if (!reason && !detail) return res.status(400).json({ error: 'Say why: pick a reason.' });
      if (reason === 'Other' && !detail) return res.status(400).json({ error: 'With "Other", write what happened.' });
      await move('REJECTED', { rejectedBy: side, reasonCategory: reason || 'Other', reasonDetail: detail || null, comment: detail || reason });
      return res.json({ ok: true, stage: 'REJECTED', message: `${who}: rejected (${reason || 'Other'}).` });
    }
    if (['HOLD', 'REJECTED'].includes(await stageNow())) return res.status(409).json({ error: `${who} is on hold or rejected. Bring them back on their profile first.` });
    await recordInterview();
    if (!['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(await stageNow())) await move('SELECTED', { comment: note || 'Selected in the walk-in interview' });
    if (result === 'SELECTED') return res.json({ ok: true, stage: 'SELECTED', message: `${who}: selected.` });

    // JOINED
    const day = String(b.joiningDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(400).json({ error: 'Pick the joining date.' });
    const dept = clip(b.department, 60);
    if (!dept) return res.status(400).json({ error: 'Pick the department they join, or type a new one.' });
    const team = clip(b.team, 40);
    // the offer was given and taken in person too: Offer and Offer accepted are written on the way (no offer letter, no messages)
    if ((await stageNow()) === 'SELECTED') await move('OFFER', { comment: 'Offer given in person (walk-in)' }, { viaFlow: true, silent: true, skipNotice: true });
    if ((await stageNow()) === 'OFFER') await move('OFFER_ACCEPTED', { comment: 'Offer accepted in person (walk-in)' }, { viaFlow: true, silent: true, skipNotice: true });
    if (!['JOINED', 'HIRED'].includes(await stageNow())) await prisma.application.update({ where: { id: app.id }, data: { joiningDate: day } });
    const joinStartedAt = new Date();
    const offerOv = await require('../utils/offerLetterMail').readOverride(app.id); // eslint-disable-line global-require
    await require('../utils/offerLetterMail').saveOverride(app.id, { waitForCompanyEmail: true, joinDepartment: dept, joinTeam: team || null }, req.user); // eslint-disable-line global-require
    if (!['JOINED', 'HIRED'].includes(await stageNow())) await move('JOINED', { comment: `Joined ${dept}${team ? ` · ${team}` : ''}${note ? ` - ${note}` : ''}` }, { viaFlow: true });
    // a department typed here is kept for the next time (the HRMS Department list itself is not changed)
    const known = [...(await prisma.department.findMany({ select: { name: true } }).catch(() => [])).map((d) => d.name), ...(await extraDepts())];
    if (!known.some((n) => n.toLowerCase() === dept.toLowerCase())) {
      const list = [...(await extraDepts()), dept];
      await prisma.appSetting.upsert({ where: { key: RESULT_DEPTS_KEY }, create: { key: RESULT_DEPTS_KEY, value: JSON.stringify(list), updatedById: req.user.id, updatedByName: req.user.name || null }, update: { value: JSON.stringify(list), updatedById: req.user.id, updatedByName: req.user.name || null } });
    }
    const after = await prisma.application.findUnique({ where: { id: app.id }, select: { hrmsEmployeeId: true } });
    let empMsg = '';
    if (after && after.hrmsEmployeeId) {
      const emp = await prisma.employee.findUnique({ where: { id: after.hrmsEmployeeId }, select: { id: true, employeeCode: true, department: true, team: true, designation: true, createdAt: true } });
      if (emp && (emp.department !== dept || (team && emp.team !== team))) {
        // joindesig_: a record made by this very click got the joining designation of the requirement's department; it takes the
        // one of the department they actually join. A record that was there before (rehire, added by HR) keeps its own.
        const joining = emp.department !== dept && emp.createdAt >= joinStartedAt ? { joiningDesignation: require('../utils/joiningDesignationRule').defaultFor(dept, emp.designation) } : {}; // eslint-disable-line global-require
        await prisma.employee.update({ where: { id: emp.id }, data: { department: dept, ...(team ? { team } : {}), ...joining, ...(offerOv.designation && emp.createdAt >= joinStartedAt ? { designation: offerOv.designation } : {}) } });
        await logAudit({ userId: req.user.id, action: 'Internal hire: department set on joining', entity: 'Employee', entityId: emp.id, field: 'department', fromValue: [emp.department, emp.team].filter(Boolean).join(' · ') || null, toValue: [dept, team].filter(Boolean).join(' · '), reason: `Walk-in result · ${app.requirement ? app.requirement.title : ''}` });
      }
      if (emp) empMsg = ` HRMS employee ${emp.employeeCode || ''} is in ${dept}${team ? ` · ${team}` : ''}.`;
    }
    await logAudit({ userId: req.user.id, action: 'Internal hire joined', entity: 'Application', entityId: app.id, toValue: [dept, team].filter(Boolean).join(' · '), reason: `Joining ${day}` });
    return res.json({ ok: true, stage: await stageNow(), message: `${who}: joined ${dept}${team ? ` · ${team}` : ''} on ${day.split('-').reverse().join('/')}.${empMsg}` });
  } catch (e) {
    if (e && e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
}));

// ---- THE STEPS AFTER SELECTED (founder 2026-12-05: "selected tharvatha, generate offer letter button raavali ... send click chesthey,
// valla mails ki velali. vallu offer accepted ani reply isthey ... send the joining letter ... joining date & time mention chesthe, vallu
// ahh date ki vastharu. vachaka, joined ... dept ki add chestham ... create hrms employee login ani raavali, appudu company mail id ... enter
// chesi, valalaki send chesthey, vallu ahh application lo login avutharu").
//   GET  /flow/:id                     where this candidate stands + the details each step needs
//   POST /flow/:id/offer               the letter's details for this candidate (designation, department, place, joining date, stipend, CTC)
//   GET  /flow/:id/offer.pdf           the offer letter as it will go (utils/offerLetterMail.js, the company's offer letter format)
//   POST /flow/:id/offer/send          mails it; Selected -> Offer
//   POST /flow/:id/accepted            the candidate said yes (by reply mail): Offer -> Offer accepted
//   GET  /flow/:id/joining-letter.pdf  POST /flow/:id/joining-letter   joining date, reporting time, place, whom to report to - mailed
//   Joined (with the department) stays POST /result/:id; the login waits for the company email:
//   POST /flow/:id/login               company email (optionally the cPanel mailbox) -> login -> sign-in details to the personal email
const OLM = require('../utils/offerLetterMail');
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
async function flowApp(id) {
  const app = await prisma.application.findUnique({ where: { id: String(id) }, include: { candidate: { select: { id: true, name: true, email: true, phone: true } }, requirement: { select: { internal: true, hiringType: true, title: true, department: true, location: true } } } });
  if (!app) return { error: 'That candidate is not on this opening any more.', status: 404 };
  const internal = app.hiringType ? app.hiringType === 'TeamLink Internal Hire' : !!(app.requirement && app.requirement.internal);
  if (!internal) return { error: 'These steps are for TeamLink\'s own openings (internal hiring).', status: 400 };
  return { app };
}
const flowMove = async (user, app, stage, body = {}, opts = {}) => {
  const { applyStageMove } = require('./applications'); // eslint-disable-line global-require
  const out = await applyStageMove(user, app.id, { stage, ...body }, opts);
  if (out.status >= 300) { const e = new Error((out.body && out.body.error) || `Could not move ${app.candidate ? app.candidate.name : 'this person'} on.`); e.status = out.status; throw e; }
  return out.body;
};
// the old flow's automatic chase ("Prepare and send the offer letter (Offers tab)") is done once the letter went
async function closeOfferChase(app, user) {
  await prisma.applicationFollowUp.updateMany({ where: { applicationId: app.id, completedAt: null, autoCreated: true, purpose: 'Offer' }, data: { completedAt: new Date(), completedById: user ? user.id : null, completedNote: 'Closed automatically - the offer letter was emailed.' } }).catch(() => null);
}
const flowWrap = (fn) => wrap(async (req, res) => {
  try { return await fn(req, res); } catch (e) { if (e && e.status) return res.status(e.status).json({ error: e.message }); throw e; }
});

staff.get('/flow/:id', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  const o = await OLM.readOverride(app.id);
  const tpl = (await OLM.loadSettings()).template;
  const r = app.requirement || {};
  const mail = await OLM.statusOf(app.id).catch(() => null);
  let employee = null;
  if (app.hrmsEmployeeId) {
    const e = await prisma.employee.findUnique({ where: { id: app.hrmsEmployeeId }, select: { id: true, employeeCode: true, name: true, department: true, team: true, designation: true, email: true, userId: true } });
    if (e) {
      const cols = (await prisma.$queryRawUnsafe('SELECT "personalEmail", "companyEmail" FROM "Employee" WHERE "id" = ?', e.id).catch(() => []))[0] || {};
      const CP = require('../utils/cpanelMail'); // eslint-disable-line global-require
      const local = CP.suggestLocalPart(e.name);
      employee = { ...e, hasLogin: !!e.userId, personalEmail: cols.personalEmail || null, companyEmail: cols.companyEmail || null, suggestedEmail: local && CP.domain() ? `${local}@${CP.domain()}` : '', cpanel: CP.configured(), domain: CP.domain() || '' };
    }
  }
  res.json({
    stage: app.stage, candidate: app.candidate, joiningDate: app.joiningDate || null,
    offer: {
      designation: o.designation || r.title || '', department: o.department || r.department || '', location: o.location || r.location || 'Hyderabad',
      joiningDate: o.joiningDate || app.joiningDate || '', monthlySalary: Number(o.monthlySalary) > 0 ? Number(o.monthlySalary) : (tpl.monthlySalary || 0),
      confirmedCtc: Number(o.confirmedCtc) > 0 ? Number(o.confirmedCtc) : (tpl.confirmedCtc || 0), saved: !!o.designation,
    },
    offerMail: mail ? { state: mail.state, sentAt: mail.sentAt, sentByName: mail.sentByName, to: mail.to, reason: mail.reason } : null,
    joiningLetter: o.joiningLetter || null,
    waitsForLogin: !!o.waitForCompanyEmail,
    employee,
  });
}));

staff.post('/flow/:id/offer', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  const b = req.body || {};
  const designation = clip(b.designation, 80); const department = clip(b.department, 60); const location = clip(b.location, 80);
  const joiningDate = String(b.joiningDate || '').slice(0, 10);
  const money = (v) => Math.round(Number(String(v == null ? '' : v).replace(/[,\s₹]/g, '')) || 0);
  const monthlySalary = money(b.monthlySalary); const confirmedCtc = money(b.confirmedCtc);
  if (!designation) return res.status(400).json({ error: 'Write the designation for the letter.' });
  if (!department) return res.status(400).json({ error: 'Pick the department for the letter.' });
  if (!isYmd(joiningDate)) return res.status(400).json({ error: 'Pick the joining date for the letter.' });
  if (monthlySalary < 0 || monthlySalary > 1000000) return res.status(400).json({ error: 'Write the stipend per month as rupees, for example 10000.' });
  if (confirmedCtc < 0 || confirmedCtc > 100000000) return res.status(400).json({ error: 'Write the CTC per year as rupees, for example 300000.' });
  await OLM.saveOverride(app.id, { designation, department, location, joiningDate, monthlySalary, confirmedCtc }, req.user);
  await logAudit({ userId: req.user.id, action: 'Offer letter details saved', entity: 'Application', entityId: app.id, toValue: `${designation} · ${department} · joining ${joiningDate}` });
  res.json({ ok: true, message: 'Saved. Check the letter, then send it.' });
}));

staff.get('/flow/:id/offer.pdf', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  const made = await OLM.pdfOf(app.id);
  if (!made) return res.status(404).json({ error: 'The letter could not be made.' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${made.name}"`);
  res.send(made.pdf);
}));

staff.post('/flow/:id/offer/send', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  if (!['SELECTED', 'OFFER'].includes(app.stage)) return res.status(409).json({ error: app.stage === 'OFFER_ACCEPTED' ? 'They already accepted the offer.' : 'Mark them Selected first.' });
  if (!(await OLM.readOverride(app.id)).designation) return res.status(409).json({ error: 'Save the letter\'s details first.' });
  const out = await OLM.sendNow(app.id, req.user, { trigger: 'Generate offer letter' });
  if (out.state !== 'SENT') return res.status(out.status || 409).json({ error: out.message });
  if (app.stage === 'SELECTED') await flowMove(req.user, app, 'OFFER', { comment: 'Offer letter emailed to the candidate' }, { viaFlow: true, silent: true, skipNotice: true });
  await prisma.application.update({ where: { id: app.id }, data: { offerStatus: 'Offer Released' } }).catch(() => null);
  await closeOfferChase(app, req.user);
  res.json({ ok: true, stage: 'OFFER', message: `${out.message} When they reply that they accept, press "Offer accepted".` });
}));

staff.post('/flow/:id/accepted', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  if (app.stage !== 'OFFER') return res.status(409).json({ error: app.stage === 'OFFER_ACCEPTED' ? 'Already marked accepted.' : 'Send the offer letter first.' });
  await flowMove(req.user, app, 'OFFER_ACCEPTED', { comment: clip(req.body && req.body.note, 300) || 'The candidate accepted the offer (reply to the offer letter mail)' }, { viaFlow: true, silent: true, skipNotice: true });
  await prisma.application.update({ where: { id: app.id }, data: { offerStatus: 'Offer Accepted' } }).catch(() => null);
  await closeOfferChase(app, req.user);
  res.json({ ok: true, stage: 'OFFER_ACCEPTED', message: `${app.candidate ? app.candidate.name : 'The candidate'} accepted the offer. Now send the joining letter.` });
}));

function joiningDetails(q) {
  const d = { joiningDate: String(q.joiningDate || '').slice(0, 10), reportingTime: clip(q.reportingTime, 20), place: clip(q.place, 200), reportingTo: clip(q.reportingTo, 120) };
  if (!isYmd(d.joiningDate)) return { error: 'Pick the joining date.' };
  if (!d.reportingTime) return { error: 'Write the reporting time.' };
  if (!d.place) return { error: 'Write the place they come to.' };
  return { d };
}
staff.get('/flow/:id/joining-letter.pdf', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  const j = joiningDetails(req.query || {});
  if (j.error) return res.status(400).json({ error: j.error });
  const made = await OLM.joiningLetterPdfOf(app.id, j.d);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${made.name}"`);
  res.send(made.pdf);
}));
staff.post('/flow/:id/joining-letter', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  if (app.stage !== 'OFFER_ACCEPTED') return res.status(409).json({ error: app.stage === 'OFFER' ? 'Press "Offer accepted" first.' : 'The joining letter goes after the offer is accepted.' });
  const j = joiningDetails(req.body || {});
  if (j.error) return res.status(400).json({ error: j.error });
  const out = await OLM.sendJoiningLetter(app.id, req.user, j.d);
  if (out.state !== 'SENT') return res.status(out.status || 409).json({ error: out.message });
  await prisma.application.update({ where: { id: app.id }, data: { joiningDate: j.d.joiningDate, joiningStatus: 'Joining Scheduled' } });
  await OLM.saveOverride(app.id, { joiningDate: j.d.joiningDate, joiningLetter: { ...j.d, sentAt: new Date().toISOString(), sentByName: req.user.name || null } }, req.user);
  res.json({ ok: true, stage: 'OFFER_ACCEPTED', message: `${out.message} On the day they come, press "Joined".` });
}));

staff.post('/flow/:id/login', flowWrap(async (req, res) => {
  const { app, error, status } = await flowApp(req.params.id);
  if (error) return res.status(status).json({ error });
  if (!app.hrmsEmployeeId) return res.status(409).json({ error: 'Press "Joined" first: that makes the HRMS employee.' });
  const CE = require('../utils/companyEmail'); // eslint-disable-line global-require
  const b = req.body || {};
  let employee = await prisma.employee.findUnique({ where: { id: app.hrmsEmployeeId } });
  if (!employee) return res.status(404).json({ error: 'The HRMS employee is not there.' });
  const email = clip(b.companyEmail, 120).toLowerCase();
  if (!email && !b.createMailbox) return res.status(400).json({ error: 'Write the company email.' });
  const password = String(b.password || '') || CE.generatedPassword(employee);
  // a company email on the cPanel domain needs its mailbox there (its password is set to the same first password)
  const CP = require('../utils/cpanelMail'); // eslint-disable-line global-require
  if (email && !b.createMailbox && CP.configured() && email.split('@')[1] === String(CP.domain() || '').toLowerCase()) {
    const list = await CP.listMailboxes().catch(() => ({ ok: false }));
    if (list.ok && !list.emails.has(email)) return res.status(409).json({ error: `There is no mailbox ${email} in cPanel yet. Tick "Also make this mailbox in cPanel", or make it in cPanel first.` });
  }
  // 1. the company email (and the cPanel mailbox when asked)
  const a = await CE.assign(req.user, employee, { email, createMailbox: !!b.createMailbox, password });
  if (a.status >= 300) return res.status(a.status).json({ error: a.body.error });
  employee = await prisma.employee.findUnique({ where: { id: employee.id } });
  // 2. the login, on the company email
  if (!employee.userId) {
    const { createLoginFor } = require('./employees'); // eslint-disable-line global-require
    const made = await createLoginFor({ user: req.user, headers: req.headers || {} }, employee);
    if (made.error) return res.status(made.status || 400).json({ error: `The company email is saved, but the login was not made: ${made.error}` });
    employee = await prisma.employee.findUnique({ where: { id: employee.id } });
  }
  // 3. the sign-in details to their personal email
  const s = await CE.sendCredentials(req.user, employee, { password });
  if (s.status >= 300) return res.status(s.status).json({ error: `The login is made, but the details were not sent: ${s.body.error}` });
  await OLM.saveOverride(app.id, { waitForCompanyEmail: false, loginMadeAt: new Date().toISOString(), loginMadeByName: req.user.name || null }, req.user);
  await logAudit({ userId: req.user.id, action: 'Internal hire: HRMS login made with the company email', entity: 'Employee', entityId: employee.id, toValue: employee.email });
  res.json({ ok: true, message: `${employee.name} signs in with ${employee.email}. ${s.body.message}` });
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

// ONE WALK-IN REGISTRATION (the QR page and the Google Form both come here): the candidate (found by phone / mail, or new), the
// application on the opening, a note with every answer, the TL / recruiter told.
async function register(lf, v, meta = {}) {
  const { r } = lf;
  const viaGoogle = meta.via === 'Google Form';
  const bridge = require('../utils/jobPortalBridge'); // eslint-disable-line global-require
  let candidate = await bridge.findCandidateByContact({ email: v.email || null, phone: v.phone || null });
  let created = false;
  if (!candidate) {
    candidate = await prisma.candidate.create({ data: { name: v.name, phone: v.phone || null, email: v.email || null, location: v.location || null, education: v.qualification || null, source: 'Walk-in', firstSource: viaGoogle ? 'Walk-in Google Form' : SOURCE } });
    created = true;
  } else {
    const fill = {};
    if (!candidate.email && v.email) fill.email = v.email;
    if (!candidate.location && v.location) fill.location = v.location;
    if (!candidate.education && v.qualification) fill.education = v.qualification;
    if (Object.keys(fill).length) candidate = await prisma.candidate.update({ where: { id: candidate.id }, data: fill });
  }
  try { require('../utils/candidateListCache').markCandidateDirty(candidate.id); } catch { /* optional */ } // eslint-disable-line global-require
  let application = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId: r.id } } });
  const again = !!application;
  if (!application) {
    application = await prisma.application.create({ data: { candidateId: candidate.id, requirementId: r.id, stage: 'NEW', source: SOURCE, firstSource: viaGoogle ? 'Walk-in Google Form' : SOURCE, applicationMethod: 'Walk-in', hiringType: 'TeamLink Internal Hire' } });
  }
  const dmy = (d) => d.split('-').reverse().join('/');
  const body = [
    `${again ? 'Came again - walk-in registration' : 'Walk-in registration'} (${viaGoogle ? 'Google Form' : 'QR'}) for ${r.title} · interview date ${v.interviewDate ? dmy(v.interviewDate) : 'not given'}${meta.submittedAt ? ` · sent ${meta.submittedAt.replace('T', ' ')}` : ''}`,
    `Qualification: ${v.qualification || '-'} · Current location: ${v.location || '-'}${v.email ? ` · Mail: ${v.email}` : ''}${viaGoogle && v.phone ? ` · Phone: ${v.phone}` : ''}`,
    `Experience: ${v.experience || 'not said'}${v.sector ? ` (${v.sector})` : ''}`,
    `Mother: ${v.motherName || '-'} (${v.motherOccupation || '-'}) · Father: ${v.fatherName || '-'} (${v.fatherOccupation || '-'}) · Siblings: ${v.siblings || '-'}`,
    `Heard about the job from: ${v.heardFrom || '-'}`,
    ...(v.extra ? [`From the sheet: ${v.extra}`] : []),
  ].join('\n');
  await prisma.candidateNote.create({ data: { candidateId: candidate.id, applicationId: application.id, body, authorName: viaGoogle ? 'Walk-in Google Form' : 'Walk-in QR form', authorRole: 'Candidate' } });
  await logAudit({ action: again ? 'Walk-in came again' : 'Walk-in registered', entity: 'Application', entityId: application.id, toValue: `${candidate.name} · ${r.title}`, reason: `${viaGoogle ? 'Google Form' : 'QR'} ${lf.f.code}${created ? ' · new candidate' : ' · existing candidate'}` });
  if (!meta.quiet) await notifyUsers([r.tlId, r.recruiterId, ...String(r.recruiterIds || '').split(',').map((x) => x.trim())], {
    title: again ? `Walk-in again: ${candidate.name}` : `Walk-in registered: ${candidate.name}`,
    message: `${r.title}${v.interviewDate ? ` · interview ${dmy(v.interviewDate)}` : ''} · ${v.qualification || '-'}, ${v.location || '-'}`,
    open: `/candidates/${candidate.id}`,
  }).catch(() => null);
  return { ok: true, again, candidateId: candidate.id, message: again ? 'Thank you. Your details are updated - please wait for your interview.' : 'Thank you. Your details are saved - please wait for your interview.' };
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

  const out = await register(lf, v, { via: 'QR' });
  return res.status(201).json(out);
}));

// ---- THE GOOGLE FORM (founder 2026-12-05: "already qr stick chesey vundhi, outside" -> "do whatever is possible & best"): the printed QR
// opens the Google Form, so a small script in its response sheet (googleScript below, pasted once by someone who owns the sheet) sends
// every new answer here the moment it is submitted, and once, on demand, the old rows. Each answer is registered like a QR one. The
// form's secret key proves it is that sheet; a row already sent (same time + phone / mail) is not sent in twice.
const QUESTION = [
  ['interviewDate', /interview\s*date/i], ['name', /name\s*of\s*(the\s*)?candidate|^\s*(full\s*)?name\s*$/i], ['phone', /contact\s*(number|no)|phone|mobile/i],
  ['qualification', /qualification/i], ['location', /location/i], ['email', /mail/i], ['sector', /which\s*sector|in\s*which/i], ['experience', /^\s*experience\s*$/i],
  ['motherOccupation', /mother\s*occ/i], ['fatherOccupation', /father\s*occ/i], ['motherName', /mother/i], ['fatherName', /father/i],
  ['siblings', /s[il]i?b|sibling/i], ['heardFrom', /from\s*where|know\s*about|hear/i],
];
function fromGoogle(values) {
  const v = {}; let submittedAt = null; const extra = [];
  Object.entries(values || {}).forEach(([q, a]) => {
    const ans = clip(Array.isArray(a) ? a.join(', ') : a, 300);
    if (/^\s*timestamp\s*$/i.test(q)) { submittedAt = clip(a, 25); return; }
    const hit = QUESTION.find(([k, re]) => !v[k] && re.test(q));
    if (hit && ans) v[hit[0]] = ans;
    else if (!hit && ans) extra.push(`${clip(q, 40)}: ${ans}`); // a column HR added in the sheet (Status-1, Status-2 ...): kept in the note
  });
  const day = String(v.interviewDate || '').trim();
  let iso = /^\d{4}-\d{2}-\d{2}/.test(day) ? day.slice(0, 10) : '';
  if (!iso) { const m = day.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; } // dd/mm/yyyy (India)
  v.interviewDate = iso;
  const digits = String(v.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  v.phone = digits.length >= 10 ? digits.slice(-10) : '';
  v.email = String(v.email || '').toLowerCase().trim();
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) v.email = '';
  if (!['Yes', 'No'].includes(v.experience)) v.experience = /^y/i.test(v.experience || '') ? 'Yes' : (/^n/i.test(v.experience || '') ? 'No' : '');
  v.extra = extra.join(' · ').slice(0, 600);
  return { v, submittedAt };
}
async function googleRow(f, lf, values, { quiet = false } = {}) {
  const { v, submittedAt } = fromGoogle(values);
  if (!v.name || (!v.phone && !v.email)) return { kind: 'bad' };
  const seenKey = `walkin.seen.${crypto.createHash('sha1').update(`${f.code}|${submittedAt || ''}|${v.phone || v.email}`).digest('hex').slice(0, 24)}`;
  if (await prisma.appSetting.findUnique({ where: { key: seenKey } })) return { kind: 'skipped' };
  const out = await register(lf, v, { via: 'Google Form', submittedAt, quiet });
  await prisma.appSetting.create({ data: { key: seenKey, value: JSON.stringify({ at: new Date().toISOString(), candidateId: out.candidateId, submittedAt }) } }).catch(() => null);
  return { kind: 'added', out };
}
const keyOk = (f, key) => !!(f && f.secret && String(key || '').length === f.secret.length && crypto.timingSafeEqual(Buffer.from(String(key)), Buffer.from(f.secret)));
// THE OLD ROWS IN BATCHES (Apps Script stops a run after 6 minutes): up to 25 rows a call, each like one answer; the script remembers the
// next row and a second run goes on from there
pub.post('/:code/google-batch', wrap(async (req, res) => {
  const b = req.body || {};
  const f = await formOf(req.params.code);
  if (!keyOk(f, b.secret)) return res.status(403).json({ error: 'Wrong key. Copy the script again from TeamLink (Internal Hiring -> Walk-in QR).' });
  const lf = await liveForm(req.params.code);
  if (lf.error) return res.status(lf.status).json({ error: lf.error });
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 25) : [];
  // THE OLD ROWS ARE COLLECTED HERE AND LOADED BY A SEPARATE JOB (2026-12-05: inside the busy web server 25 rows took more than the 60-second
  // limit; alone they take a few seconds): each batch is kept as it came (appSetting walkin.queue.*) and drainQueue() registers them quietly
  if (rows.length) await prisma.appSetting.create({ data: { key: `walkin.queue.${f.code}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`, value: JSON.stringify({ code: f.code, rows, at: new Date().toISOString() }) } });
  return res.json({ ok: true, added: rows.length, skipped: 0, bad: 0, queued: rows.length });
}));

// LOAD THE COLLECTED OLD ROWS (run by a separate node process that loads this file and calls drainQueue())
async function drainQueue({ log = console.log } = {}) { // eslint-disable-line no-console
  const tally = { added: 0, skipped: 0, bad: 0, batches: 0 };
  for (;;) { // eslint-disable-line no-constant-condition
    const q = await prisma.appSetting.findMany({ where: { key: { startsWith: 'walkin.queue.' } }, orderBy: { key: 'asc' }, take: 20 }); // eslint-disable-line no-await-in-loop
    if (!q.length) break;
    for (const row of q) { // eslint-disable-line no-restricted-syntax
      let job; try { job = JSON.parse(row.value); } catch { job = null; }
      const f = job ? await formOf(job.code) : null; // eslint-disable-line no-await-in-loop
      const lf = f ? await liveForm(job.code) : { error: 'no form' }; // eslint-disable-line no-await-in-loop
      if (!lf.error) {
        await require('../utils/teamPopups').quietly(async () => { // eslint-disable-line global-require, no-await-in-loop
          for (const values of job.rows) { // eslint-disable-line no-restricted-syntax
            try { const r = await googleRow(f, lf, values, { quiet: true }); tally[r.kind] += 1; } catch (e) { tally.bad += 1; log(`row failed: ${e.message}`); } // eslint-disable-line no-await-in-loop
          }
        });
      }
      await prisma.appSetting.delete({ where: { key: row.key } }).catch(() => null); // eslint-disable-line no-await-in-loop
      tally.batches += 1;
    }
    log(`walk-in old rows: ${JSON.stringify(tally)}`);
  }
  return tally;
}


pub.post('/:code/google', wrap(async (req, res) => {
  const b = req.body || {};
  const f = await formOf(req.params.code);
  const key = String(b.secret || '');
  if (!f || !f.secret || key.length !== f.secret.length || !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(f.secret))) return res.status(403).json({ error: 'Wrong key. Copy the script again from TeamLink (Internal Hiring -> Walk-in QR).' });
  const lf = await liveForm(req.params.code);
  if (lf.error) return res.status(lf.status).json({ error: lf.error });
  const { v, submittedAt } = fromGoogle(b.values);
  if (!v.name || (!v.phone && !v.email)) {
    // the question titles only (never the answers), to see which column did not match
    const qs = Object.keys(b.values || {}).map((q) => clip(q, 60));
    console.warn('[walkin] google row not matched; questions:', JSON.stringify(qs), 'matched:', JSON.stringify(Object.keys(v).filter((k) => v[k]))); // eslint-disable-line no-console
    return res.status(400).json({ error: 'The row has no name, or no phone and mail.', questions: qs });
  }
  const seenKey = `walkin.seen.${crypto.createHash('sha1').update(`${f.code}|${submittedAt || ''}|${v.phone || v.email}`).digest('hex').slice(0, 24)}`;
  if (await prisma.appSetting.findUnique({ where: { key: seenKey } })) return res.json({ ok: true, skipped: true, message: 'Already in TeamLink.' });
  const out = await register(lf, v, { via: 'Google Form', submittedAt });
  await prisma.appSetting.create({ data: { key: seenKey, value: JSON.stringify({ at: new Date().toISOString(), candidateId: out.candidateId, submittedAt }) } }).catch(() => null);
  return res.status(201).json(out);
}));

// the script for the response sheet (Extensions -> Apps Script): setup() once, sendAllOld() once for the old rows
function googleScript(url, secret) {
  return `// TeamLink walk-in: sends every Google Form answer to TeamLink Internal Hiring.
// 1) Paste all of this in Extensions -> Apps Script, Save.  2) Pick "setup" at the top, press Run, allow.
// 3) Pick "sendAllOld", press Run once: the answers already in the sheet go to TeamLink too (a row sent before is skipped).
var TEAMLINK_URL = '${url}';
var TEAMLINK_KEY = '${secret}';
var RESPONSE_SHEET_ID = 625560821; // the "Form responses" tab (gid in the sheet's address)

function responseSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var all = ss.getSheets();
  for (var i = 0; i < all.length; i++) if (all[i].getSheetId() === RESPONSE_SHEET_ID) return all[i];
  for (var j = 0; j < all.length; j++) if (String(all[j].getRange(1, 1).getValue()).toLowerCase() === 'timestamp') return all[j];
  return all[0];
}
function sendRow_(sheet, row) {
  var cols = sheet.getLastColumn();
  var heads = sheet.getRange(1, 1, 1, cols).getValues()[0];
  var vals = sheet.getRange(row, 1, 1, cols).getValues()[0];
  var out = {};
  for (var i = 0; i < heads.length; i++) {
    var h = String(heads[i]).trim(); var v = vals[i];
    if (!h) continue;
    if (v instanceof Date) v = Utilities.formatDate(v, 'Asia/Kolkata', h.toLowerCase() === 'timestamp' ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
    out[h] = String(v);
  }
  var res = UrlFetchApp.fetch(TEAMLINK_URL, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ secret: TEAMLINK_KEY, values: out }), muteHttpExceptions: true });
  return res.getResponseCode() + ' ' + res.getContentText().slice(0, 120);
}
function onFormSubmit(e) {
  var sheet = e && e.range ? e.range.getSheet() : responseSheet_();
  var row = e && e.range ? e.range.getRow() : sheet.getLastRow();
  sendRow_(sheet, row);
}
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'onFormSubmit') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(ss).onFormSubmit().create();
  Logger.log('Connected: every new answer now goes to TeamLink.');
}
function sendAllOld() {
  // 25 rows a call; stops before Google's 6-minute limit and remembers where - press Run again until it says "All old rows done"
  var sheet = responseSheet_(); var last = sheet.getLastRow(); var cols = sheet.getLastColumn();
  var heads = sheet.getRange(1, 1, 1, cols).getValues()[0].map(function (h) { return String(h).trim(); });
  var props = PropertiesService.getScriptProperties();
  var start = Number(props.getProperty('teamlinkNextRow') || 2);
  var t0 = Date.now(); var added = 0, skipped = 0, bad = 0;
  while (start <= last && Date.now() - t0 < 270000) {
    var n = Math.min(25, last - start + 1);
    var vals = sheet.getRange(start, 1, n, cols).getValues();
    var rows = vals.map(function (v) {
      var o = {};
      for (var i = 0; i < heads.length; i++) {
        if (!heads[i]) continue;
        var x = v[i];
        if (x instanceof Date) x = Utilities.formatDate(x, 'Asia/Kolkata', heads[i].toLowerCase() === 'timestamp' ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
        o[heads[i]] = String(x);
      }
      return o;
    });
    var res = UrlFetchApp.fetch(TEAMLINK_URL + '-batch', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ secret: TEAMLINK_KEY, rows: rows }), muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) { Logger.log('Stopped at row ' + start + ' (TeamLink answered ' + res.getResponseCode() + '). Press Run again in a minute.'); break; }
    var j = JSON.parse(res.getContentText()); added += j.added; skipped += j.skipped; bad += j.bad;
    start += n; props.setProperty('teamlinkNextRow', String(start));
  }
  Logger.log('This run: added ' + added + ', already there ' + skipped + ', no name / phone ' + bad + '.');
  if (start > last) { props.deleteProperty('teamlinkNextRow'); Logger.log('All old rows done (' + (last - 1) + ' rows).'); }
  else Logger.log('Not finished: press Run on sendAllOld again - it goes on from row ' + start + ' of ' + last + '.');
}
`;
}

module.exports = { staff, pub, drainQueue };

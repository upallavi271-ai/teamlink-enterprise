// ---------------------------------------------------------------------------
// THE BDE MOVES THE STEP, THE BDE TL APPROVES (founder 2026-12-05: "ikkada selected ani vundhi kaddha, pakkana ekkadina joined, dropped,
// replaced ilaa pedithey, bde vallu client tho ayyinappudu, ey step ki move cheyyali anukuntey ahh step ki move chestharu ... bde tl ki,
// approve / reject ani velethey chaalu").
//
// On a Selected person's interview row the BDE picks what happened after talking to the client:
//   Selected / Offer / Offer accepted   -> Joined (with the joining day)   or  Dropped (did not join, with the reason)
//   Joined                              -> Left (with the day and reason)  or  Replaced (the replacement owed was given)
// The pick is a REQUEST: nothing about the person changes until a BDE TL (or an Admin) presses Approve. Reject leaves the person
// where they are, with the BDE TL's note. A BDE TL / Admin who picks it themselves is applied at once.
// An approved request goes through the SAME paths as the Joining screen (routes/applications.js applyStageMove for Joined - the
// invoice and the joining record come from there; utils/dropCancel.js for a drop; joindrop/core.js for Left / Replaced).
// Requests live in appSetting 'stepreq.<id>' (JSON).
// ---------------------------------------------------------------------------
const express = require('express');
const crypto = require('crypto');
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');
const { applicationWhere, atsScopeOf, isBdeTl, atsViewRole } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const { JOINING_REPLACEMENT_DUE, JOINING_REPLACED, JOINING_LEFT_AFTER_GUARANTEE } = require('../utils/atsVocab');

const router = express.Router();
router.use(requireAuth);

const PREFIX = 'stepreq.';
const LABEL = { JOINED: 'Joined', DROPPED: 'Dropped (did not join)', LEFT: 'Left after joining', REPLACED: 'Replaced' };
const SELECTED_STAGES = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const JOINED_STAGES = ['JOINED', 'HIRED'];
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

const mayDecide = (user) => !!atsScopeOf(user).global || isBdeTl(user);
const mayAsk = (user) => mayDecide(user) || atsViewRole(user) === 'bde';

async function loadApp(user, id) {
  return prisma.application.findFirst({
    where: { AND: [{ id: String(id || '') }, applicationWhere(user)] },
    include: { candidate: { select: { id: true, name: true } }, requirement: { select: { id: true, title: true, reqCode: true, internal: true, location: true, clientId: true, tlId: true, bdeId: true, recruiterId: true, client: { select: { name: true } } } } },
  });
}

// what this person can be moved to from here
function movesFor(app) {
  if (!app || (app.requirement && app.requirement.internal) || app.hiringType === 'TeamLink Internal Hire') return [];
  if (SELECTED_STAGES.includes(app.stage) && app.joiningStatus !== 'Dropped') return ['JOINED', 'DROPPED'];
  if (JOINED_STAGES.includes(app.stage)) {
    if (app.joiningStatus === JOINING_REPLACEMENT_DUE) return ['REPLACED'];
    if (![JOINING_REPLACED, JOINING_LEFT_AFTER_GUARANTEE].includes(app.joiningStatus)) return ['LEFT'];
  }
  return [];
}

async function allRequests() {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } });
  return rows.map((r) => { try { return JSON.parse(r.value); } catch { return null; } }).filter(Boolean);
}
const save = (r, user) => prisma.appSetting.upsert({
  where: { key: PREFIX + r.id },
  create: { key: PREFIX + r.id, value: JSON.stringify(r), updatedById: user.id, updatedByName: user.name || null },
  update: { value: JSON.stringify(r), updatedById: user.id, updatedByName: user.name || null },
});

async function checkBody(to, b) {
  const out = { note: clip(b.note, 1000) || null };
  // JOINED carries what the Joining screen asks (founder 2026-12-05: "ctc, joining date etc... anni enter cheyyali"): the yearly CTC (checked by
  // utils/ctcCheck.js, an odd figure needs a confirm), the place, the designation and the reporting person
  if (to === 'JOINED') {
    const ctcCheck = require('../utils/ctcCheck'); // eslint-disable-line global-require
    if (ctcCheck.isBlank(b.ctc) || !(Number(b.ctc) > 0)) return { error: 'Enter the CTC (yearly, in rupees).' };
    const problem = await ctcCheck.check(b.ctc, b.confirmCtc);
    if (problem) return { error: problem.body.error, status: problem.status, extra: problem.body };
    out.ctc = Math.round(Number(b.ctc));
    out.location = clip(b.location, 120);
    if (!out.location) return { error: 'Enter the place (city or branch) where the candidate joined.' };
    out.designation = clip(b.designation, 120) || null;
    out.reportingPerson = clip(b.reportingPerson, 120) || null;
    out.reportingContact = clip(b.reportingContact, 160) || null;
  }
  if (to === 'JOINED' || to === 'LEFT') {
    const day = clip(b.day, 10);
    if (!isDay(day)) return { error: to === 'JOINED' ? 'Pick the day the candidate joined.' : 'Pick the day the candidate left.' };
    if (day > todayIst()) return { error: 'The day cannot be a day that has not come yet.' };
    if (day < '2015-01-01') return { error: 'Check the year of that day.' };
    out.day = day;
  }
  if (to === 'DROPPED' || to === 'LEFT') {
    const reason = clip(b.reason, 300);
    if (!reason) return { error: to === 'DROPPED' ? 'Say why the candidate did not join.' : 'Say why the candidate left.' };
    out.reason = reason;
  }
  return out;
}

// is the person already where the request asks? (then Approve only closes the request)
function alreadyAt(app, to) {
  if (to === 'JOINED') return JOINED_STAGES.includes(app.stage);
  if (to === 'DROPPED') return app.joiningStatus === 'Dropped';
  if (to === 'LEFT') return [JOINING_REPLACEMENT_DUE, JOINING_LEFT_AFTER_GUARANTEE, JOINING_REPLACED].includes(app.joiningStatus);
  if (to === 'REPLACED') return app.joiningStatus === JOINING_REPLACED;
  return false;
}
// THE MOVE ITSELF, done as the approver
async function apply(rq, actor) {
  const app = await prisma.application.findUnique({ where: { id: rq.applicationId }, include: { candidate: { select: { name: true } }, requirement: { include: { client: { select: { name: true } } } } } });
  if (!app) return { error: 'That candidate\'s application is no longer there.' };
  // ALREADY THERE (2026-12-05: an Approve went through while the server restarted, so the request was left waiting): the step is done - mark it
  if (alreadyAt(app, rq.to)) return { ok: true, already: true };
  if (!movesFor(app).includes(rq.to)) return { error: `${app.candidate ? app.candidate.name : 'The candidate'} is no longer at a step where this can be done (now: ${app.stage}${app.joiningStatus ? `, ${app.joiningStatus}` : ''}).` };
  const why = `Asked by ${rq.askedByName || 'the BDE'}${rq.note ? `: ${rq.note}` : ''}; approved by ${actor.name || 'the BDE TL'}`;
  if (rq.to === 'JOINED') {
    await prisma.application.update({ where: { id: app.id }, data: { joiningDate: rq.day } }); // the joining record takes the day from here
    const { applyStageMove } = require('./applications'); // eslint-disable-line global-require
    const out = await applyStageMove(actor, app.id, { stage: 'JOINED', comment: why, ...(rq.ctc ? { offeredCtc: rq.ctc, confirmCtc: true } : {}) }, { viaFlow: true });
    if (out.status >= 300) {
      await prisma.application.update({ where: { id: app.id }, data: { joiningDate: app.joiningDate || null } });
      return { error: (out.body && out.body.error) || 'The move to Joined was refused.' };
    }
    await prisma.application.update({ where: { id: app.id }, data: { joinedAt: new Date(`${rq.day}T09:30:00+05:30`) } });
    // the joining record (Joining & Drop): the day, place, designation, reporting person and pay the BDE entered
    try {
      const JD = require('../joindrop/core'); // eslint-disable-line global-require
      const rec = await JD.ensureForApplication(app.id);
      const patch = { joinedOn: rq.day };
      ['location', 'designation', 'reportingPerson', 'reportingContact'].forEach((k) => { if (rq[k]) patch[k] = rq[k]; });
      if (rq.ctc) patch.offeredCtc = rq.ctc;
      if (rec) await JD.correctJoining(rec.id, patch, actor, { from: 'BDE', reason: 'Joining details from the BDE step move' }).catch((e) => { if (!(e && e.status === 409)) throw e; });
    } catch (e) { console.error('[step-requests] joining details:', e.message); } // eslint-disable-line no-console
    return { ok: true };
  }
  if (rq.to === 'DROPPED') {
    await prisma.application.update({ where: { id: app.id }, data: { joiningStatus: 'Dropped' } });
    const r = app.requirement || {};
    await prisma.applicationStageEvent.create({
      data: {
        applicationId: app.id, candidateId: app.candidateId, fromStage: app.stage, toStage: app.stage, action: 'Did not join',
        comment: `${rq.reason}. ${why}`.slice(0, 2000), actorUserId: actor.id, actorName: actor.name, actorRole: actor.atsRole || actor.role, actorSide: 'Internal',
        requirementId: app.requirementId, requirementTitle: r.title || null, clientId: r.clientId || null, clientName: (r.client && r.client.name) || null,
      },
    });
    await require('../utils/dropCancel').onDrop({ applicationId: app.id, userId: actor.id, why: rq.reason }); // eslint-disable-line global-require
    await logAudit({ userId: actor.id, action: 'Did not join', entity: 'Application', entityId: app.id, fromValue: app.joiningStatus || 'Not Scheduled', toValue: 'Dropped', reason: `${rq.reason}. ${why}`.slice(0, 500) });
    return { ok: true };
  }
  const JD = require('../joindrop/core'); // eslint-disable-line global-require
  try {
    if (rq.to === 'LEFT') {
      const rec = await JD.ensureForApplication(app.id);
      if (!rec) return { error: 'The joining record of this candidate could not be found.' };
      await JD.reportDrop(rec.id, { droppedOn: rq.day, reason: rq.reason, details: why }, actor, { from: 'BDE' });
      return { ok: true };
    }
    if (rq.to === 'REPLACED') {
      const rec = await JD.ensureForApplication(app.id);
      if (rec && rec.status === 'Dropped' && rec.replacementStatus && rec.replacementStatus !== 'Closed' && rec.replacementStatus !== 'Not needed') {
        await JD.closeReplacement(rec.id, why, actor, { from: 'BDE' });
      } else {
        await prisma.application.update({ where: { id: app.id }, data: { joiningStatus: JOINING_REPLACED } });
        await logAudit({ userId: actor.id, action: 'Replacement provided', entity: 'Application', entityId: app.id, fromValue: JOINING_REPLACEMENT_DUE, toValue: JOINING_REPLACED, reason: why.slice(0, 500) });
      }
      return { ok: true };
    }
  } catch (e) {
    if (e && e.status) return { error: e.message };
    throw e;
  }
  return { error: 'Unknown step.' };
}

const shape = (r) => ({ ...r, label: LABEL[r.to] || r.to });

// GET /?ids=a,b,c  -> { mayAsk, mayDecide, pending: [requests waiting for these people] }; ?waiting=1 -> every request waiting for a decision
router.get('/', async (req, res, next) => {
  try {
    const all = await allRequests();
    const ids = new Set(String(req.query.ids || '').split(',').map((x) => x.trim()).filter(Boolean));
    let rows = all.filter((r) => r.status === 'PENDING');
    if (ids.size) rows = rows.filter((r) => ids.has(r.applicationId));
    else if (!mayDecide(req.user)) rows = rows.filter((r) => r.askedById === req.user.id);
    // the latest answer per person, so the row can say "Rejected by ..." until something new happens
    const answered = ids.size ? all.filter((r) => ids.has(r.applicationId) && r.status === 'REJECTED').sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt))) : [];
    const lastNo = {}; answered.forEach((r) => { if (!lastNo[r.applicationId]) lastNo[r.applicationId] = shape(r); });
    rows.sort((a, b) => String(a.askedAt).localeCompare(String(b.askedAt)));
    res.json({ mayAsk: mayAsk(req.user), mayDecide: mayDecide(req.user), pending: rows.map(shape), rejected: lastNo });
  } catch (e) { next(e); }
});

// GET /options/:applicationId -> what this person can be moved to
router.get('/options/:applicationId', async (req, res, next) => {
  try {
    const app = await loadApp(req.user, req.params.applicationId);
    if (!app) return res.status(404).json({ error: 'Candidate not found.' });
    res.json({ moves: movesFor(app).map((to) => ({ to, label: LABEL[to] })), stage: app.stage, joiningStatus: app.joiningStatus || null, mayDecide: mayDecide(req.user), defaults: { location: app.requirement.location || '', designation: app.requirement.title || '', ctc: app.offeredCtc || null } });
  } catch (e) { return next(e); }
});

// POST / {applicationId, to, day?, reason?, note?}
router.post('/', async (req, res, next) => {
  try {
    if (!mayAsk(req.user)) return res.status(403).json({ error: 'Moving a candidate after the client\'s answer is for the BDE team.' });
    const b = req.body || {};
    const to = String(b.to || '').toUpperCase();
    if (!LABEL[to]) return res.status(400).json({ error: 'Pick the step: Joined, Dropped, Left or Replaced.' });
    const app = await loadApp(req.user, b.applicationId);
    if (!app) return res.status(404).json({ error: 'Candidate not found, or not in your area.' });
    if (!movesFor(app).includes(to)) return res.status(409).json({ error: `${app.candidate.name} cannot be moved to ${LABEL[to]} from where they are now.` });
    const chk = await checkBody(to, b);
    if (chk.error) return res.status(chk.status || 400).json({ ...(chk.extra || {}), error: chk.error });
    const all = await allRequests();
    if (all.some((r) => r.status === 'PENDING' && r.applicationId === app.id)) return res.status(409).json({ error: `A move for ${app.candidate.name} is already waiting for the BDE TL.` });
    const rq = {
      id: crypto.randomBytes(8).toString('hex'), applicationId: app.id, candidateName: app.candidate.name, requirementTitle: app.requirement.title,
      reqCode: app.requirement.reqCode || null, clientName: (app.requirement.client && app.requirement.client.name) || null, fromStage: app.stage,
      to, ...chk, askedById: req.user.id, askedByName: req.user.name || null, askedAt: new Date().toISOString(), status: 'PENDING',
    };
    // a BDE TL / Admin moving it themselves: applied now
    if (mayDecide(req.user)) {
      const out = await apply(rq, req.user);
      if (out.error) return res.status(409).json({ error: out.error });
      Object.assign(rq, { status: 'APPROVED', decidedById: req.user.id, decidedByName: req.user.name || null, decidedAt: new Date().toISOString(), decisionNote: 'Moved by the BDE TL / Admin directly' });
      await save(rq, req.user);
      return res.status(201).json({ ok: true, applied: true, request: shape(rq), message: `${app.candidate.name}: ${LABEL[to]}. Done.` });
    }
    await save(rq, req.user);
    await logAudit({ userId: req.user.id, action: 'Step move asked (waits for the BDE TL)', entity: 'Application', entityId: app.id, fromValue: app.stage, toValue: LABEL[to], reason: [chk.day, chk.reason, chk.note].filter(Boolean).join(' · ').slice(0, 500) || null });
    const tls = await require('../utils/clientBdes').bdeTlIds().catch(() => []); // eslint-disable-line global-require
    // only the BDE TLs still working here (a relieved one's login is closed)
    const { LEFT } = require('../utils/leftLogin'); // eslint-disable-line global-require
    const working = tls.length ? (await prisma.user.findMany({ where: { id: { in: tls } }, select: { id: true, status: true, employee: { select: { employmentStatus: true } } } })).filter((u) => u.status === 'Active' && !(u.employee && LEFT.includes(u.employee.employmentStatus))).map((u) => u.id) : [];
    await notifyUsers(working, {
      title: `Approve: ${app.candidate.name} → ${LABEL[to]}`,
      message: `${req.user.name || 'The BDE'} asks to move ${app.candidate.name} (${app.requirement.title}${rq.clientName ? `, ${rq.clientName}` : ''}) to ${LABEL[to]}${chk.day ? ` on ${chk.day.split('-').reverse().join('/')}` : ''}${chk.reason ? ` - ${chk.reason}` : ''}. Approve or reject on the Interview Calendar.`,
      exceptUserId: req.user.id, open: '/ats/calendar?approvals=1',
    }).catch(() => null);
    return res.status(201).json({ ok: true, applied: false, request: shape(rq), message: `Sent to the BDE TL. ${app.candidate.name} moves to ${LABEL[to]} once it is approved.` });
  } catch (e) { return next(e); }
});

async function decide(req, res, yes) {
  if (!mayDecide(req.user)) return res.status(403).json({ error: 'Only the BDE TL (or an Admin) approves or rejects these.' });
  const row = await prisma.appSetting.findUnique({ where: { key: PREFIX + String(req.params.id || '').replace(/[^a-f0-9]/gi, '') } });
  if (!row) return res.status(404).json({ error: 'That request is not there.' });
  const rq = JSON.parse(row.value);
  if (rq.status !== 'PENDING') return res.status(409).json({ error: `Already ${String(rq.status).toLowerCase()} by ${rq.decidedByName || 'someone'}.` });
  const note = clip(req.body && req.body.note, 500) || null;
  if (!yes && !note) return res.status(400).json({ error: 'Say why it is rejected, so the BDE knows.' });
  let already = false;
  if (yes) {
    const out = await apply(rq, req.user);
    if (out.error) return res.status(409).json({ error: out.error });
    already = !!out.already;
  }
  Object.assign(rq, { status: yes ? 'APPROVED' : 'REJECTED', decidedById: req.user.id, decidedByName: req.user.name || null, decidedAt: new Date().toISOString(), decisionNote: note });
  await save(rq, req.user);
  await logAudit({ userId: req.user.id, action: yes ? 'Step move approved' : 'Step move rejected', entity: 'Application', entityId: rq.applicationId, fromValue: rq.fromStage, toValue: LABEL[rq.to], reason: note || `Asked by ${rq.askedByName || 'the BDE'}` });
  await notifyUsers([rq.askedById], {
    title: `${yes ? 'Approved' : 'Rejected'}: ${rq.candidateName} → ${LABEL[rq.to]}`,
    message: `${req.user.name || 'The BDE TL'} ${yes ? 'approved' : 'rejected'} moving ${rq.candidateName} to ${LABEL[rq.to]}${note ? `: ${note}` : '.'}`,
    open: '/ats/calendar',
  }).catch(() => null);
  return res.json({ ok: true, request: shape(rq), message: yes ? (already ? `${rq.candidateName} is already ${LABEL[rq.to]}. The request is closed.` : `${rq.candidateName}: ${LABEL[rq.to]}. Done.`) : `Rejected. ${rq.askedByName || 'The BDE'} is told.` });
}
router.post('/:id/approve', async (req, res, next) => { try { await decide(req, res, true); } catch (e) { next(e); } });
router.post('/:id/reject', async (req, res, next) => { try { await decide(req, res, false); } catch (e) { next(e); } });

// the asker takes it back while it waits
router.post('/:id/cancel', async (req, res, next) => {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: PREFIX + String(req.params.id || '').replace(/[^a-f0-9]/gi, '') } });
    if (!row) return res.status(404).json({ error: 'That request is not there.' });
    const rq = JSON.parse(row.value);
    if (rq.status !== 'PENDING') return res.status(409).json({ error: 'It is already decided.' });
    if (rq.askedById !== req.user.id && !mayDecide(req.user)) return res.status(403).json({ error: 'Only the person who asked can take it back.' });
    Object.assign(rq, { status: 'CANCELLED', decidedById: req.user.id, decidedByName: req.user.name || null, decidedAt: new Date().toISOString() });
    await save(rq, req.user);
    return res.json({ ok: true, message: 'Taken back.' });
  } catch (e) { return next(e); }
});

module.exports = router;
module.exports.movesFor = movesFor;

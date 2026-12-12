// ---------------------------------------------------------------------------
// CLIENT PORTAL and CANDIDATE PORTAL — the two screens people OUTSIDE the
// company sign in to (user notes #4, points 3–4).
//
//   GET  /api/portal/client                    the client's whole portal
//   GET  /api/portal/client/resume/:appId      a shared candidate's resume
//   GET  /api/portal/candidate                 the candidate's whole portal
//   PUT  /api/portal/candidate                 edit their own basics
//   POST /api/portal/candidate/resume          upload their resume (PDF)
//   GET  /api/portal/candidate/resume          download their own resume
//   POST /api/portal/candidate/apply/:reqId    apply to an open job
//   GET  /api/portal/access/:kind/:id          does this client/candidate have a login?
//   POST /api/portal/invite/:kind/:id          "Invite to portal" (set-password link)
//   POST /api/portal/public/claim              a candidate asks for their sign-in link
//
// WHAT AN OUTSIDER NEVER GETS, BY CONSTRUCTION: every field below is picked
// by name — nothing is spread from a row. So there is no recruiter / TL / BDE
// name, no internal note, no internal stage code, no AI score, no match
// score, no fee or salary band, no other client and no other candidate
// anywhere in these payloads. The client's decisions themselves go through
// the existing POST /api/job-portal/client/applications/:id/decision.
// ---------------------------------------------------------------------------

const express = require('express');
const fs = require('fs');
const prisma = require('../db');
const { requireAuth, can } = require('../middleware/auth');
const { CLIENT_SHARED_STAGES, candidateWhere, invoiceWhere } = require('../utils/scope');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const {
  REQUIREMENT_LIVE_STATUSES, requirementIsLive, normalizeAgreementStatus, PORTAL_APPLICATION_SOURCE,
} = require('../utils/atsVocab');
const attachments = require('../utils/attachments');
const { portalLoginFor, loginSummary, inviteToPortal } = require('../utils/portalAccess');
const CT = require('../utils/clientPortalTypes'); // the tick boxes of a client login (2026-10-09)

const router = express.Router();
const wrap = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };

const isClientLogin = (u) => !!u && (u.role === 'CLIENT' || u.atsRole === 'CLIENT') && !!u.clientId;
const isCandidateLogin = (u) => !!u && (u.role === 'CANDIDATE' || u.atsRole === 'CANDIDATE') && !!u.candidateId;

// A stored resume file is recorded on its CandidateDocument as "file:<name>".
// (CandidateDocument has no file column; `note` carries the reference, and
// attachments.resolveStored() re-validates it before any read.)
const FILE_PREFIX = 'file:';
const storedOf = (doc) => (doc && doc.note && doc.note.startsWith(FILE_PREFIX) ? doc.note.slice(FILE_PREFIX.length) : null);

// ---- Plain words -----------------------------------------------------------
// The candidate is never shown an internal stage code or who is holding
// their profile — just where it stands, in words anyone understands.
function candidateStatus(stage, app) {
  switch (stage) {
    case 'AI_INTERVIEW_REQUIRED':
    case 'AI_INTERVIEW_SCHEDULED':
      return { label: 'AI interview pending', tone: 'amber' };
    case 'SHARED_WITH_CLIENT': case 'CLIENT_REVIEW': case 'CLIENT_SHORTLISTED':
      return { label: 'Shared with employer', tone: 'blue' };
    case 'INTERVIEW_SCHEDULED':
      return { label: 'Interview scheduled', tone: 'blue' };
    case 'INTERVIEW_COMPLETED':
      return { label: 'Interview done — waiting for result', tone: 'amber' };
    case 'SELECTED': return { label: 'Selected', tone: 'green' };
    case 'OFFER': return { label: 'Offer made', tone: 'green' };
    case 'OFFER_ACCEPTED':
      return { label: app && app.joiningDate ? 'Offer accepted — joining scheduled' : 'Offer accepted', tone: 'green' };
    case 'JOINED': case 'HIRED': return { label: 'Joined', tone: 'green' };
    case 'REJECTED': return { label: 'Not selected', tone: 'red' };
    case 'HOLD': return { label: 'On hold', tone: 'amber' };
    default: return { label: 'Under review', tone: 'blue' };
  }
}

// The client's words for where a SHARED candidate stands.
function clientStatus(stage, lastClientDecision) {
  if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage)) {
    if (lastClientDecision === 'HOLD') return { label: 'On hold (your decision)', tone: 'amber', decide: true };
    return { label: 'Waiting for your review', tone: 'amber', decide: true };
  }
  switch (stage) {
    case 'CLIENT_SHORTLISTED': return { label: 'Shortlisted by you — interview being arranged', tone: 'blue', decide: true };
    case 'INTERVIEW_SCHEDULED': return { label: 'Interview scheduled', tone: 'blue', decide: false };
    case 'INTERVIEW_COMPLETED': return { label: 'Interview done — your feedback / decision', tone: 'amber', decide: false };
    case 'SELECTED': return { label: 'Selected', tone: 'green', decide: false };
    case 'OFFER': return { label: 'Offer made', tone: 'green', decide: false };
    case 'OFFER_ACCEPTED': return { label: 'Offer accepted', tone: 'green', decide: false };
    case 'JOINED': case 'HIRED': return { label: 'Joined', tone: 'green', decide: false };
    case 'REJECTED': return { label: lastClientDecision === 'REJECT' ? 'Rejected by you' : 'Not continuing', tone: 'red', decide: false };
    case 'HOLD': return { label: 'On hold', tone: 'amber', decide: false };
    default: return { label: 'With TeamLink', tone: 'grey', decide: false };
  }
}

const REQ_STATUS_WORDS = (status) => {
  if (requirementIsLive(status)) return 'Open';
  if (status === 'ON_HOLD') return 'On hold';
  if (status === 'CLOSED' || status === 'Closed') return 'Closed';
  // A request the client just sent: TeamLink has not opened it yet (2026-10-09).
  if (status === 'DRAFT') return 'Sent — waiting for confirmation';
  if (status === 'AGREEMENT_CHECK') return 'Waiting for the agreement';
  return 'Being set up';
};

const AGREEMENT_WORDS = {
  DRAFT: 'Being prepared', SENT: 'Sent to you — waiting for your signature', VIEWED: 'Opened — waiting for your signature',
  CLIENT_CONFIRMATION_PENDING: 'Waiting for your confirmation', CONFIRMED: 'Confirmed', SIGNED: 'Signed',
  ACTIVE: 'Active', CANCELLED: 'Cancelled', EXPIRED: 'Expired', REJECTED: 'Returned by you',
};

const JOINED = ['JOINED', 'HIRED'];
const SELECTED = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const isAiInterview = (a) => /ai/i.test(String(a.interviewType || '')) && /interview/i.test(String(a.interviewType || ''));

function interviewOf(a, { forCandidate } = {}) {
  if (!a.interviewAt || isAiInterview(a)) return null;
  const st = String(a.interviewStatus || 'SCHEDULED').toUpperCase();
  const words = {
    SCHEDULED: 'Scheduled', CONFIRMED: 'Confirmed', RESCHEDULED: 'Rescheduled', STARTED: 'In progress',
    COMPLETED: 'Completed', CANCELLED: 'Cancelled', NO_SHOW: forCandidate ? 'Missed' : 'Candidate did not attend',
  };
  return {
    at: a.interviewAt,
    round: a.interviewRound || 1,
    kind: forCandidate ? 'Interview' : (a.interviewType || 'Interview'),
    mode: a.interviewMode || null,
    location: a.interviewLocation || null,
    link: a.interviewMeetingLink || null,
    status: words[st] || 'Scheduled',
    upcoming: new Date(a.interviewAt) >= new Date(new Date().toDateString()) && !['CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(st),
  };
}

// ===========================================================================
// CLIENT PORTAL
// ===========================================================================
router.get('/client', requireAuth, wrap(async (req, res) => {
  const u = req.user;
  // A login WITHOUT the "See our jobs and candidates" tick (Billing is the old
  // example: invoices only) gets a short page: no jobs, no candidates, no
  // interviews — only what its other ticks allow. utils/clientPortalTypes.js
  // refuses every other feature in can().
  const caps = isClientLogin(u) ? CT.capsOf(u) : null;
  if (caps && !caps.includes('VIEW')) {
    const invoicesOnly = caps.length === 1 && caps[0] === 'INVOICES';
    if (caps.includes('INVOICES') && !(await can(u, 'accounts', 'accounts', 'Invoices', 'view'))) return res.status(403).json({ error: 'Invoices are not part of your access yet — ask TeamLink.' });
    const c = await prisma.client.findUnique({
      where: { id: u.clientId },
      select: { id: true, name: true, legalName: true, clientCode: true, gst: true, agreementId: true, agreementStatus: true, agreementStart: true, agreementEnd: true, agreementSignedAt: true },
    });
    if (!c) return res.status(404).json({ error: 'Your company record was not found — contact TeamLink.' });
    const rows = caps.includes('INVOICES') ? await prisma.invoice.findMany({
      where: { AND: [invoiceWhere(u), { clientId: u.clientId }] },
      select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, amount: true, gst: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }).catch(() => []) : null;
    const agStatusL = normalizeAgreementStatus(c.agreementStatus);
    const agreementL = caps.includes('AGREEMENT') && (c.agreementId || agStatusL !== 'DRAFT') ? {
      id: c.agreementId, status: AGREEMENT_WORDS[agStatusL] || agStatusL,
      needsYou: ['SENT', 'VIEWED', 'CLIENT_CONFIRMATION_PENDING'].includes(agStatusL),
      start: c.agreementStart, end: c.agreementEnd, signedAt: c.agreementSignedAt, viewPath: `/agreements/${c.id}`,
    } : null;
    return res.json({
      limited: true,
      billingOnly: invoicesOnly,
      portalType: u.portalType || null,
      portalCaps: caps,
      company: { name: c.name, legalName: c.legalName, clientCode: c.clientCode, gst: c.gst },
      invoices: rows,
      agreement: agreementL,
      permissions: { request: await can(u, 'ats', 'requirements', 'Requirement Request', 'create') },
    });
  }
  if (!isClientLogin(u) || !(await can(u, 'ats', 'requirements', 'Client Job Portal', 'view'))) {
    return res.status(403).json({ error: 'The client portal is for client logins.' });
  }
  const clientId = u.clientId;
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: {
      id: true, name: true, legalName: true, clientCode: true, industry: true, location: true, website: true, status: true, bdeOwner: true, ownerDepartment: true,
      contactName: true, contactDesignation: true, contactEmail: true, contactPhone: true,
      houseNumber: true, street: true, area: true, landmark: true, state: true, pincode: true, country: true,
      gst: true, pan: true,
      agreementId: true, agreementStatus: true, agreementStart: true, agreementEnd: true, agreementSignedAt: true, agreementActivatedAt: true,
    },
  });
  if (!client) return res.status(404).json({ error: 'Your company record was not found — contact TeamLink.' });

  const reqWhere = { clientId, internal: false };
  const requirements = await prisma.requirement.findMany({
    where: reqWhere,
    select: {
      id: true, reqCode: true, title: true, department: true, location: true, openings: true, status: true,
      experience: true, employmentType: true, workMode: true, createdAt: true, portalPublished: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const reqIds = requirements.map((r) => r.id);
  await require('../utils/joinedRule').refresh().catch(() => null); // eslint-disable-line global-require
  const apps = reqIds.length ? await prisma.application.findMany({
    where: { requirementId: { in: reqIds } },
    select: {
      id: true, stage: true, requirementId: true, candidateId: true, createdAt: true, updatedAt: true,
      interviewAt: true, interviewStatus: true, interviewRound: true, interviewType: true, interviewMode: true,
      interviewLocation: true, interviewMeetingLink: true, joiningDate: true, joiningStatus: true, joinedAt: true, offerStatus: true,
      candidate: {
        select: {
          id: true, name: true, experienceYears: true, location: true, skills: true, currentDesignation: true,
          currentCompany: true, education: true, noticePeriod: true, resumeName: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
  }) : [];

  // SHARED = at, or ever reached, a stage the client is shown (the same rule
  // routes/jobPortal.js and routes/candidates.js apply).
  const events = apps.length ? await prisma.applicationStageEvent.findMany({
    where: { applicationId: { in: apps.map((a) => a.id) }, OR: [{ toStage: { in: CLIENT_SHARED_STAGES } }, { actorSide: 'Client' }] },
    select: { applicationId: true, toStage: true, action: true, actorSide: true, createdAt: true, comment: true, reasonCategory: true },
    orderBy: { createdAt: 'asc' },
  }) : [];
  const sharedAt = new Map();
  const clientEvents = new Map();
  events.forEach((e) => {
    if (CLIENT_SHARED_STAGES.includes(e.toStage) && !sharedAt.has(e.applicationId)) sharedAt.set(e.applicationId, e.createdAt);
    if (e.actorSide === 'Client') {
      if (!clientEvents.has(e.applicationId)) clientEvents.set(e.applicationId, []);
      clientEvents.get(e.applicationId).push(e);
    }
  });
  const shared = apps.filter((a) => CLIENT_SHARED_STAGES.includes(a.stage) || sharedAt.has(a.id));

  const decisionCode = (action) => {
    const s = String(action || '');
    if (/shortlist/i.test(s)) return 'SHORTLIST';
    if (/reject/i.test(s)) return 'REJECT';
    if (/hold/i.test(s)) return 'HOLD';
    if (/interview/i.test(s)) return 'REQUEST_INTERVIEW';
    return null;
  };

  // Only a resume the candidate or the recruiter did NOT mark internal.
  const resumeDocs = shared.length ? await prisma.candidateDocument.findMany({
    where: { candidateId: { in: [...new Set(shared.map((a) => a.candidateId))] }, docType: 'Resume', internalOnly: false },
    select: { candidateId: true, name: true, note: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  }) : [];
  const resumeOf = new Map();
  resumeDocs.forEach((d) => { if (!resumeOf.has(d.candidateId)) resumeOf.set(d.candidateId, d); });
  // resume_ (user decision 2026-10-03): a client sees ONLY the EDITED resume
  // (TeamLink format, contact details removed) — never the original upload.
  const editedResumes = shared.length ? await prisma.candidateResume.findMany({
    where: { candidateId: { in: [...new Set(shared.map((a) => a.candidateId))] }, kind: 'EDITED', file: { not: null }, hiddenAt: null },
    select: { candidateId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  }) : [];
  const editedOf = new Map();
  editedResumes.forEach((r) => { if (!editedOf.has(r.candidateId)) editedOf.set(r.candidateId, r); });

  // Their OWN feedback records (kind Client, this client) — never the panel's.
  const feedback = shared.length ? await prisma.interviewFeedback.findMany({
    where: { applicationId: { in: shared.map((a) => a.id) }, kind: 'Client', clientId },
    select: { applicationId: true, overall: true, recommendation: true, updatedAt: true },
  }) : [];
  const feedbackOf = new Map(feedback.map((f) => [f.applicationId, f]));

  const reqById = new Map(requirements.map((r) => [r.id, r]));
  const candidates = shared.map((a) => {
    const mine = clientEvents.get(a.id) || [];
    const lastDecision = mine.length ? decisionCode(mine[mine.length - 1].action) : null;
    // the client's own people who joined and then left read "Dropped" (the stage code stays Joined)
    const st = require('../utils/atsVocab').leftAfterJoining(a) ? { label: 'Dropped', tone: 'red', decide: false } : clientStatus(a.stage, lastDecision); // eslint-disable-line global-require
    const fb = feedbackOf.get(a.id);
    return {
      applicationId: a.id,
      candidateId: a.candidateId,
      name: a.candidate.name,
      experienceYears: a.candidate.experienceYears,
      location: a.candidate.location,
      skills: a.candidate.skills,
      currentRole: [a.candidate.currentDesignation, a.candidate.currentCompany].filter(Boolean).join(' · ') || null,
      education: a.candidate.education,
      noticePeriod: a.candidate.noticePeriod,
      requirementId: a.requirementId,
      requirement: reqById.get(a.requirementId) ? reqById.get(a.requirementId).title : null,
      status: st.label,
      tone: st.tone,
      // Shortlist / Hold / Reject / Request Interview are offered while the
      // profile is in the client's own review; the API re-checks.
      canDecide: st.decide,
      canShortlist: ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(a.stage),
      sharedAt: sharedAt.get(a.id) || a.createdAt,
      interview: interviewOf(a),
      resume: editedOf.has(a.candidateId) ? { name: `${a.candidate.name} - Resume (TeamLink).pdf`, downloadable: true } : null,
      yourDecisions: mine.map((e) => ({ decision: decisionCode(e.action), label: e.action, note: e.comment || e.reasonCategory || null, at: e.createdAt })),
      yourFeedback: fb ? { recommendation: fb.recommendation, comment: fb.overall, at: fb.updatedAt } : null,
    };
  });

  // Who looks after this client at TeamLink: "Name · Position" (user, 2026-10-09).
  // eslint-disable-next-line global-require
  const bdeDir = await require('../utils/bdeSeats').bdeDirectory();
  // THE CLIENT SEES ITS ACCOUNT MANAGER, NEVER "former BDE" (founder 2026-12-04, the client portal review: "Never show 'former BDE' to the client.
  // Display the currently assigned Account Manager with contact details"): the saved BDE while they still work here, else the BDE who covers
  // the client's department now, else the BDE TL. Name, phone and e-mail only; no internal seat words.
  const yourContact = await (async () => {
    const { canonicalDepartment } = require('../utils/bdeDesk'); // eslint-disable-line global-require
    const saved = client.bdeOwner ? bdeDir.infoFor(client.bdeOwner) : null;
    let who = saved && !saved.former ? saved : null;
    if (!who) {
      const dep = canonicalDepartment(client.ownerDepartment || '');
      const live = bdeDir.all().filter((i) => i.active !== false);
      who = live.find((i) => !i.isTl && dep && canonicalDepartment(i.desk || '') === dep) || live.find((i) => i.isTl) || null;
    }
    if (!who && client.bdeOwner && !(saved && saved.former)) return { name: client.bdeOwner, label: client.bdeOwner, title: 'Account manager' };
    if (!who) return null;
    let phone = null; let email = null;
    try {
      const emp = who.employeeId
        ? await prisma.employee.findUnique({ where: { id: who.employeeId }, select: { phone: true, email: true, user: { select: { email: true } } } })
        : (who.userId ? await prisma.employee.findFirst({ where: { userId: who.userId }, select: { phone: true, email: true, user: { select: { email: true } } } }) : null);
      const usr = !emp && who.userId ? await prisma.user.findUnique({ where: { id: who.userId }, select: { email: true } }) : null;
      phone = (emp && emp.phone) || null;
      email = (emp && ((emp.user && emp.user.email) || emp.email)) || (usr && usr.email) || null;
    } catch { /* the name alone still helps */ }
    return { name: who.name, title: 'Account manager', phone, email, label: [who.name, phone, email].filter(Boolean).join(' · ') };
  })();
  const count = (reqId, pred) => shared.filter((a) => a.requirementId === reqId && pred(a)).length;
  const reqRows = requirements.map((r) => {
    const joined = count(r.id, (a) => JOINED.includes(a.stage) && !require('../utils/joinedRule').excluded(a.id)); // eslint-disable-line global-require
    return {
      id: r.id,
      reqCode: r.reqCode,
      title: r.title,
      department: r.department,
      location: r.location,
      experience: r.experience,
      employmentType: r.employmentType,
      workMode: r.workMode,
      openings: r.openings || 1,
      filled: joined,
      openLeft: Math.max(0, (r.openings || 1) - joined),
      status: REQ_STATUS_WORDS(r.status),
      // A Draft is a request still to be checked and opened by TeamLink.
      waitingForTeamLink: r.status === 'DRAFT',
      handledBy: yourContact ? yourContact.name : null,
      live: requirementIsLive(r.status),
      raisedAt: r.createdAt,
      // REQUIREMENT AGEING (founder ATS audit 2026-11-17): "Open for N days" on every live requirement the client sees - the same
      // count the TeamLink requirement list shows (days since it was raised, routes/requirements.js daysOpen).
      openDays: requirementIsLive(r.status) && r.createdAt ? Math.max(0, Math.floor((Date.now() - new Date(r.createdAt).getTime()) / 86400000)) : null,
      shared: count(r.id, () => true),
      waitingForYou: count(r.id, (a) => ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(a.stage)),
      interviews: count(r.id, (a) => ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(a.stage)),
      selected: count(r.id, (a) => SELECTED.includes(a.stage)),
      joined,
    };
  });

  const interviews = candidates.filter((c) => c.interview).map((c) => ({
    applicationId: c.applicationId, candidate: c.name, requirement: c.requirement, ...c.interview,
  })).sort((x, y) => new Date(x.at) - new Date(y.at));
  // ONE NUMBER (founder 2026-12-12: "interviews count, selected count tally avtledhu"): a requirement's Interviews = the people of it who had
  // an interview (the same people the Interviews list shows, 47 = the sum of the column), not only the ones whose step is interview today
  reqRows.forEach((r) => { r.interviews = candidates.filter((c) => c.requirementId === r.id && c.interview).length; });

  const hires = shared.filter((a) => SELECTED.includes(a.stage) || JOINED.includes(a.stage)).map((a) => ({
    applicationId: a.id,
    candidate: a.candidate.name,
    requirement: reqById.get(a.requirementId) ? reqById.get(a.requirementId).title : null,
    status: JOINED.includes(a.stage) ? require('../utils/atsVocab').stepShown(a, 'Joined') : (a.stage === 'OFFER_ACCEPTED' ? 'Offer accepted' : a.stage === 'OFFER' ? 'Offer made' : 'Selected'),
    joiningDate: a.joiningDate || null,
    joinedAt: a.joinedAt || null,
  }));

  // Invoices ONLY where the app already exposes them to this login
  // (accounts / Invoices / view — a client holds it only if Billing access was
  // granted on Administration → Users). Otherwise the section is absent.
  let invoices = null;
  if (await can(u, 'accounts', 'accounts', 'Invoices', 'view')) {
    const rows = await prisma.invoice.findMany({
      where: { AND: [invoiceWhere(u), { clientId }] },
      select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, amount: true, gst: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }).catch(() => null);
    invoices = rows;
  }

  const agStatus = normalizeAgreementStatus(client.agreementStatus);
  // signed agreement files kept on this client (imported copies) - the agreement card must show for them too
  const signedFileCount = await prisma.clientDocument.count({ where: { clientId: client.id, kind: 'AGREEMENT_SIGNED' } }).catch(() => 0);
  const address = [client.houseNumber, client.street, client.area, client.landmark, client.location, client.state, client.pincode]
    .filter(Boolean).join(', ');
  res.json({
    yourContact,
    company: {
      name: client.name,
      legalName: client.legalName,
      clientCode: client.clientCode,
      industry: client.industry,
      location: client.location,
      address: address || null,
      website: client.website,
      gst: client.gst,
      pan: client.pan,
      status: client.status || 'Active',
      contact: { name: client.contactName, designation: client.contactDesignation, email: client.contactEmail, phone: client.contactPhone },
    },
    requirements: reqRows,
    candidates,
    interviews,
    hires,
    // 2026-10-13: offers and joining letters (client hiring): the client's own letters, the candidate's answer,
    // the joining confirmation. Actions only with the OFFERS tick (default OFF).
    offers: await offersPayload(u, shared, reqById),
    // The agreement VIEW / e-sign screen belongs to the Client 360 → Agreement
    // tab (the agreement workflow's own screen); this is only its summary.
    agreement: !CT.hasCap(u, 'AGREEMENT') ? null : client.agreementId || agStatus !== 'DRAFT' || signedFileCount > 0 ? {
      id: client.agreementId,
      signedFiles: signedFileCount,
      status: agStatus === 'DRAFT' && signedFileCount > 0 && !client.agreementId ? 'Signed copy on file' : (AGREEMENT_WORDS[agStatus] || agStatus),
      needsYou: ['SENT', 'VIEWED', 'CLIENT_CONFIRMATION_PENDING'].includes(agStatus),
      start: client.agreementStart,
      end: client.agreementEnd,
      signedAt: client.agreementSignedAt,
      activatedAt: client.agreementActivatedAt,
      // 2026-10-05: the client's own agreement screen (view + PDF; a client
      // login cannot open /clients). signPath = the link page while it waits.
      viewPath: `/agreements/${client.id}`,
      // eslint-disable-next-line global-require
      signPath: ['SENT', 'VIEWED', 'CLIENT_CONFIRMATION_PENDING'].includes(agStatus) ? (await (async () => { const full = await prisma.client.findUnique({ where: { id: client.id } }); const sg = require('../utils/agreementSigning'); return sg.linkState(full).ok ? sg.pathFor(full) : null; })()) : null,
    } : null,
    invoices,
    totals: {
      openRequirements: reqRows.filter((r) => r.live).length,
      openings: reqRows.filter((r) => r.live).reduce((n, r) => n + r.openLeft, 0),
      waitingForYou: candidates.filter((c) => /Waiting for your review|On hold \(your/.test(c.status)).length,
      upcomingInterviews: interviews.filter((i) => i.upcoming).length,
      selected: shared.filter((a) => SELECTED.includes(a.stage)).length, // selected / offer, not joined: a person who joined and left is Dropped, not here
      joined: hires.filter((h) => h.status === 'Joined').length,
      // the client portal review (founder 2026-12-04): what is waiting on the client, and the all-time totals the tabs list
      feedbackPending: candidates.filter((c) => /^Interview done/.test(c.status || '') && !c.yourFeedback).length,
      shared: candidates.length,
      interviewsAll: interviews.length,
      interviewsHeld: interviews.filter((i) => !i.upcoming && !/cancelled|did not attend|missed/i.test(String(i.status || ''))).length,
      offersMade: hires.filter((h) => h.status === 'Offer made').length,
      offersAccepted: hires.filter((h) => h.status === 'Offer accepted').length,
      hiresAll: hires.length,
    },
    // What this login may DO (the ticks); the server re-checks every one.
    permissions: {
      decide: await can(u, 'ats', 'requirements', 'Client Job Portal', 'edit'),
      shortlist: CT.hasCap(u, 'DECIDE'),
      interview: CT.hasCap(u, 'INTERVIEW'),
      feedback: CT.hasCap(u, 'FEEDBACK') && await can(u, 'ats', 'interviews', 'Client Feedback', 'create'),
      request: await can(u, 'ats', 'requirements', 'Requirement Request', 'create'),
      offers: offersTick(u),
    },
    portalCaps: CT.capsOf(u),
    // Reviewer / Viewer (spec B1), null for an older login; drives the first-login guide.
    portalType: u.portalType || null,
  });
}));

// CLIENT REPORTS (per-role spec 2026-10-03): the client's own company
// numbers — open requirements, candidates sent, decisions waiting,
// interviews, selected, joined. Only what was shared with them.
router.get('/client/reports', requireAuth, wrap(async (req, res) => {
  const u = req.user;
  if (!isClientLogin(u) || !(await can(u, null, 'reports', 'Client Reports', 'view'))) {
    return res.status(403).json({ error: 'Reports are not part of your access.' });
  }
  // eslint-disable-next-line global-require
  const own = require('../utils/ownResults');
  const report = await own.clientReport(u, req.query || {});
  if (String((req.query || {}).format || '') === 'csv') {
    if (!(await can(u, null, 'reports', 'Client Reports', 'export'))) return res.status(403).json({ error: 'Download is not part of your access.' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="company-report.csv"');
    return res.send(own.toCsvRows(report));
  }
  return res.json(report);
}));

// NEW REQUIREMENT REQUEST (per-role spec 2026-10-03): the client asks for a
// new hire from the portal. Saved as a DRAFT TeamLink reviews and opens
// (utils/requirementRequest.js) — never live by itself.
// QUICK FILL (founder 2026-11-04): a few words -> the request form filled in (title, skills,
// experience, place, pay, openings, joining time and a job description). Nothing is saved here:
// the client checks the form and presses Send (below). utils/requestAutoFill.js.
router.post('/client/requirement-requests/auto-fill', requireAuth, wrap(async (req, res) => {
  const u = req.user;
  if (!isClientLogin(u) || !(await can(u, 'ats', 'requirements', 'Requirement Request', 'create'))) {
    return res.status(403).json({ error: 'Requesting a new requirement is not part of your access.' });
  }
  const client = await prisma.client.findUnique({ where: { id: u.clientId }, select: { name: true, location: true } });
  const places = ((await require('../utils/jobLocations').list()).locations || []).map((p) => p.name); // eslint-disable-line global-require
  const out = await require('../utils/requestAutoFill').fill(req.body && req.body.text, { clientName: client && client.name, places }); // eslint-disable-line global-require
  if (out.error) return res.status(400).json({ error: out.error });
  return res.json(out);
}));

router.post('/client/requirement-requests', requireAuth, wrap(async (req, res) => {
  const u = req.user;
  if (!isClientLogin(u) || !u.clientId || !(await can(u, 'ats', 'requirements', 'Requirement Request', 'create'))) {
    return res.status(403).json({ error: 'Requesting a new requirement is not part of your access.' });
  }
  // eslint-disable-next-line global-require
  const out = await require('../utils/requirementRequest').createRequirementRequest({ ...(req.body || {}), clientId: u.clientId }, { user: u, via: 'Client portal' });
  return res.status(out.status).json(out.body);
}));

// ---------------------------------------------------------------------------
// OFFERS AND JOINING LETTERS (client hiring, 2026-10-13). The client's own letters; utils/clientTrack.js has the rules.
//   POST /client/offers/:applicationId/release        multipart: file + joiningDate, designation, location, validUntil, notes, offeredCtc
//   POST /client/offers/:applicationId/acknowledge    "I have seen that the candidate accepted"
//   POST /client/joining/:applicationId/release       multipart: file + joiningDate, joiningTime, place, reportingPerson, notes
//   POST /client/joining/:applicationId/joined        "The candidate joined" (on or after the joining date)
//   GET  /client/letters/:applicationId/:kind         the client's own letter file (offer | joining)
// Only with the OFFERS tick. An older login (no ticks at all) does NOT get it: the tick is OFF unless given.
// ---------------------------------------------------------------------------
const CTK = require('../utils/clientTrack');
const offersTick = (u) => isClientLogin(u) && (CT.capsOf(u) || []).includes('OFFERS');
const OFFER_STEPS = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];

async function offersPayload(u, shared, reqById) {
  const rows = shared.filter((a) => OFFER_STEPS.includes(a.stage));
  if (!rows.length) return [];
  const all = await CTK.loadAll();
  const tick = offersTick(u);
  const today = CTK.today();
  return rows.map((a) => {
    const t = all.get(a.id) || null;
    const shape = CTK.shapeForClient(a, t);
    const o = t && t.offer;
    const j = t && t.joining;
    const accepted = ['ACCEPTED', 'ACKNOWLEDGED'].includes(o && o.state) || a.stage === 'OFFER_ACCEPTED';
    const joinDate = (j && j.joiningDate) || a.joiningDate || null;
    return {
      applicationId: a.id,
      candidate: a.candidate.name,
      requirement: reqById.get(a.requirementId) ? reqById.get(a.requirementId).title : null,
      status: shape.state.label,
      statusCode: shape.state.code,
      tone: shape.state.tone,
      offer: shape.offer,
      joining: shape.joining,
      joiningDate: joinDate,
      joinedAt: a.joinedAt || null,
      // What this login may press now (the server checks again).
      canReleaseOffer: tick && ['SELECTED', 'OFFER'].includes(a.stage) && !accepted,
      canAcknowledge: tick && !!o && o.state === 'ACCEPTED',
      canReleaseJoining: tick && a.stage === 'OFFER_ACCEPTED' && !(j && j.state === 'CONFIRMED'),
      canMarkJoined: tick && a.stage === 'OFFER_ACCEPTED' && !!j && ['SHARED', 'CONFIRMED'].includes(j.state) && (!joinDate || joinDate <= today),
    };
  });
}

async function clientOfferApp(req, res, kind) {
  const u = req.user;
  if (!isClientLogin(u)) { res.status(403).json({ error: 'The client portal is for client logins.' }); return null; }
  if (kind !== 'view' && !offersTick(u)) { res.status(403).json({ error: 'Sending offer and joining letters is not part of your access yet. Ask TeamLink to switch it on.' }); return null; }
  if (!CT.hasCap(u, 'VIEW')) { res.status(403).json({ error: 'Seeing candidates is not part of your access.' }); return null; }
  const app = await prisma.application.findFirst({
    where: { id: req.params.applicationId, requirement: { clientId: u.clientId, internal: false } },
    include: { candidate: true, requirement: { include: { client: true, recruiter: true, bde: true } } },
  });
  if (!app || !OFFER_STEPS.includes(app.stage)) { res.status(404).json({ error: 'Candidate not found' }); return null; }
  return app;
}
const clientSend = (res, err) => {
  if (err instanceof CTK.Bad) return res.status(err.status).json({ error: err.message });
  console.error('[portal offers]', err); // eslint-disable-line no-console
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
};
async function clientUpload(req) {
  try { return await attachments.parseMultipart(req); } catch (err) {
    throw new CTK.Bad(err.code === 'TOO_LARGE' ? attachments.MESSAGE.TOO_LARGE : err.code === 'NOT_MULTIPART' ? attachments.MESSAGE.NOT_MULTIPART : 'The upload could not be read. Please try again.');
  }
}
const offerWords = async (req, app, message) => {
  const fresh = await CTK.loadApp(app.id);
  const rows = await offersPayload(req.user, [fresh], new Map([[fresh.requirementId, fresh.requirement]]));
  return { ok: true, message, offer: rows[0] || null };
};

router.post('/client/offers/:applicationId/release', requireAuth, wrap(async (req, res) => {
  try {
    const app = await clientOfferApp(req, res, 'act');
    if (!app) return undefined;
    const up = await clientUpload(req);
    await CTK.release('offer', app, { actor: req.user, fields: up.fields, file: up.file });
    return res.json(await offerWords(req, app, 'Offer letter released. TeamLink will share it with the candidate.'));
  } catch (err) { return clientSend(res, err); }
}));
router.post('/client/offers/:applicationId/acknowledge', requireAuth, wrap(async (req, res) => {
  try {
    const app = await clientOfferApp(req, res, 'act');
    if (!app) return undefined;
    await CTK.acknowledge(app, { actor: req.user });
    return res.json(await offerWords(req, app, 'Thank you. You can now send the joining letter.'));
  } catch (err) { return clientSend(res, err); }
}));
router.post('/client/joining/:applicationId/release', requireAuth, wrap(async (req, res) => {
  try {
    const app = await clientOfferApp(req, res, 'act');
    if (!app) return undefined;
    const up = await clientUpload(req);
    await CTK.release('joining', app, { actor: req.user, fields: up.fields, file: up.file });
    return res.json(await offerWords(req, app, 'Joining letter released. TeamLink will share it with the candidate.'));
  } catch (err) { return clientSend(res, err); }
}));
router.post('/client/joining/:applicationId/joined', requireAuth, wrap(async (req, res) => {
  try {
    const app = await clientOfferApp(req, res, 'act');
    if (!app) return undefined;
    await CTK.markJoinedByClient(app, req.user);
    return res.json(await offerWords(req, app, 'Saved. The candidate is marked as joined.'));
  } catch (err) { return clientSend(res, err); }
}));
router.get('/client/letters/:applicationId/:kind', requireAuth, wrap(async (req, res) => {
  const app = await clientOfferApp(req, res, 'view');
  if (!app) return undefined;
  const f = CTK.fileOf(await CTK.getTrack(app.id), req.params.kind === 'joining' ? 'joining' : 'offer');
  if (!f) return res.status(404).json({ error: 'The letter file was not found.' });
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Type', f.mime || 'application/octet-stream');
  res.set('Content-Disposition', `inline; filename="${String(f.name || 'letter').replace(/[^\w.\- ()]/g, '_')}"`);
  return res.sendFile(f.full);
}));

// ---------------------------------------------------------------------------
// JOININGS AND DROPS (2026-10-17) - the client's own joined candidates, the drops, and the replacement decision.
//   GET  /client/join-drop               joined list + dropped list (plain words; no TeamLink people, no pay, no phone / email)
//   POST /client/join-drop/:id/drop      "Report a drop" for a joined candidate (day, reason, details)
//   POST /client/join-drop/:id/decision  We need a replacement / No replacement needed / We will decide later (+ comment, expected date)
//   GET  /client/history                 the client's own non-sensitive history (jobs posted, candidates sent, joinings, drops, replacements)
// Seeing needs the "See our jobs and candidates" tick; entering needs "Shortlist, hold or reject" or "Send offer and joining letters"
// (an older login with no ticks may do both). Another company's record is a 404, never a 403. Everything is written by joindrop/core.js,
// which tells the recruiter, TL, BDE and HR at once (bell + email) and opens the tasks.
// ---------------------------------------------------------------------------
const JDcore = require('../joindrop/core');
const JDaccess = require('../joindrop/access');
const JDreport = require('../joindrop/report');
const JDvocab = require('../joindrop/vocab');

function clientJoinDropGate(req, res, { write = false } = {}) {
  const u = req.user;
  if (!isClientLogin(u)) { res.status(403).json({ error: 'The client portal is for client logins.' }); return null; }
  if (!CT.hasCap(u, 'VIEW')) { res.status(403).json({ error: 'Seeing candidates is not part of your access.' }); return null; }
  const mayEnter = CT.hasCap(u, 'DECIDE') || CT.hasCap(u, 'OFFERS');
  if (write && !mayEnter) { res.status(403).json({ error: 'Entering a drop or a replacement decision is not part of your access yet. Ask your TeamLink contact to switch it on.' }); return null; }
  return { u, mayEnter };
}
const clientJdFail = (res, e) => {
  if (e && (e instanceof JDcore.Bad || (e.status && e.message))) return res.status(e.status || 400).json({ error: e.message });
  console.error('[portal join-drop]', e); // eslint-disable-line no-console
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
};

router.get('/client/join-drop', requireAuth, wrap(async (req, res) => {
  const g = clientJoinDropGate(req, res); if (!g) return undefined;
  try {
    await JDcore.ready();
    const rt = await JDaccess.rights(g.u);
    const out = await JDreport.list(g.u, { pageSize: 200 });
    const joined = out.rows.filter((r) => r.status === 'Joined');
    const dropped = out.rows.filter((r) => r.status === 'Dropped');
    return res.json({
      canEnter: g.mayEnter,
      reasons: JDvocab.DROP_REASONS, otherReason: JDvocab.OTHER_REASON,
      decisions: JDvocab.DECISION_KEYS.map((k) => ({ key: k, label: JDvocab.DECISIONS[k].label })),
      joined, dropped,
      counts: { joined: joined.length, dropped: dropped.length, waiting: dropped.filter((r) => !r.replacementDecision).length },
      kind: rt.kind,
    });
  } catch (e) { return clientJdFail(res, e); }
}));

async function clientRecord(req, res, g) {
  await JDcore.ready();
  const rec = await JDcore.get(req.params.id);
  // not theirs = not found (never reveal that another company's record exists)
  if (!rec || rec.clientId !== g.u.clientId || rec.hiringType === 'TeamLink Internal Hire') { res.status(404).json({ error: 'That candidate was not found.' }); return null; }
  return rec;
}

router.post('/client/join-drop/:id/drop', requireAuth, wrap(async (req, res) => {
  const g = clientJoinDropGate(req, res, { write: true }); if (!g) return undefined;
  try {
    const rec = await clientRecord(req, res, g); if (!rec) return undefined;
    const out = await JDcore.reportDrop(rec.id, req.body || {}, g.u, { from: 'Client login' });
    const rt = await JDaccess.rights(g.u);
    return res.json({ ok: true, message: 'Thank you. Your recruiter, BDE, team lead and HR have been told.', toldAt: new Date().toISOString(), record: JDaccess.shape(out.record, rt) });
  } catch (e) { return clientJdFail(res, e); }
}));

router.post('/client/join-drop/:id/decision', requireAuth, wrap(async (req, res) => {
  const g = clientJoinDropGate(req, res, { write: true }); if (!g) return undefined;
  try {
    const rec = await clientRecord(req, res, g); if (!rec) return undefined;
    const out = await JDcore.decide(rec.id, req.body || {}, g.u, { from: 'Client login', onBehalf: false });
    const rt = await JDaccess.rights(g.u);
    return res.json({ ok: true, message: 'Saved. Your recruiter, BDE, team lead and HR have been told.', toldAt: new Date().toISOString(), record: JDaccess.shape(out.record, rt) });
  } catch (e) { return clientJdFail(res, e); }
}));

router.get('/client/history', requireAuth, wrap(async (req, res) => {
  const g = clientJoinDropGate(req, res); if (!g) return undefined;
  try {
    await JDcore.ready();
    return res.json(await require('../joindrop/clientHistory').build(g.u, g.u.clientId, { kind: 'client' })); // eslint-disable-line global-require
  } catch (e) { return clientJdFail(res, e); }
}));

router.get('/client/resume/:applicationId', requireAuth, wrap(async (req, res) => {
  const u = req.user;
  if (!isClientLogin(u)) return res.status(403).json({ error: 'The client portal is for client logins.' });
  if (!CT.hasCap(u, 'VIEW')) return res.status(403).json({ error: 'Seeing candidates is not part of your access.' });
  const app = await prisma.application.findFirst({
    where: { id: req.params.applicationId, requirement: { clientId: u.clientId, internal: false } },
    select: { id: true, stage: true, candidateId: true },
  });
  if (!app) return res.status(404).json({ error: 'Candidate not found' });
  let shared = CLIENT_SHARED_STAGES.includes(app.stage);
  if (!shared) {
    shared = !!(await prisma.applicationStageEvent.findFirst({ where: { applicationId: app.id, toStage: { in: CLIENT_SHARED_STAGES } }, select: { id: true } }));
  }
  if (!shared) return res.status(404).json({ error: 'Candidate not found' });
  // resume_: the latest EDITED version (TeamLink-format PDF, contact details
  // removed) — a client never receives an original upload.
  const edited = await prisma.candidateResume.findFirst({
    where: { candidateId: app.candidateId, kind: 'EDITED', file: { not: null }, hiddenAt: null }, // resume_: a version hidden as a wrong file is never sent
    orderBy: { createdAt: 'desc' },
    select: { file: true, candidate: { select: { name: true } } },
  });
  const full = edited && require('../utils/resumeStore').resolveResumeFile(edited.file); // eslint-disable-line global-require
  if (!full) return res.status(404).json({ error: 'No resume file has been shared for this candidate yet.' });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Resume viewed by client (latest edited, PDF)', entity: 'Candidate', entityId: app.candidateId });
  res.setHeader('Content-Disposition', `inline; filename="${`${edited.candidate.name} - Resume (TeamLink).pdf`.replace(/[^\w.\- ()]/g, '_')}"`);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, no-store');
  fs.createReadStream(full).pipe(res);
  return undefined;
}));

// ===========================================================================
// CANDIDATE PORTAL
// ===========================================================================
const PROFILE_FIELDS = {
  phone: 'Phone', location: 'Current location', preferredLocation: 'Preferred location', currentCompany: 'Current company',
  currentDesignation: 'Current role', experienceYears: 'Experience (years)', noticePeriod: 'Notice period',
  expectedSalary: 'Expected salary', education: 'Education', skills: 'Key skills',
};

function candidateOnly(req, res) {
  if (!isCandidateLogin(req.user)) {
    res.status(403).json({ error: 'The candidate portal is for candidate logins.' });
    return false;
  }
  return true;
}

router.get('/candidate', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const cid = req.user.candidateId;
  const c = await prisma.candidate.findUnique({
    where: { id: cid },
    select: {
      id: true, name: true, email: true, phone: true, location: true, preferredLocation: true, currentCompany: true,
      currentDesignation: true, experienceYears: true, noticePeriod: true, expectedSalary: true, education: true, skills: true,
      resumeName: true,
    },
  });
  if (!c) return res.status(404).json({ error: 'Your profile was not found — contact TeamLink.' });
  const apps = await prisma.application.findMany({
    where: { candidateId: cid },
    select: {
      id: true, stage: true, createdAt: true, updatedAt: true,
      interviewAt: true, interviewStatus: true, interviewRound: true, interviewType: true, interviewMode: true,
      interviewLocation: true, interviewMeetingLink: true, aiInterviewStatus: true, aiInterviewDeadline: true,
      offerStatus: true, offerDate: true, offeredCtc: true, joiningDate: true, joiningStatus: true, documentsStatus: true, joinedAt: true,
      requirement: { select: { id: true, reqCode: true, title: true, location: true, internal: true, client: { select: { name: true } } } },
    },
    orderBy: { updatedAt: 'desc' },
  });
  // The employer is named once the candidate is interviewing with them —
  // before that TeamLink keeps the client confidential, as its job feeds do.
  const REVEAL = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
  const applications = apps.map((a) => {
    const st = candidateStatus(a.stage, a);
    const aiPending = ['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED'].includes(a.stage)
      && !/completed|expired/i.test(String(a.aiInterviewStatus || ''));
    const offer = ['OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'SELECTED'].includes(a.stage) ? {
      status: a.offerStatus || (a.stage === 'SELECTED' ? 'Offer being prepared' : null),
      date: a.offerDate || null,
      ctc: a.offeredCtc || null,
      joiningDate: a.joiningDate || null,
      joiningStatus: a.joiningStatus || null,
      documents: a.documentsStatus || null,
      joinedAt: a.joinedAt || null,
      // The offer is waiting for the candidate's answer (spec B2: offer accept).
      canRespond: a.offerStatus === 'Offer Released',
    } : null;
    return {
      id: a.id,
      jobTitle: a.requirement ? a.requirement.title : '—',
      reference: a.requirement ? a.requirement.reqCode : null,
      location: a.requirement ? a.requirement.location : null,
      company: a.requirement && a.requirement.internal
        ? 'TeamLink Consultants'
        : (REVEAL.includes(a.stage) && a.requirement && a.requirement.client ? a.requirement.client.name : 'Shared when your interview is fixed'),
      status: st.label,
      tone: st.tone,
      appliedAt: a.createdAt,
      updatedAt: a.updatedAt,
      interview: interviewOf(a, { forCandidate: true }),
      aiInterview: aiPending ? { pending: true, deadline: a.aiInterviewDeadline || null, link: require('../utils/messageContext').appTokens({ requirement: {} }).aiInterviewLink || null } : null, // eslint-disable-line global-require
      offer,
      canWithdraw: !['REJECTED', 'JOINED', 'HIRED'].includes(a.stage),
    };
  });
  const doc = await prisma.candidateDocument.findFirst({
    where: { candidateId: cid, docType: 'Resume' }, orderBy: { createdAt: 'desc' }, select: { name: true, note: true, createdAt: true },
  });
  const appliedReq = new Set(apps.map((a) => a.requirement && a.requirement.id).filter(Boolean));
  const jobs = await prisma.requirement.findMany({
    where: { status: { in: REQUIREMENT_LIVE_STATUSES }, portalPublished: true },
    select: { id: true, reqCode: true, title: true, location: true, experience: true, employmentType: true, workMode: true, department: true, portalPublishedAt: true, createdAt: true },
    orderBy: { portalPublishedAt: 'desc' },
    take: 50,
  });
  res.json({
    profile: { ...c, fields: PROFILE_FIELDS },
    resume: doc ? { name: doc.name, uploadedAt: doc.createdAt, downloadable: !!storedOf(doc) } : (c.resumeName ? { name: c.resumeName, downloadable: false } : null),
    applications,
    interviews: applications.filter((a) => a.interview).map((a) => ({ applicationId: a.id, jobTitle: a.jobTitle, company: a.company, ...a.interview })),
    openJobs: jobs.map((j) => ({
      id: j.id, reference: j.reqCode, title: j.title, location: j.location, experience: j.experience,
      employmentType: j.employmentType, workMode: j.workMode, department: j.department,
      postedAt: j.portalPublishedAt || j.createdAt, applied: appliedReq.has(j.id),
    })),
  });
}));

router.put('/candidate', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const b = req.body || {};
  const data = {};
  Object.keys(PROFILE_FIELDS).forEach((k) => {
    if (b[k] === undefined) return;
    if (k === 'experienceYears') {
      const n = b[k] === '' || b[k] === null ? null : Number(b[k]);
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 60)) return;
      data[k] = n;
    } else {
      data[k] = String(b[k] == null ? '' : b[k]).trim().slice(0, 300) || null;
    }
  });
  if (data.phone && !/^[+\d][\d\s-]{6,18}$/.test(data.phone)) return res.status(400).json({ error: 'Enter a valid phone number.' });
  if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to save.' });
  await prisma.candidate.update({ where: { id: req.user.candidateId }, data });
  await logAudit({ userId: req.user.id, action: 'Candidate updated own profile (portal)', entity: 'Candidate', entityId: req.user.candidateId, toValue: Object.keys(data).join(', ') });
  return res.json({ ok: true, saved: Object.keys(data) });
}));

router.post('/candidate/resume', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  let parsed;
  try { parsed = await attachments.parseMultipart(req); } catch (e) { return res.status(400).json({ error: attachments.MESSAGE[e.code] || 'Upload failed.' }); }
  const file = parsed.file;
  if (!file) return res.status(400).json({ error: attachments.MESSAGE.NO_FILE });
  if (file.contentType !== 'application/pdf') return res.status(400).json({ error: 'Upload your resume as a PDF file.' });
  let stored;
  try { stored = attachments.store(file); } catch (e) { return res.status(400).json({ error: attachments.MESSAGE[e.code] || 'Upload failed.' }); }
  const doc = await prisma.candidateDocument.create({
    data: {
      candidateId: req.user.candidateId, docType: 'Resume', name: stored.billName, note: `${FILE_PREFIX}${stored.billFile}`,
      internalOnly: false, uploadedByUserId: req.user.id, uploadedByName: `${req.user.name} (candidate)`,
    },
  });
  await prisma.candidate.update({ where: { id: req.user.candidateId }, data: { resumeName: stored.billName } });
  await logAudit({ userId: req.user.id, action: 'Candidate uploaded resume (portal)', entity: 'Candidate', entityId: req.user.candidateId, toValue: stored.billName });
  // resume_: also kept as an ORIGINAL resume version (Resume tab + extraction).
  try { await require('../utils/resumeStore').saveOriginalResume({ candidateId: req.user.candidateId, file, user: req.user, note: 'candidate portal' }); } catch { /* the portal copy above stands */ } // eslint-disable-line global-require
  return res.status(201).json({ ok: true, name: doc.name, uploadedAt: doc.createdAt, storedName: stored.billFile });
}));

router.get('/candidate/resume', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const doc = await prisma.candidateDocument.findFirst({
    where: { candidateId: req.user.candidateId, docType: 'Resume', note: { startsWith: FILE_PREFIX } }, orderBy: { createdAt: 'desc' },
  });
  const full = doc && attachments.resolveStored(storedOf(doc));
  if (!full) return res.status(404).json({ error: 'No resume uploaded yet.' });
  res.setHeader('Content-Disposition', `inline; filename="${String(doc.name).replace(/[^\w.\- ]/g, '_')}"`);
  res.setHeader('Content-Type', 'application/pdf');
  fs.createReadStream(full).pipe(res);
  return undefined;
}));

router.post('/candidate/apply/:requirementId', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const job = await prisma.requirement.findUnique({ where: { id: req.params.requirementId }, select: { id: true, title: true, status: true, portalPublished: true, recruiterId: true, tlId: true, clientId: true, internal: true } });
  if (!job || !requirementIsLive(job.status) || !job.portalPublished) return res.status(404).json({ error: 'This job is not open any more.' });
  // A paused / archived client takes no new applications (spec 2026-10-03 §A).
  // eslint-disable-next-line global-require
  if (!job.internal && await require('../utils/clientLifecycle').newWorkRefusalFor(job.clientId)) {
    return res.status(409).json({ error: 'This job is not accepting applications right now.' });
  }
  const exists = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: req.user.candidateId, requirementId: job.id } } });
  if (exists) return res.status(409).json({ error: 'You have already applied to this job.' });
  const app = await prisma.application.create({
    data: {
      candidateId: req.user.candidateId, requirementId: job.id, stage: 'NEW', source: PORTAL_APPLICATION_SOURCE,
      firstSource: PORTAL_APPLICATION_SOURCE, applicationMethod: 'Auto-Apply',
    },
  });
  await logAudit({ userId: req.user.id, action: 'Candidate applied (portal)', entity: 'Application', entityId: app.id, toValue: job.title });
  await notifyUsers([job.recruiterId, job.tlId], { title: 'New application from the candidate portal', message: `${req.user.name} → ${job.title}` });
  return res.status(201).json({ ok: true, applicationId: app.id, message: 'Application sent. You can follow it under My Applications.' });
}));

// ---- Candidate self-service (spec B2, 2026-10-03) --------------------------
//   GET  /candidate/extras                    documents, open requests, password set?
//   POST /candidate/documents                 upload a joining document (PDF / photo)
//   POST /candidate/applications/:id/offer    { decision: 'accept' | 'decline', reason }
//   POST /candidate/applications/:id/withdraw { reason }  -> the recruiter closes it
//   POST /candidate/privacy-request           { reason }  "delete my data" -> Admin queue
//   POST /candidate/password                  { password } optional; codes keep working
// Every one is pinned to the signed-in candidate's OWN record / applications.
const CANDIDATE_DOC_TYPES = ['ID proof', 'Address proof', 'Education certificate', 'Experience letter', 'Payslip', 'Photo', 'Other'];
const CLOSED_STAGES = ['REJECTED', 'JOINED', 'HIRED'];

async function ownApplication(req, res) {
  const app = await prisma.application.findFirst({
    where: { id: req.params.id, candidateId: req.user.candidateId },
    include: { requirement: { select: { id: true, title: true, recruiterId: true, tlId: true, client: { select: { name: true } } } } },
  });
  if (!app) { res.status(404).json({ error: 'Application not found.' }); return null; }
  return app;
}
const recruiterAndTl = (app) => [app.requirement && app.requirement.recruiterId, app.requirement && app.requirement.tlId].filter(Boolean);

router.get('/candidate/extras', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const cid = req.user.candidateId;
  const [docs, requests, me] = await Promise.all([
    prisma.candidateDocument.findMany({
      where: { candidateId: cid, internalOnly: false, uploadedByUserId: req.user.id, docType: { not: 'Resume' } },
      select: { id: true, docType: true, name: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50,
    }),
    prisma.portalRequest.findMany({ where: { candidateId: cid, kind: { startsWith: 'CANDIDATE_' } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.user.findUnique({ where: { id: req.user.id }, select: { passwordChangedAt: true } }),
  ]);
  return res.json({
    documentTypes: CANDIDATE_DOC_TYPES,
    documents: docs,
    requests: requests.map((r) => ({
      // (a withdraw request keeps its application id in `email` — no schema change)
      id: r.id, kind: r.kind, status: r.status, applicationId: r.kind === 'CANDIDATE_WITHDRAW' ? r.email : null, reason: r.reason, createdAt: r.createdAt,
      label: r.kind === 'CANDIDATE_WITHDRAW' ? `Withdraw — ${r.name || 'application'}` : 'Delete my data',
      words: r.status === 'Pending' ? 'Waiting' : (r.status === 'Done' ? 'Done' : r.status),
    })),
    passwordSet: !!(me && me.passwordChangedAt),
  });
}));

router.post('/candidate/documents', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  let parsed;
  try { parsed = await attachments.parseMultipart(req); } catch (e) { return res.status(400).json({ error: attachments.MESSAGE[e.code] || 'Upload failed.' }); }
  const file = parsed.file;
  if (!file) return res.status(400).json({ error: attachments.MESSAGE.NO_FILE });
  // Typed own document type (2026-10-15): tidied, case-insensitive match uses the listed spelling, empty -> Other.
  const typedDoc = require('../utils/openVocab').clean((parsed.fields || {}).docType, 60); // eslint-disable-line global-require
  const docType = CANDIDATE_DOC_TYPES.find((t) => t.toLowerCase() === typedDoc.toLowerCase()) || typedDoc || 'Other';
  let stored;
  try { stored = attachments.store(file); } catch (e) { return res.status(400).json({ error: attachments.MESSAGE[e.code] || 'Upload a PDF, JPG or PNG file.' }); }
  const doc = await prisma.candidateDocument.create({
    data: {
      candidateId: req.user.candidateId, docType, name: stored.billName, note: `${FILE_PREFIX}${stored.billFile}`,
      internalOnly: false, uploadedByUserId: req.user.id, uploadedByName: `${req.user.name} (candidate)`,
    },
  });
  await logAudit({ userId: req.user.id, action: `Candidate uploaded a document (portal): ${docType}`, entity: 'Candidate', entityId: req.user.candidateId, toValue: stored.billName });
  const apps = await prisma.application.findMany({ where: { candidateId: req.user.candidateId, stage: { notIn: CLOSED_STAGES } }, select: { requirement: { select: { recruiterId: true, tlId: true } } } });
  await notifyUsers(apps.flatMap((a) => [a.requirement && a.requirement.recruiterId]).filter(Boolean), { title: 'Candidate uploaded a document', message: `${req.user.name}: ${docType}` });
  return res.status(201).json({ ok: true, id: doc.id, message: `${docType} uploaded. Your recruiter can see it now.` });
}));

router.post('/candidate/applications/:id/offer', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const app = await ownApplication(req, res);
  if (!app) return undefined;
  const decision = String((req.body && req.body.decision) || '');
  if (app.offerStatus !== 'Offer Released') return res.status(409).json({ error: 'There is no offer waiting for your answer on this job.' });
  // B3 (2026-10-06): an expired offer cannot be accepted; the answer marks the offer version too.
  // eslint-disable-next-line global-require
  const offerLink = require('../utils/offerLink');
  if (await offerLink.isExpired(app.id)) return res.status(409).json({ error: 'This offer has expired. Ask your recruiter about a new offer.' });
  if (['accept', 'decline'].includes(decision) && (decision === 'accept' || String((req.body && req.body.reason) || '').trim())) {
    await offerLink.markCurrent(app.id, decision === 'accept' ? 'Accepted' : 'Declined', { via: 'answered on the candidate portal', reason: String((req.body && req.body.reason) || '').trim().slice(0, 500) || null });
  }
  if (decision === 'accept') {
    await prisma.application.update({
      where: { id: app.id },
      data: { stage: 'OFFER_ACCEPTED', offerStatus: 'Offer Accepted', offerAcceptedAt: new Date(), documentsStatus: app.documentsStatus === 'Verified' ? 'Verified' : (app.documentsStatus || 'Pending') },
    });
    await logAudit({ userId: req.user.id, action: 'Offer accepted by the candidate (portal)', entity: 'Application', entityId: app.id, fromValue: 'Offer Released', toValue: 'Offer Accepted' });
    // eslint-disable-next-line global-require
    await require('../utils/stageEvents').recordWorkflowMove({ user: req.user, existing: app, toStage: 'OFFER_ACCEPTED', action: 'Offer accepted by the candidate (portal)' });
    await notifyUsers(recruiterAndTl(app), { title: 'Offer accepted', message: `${req.user.name} accepted the offer for ${app.requirement.title}.` });
    await require('../utils/clientTrack').onCandidateAnswer(app.id, 'Accepted', { via: 'the candidate portal', actorName: req.user.name }); // eslint-disable-line global-require
    return res.json({ ok: true, message: 'Offer accepted. Your recruiter will share the joining steps.' });
  }
  if (decision === 'decline') {
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: 'Tell us why, in a few words.' });
    await prisma.application.update({ where: { id: app.id }, data: { offerStatus: 'Offer Declined', offerNotes: `Candidate (portal): ${reason}` } });
    await logAudit({ userId: req.user.id, action: `Offer declined by the candidate (portal) — ${reason}`, entity: 'Application', entityId: app.id, fromValue: 'Offer Released', toValue: 'Offer Declined' });
    await notifyUsers(recruiterAndTl(app), { title: 'Offer declined', message: `${req.user.name} declined the offer for ${app.requirement.title}: ${reason}` });
    await require('../utils/clientTrack').onCandidateAnswer(app.id, 'Declined', { via: 'the candidate portal', reason, actorName: req.user.name }); // eslint-disable-line global-require
    return res.json({ ok: true, message: 'Your answer is recorded. Your recruiter has been told.' });
  }
  return res.status(400).json({ error: 'Choose Accept or Decline.' });
}));

router.post('/candidate/applications/:id/withdraw', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const app = await ownApplication(req, res);
  if (!app) return undefined;
  if (CLOSED_STAGES.includes(app.stage)) return res.status(409).json({ error: 'This application is already closed.' });
  const dupe = await prisma.portalRequest.findFirst({ where: { kind: 'CANDIDATE_WITHDRAW', status: 'Pending', candidateId: req.user.candidateId, email: app.id } });
  if (dupe) return res.status(409).json({ error: 'You have already asked to withdraw this application.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500) || null;
  // The recruiter closes it with the normal Reject step ("Candidate
  // declined"), so the reason and side are recorded the usual way.
  await prisma.portalRequest.create({
    data: { kind: 'CANDIDATE_WITHDRAW', status: 'Pending', candidateId: req.user.candidateId, userId: req.user.id, name: app.requirement.title, email: app.id, reason, requestedById: req.user.id, requestedByName: req.user.name },
  });
  await logAudit({ userId: req.user.id, action: 'Candidate asked to withdraw (portal)', entity: 'Application', entityId: app.id, toValue: reason || '—' });
  await notifyUsers(recruiterAndTl(app), { title: 'Candidate wants to withdraw', message: `${req.user.name} asked to withdraw from ${app.requirement.title}${reason ? `: ${reason}` : ''}. Close it with Reject → "Candidate declined".` });
  return res.status(201).json({ ok: true, message: 'Done — your recruiter has been told and will close this application.' });
}));

router.post('/candidate/privacy-request', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const dupe = await prisma.portalRequest.findFirst({ where: { kind: 'CANDIDATE_PRIVACY', status: 'Pending', candidateId: req.user.candidateId } });
  if (dupe) return res.status(409).json({ error: 'Your request is already with our team.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500) || null;
  // NEVER deletes anything by itself: the request waits in the Admin queue
  // (Clients -> Client logins review -> Candidate requests).
  await prisma.portalRequest.create({
    data: { kind: 'CANDIDATE_PRIVACY', status: 'Pending', candidateId: req.user.candidateId, userId: req.user.id, name: req.user.name, reason, requestedById: req.user.id, requestedByName: req.user.name },
  });
  await logAudit({ userId: req.user.id, action: 'Candidate asked to delete their data (portal) — waiting for Admin', entity: 'Candidate', entityId: req.user.candidateId, toValue: reason || '—' });
  return res.status(201).json({ ok: true, message: 'Request sent. Our team will contact you before anything is removed.' });
}));

router.post('/candidate/password', requireAuth, wrap(async (req, res) => {
  if (!candidateOnly(req, res)) return undefined;
  const pw = String((req.body && req.body.password) || '');
  // eslint-disable-next-line global-require
  const out = await require('../utils/candidatePortalAuth').setOwnPassword(req.user, pw);
  if (out.error) return res.status(400).json({ error: out.error });
  await logAudit({ userId: req.user.id, action: 'Candidate set a portal password', entity: 'User', entityId: req.user.id });
  return res.json({ ok: true, message: 'Password saved. You can sign in with it, or keep using a code.' });
}));

// ===========================================================================
// PORTAL LOGINS — who has one, and "Invite to portal"
// ===========================================================================
// CLIENT logins are no longer made here: they go through the request /
// approval flow on Client 360 -> Portal access (routes/portalLogins.js, spec
// B1 — agreement Active, BDE requests, Admin approves, 3 per company).
//
// CANDIDATE "Invite to portal" (spec B2): the owner Recruiter, the TL or the
// Admin ('Candidate Portal Invite' create — never a BDE, Client or HR), only
// for a candidate whose application IN THEIR AREA is at Interview, Offer or
// Joining, and only to the email already on the candidate's record. The link
// opens nothing by itself: the candidate proves that email with a one-time
// code first (routes/portalPublic.js), so a forwarded link cannot hijack the
// record.
const INVITE_STAGES = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
async function loadForInvite(req, res) {
  const kind = req.params.kind;
  if (kind === 'client') { res.status(410).json({ error: 'Client logins are added on the client page → Portal access.' }); return null; }
  if (kind !== 'candidate') { res.status(404).json({ error: 'Unknown portal' }); return null; }
  const u = req.user;
  if (!(await can(u, 'ats', 'candidates', 'Candidate Portal Invite', 'create'))) {
    res.status(403).json({ error: 'Only the candidate\'s recruiter, their team lead or the Admin can invite them to the portal.' });
    return null;
  }
  const record = await prisma.candidate.findFirst({ where: { AND: [{ id: req.params.id }, candidateWhere(u)] }, select: { id: true, name: true, email: true } });
  if (!record) { res.status(404).json({ error: 'Candidate not found, or not in your area.' }); return null; }
  // eslint-disable-next-line global-require
  const { applicationWhere } = require('../utils/scope');
  const app = await prisma.application.findFirst({
    where: { AND: [{ candidateId: record.id }, { stage: { in: INVITE_STAGES } }, applicationWhere(u)] },
    select: { id: true, stage: true },
  });
  return { kind, record, eligible: !!app };
}

router.get('/access/:kind/:id', requireAuth, wrap(async (req, res) => {
  const got = await loadForInvite(req, res);
  if (!got) return undefined;
  const login = await portalLoginFor(got.kind, got.record.id);
  return res.json({
    login: loginSummary(login),
    email: got.record.email || '',
    eligible: got.eligible,
    // Shown only when an invite makes sense: Interview / Offer / Joining, an
    // email on file, and no working login yet.
    recommended: got.eligible && !!got.record.email && !(login && login.status === 'Active' && login.lastLoginAt),
  });
}));

router.post('/invite/:kind/:id', requireAuth, wrap(async (req, res) => {
  const got = await loadForInvite(req, res);
  if (!got) return undefined;
  const r = got.record;
  if (!got.eligible) return res.status(409).json({ error: 'Invite to portal opens when the candidate reaches Interview, Offer or Joining.' });
  if (!r.email) return res.status(400).json({ error: 'Add the candidate\'s email first — the invite goes only to their own email.' });
  const existing = await portalLoginFor('candidate', r.id);
  if (existing && ['Inactive', 'Suspended', 'Disabled'].includes(existing.status)) return res.status(409).json({ error: 'This candidate\'s portal login was switched off by the Admin.' });
  // Always the email on the record (an inviter cannot point it elsewhere),
  // always by email.
  const out = await inviteToPortal({ kind: 'candidate', record: r, email: (existing && existing.email) || r.email, name: r.name, req, actingUser: req.user, send: true });
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  await logAudit({
    userId: req.user.id,
    action: `${out.created ? 'Candidate portal invite sent (login waiting for email code)' : 'Candidate portal invite re-sent'}`,
    entity: 'Candidate',
    entityId: r.id,
    toValue: `${out.user.email} · ${out.sent ? 'mailed' : 'not mailed'}`,
  });
  return res.status(out.created ? 201 : 200).json({
    created: out.created, email: out.user.email, sent: out.sent, status: out.status, link: out.link, expiresAt: out.expiresAt,
    login: loginSummary(await portalLoginFor('candidate', r.id)),
  });
}));

// PUBLIC — the old 'Get my sign-in link' (it mailed a set-password link and
// created a login with no code). Kept as an alias so an old page still works:
// it now starts the ONE-TIME CODE flow (routes/portalPublic.js). Same answer
// whether or not the email is known.
router.post('/public/claim', wrap(async (req, res) => {
  const out = await require('../utils/candidatePortalAuth').requestCode({ email: req.body && req.body.email, req, purposeNote: 'claim' }); // eslint-disable-line global-require
  return res.status(out.status).json(out.body);
}));

// Candidate OTP sign-in / self-registration / invite links (spec B2).
router.use('/client/creative', require('./portalCreative')); // AI Marketing in the client's own login (2026-11-14)
router.use('/client/posts', require('./portalPosts')); // the same on the phone: posts to approve, approved / posted, the company's social accounts (2026-11-25)
router.use('/public', require('./portalPublic'));

// Client portal logins: Client 360 -> Portal access, quarterly review (spec B1).
router.use('/logins', require('./portalLogins'));

module.exports = router;

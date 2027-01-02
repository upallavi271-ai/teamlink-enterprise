// ---------------------------------------------------------------------------
// The TeamLink Job Portal bridge — the real two-way sync (restored 2026-10-05).
//
// The Job Portal is the customer's own application (job-portal-app/
// job_portal-main, Express + PostgreSQL), kept exactly as supplied. It is
// EMBEDDED: this backend starts it and serves it at <this site>/jobs
// (utils/jobPortalEmbed.js). Its data stays in its own database; this module
// keeps the two in step, in seconds:
//
//   ATS -> portal   a requirement that is PUBLISHED, LIVE and has "Job Portal"
//                   ticked is a job on the portal, keyed tl_<requirement id>;
//                   anything else that was once published is closed there.
//                   Pushed at once on publish / unpublish / every requirement
//                   change (pushRequirement), and by fullSync on "Sync now",
//                   at startup and hourly.
//   portal -> ATS   an application made on the portal becomes a Candidate
//                   (deduplicated by email, then phone) and an Application at
//                   NEW, source "TeamLink Job Portal", with the resume it was
//                   made with — pushed by the portal the moment it is made
//                   (POST /api/public/job-portal/applications, routes/
//                   jobPortalBridge.js; job-portal-app/embed/teamlink-
//                   integration.mjs on the portal side), and pulled back by
//                   fullSync as a catch-up. Idempotent: one portal application
//                   is one pipeline row however often it arrives.
//
// Environment (backend/.env — names only, never values in logs):
//   APP_BASE_URL                 this site; the portal is <it>/jobs
//   JOB_PORTAL_PUBLIC_URL        override what browsers open (default <APP_BASE_URL>/jobs)
//   JOB_PORTAL_API_URL           override what this server calls (default the
//                                embedded portal, http://127.0.0.1:<JOB_PORTAL_PORT>)
//   JOB_PORTAL_SYNC_TOKEN        sent to the portal as x-teamlink-token
//   JOB_PORTAL_PUSH_SECRET       expected from the portal as x-job-portal-secret
//   JOB_PORTAL_SYNC_INTERVAL_MS  hourly by default; 0 switches the timer off
// (JOB_PORTAL_URL — the old separate :4323 address — is no longer read.)
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
// The SAME normalisation the Candidate Master's duplicate guard uses
// (utils/candidateDedupe.js): phone = last ten digits of any number in the
// cell, email = first address-shaped token, lower-cased. A portal applicant
// who is already on file as "+91 98765 43210" / "Ravi@Gmail.com" is that
// candidate, not a new one.
const { phoneKeys, emailKey } = require('./candidateDedupe');
const {
  REQUIREMENT_LIVE_STATUSES, requirementIsLive, PORTAL_APPLICATION_SOURCE,
} = require('./atsVocab');

const trimSlash = (s) => String(s || '').replace(/\/+$/, '');
// eslint-disable-next-line global-require
const embed = () => require('./jobPortalEmbed');
// What a browser opens: the portal on this site, /jobs.
const portalUrl = () => trimSlash(process.env.JOB_PORTAL_PUBLIC_URL || `${trimSlash(process.env.APP_BASE_URL || 'http://localhost:5183')}${embed().BASE}`);
// What this server calls: the embedded portal on its internal port.
const portalApi = () => trimSlash(process.env.JOB_PORTAL_API_URL || embed().internalUrl());
const syncToken = () => process.env.JOB_PORTAL_SYNC_TOKEN || '';
const pushSecret = () => process.env.JOB_PORTAL_PUSH_SECRET || '';

const portalJobId = (requirementId) => `tl_${requirementId}`;
const requirementIdOf = (jobId) => (String(jobId || '').startsWith('tl_') ? String(jobId).slice(3) : null);
// The portal routes on the hash; ?src= is read by the portal (its
// teamlink-integration.js) and recorded as the application's source, which
// comes back here as firstSource.
// b6_: `extra` carries utm_source / utm_medium / utm_campaign / utm_content /
// ref (a referral code) through to the portal page, where the embed host
// (job-portal-app/embed/teamlink-integration.mjs) remembers them for the
// application. ?src= stays first: the portal reads the first tag it finds.
const PASS_THROUGH = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref'];
function jobUrl(requirementId, src, extra = null) {
  const q = new URLSearchParams();
  if (src) q.set('src', src);
  PASS_THROUGH.forEach((k) => { const v = extra && extra[k]; if (typeof v === 'string' && v.trim()) q.set(k, v.trim().slice(0, 100)); });
  const qs = q.toString();
  return `${portalUrl()}/${qs ? `?${qs}` : ''}#/job/${portalJobId(requirementId)}`;
}

function secretMatches(given) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(pushSecret());
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- ATS -> portal --------------------------------------------------------

const lines = (v) => String(v || '').split(/\r?\n/).map((s) => s.replace(/^[\s•*-]+/, '').trim()).filter(Boolean);
const csv = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

// The job's "Job Portal" tick (utils/jobPosting.js SITES). Lazy: jobPosting
// requires this module.
// eslint-disable-next-line global-require
const portalTicked = (r) => require('./jobPosting').siteTicked(r, 'jobportal');

function jobPayload(row) {
  const r = row.client ? require('./hideClient').hideRow(row, row.client) : row; // eslint-disable-line global-require
  const safe = require('./jobPostWriter').stripContacts; // eslint-disable-line global-require
  const open = !!r.portalPublished && requirementIsLive(r.status) && portalTicked(r);
  // a live job is shown as a neat job description (utils/jobPortalAd.js, founder 2026-12-10); anything it cannot read stays as it was
  let ad = null;
  if (open) { try { ad = require('./jobPortalAd').adOf(r); } catch (err) { console.error(`[job-portal] job description of ${r.reqCode || r.id}: ${err.message}`); } } // eslint-disable-line global-require, no-console
  const exp = r.experience ? (/yr|year/i.test(r.experience) ? r.experience : `${r.experience} yrs`) : null;
  // The portal's job card prints location / experience / salary as given;
  // a requirement without them would show "undefined" there. Plain words
  // instead — nothing is guessed.
  return {
    requirementId: r.id,
    reqCode: r.reqCode || null,
    title: (ad && ad.title) || r.title,
    location: (ad && ad.location) || r.location || 'Location not specified',
    mode: r.workMode || null,
    exp: (ad && ad.exp) || exp || 'Experience not specified',
    pay: (ad && ad.pay) || (r.salary && r.salary !== '—' ? r.salary : 'Salary not disclosed'),
    // Urgent Hiring and Walk-in as the ATS says (founder 2026-12-30): the portal's chips of the same names find these jobs
    type: r.walkin ? 'Walk-in' : r.employmentType || null,
    urgent: r.priority === 'Urgent',
    department: r.department || null,
    education: ad ? ad.education : r.education || null,
    openings: r.openings || 1,
    skills: csv(r.skills), // left as the requirement says: the match score is made from these
    // the client's phone numbers, mail ids and call history never leave the ATS (utils/jobPostWriter.js)
    desc: ad ? ad.desc : safe(r.jobDescription) || safe(r.description) || null,
    responsibilities: ad ? ad.responsibilities : lines(safe(r.responsibilities)),
    requirements: ad ? ad.requirements : lines(safe(r.qualifications)),
    status: open ? 'open' : 'closed',
  };
}

async function portalFetch(path, {
  method = 'GET', body, timeoutMs = 10000, raw = false,
} = {}) {
  if (!syncToken()) {
    const err = new Error('JOB_PORTAL_SYNC_TOKEN is not set in backend/.env');
    err.notConfigured = true;
    throw err;
  }
  // TEST SANDBOX: the portal is never contacted (utils/sandbox.js).
  if (require('./sandbox').isSandbox()) { // eslint-disable-line global-require
    const err = new Error('Job Portal sync is off in the TEST SANDBOX');
    err.notConfigured = true;
    throw err;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${portalApi()}/api${path}`, {
      method,
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-teamlink-token': syncToken() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (raw) {
      if (!res.ok) throw new Error(`job portal answered ${res.status}`);
      return { buffer: Buffer.from(await res.arrayBuffer()), headers: res.headers };
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error)) || text.slice(0, 200);
      // status + the portal's own error body kept, so a screen can show the portal's words (routes/portalMailboxes.js)
      throw Object.assign(new Error(`job portal answered ${res.status}: ${msg}`), { status: res.status, portalError: data && data.error });
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('the job portal did not answer in time');
    if (err.cause && err.cause.code === 'ECONNREFUSED') throw new Error('the job portal is not running (it starts with this server — see job-portal-app/run/portal.log)');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// One requirement, now. Called after publish/unpublish and after any change
// to a requirement that has ever been published. Never throws.
async function pushRequirement(requirementId) {
  try {
    const r = await prisma.requirement.findUnique({ where: { id: requirementId }, include: { client: { select: { name: true, legalName: true } } } });
    if (!r) return { ok: false, skipped: 'no such requirement' };
    // Never published: the portal has never heard of it and has nothing to close.
    if (!r.portalPublished && !r.portalPublishedAt) return { ok: true, skipped: 'never published' };
    r.walkin = (await require('./walkinOpenings').walkinIds()).includes(r.id); // eslint-disable-line global-require
    const payload = jobPayload(r);
    await portalFetch(`/integrations/teamlink/jobs/${encodeURIComponent(r.id)}`, { method: 'PUT', body: payload });
    if (r.portalPublished) {
      // Not open there - the requirement is closed / filled (not live), or "Job Portal" is unticked on it: that is not a failure. "Failed" is only for a push the
      // portal refused or did not answer (28 Dec 2026: a CLOSED requirement was marked Failed on every sync and kept the Health card red for two months).
      const to = payload.status === 'open' ? 'Synced' : 'Not Synced';
      if (r.portalSyncStatus !== to) {
        await prisma.requirement.update({ where: { id: r.id }, data: { portalSyncStatus: to } });
      }
    }
    return { ok: true, status: payload.status, url: jobUrl(r.id) };
  } catch (err) {
    if (!err.notConfigured) console.error(`[job-portal] requirement ${requirementId} not pushed: ${err.message}`);
    await prisma.requirement.updateMany({
      where: { id: requirementId, portalPublished: true },
      data: { portalSyncStatus: 'Failed' },
    }).catch(() => {});
    await prisma.syncLog.create({
      data: { entity: 'Requirements', status: 'Failed', reason: `Job Portal push failed: ${err.message}`, recordRef: requirementId },
    }).catch(() => {});
    return { ok: false, error: err.message };
  }
}

// Is this job live on the portal right now? Asked of the portal itself (its
// public job endpoint, GET /api/jobs/:id — what its own job page reads).
// Never throws: { live, reason }.
async function portalJobLive(requirementId) {
  if (require('./sandbox').isSandbox()) return { live: false, reason: 'the TEST SANDBOX never contacts the job portal' }; // eslint-disable-line global-require
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`${portalApi()}/api/jobs/${encodeURIComponent(portalJobId(requirementId))}`, { signal: ctl.signal, headers: { accept: 'application/json' } });
    const data = await res.json().catch(() => null);
    const job = data && data.job;
    if (res.status === 200 && job && (job.status === 'open' || job.status === undefined)) return { live: true, via: `GET /jobs/api/jobs/${portalJobId(requirementId)} → 200` };
    return { live: false, via: `GET /jobs/api/jobs/${portalJobId(requirementId)} → ${res.status}${job ? ` (${job.status})` : ''}` };
  } catch (err) {
    return { live: false, unreachable: true, reason: err.name === 'AbortError' ? 'the job portal did not answer in time' : 'the job portal is not running' };
  } finally {
    clearTimeout(timer);
  }
}

// ---- portal -> ATS --------------------------------------------------------

// The portal records a board as a lower-case name (naukri, linkedin …); the
// ATS reports on the names its own tagged links use (routes/public.js).
const BOARD_NAMES = {
  naukri: 'Naukri', indeed: 'Indeed', shine: 'Shine', linkedin: 'LinkedIn', foundit: 'foundit', // foundit: ATS wave 2 Y (10.09)
  facebook: 'Facebook', whatsapp: 'WhatsApp', x: 'X',
  // the other tags the ATS's own links carry; every one maps to a clean source (utils/candidateSource.js)
  website: 'TeamLink Website', google: 'Google Jobs', teamlinkwebsite: 'TeamLink Website',
};

// An existing candidate with this email or phone, by the Candidate Master's
// normalised keys — the oldest record wins, as it does in a merge. Used for
// portal imports here and for the public careers form (routes/public.js), so
// neither can create a second record for somebody already on file.
async function findCandidateByContact({ email, phone }) {
  const ek = emailKey(email);
  if (ek) {
    const rows = await prisma.candidate.findMany({ where: { email: { contains: ek } }, orderBy: { createdAt: 'asc' }, take: 25 });
    const hit = rows.find((r) => emailKey(r.email) === ek);
    if (hit) return hit;
  }
  for (const k of phoneKeys(phone)) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await prisma.candidate.findMany({ where: { phone: { contains: k } }, orderBy: { createdAt: 'asc' }, take: 25 });
    const hit = rows.find((r) => phoneKeys(r.phone).includes(k));
    if (hit) return hit;
  }
  return null;
}

async function findCandidate({ email, phone, ref }) {
  if (ref) {
    const byRef = await prisma.candidate.findFirst({ where: { externalRef: ref } });
    if (byRef) return byRef;
  }
  return findCandidateByContact({ email, phone });
}

// Serialised: the portal's push and this server's pull can carry the same
// application at the same moment, and two parallel "not found → create" runs
// would make two candidates. One at a time, in this process, removes the race.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function ingestApplication(payload) {
  return serial(() => ingestOne(payload));
}

// The resume the application was made with, fetched from the portal and kept
// as an ORIGINAL version (Resume tab, Fit %, extraction — utils/resumeStore.js).
// Never throws: a resume that cannot be fetched never loses the application.
async function attachResume(app, candidate, requirement) {
  if (!app.resume || !app.resume.path) return { saved: false, reason: 'no resume on the portal application' };
  try {
    const rel = String(app.resume.path).replace(/^\/api/, '');
    const { buffer, headers } = await portalFetch(rel, { raw: true, timeoutMs: 30000 });
    const fromHeader = headers.get('x-file-name');
    const filename = (fromHeader ? decodeURIComponent(fromHeader) : null) || app.resume.fileName || 'resume.pdf';
    // eslint-disable-next-line global-require
    await require('./resumeStore').saveOriginalResume({
      candidateId: candidate.id,
      file: { data: buffer, filename },
      note: `Job Portal application · ${requirement.title}`,
    });
    return { saved: true };
  } catch (err) {
    console.error(`[job-portal] resume not stored for portal application ${app.id}: ${err.code || err.message}`);
    return { saved: false, reason: err.code || err.message };
  }
}

async function ingestOne(payload) {
  const p = payload || {};
  const app = p.application || {};
  const c = p.candidate || {};
  const requirementId = p.requirementId || requirementIdOf(app.jobId);
  if (!app.id || !requirementId) return { status: 400, body: { error: 'application.id and requirementId are required' } };
  const name = String(c.name || '').trim();
  if (!name || (!c.email && !c.phone && !c.id)) return { status: 400, body: { error: 'candidate name and email or phone are required' } };

  const requirement = await prisma.requirement.findUnique({ where: { id: requirementId } });
  if (!requirement) {
    await prisma.syncLog.create({
      data: { entity: 'Applications', status: 'Failed', reason: `Job Portal application ${app.id}: requirement ${requirementId} does not exist`, recordRef: app.id },
    });
    return { status: 404, body: { error: 'Requirement not found' } };
  }

  const email = c.email ? String(c.email).trim() : null;
  const phone = c.phone ? String(c.phone).trim() : null;
  // A stable key only for somebody with neither email nor phone — the same
  // rule the data import applies to Candidate.externalRef.
  const ref = !email && !phone && c.id ? `jobportal:${c.id}` : null;
  // Job distribution (2026-10-14): the tracked link of a platform (?src=apna&utm_source=apna) is read back as the platform's name,
  // from the portal's own source or from the attribution the embed host remembered (src / utm_source).
  const Attr = require('./../jobDist/attribution'); // eslint-disable-line global-require
  const attrIn = p.attribution && typeof p.attribution === 'object' ? p.attribution : {};
  const board = BOARD_NAMES[String(app.source || '').toLowerCase()] || Attr.labelFor(app.source) || Attr.labelFor(attrIn.src) || Attr.labelFor(attrIn.utm_source) || null;

  let candidate = await findCandidate({ email, phone, ref });
  let createdCandidate = false;
  if (!candidate) {
    const skills = Array.isArray(c.skills) ? c.skills.filter(Boolean).join(', ') : (c.skills || null);
    candidate = await prisma.candidate.create({
      data: {
        name,
        email,
        phone,
        // a Naukri / Shine response read from a recruiter's mailbox (utils/mailImports.js) came from that board, not the portal
        source: p.viaMail && board ? board : 'Job Portal',
        firstSource: board || PORTAL_APPLICATION_SOURCE,
        externalRef: ref,
        location: c.location || null,
        currentCompany: c.currentCompany || null,
        currentDesignation: c.title || null,
        experienceYears: Number.isFinite(Number(c.expYears)) && c.expYears !== null ? Number(c.expYears) : null,
        skills: skills || null,
        education: c.education || null,
        noticePeriod: c.noticePeriod || undefined,
        // Salary: a readable amount is stored as a clean "6.5 LPA"; missing / unreadable stays EMPTY (never invented) and shows
        // "Salary missing" - the portal form is the user's own code, so the ATS asks for it before the person goes to the client.
        currentSalary: require('./salaryFit').normaliseLoose(c.currentCtc != null ? c.currentCtc : c.currentSalary), // eslint-disable-line global-require
        expectedSalary: require('./salaryFit').normaliseLoose(c.expectedCtc != null ? c.expectedCtc : c.expectedSalary), // eslint-disable-line global-require
        preferredLocation: c.preferredLocation || undefined,
        resumeName: c.resumeFile || null,
      },
    });
    createdCandidate = true;
    await prisma.syncLog.create({
      data: { entity: 'Candidates', status: 'Success', reason: `${candidate.name} registered from the TeamLink Job Portal`, recordRef: candidate.id },
    });
  }

  // dup_: the applicant is somebody already in the ATS (matched by phone / e-mail): say so on their profile, so the
  // duplicate screen can show "Already in ATS (matched by phone)". A look-alike NEW profile (e.g. a gmail variant) is flagged by the
  // entry hook instead (utils/candidateDupHook.js). Never fatal.
  if (!createdCandidate) {
    // somebody already on file: take the salary / preferred location the portal knows ONLY where the ATS has nothing (never overwrite)
    const sf = require('./salaryFit'); // eslint-disable-line global-require
    const have = {
      currentSalary: sf.normaliseLoose(c.currentCtc != null ? c.currentCtc : c.currentSalary),
      expectedSalary: sf.normaliseLoose(c.expectedCtc != null ? c.expectedCtc : c.expectedSalary),
      preferredLocation: c.preferredLocation || null,
    };
    const fill = Object.fromEntries(Object.entries(have).filter(([k, v]) => v && !candidate[k]));
    if (Object.keys(fill).length) {
      try { candidate = await prisma.candidate.update({ where: { id: candidate.id }, data: fill }); } catch (err) { console.error('[job-portal] blank fields not filled', err.message); } // eslint-disable-line no-console
    }
    try { await require('./candidateDupes').noteAlreadyInAts({ candidate, email, phone, portalApplicationId: app.id }); } catch { /* optional */ } // eslint-disable-line global-require
    // ATS wave 2 Y (03.13): a person on file who applies again with another employer / title -> a job change for the recruiter to apply
    if (c.currentCompany || c.title) {
      try { await require('./atsY/jobWatch').record(candidate, { company: c.currentCompany || candidate.currentCompany, title: c.title || candidate.currentDesignation }, `A new application (${board || 'Job Portal'})`, null); } catch { /* optional */ } // eslint-disable-line global-require
    }
  }

  const existing = await prisma.application.findUnique({
    where: { candidateId_requirementId: { candidateId: candidate.id, requirementId } },
  });
  if (existing) {
    return { status: 200, body: { ok: true, duplicate: true, applicationId: existing.id, candidateId: candidate.id, stage: existing.stage } };
  }

  const score = Number(app.matchScore);
  const application = await prisma.application.create({
    data: {
      candidateId: candidate.id,
      requirementId,
      stage: 'NEW',
      source: PORTAL_APPLICATION_SOURCE,
      firstSource: board || PORTAL_APPLICATION_SOURCE,
      applicationMethod: p.viaMail ? 'Email Response' : 'Auto-Apply',
      matchScore: Number.isFinite(score) && app.matchScore !== null ? Math.round(score) : null,
      // a mailbox response belongs to the recruiter whose mailbox it came to (utils/mailImports.js); otherwise the requirement's
      // own recruiter (db.js owner_ hook, utils/applicationOwner.js)
      ...(p.ownerUserId ? { ownerRecruiterId: p.ownerUserId } : {}),
    },
  });
  const resume = await attachResume(app, candidate, requirement);
  // SCREENING ANSWERS from the portal's apply form (market wave B 02.10; the portal reads the questions at
  // GET /api/public/mkt/jobs/:id/screening): { questionId: answer } in p.screening or app.screening. A knockout answer flags / holds.
  try {
    const ans = (p.screening && typeof p.screening === 'object' && p.screening) || (app.screening && typeof app.screening === 'object' && app.screening) || null;
    if (ans) await require('./mktb/jobs').recordAnswers(application, ans, { source: 'Job portal' }); // eslint-disable-line global-require
  } catch (err) { console.error(`[job-portal] screening answers not stored for ${application.id}: ${err.message}`); }
  // b5_/b6_ (ATS-100): the portal's own consent answers, and where the person
  // came from — utm_* + ?ref=<code> remembered by the embed host (p.attribution),
  // or a referral code the portal recorded as the source (it reads ?ref= too).
  try {
    // eslint-disable-next-line global-require
    const CR = require('./candidateRecord');
    if (CR.supported()) {
      const consent = CR.consentFromPortal(p.consent);
      if (consent) {
        await CR.setConsent(candidate.id, { ...consent, source: 'portal', byName: candidate.name });
      }
      const attr = p.attribution && typeof p.attribution === 'object' ? p.attribution : {};
      const refCode = attr.ref || (CR.normCode(app.source) ? app.source : null);
      await CR.attach({ application, candidate, utm: attr, refCode, via: 'LINK' });
    }
  } catch (err) {
    console.error(`[job-portal] consent / source not stored for ${application.id}: ${err.message}`);
  }
  try { require('./candidateListCache').markCandidateDirty(candidate.id); } catch { /* optional */ } // eslint-disable-line global-require
  await prisma.syncLog.create({
    data: {
      entity: 'Applications', status: 'Success',
      reason: `${candidate.name} → ${requirement.title} (portal ${app.reference || app.id})${resume.saved ? ' + resume' : ''}`,
      recordRef: application.id,
    },
  });
  await logAudit({
    action: 'Job Portal application received', entity: 'Application', entityId: application.id,
    toValue: `${candidate.name} · portal ${app.reference || app.id}`,
  });
  try {
    // eslint-disable-next-line global-require
    await require('./notify').notifyUsers([requirement.recruiterId, requirement.tlId].filter(Boolean), {
      title: 'New application from the job portal',
      message: `${candidate.name} → ${requirement.title}`,
      open: `/candidates/${candidate.id}`,
    });
  } catch { /* the application is in; a bell that did not ring is not a failure */ }
  // ... and a mail saying who applied for what; not awaited, so a slow mail server never holds up the apply
  if (!p.viaMail) {
    require('./portalApplyMail').mailApplied({ candidate, requirement, applicationId: application.id }) // eslint-disable-line global-require
      .catch((err) => console.error(`[job-portal] apply mail failed for ${application.id}: ${err.message}`));
  }
  return {
    status: 201,
    body: {
      ok: true, applicationId: application.id, candidateId: candidate.id, createdCandidate, stage: application.stage, resumeSaved: resume.saved,
    },
  };
}

// ATS stage -> the portal's pipeline stage (job-portal-app stages table). The
// portal has fewer, applicant-facing stages; each ATS stage lands on the one
// that describes it to the applicant.
// NEW and Recruiter Review are not sent: the portal already shows 'Applied'
// (or its own AI screening), and saying 'Applied' again would only move it back.
const PORTAL_STAGE_OF = {
  AI_INTERVIEW_REQUIRED: 'ai_screening',
  AI_INTERVIEW_SCHEDULED: 'ai_screening',
  AI_INTERVIEW_COMPLETED: 'ai_interview_done',
  RECRUITER_APPROVED: 'shortlisted',
  TL_REVIEW: 'shortlisted',
  WITH_BDE: 'with_bde',
  BDE_APPROVED: 'with_bde',
  SHARED_WITH_CLIENT: 'client_review',
  CLIENT_REVIEW: 'client_review',
  CLIENT_SHORTLISTED: 'client_review',
  INTERVIEW_SCHEDULED: 'interview_scheduled',
  INTERVIEW_COMPLETED: 'interview_scheduled',
  SELECTED: 'selected',
  OFFER: 'offer_extended',
  OFFER_ACCEPTED: 'offer_extended',
  JOINED: 'joined',
  HIRED: 'joined',
  REJECTED: 'rejected',
  HOLD: 'hold',
};

// ---- the whole picture ----------------------------------------------------

let lastRun = null;

// Every published, live requirement is upserted as an open job; every other
// TeamLink job on the portal is closed (closeOthers). Then applications made
// on the portal in the last `pullDays` days are pulled and ingested — the
// catch-up for anything the portal's push could not deliver.
// THE PORTAL'S AI INTERVIEW ON THE ATS APPLICATION (2026-10-30). The candidate takes the AI interview on the Job Portal;
// the portal sends its status with every pulled application (embed/teamlink-integration.mjs shapeApplication).
//   completed   -> Completed + the score (unless a recruiter already put a result / asked for manual review)
//   in_progress -> Started   (only from Required / Scheduled: never moves a result back)
//   abandoned / not_started -> no status change; the portal deadline is copied so reminder calls know it
// Returns true when something changed. Never fatal for the sync.
const AI_FINAL = ['Completed', 'Manual Review Requested', 'Expired'];
// THE AI INTERVIEW IS DONE ON THE JOBS SITE -> THE ATS MOVES BY ITSELF (founder 2026-11-03: "akkada candidate ai interview
// ipoganey ikkada update avvali. malli manual ga update cheyyakudadhu"; "same applies for client hiring also"): "AI interview
// booked / needed" -> "AI interview done", on its history as the system, and the recruiter / TL (and for an internal opening
// the HR desk) get a bell. The 65% rule (utils/autoSendToAts.js) still runs after it, as before.
async function aiInterviewDone(applicationId, score) {
  const a = await prisma.application.findUnique({ where: { id: applicationId }, include: { candidate: true, requirement: { include: { client: true } } } });
  if (!a || !['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED'].includes(a.stage)) return false;
  const moved = await prisma.application.updateMany({ where: { id: a.id, stage: a.stage }, data: { stage: 'AI_INTERVIEW_COMPLETED' } });
  if (!moved.count) return false;
  const r = a.requirement || {};
  const said = `AI interview done on the jobs site${score != null ? ` (score ${score}%)` : ''}`;
  await prisma.applicationStageEvent.create({
    data: {
      applicationId: a.id, candidateId: a.candidateId, fromStage: a.stage, toStage: 'AI_INTERVIEW_COMPLETED', action: said,
      comment: 'Updated by itself from the jobs site - nobody had to press anything.',
      actorUserId: null, actorName: 'TeamLink (jobs site)', actorRole: 'SYSTEM',
      requirementId: a.requirementId, requirementTitle: r.title || null, clientId: r.clientId || null,
      clientName: r.internal ? 'TeamLink Internal' : (r.client && r.client.name) || null,
    },
  }).catch(() => {});
  const internal = !!r.internal || r.hiringType === 'TeamLink Internal Hire';
  const hr = internal ? (await prisma.user.findMany({ where: { status: 'Active', atsRole: 'HR' }, select: { id: true } })).map((u) => u.id) : [];
  // eslint-disable-next-line global-require
  await require('./notify').notifyUsers([a.ownerRecruiterId, r.recruiterId, r.tlId, ...hr], {
    title: `${a.candidate ? a.candidate.name : 'A candidate'} finished the AI interview`,
    message: `${score != null ? `Score ${score}% · ` : ''}${r.title || ''}${internal ? ' — TeamLink Internal' : ''}. Check it and take the next step.`,
  }).catch(() => {});
  return true;
}

async function syncAiInterview(applicationId, iv) {
  if (!iv || typeof iv !== 'object') return false;
  const app = await prisma.application.findUnique({ where: { id: applicationId }, select: { id: true, aiInterviewStatus: true, aiInterviewScore: true, aiInterviewDeadline: true } });
  if (!app) return false;
  const data = {};
  // the ATS keeps the deadline as an India-time day (YYYY-MM-DD), as Extend deadline writes it
  const due = iv.dueAt && !Number.isNaN(new Date(iv.dueAt).getTime()) ? new Date(new Date(iv.dueAt).getTime() + 330 * 60000).toISOString().slice(0, 10) : null;
  if (due && !app.aiInterviewDeadline) data.aiInterviewDeadline = due;
  const score = Number.isFinite(Number(iv.score)) && iv.score !== null ? Math.max(0, Math.min(100, Math.round(Number(iv.score)))) : null;
  if (iv.status === 'completed' && !AI_FINAL.includes(app.aiInterviewStatus) && app.aiInterviewScore == null) {
    data.aiInterviewStatus = 'Completed';
    if (score != null) data.aiInterviewScore = score;
  } else if (iv.status === 'completed' && app.aiInterviewStatus === 'Completed' && app.aiInterviewScore == null && score != null) {
    data.aiInterviewScore = score; // the score the jobs site worked out after the interview, on a later sync
  } else if (iv.status === 'in_progress' && ['Required', 'Scheduled', null, undefined].includes(app.aiInterviewStatus)) {
    data.aiInterviewStatus = 'Started';
  }
  // finished on the jobs site: the stage follows, also when the score came in on an earlier sync
  if (!Object.keys(data).length) return iv.status === 'completed' ? aiInterviewDone(app.id, app.aiInterviewScore).catch(() => false) : false;
  await prisma.application.update({ where: { id: app.id }, data });
  if (iv.status === 'completed') await aiInterviewDone(app.id, data.aiInterviewScore != null ? data.aiInterviewScore : app.aiInterviewScore).catch((e) => console.warn('[job-portal] AI interview done:', e.message)); // eslint-disable-line no-console
  if (data.aiInterviewStatus) {
    await prisma.auditLog.create({
      data: {
        entity: 'Application', entityId: app.id, action: 'AI interview (Job Portal)', fromValue: app.aiInterviewStatus || 'Required',
        toValue: data.aiInterviewScore != null ? `${data.aiInterviewStatus} (${data.aiInterviewScore}%)` : data.aiInterviewStatus,
      },
    }).catch(() => {});
  }
  return true;
}

// The portal's applications of the last `pullDays` days: new ones into the ATS, AI interview results in, and each applicant's ATS stage
// back to the portal (what they see under My Applications). Used by fullSync and by pushStagesNow (right after a stage change).
async function pullApplications(out, pullDays, fetchFn) {
    const since = new Date(Date.now() - pullDays * 86400000).toISOString();
    const pulled = await fetchFn(`/integrations/teamlink/applications?since=${encodeURIComponent(since)}&limit=2000`, { timeoutMs: 30000 });
    const apps = (pulled && pulled.applications) || [];
    out.pulled = apps.length;
    const stageUpdates = [];
    for (const a of apps) {
      // eslint-disable-next-line no-await-in-loop
      const r = await ingestApplication(a).catch((e) => ({ status: 500, body: { error: e.message } }));
      if (r.status === 201) out.created += 1;
      if (r.status >= 400) {
        out.errors.push(`portal application ${(a.application && (a.application.reference || a.application.id)) || '?'}: ${r.body && r.body.error}`);
        continue;
      }
      // the portal's AI interview -> the ATS application (who still has to take it / who already did)
      // eslint-disable-next-line no-await-in-loop
      if (r.body && r.body.applicationId && await syncAiInterview(r.body.applicationId, a.application && a.application.aiInterview).catch(() => false)) out.aiInterviews += 1;
      // ONE GATE: Shortlisted in the Job Portal (its Send to ATS) -> into the ATS at Verify (utils/autoSendToAts.js fromPortalShortlist)
      if (r.body && r.body.applicationId && a.application && a.application.stage === 'shortlisted') {
        // eslint-disable-next-line no-await-in-loop, global-require
        const g = await require('./autoSendToAts').fromPortalShortlist(r.body.applicationId).catch((e) => ({ sent: false, why: e.message }));
        if (g.sent) { out.portalShortlisted = (out.portalShortlisted || 0) + 1; r.body.stage = 'RECRUITER_REVIEW'; }
      }
      // the 65% rule: AI interview and resume both 65% or more -> into the ATS by itself (utils/autoSendToAts.js)
      if (r.body && r.body.applicationId) {
        // eslint-disable-next-line no-await-in-loop
        const auto = await require('./autoSendToAts').checkQuietly(r.body.applicationId, { portalAppId: a.application && a.application.id }); // eslint-disable-line global-require
        if (auto.sent) out.autoAts = (out.autoAts || 0) + 1;
      }
      // STATUS BACK TO THE PORTAL: the applicant sees on the portal where
      // their application stands in the ATS.
      const atsStage = r.body && r.body.stage;
      let want = PORTAL_STAGE_OF[atsStage];
      // Sent to the ATS by a recruiter (it lands on Recruiter Review): for the applicant that is "shortlisted" (founder 2026-11-10)
      if (!want && atsStage === 'RECRUITER_REVIEW' && r.body.applicationId) {
        // eslint-disable-next-line no-await-in-loop
        const sent = await prisma.application.findUnique({ where: { id: r.body.applicationId }, select: { portalImportedAt: true } }).catch(() => null);
        if (sent && sent.portalImportedAt) want = 'shortlisted';
      }
      if (want && a.application && want !== a.application.stage) {
        stageUpdates.push({ id: a.application.id, stage: want, note: `TeamLink ATS: ${atsStage}` });
      }
    }
    if (stageUpdates.length) {
      try {
        const res2 = await fetchFn('/integrations/teamlink/applications/stages', {
          method: 'POST', timeoutMs: 30000, body: { updates: stageUpdates },
        });
        const results2 = (res2 && res2.results) || [];
        out.stageUpdates = results2.filter((x) => x.changed).length;
        results2.filter((x) => x.error).forEach((x) => out.errors.push(`status to portal for ${x.id}: ${x.error}`));
      } catch (err) {
        out.errors.push(`status updates not sent to the portal: ${err.message}`);
      }
    }
    await pushJoinedToPortal(out, fetchFn);
}

// EVERY ATS JOINING SHOWN AS JOINED IN THE PORTAL (2026-12-19: "present job portal loo unna valla lo ats loo joined vallu untey joined ani chupinchali").
// The status push above covers only applications that came through the portal. This sends each ATS joining (JOINED / HIRED) as
// { requirementId, phone, email, joinedOn }; the portal finds the person by phone / e-mail and marks the application on that requirement Joined
// (embed POST /candidates/joined). The first run after a restart looks back over everything, later ones over the last 60 days; the portal
// leaves anyone already Joined alone, so repeating is harmless.
let joinedSwept = false;
async function pushJoinedToPortal(out, fetchFn) {
  // OFF until JOB_PORTAL_JOINED_SYNC=on (2026-12-19): the first all-time sweep held the portal's single database connection and the portal stopped answering.
  if (String(process.env.JOB_PORTAL_JOINED_SYNC || '').toLowerCase() !== 'on') return;
  try {
    const days = joinedSwept ? 60 : 3650;
    const since = new Date(Date.now() - days * 86400000);
    const rows = await prisma.application.findMany({
      where: { stage: { in: ['JOINED', 'HIRED'] }, OR: [{ joinedAt: { gte: since } }, { joiningDate: { gte: since.toISOString().slice(0, 10) } }, ...(joinedSwept ? [] : [{ joinedAt: null }])] },
      select: { requirementId: true, joiningDate: true, joinedAt: true, candidate: { select: { phone: true, email: true } } },
    });
    const items = rows
      .filter((a) => a.requirementId && a.candidate && (a.candidate.phone || a.candidate.email))
      .map((a) => ({ requirementId: a.requirementId, phone: a.candidate.phone || '', email: a.candidate.email || '', joinedOn: (a.joiningDate && String(a.joiningDate).slice(0, 10)) || (a.joinedAt ? a.joinedAt.toISOString().slice(0, 10) : null) }));
    const sum = { marked: 0, created: 0 };
    for (let i = 0; i < items.length; i += 300) {
      // eslint-disable-next-line no-await-in-loop
      const r = await fetchFn('/integrations/teamlink/candidates/joined', { method: 'POST', timeoutMs: 60000, body: { items: items.slice(i, i + 300) } });
      sum.marked += (r && r.marked) || 0; sum.created += (r && r.created) || 0;
    }
    joinedSwept = true;
    out.joinedMarked = sum.marked + sum.created;
    if (sum.marked || sum.created) console.log(`[job-portal] ATS joinings shown as Joined in the portal: ${sum.marked} updated, ${sum.created} added`); // eslint-disable-line no-console
  } catch (err) {
    out.errors.push(`joinings not sent to the portal: ${err.message}`);
  }
}

// STAGE TO THE PORTAL RIGHT AWAY (founder 2026-11-10: "stage maaragane portal lo kuda ventane maarali"). A stage change on a portal
// application asks for this; 15 seconds later (several moves in a row are one run) the stages go to the portal, instead of waiting for
// the hourly sync. One run at a time; a move during a run gets one more run after it.
let stageTimer = null;
let stageRun = null;
let stageAgain = false;
let stageLast = null;
function pushStagesSoon(delayMs = 15000) {
  if (!syncToken() || require('./sandbox').isSandbox()) return false; // eslint-disable-line global-require
  if (stageTimer) clearTimeout(stageTimer);
  stageTimer = setTimeout(() => { stageTimer = null; pushStagesNow().catch(() => {}); }, delayMs);
  if (stageTimer.unref) stageTimer.unref();
  return true;
}
async function pushStagesNow({ pullDays = 90, fetchFn = portalFetch } = {}) {
  if (stageRun) { stageAgain = true; return stageRun; }
  stageRun = (async () => {
    const out = { ok: true, pulled: 0, created: 0, stageUpdates: 0, aiInterviews: 0, errors: [], error: null };
    try { await pullApplications(out, pullDays, fetchFn); } catch (err) { out.ok = false; out.error = err.message; }
    stageLast = { at: new Date().toISOString(), ...out };
    // eslint-disable-next-line no-console
    if (out.stageUpdates || !out.ok) console.log(`[job-portal] stage push: ${out.ok ? `${out.stageUpdates} status update(s) sent to the portal` : out.error}`);
    return out;
  })();
  try { return await stageRun; } finally {
    stageRun = null;
    if (stageAgain) { stageAgain = false; pushStagesSoon(5000); }
  }
}

// A requirement that is still ticked "published" but is no longer live (closed, filled ...) is not on offer on the portal. It is "Not Synced", never "Failed": the
// Health card, the ATS home and the Control Tower count every "Failed" as a problem to fix, and there is nothing to fix on a closed requirement.
// Rows that already say so are left alone, so a sync does not touch their "last updated" time every hour.
async function markNotLive(requirementIds = null) {
  return prisma.requirement.updateMany({
    where: { portalPublished: true, status: { notIn: REQUIREMENT_LIVE_STATUSES }, portalSyncStatus: { not: 'Not Synced' }, ...(requirementIds ? { id: { in: requirementIds } } : {}) },
    data: { portalSyncStatus: 'Not Synced' },
  });
}

async function fullSync({ requirementIds = null, pullDays = 90, actor = 'system' } = {}) {
  const started = new Date();
  const out = { ok: true, jobs: 0, closed: 0, pruned: 0, failed: 0, pulled: 0, created: 0, stageUpdates: 0, aiInterviews: 0, errors: [], error: null };
  // every HRMS Recruiter / TL has a portal recruiter login with the same email (utils/jobPortalRecruiters.js); never stops the sync
  // ...and a mailbox mapped to a position follows that position's holder (utils/mailboxSeats.js)
  require('./jobPortalRecruiters').ensureQuietly().then(() => require('./mailboxSeats').reconcileQuietly()); // eslint-disable-line global-require
  require('./jobPortalRecruiters').ensureBdesQuietly(); // ...and every BDE a portal login
  require('./jobPortalRecruiters').ensureHrsQuietly(); // ...and HR (they import too)
  require('./jobPortalRecruiters').closeLeftQuietly(); // ...and people who left lose theirs (founder 2026-12-21)
  require('./portalCandidatePush').pushRecentQuietly(); // new ATS / chatbot candidates appear in the portal // eslint-disable-line global-require
  require('./portalInterest').runQuietly(); // interested on WhatsApp = account, application, recruiter told (OFF until switched on) // eslint-disable-line global-require
  require('./jobPortalRecruiters').ensureAdminsQuietly(); // ...and every Admin / Super Admin a portal admin login // eslint-disable-line global-require
  try {
    // openings that came in without anything posting them (a sheet import, a restore) are posted now (utils/jobPosting.js)
    const waiting = await prisma.requirement.findMany({ where: { portalPublished: false, portalPublishedAt: null, status: { in: REQUIREMENT_LIVE_STATUSES } } });
    for (const w of waiting) await require('./jobPosting').putOnPortal(w, { actorName: 'TeamLink' }).catch(() => false); // eslint-disable-line global-require, no-await-in-loop
    const where = { portalPublished: true, status: { in: REQUIREMENT_LIVE_STATUSES } };
    // Unticked "Job Portal" on the job = not offered there (closeOthers closes it).
    const live = (await prisma.requirement.findMany({ where, include: { client: { select: { name: true, legalName: true } } } })).filter(portalTicked);
    // Every requirement ever published: a portal job outside this list belongs
    // to a requirement deleted here, and the portal removes it if nobody applied.
    const walking = new Set(await require('./walkinOpenings').walkinIds()); // eslint-disable-line global-require
    const known = await prisma.requirement.findMany({
      where: { OR: [{ portalPublished: true }, { portalPublishedAt: { not: null } }] }, select: { id: true },
    });
    // IMPORT STUBS: every requirement that is still being worked but is not live on the portal gets a CLOSED, hidden portal job, so the Job Portal's import
    // can offer ALL requirements to a recruiter (not only the published ones). They are in knownIds, so the prune keeps them.
    const liveIds = new Set(live.map((r) => r.id));
    const stubRows = await prisma.requirement.findMany({
      // every requirement, closed ones too (2026-11-21: a department's import list is ALL its requirements; "a past requirement is still a requirement")
      select: { id: true, reqCode: true, title: true, location: true, department: true, status: true, client: { select: { name: true } } },
    });
    const stubs = stubRows.filter((r) => !liveIds.has(r.id) && r.title).map((r) => ({
      requirementId: r.id,
      reqCode: r.reqCode || null,
      title: `${r.title}${r.client && r.client.name ? ` - ${r.client.name}` : ''}${r.reqCode ? ` (${r.reqCode})` : ''}`.slice(0, 160),
      location: r.location || null,
      department: r.department || null,
      status: 'closed',
      // the requirement's REAL state, for the import wizard's list (embed/import-jobs.mjs): the stub itself is always a hidden, closed portal job
      desc: `[tl-status:${String(r.status || '').toUpperCase()}]`,
      importStub: true,
    }));
    const res = await portalFetch('/integrations/teamlink/jobs/sync', {
      method: 'POST',
      timeoutMs: 60000,
      body: { jobs: live.map((x) => jobPayload({ ...x, walkin: walking.has(x.id) })).concat(stubs), closeOthers: true, pruneMissing: true, knownIds: known.map((k) => k.id).concat(stubs.map((x) => x.requirementId)) },
    });
    out.pruned = ((res && res.pruned) || []).length;
    // only the live requirements are counted / marked Synced here: the import stubs are not published
    const results = ((res && res.results) || []).filter((x) => liveIds.has(x.requirementId));
    const okIds = results.filter((x) => !x.error).map((x) => x.requirementId);
    const badIds = results.filter((x) => x.error).map((x) => x.requirementId);
    out.jobs = okIds.length;
    out.failed = badIds.length;
    out.closed = ((res && res.closed) || []).length;
    const scope = (ids) => (requirementIds ? ids.filter((id) => requirementIds.includes(id)) : ids);
    if (okIds.length) {
      await prisma.requirement.updateMany({ where: { id: { in: scope(okIds) } }, data: { portalSyncStatus: 'Synced' } });
      // the Job Portal posting a portal outage left "Failed" is Posted again once the sync puts the job back on the portal
      // (live 2026-11-17: 18 live jobs synced for weeks but still showed "Failed" from the 27-29 Oct outage)
      await prisma.requirementPosting.updateMany({ where: { requirementId: { in: scope(okIds) }, source: 'jobportal', status: 'Failed' }, data: { status: 'Posted', errorMessage: null, postedAt: new Date(), lastTriedAt: new Date() } }).catch(() => {});
    }
    if (badIds.length) await prisma.requirement.updateMany({ where: { id: { in: scope(badIds) } }, data: { portalSyncStatus: 'Failed' } });
    // Published but no longer live: it cannot be on offer, so it is not "Synced" - and it is not "Failed" either.
    await markNotLive(requirementIds);

    await pullApplications(out, pullDays, portalFetch);
    // Naukri / Shine responses read from the recruiters' mailboxes (portal jobs of their own) -> ATS applications (utils/mailImports.js)
    const mail = await require('./mailImports').pullQuietly({ sinceDays: pullDays }); // eslint-disable-line global-require
    if (mail && !mail.error) { out.mailAdded = mail.added; out.mailWaiting = mail.waiting; out.created += mail.added; }
  } catch (err) {
    out.ok = false;
    out.error = err.message;
  }
  lastRun = { at: started, actor, ...out };
  // An AUTOMATIC run (startup / hourly) that fails exactly like the previous
  // run is not logged again, so a portal that is switched off does not add an
  // identical "not reachable" row on every restart. A manual Sync / Retry is
  // always logged.
  const logStatus = out.ok && !out.failed && !out.errors.length ? 'Success' : 'Failed';
  const counts = `${out.jobs} requirement(s) live, ${out.closed} closed, ${out.pruned} removed (requirement deleted), ${out.failed} failed; `
    + `${out.pulled} portal application(s) checked, ${out.created} new in the ATS, ${out.stageUpdates} status update(s) sent back, ${out.aiInterviews} AI interview update(s) received.`;
  const reason = out.ok
    ? `Job Portal sync (${actor}): ${counts}${out.errors.length ? ` ${out.errors.length} problem(s): ${out.errors.slice(0, 3).join('; ')}` : ''}`
    : `Job Portal sync (${actor}) failed: ${out.error}`;
  if (actor === 'startup' || actor === 'hourly') {
    const prev = await prisma.syncLog.findFirst({
      where: { entity: 'Requirements', reason: { startsWith: 'Job Portal sync' } },
      orderBy: { createdAt: 'desc' }, select: { status: true, reason: true },
    }).catch(() => null);
    if (prev && prev.status === 'Failed' && !out.ok && String(prev.reason || '').endsWith(` failed: ${out.error}`)) return out;
    // Every nodemon restart runs a startup sync; one that changed nothing and
    // reads like the last automatic row is not logged again.
    const nothingMoved = out.ok && !out.closed && !out.pruned && !out.failed && !out.created && !out.stageUpdates && !out.errors.length;
    if (nothingMoved && prev && prev.status === 'Success' && /^Job Portal sync \((startup|hourly)\): /.test(prev.reason || '')
      && String(prev.reason).replace(/^Job Portal sync \((startup|hourly)\): /, '') === counts) return out;
  }
  await prisma.syncLog.create({ data: { entity: 'Requirements', status: logStatus, reason } }).catch(() => {});
  return out;
}

// EVERY 2 MINUTES (not only hourly): the applications whose AI interview started / finished lately, so "done on the jobs site"
// shows in the ATS within minutes. Runs only while somebody is waiting for an AI interview. JOB_PORTAL_AI_POLL_MS (0 = off).
let aiLast = null; let aiBusy = false;
// SEND TO ATS IN THE PORTAL -> THE ATS WITHIN A MINUTE (founder 2026-12-01: "akkada recruiters send to ats click chesthey ikkadiki
// raavali"): every minute, the applications the portal moved to Shortlisted since the last look - whenever they applied, so an old
// application shortlisted today is not missed by the hourly sync's newest-2000 window - are brought in (a Talent Pool send creates the
// application here too) and put at Verify (utils/autoSendToAts.js fromPortalShortlist).
let shortBusy = false;
let shortLast = null;
async function pollShortlisted() {
  if (shortBusy || !syncToken()) return { skipped: true };
  shortBusy = true;
  try {
    const since = shortLast ? new Date(shortLast.getTime() - 5 * 60000) : new Date(Date.now() - 2 * 86400000);
    const started = new Date();
    const pulled = await portalFetch(`/integrations/teamlink/applications?shortlistedSince=${encodeURIComponent(since.toISOString())}&limit=500`, { timeoutMs: 20000 });
    const out = { checked: 0, moved: 0 };
    for (const a of (pulled && pulled.applications) || []) { // eslint-disable-line no-restricted-syntax
      if (!a.application || a.application.stage !== 'shortlisted') continue;
      // eslint-disable-next-line no-await-in-loop
      const r = await ingestApplication(a).catch(() => null);
      if (!r || !r.body || !r.body.applicationId) continue;
      out.checked += 1;
      // eslint-disable-next-line no-await-in-loop, global-require
      const g = await require('./autoSendToAts').fromPortalShortlist(r.body.applicationId).catch(() => ({ sent: false }));
      if (g.sent) out.moved += 1;
    }
    shortLast = started;
    if (out.moved) console.log(`[job-portal] ${out.moved} shortlisted in the portal -> ATS Verify`); // eslint-disable-line no-console
    return out;
  } catch (e) {
    return { error: e.message };
  } finally { shortBusy = false; }
}

async function pollAiInterviews() {
  if (aiBusy || !syncToken()) return { skipped: true };
  aiBusy = true;
  try {
    const waiting = await prisma.application.count({ where: { stage: { in: ['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED'] } } });
    if (!waiting) return { skipped: true };
    const since = aiLast ? new Date(aiLast.getTime() - 10 * 60000) : new Date(Date.now() - 7 * 86400000);
    const started = new Date();
    const pulled = await portalFetch(`/integrations/teamlink/applications?aiSince=${encodeURIComponent(since.toISOString())}&limit=300`, { timeoutMs: 20000 });
    const out = { checked: 0, updated: 0 };
    for (const a of (pulled && pulled.applications) || []) {
      // eslint-disable-next-line no-await-in-loop
      const r = await ingestApplication(a).catch(() => null);
      if (!r || !r.body || !r.body.applicationId) continue;
      out.checked += 1;
      // eslint-disable-next-line no-await-in-loop
      if (await syncAiInterview(r.body.applicationId, a.application && a.application.aiInterview).catch(() => false)) out.updated += 1;
      // eslint-disable-next-line no-await-in-loop, global-require
      await require('./autoSendToAts').checkQuietly(r.body.applicationId, { portalAppId: a.application && a.application.id });
    }
    aiLast = started;
    return out;
  } catch (e) {
    return { error: e.message };
  } finally { aiBusy = false; }
}

let timer = null;
function startSchedule() {
  if (timer || !syncToken()) {
    if (!syncToken()) console.log('[job-portal] JOB_PORTAL_SYNC_TOKEN not set — portal sync is off.');
    return;
  }
  const every = process.env.JOB_PORTAL_SYNC_INTERVAL_MS === undefined
    ? 3600000 : Number(process.env.JOB_PORTAL_SYNC_INTERVAL_MS);
  const run = (actor) => fullSync({ actor }).then((r) => {
    if (!r.ok) console.warn(`[job-portal] ${actor} sync: ${r.error}`);
  }).catch(() => {});
  // After boot, so the embedded portal (started alongside) has a moment.
  setTimeout(() => run('startup'), 30000).unref();
  if (every > 0) timer = setInterval(() => run('hourly'), every);
  if (timer) timer.unref();
  // interested on WhatsApp is registered within two minutes, not at the next hourly sync (does nothing while switched off)
  setInterval(() => { require('./portalInterest').runQuietly(); }, 120000).unref(); // eslint-disable-line global-require
  const aiEvery = process.env.JOB_PORTAL_AI_POLL_MS === undefined ? 120000 : Number(process.env.JOB_PORTAL_AI_POLL_MS);
  if (aiEvery > 0) setInterval(() => { pollAiInterviews().catch(() => {}); }, aiEvery).unref();
  const shortEvery = process.env.JOB_PORTAL_SHORTLIST_POLL_MS === undefined ? 60000 : Number(process.env.JOB_PORTAL_SHORTLIST_POLL_MS);
  if (shortEvery > 0) setInterval(() => { pollShortlisted().catch(() => {}); }, shortEvery).unref();
}

function status() {
  return {
    url: portalUrl(),
    configured: !!(syncToken() && pushSecret()),
    embedded: embed().enabled(),
    lastRun,
  };
}

// A real reachability check for Integrations → Test: is the portal answering,
// do the sync secrets work? Never throws.
async function ping() {
  if (require('./sandbox').isSandbox()) return { ok: false, result: 'Sandbox — the job portal is never contacted from the test sandbox' }; // eslint-disable-line global-require
  if (!(syncToken() && pushSecret())) return { ok: false, result: 'JOB_PORTAL_SYNC_TOKEN / JOB_PORTAL_PUSH_SECRET are not set in backend/.env' };
  try {
    await portalFetch('/integrations/teamlink/ping', { timeoutMs: 8000 });
    return { ok: true, result: `Connected — the job portal is running and answering at ${portalUrl()}/` };
  } catch (err) {
    return { ok: false, result: `Failed — ${err.message}` };
  }
}

// ONE MANUAL SYNC AT A TIME. A full sync (every requirement + the newest 2000 portal applications) takes about 4 minutes, but a browser request is cut off after
// 60 s ("TeamLink took too long to answer", 28 Dec 2026 - the sync had worked, only its answer was cut, and two presses started two runs at once). The Sync now /
// Try sync now buttons start the run through here: a second press joins the run that is already going, and a button waits only waitMs for the result; a slower
// run goes on in the background (it writes its own log row) and the screen is told "running".
let manualRun = null;
function manualSyncRunning() { return manualRun ? { startedAt: manualRun.startedAt, actor: manualRun.actor } : null; }
async function runManualSync(actor, work, waitMs = Number(process.env.JOB_PORTAL_SYNC_WAIT_MS) || 35000) {
  const joined = !!manualRun;
  if (!manualRun) {
    const m = { startedAt: new Date(), actor, promise: null };
    m.promise = Promise.resolve().then(work).then((value) => ({ value }), (error) => ({ error })).finally(() => { if (manualRun === m) manualRun = null; });
    manualRun = m;
  }
  const m = manualRun;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  const got = await Promise.race([m.promise, late]);
  clearTimeout(timer);
  if (!got) return { running: true, joined, startedAt: m.startedAt, actor: m.actor };
  return { done: true, joined, ...got };
}

module.exports = {
  markNotLive, runManualSync, manualSyncRunning,
  jobPayload,
  pollShortlisted,
  portalUrl, portalJobId, jobUrl, secretMatches, pushRequirement, ingestApplication, fullSync, syncAiInterview,
  startSchedule, status, ping, findCandidateByContact, PORTAL_STAGE_OF, pushStagesSoon, pushStagesNow, lastStagePush: () => stageLast, portalJobLive, portalApi, portalFetch, syncAiInterview,
  pollAiInterviews, aiInterviewDone,
};

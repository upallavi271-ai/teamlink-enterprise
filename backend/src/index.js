require('dotenv').config();
// TEST SANDBOX (utils/sandbox.js): only when TEST_MODE=1 / TEAMLINK_SANDBOX=1 —
// refuses the real DB/port, then hard-disables every outbound channel.
const sandbox = require('./utils/sandbox');
sandbox.assertSafe();
sandbox.installGuards();
// A SEPARATE COMPANY's copy of this app (COMPANY_KEY in its .env, docs/second-company.md) refuses to run on any database that is not its own.
// Does nothing at all on TeamLink and on every PC (no COMPANY_KEY).
require('./utils/companyGuard').start();
const path = require('path');
const express = require('express');
const cors = require('cors');

// ASYNC ROUTE ERRORS GO TO THE ERROR HANDLER, NOT THE PROCESS.
// Express 4 never looks at the promise an async handler returns, so a thrown
// database error inside one became an unhandled rejection and Node took the
// whole API down with it (one bad requirement save left every screen dead
// until nodemon saw a file change). Every handler's rejection is now passed to
// next(), which answers that one request with a 500 and keeps serving the
// rest. Patched once, here, before any router is built.
const Layer = require('express/lib/router/layer');
const handleRequest = Layer.prototype.handle_request;
Layer.prototype.handle_request = function handleAsync(req, res, next) {
  if (this.handle.length > 3) return handleRequest.call(this, req, res, next); // error middleware
  try {
    const result = this.handle(req, res, next);
    if (result && typeof result.catch === 'function') result.catch(next);
    return result;
  } catch (err) {
    return next(err);
  }
};

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const requirementRoutes = require('./routes/requirements');
const jobPortalRoutes = require('./routes/jobPortal');
const candidateRoutes = require('./routes/candidates');
const applicationRoutes = require('./routes/applications');
const followUpRoutes = require('./routes/followups');
const dashboardRoutes = require('./routes/dashboard');
const employeeRoutes = require('./routes/employees');
const employeeFieldRoutes = require('./routes/employeeFields'); // HRMS item 15 — Manage Fields
const attendanceRoutes = require('./routes/attendance');
const leaveRoutes = require('./routes/leave');
const latePermissionRoutes = require('./routes/latePermission'); // late coming: apply + approve (same chain as leave)
const payrollRoutes = require('./routes/payroll');
const invoiceRoutes = require('./routes/invoices');
const bankRoutes = require('./routes/bank');
const publicRoutes = require('./routes/public');
const performanceRoutes = require('./routes/performance');
const hrAuditRoutes = require('./routes/hrAudit'); // HR audit checks: read-only lists of what looks wrong (HR / Admin only)
const docRegisterRoutes = require('./routes/docRegister'); // Document expiry, NDAs and policy versions: its own four tables, reminders OFF until HR switches them on
const goalsRoutes = require('./routes/goals'); // Goals, improvement plans, one-to-ones and review cycles: its own eight Perf* tables, reminders OFF until HR switches them on
const complianceRoutes = require('./routes/compliance'); // Compliance calendar, statutory records, self-audits, findings and gratuity register (sections of HR audit checks): its own six Compliance* tables, reminders OFF until HR switches them on
const trainingRoutes = require('./routes/training'); // Training needs, mandatory training, sessions, skill matrix, development plans and costs (sections of Performance & Development > LMS): its own eight Train* tables, reminders OFF until HR switches them on
const successionRoutes = require('./routes/succession'); // Succession planning (a view of the Organization Chart page): its own five Succ* tables, confidential, reminders OFF until HR switches them on
const lmsRoutes = require('./routes/lms');
const projectRoutes = require('./routes/projects');
const surveyRoutes = require('./routes/surveys');
const documentRoutes = require('./routes/documents');
const announcementRoutes = require('./routes/announcements');
const adminRoutes = require('./routes/admin');
const reportRoutes = require('./routes/reports');
const atsReportRoutes = require('./routes/atsReports');
const officeRoutes = require('./routes/office');
const atsExtrasRoutes = require('./routes/atsExtras');
const interviewsJoiningRoutes = require('./routes/interviewsJoining');
const employeeRecordRouter = require('./routes/employeeRecords');
const shiftPatternRoutes = require('./routes/shiftPatterns');
const helpdeskRoutes = require('./routes/helpdesk');
const assetInventoryRoutes = require('./routes/assetInventory');
const weeklyIdeaRoutes = require('./routes/weeklyIdeas');
const resignationRoutes = require('./routes/resignations');
const dataImportRoutes = require('./routes/dataImport');
const positionRoutes = require('./routes/positions');
const agreementSealRoutes = require('./routes/agreementSeal');
const hrmsDashboardRoutes = require('./routes/hrmsDashboard');
const escalationRoutes = require('./routes/escalation');
const taskRoutes = require('./routes/tasks');
const assistantRoutes = require('./routes/assistant');
const agentRoutes = require('./routes/agent');
const mailWorker = require('./utils/mailWorker');

// hrManagedCreate: only someone with HRMS Employee Management reach may
// create these record types for another employee. Resolved by the permission
// engine at request time (req.user.caps.hrmsManage), not by a role list here.

const app = express();
// Separate company copies only: answer nothing until the database has been confirmed as that company's own (utils/companyGuard.js).
app.use(require('./utils/companyGuard').middleware);
// APP VERSION (utils/releaseNotes.js, ATS audit 2026-11-18): /api/v1/... is the same API as /api/..., every answer names the version, GET /api/version
app.use(require('./utils/releaseNotes').versionPrefix);
app.use(require('./utils/releaseNotes').headers);
app.get('/api/version', (req, res) => res.json(require('./utils/releaseNotes').info()));
// WEB HARDENING (utils/webSecurity.js): no X-Powered-By; 'trust proxy' only when TRUST_PROXY is set (default off).
require('./utils/webSecurity').configureApp(app);
// CREDENTIAL MATERIAL NEVER LEAVES THE SERVER (hrms-24 §12). Many routes
// include a related User row (a requirement's recruiter / BDE, an audit
// entry's actor) and res.json() would otherwise serialise its bcrypt hash and
// set-password token hash along with the name. Stripped here, once, for every
// JSON response — no screen reads them.
const NEVER_SERIALISED = new Set(['passwordHash', 'setPasswordTokenHash', 'agreementOtpHash', 'verifyOtpHash', 'mobileVerifiedHash', 'emergencyVerifiedHash', 'codeHash', 'passwordEnc', 'extraEnc']); // + the credentials vault's ciphertext (utils/credentialVault.js)
app.set('json replacer', (key, value) => (NEVER_SERIALISED.has(key) ? undefined : value));
// VENDOR PORTAL ISOLATION (utils/vendorAuth.js): a vendor session may reach
// /api/vendor-portal/* and NOTHING else — every other path answers 403.
// First, ahead of every proxy, static mount and router, so none can forget it.
app.use(require('./utils/vendorAuth').vendorSessionGuard);
// PARTNER PORTAL ISOLATION (B7, utils/partnerAuth.js): a partner session may
// reach /api/partner-portal/* and NOTHING else — every other path answers 403.
app.use(require('./utils/partnerAuth').partnerSessionGuard);
// CLIENT + CANDIDATE PORTAL ISOLATION (utils/externalPortalAuth.js): these two
// logins share the staff secret, so they get a deny-by-default allow-list of
// the portal paths instead of a separate token. Every other /api path = 403.
app.use(require('./utils/externalPortalAuth').externalSessionGuard);
// ...and every JSON answer to those four kinds of login is scrubbed of staff-only keys (safety net, 2026-10-13).
app.use(require('./utils/externalPortalAuth').outboundScrub);
// GENERAL API RATE LIMIT (utils/apiRateLimit.js, 2026-10-13): 600/min per signed-in login, 120/min per IP otherwise, stricter for
// sign-in, reset, exports and bulk sends; 429 in plain words. Skipped for /api/health, non-/api paths and the sandbox.
app.use(require('./utils/apiRateLimit').apiRateLimit);
// THE TEAMLINK JOB PORTAL at /jobs (utils/jobPortalEmbed.js): the customer's
// portal, unchanged, proxied from its internal port. Ahead of every body
// parser so uploads stream through. JOB_PORTAL_EMBED=0 switches it off.
app.use(require('./utils/jobPortalEmbed').proxy());
// GREEN START (Omni-Channel app) at /omni-gs (web) and /omni-gs-api (its API): own app, signed-cookie + role gated,
// OFF unless GREENSTART_ENABLED=true (utils/greenStartEmbed.js). Ahead of the body parsers so the API streams through.
app.use(require('./utils/greenStartEmbed').proxy());
// Security headers (nosniff, frame, referrer, HSTS in production over https, report-only CSP on /api).
// After the /jobs proxy on purpose: the embedded Job Portal keeps its own headers.
app.use(require('./utils/webSecurity').securityHeaders);
// Provider callbacks (WhatsApp delivery ticks + replies, SMS delivery reports, call
// results): public, each proves itself; brings its own body parser to keep the raw
// bytes for the signature check (routes/webhooks.js).
// EXOTEL AI CALLING (2026-10-22): Exotel's status callback + the Voicebot text turn. Own proof (secret key / signature / IP list), own body parser. Ahead of the general webhooks router. calling/webhook.js
app.use('/api/webhooks/exotel-ai', require('./calling/webhook'));
// RCS (rcssms.in, 2026-10-30): template approvals + delivery reports, ?token=RCS_WEBHOOK_SECRET, always 200. Own body parser (JSON / form / text).
app.use('/api/webhooks/rcs', require('./routes/rcsWebhook'));
app.use('/api/webhooks', require('./routes/webhooks'));
app.use('/api/public/facebook-connect', require('./utils/facebookConnect').router); // Facebook sends the browser back here after "Connect with Facebook" (the signed state proves it)
app.use('/api/public/youtube-connect', require('./utils/youtubeConnect').router); // Google sends the browser back here after "Connect YouTube" (the signed state proves it)
app.use('/api/public/linkedin-connect', require('./utils/linkedinConnect').router); // LinkedIn sends the browser back here after "Connect LinkedIn" (the signed state proves it)
app.use('/api/public/job-card', require('./utils/jobCard').router); // the picture of an open job that Instagram fetches when a job is posted there
// Omni-Channel email delivery events (bounce / complaint / delivered): signed, raw body, so it sits before the JSON parser (routes/outreachWebhook.js).
app.use('/api/public/outreach/webhook', require('./routes/outreachWebhook'));
// TeamLink WhatsApp numbers on Omni-Channel's Settings page (routes/omniNumbers.js): its own CORS for the Green Start address, so ahead of the site-wide one.
app.use(require('./routes/omniNumbers'));
// a WhatsApp number connected inside Omni-Channel also lands in TeamLink (server to server, signed; routes/omniWaFromOmni.js)
app.use(require('./routes/omniWaFromOmni'));
// CORS: open only for the public paths third parties use; everything else = CORS_ORIGINS / this site / localhost in dev.
// A lead from the company's website (a form on another site, with the API key): its own open CORS, so it comes before the app's (routes/crmWebsite.js).
app.use('/api/crm/leads/public', require('./routes/crmWebsite'));
// CRM wave B (2026-11-24): the website chat bubble / visit tracker (open CORS), landing pages, events, surveys, the preference centre, email
// open / click tracking and the provider webhooks - all no-login, each proves itself (routes/crmBPublic.js)
app.use('/api/crm-public/b', require('./routes/crmBPublic'));
// CRM wave C (2026-11-24): leads from email, the chat box, Facebook / LinkedIn / Google lead forms, IndiaMART, JustDial - no login, the capture key (routes/crmCapture.js)
app.use('/api/crm/capture', require('./routes/crmCapture'));
// Market wave C (2026-11-21): the LinkedIn sourcing browser extension's door - its own open CORS, the per-person key is the login (routes/mktPublic.js).
app.use('/api/public/mkt/ext', require('./routes/mktPublic').ext);
app.use(require('./utils/webSecurity').corsMiddleware());
// Employee Monitoring: an agent batch of activity can be larger than the site-wide 100 kB JSON limit.
app.use('/api/monitoring/activity', express.json({ limit: '1mb' }));
// Employee Monitoring screenshots (founder 2026-11-17): the agent uploads a JPEG as the raw request body (any content type, up to 2 MB).
app.use('/api/monitoring/agent/screenshot', express.raw({ type: () => true, limit: '2mb' }));
// AI Marketing > AI Images: the public link of an APPROVED picture (for posts and the Content Calendar). No login: the link carries an HMAC of
// the picture's id, so it cannot be guessed, and it stops answering as soon as the picture is sent back or deleted (marketing/images.js).
app.get('/api/mk-image/:id/:file', async (req, res, next) => {
  try {
    const parts = String(req.params.file || '').split('.');
    const f = await require('./marketing/images').publicFile(req.params.id, parts[0], parts[1] || '');
    if (!f) return res.status(404).type('text/plain').send('Not found');
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(f.path);
  } catch (e) { return next(e); }
});
// AI Marketing brand logo: a picture of up to 300 KB arrives as base64 JSON (marketing/settings.js cleanLogo checks the real size and type)
app.use('/api/outreach/gs/marketing/brand/logo', express.json({ limit: '600kb' }));
app.use('/api/outreach/gs/marketing/poster', express.json({ limit: '700kb' })); // AI Images > Poster: a client's logo travels with the poster (a picture of up to 300 KB)
app.use('/api/outreach/gs/marketing/projects', express.json({ limit: '700kb' })); // a client's logo travels with the project (a picture of up to 300 KB)
app.use('/api/public/mk-project', express.json({ limit: '700kb' })); // the client's request form can carry their logo
app.use('/api/portal/client/posts/brand', express.json({ limit: '600kb' })); // the client app's Brand kit: a logo of up to 300 KB (2026-12-08)
app.use('/api/office-expenses/monthly-plan/read', express.json({ limit: '5mb' })); // the expenditure tracker workbook, sent as text
app.use('/api/dashboard/ats/home/report-file', express.json({ limit: '2mb' })); // the rows of a report's box, to be made into an Excel / CSV file
app.use('/api/dashboard/ats/home/report-imports', express.json({ limit: '200kb' })); // a team's daily report as text
app.use('/api/followup-report/import', express.json({ limit: '2mb' })); // the follow-up import's choices: one per row of a sheet of up to 5,000 rows
app.use('/api/admin/letter-signatory', express.json({ limit: '4mb' })); // Company Setup > the stamp and signature picture, as a data URL (a phone photo, shrunk on the screen first)
// Market wave C: a job board's signed application webhook needs the raw body for its HMAC (routes/mktPublic.js).
app.use('/api/public/mkt/boards', express.raw({ type: () => true, limit: '2mb' }));
app.use('/api/crm-public/razorpay', express.raw({ type: () => true, limit: '1mb' })); // the Razorpay webhook is checked against its raw bytes (crm/payLink.js)
app.use('/api/public/vendorsz', express.raw({ type: () => true, limit: '1mb' })); // ATS wave 2 Z: a BGV / assessment vendor's result call is checked against its raw bytes (utils/atsPlus/vendorsZ.js)
app.use(express.json());
app.use('/api', require('./utils/tellChoice').middleware); // the recruiter's "Send message to candidate" tick (2026-12-26)
// BANK AND ID NUMBERS (utils/employeeRedact.js numbersGuard): another person's account / PAN / UAN / PF / ESI / Aadhaar numbers leave the
// server in full only to Super Admin, Admin, HR and the payroll desk, whichever list or screen asked. Before every router, on purpose.
app.use('/api', require('./utils/employeeRedact').numbersGuard);
app.use('/api', require('./utils/mktb/gov').requestContext); // market wave B: an AI call knows who asked and from where (the AI governance log)
// ATS plus webhooks / Slack / Teams (utils/atsPlus/integrations.js): after a 2xx answer of a watched route the event is sent - OFF until an Admin switches it on.
app.use(require('./utils/atsPlus/integrations').eventMiddleware);
// CLIENT UPDATES (utils/clientUpdateEvents.js -> utils/atsUpdates.js): after a 2xx answer of a client-side route, everyone concerned gets a pop-up + mail (founder 2026-11-23).
app.use(require('./utils/clientUpdateEvents').middleware);
// WHO LEFT AFTER JOINING (utils/joinedRule.js): a fresh set is loaded before ANY route runs, so no Joined list or number is ever built from an empty set
app.use('/api', require('./utils/joinedRule').middleware());
// WHO LOOKED AT WHAT (utils/readLog.js): a candidate / employee record or document opened is written after the answer (200 only).
app.use(require('./utils/readLog').middleware());
// FAILED REQUESTS (utils/apiErrors.js): every 500+ answer recorded and grouped; 5 of the same in 10 minutes -> the developer team is told.
app.use(require('./utils/apiErrors').middleware());
// OVERLOAD PROTECTION (utils/heavyGate.js): the big list / report requests take turns (12 at a time) instead of all at once.
app.use(require('./utils/heavyGate').middleware());
// a write through the API raises the data version the short answer memo (utils/responseMemo.js) is keyed on
app.use('/api', require('./utils/responseMemo').writeWatcher());
// a person's own save makes their kept bell / today / health answers fresh at once (utils/pollMemo.js)
app.use(require('./utils/pollMemo').writeWatcher());

app.get('/api/health', (req, res) => res.json(process.env.COMPANY_KEY ? { ok: true, company: String(process.env.COMPANY_KEY).trim().toLowerCase() } : { ok: true }));
// SUPER ADMIN "VIEW AS" IS READ-ONLY (utils/viewAs.js): a View-as token may
// only GET, plus a short allow-list of POSTs that just read. Ahead of every
// router, so no route can forget it.
app.use('/api', require('./utils/clientDepth').portalMiddleware); // counts what a client login does in the portal (utils/clientDepth.js)
app.use('/api', require('./utils/dateParamGuard')); // a bad / reversed From-To of any list: 400 with words, never ignored (2026-11-20)
app.use('/api', require('./utils/viewAs').viewAsGuard);
// EXIT GUARD scope (utils/exitFlow.js): marks a web request, so a leaving status (Relieved / Exited / Terminated) can only be
// written with an approved exit behind it. Scripts and workers run outside a request and are not affected.
app.use('/api', require('./utils/exitFlow').requestScope);
app.use('/api', require('./utils/reqDepartments').middleware); // extra departments of a job: index refreshed per request burst (2026-10-13)
app.use('/api', require('./utils/reqTeamLeads').middleware); // extra team leads of a job (reqTls.<jobId>), same pattern (2026-10-14)
app.use('/api', require('./utils/responseRecipients').middleware); // who receives a job's responses: index for scope.js (2026-11-20)
require('./utils/responseRecipients').ensure().catch((e) => console.error('[resp-recipients] setup:', e.message)); // tables + "went live" date at start

// ---------------------------------------------------------------------------
// TeamLink Job Portal — served verbatim as a static asset.
//
// The portal is the customer's own self-contained single-file app. It lives at
// frontend/public/job-portal/index.html (~1.5MB), is never imported by any JS
// module, and is served as-is so that every feature and field behaves exactly
// as it does when the file is opened on its own. It routes on the URL hash, so
// the sub-path mount needs no rewriting.
//
// The frontend dev server / static host serves the same file at the same
// stable route, /job-portal/; this mount makes it reachable from the API
// origin too (e.g. a deployment that fronts only this process).
//
// SYNC SEAM: the portal currently keeps its jobs, candidates, applications and
// resumes in browser local storage (tl_job_portal_state_v1), so nothing it
// records reaches this database. A real Enterprise <-> Portal sync attaches
// here: give the portal an API to read requirements from and to POST
// applications, candidate profiles and resumes back into, then have stage and
// status changes flow out the same way. Nothing below fakes that today, and
// Administration -> Integrations says so on screen.
// ---------------------------------------------------------------------------
const JOB_PORTAL_DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'job-portal');
// express.static resolves "/job-portal/" to index.html on its own. The bare
// "/job-portal" form needs an explicit redirect, written app-level and matched
// on the exact path so it cannot also match "/job-portal/" and loop (a
// mounted app.get('/job-portal') would match both — Express is not strict
// about the trailing slash).
// REPLACED (Sep 2026): the Job Portal is now its own application
// (job-portal-app/, JOB_PORTAL_URL, default http://localhost:4323), synced
// both ways through utils/jobPortalBridge.js. /job-portal on this origin now
// forwards there; the old single-file build above is no longer served.
void JOB_PORTAL_DIR;
// BIOMETRIC DEVICE — the eSSL ADMS / iClock push endpoint (routes/iclock.js).
// No login: only a serial registered under Integrations -> Biometric is served.
app.use('/iclock', require('./routes/iclock'));
// The same endpoints under the HRMS layout: Nginx on :8080 forwards the
// device's /iclock/cdata.aspx to /api/biometric-device/cdata (and getrequest,
// devicecmd, rtdata). No login here either — the serial is the key.
app.use('/api/biometric-device', require('./routes/iclock'));

app.use('/job-portal', (req, res) => res.redirect(302, `${require('./utils/jobPortalBridge').portalUrl()}/`));

// OMNICHANNEL — the Green Start app (source in omnichannel-web/, built into
// frontend/public/omnichannel/ with --base=/omnichannel/). It routes on the
// path, so any page that is not a file is answered with its index.html.
const OMNICHANNEL_DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'omnichannel');
app.use('/omnichannel', express.static(OMNICHANNEL_DIR, { index: 'index.html' }));
app.get(/^\/omnichannel(\/.*)?$/, (req, res, next) => {
  if (/\.[a-z0-9]+$/i.test(req.path)) return next();
  return res.sendFile(path.join(OMNICHANNEL_DIR, 'index.html'));
});

// AGREEMENTS ARE NOT FOR TLs / STLs / RECRUITERS / HR (user, 2026-10-12) - the safety net behind the per-route cuts
// (utils/agreementPrivacy.js): no agreement key or wording leaves these routers for those logins.
app.use([
  '/api/clients', '/api/client-merge', '/api/requirements', '/api/job-portal', '/api/candidates', '/api/candidate-resumes', '/api/candidate-duplicates',
  '/api/doc-fill', '/api/rejections', '/api/applications', '/api/followups', '/api/dashboard', '/api/reports', '/api/ats-reports', '/api/ats-insights', '/api/ats-daily',
  '/api/ats-report-pack', '/api/pending-work', '/api/ats', '/api/ats-io', '/api/assistant', '/api/agent', '/api/insights', '/api/auth', '/api/admin/notifications',
  '/api/messaging', '/api/agreement', '/api/offer-link', '/api/job-publish', '/api/job-dist', '/api/job-broadcast', '/api/join-drop',
], require('./utils/agreementPrivacy').agreementGuard);
// Client contact / commercial fields reach the client desk only — see
// utils/clientRedact.js. Mounted ahead of the ATS routers it filters.
app.use([
  '/api/requirements', '/api/job-portal', '/api/candidates', '/api/applications', '/api/followups',
  '/api/dashboard', '/api/reports', '/api/ats-reports', '/api/ats-insights', '/api/ats', '/api/assistant', '/api/agent',
], require('./utils/clientRedact').clientFieldGuard);
// The same BDE / "Candidate contact and salary" cut for the ATS routers that
// answer outside the list above and embed candidates (client detail, rejections,
// resumes, ATS import / export previews). Client fields are not touched here.
app.use([
  '/api/clients', '/api/rejections', '/api/candidate-resumes', '/api/ats-io', '/api/candidate-duplicates',
], require('./utils/clientRedact').atsPrivacyGuard);
app.use('/api/public/candidate-form', require('./omniwa/candidateForm').router); // the WhatsApp candidate's details form: a secret link per chat (founder 2026-12-05)
app.use('/api/auth', authRoutes);
// COMPANY SWITCHER (utils/companyBridge.js): TeamLink's "Companies" menu and the one-way door into a separate company's copy. It answers
// "nothing set up" until its key files exist and changes nothing about any other route.
app.use('/api/company-bridge', require('./routes/companyBridge'));
// FORMER EMPLOYEES (Exited / Relieved): the limited page - own payslips and letters only (utils/formerAccess.js).
app.use('/api/former', require('./routes/former'));
app.use('/api/clients', clientRoutes);
app.use('/api/step-requests', require('./routes/stepRequests')); // the BDE moves a Selected person to Joined / Dropped / Left / Replaced, the BDE TL approves (founder 2026-12-05)
app.use('/api/company-documents', require('./routes/companyDocuments').staff); // our company's papers (GST, PAN, MSME ...) shared with any client or by link (founder 2026-12-04)
app.use('/api/public/walkin', require('./routes/walkin').pub); // the walk-in candidate's QR form: one registration lands in the ATS (founder 2026-12-05)
app.use('/api/walkin', require('./routes/walkin').staff); // HR / Admin: the walk-in QR of an internal opening
app.use('/api/public/company-doc', require('./routes/companyDocuments').pub); // the link page: anyone with the link, until it expires or is taken back
// AGREEMENT PREPARATION WORKFLOW (2026-10-13): BDE > Purna Sir (HR) > BDE TL > client. Its own door so the HR step never opens the client routes.
app.use('/api/agreement-flow', require('./routes/agreementFlow'));
app.use('/api/client-merge', require('./routes/clientMerge')); // Duplicate clients (SA/Admin)
app.use('/api/client-followlog', require('./routes/clientFollowLog')); // the dated follow-up log of a client: comments by everyone + Excel import (2026-11-03)
app.use('/api/followup-report', require('./routes/followUpReport')); // the team follow-up report: a TL reads all recruiters' follow-ups, a recruiter only their own (2026-11-20)
// JOB PORTAL MIRROR. After any successful write to one requirement (edit,
// status change, close, reopen …) a requirement that has ever been published
// is pushed to the Job Portal, so a closed requirement leaves the board at
// once. Fire-and-forget; utils/jobPortalBridge.js never throws.
app.use('/api/requirements/:id', (req, res, next) => {
  if (req.method !== 'GET') {
    const { id } = req.params;
    res.on('finish', () => {
      if (res.statusCode < 400) require('./utils/jobPortalBridge').pushRequirement(id);
    });
  }
  next();
});
app.use('/api/requirements', requirementRoutes);
// JOB PUBLISHING (2026-10-13): publish one job to many portals through a queue; a separate worker does the posting
// (npm run posting-worker, never started here). Nothing runs at load. routes/jobPublish.js, docs/job-publishing/.
app.use('/api/job-publish', require('./routes/jobPublish'));
// JOB DISTRIBUTION (2026-10-14): the Distribute tab of a job: Posting Kit, tracked links, Posted tracker. routes/jobDist.js, docs/job-publishing/DISTRIBUTE.md.
app.use('/api/job-dist', require('./routes/jobDist'));
// NAUKRI -> SHINE BY-HAND WORKFLOW (2026-10-15): saved state + audit of the sequential posting. routes/jobFlow.js, jobFlow/.
app.use('/api/job-flow', require('./routes/jobFlow'));
// Job template + post to all places + contact lists + WhatsApp job broadcast (docs/job-broadcast/FLOW.md). Nothing runs at load.
app.use('/api/job-broadcast', require('./routes/jobBroadcast'));
// OMNI-CHANNEL OUTREACH (2026-10-14): contacts, groups, imports, templates, channels (staff) + the public unsubscribe page (no login). Nothing runs at load.
app.use('/api/outreach', require('./routes/outreach'));
app.use('/api/omni', require('./routes/omniShared')); // Omni-Channel shared API for the app screens: template library, app campaigns, replies, connections (own checks per route)
app.use('/api/omni-gs', require('./routes/greenStartEmbed')); // status + session cookie for the embedded Green Start app
app.use('/api/public/mk-work', require('./routes/mkWorkPublic')); // AI Marketing "Our work": track record and portfolio (no login; marketing/projects.js)
app.use('/api/public/mk-project', require('./routes/mkProjectPublic')); // AI Marketing client projects: the client's private page (signed token, no login; marketing/projects.js)
if (require('./utils/sandbox').isSandbox()) app.use('/api/public/stfx-stub', require('./routes/staffingXPortal').stubRouter); // TEST SANDBOX ONLY: pretend VMS / webhook / Zoho Books for the contract-staffing connectors
app.use('/api/public/mkt', require('./routes/mktBPublic').publicRouter); // market wave B: the profile-update link + a public job's screening questions (no login)
app.use('/api/mcp', require('./routes/mktBPublic').mcpRouter); // market wave B: the read-only MCP server (OFF by default, own token)
app.use('/api/public/feedback', require('./routes/feedbackPublic'));
app.use('/api/public/qoh', require('./routes/qohPublic')); // the client's quality-of-hire rating page (signed token, no login; utils/insights/qoh.js)
app.use('/api/bi', require('./routes/biFeed')); // read-only BI feed for Power BI / Looker / Excel (Admin-made API key; utils/insights/bi.js) // the candidate / client experience survey (signed token, no login; utils/atsExperience.js)
app.use('/api/public/mk-lead', require('./routes/mkLeadPublic')); // AI Marketing client plans: a client's enquiry page (random token, no login; marketing/clientLeads.js)
app.use('/api/public/mk-review', require('./routes/mkClientReviewPublic')); // AI Marketing client approval link (signed token in the address, no login; marketing/clientReview.js)
app.use('/api/public/mk-meeting', require('./routes/mkMeetingPublic')); // AI Marketing plans meeting: the automated spoken presentation a client opens from a WhatsApp link (signed token, no login; marketing/meeting.js)
setTimeout(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./marketing/meetingVoice').prewarm().catch(() => {}); } catch { /* no voice on this server */ } }, 60000).unref(); // the meeting's first sentences are made a minute after start (marketing/meetingVoice.js)
setInterval(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./marketing/meeting').runSlotReminders().catch(() => {}); } catch { /* the meeting tables are not there yet */ } }, 60000).unref(); // a bell and a WhatsApp 10 minutes before a call time a client booked (marketing/meeting.js)
// the Client CRM's morning bell for each BDE (crm/staffingMore.js runDaily: renewals, satisfaction calls, new clients not contacted); once a day after 9:30 IST
// announcement / bulk e-mails still Queued after a restart are sent (utils/audience.js resumeQueued): a minute after start, then every 10 minutes
setTimeout(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./utils/audience').resumeQueued({ startup: true }).catch(() => {}); } catch { /* not ready */ } }, 60000).unref();
setInterval(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./utils/audience').resumeQueued().catch(() => {}); } catch { /* not ready */ } }, 10 * 60000).unref();
if (process.env.CRM_REMIND_MS !== '0') setInterval(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./crm/staffingMore').runDaily().catch(() => {}); } catch { /* not ready */ } }, 15 * 60000).unref();
app.use('/api/public/outreach', require('./routes/outreachLibraryPublic')); // Library share links (token in the address, no login)
app.use('/api/public/outreach', require('./routes/outreachFormsPublic')); // public capture forms: GET / POST /forms/:token (no login, honeypot + rate limit)
app.use('/api/public/outreach', require('./routes/outreachPublic'));
app.use(require('./routes/outreachPublic')); // the short /u/<token> unsubscribe link (same router, its own paths)
// The Job Portal WORKSPACE API. Its own mount, but not its own module: every
// route inside is guarded on a feature of `requirements`, which is where the
// Job Portal lives in the navigation too (Jobs / Requirements -> Job Portal).
app.use('/api/job-portal', jobPortalRoutes);
// The AI calling voice for the Job Portal's AI video interview: this machine only, with the shared portal secret (routes/voiceService.js).
app.use('/api/voice-service', require('./routes/voiceService'));
// Client portal + candidate portal (outside logins) and 'Invite to portal'.
app.use('/api/portal/client/delete-request', require('./routes/clientDeleteRequest')); // a client login asks TeamLink to delete their login and data (2026-12-26) - ahead of the client routers below
app.use('/api/portal/client/app-error', require('./routes/clientAppError')); // the client app tells TeamLink a screen crashed (2026-12-09) - ahead of the client routers below
app.use('/api/portal/client/concerns', require('./routes/atsExperience').portalRouter); // a client login raises / follows its concerns (escalation matrix); ahead of routes/portal.js
app.use('/api/portal/client', require('./routes/clientDepth').portalRouter); // the client confirms a requirement (optional step) - ahead of routes/portal.js
app.use('/api/portal/client/contract', require('./routes/staffingXPortal').clientRouter); // contract staffing: the client approves its contractors' timesheets (ATS wave 2 X) - ahead of routes/portal.js
app.use('/api/portal/candidate/contract', require('./routes/staffingXPortal').candidateRouter); // contract staffing: a placed contractor sends their own timesheets - ahead of routes/portal.js
app.use('/api/portal/client/company-documents', require('./routes/companyDocuments').portal); // our GST / PAN papers shared with this client (2026-12-04) - ahead of routes/portal.js
app.use('/api/portal/client/plan', require('./routes/portalPlan')); // AI Marketing client login: My plan, the free week, paying online (2026-12-08) - ahead of routes/portal.js
app.use('/api/portal/client/social', require('./routes/portalSocial')); // AI Marketing client login: connect its own Facebook / Instagram / YouTube / LinkedIn (2026-12-08) - ahead of routes/portal.js
app.use('/api/portal', require('./routes/portal'));
// JOINING & DROP (2026-10-17): the joining record, the drop, the client's replacement decision, the journey, the client history (routes/joinDrop.js).
app.use('/api/join-drop', require('./routes/joinDrop'));
app.use('/api/candidates', candidateRoutes);
// resume_: resume files, versions, edits and the 3-number match (routes/candidateResumes.js).
app.use('/api/candidate-resumes', require('./routes/candidateResumes'));
// dup_: candidate duplicates — the worklist, the Check duplicates panel, the resolutions (routes/candidateDuplicates.js).
app.use('/api/candidate-duplicates', require('./routes/candidateDuplicates'));
// jobdup_: duplicate jobs — the worklist, the merge, the creation card (routes/jobDuplicates.js).
app.use('/api/job-duplicates', require('./routes/jobDuplicates'));
// docfill_: "Fill from a file" for Add job / Add candidate / Add client (routes/docFill.js).
app.use('/api/doc-fill', require('./routes/docFill'));
// Rejections read-back, "Do not use" approvals, the Matching tabs (routes/rejections.js).
app.use('/api/rejections', require('./routes/rejections'));
app.use('/api/applications', applicationRoutes);
// followup_: the follow-up record, one per application. See routes/followups.js.
app.use('/api/followups', followUpRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/nudges', require('./routes/nudges')); // reminder popups (utils/dayNudges.js, 2026-11-04)
app.use('/api/new-items', require('./routes/newItems')); // the New button on every dashboard (2026-10-13)
app.use('/api/employees', employeeRoutes);
app.use('/api/employee-fields', employeeFieldRoutes);
app.use('/api/org-chart', require('./routes/orgChart')); // the overall organisation chart (Administration -> Organization Chart): read only, built from the employee records
app.use('/api/attendance', attendanceRoutes);
// Employee Monitoring (2026-11-04): the desktop agent (device token) and the HR / Admin screens (routes/monitoring.js).
app.use('/api/monitoring', require('./routes/monitoring'));
// AI voice recording kit (founder 2026-11-11: one consistent AI voice in English, Telugu and Hindi) - Admin only, the live calls untouched.
app.use('/api/voice-kit', require('./routes/voiceKit'));
app.use('/api/leave', leaveRoutes);
app.use('/api/late-permissions', latePermissionRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/bank', bankRoutes);
app.use('/api/banks', require('./routes/banks')); // Accounts S4 — bank-wise statements (read only)
// Accounts Journal & Ledger (SPEC B): POST /api/accounts/journal-entries (the
// internal booking API HRMS payroll posts to, service token), the journal,
// ledger and payroll reconciliation. Per-route guards only — it shares
// /api/accounts and must be reachable without a user token for the service call.
app.use('/api/accounts', require('./routes/journal'));
app.use('/api/accounts-import', require('./routes/accountsImport'));
app.use('/api/gst-paid-govt', require('./routes/otherIncomeGst').make('accounts.gst-paid-govt', 'GST paid to government')); // typed GST already paid to the government (2026-12-19)
app.use('/api/other-income-gst', require('./routes/otherIncomeGst')); // typed GST on other incomes (2026-12-18)
app.use('/api/dashboard-notes', require('./routes/dashboardNotes')); // Accounts Dashboard notebook (2026-12-18)
app.use('/api/monthly-payments', require('./routes/monthlyPayments')); // rent, salaries, PF...: every month (2027-01-02)
// The new Job Portal's door in: GET /config and the portal's application push.
// Ahead of publicRoutes, which keeps the classic careers pages and feeds.
app.use('/api/public/job-portal', require('./routes/jobPortalBridge'));
app.use('/api/public/omni-voice', require('./routes/omniVoiceBridge')); // Omni-Channel Voice Calling -> the AI phone line (signed, server to server; calling/omniCalls.js)
// Open the Job Portal already signed in with the TeamLink login (2026-10-29): launch / session / logout / signout (utils/jobPortalSso.js).
app.use('/api/sso/job-portal', require('./routes/jobPortalSso'));
// THE JOB PORTAL, BUILT IN (2026-10-05): the public /careers pages read and
// write this database directly — job list, filters, detail, apply + resume.
app.use('/api/public/careers', require('./routes/careersPublic'));
// B9.6: the public jobs sitemap + robots.txt at the site root (same handlers).
app.get('/sitemap.xml', require('./routes/careersPublic').sitemap);
app.get('/robots.txt', require('./routes/careersPublic').robots);
// Job feeds a board pulls (Naukri XML feed mode) — routes/jobFeeds.js (Save & Post).
app.use('/api/public/feeds', require('./routes/jobFeeds'));
// The candidate's "How to prepare" page (signed link, no login) - routes/interviewPrep.js.
app.use('/api/public/interview-prep', require('./routes/interviewPrep').publicRouter);
// What TeamLink can really do with Naukri (methods, setup steps, applicant counts) — routes/naukri.js.
app.use('/api/naukri', require('./routes/naukri'));
// Naukri & Shine mailboxes (Administration -> Integrations), run by the Job Portal's import engine — routes/portalMailboxes.js.
app.use('/api/portal-mailboxes', require('./routes/portalMailboxes'));
// CANDIDATE LOGINS (2026-11-02): every candidate is sent their Job Portal login; the switch + the backlog count live here (utils/candidateLogins.js).
app.use('/api/candidate-logins', require('./routes/candidateLogins'));
// The Job Portal's other Integrations settings (job sites, Email/SMS/WhatsApp, AI screening) — routes/portalAdmin.js.
app.use('/api/portal-admin', require('./routes/portalAdmin'));
// Market wave C (2026-11-21): self-booking, tests, email tracking, calendar feed, careers site, SEO job page, quick apply, job alerts, board webhooks (routes/mktPublic.js).
app.use('/api/public/mkt', require('./routes/mktPublic'));
app.use('/api/public', publicRoutes);
app.use('/api/performance', performanceRoutes);
app.use('/api/hr-audit', hrAuditRoutes);
// HR budget, internal moves + diversity, contract workers, remote + field work (HR gap areas 8-11).
const hrAreas = require('./routes/hrAreas');
app.use('/api/hr-budget', hrAreas.budget);
app.use('/api/mobility', hrAreas.mobility);
app.use('/api/contract-workforce', hrAreas.contract);
app.use('/api/remote-work', hrAreas.remote);
app.use('/api/pay-benefits', hrAreas.payBenefits);
app.use('/api/exit-follow-up', hrAreas.exitFollowUp);
app.use('/api/payroll-cutoff', hrAreas.payrollCutoff);
app.use('/api/hr-summary', hrAreas.hrSummary);
app.use('/api/hr-controls', hrAreas.hrControls);
setInterval(() => { try { if (!require('./utils/sandbox').isSandbox()) require('./utils/shiftRequests').applyDue().catch(() => {}); } catch { /* not ready */ } }, 30 * 60000).unref(); // a shift approved for a later date
// Confidential complaints + POSH, and the fair disciplinary process (HR gap area 7; both switched off until the Super Admin turns them on).
app.use('/api/complaints', require('./routes/complaints').complaints);
app.use('/api/discipline-process', require('./routes/complaints').process);
app.use('/api/doc-register', docRegisterRoutes);
app.use('/api/goals', goalsRoutes);
app.use('/api/compliance', complianceRoutes);
app.use('/api/training', trainingRoutes);
app.use('/api/succession', successionRoutes);
// HRMS → Performance & Development → Recruiter joinings + the Super Admin popup (routes/recruiterJoinings.js).
app.use('/api/recruiter-joinings', require('./routes/recruiterJoinings'));
// Payroll -> Incentives: department-wise rules, awards, approval (routes/incentives.js).
app.use('/api/incentives', require('./routes/incentives'));
// ATS-100 B6: employee referrals, campus drives, campaign costs (routes/sourcing.js).
app.use('/api/sourcing', require('./routes/sourcing'));
app.use('/api/lms', lmsRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/surveys', surveyRoutes);
app.use('/api/documents', documentRoutes);
// Employee ideas for the R&D team: 4 a month, every idea unique (routes/ideas.js).
app.use('/api/ideas', require('./routes/ideas'));
app.use('/api/announcements', announcementRoutes);
app.use('/api/celebrations', require('./routes/celebrations')); // Employee Services > Announcements: HR applies, Super Admin approves
// The shared Send-to picker's options, audience preview and AI Assist.
app.use('/api/audience', require('./routes/audience'));
// The live master lists every dropdown reads (utils/masters.js; frontend utils/masters.js useMasters()).
app.use('/api/masters', require('./routes/masters'));
// Department -> Qualification -> Specialisation master + back-fill review (spec D).
app.use('/api/specialisations', require('./routes/specialisations'));
// Email / SMS / WhatsApp channel status and queued bulk send (utils/bulkMessaging.js).
app.use('/api/messaging', require('./routes/messaging'));
// Communication Automation: providers, WhatsApp QR prototype, Android SMS phone, Communication log (routes/comm.js).
app.use('/api/wa-numbers', require('./routes/waNumbers')); // many WhatsApp numbers: list, assign, reconnect (Admin) + my-numbers (staff)
app.use('/api/comm', require('./routes/comm'));
app.use('/api/sms-platform', require('./routes/smsPlatform')); // SMS Push Platform screens (Admin)
app.use('/api/rcs', require('./routes/rcs')); // RCS messaging (rcssms.in): templates, send, message log (Integrations > RCS)
// Automatic stage messages: rules, scheduled list, approvals (routes/autoMessages.js).
app.use('/api/auto-messages', require('./routes/autoMessages'));
app.use('/api/conversations', require('./routes/conversations'));
app.use('/api/browser-calling-local', require('./routes/browserCallingLocal')); // ONLY the phone system on this machine (127.0.0.1): who an incoming call rings
app.use('/api/phone-link', require('./routes/phoneLinkDevice')); // the TeamLink Phone ANDROID APP (device key, no login): pair, poll, call events (browsercall/phoneLink.js)
app.use('/api/browser-calling', require('./routes/browserCalling')); // MANUAL browser calling (SIP.js over WSS to Asterisk), separate from AI calling (browsercall/)
app.use('/api/omni-wa', require('./routes/omniWa')); // Omni-Channel > WhatsApp: inbox with the AI agent, promotions, AI settings (omniwa/)
app.use('/api/wa-chats', require('./routes/waChats')); // the recruiter's WhatsApp chat screen: list, chat, send, follow-up, media, Admin test tools (utils/waChats.js)
app.use('/api/admin/full-delete', require('./routes/testPersonDelete')); // Super Admin: delete a test person completely
app.use('/api/admin/view-as', require('./routes/viewAs')); // Super Admin read-only View as
app.use('/api/admin/integration-health', require('./routes/integrationHealth')); // Job Portal / Email / eSSL / AI health (read-only + person-pressed retry)
app.use('/api/admin/logins', require('./routes/adminLogins')); // separate logins on one email: status, existing-logins panel, per-login activation / sign-out (2026-10-21)
// EXOTEL AI CALLING (2026-10-22): admin settings, recruiter calls, offers, dashboard; /portal/* is the Job Portal's door (routes/aiCalling.js, calling/*).
app.use('/api/ai-calling', require('./routes/aiCalling'));
// KAVYA (2026-11-12): the Telugu / Hindi / English AI caller on this server - hand ATS candidates to it and read the results (routes/kavya.js, calling/kavya/*).
app.use('/api/kavya', require('./routes/kavya'));
// THE SALES CRM (2026-11-02): leads, accounts & contacts, deals pipeline, activities, follow-ups, dashboard (routes/crm.js, crm/*).
app.use('/api/crm/pluse', require('./routes/crmPlusE')); // CRM wave E: AI, mobile, calendar, visits, repeating follow-ups (routes/crmPlusE.js)
app.use('/api/crm', require('./routes/crm'));
// THE CRM API FOR OUTSIDE SYSTEMS (CRM wave A, 2026-11-24): its own keys, off until an Admin turns it on; + the private calendar feed (routes/crmApi.js)
app.use('/api/crm-api', require('./routes/crmApi'));
// THE BDE AGENT (2026-11-18): quick, accurate answers for BDE / BDE TL logins only, from their own scoped data (utils/bdeAgent.js).
app.use('/api/bde-agent', require('./routes/bdeAgent'));
app.use('/api/call-lists', require('./routes/callLists')); // the call sheet split among recruiters, who call it from VICIdial
app.use('/api/ats/data-verify', require('./routes/dataVerify')); // verify queue, stale data, switches, parsing quality (round 3, 2026-11-18)
app.use('/api/ats/staffing', require('./routes/staffingX')); // ATS wave 2 X (2026-11-25): contractors, timesheets, shifts, pay & bill, billing check, VMS (utils/staffingX/*.js)
app.use('/api/ats/mkt', require('./routes/mktB')); // market wave B (2026-11-21): hiring tools, talent pools, AI governance, agents (utils/mktb/*.js)
app.use('/api/ats/data-quality', require('./routes/dataQuality')); // profile completeness, duplicates, stale profiles (utils/dataQuality.js)
app.use('/api/privacy', require('./routes/privacy')); // DPDP: a candidate's data export, legal hold, erasure, consent review (utils/candidatePrivacy.js)
app.use('/api/crm-public', require('./routes/crmPublic')); // the campaign email unsubscribe link (no login)
app.use('/api/crm-portal', require('./routes/crmPortal')); // CRM wave B: the customer / partner portal's own login and data (page /crm-portal)
// CREDENTIALS VAULT (founder 2026-11-21): every company login in one place, encrypted; Super Admin only unless granted (utils/credentialVault.js).
app.use('/api/credentials-vault', require('./routes/credentialVault'));
app.use('/api/admin', adminRoutes);
app.use('/api/reports', reportRoutes);
// ATS -> Reports: the ten recruitment reports, their drill-down and exports.
app.use('/api/ats-reports', atsReportRoutes);
// Recruiter daily report, "Who has pending work", report e-mail setting (routes/atsDaily.js).
app.use('/api/ats-daily', require('./routes/atsDaily'));
// Team-wise / person-wise reports, day / week / month, with Excel + PDF exports and individual packs (routes/atsReportPack.js).
app.use('/api/ats-report-pack', require('./routes/atsReportPack'));
// Candidate experience (surveys, NPS, complaints, apply funnel) and Client health (client NPS, escalations, retention) - routes/atsExperience.js.
app.use('/api/ats-experience', require('./routes/atsExperience'));
// Client-update pop-ups, Your interviews today, the Updates & Reports centre, auto-screening (routes/atsUpdates.js, 2026-11-23).
app.use('/api/ats-updates', require('./routes/atsUpdates'));
// ATS insights (market wave 2026-11-21): dashboard insight cards, report builder, forecasts, alerts, schedules, backdoor, quality of hire, compliance, BI keys.
app.use('/api/ats-insights', require('./routes/atsInsights'));
// Pending work -> the TL (digest, escalation, Remind), the BDE's client work, the end-of-day report.
app.use('/api/pending-work', require('./routes/pendingWork'));
// Proof reminder: daily WhatsApp + e-mail to the Accountant (utils/proofReminders.js).
app.use('/api/proof-reminders', require('./routes/proofReminders'));
// Who gets each Accounts reminder: the Admin's table (utils/accountsReminderSettings.js).
app.use('/api/accounts-reminders', require('./routes/accountsReminders'));
// WhatsApp click-to-chat (free wa.me links, nothing is sent from the server): routes/waChat.js.
app.use('/api/wa', require('./routes/waChat'));
app.use('/api/office-expenses', officeRoutes);
// Smart Scan & Pay (Accounts): scan a UPI QR, confirm, pay (company bank via an authorised provider, or personal UPI + proof), verify, history (routes/smartPay.js).
app.use('/api/smart-pay', require('./routes/smartPay'));
app.use('/api/saved-qr', require('./routes/savedQr')); // a vendor's / category's UPI QR, attached once
app.use('/api/expense-payments', require('./routes/expensePayments')); // Accounts Dashboard: payment dates, part payments
// Vendor portal: Accounts' review of repair bills vendors UPLOADED as photos / PDFs, read by AI (routes/vendorBillUploads.js). Before /api/vendor-bills.
app.use('/api/vendor-bills/uploads', require('./routes/vendorBillUploads'));
// Vendor portal (P3): Accounts review of bills vendors sent (routes/vendorBills.js).
app.use('/api/vendor-bills', require('./routes/vendorBills'));
// Admin → Company Setup → Vendor logins (routes/vendorLogins.js).
app.use('/api/vendor-logins', require('./routes/vendorLogins'));
// Admin Vendor Management: the vendor master (routes/vendorMaster.js).
app.use('/api/vendor-master', require('./routes/vendorMaster'));
// Vendor modules (2026-10-14): ID card orders (HR), SIM + connections (Assets), vendor invoices / monthly bills review (Accounts).
app.use('/api/id-card-orders', require('./routes/idCardOrders'));
app.use('/api/sim-connections', require('./routes/simConnections'));
app.use('/api/vendor-module-bills', require('./routes/vendorModuleBills'));
// Invoices -> Add Client + client picker (routes/invoiceClients.js).
app.use('/api/invoice-clients', require('./routes/invoiceClients'));
// The vendor portal itself — the only API a vendor token can reach.
app.use('/api/vendor-portal', require('./routes/vendorPortal'));
// B7 agency / freelancer partners: the master + logins + job shares + report
// (routes/partners.js), Accounts payouts (routes/partnerPayouts.js), and the
// partner portal itself — the only API a partner token can reach.
app.use('/api/partners', require('./routes/partners'));
app.use('/api/partner-payouts', require('./routes/partnerPayouts'));
app.use('/api/partner-portal', require('./routes/partnerPortal'));
// Office & Expenses spec A: GET /api/accounts/combined-summary (salary + office
// outflow for a month). Per-route guards only, so it can share /api/accounts.
app.use('/api/accounts', require('./routes/accountsCombined'));
// Everyone who worked ATS records, current and former — every person filter's
// list (utils/workers.js). Ahead of the /api/ats routers, which gate on the
// calendar permission.
app.use('/api/ats/workers', require('./routes/atsWorkers'));
// Work allocation, targets, performance and workflow automation (founder ATS audit round 3; utils/atsWork/*).
app.use('/api/ats/work', require('./routes/atsWork'));
app.use('/api/ats/handover', require('./routes/handover')); // recruiter handover & ownership (2026-11-10)
// Department -> Section -> TL -> Recruiter, the dependent filter tree (components/HierarchyFilter.jsx).
app.use('/api/ats/hierarchy', require('./routes/atsHierarchy'));
// The actual workflow with live counts per box (routes/atsWorkflow.js).
app.use('/api/ats/workflow', require('./routes/atsWorkflow'));
app.use('/api/ats/joining-ctc', require('./routes/joiningCtc')); // the joined candidate's yearly CTC, entered by the requirement's BDE / BDE TL / Admin
// Compare candidates, interview clash check, shared saved filters, leave cover (routes/atsTeamTools.js). Ahead of the calendar-gated /api/ats routers.
app.use('/api/ats/team-tools', require('./routes/atsTeamTools'));
// ATS PLUS - the market-wave features (founder 2026-11-21): recruiter insights, branches, business development, offers & onboarding,
// forms, currency, retention, seats, integrations, privacy (DPDP / Aadhaar / PAN), status, SSO settings (routes/atsPlus.js, utils/atsPlus/*).
app.use('/api/ats-plus', require('./routes/atsPlus'));
// ATS plus PUBLIC pages (no login, each rate-limited): the candidate's pre-boarding page (a link token), the identity check (OTP),
// the status / trust / SLA pages, the open REST API (an API key) and its OpenAPI docs, single sign-on (routes/atsPlusPublic.js).
app.use(require('./routes/atsPlusPublic'));
// ATS History: one search + the complete history of a requirement and of a client (routes/atsHistory.js). Ahead of the calendar-gated /api/ats routers.
app.use('/api/ats/history', require('./routes/atsHistory'));
// Communication -> Scheduled Messages: one-time / recurring schedules to one or many candidates, the ATS triggers, tracking of every message (routes/messageSchedules.js).
app.use('/api/ats/scheduled-messages', require('./routes/messageSchedules'));
// Pipeline & checks (founder ATS audit 2026-11-17): stage names, sub-statuses, the share checklist, fee slabs (routes/atsFlowConfig.js).
// Ahead of the calendar-gated /api/ats routers: GET /api/ats/stage-labels is read by every login.
// Market wave C (2026-11-21): interview kits, scorecards, briefing, recordings, AI notes / summary, slots, self-booking, calendar; tests;
// email check, AI drafts, tracking, sequences, call notes, mailbox; careers site, alerts, boards, extension key, SMS campaigns (routes/mktInterviews.js, routes/mktComms.js).
app.use('/api/ats/mkt', require('./routes/mktInterviews'));
app.use('/api/ats/mkt', require('./routes/mktComms'));
// ATS wave 2 builder Y (2026-11-25): notetaker, Resdex, foundit, LinkedIn RSC, profile graph, contact finding, enrichment, job changes,
// prospecting, ID document match (routes/atsWave2Y.js, utils/atsY/*.js). Its two timers do nothing in the sandbox / tests or while switched off.
app.use('/api/ats/y', require('./routes/atsWave2Y'));
require('./utils/atsY/notetaker').start();
require('./utils/atsY/jobWatch').start();
app.use('/api/ats', require('./utils/scheduledReminders').autoSyncMiddleware); // keeps the reminder plan in line with a booking / move / cancel / joining change
app.use('/api/ats', require('./utils/messageSchedules').eventMiddleware); // the stop rules / ATS triggers of the scheduled messages after a booking / move / cancel / documents / joining
app.use('/api/ats', require('./utils/atsPlus/calendarZ').autoPushMiddleware); // 07.01 (ATS wave 2 Z): a booked / moved / cancelled interview follows in the connected Google / Outlook calendars - only while the Admin switch calendarPush is ON
app.use('/api/ats', require('./routes/atsFlowConfig'));
app.use('/api/ats', atsExtrasRoutes);
// Interviews & Joining (Interview Feedback, Offers, Joining, Internal Hiring)
// shares the /api/ats prefix with the calendar above.
app.use('/api/ats', interviewsJoiningRoutes);
// "Now tell them" after an interview is booked / moved / cancelled, and the interview reminder plan
// (routes/interviewTell.js, utils/interviewTell.js, utils/interviewEngine.js).
app.use('/api/ats', require('./routes/interviewTell'));
// Google Meet link, the interview e-mails (with calendar invite) and Start interview (routes/interviewMeet.js).
app.use('/api/ats', require('./routes/interviewMeet'));
app.use('/api/ats-billing', require('./routes/billingDepth')); // overdue reminders, client profitability, payment approval, freelancer report (utils/billingDepth.js)
app.use('/api/ats-clients', require('./routes/clientDepth')); // contacts, credit, positions, renewals, portal usage, desk rule (utils/clientDepth.js)
app.use('/api/ats', require('./routes/offerDepth')); // several offer letter templates + salary breakup (utils/offerTemplates.js)
app.use('/api/ats', require('./routes/atsCalendarAll')); // one calendar: interviews, joinings, follow-ups, tasks
app.use('/api/ats', require('./routes/interviewRounds')); // multi-round interviews: typed per-round feedback, files, interviewer ratings (utils/interviewRounds.js)
// Interview preparation: suggested questions from the JD for a client / team / AI interview (routes/interviewPrep.js,
// utils/interviewPrep.js). The candidate's own page is public by signed link: /api/public/interview-prep/:token.
app.use('/api/ats', require('./routes/interviewPrep'));
// "Ask the client manager to book" - only the BDE books an interview (routes/interviewRequest.js).
app.use('/api/ats', require('./routes/interviewRequest'));
app.use('/api/ats/reminders', require('./routes/reminders')); // scheduled messages to the candidate before an interview / joining (utils/scheduledReminders.js)
// The selection confirmation mail: written by itself at Selected, sent by the TL (routes/selectionMails.js).
app.use('/api/ats', require('./routes/selectionMails'));
// The AI Assistant (answers) and AI Agent (proposes, acts only on Confirm).
// One model wrapper behind both — utils/ai.js: local Ollama by default, Claude
// with AI_PROVIDER=claude, whose key stays in the encrypted credential store.
app.use('/api/assistant', assistantRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/hrms/dashboard', hrmsDashboardRoutes);
app.use('/api/hrms/escalation', escalationRoutes);
// hrms-24 §1/§3/§9 — dashboard charts and employee-data exports, every one
// scoped and dated in the query (routes/insights.js).
app.use('/api/insights', require('./routes/insights'));
// ATS: Export / Import / Template on every ATS module (routes/atsIo.js).
app.use('/api/ats-io', require('./routes/atsIo'));
// Removing the copies the 22 Dec interview sheet made (utils/importCopies.js).
app.use('/api/import-copies', require('./routes/importCopies'));
// Timesheet — tasks, assignment, comments and the Task Reports roll-up. The
// generic /api/timesheet EmployeeRecord router below stays mounted for the
// hour-log rows it already holds.
app.use('/api/tasks', taskRoutes);
app.use('/api/timesheet-checklist', require('./routes/timesheetChecklist')); // Timesheet > Checklist (2026-11-03)

// EmployeeRecord-backed HRMS long-tail areas — one generic model, one route per type.
// Helpdesk and Resignation still store EmployeeRecord rows but have their own
// routers, because they carry real workflow (SLA/escalation/CSAT; notice period
// and the employment-status mirror) that the generic CRUD router can't express.
app.use('/api/kt', employeeRecordRouter('KT'));
app.use('/api/targets', employeeRecordRouter('TARGET', { createRoles: true }));
app.use('/api/resignations', resignationRoutes);
app.use('/api/hr-letters', require('./routes/hrLetters'));
// One read endpoint for any request on the approval chain (components/ApprovalChain.jsx).
app.use('/api/approvals', require('./routes/approvals'));
// Phone alerts (Web Push): a person switches alerts on for this phone (routes/push.js, utils/webPush.js).
app.use('/api/push', require('./routes/push'));
// Administration → System (Super Admin): backups, restore test, uptime alert (routes/system.js).
app.use('/api/system', require('./routes/system'));
app.use('/api/data-import', dataImportRoutes);
// Per-module export / sample / import + import requests (utils/moduleIo.js, src/io/*.js).
app.use('/api/io', require('./routes/dataIo'));
app.use('/api/positions', positionRoutes);
app.use('/api/agreement', agreementSealRoutes);
// B3 (2026-10-06): the candidate's offer letter link — public, by token (routes/offerLink.js).
app.use('/api/offer-link', require('./routes/offerLink'));
// THE EMPLOYEE'S AADHAAR SIGNING REPLY FROM eMUDHRA - public, checked by eMudhra's own API (routes/employeeEsign.js).
app.use('/api/employee-esign', require('./routes/employeeEsign'));
// 2026-10-28: the candidate's FREE AI link (web page instead of a phone call) - public, by token (routes/aiTalk.js, calling/webTalk.js).
app.use('/api/talk', require('./routes/aiTalk'));
// 2026-10-13 client hiring: the candidate's joining-letter link, public by token (routes/joiningLink.js).
app.use('/api/joining-link', require('./routes/joiningLink'));
app.use('/api/recognition', employeeRecordRouter('RECOGNITION', { createRoles: true }));
// Rewards & Recognition -> NOMINATION (hrms-24 §13): Nominated -> Pending Review
// -> Approved / Rejected -> Awarded. Its own table; see routes/nominations.js.
app.use('/api/recognition-nominations', require('./routes/nominations'));
app.use('/api/disciplinary', employeeRecordRouter('DISCIPLINARY', { createRoles: true }));
app.use('/api/shift-roster', employeeRecordRouter('SHIFT', { denyHrmsRoles: ['TL'] }));
app.use('/api/timesheet', employeeRecordRouter('TIMESHEET'));
app.use('/api/assets', employeeRecordRouter('ASSET', { createRoles: true }));
// "Report a problem" on an asset an employee holds; an approved REPAIR complaint becomes a repair job for the assets vendor (2026-10-19).
app.use('/api/asset-complaints', require('./routes/assetComplaints'));
// Expense & Travel Claims carry a real bill/receipt — the one record type with
// a stored attachment today (see backend/src/utils/attachments.js).
app.use('/api/expenses', employeeRecordRouter('EXPENSE', { attachments: true }));
app.use('/api/helpdesk', helpdeskRoutes);
// Company asset inventory (Employee Services → Assets). /api/assets above stays
// as the employee-raised asset *request* list, which feeds Asset Approval.
app.use('/api/asset-inventory', assetInventoryRoutes);
// Stationery / consumables (Employee Services → Stationery): counted items.
app.use('/api/stationery', require('./routes/stationery'));
app.use('/api/access-requests', employeeRecordRouter('ACCESS_REQUEST'));
// Weekly ideas keep the same EmployeeRecord store (type: 'WEEKLY_IDEA') but
// need AI duplicate screening and scoring on write, plus the quota and
// leaderboard reads Knowledge Transfer shows — so they have their own router
// rather than the generic one.
app.use('/api/weekly-ideas', weeklyIdeaRoutes);
app.use('/api/shift-patterns', shiftPatternRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  res.locals.errorMessage = (err && err.message) || String(err); // grouped in the Errors log (utils/apiErrors.js)
  if (res.headersSent) return next(err);
  // A bad date range (from after to, not a date, unknown preset): the reason, as a 400 (utils/dateRange.js)
  if (err && err.name === 'DateRangeError') return res.status(400).json({ error: err.message });
  // An exit that cannot be finished yet / a refused exit-date change: the reason, in plain words (utils/exitFlow.js, utils/exitDate.js).
  if (err && err.exitBlocked) return res.status(err.status || 403).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  // a refusal written for the person (e.g. "not for this client again", utils/clientNo.js): the reason, not "Something went wrong"
  if (err && err.userFacing) return res.status(err.status || 409).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  // A broken link to another record (Prisma P2003) is the caller's data, not a crash.
  if (err && err.code === 'P2003') {
    return res.status(400).json({ error: 'One of the linked records (client, person or position) no longer exists. Pick it again and retry.' });
  }
  return res.status(500).json({ error: 'Something went wrong' });
});

const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => {
  console.log(`TeamLink API listening on http://localhost:${PORT}`);
  // Candidates list / Progress board: build their in-memory copy in the
  // background now, so the first page after a restart is fast. Off in the
  // sandbox unless CANDIDATE_WARMUP=1 (utils/candidateWarmup.js).
  require('./utils/candidateWarmup').start();
  // a drop recorded before the Roll status was set shows as Dropped (not Joined) in the lists (joindrop/schema.js)
  setTimeout(() => { require('./joindrop/schema').healDroppedRollStatus(); }, 4000).unref();
  require('./utils/atsFilterIndexes').ensure().catch(() => null); // indexes for the ATS filters (CREATE INDEX IF NOT EXISTS)
  // GREEN START (Omni-Channel): this backend starts it and keeps it running (database, Redis, server, worker, entrance), like the Job Portal below.
  // Memory guard, back-off, no start without Redis. GREENSTART_ENABLED / GREENSTART_AUTOSTART switch it off. In the test sandbox it only runs with a test settings file.
  require('./utils/greenStartSupervisor').start();
  // One set of integrations (2026-10-30): TeamLink's Email / SMS / WhatsApp go to Omni-Channel (Green Start) too, hourly and after every save.
  require('./utils/greenStartIntegrations').start();
  require('./omniwa/agent').start(); // Omni-Channel WhatsApp: answers the waiting chats (does nothing until an Admin switches the AI on)
  require('./omniwa/educationRemind').start(); // Education chat: one reminder to a silent candidate (AI test numbers only)
  require('./omniwa/silentRemind').start(); // a candidate who does not answer the AI: reminded every 2 hours (OFF until an Admin switches it on)
  require('./omniwa/followup').start(); // the marketing assistant's follow-ups (OFF until an Admin switches them on; never in the sandbox)
  require('./omniwa/campaign').start(); // the marketing assistant's promotion campaigns: sends only what a person approved, only to people who agreed (OFF until switched on; never in the sandbox)
  require('./outreach/tplFromMeta').start(); // WhatsApp template approvals from Meta, TeamLink + Omni-Channel, every 15 minutes
  // TEST SANDBOX: no background workers or timers at all (utils/sandbox.js).
  // Admin-renamed stage names (utils/atsFlowConfig.js): read once now; outside the sandbox re-read every minute (another process may save one).
  require('./utils/atsFlowConfig').refreshLabels().catch(() => null);
  if (sandbox.isSandbox()) { sandbox.banner(PORT); return; }
  require('./utils/atsFlowConfig').startLabelRefresh();
  require('./utils/greenStartReport').start(); // Reports & Team > Green Start responses: who wrote back to each promotion, read every 10 minutes
  // ATS plus (market wave 2026-11-21): BD outreach mails (OFF until switched on), webhook / Slack / Teams deliveries, the status page's health samples,
  // the data retention sweep (OFF until switched on) - utils/atsPlus/boot.js. Nothing here runs in the sandbox.
  require('./utils/atsPlus/boot').start();
  // Overdue payment reminders to the owner BDE (and, if switched on, the client) + agreement renewal reminders: every 6 hours, once per invoice per 3 days, both OFF until an Admin switches them on (utils/billingDepth.js).
  require('./utils/billingDepth').startSweep();
  require('./utils/payrollExit').start(); // somebody marked exited with no day attended comes off the Draft payroll (founder 2026-12-04)
  require('./utils/webmailAccess').start(); // a person who has left cannot sign in to webmail; on rejoin they can again (founder 2026-12-05; does nothing without cPanel)
  require('./utils/assetsOnExit').start(); // a person who has left hands their assets back: Assigned -> Available (founder 2026-12-07)
  require('./utils/joining').startInvoiceSweep(); // every client joining from Nov 2026 gets its invoice, however it was recorded
  // Morning / afternoon / evening reminders + "complete this course" (bell, email, popup) - utils/dayNudges.js (2026-11-04)
  require('./utils/dayNudges').start();
  // AI Marketing Content Calendar: the tab was removed on 2026-11-16 (founder: "not necessary now"), so its "post due in an hour" notice (marketing/calendar.js startSweep,
  // MK_CALENDAR_SWEEP_MS) is no longer started: it would point people to a screen that is gone. Put the line back with the tab.
  require('./marketing/projects').startAutoPost(); // posts approved client projects whose time has come (only when an Admin allowed it; never in the sandbox)
  require('./marketing/journeys').start(); // runs the CRM journeys (events, IF / THEN, AI message waiting for a person's approval); only journeys a manager switched on; never in the sandbox
  require('./marketing/leadgen').start(); // scores new CRM leads Hot / Warm / Cold and gives them an owner (only when a Sales manager switched it on; never in the sandbox)
  require('./marketing/remind').start(); // ONE reminder 24 hours after a client was sent a link, if they have not answered (needs the saved "reminder" template; 9:00-20:00 India time; never in the sandbox)
  require('./marketing/planReminders').start(); // bells for client plans: ends in 30 / 14 / 7 days, ended, monthly report still empty at month end; each once, to whoever started the plan (never in the sandbox)
  require('./marketing/clientSelfPlan').start(); // the client's free week: reminders on day 5, day 7 and when it is over, each once, to the company's client logins
  require('./marketing/agent').start(); // the AI Agent: after a restart queued steps carry on and a step that was running is marked "interrupted: press Retry"; a bell when a "post it" step is due (never in the sandbox)
  require('./marketing/seoSchedule').start(); // SEO assistant: audits by itself the client websites set to every week / every month (3 per sweep, every 6 hours) and rings a bell for a score drop, a serious new problem or a website that cannot be reached (never in the sandbox)
  // AI clips: finish every Veo clip Google already accepted before the last restart (marketing/aiclips.js); one that never reached Google is closed
  setTimeout(() => require('./marketing/aiclips').resume().catch((e) => console.error('[omni-mk] clip resume:', e.message)), 15 * 1000).unref();
  // Timesheet daily tracking: 18:00 "not finished today - what happened?", 19:00 to whoever gave it - utils/taskDayUpdate.js (2026-11-10)
  require('./utils/taskDayUpdate').start();
  require('./utils/metaSpend').start(); // Meta charges into office expenses, once a day: does nothing until the Super Admin switches it on (Office > Credit Card)
  require('./utils/staffingX/boot').start(); // contract staffing timers (VMS sync, Monday timesheet reminders): each OFF until its Admin switch is on; never in the sandbox
  require('./utils/mktb/agents').start(); // market wave B timers: each one does nothing until its Admin switch is ON; never in the sandbox
  // Market wave C (2026-11-21): connected mailboxes read every 5 minutes and job-alert emails every 6 hours - each only while its Admin switch is on; never in the sandbox.
  require('./utils/mkt/comms').startInboxSync();
  require('./utils/mkt/portal').startAlerts();
  // Requests waiting since before 2026-11-02 whose own TL was skipped as "below the requester's level" go back to that TL (once, at start).
  // follow-ups of the last 30 days stamped with the requirement's team lead instead of their recruiter's seat TL (utils/teamLeadChange.js):
  // counted first (dry run, logged), then re-stamped and audit-logged; safe to run again. Not on a test server.
  if (!process.env.TEST_MODE) {
    setTimeout(async () => {
      try {
        const TLC = require('./utils/teamLeadChange');
        const dry = await TLC.repairStamps({ dryRun: true, sinceDays: 30 });
        console.log(`[team-lead-stamps] dry run: ${dry.wrong} of ${dry.checked} open follow-up(s) would be re-stamped`);
        if (dry.wrong) { const done = await TLC.repairStamps({ dryRun: false, sinceDays: 30 }); console.log(`[team-lead-stamps] re-stamped ${done.fixed}`); }
      } catch (e) { console.error('[team-lead-stamps]', e.message); }
    }, 25 * 1000).unref();
  }
  setTimeout(() => require('./utils/approvalWorkflow').reopenOwnLeads().then((r) => { if (r.moved) console.log(`[approvals] ${r.moved} request(s) sent back to the requester's own TL`); }).catch((e) => console.error('[approvals] reopen own TL:', e.message)), 20 * 1000).unref();
  // AI phone calls through our own SIP line with free voices (calling/voice/sipCall.js): off unless AI_VOICE_GATEWAY=1.
  require('./calling/voice/sipCall').start().catch((e) => console.error('[ai-phone] start failed:', e.message));
  // Vendors may edit and import bills (founder 2026-10-28): switched on ONCE for the logins that already exist (utils/vendorSwitchOn.js).
  require('./utils/vendorSwitchOn').runSafe();
  // The email sending worker. A no-op until Administration → Integrations has
  // an SMTP channel configured; MAIL_WORKER_INTERVAL_MS=0 switches it off.
  mailWorker.start();
  // SMS Push Platform: ask its Pull DLR API about SMS still waiting for a delivery report (off in the sandbox / SMS_PUSH_DLR_PULL=off)
  require('./utils/smsPushDlr').start();
  // RCS: the background send queue (every minute) and the 24 h SMS fallback check (every 15 min); off in the sandbox / RCS_QUEUE=off
  require('./utils/rcsQueue').start();
  require('./utils/smsOmniSync').start(); // SMS templates (DLT id) both ways with Omni-Channel, every 10 minutes
  // Uploaded repair bills: picks up bills a restart left waiting to be read by AI (utils/billUploadAi.js; BILL_AI_SWEEP_MS=0 switches it off).
  require('./utils/billUploadAi').start();
  // Omni-Channel Outreach sending loop: does nothing until an Admin switches "Outreach sending" on (outreach/runner.js; DB lease, one loop at a time).
  require('./outreach/runner').start();
  // Omni-Channel: scheduled app campaigns + live campaign rows (every 30 s) and failed provider events (retry, every 60 s). Both skip the test sandbox.
  require('./outreach/omni/appCampaigns').start();
  require('./outreach/omni/replyRouter').start();
  // The embedded Job Portal (/jobs): started here, kept running, adopted if
  // a nodemon restart left it up (utils/jobPortalEmbed.js).
  require('./utils/jobPortalEmbed').start();
  // Job Portal: a full sync 30s after boot, then hourly (JOB_PORTAL_SYNC_INTERVAL_MS).
  require('./utils/jobPortalBridge').startSchedule();
  require('./utils/portalOmniMirror').startSync(); // the approved Omni-Channel WhatsApp templates are given to the Job Portal's Send WhatsApp (every 10 minutes)
  require('./utils/candidateLogins').startSchedule();
  require('./utils/requirementExpiry').startSchedule(); // once a day after 9 am: open requirements closing in 3 days, or past their closing date, to their recruiters / TL / BDEs
  require('./utils/complaints').startSchedule(); // hourly; does nothing until complaints are switched on, then once a day after 9 am: late complaints and follow-up checks to the committee
  require('./utils/docRegister').startSchedule(); // hourly; does nothing until HR switches the reminders on, then once a day after 9 am: document expiry and policy review reminders to HR
  require('./utils/goals').startSchedule(); // hourly; does nothing until HR switches the reminders on, then once a day after 9 am: plan check-ins due and self reviews due
  require('./utils/compliance').startSchedule(); // hourly; does nothing until HR switches the reminders on, then once a day after 9 am: compliance dates, notices and licences, findings and self-audits due
  require('./utils/training').startSchedule(); // hourly; does nothing until HR switches the reminders on, then once a day after 9 am: mandatory training overdue, sessions tomorrow, manager ratings and plan reviews due
  require('./utils/succession').startSchedule(); // hourly; does nothing until HR switches the reminders on, then once a day after 9 am: succession plan reviews due and key roles at risk, to HR and the Super Admin only
  require('./calling/voiceCampaigns').startSchedule(); // AI Voice campaigns: dispatch the waiting calls, at most `concurrency` lines at once
  require('./utils/omniVoiceSync').startSchedule(); // finished AI calls -> Omni-Channel > Voice Calling (the history there too)
  require('./utils/omniLeadSync').startSchedule(); // ad leads from Omni-Channel > Lead Management -> the team CRM (All Customers)
  require('./utils/portalIntegrations').startSchedule(); // the portal sends WhatsApp from TeamLink's own number
  // Codes sent but never entered for a day → HR is told (utils/employeeEmailVerification.js).
  require('./utils/employeeEmailVerification').startSweep();
  // Agreements: 30 / 7-day expiry-or-renewal reminders and EXPIRED after an
  // explicit end date — daily (utils/agreementLifecycle.js).
  require('./utils/agreementLifecycle').startExpirySweep();
  // Payroll -> Accounts: retries failed / queued journal syncs with backoff
  // (utils/payrollSync.js; PAYROLL_SYNC_SWEEP_MS, default 5 min, 0 = off).
  require('./utils/payrollSync').startSweep();
  // Attendance: late-login / missing-punch alerts for TODAY only, never
  // backfilled (utils/attendanceAlerts.js; ATTENDANCE_ALERTS_INTERVAL_MS, default 5 min, 0 = off).
  require('./utils/attendanceAlerts').startSweep();
  require('./utils/leaveDeadline').start(); // a leave not decided by its date is rejected (Leave Policy of 16 Dec 2026)
  require('./utils/faceReview').startSelfieSweep(); // web check-in selfies are deleted after the retention days (default 30)
  // Daily report e-mails (7 PM TL / weekly Manager) — does nothing until a
  // Super Admin switches them on; OFF by default (utils/dailyReportMail.js).
  require('./utils/dailyReportMail').startSweep();
  // Candidate portal logins idle for 12 months -> Archived (a new email code
  // re-opens them) — daily (utils/portalLogins.js, spec B2).
  require('./utils/portalLogins').startSweep();
  // ATS late-work escalation (owner → TL → Manager), every 15 min, IN-APP
  // only — does nothing until an Admin switches it on (utils/atsEscalation.js).
  require('./utils/atsEscalation').startSweep();
  require('./utils/atsWork/lifecycle').startSweep(); // failed AI / API steps retried hourly (3 tries) - only when an Admin switched it on
  require('./routes/atsExperience').startSweep();
  require('./utils/atsUpdates').startSweep(); // client-update digests + the team's interview mails (08:00, 60 minutes before)
  require('./utils/autoScreen').startSweep(); // auto-screening of new applications the hook missed (OFF unless a job switches it on)
  require('./routes/atsInsights').startSweeps(); // metric alerts (hourly), scheduled e-mails (15 min), quality-of-hire surveys (6 h) - each does nothing until an Admin switches it on // late complaints / client escalations move up a level; the quarterly client survey when switched on
  // Pending-work digest to the TL (10:30), escalation, BDE client-work digest, end-of-day report (18:45):
  // one tick every 5 minutes, each part sent once a day (utils/pendingWork.js).
  require('./utils/pendingWork').startSweep();
  // Proof reminder: 10:00 and 17:00 IST WhatsApp + e-mail to the Accountant - OFF until an Admin switches it on (utils/proofReminders.js).
  require('./utils/expenseDue').start(); // Office expenses: payment-date reminders, once a day from 9 am IST
  require('./utils/proofReminders').startSweep();
  // Interview reminders (day before / 1 hour before / feedback missing /
  // guarantee ending), every 15 min — OFF until an Admin switches it on
  // (utils/interviewNotices.js).
  require('./utils/interviewNotices').startSweep();
  // Scheduled messages to the candidate (interview + joining plans), every 5 minutes - OFF until an Admin switches it on (utils/scheduledReminders.js).
  require('./utils/scheduledReminders').startSweep();
  // Scheduled messages (utils/messageSchedules.js): the tables, and the one-time adoption of the messages scheduled before (guarded, idempotent). The sending is the sweep above.
  require('./utils/messageSchedules').ensure().catch((e) => console.error('[messageSchedules] start-up:', e.message)); // eslint-disable-line no-console
  // A recruiter who left: their candidates go to the recruiter on the job following them up now, every hour (utils/leaverHandover.js).
  require('./utils/leaverHandover').startSweep();
  // An APPROVER who left: leave / attendance / other requests still waiting on them move to whoever holds that level now, every 5
  // minutes; nothing is approved or rejected (utils/approverLeft.js; APPROVER_LEFT_SWEEP_MS=0 switches it off).
  require('./utils/approverLeft').startSweep();
  // AN INTERNAL HIRE WHO LEFT: once their HRMS employee is Exited / Relieved, ATS shows Dropped by itself, every 5 minutes; nothing is sent to anybody
  // (joindrop/internalExit.js; INTERNAL_EXIT_SWEEP_MS=0 switches it off).
  require('./joindrop/internalExit').startSweep();
  // ON LEAVE TODAY: their due follow-ups / tasks go to their backup or TL, and come back after the leave (utils/leaveCover.js), hourly
  require('./utils/leaveCover').startSweep();
  // TAMPER-EVIDENT AUDIT: new audit rows are sealed into a hash chain every 5 minutes (utils/auditSeal.js); the read log keeps 365 days.
  require('./utils/auditSeal').start();
  setInterval(() => { require('./utils/readLog').prune().catch(() => {}); require('./utils/apiErrors').prune().catch(() => {}); }, 24 * 3600000).unref?.();
  // Employee Monitoring: activity older than the retention days is deleted every 6 hours (utils/monitoring.js).
  require('./utils/monitoring').startSweep();
  // Employee Monitoring alerts, every 5 minutes; off until HR switches them on (utils/monitoringAlerts.js).
  require('./utils/monitoringAlerts').startSweep();
  // Automatic stage messages: sends the scheduled ones that are due (reads the table, so a restart
  // loses nothing). Does nothing until Admin / HR first save the rules (utils/autoMessages.js).
  require('./utils/autoMessages').startSweep();
  // Default stationery kit (1 notepad + 1 pen) for people created since it was
  // switched on, every 10 minutes (utils/stationeryKit.js).
  require('./utils/stationeryKit').startSweep();
  // "Post by hand" reminders: a job ticked for a board that is not connected and not yet
  // posted by hand (or still up after the job closed) reminds its TL / recruiters.
  require('./utils/jobBoards/manual').startSweep();
  // Daily backup of the database + upload folders, then a restore test, in a
  // child process (utils/backup.js; BACKUP_HOUR default 2, BACKUP_SCHEDULE=0 = off).
  require('./utils/backup').startSchedule();
  // A seat is freed when its holder leaves; this is the daily safety net (utils/seatRelease.js).
  require('./utils/seatRelease').startSweep();
  // The notice period ends -> the person is Relieved by itself (the day after the last working day), HR is told (utils/noticeAutoExit.js; NOTICE_AUTO_EXIT=0 = off).
  require('./utils/noticeAutoExit').startSweep();
  // Job broadcast: continues ONLY a campaign a person already started; with none, no timer runs (broadcast/campaign.js).
  require('./broadcast/campaign').resumeAtBoot();
});
// LMS course videos (up to 300 MB, utils/lmsMedia.js) arrive as ONE streamed
// request; Node's default 5-minute requestTimeout would cut a slow upload off.
server.requestTimeout = 30 * 60 * 1000;
// EXOTEL AI CALLING: accepts Exotel's Voicebot WebSocket (needs the optional `ws` module; audio needs a speech service, see calling/voicebot.js).
try { require('./calling/voicebot').attachWebSocket(server); } catch (err) { console.error('[ai-calling] websocket:', err.message); }
// SELF-HOSTED AI CALLING (2026-10-28): Vexyl speech, Ollama, the Asterisk AudioSocket bridge - only what backend/.env switches on (calling/local).
try { require('./calling/local').start(); } catch (err) { console.error('[ai-calling] self-hosted:', err.message); }
try { require('./browsercall/events').start(); } catch (err) { console.error('[browser-call] start:', err.message); } // real Asterisk call events -> BrowserCall rows
try { require('./calling/kavya/engine').start(); } catch (err) { console.error('[kavya-engine] start:', err.message); } // Kavya's finished calls -> the AiCall rows (2026-11-12)
// A STOP (pm2 stop / restart during an update) lets the requests already being handled FINISH before the process ends (founder 2026-10-30:
// "edit chesi ok click chestunappudu ... server restart avuthuntey vallu edit chesindhii antha pothundhii"). New connections are refused at
// once, so the web server answers 502 and the screen keeps the change and sends it again when TeamLink is back (frontend/src/api.js).
// At most 8 seconds; pm2 may end it sooner.
let stopping = false;
function stopGently(sig) {
  if (stopping) return;
  stopping = true;
  console.log(`[shutdown] ${sig}: finishing the requests in progress, then stopping`);
  server.close(() => process.exit(0));
  try { server.closeIdleConnections(); } catch { /* older Node */ }
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGINT', () => stopGently('SIGINT'));
process.on('SIGTERM', () => stopGently('SIGTERM'));

// ---------------------------------------------------------------------------
// /api/public/job-portal — the TeamLink Job Portal's door into the ATS.
//
//   GET  /config         the portal's public URL, for the sidebar link, the
//                        Job Portal tab and the requirement page's apply links.
//                        Public: the URL is printed on every job ad anyway.
//   POST /applications   an application made on the portal. Server to server,
//                        guarded by the shared secret JOB_PORTAL_PUSH_SECRET in
//                        the x-job-portal-secret header — never a browser call.
//
// The logic lives in utils/jobPortalBridge.js; this file is only the HTTP edge.
// Mounted ahead of routes/public.js, which keeps serving the classic careers
// pages and the jobs.xml / jobs.feed feeds untouched.
// ---------------------------------------------------------------------------
const express = require('express');
const bridge = require('../utils/jobPortalBridge');

const router = express.Router();

router.get('/config', (req, res) => {
  const s = bridge.status();
  res.json({ url: s.url, configured: s.configured });
});

// GET /go/:idOrSlug?src=…  — an old /careers/<id or slug> link (feeds, ads,
// shared links) → that job on the embedded portal, /jobs/?src=…#/job/tl_<id>.
// Public: it only says where a public job page is. Unknown → the job list.
const CRAWLER = /googlebot|google-inspectiontool|bingbot|duckduckbot|yandexbot|baiduspider|slurp|applebot|facebookexternalhit|linkedinbot|twitterbot/i;
const escHtml = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
async function crawlerPage(req, id, to) {
  const prisma = require('../db'); // eslint-disable-line global-require
  const pub = require('./public'); // eslint-disable-line global-require
  const job = await prisma.requirement.findUnique({ where: { id } });
  if (!job || job.internal || !require('./careersPublic').isListed(job)) return null; // eslint-disable-line global-require
  // market wave (2026-11-21): the full SEO page - meta description, Open Graph, canonical, hreflang, English / Telugu / Hindi (utils/mkt/portal.js)
  try { return await require('../utils/mkt/portal').seoJobPage(req, job, { lang: String(req.query.lang || 'en'), applyUrl: to }); } catch { /* the small page below */ } // eslint-disable-line global-require
  const ld = JSON.stringify(await pub.jobPostingLdSafe(job, pub.publicBase(req))).split('<').join(String.fromCharCode(92) + 'u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escHtml(job.title)} - TeamLink Jobs</title><meta name="viewport" content="width=device-width, initial-scale=1"><script type="application/ld+json">${ld}</script></head><body><h1>${escHtml(job.title)}</h1><p>${escHtml(job.location || '')}</p><p><a href="${escHtml(to)}">Apply for this job</a></p></body></html>`;
}
router.get('/go/:idOrSlug', async (req, res) => {
  const src = typeof req.query.src === 'string' ? req.query.src.slice(0, 60) : '';
  let r = null;
  try {
    // eslint-disable-next-line global-require
    r = await require('../utils/jobSlug').findByIdOrSlug(req.params.idOrSlug, { select: { id: true } });
  } catch { r = null; }
  // b6_: utm_* and ?ref=<code> travel with the link (ATS-100 B6).
  const extra = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref'].forEach((k) => {
    if (typeof req.query[k] === 'string' && req.query[k].trim()) extra[k] = req.query[k].trim().slice(0, 100);
  });
  const listQs = new URLSearchParams({ ...(src ? { src } : {}), ...extra }).toString();
  // a person (not a crawler) arriving through a site's tracked link: the post there is live (jobDist/signals.js, 2026-11-03)
  if (r && (src || extra.utm_source) && !CRAWLER.test(String(req.get('user-agent') || ''))) require('../jobDist/signals').record(r.id, src || extra.utm_source, 'visit', { referrer: req.get('referer') }).catch(() => {}); // eslint-disable-line global-require
  const to = r ? bridge.jobUrl(r.id, src || null, extra) : `${bridge.portalUrl()}/${listQs ? `?${listQs}` : ''}`;
  // GOOGLE FOR JOBS (job distribution 2026-10-14): the portal's job page is a hash-routed page, so a crawler that follows this
  // link would find no job markup. A crawler is therefore shown a small page with the job's JobPosting markup (the same
  // markup as /api/public/jobs/:id/jsonld) and a link to apply; a person is redirected as before.
  if (r && CRAWLER.test(String(req.get('user-agent') || ''))) {
    try {
      const html = await crawlerPage(req, r.id, to);
      if (html) { res.set('Cache-Control', 'public, max-age=600'); return res.type('html').send(html); }
    } catch { /* fall back to the redirect */ }
  }
  return res.redirect(302, to);
});

router.post('/applications', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) {
    return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  }
  const out = await bridge.ingestApplication(req.body);
  return res.status(out.status).json(out.body);
});

// SEND TO ATS REACHES THE ATS AT ONCE (2026-12-04): the portal says "somebody was just shortlisted" and the look that otherwise happens every
// minute runs now (utils/jobPortalBridge.js pollShortlisted: brings them in and puts them at Verify). Secret only; carries no data.
router.post('/shortlisted-now', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try { return res.json(await bridge.pollShortlisted()); } catch (err) { return res.json({ error: String((err && err.message) || err).slice(0, 200) }); }
});

// JOINED THIS MONTH (2026-12-17): the portal's Recruiters page asks who joined (utils/portalJoined.js). Bridge secret; read-only.
router.get('/joined-month', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try { return res.json(await require('../utils/portalJoined').joinedThisMonth(String(req.query.month || ''))); } catch (err) { return next(err); } // eslint-disable-line global-require
});

// WHO WORKS HERE NOW (2026-12-24): the portal's Admin page lists these people only - the current holders of the HRMS Recruiter / TL / STL
// seats, the BDEs and HR (utils/jobPortalRecruiters.js). Read live, so a change in HRMS shows at once.
router.get('/present-staff', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try {
    const R = require('../utils/jobPortalRecruiters'); // eslint-disable-line global-require
    const [seats, bdes, hrs] = await Promise.all([R.people(), R.bdes(), R.hrs()]);
    return res.json({ emails: [...new Set([...seats, ...bdes, ...hrs].map((p) => p.email))] });
  } catch (err) { return next(err); }
});

// WHO SAID "INTERESTED" IN THE WHATSAPP CHAT (2026-12-24): the portal marks the same people Interested in its Talent Pool.
router.get('/interested', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const said = await prisma.$queryRawUnsafe('SELECT "personId" FROM "WaChatMeta" WHERE "personType" = \'CANDIDATE\' AND "intent" = \'interested\'')
      .catch(() => []); // no chat has been used yet: the table is not there
    const people = await prisma.candidate.findMany({ where: { id: { in: said.map((x) => String(x.personId)) } }, select: { phone: true, email: true } });
    return res.json({ people: people.map((c) => ({ phone: String(c.phone || '').replace(/\D/g, '').slice(-10), email: String(c.email || '').toLowerCase() })) });
  } catch (err) { return next(err); }
});

// INTERESTED FROM SOMEBODY'S OWN PROMOTIONS (2026-12-24, utils/promoInterested.js). emails = whose; all=1 = everybody's (Admin).
router.get('/promo-interested', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  const emails = String(req.query.emails || '').toLowerCase().split(',').filter(Boolean).slice(0, 500);
  try { return res.json(await require('../utils/promoInterested').promoInterested(req.query.all === '1' ? null : emails)); } catch (err) { return next(err); } // eslint-disable-line global-require
});

// THE PORTAL'S TL DASHBOARD (2026-12-22): the counts only TeamLink can make (utils/portalAnalytics.js). Counts only, no names.
router.get('/analytics', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  const emails = req.query.emails === undefined ? null : String(req.query.emails).toLowerCase().split(',').filter(Boolean).slice(0, 500);
  try { return res.json(await require('../utils/portalAnalytics').analytics({ from: day(req.query.from), to: day(req.query.to), emails })); } catch (err) { return next(err); } // eslint-disable-line global-require
});

// THE CANDIDATE'S WHATSAPP CHAT ON THE PORTAL (2026-12-22): utils/portalChat.js. The portal has already checked who may see this candidate.
router.get('/candidate-chat', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try { return res.json(await require('../utils/portalChat').chatFor(String(req.query.phones || '').split(','))); } catch (err) { return next(err); } // eslint-disable-line global-require
});

// THE PORTAL'S SEND TO ATS PICKS THE COLLEGE / CLIENT (2026-12-23): which client each requirement belongs to. Staff screens only.
router.get('/requirement-clients', async (req, res, next) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try {
    const rows = await require('../db').requirement.findMany({ select: { id: true, internal: true, client: { select: { name: true } } } }); // eslint-disable-line global-require
    const clients = {};
    rows.forEach((r) => { const name = r.internal ? 'TeamLink Internal' : r.client && r.client.name; if (name) clients[r.id] = name; });
    return res.json({ clients });
  } catch (err) { return next(err); }
});

// SEND TO ATS FOR A REQUIREMENT NOT PUBLISHED ON THE PORTAL (2026-11-28): the portal hands the ticked candidates here (bridge secret + the
// recruiter's e-mail); utils/portalSendToAts.js adds them to that requirement's pipeline, owned by that recruiter.
router.post('/send-to-ats', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try {
    const out = await require('../utils/portalSendToAts').sendToAts(String(req.get('x-portal-user-email') || ''), req.body); // eslint-disable-line global-require
    return res.status(out.ok === false ? out.status || 400 : 200).json(out);
  } catch (err) { console.error('[send-to-ats]', err.message); return res.status(500).json({ error: 'The ATS could not take the candidates. Please try again.' }); } // eslint-disable-line no-console
});

// THE CANDIDATE LOGIN SMS (2026-11-20): the portal hands over the login ID and the candidate's own password-setup link; TeamLink sends the
// approved DLT login template through the existing SMS Push integration (utils/loginSms.js). Always 200: the portal reads status
// sent | duplicate | off | failed (a 5xx would be retried and could send twice).
//   POST /login-sms { to, loginId, url } -> { ok, status, providerRef?, reason? }
router.post('/login-sms', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ ok: false, error: 'Invalid or missing job portal secret' });
  const b = req.body || {};
  const to = String(b.to || '').trim();
  const loginId = String(b.loginId || '').trim();
  const url = String(b.url || '').trim();
  if (!to || !loginId || !/^https:\/\//i.test(url)) return res.status(422).json({ ok: false, status: 'failed', reason: 'to, loginId and an https url are required' });
  try { return res.json(await require('../utils/loginSms').sendLoginSms({ to, loginId, url })); } // eslint-disable-line global-require
  catch (err) { return res.json({ ok: false, status: 'failed', reason: String((err && err.message) || err).slice(0, 300) }); }
});

// THE PORTAL'S "Templates & Campaigns" ALSO SHOWS WHAT WAS MADE IN OMNI-CHANNEL (2026-11-18): the WhatsApp templates and campaigns the signed-in
// portal recruiter may see in Omni-Channel (utils/portalOmniMirror.js). Server to server: bridge secret + x-portal-user-email. Read-only.
const mirror = (fn) => async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  try {
    const out = await fn(String(req.get('x-portal-user-email') || ''));
    return res.status(out.ok === false ? out.status || 400 : 200).json(out);
  } catch (err) { return res.json({ ok: true, templates: [], campaigns: [], departments: [], note: 'Omni-Channel did not answer.' }); }
};
router.get('/omni-templates', mirror((e) => require('../utils/portalOmniMirror').omniTemplates(e))); // eslint-disable-line global-require
router.get('/omni-campaigns', mirror((e) => require('../utils/portalOmniMirror').omniCampaigns(e))); // eslint-disable-line global-require

// THE PORTAL'S SMS GO THROUGH TEAMLINK'S SMS CHANNEL (founder 2026-11-02): the portal cannot speak the SMS Push Platform, so its SMS provider
// (job-portal-app/embed/teamlink-integration.mjs) hands each message here with the bridge secret. It leaves through TeamLink's own SMS
// gateway - its DLT templates, its opt-out list and its "not proven until a real SMS was delivered" rule - and the answer says what happened.
// It goes by the recorded channel send (channels/index.js), so there is a record with the provider's ids for the delivery report to land on.
router.post('/sms', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ ok: false, error: 'Invalid or missing job portal secret' });
  const to = String((req.body && req.body.to) || '').trim();
  const text = String((req.body && req.body.text) || '').trim();
  if (!to || !text) return res.status(422).json({ ok: false, error: 'to and text are required' });
  try {
    // kind stays 'bulk' (the one approved general template); the portal's purpose is what the record says it was
    const purpose = String((req.body && req.body.purpose) || '').replace(/[^A-Za-z0-9_ -]/g, '').slice(0, 40) || 'Portal message';
    const out = await require('../channels').send('SMS', { to, kind: 'bulk', text, providerOnly: 'sms.gateway', meta: { module: 'Job Portal', purpose } }); // eslint-disable-line global-require
    // always 200: the portal reads ok / notConfigured / error (a 5xx would be retried by api.js and send twice)
    return res.json({ ok: !!out.ok, providerRef: out.providerRef || null, ackId: out.ackId || null, provider: out.provider || null, notConfigured: !!out.notConfigured, invalid: !!out.invalid, unknown: !!out.unknown, error: out.ok ? undefined : String(out.error || 'not sent').slice(0, 300) });
  } catch (err) {
    return res.json({ ok: false, error: String((err && err.message) || err).slice(0, 300) });
  }
});

// DELIVERY STATUS OF THE SMS SENT FOR THE PORTAL: what the delivery reports have said so far (channels/store.js), by provider or ack id.
// "sent" here only means the provider took it; the portal changes nothing for anything but delivered / failed. Bridge secret; read-only.
router.get('/sms-status', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ ok: false, error: 'Invalid or missing job portal secret' });
  const refs = String(req.query.refs || '').split(',').map((r) => r.trim()).filter((r) => /^[A-Za-z0-9._-]{1,120}$/.test(r)).slice(0, 100);
  const store = require('../channels/store'); // eslint-disable-line global-require
  const statuses = {};
  try {
    for (const ref of refs) {
      const rec = await store.byRef(ref); // eslint-disable-line no-await-in-loop
      if (!rec || rec.channel !== 'SMS') continue;
      const last = (rec.history || [])[(rec.history || []).length - 1];
      statuses[ref] = { status: rec.status, error: rec.status === 'failed' ? rec.error : null, at: (last && last.at) || rec.at };
    }
    return res.json({ ok: true, statuses });
  } catch (err) {
    return res.json({ ok: false, statuses, error: String((err && err.message) || err).slice(0, 200) });
  }
});

// TEAMLINK'S INTEGRATIONS FOR THE PORTAL'S OWN SENDERS (2026-11-23, utils/portalIntegrations.js valuesForPortal). The portal process on THIS
// machine asks here for the Email / WhatsApp / SMS / AI values of Administration > Integrations, for the channels its own administrator has
// not connected. Answered ONLY to a request that comes from this machine itself (127.0.0.1 / ::1, with no proxy header - a browser's request
// comes through nginx, which adds X-Forwarded-For / X-Real-IP) AND carries the bridge secret; anything else is a plain 404, as if the path did
// not exist. Never cached, never logged.
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'x-forwarded-host', 'via', 'cf-connecting-ip', 'true-client-ip'];
function localPortalOnly(req) {
  if (!LOCAL.has(String((req.socket && req.socket.remoteAddress) || ''))) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  return bridge.secretMatches(req.get('x-job-portal-secret'));
}
router.get('/integrations', async (req, res) => {
  if (!localPortalOnly(req)) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'no-store');
  return res.json(await require('../utils/portalIntegrations').valuesForPortal()); // eslint-disable-line global-require
});

// THE CANDIDATE LOGIN ALSO GOES BY RCS (founder 2026-11-10): the portal's SMS wrapper (job-portal-app/embed/rcs-login.mjs) hands each
// message that carries a NEW temporary password here, server to server with the bridge secret. utils/rcsCandidateLogin.js sends it with
// the approved RCS login template, once per account event, and never stores the password in plain text. Always 200 (see /sms above).
//   POST /rcs-login { to, vars: { candidate_name, login_email, temporary_password, portal_link } } -> { ok, status, msgId?, reason? }
router.post('/rcs-login', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ ok: false, error: 'Invalid or missing job portal secret' });
  const b = req.body || {};
  const v = b.vars && typeof b.vars === 'object' && !Array.isArray(b.vars) ? b.vars : {};
  const vars = {};
  ['candidate_name', 'to_name', 'login_email', 'temporary_password', 'portal_link'].forEach((k) => { if (v[k] != null) vars[k] = String(v[k]).slice(0, 300); });
  const out = await require('../utils/rcsCandidateLogin').sendLogin({ to: String(b.to || '').slice(0, 40), vars }); // eslint-disable-line global-require
  return res.json(out);
});

// THE PORTAL'S FORGOT PASSWORD MAIL, WHEN THE PORTAL'S OWN MAIL ACCOUNT CANNOT SEND IT (founder 2026-11-10): job-portal-app/embed/
// teamlink-integration.mjs POST /api/auth/forgot hands the portal's own reset mail here with the bridge secret, and it leaves through
// TeamLink's email account (the one whose test mail reaches Gmail), from the company address. Always 200 with ok / error (no retry storm).
router.post('/email', async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ ok: false, error: 'Invalid or missing job portal secret' });
  const b = req.body || {};
  const to = String(b.to || '').trim();
  if (!to || !b.subject || !(b.text || b.html)) return res.status(422).json({ ok: false, error: 'to, subject and text are required' });
  try {
    const out = await require('../utils/mailer').sendMail({ to, subject: String(b.subject).slice(0, 200), text: b.text ? String(b.text) : '', html: b.html ? String(b.html) : undefined, useEmployeeFrom: false }); // eslint-disable-line global-require
    return res.json({ ok: !!out.ok, providerRef: out.providerRef || null, notConfigured: !!out.notConfigured, error: out.ok ? null : String(out.error || '').slice(0, 300) });
  } catch (err) {
    return res.json({ ok: false, error: String((err && err.message) || err).slice(0, 300) });
  }
});

// THE PORTAL'S AI INTERVIEW HEARS AND SPEAKS WITH THE AI CALLING VOICES (founder 2026-11-05): utils/interviewVoice.js. Server to server with the
// bridge secret; the audio never leaves this server. Always 200 with ready:false when the engines are not set up, and on a failure: the screen
// then works from the browser alone.
router.post('/interview-voice', express.raw({ type: 'application/octet-stream', limit: '1mb' }), async (req, res) => {
  if (!bridge.secretMatches(req.get('x-job-portal-secret'))) return res.status(401).json({ error: 'Invalid or missing job portal secret' });
  const V = require('../utils/interviewVoice'); // eslint-disable-line global-require
  try {
    if (req.query.op === 'hear') {
      const out = await V.hear(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), req.query.lang);
      console.log('[interview-voice] hear: was', req.query.lang, '->', out.lang, out.changed ? 'CHANGED' : 'same', out.why || '', out.dbg ? JSON.stringify(out.dbg) : '', out.text ? JSON.stringify(String(out.text).slice(0, 60)) : ''); // eslint-disable-line no-console
      return res.json(out);
    }
    const out = await V.say(req.body && req.body.text, req.query.lang);
    if (!out.ready) return res.json({ ready: false });
    res.set('Content-Type', 'audio/wav');
    return res.send(out.wav);
  } catch (err) {
    return res.json({ ready: false, error: String((err && err.message) || err).slice(0, 200) });
  }
});

module.exports = router;

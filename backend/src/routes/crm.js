// ---------------------------------------------------------------------------
// THE SALES CRM API (founder 2026-11-02) - the rules and data are in crm/service.js. Mounted at /api/crm in index.js; the
// screen says "The CRM could not be opened" when this mount is missing on a server (a copy without this file was deployed).
//
//   GET    /crm/me                         my CRM role, the owner list, the pick lists (stages, sources ...)
//   GET    /crm/dashboard[?mine=1]         pipeline, won / lost this month, follow-ups due, lead sources, closing soon
//   GET    /crm/leads|accounts|contacts|deals[?q=&status=&kind=&owner=&accountId=]
//   POST   /crm/leads|accounts|contacts|deals          {fields, ownerId?, force?}   (409 + duplicates when already in TeamLink)
//   GET    /crm/leads|accounts|contacts|deals/:id      the record with its timeline and follow-ups
//   PUT    /crm/leads|accounts|contacts|deals/:id      {fields, ownerId?}
//   POST   /crm/leads/:id/convert          {dealTitle, openings, avgCtc, feePercent, value, expectedClose, createDeal, accountId}
//   POST   /crm/deals/:id/stage            {stage, lostReason}
//   POST   /crm/deals/:id/client           {clientId}   after "Add as client" in ATS > Clients
//   GET    /crm/client-options             TeamLink clients I may add as an account;  POST /crm/accounts/from-client {clientId}
//   POST   /crm/duplicates                 {company, phone, email}
//   POST   /crm/activities                 {kind, subject, note, at, leadId|dealId|accountId|contactId, followUp: {title, dueDate, dueTime}}
//   GET    /crm/tasks?when=overdue|today|upcoming|open|done[&mine=1]
//   POST   /crm/tasks                      {title, dueDate, dueTime, leadId|dealId|accountId, ownerId?}
//   POST   /crm/tasks/:id/done             {note}
//   GET/POST /crm/tickets   GET/PUT /crm/tickets/:id   POST /crm/tickets/:id/comments {body, toCustomer, to}   (support)
//   GET/POST /crm/campaigns  POST /crm/campaigns/preview  GET/PUT /crm/campaigns/:id  POST .../test {to}  .../send  .../cancel
//   POST   /crm/opt-out {channel, value}    GET /crm/ai/insight/:kind/:id    POST /crm/ai/summary|draft/:kind/:id    POST /crm/ai/ask
//   GET    /crm/overview?period=month|last_month|quarter|year[&mine=1]   the dashboard cards, funnel, today, recent deals, flow
//   GET    /crm/activities?kind=&from=&to=&owner=&q=   every call / meeting / email / WhatsApp / note in one list
//   GET    /crm/reports?month=YYYY-MM      BDE performance vs target, forecast, funnel, deals going cold
//   GET    /crm/charts?period=&mine=&owner=           lead sources, pipeline by stage, Booked / Invoiced / Collected (12 months), team, lost reasons, weighted forecast
//   GET    /crm/report-tables?period=|from=&to=&owner=   by owner, funnel, sources, lost reasons, aging;  GET /crm/report-tables/:key/xlsx (export right, logged)
//   GET    /crm/export-log                 every CRM download (Sales manager / Admin)     GET /crm/tasks/calendar?from=&to=&owner=
//   GET    /crm/conversation/lead|deal|account/:id    the email / WhatsApp / SMS / call thread, oldest first
//   GET    /crm/leads?page=&pageSize=&sort=company|created|touched|next|value|owner|stage&dir=asc|desc   (+ the list filters) -> rows, total, pages
//   PUT    /crm/targets {month, ownerId, amount, deals}     PUT /crm/settings {sources, lostReasons, stageProbability, staleDays}
//   POST   /crm/leads/bulk {ids, ownerId|status|rating}     POST /crm/leads/import?name=&ownerId=&dryRun=1 (the file as the body)
//   GET    /crm/export/leads|deals|accounts|contacts|activities|tasks   (CSV)
//   GET/POST /crm/deals/:id/proposals    GET /crm/proposals/:id/pdf    POST /crm/proposals/:id/send {to, message}   /status {status}
//   PUT    /crm/invoices/:id {lines, notes, dueDate} (Draft only)   POST /crm/invoices/:id/email {to, cc, subject, text} (Draft -> Sent)
//   GET/POST /crm/deals/:id/files (multipart, 10 MB)   GET / DELETE /crm/deal-files/:fid   (the quotation kept on a deal)
//   DELETE /crm/:kind/:id                  Admin / BDE TL (a BDE: their own activity / follow-up)
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const CRM = require('../crm/service');
const X = require('../crm/extra');
const SUP = require('../crm/support');
const CMP = require('../crm/campaigns');
const CONTACT = require('../crm/contact'); // Call / WhatsApp / Email from a record, through the connected integrations
const AI = require('../crm/ai');
const SALES = require('../crm/sales');
const AUTO = require('../crm/autopilot');
const MONEY = require('../crm/money'); // GST split, invoice numbering, draft editing, TDS, overdue alert, deal files, lost re-check
const MM = require('../crm/moneyMore'); // receipts, credit / debit notes, repeating invoices, commission, SLA hours (2026-11-26)
const SEQ = require('../crm/sequences'); // sales sequences a person puts a lead on (2026-11-26)

const router = express.Router();
router.use(requireAuth);
router.use(async (req, res, next) => {
  if (!(await CRM.crmRoleFor(req.user))) return res.status(403).json({ error: 'The CRM is for the sales team. Ask an Admin to add you to the sales team (CRM settings).' });
  return next();
});
// wave D (2026-11-24, routes/crmPlus.js): pipelines, product lines, quotes, contracts, payment links, comments, approvals, territories,
// sub-teams, field security, IP restriction, consent - all under /crm/plus; its first step also hides the fields a role may not see
router.use(require('./crmPlus'));
// CRM wave C (routes/crmPlusC.js, under /crm/plusc): every CRM request counts for the adoption report
const PLUSC = require('./crmPlusC');
router.use(PLUSC.track);

// CRM wave B (2026-11-24): email, phone / SMS / chat, marketing, customer portal - routes/crmB.js, crm/b/*.js
router.use('/b', require('./crmB'));

const send = (res, out) => res.status(out.status).json(out.body);
const wrap = (fn) => async (req, res, next) => { try { return send(res, await fn(req)); } catch (e) { return next(e); } };
const KIND = { leads: 'lead', accounts: 'account', contacts: 'contact', deals: 'deal' };
const kindOf = (req) => KIND[req.params.kind];

// CRM wave A (2026-11-24): own rules, approvals, webhooks, Slack / Teams, API keys, report builder, own dashboard, leaderboard, trends (routes/crmWave.js)
router.use('/a', require('./crmWaveA')); // all under /api/crm/a/... (a path of its own, beside wave D's /api/crm/plus)
router.get('/me', wrap((req) => CRM.me(req.user)));
// the Client (staffing) CRM's drill-downs: a number opens its own rows (crm/staffingDrill.js, 2026-12-01)
router.post('/staffing/drill', async (req, res, next) => { try { res.json(await require('../crm/staffingDrill').drill(req.user, req.body || {})); } catch (e) { next(e); } }); // eslint-disable-line global-require
// the Client CRM add-ons (crm/staffingMore.js, 2026-12-01): contacts, fee terms + renewals, forecast + BDE targets, prospect stages, satisfaction
const SM = () => require('../crm/staffingMore'); // eslint-disable-line global-require
const smSend = (res, r) => (r && r.status ? res.status(r.status).json(r.body) : res.json(r));
router.get('/staffing/contacts', async (req, res, next) => { try { res.json(await SM().contacts(req.user)); } catch (e) { next(e); } });
router.put('/staffing/client/:id/contacts', async (req, res, next) => { try { smSend(res, await SM().saveContacts(req.user, req.params.id, (req.body || {}).list)); } catch (e) { next(e); } }); // more contacts per client (2026-12-02)
router.get('/staffing/terms', async (req, res, next) => { try { res.json(await SM().terms(req.user)); } catch (e) { next(e); } });
router.get('/staffing/forecast', async (req, res, next) => { try { res.json(await SM().forecast(req.user, String(req.query.month || ''))); } catch (e) { next(e); } });
router.post('/staffing/forecast', async (req, res, next) => { try { const b = req.body || {}; res.json(await SM().forecast(req.user, String(b.month || ''), { clientIds: b.clientIds, bdeNames: b.bdeOf })); } catch (e) { next(e); } }); // with the Overview's filters
router.put('/staffing/targets', async (req, res, next) => { try { smSend(res, await SM().setTargets(req.user, req.body || {})); } catch (e) { next(e); } });
router.get('/staffing/stages', async (req, res, next) => { try { res.json(await SM().stages(req.user)); } catch (e) { next(e); } });
router.put('/staffing/stage', async (req, res, next) => { try { smSend(res, await SM().setStage(req.user, req.body || {})); } catch (e) { next(e); } });
router.get('/staffing/csat', async (req, res, next) => { try { res.json(await SM().csat(req.user)); } catch (e) { next(e); } });
router.post('/staffing/csat', async (req, res, next) => { try { smSend(res, await SM().recordCsat(req.user, req.body || {})); } catch (e) { next(e); } });
router.get('/dashboard', wrap((req) => CRM.dashboard(req.user, { mine: String(req.query.mine || '') === '1' })));
router.post('/duplicates', wrap(async (req) => ({ status: 200, body: { duplicates: await CRM.duplicatesOf(req.body || {}, { exceptLeadId: req.body && req.body.exceptLeadId }) } })));

router.get('/tasks', wrap(async (req) => {
  await CRM.remind({ userId: req.user.id }).catch(() => 0);
  return { status: 200, body: { tasks: await CRM.tasks(req.user, { when: String(req.query.when || 'open'), mine: String(req.query.mine || '') === '1', all: String(req.query.all || '') === '1', from: req.query.from, to: req.query.to, owner: req.query.owner, priority: String(req.query.priority || ''), type: String(req.query.type || ''), q: req.query.q }) } };
}));
router.get('/tasks/counts', wrap((req) => CRM.taskCounts(req.user, { owner: String(req.query.owner || '') })));
// the work and reporting side (crm/analytics.js): Follow-ups > Calendar, the dashboard charts, Dashboard > Reports (+ Excel, the download log),
// the conversation thread of a lead / deal, and the Leads list paged on the server
const AN = require('../crm/analytics');
router.get('/tasks/calendar', wrap((req) => AN.calendar(req.user, { from: String(req.query.from || ''), to: String(req.query.to || ''), owner: String(req.query.owner || '') })));
const periodQ = (req) => ({ period: String(req.query.period || ''), from: String(req.query.from || ''), to: String(req.query.to || ''), mine: String(req.query.mine || '') === '1', owner: String(req.query.owner || '') });
router.get('/charts', wrap((req) => AN.charts(req.user, periodQ(req))));
router.get('/report-tables', wrap((req) => AN.reportTables(req.user, periodQ(req))));
router.get('/report-tables/:key/xlsx', async (req, res, next) => {
  try {
    const out = await AN.exportReport(req.user, String(req.params.key || ''), periodQ(req));
    if (!out.buffer) return send(res, out);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="${out.name}"`);
    return res.send(out.buffer);
  } catch (e) { return next(e); }
});
router.get('/export-log', wrap((req) => AN.exportLog(req.user, { limit: req.query.limit })));
router.get('/conversation/:kind(lead|deal|account)/:id', wrap((req) => AN.conversation(req.user, req.params.kind, req.params.id)));
router.get('/leads', (req, res, next) => (req.query.page ? wrap((r) => AN.leadPage(r.user, r.query || {}))(req, res, next) : next()));
router.post('/tasks', wrap((req) => CRM.addTask(req.user, req.body || {})));
router.post('/tasks/:id/done', wrap((req) => CRM.finishTask(req.user, req.params.id, req.body || {})));
router.post('/tasks/:id/cancel', wrap((req) => SALES.cancelTask(req.user, req.params.id)));
router.post('/tasks/:id/snooze', wrap((req) => CRM.snoozeTask(req.user, req.params.id, req.body || {})));
// OUR PRODUCTS (HRMS / ATS / Omni-Channel): the catalogue, a lead's interest, the demo link, the AI meeting (crm/productSales.js)
const PS = require('../crm/productSales');
router.get('/products', wrap(async (req) => ({ status: 200, body: { products: await PS.products({ all: String(req.query.all || '') === '1' }) } })));
const PD = require('../crm/productDeals');
router.get('/products-settings', wrap(async (req) => (CRM.roleOf(req.user) ?{ status: 200, body: { settings: await PD.settings() } } : { status: 403, body: { error: 'No CRM access.' } })));
router.put('/products-settings', wrap((req) => PD.saveSettings(req.user, req.body || {})));
router.get('/products-funnel', wrap((req) => PD.funnel(req.user, req.query.days)));
router.post('/leads/:id/quote', wrap((req) => PD.quoteByStaff(req.user, req.params.id, req.body || {})));
router.get('/leads/:id/quotes', wrap((req) => PD.quotesOf(req.user, req.params.id)));
// a product video uploaded in pieces, read by speech-to-text, split per product, the text drafted; managers review and save (crm/productVideo.js)
const PV = require('../crm/productVideo');
router.post('/product-videos', wrap((req) => PV.startUpload(req.user, req.body || {})));
router.put('/product-videos/:id/chunk', express.raw({ type: () => true, limit: '9mb' }), wrap((req) => PV.putChunk(req.user, req.params.id, Number(req.query.offset), req.body)));
router.post('/product-videos/:id/finish', wrap((req) => PV.finishUpload(req.user, req.params.id)));
router.get('/product-videos', wrap((req) => PV.jobs(req.user)));
router.get('/product-videos/:id', wrap((req) => PV.jobDetail(req.user, req.params.id)));
router.post('/product-videos/:id/apply', wrap((req) => PV.applyDraft(req.user, req.params.id, req.body || {})));
router.post('/product-videos/:id/retry', wrap((req) => PV.retry(req.user, req.params.id)));
router.delete('/product-videos/:id', wrap((req) => PV.remove(req.user, req.params.id, { removeCard: String(req.query.removeCard || '') === '1' })));
// Our products > Videos: one card per uploaded video (crm/videoCards.js)
const VC = require('../crm/videoCards');
router.get('/video-cards', wrap((req) => VC.list(req.user)));
router.get('/video-cards/:id/watch', wrap((req) => VC.watch(req.user, req.params.id)));
router.put('/video-cards/:id', wrap((req) => VC.update(req.user, req.params.id, req.body || {})));
router.delete('/video-cards/:id', wrap((req) => VC.remove(req.user, req.params.id)));
router.get('/products/:key/watch', wrap((req) => PS.staffVideoLink(req.user, req.params.key, req.query.extra)));
router.post('/products', wrap((req) => PS.addProduct(req.user, req.body || {})));
router.delete('/products/:key/videos/:n', wrap((req) => PS.removeExtraVideo(req.user, req.params.key, req.params.n)));
router.put('/products/:key',wrap((req) => PS.saveProduct(req.user, req.params.key, req.body || {})));
router.post('/leads/:id/products', wrap((req) => PS.setLeadProducts(req.user, req.params.id, (req.body || {}).products)));
router.post('/leads/:id/demo', wrap((req) => PS.demoLink(req.user, req.params.id, req.body || {})));
router.post('/leads/:id/ai-meeting', wrap((req) => PS.meetingLink(req.user, req.params.id, req.body || {})));
router.get('/leads/:id/ai-meetings', wrap((req) => PS.meetingsOf(req.user, req.params.id)));
// the lead pipeline, the website form and the on-screen reminders (crm/sales.js)
router.post('/leads/:id/stage', wrap((req) => SALES.moveLead(req.user, req.params.id, req.body || {}))); // refused: stages move on their own
router.post('/leads/:id/reopen', wrap((req) => SALES.reopenLead(req.user, req.params.id))); // the one undo of an automatic Lost
router.get('/website', wrap((req) => SALES.websiteGet(req.user)));
router.put('/website', wrap((req) => SALES.websiteSave(req.user, req.body || {})));
router.post('/website/key', wrap((req) => SALES.websiteNewKey(req.user)));
router.get('/reminders/live', wrap((req) => SALES.liveReminders(req.user)));
// the CRM running by itself (crm/autopilot.js)
router.get('/autopilot', wrap((req) => AUTO.get(req.user)));
router.put('/autopilot', wrap((req) => AUTO.save(req.user, req.body || {})));
// the AI sales assistant: answers leads who write back (crm/salesAgent.js)
router.get('/sales-ai', wrap((req) => require('../crm/salesAgent').get(req.user))); // eslint-disable-line global-require
router.put('/sales-ai', wrap((req) => require('../crm/salesAgent').save(req.user, req.body || {}))); // eslint-disable-line global-require
router.post('/leads/:id/auto', wrap((req) => AUTO.pauseLead(req.user, req.params.id, !!(req.body && req.body.paused))));
router.post('/activities', wrap((req) => CRM.addActivity(req.user, req.body || {})));

// the full CRM (crm/extra.js): reports, targets, settings, import, bulk, export, proposals
// Sample data to try the CRM (crm/sample.js): status / load / remove - a sales manager or Admin
router.get('/sample', wrap((req) => require('../crm/sample').status(req.user))); // eslint-disable-line global-require
router.post('/sample', wrap((req) => require('../crm/sample').load(req.user))); // eslint-disable-line global-require
router.delete('/sample', wrap((req) => require('../crm/sample').remove(req.user))); // eslint-disable-line global-require
// Customer support (crm/support.js)
router.get('/tickets', wrap((req) => SUP.list(req.user, req.query || {})));
router.post('/tickets', wrap((req) => SUP.create(req.user, req.body || {})));
router.get('/tickets/:id', wrap((req) => SUP.detail(req.user, req.params.id)));
router.put('/tickets/:id', wrap((req) => SUP.edit(req.user, req.params.id, req.body || {})));
router.post('/tickets/:id/comments', wrap((req) => SUP.comment(req.user, req.params.id, req.body || {})));
// Campaigns (crm/campaigns.js)
router.get('/campaigns', wrap((req) => CMP.list(req.user, req.query || {})));
router.post('/campaigns/preview', wrap((req) => CMP.preview(req.user, req.body || {})));
router.post('/campaigns', wrap((req) => CMP.save(req.user, null, req.body || {})));
router.get('/campaigns/:id', wrap((req) => CMP.detail(req.user, req.params.id)));
router.put('/campaigns/:id', wrap((req) => CMP.save(req.user, req.params.id, req.body || {})));
router.post('/campaigns/:id/test', wrap((req) => CMP.testSend(req.user, req.params.id, req.body || {})));
router.post('/campaigns/:id/send', wrap((req) => CMP.sendNow(req.user, req.params.id)));
router.post('/campaigns/:id/cancel', wrap((req) => CMP.cancel(req.user, req.params.id)));
router.post('/opt-out', wrap((req) => CMP.markOptOut(req.user, req.body || {})));
// AI assistant (crm/ai.js)
router.get('/ai/insight/:kind/:id', wrap((req) => AI.insight(req.user, req.params.kind, req.params.id)));
router.post('/ai/summary/:kind/:id', wrap((req) => AI.summary(req.user, req.params.kind, req.params.id)));
router.post('/ai/draft/:kind/:id', wrap((req) => AI.draftEmail(req.user, req.params.kind, req.params.id, req.body || {})));
router.post('/ai/ask', wrap((req) => AI.ask(req.user, req.body || {})));
// the Meeting Agent (crm/ai.js): a prep brief before, and the notes turned into summary / next steps / follow-up mail after
router.post('/ai/meeting-prep/:kind/:id', wrap((req) => AI.meetingPrep(req.user, req.params.kind, req.params.id, req.body || {})));
router.post('/ai/meeting-notes/:kind/:id', wrap((req) => AI.meetingNotes(req.user, req.params.kind, req.params.id, req.body || {})));
// Call, WhatsApp and Email from a lead / deal / customer (crm/contact.js): what is connected, the first words, the real send, the call, and "opened my own app"
router.get('/contact/ready', wrap((req) => CONTACT.ready(req.user)));
router.get('/contact/wa-plan', wrap((req) => CONTACT.whatsappPlan(req.user, { kind: String(req.query.kind || ''), id: String(req.query.id || ''), to: String(req.query.to || '') })));
router.get('/contact/draft', wrap((req) => CONTACT.draftFor(req.user, String(req.query.kind || ''), String(req.query.id || ''))));
router.post('/contact/send', require('../channels/rateLimit').limiter(), wrap((req) => CONTACT.send(req.user, req.body || {})));
router.post('/contact/call', require('../channels/rateLimit').limiter(), wrap((req) => CONTACT.call(req.user, req.body || {})));
router.post('/contact/opened', wrap((req) => CONTACT.opened(req.user, req.body || {})));
router.get('/overview', wrap((req) => X.overview(req.user, { period: String(req.query.period || ''), mine: String(req.query.mine || '') === '1' })));
router.get('/activities', wrap((req) => X.activities(req.user, req.query || {})));
router.get('/reports', wrap((req) => X.reports(req.user, { month: String(req.query.month || '') })));
router.put('/targets', wrap((req) => X.setTarget(req.user, req.body || {})));
router.put('/settings', wrap((req) => X.saveSettings(req.user, req.body || {})));
router.get('/people', wrap((req) => X.people(req.user, String(req.query.q || ''))));
router.post('/leads/bulk', wrap((req) => X.bulkLeads(req.user, req.body || {})));
const rawUpload = express.raw({ type: () => true, limit: '8mb' }); // the Excel / CSV file itself (the JSON parser stops at 100 kb)
router.post('/leads/import', rawUpload, wrap((req) => X.importLeads(req.user, Buffer.isBuffer(req.body) ? req.body : null, {
  fileName: String(req.query.name || ''), ownerId: String(req.query.ownerId || ''), source: String(req.query.source || ''), dryRun: String(req.query.dryRun || '') === '1',
  map: (() => { try { return req.query.map ? JSON.parse(String(req.query.map)) : null; } catch { return null; } })(),
})));
router.get('/export/:kind', async (req, res, next) => {
  try {
    const out = await X.exportCsv(req.user, req.params.kind, req.query || {});
    if (!out.csv) return send(res, out);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${out.name}"`);
    return res.send(out.csv);
  } catch (e) { return next(e); }
});
router.get('/deals/:id/proposals', wrap((req) => X.proposalDefaults(req.user, req.params.id)));
router.post('/deals/:id/proposals', wrap((req) => X.createProposal(req.user, req.params.id, req.body || {})));
router.get('/proposals/:id/pdf', async (req, res, next) => {
  try {
    const out = await X.proposalPdf(req.user, req.params.id);
    if (!out.pdf) return send(res, out);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${out.name}"`);
    return res.send(out.pdf);
  } catch (e) { return next(e); }
});
router.post('/proposals/:id/send', wrap((req) => X.sendProposal(req.user, req.params.id, req.body || {}, req)));
router.post('/proposals/:id/status', wrap((req) => X.decideProposal(req.user, req.params.id, req.body || {})));
router.post('/leads/:id/convert', wrap((req) => CRM.convertLead(req.user, req.params.id, req.body || {})));
router.post('/deals/:id/stage', wrap((req) => CRM.moveDeal(req.user, req.params.id, req.body || {})));
// Approve / reject a deal's over-limit discount (Sales manager / Admin) — founder 2026-11-13
router.post('/deals/:id/approval', wrap((req) => CRM.decideDeal(req.user, req.params.id, req.body || {})));
// The CRM's own invoices (Won -> invoice; self-contained, never the ATS Accounts invoices) — founder 2026-11-13
router.get('/invoices', wrap((req) => CRM.invoices(req.user, req.query || {})));
router.post('/invoices/backfill', wrap((req) => CRM.backfillInvoices(req.user))); // before /invoices/:id
router.get('/invoices/:id', wrap((req) => CRM.invoiceDetail(req.user, req.params.id)));
router.post('/invoices/:id/status', wrap((req) => CRM.setInvoiceStatus(req.user, req.params.id, req.body || {})));
router.post('/invoices/:id/payments', wrap((req) => CRM.addPayment(req.user, req.params.id, req.body || {}))); // the payment log
router.get('/invoices/:id/email-draft', wrap((req) => X.emailInvoiceDraft(req.user, req.params.id))); // the invoice by email: the starting words + the customer's address
router.post('/invoices/:id/email', wrap((req) => X.emailInvoice(req.user, req.params.id, req.body || {}))); // sends it with the PDF attached
router.post('/invoices/:id/share', wrap((req) => X.shareInvoice(req.user, req.params.id, req))); // WhatsApp click-to-chat: a signed PDF link + the message
router.delete('/invoices/:id/payments/:pid', wrap((req) => CRM.deletePayment(req.user, req.params.id, req.params.pid)));
router.get('/invoices/:id/pdf', async (req, res, next) => {
  try {
    const out = await X.invoicePdf(req.user, req.params.id);
    if (!out.pdf) return send(res, out);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${out.name}"`);
    return res.send(out.pdf);
  } catch (e) { return next(e); }
});
router.post('/deals/:id/invoice', wrap((req) => CRM.invoiceForDeal(req.user, req.params.id)));
// THE MONEY GAPS (2026-11-26, crm/moneyMore.js): payment receipts, credit / debit notes, repeating invoices, commission, SLA hours; sales sequences (crm/sequences.js)
const pdfOut = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req);
    if (!out.pdf) return send(res, out);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${out.name}"`);
    return res.send(out.pdf);
  } catch (e) { return next(e); }
};
router.get('/invoices/:id/payments/:pid/receipt', pdfOut((req) => MM.receiptPdf(req.user, req.params.id, req.params.pid)));
router.post('/invoices/:id/payments/:pid/receipt/share', wrap((req) => MM.shareReceipt(req.user, req.params.id, req.params.pid, req)));
router.get('/invoices/:id/payments/:pid/receipt/email-draft', wrap((req) => MM.receiptMailDraft(req.user, req.params.id, req.params.pid)));
router.post('/invoices/:id/payments/:pid/receipt/email', wrap((req) => MM.emailReceipt(req.user, req.params.id, req.params.pid, req.body || {})));
router.get('/invoices/:id/notes', wrap((req) => MM.notesOf(req.user, req.params.id)));
router.post('/invoices/:id/notes', wrap((req) => MM.addNote(req.user, req.params.id, req.body || {})));
router.post('/invoices/:id/notes/:nid/cancel', wrap((req) => MM.cancelNote(req.user, req.params.id, req.params.nid)));
router.get('/invoices/:id/notes/:nid/pdf', pdfOut((req) => MM.notePdf(req.user, req.params.id, req.params.nid)));
router.get('/invoices/:id/repeat', wrap((req) => MM.repeatOf(req.user, req.params.id)));
router.put('/invoices/:id/repeat', wrap((req) => MM.setRepeat(req.user, req.params.id, req.body || {})));
router.post('/invoices/:id/repeat/next', wrap((req) => MM.makeNextNow(req.user, req.params.id)));
router.get('/money-settings', wrap((req) => MM.getSettings(req.user)));
router.put('/money-settings', wrap((req) => MM.saveSettings(req.user, req.body || {})));
router.get('/commission', wrap((req) => MM.statement(req.user, req.query || {})));
router.get('/commission/lines', wrap((req) => MM.statementLines(req.user, req.query || {})));
router.post('/commission/approve', wrap((req) => MM.approve(req.user, req.body || {})));
router.post('/commission/undo', wrap((req) => MM.undoApprove(req.user, req.body || {})));
router.post('/commission/paid', wrap((req) => MM.markPaid(req.user, req.body || {})));
router.get('/sequences', wrap((req) => SEQ.list(req.user)));
router.post('/sequences', wrap((req) => SEQ.save(req.user, null, req.body || {})));
router.put('/sequences/:id', wrap((req) => SEQ.save(req.user, req.params.id, req.body || {})));
router.get('/leads/:id/sequences', wrap((req) => SEQ.forLead(req.user, req.params.id)));
router.post('/leads/:id/sequences', wrap((req) => SEQ.enrol(req.user, req.params.id, req.body || {})));
router.post('/leads/:id/sequences/stop', wrap((req) => SEQ.stop(req.user, req.params.id)));
// the money path, slice 2 (crm/money.js): a Draft invoice's lines / notes / due date (read-only once Sent), and files kept on a deal (the quotation)
router.put('/invoices/:id', wrap((req) => MONEY.editDraft(req.user, req.params.id, req.body || {})));
router.get('/deals/:id/files', wrap((req) => MONEY.dealFiles(req.user, req.params.id)));
router.post('/deals/:id/files', wrap((req) => MONEY.uploadDealFile(req.user, req.params.id, req))); // multipart: file (+ kind), at most 10 MB
router.delete('/deal-files/:fid', wrap((req) => MONEY.deleteDealFile(req.user, req.params.fid)));
router.get('/deal-files/:fid', async (req, res, next) => {
  try {
    const out = await MONEY.dealFileDownload(req.user, req.params.fid);
    if (!out.path) return send(res, out);
    res.set('Content-Type', out.mime);
    res.set('Content-Disposition', `attachment; filename="${String(out.name).replace(/"/g, '')}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.sendFile(out.path);
  } catch (e) { return next(e); }
});

// CRM wave C: custom fields, layouts, rules, record types, tags, files, team, merge, bulk, bin, consent, data requests, DND, lead routing / capture (routes/crmPlusC.js, /crm/plusc)
router.use(PLUSC.router);

router.get('/:kind(leads|accounts|contacts|deals)', wrap(async (req) => ({ status: 200, body: { rows: await CRM.list(req.user, kindOf(req), req.query || {}) } })));
router.post('/:kind(leads|accounts|contacts|deals)', wrap((req) => CRM.create(req.user, kindOf(req), req.body || {})));
router.get('/:kind(leads|accounts|contacts|deals)/:id', wrap((req) => CRM.detail(req.user, kindOf(req), req.params.id)));
router.put('/:kind(leads|accounts|contacts|deals)/:id', wrap((req) => CRM.edit(req.user, kindOf(req), req.params.id, req.body || {})));
router.delete('/:kind(lead|account|contact|deal|activity|task)/:id', wrap((req) => CRM.remove(req.user, req.params.kind, req.params.id)));

// Campaigns that were sending when the server restarted carry on (30 s after start).
if (!process.env.TEST_MODE) setTimeout(() => CMP.resume().catch(() => {}), 30000).unref();

// Follow-up reminders for everybody, once an hour between 9 am and 8 pm India time (a bell notice + one email a day per owner).
if (!process.env.TEST_MODE && process.env.NODE_ENV !== 'test') {
  setInterval(() => {
    const h = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCHours();
    if (h >= 9 && h < 20) {
      CRM.remind().catch((e) => console.error('[crm] reminders:', e.message)); // eslint-disable-line no-console
      // a follow-up that went a day overdue is told to the Sales managers, once (crm/sales.js escalateOverdue)
      SALES.escalateOverdue().catch((e) => console.error('[crm] overdue alert:', e.message)); // eslint-disable-line no-console
    }
    // 10:00 India time: invoices past their due date with money owed -> one bell to the owner and the Sales managers (every 3 days at most, crm/money.js)
    if (h === 10) MONEY.escalateOverdueInvoices().catch((e) => console.error('[crm] overdue invoices:', e.message)); // eslint-disable-line no-console
    // 07:00 India time: repeating invoices whose date has come get their Draft - only while "Repeating invoices" is on (crm/moneyMore.js)
    if (h === 7) MM.repeatTick().catch((e) => console.error('[crm] repeat invoices:', e.message)); // eslint-disable-line no-console
  }, 60 * 60 * 1000).unref();
  // the timed reminders: every minute, each sent once (crm/sales.js)
  setInterval(() => { SALES.runDue().catch((e) => console.error('[crm] timed reminders:', e.message)); }, 60 * 1000).unref(); // eslint-disable-line no-console
  // the automatic follow-through: does nothing until it is turned on (crm/autopilot.js)
  setInterval(() => { AUTO.tick().catch((e) => console.error('[crm] autopilot:', e.message)); }, 60 * 1000).unref(); // eslint-disable-line no-console
  // sales sequences a person put a lead on: every minute, each step once, never in quiet hours (crm/sequences.js)
  setInterval(() => { SEQ.tick().catch((e) => console.error('[crm] sequences:', e.message)); }, 60 * 1000).unref(); // eslint-disable-line no-console
  // a server that was down at 07:00 still makes the day's repeating invoices
  setTimeout(() => { MM.repeatTick().catch(() => {}); }, 3 * 60 * 1000).unref();
  // nothing else reads the mailbox by itself: mail replies have to be seen for a sequence to stop (only while it is on)
  setInterval(() => { AUTO.checkMailbox().catch((e) => console.error('[crm] mailbox:', e.message)); }, 5 * 60 * 1000).unref(); // eslint-disable-line no-console
}

module.exports = router;

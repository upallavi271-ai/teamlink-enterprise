// ---------------------------------------------------------------------------
// /api/webhooks/* — the providers CALL US here (public, no login — each one
// proves itself):
//
//   WhatsApp (Meta Cloud API)   /api/webhooks/whatsapp
//     GET   Meta's one-time check: hub.mode=subscribe, hub.verify_token (must
//           equal "Webhook verify token" on the WhatsApp card), hub.challenge
//           -> we answer the challenge text.
//     POST  X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body with the
//           app secret>. Wrong or missing signature -> 403, nothing stored.
//           field "messages": value.statuses[] (sent / delivered / read /
//           failed + errors[]) and value.messages[] (replies).
//
//   SMS delivery reports        /api/webhooks/sms/:provider?key=<secret>
//   Cloud telephony (calls)     /api/webhooks/call/:provider?key=<secret>
//     (added below; each checks its own shared key)
//
// The raw body is kept for the signature check, so this router brings its own
// JSON parser and is mounted BEFORE the global one (index.js).
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const express = require('express');
const delivery = require('../utils/messageDelivery');

const router = express.Router();
const keep = (req, _res, buf) => { req.rawBody = buf; };
router.use(express.json({ limit: '1mb', verify: keep }));
router.use(express.urlencoded({ extended: false, limit: '1mb', verify: keep }));

const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

// ---- WhatsApp -----------------------------------------------------------------
// MANY NUMBERS (utils/waNumbers.js). While no number is added to the list this is exactly the old single-number webhook. With a list:
//   GET   the verify token of ANY switched-on number (or the shared one) answers Meta's one-time check
//   POST  every change names its number (value.metadata.phone_number_id): the signature is checked with THAT number's app secret (its own, else the
//         shared one) and its messages / reports are routed to THAT number only. An id nobody added is kept as an "unknown number" event and never routed.
router.get('/whatsapp', async (req, res) => {
  const wa = require('../utils/whatsappCloud'); // eslint-disable-line global-require
  const cfg = await wa.legacyConfig().catch(() => null);
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (cfg && cfg.verifyToken && mode === 'subscribe' && safeEq(token, cfg.verifyToken)) return res.status(200).type('text/plain').send(String(challenge || ''));
  if (mode === 'subscribe' && token) {
    try {
      const WN = require('../utils/waNumbers'); // eslint-disable-line global-require
      if (await WN.hasNumbers()) {
        for (const t of await WN.verifyTokens()) { // eslint-disable-line no-restricted-syntax
          if (safeEq(token, t)) return res.status(200).type('text/plain').send(String(challenge || ''));
        }
      }
    } catch { /* the shared token above already had its chance */ }
  }
  return res.status(403).type('text/plain').send('Forbidden');
});

// ctx (only with a list of numbers): { valid: Set of number ids whose app secret signed this call, anyValid }
async function handleWhatsApp(body, ctx) {
  let statuses = 0; let replies = 0; let unknown = 0; let rejected = 0; let mismatched = 0;
  const WN = ctx ? require('../utils/waNumbers') : null; // eslint-disable-line global-require
  const entries = Array.isArray(body && body.entry) ? body.entry : [];
  for (const entry of entries) {
    for (const change of (Array.isArray(entry.changes) ? entry.changes : [])) {
      const v = change && change.value;
      if (!v || change.field !== 'messages') continue; // eslint-disable-line no-continue
      let numberId = null;
      if (ctx) {
        const phoneId = v.metadata && v.metadata.phone_number_id ? String(v.metadata.phone_number_id) : '';
        const row = phoneId ? await WN.rowByPhoneId(phoneId) : null; // eslint-disable-line no-await-in-loop
        if (!row) {
          for (const st of (Array.isArray(v.statuses) ? v.statuses : [])) { unknown += 1; await WN.noteUnknown({ phoneNumberId: phoneId || 'missing', display: v.metadata && v.metadata.display_phone_number, kind: 'status', ref: `${st.id}:${st.status}` }); } // eslint-disable-line no-await-in-loop
          for (const m of (Array.isArray(v.messages) ? v.messages : [])) { unknown += 1; await WN.noteUnknown({ phoneNumberId: phoneId || 'missing', display: v.metadata && v.metadata.display_phone_number, kind: 'message', ref: m.id }); } // eslint-disable-line no-await-in-loop
          continue; // eslint-disable-line no-continue
        }
        if (!ctx.valid.has(row.id)) { rejected += (Array.isArray(v.statuses) ? v.statuses.length : 0) + (Array.isArray(v.messages) ? v.messages.length : 0); continue; } // eslint-disable-line no-continue
        numberId = row.id;
        await delivery.markSeen(`whatsapp.${row.id}`); // eslint-disable-line no-await-in-loop
      }
      for (const st of (Array.isArray(v.statuses) ? v.statuses : [])) {
        const err = Array.isArray(st.errors) && st.errors[0] ? st.errors[0] : null;
        // one short line per delivery report (who it was for: last 4 digits only), so "sent but never received" can be read from the log: status, Meta's error code and title
        console.log(`[wa-status] ${st.status} to ...${String(st.recipient_id || '').slice(-4)} ref ...${String(st.id || '').slice(-8)}${st.conversation && st.conversation.origin ? ` origin ${st.conversation.origin.type}` : ''}${st.pricing ? ` category ${st.pricing.category}` : ''}${err ? ` ERROR ${err.code} ${err.title || err.message || ''}` : ''}`); // eslint-disable-line no-console
        // eslint-disable-next-line no-await-in-loop
        const out = await delivery.applyStatus({
          channel: 'WhatsApp', providerRef: st.id, status: st.status, at: st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date(),
          error: err ? `${err.title || err.message || 'Failed'}${err.code ? ` (${err.code})` : ''}${err.error_data && err.error_data.details ? ` — ${err.error_data.details}` : ''}` : null,
          ...(numberId ? { numberId } : {}),
        });
        if (out.matched) statuses += 1;
        if (out.mismatch) mismatched += 1;
      }
      const names = {};
      (Array.isArray(v.contacts) ? v.contacts : []).forEach((c) => { names[c.wa_id] = c.profile && c.profile.name; });
      for (const m of (Array.isArray(v.messages) ? v.messages : [])) {
        let text = '';
        if (m.type === 'text') text = m.text && m.text.body;
        else if (m.type === 'button') text = m.button && (m.button.text || m.button.payload);
        else if (m.type === 'interactive') text = m.interactive && ((m.interactive.button_reply && m.interactive.button_reply.title) || (m.interactive.list_reply && m.interactive.list_reply.title));
        else text = `[${m.type || 'message'}]`;
        // a submitted WhatsApp Flow (interactive / nfm_reply): the chat shows "[Registration form submitted]"; the answers go to omniwa/candidateFlow.js below
        const flow = m.type === 'interactive' && m.interactive && m.interactive.type === 'nfm_reply' && m.interactive.nfm_reply ? m.interactive.nfm_reply : null;
        if (flow) text = require('../omniwa/candidateFlow').chatWords(flow); // eslint-disable-line global-require
        // a picture / file / voice note (utils/waChats.js keeps the bytes): the words are the caption, or [Photo] / [Document: name] / [Voice note]
        let media = null;
        if (['image', 'document', 'audio', 'video', 'sticker'].includes(m.type) && m[m.type] && m[m.type].id) {
          const mm = m[m.type];
          media = { id: String(mm.id), type: m.type, mime: mm.mime_type, filename: mm.filename, caption: mm.caption, voice: !!mm.voice, _testBytes: mm._testBytes };
          text = require('../utils/waChats').mediaWords(media); // eslint-disable-line global-require
        }
        const at = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
        // eslint-disable-next-line no-await-in-loop
        const inOut = await delivery.applyInbound({ channel: 'WhatsApp', from: m.from, text: text || '', id: m.id, at, name: names[m.from], ...(media ? { media } : {}), ...(numberId ? { numberId } : {}), ...(flow ? { flow: true } : {}) });
        replies += 1;
        if (flow) {
          try {
            // eslint-disable-next-line no-await-in-loop, global-require
            await require('../omniwa/candidateFlow').onSubmission({ from: m.from, id: m.id, at, name: names[m.from], nfm: flow, numberId, phoneNumberId: v.metadata && v.metadata.phone_number_id ? String(v.metadata.phone_number_id) : null, out: inOut });
          } catch (e) { console.error('[webhook] whatsapp flow:', e && e.message); } // eslint-disable-line no-console
        }
        // AI Marketing (2026-11-21): the client's Approve / Reject tap, the reason that follows it, or the reply that releases a held video (after the inbound is stored, so the 24 hours are open)
        try {
          const buttonId = m.type === 'interactive' ? (m.interactive && m.interactive.button_reply && m.interactive.button_reply.id) : (m.type === 'button' ? (m.button && m.button.payload) : '');
          if (buttonId || (m.type === 'text' && text)) await require('../marketing/approvalSend').onInbound({ from: m.from, text: m.type === 'text' ? text : '', buttonId, numberId }); // eslint-disable-line global-require, no-await-in-loop
        } catch (e) { console.error('[webhook] ai marketing answer:', e && e.message); } // eslint-disable-line no-console
      }
    }
  }
  return ctx ? { statuses, replies, unknown, rejected, mismatched } : { statuses, replies };
}

// META WANTS A QUICK 200 (live log 2026-11-17: 93,892 webhook calls in 3 hours, 19,605 cut off by Meta while we were still
// writing - "499" - plus ~2,300 errors; every one of those Meta sends AGAIN, so a slow answer multiplied the load). The work
// (seen counter, statuses, replies) runs in a small line - at most 4 at a time, so a burst cannot pile up database writes - and
// the answer waits for it at most 2.5 s: done by then -> the usual counts; else 200 { queued: true } and it finishes behind.
// (tests wait for the work itself, so they still prove what was stored; the live server answers Meta within 2.5 s)
const WA_MAX = 4; const WA_WAIT_MS = process.env.TEST_MODE === '1' || process.env.TEAMLINK_SANDBOX === '1' ? 120000 : 2500;
// TWO LINES (founder 2026-12-16, "replies are very slow"): a campaign brings thousands of delivered / read updates in minutes, and a candidate's own
// message waited behind all of them (up to 90 s). A call with a message in it has its own line; a call with only updates is answered to Meta at once,
// so Meta does not hold the messages back behind slow answers.
function lane(max) {
  let running = 0; const line = [];
  return (job) => new Promise((resolve, reject) => {
    const go = () => { running += 1; Promise.resolve().then(job).then(resolve, reject).finally(() => { running -= 1; const nx = line.shift(); if (nx) nx(); }); };
    if (running < max) go(); else line.push(go);
  });
}
const waMessages = lane(WA_MAX); const waUpdates = lane(WA_MAX);
const hasMessage = (body) => (Array.isArray(body && body.entry) ? body.entry : []).some((e) => (Array.isArray(e && e.changes) ? e.changes : []).some((c) => !!(c && c.value && Array.isArray(c.value.messages) && c.value.messages.length)));
const WA_UPDATE_WAIT_MS = WA_WAIT_MS > 2500 ? WA_WAIT_MS : 50;
async function ackWithin(job, body) {
  const message = hasMessage(body);
  const work = (message ? waMessages : waUpdates)(job);
  work.catch((e) => console.error('[webhook] whatsapp (behind):', e && e.message)); // eslint-disable-line no-console
  const late = new Promise((r) => { const t = setTimeout(() => r(null), message ? WA_WAIT_MS : WA_UPDATE_WAIT_MS); if (t.unref) t.unref(); });
  const out = await Promise.race([work.catch(() => ({})), late]);
  return out || { queued: true };
}

router.post('/whatsapp', async (req, res) => {
  try {
    const WN = require('../utils/waNumbers'); // eslint-disable-line global-require
    const listed = await WN.hasNumbers().catch(() => false);
    if (!listed) {
      const cfg = await require('../utils/whatsappCloud').whatsappConfig().catch(() => null); // eslint-disable-line global-require
      if (!cfg || !cfg.appSecret) return res.status(403).json({ error: 'WhatsApp webhook is not set up (no app secret saved).' });
      const sent = String(req.get('x-hub-signature-256') || '').replace(/^sha256=/i, '');
      const want = crypto.createHmac('sha256', cfg.appSecret).update(req.rawBody || Buffer.from('')).digest('hex');
      if (!safeEq(sent, want)) return res.status(403).json({ error: 'Bad signature' });
      require('../utils/greenStartWaForward').forwardSoon(req.rawBody, req.get('x-hub-signature-256')); // eslint-disable-line global-require
      const body0 = req.body;
      const out = await ackWithin(async () => { await delivery.markSeen('whatsapp'); return handleWhatsApp(body0); }, body0);
      // Meta wants a quick 200; anything else makes it retry.
      return res.status(200).json({ ok: true, ...out });
    }
    // --- a list of numbers: the call names the number(s) it is for ---
    const sent = String(req.get('x-hub-signature-256') || '').replace(/^sha256=/i, '');
    const raw = req.rawBody || Buffer.from('');
    const sigOf = (secret) => crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const phoneIds = new Set();
    (Array.isArray(req.body && req.body.entry) ? req.body.entry : []).forEach((e) => (Array.isArray(e.changes) ? e.changes : []).forEach((c) => {
      const id = c && c.value && c.value.metadata && c.value.metadata.phone_number_id; if (id) phoneIds.add(String(id));
    }));
    const all = await WN.allAppSecrets();
    if (!all.length) return res.status(403).json({ error: 'WhatsApp webhook is not set up (no app secret saved).' });
    // ONE COMPANY, SEVERAL META APPS (founder 2026-11-14: "use that same app secret for the Nonit webhook"; replies on the BDE / Nonit number
    // were refused as "Bad signature" because the number's own / shared secret is for another Meta app than the one now sending its calls).
    // A number is checked with its own secret, else the shared one, as before; if that does not sign the call, ANY other app secret saved in
    // TeamLink may sign it. Only the holder of one of the company's own app secrets (Meta, for that app) can make that signature, so a call
    // that passes is genuine; it is still routed by the phone_number_id it names, to that number only.
    const signedByKnownApp = all.some((sec) => safeEq(sent, sigOf(sec)));
    const valid = new Set(); let knownReferenced = 0;
    for (const id of phoneIds) { // eslint-disable-line no-restricted-syntax
      const row = await WN.rowByPhoneId(id); // eslint-disable-line no-await-in-loop
      if (!row) continue; // eslint-disable-line no-continue
      knownReferenced += 1;
      const secret = await WN.appSecretOf(row); // eslint-disable-line no-await-in-loop
      if ((secret && safeEq(sent, sigOf(secret))) || signedByKnownApp) valid.add(row.id);
    }
    let anyValid = valid.size > 0;
    if (!anyValid && knownReferenced === 0) anyValid = signedByKnownApp;
    if (!anyValid) {
      // WHY it was refused, without showing any secret: which numbers the call was for and whether ANY saved app secret signs it
      // (founder 2026-11-14: NonIt and BDE replies never arrived - those numbers belong to another Meta app than the one the saved secret is for).
      try {
        const tags = all.filter((sec) => safeEq(sent, sigOf(sec))).map((sec) => WN.tagOf(sec));
        console.warn(`[wa-sig] refused: numbers ...${[...phoneIds].map((p) => p.slice(-6)).join(', ...')}; saved secret that signs it: ${tags.length ? tags.join(',') : 'none'}`); // eslint-disable-line no-console
      } catch { /* a log line only */ }
      return res.status(403).json({ error: 'Bad signature' });
    }
    // the same call to Omni-Channel's own webhook on this server, so replies show in its Channels > WhatsApp (utils/greenStartWaForward.js)
    require('../utils/greenStartWaForward').forwardSoon(raw, req.get('x-hub-signature-256')); // eslint-disable-line global-require
    const body1 = req.body;
    const out = await ackWithin(async () => { await delivery.markSeen('whatsapp'); return handleWhatsApp(body1, { valid, anyValid }); }, body1);
    return res.status(200).json({ ok: true, ...out });
  } catch (err) {
    console.error('[webhook] whatsapp:', err && err.message); // eslint-disable-line no-console
    return res.status(200).json({ ok: true }); // never make Meta retry a bug of ours forever
  }
});

// ---- SMS delivery reports ------------------------------------------------------------
//   /api/webhooks/sms/msg91?key=<Delivery-report webhook secret>      JSON, one POST per recipient
//        { requestId, telNum, status: "1" delivered | "2" failed | "0" sent …, event, failureReason }
//   /api/webhooks/sms/fast2sms?key=<secret>                           POST/GET/PUT, JSON or form
//        { request_id, mobile, status: delivered | failed …, failure_reason, description }
//   /api/webhooks/sms/smsgw?key=<secret>                              SMS Push Platform (web.smsgw.in): GET/POST, JSON or form. The provider's
//        report format is not documented here, so the usual names are read (msgid | messageid | requestid | id; status | dlrstatus; errorcode |
//        errordesc | reason). A report whose id or status cannot be read changes nothing.
//   /api/webhooks/sms/twilio                                          form, signed (X-Twilio-Signature)
//        { MessageSid, MessageStatus: queued | sent | delivered | undelivered | failed, ErrorCode }
// Sources: docs.msg91.com / msg91.com/help/webhook-new, docs.fast2sms.com/reference/sms-webhook.md,
// twilio.com/docs/messaging/api/message-resource (checked 2026-10-09). The id each provider returns when
// a message is accepted (MSG91 requestId, Fast2SMS request_id, Twilio Sid) is the key; every send here is
// one message per call, so the id is per message.
const MSG91_FAILED = new Set(['2', '9', '16', '17', '20', '25']);
function msg91Status(it) {
  const ev = String(it.event || it.eventName || '').toLowerCase();
  if (/deliver/.test(ev)) return 'delivered';
  if (/fail|reject|block|ndnc/.test(ev)) return 'failed';
  const code = String(it.status == null ? '' : it.status);
  if (code === '1') return 'delivered';
  if (MSG91_FAILED.has(code)) return 'failed';
  if (code === '0') return 'sent';
  return '';
}

function twilioSignatureOk(req, token) {
  const base = process.env.APP_BASE_URL ? String(process.env.APP_BASE_URL).replace(/\/+$/, '') : `${req.protocol}://${req.get('host')}`;
  const url = `${base}${req.requestedUrl || req.originalUrl}`;
  const params = req.body && typeof req.body === 'object' ? req.body : {};
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  const want = crypto.createHmac('sha1', token).update(data).digest('base64');
  return safeEq(req.get('x-twilio-signature'), want);
}

// A simple limit on the SMS Push Platform report address (the provider has no signature: the secret key in the address is the check)
const SMSGW_HITS = new Map();
function smsgwRateOk(ip) {
  const now = Date.now(); const k = String(ip || '-');
  const h = (SMSGW_HITS.get(k) || []).filter((t) => now - t < 60000);
  h.push(now); SMSGW_HITS.set(k, h);
  if (SMSGW_HITS.size > 5000) SMSGW_HITS.clear();
  return h.length <= 600;
}

router.all('/sms/:provider', async (req, res) => {
  try {
    const provider = String(req.params.provider || '').toLowerCase();
    if (!['msg91', 'fast2sms', 'twilio', 'smsgw'].includes(provider)) return res.status(404).json({ error: 'Unknown provider' });
    const cfg = await require('../utils/smsGateway').smsConfig().catch(() => null); // eslint-disable-line global-require
    if (!cfg) return res.status(403).json({ error: 'SMS is not set up' });
    if (provider === 'twilio') {
      if (!cfg.key || !twilioSignatureOk(req, cfg.key)) return res.status(403).json({ error: 'Bad signature' });
    } else if (!cfg.dlrSecret || !safeEq(req.query.key, cfg.dlrSecret)) {
      return res.status(403).json({ error: 'Bad key' });
    }
    await delivery.markSeen('sms');
    const raw = req.method === 'GET' ? req.query : req.body;
    const items = (Array.isArray(raw) ? raw : [raw]).filter((x) => x && typeof x === 'object');
    let matched = 0;
    if (provider === 'smsgw') {
      // SMS Push Platform (founder's DLR prompt 2026-10-27): message_id, dlrstatus, msisdn, sender_id, submittime, delvtime, dlrcode -
      // read, checked and applied by utils/smsPushDlrReport.js (idempotent; a report for another number is not applied). At most 200
      // reports per call; the provider gets 200 OK whatever happens (a 4xx / 5xx only makes it retry the same report).
      if (!smsgwRateOk(req.ip)) return res.status(429).json({ error: 'Too many delivery reports from this address; try again in a minute.' });
      const DR = require('../utils/smsPushDlrReport'); // eslint-disable-line global-require
      const tally = {};
      for (const it of items.slice(0, 200)) {
        // eslint-disable-next-line no-await-in-loop
        const out = await DR.applyReport(DR.parseReport(it), 'push');
        matched += out.matched || 0;
        tally[out.outcome] = (tally[out.outcome] || 0) + 1;
      }
      return res.status(200).json({ ok: true, matched, outcomes: tally });
    }
    for (const it0 of items) {
      let ref; let status; let error = null; let at = null;
      // SMS Push Platform: names are matched without caring about capitals
      const it = provider === 'smsgw' ? Object.fromEntries(Object.entries(it0).map(([k, v]) => [String(k).toLowerCase(), v])) : it0;
      if (provider === 'smsgw') {
        ref = it.msgid || it.messageid || it.message_id || it.requestid || it.request_id || it.mid || it.jobid || it.id;
        status = String(it.status || it.dlrstatus || it.deliverystatus || it.dlr || it.state || '').toLowerCase();
        error = it.errordesc || it.reason || it.errorcode || it.err || null;
        at = it.deliverytime || it.donetime || it.timestamp || null;
      } else if (provider === 'msg91') {
        ref = it.requestId || it.request_id; status = msg91Status(it); error = it.failureReason || null; at = it.deliveryTime || it.ts || null;
      } else if (provider === 'fast2sms') {
        ref = it.request_id; status = String(it.status || '').toLowerCase(); error = it.failure_reason || (status === 'failed' ? it.description : null) || null; at = it.delivery_timestamp || null;
      } else {
        ref = it.MessageSid || it.SmsSid; status = String(it.MessageStatus || it.SmsStatus || '').toLowerCase(); error = it.ErrorCode ? `Twilio error ${it.ErrorCode}` : null;
      }
      // eslint-disable-next-line no-await-in-loop
      const out = await delivery.applyStatus({ channel: 'SMS', providerRef: ref, status, at: at && !Number.isNaN(new Date(at).getTime()) ? new Date(at) : new Date(), error });
      matched += out.matched || 0;
    }
    return res.status(200).json({ ok: true, matched });
  } catch (err) {
    console.error('[webhook] sms:', err && err.message); // eslint-disable-line no-console
    return res.status(200).json({ ok: true });
  }
});

// ---- SMS REPLIES (the person texts back) ------------------------------------------------------------
// /api/webhooks/sms-inbound/:provider?key=<same secret as the delivery reports>   (Twilio: signed, no key)
//   twilio:    form { From, Body, MessageSid }
//   msg91 / fast2sms / anything else that forwards replies: JSON or form with a sender number
//              (mobile | from | sender | msisdn | telNum | number) and the words (message | text | body | content | Body).
// The reply lands in the person's conversation (Inbox) and opens the unread count; STOP is honoured.
router.all('/sms-inbound/:provider', async (req, res) => {
  try {
    const provider = String(req.params.provider || '').toLowerCase();
    if (!['msg91', 'fast2sms', 'twilio', 'smsgw', 'other'].includes(provider)) return res.status(404).json({ error: 'Unknown provider' });
    const cfg = await require('../utils/smsGateway').smsConfig().catch(() => null); // eslint-disable-line global-require
    if (!cfg) return res.status(403).json({ error: 'SMS is not set up' });
    if (provider === 'twilio') {
      if (!cfg.key || !twilioSignatureOk(req, cfg.key)) return res.status(403).json({ error: 'Bad signature' });
    } else if (!cfg.dlrSecret || !safeEq(req.query.key, cfg.dlrSecret)) {
      return res.status(403).json({ error: 'Bad key' });
    }
    await delivery.markSeen('sms-inbound');
    const raw = req.method === 'GET' ? req.query : req.body;
    const items = (Array.isArray(raw) ? raw : [raw]).filter((x) => x && typeof x === 'object');
    let stored = 0;
    for (const it of items) {
      const pick = (...keys) => { for (const k of keys) { if (it[k] != null && it[k] !== '') return String(it[k]); } return ''; };
      const from = pick('From', 'from', 'mobile', 'sender', 'msisdn', 'telNum', 'number', 'customerNumber');
      const text = pick('Body', 'body', 'message', 'text', 'content', 'Message');
      if (!from) continue; // eslint-disable-line no-continue
      // eslint-disable-next-line no-await-in-loop
      const out = await delivery.applyInbound({ channel: 'SMS', from, text, id: pick('MessageSid', 'SmsSid', 'id', 'requestId', 'request_id') || null, at: new Date() });
      if (out.stored) stored += 1;
    }
    return res.status(200).json({ ok: true, stored });
  } catch (err) {
    console.error('[webhook] sms-inbound:', err && err.message); // eslint-disable-line no-console
    return res.status(200).json({ ok: true });
  }
});

// ---- Android phone as SMS gateway (channels/androidWebhook.js) ---------------------------------
// POST /api/webhooks/sms-android   signed (X-Signature + X-Timestamp) or ?key=<shared word>
router.post('/sms-android', async (req, res) => {
  try {
    const out = await require('../channels/androidWebhook').handle(req); // eslint-disable-line global-require
    return res.status(out.status).json(out.body);
  } catch (err) {
    console.error('[webhook] sms-android:', err && err.message); // eslint-disable-line no-console
    return res.status(200).json({ ok: true }); // never make the phone retry a bug of ours for two days
  }
});

// ---- Call results (Exotel) -----------------------------------------------------------
// POST /api/webhooks/call/exotel?key=<Call-result webhook secret>   JSON (we ask for it) or form
//   { CallSid, Status: completed | failed | busy | no-answer, ConversationDuration, RecordingUrl, CustomField }
router.post('/call/exotel', async (req, res) => {
  try {
    const gw = require('../utils/callGateway'); // eslint-disable-line global-require
    const cfg = await gw.callConfig().catch(() => null);
    if (!cfg || !cfg.secret || !safeEq(req.query.key, cfg.secret)) return res.status(403).json({ error: 'Bad key' });
    await delivery.markSeen('call');
    const r = gw.readCallback(req.body);
    const out = await delivery.applyCall({ callSid: r.callSid, status: r.status, seconds: r.seconds, recordingUrl: r.recordingUrl, ref: r.ref, answeredBy: r.answeredBy });
    return res.status(200).json({ ok: true, matched: out.matched });
  } catch (err) {
    console.error('[webhook] call:', err && err.message); // eslint-disable-line no-console
    return res.status(200).json({ ok: true });
  }
});

module.exports = router;
module.exports.handleWhatsApp = handleWhatsApp;

// ---------------------------------------------------------------------------
// WHATSAPP FLOW "TeamLink Candidate Registration" -> the ATS Candidates list (founder 2026-12-07). No new table, no new screen.
//
//   Meta posts the submitted Flow to /api/webhooks/whatsapp as a message of type interactive / nfm_reply (routes/webhooks.js, signature checked
//   there). This file turns its response_json into the ATS candidate of THAT WhatsApp number, through the same save as the web details form
//   (omniwa/candidateForm.js saveForWhatsApp): the chat's candidate, else the one with that phone, else a new one with source "WhatsApp Flow".
//   Never matched by a typed email or mobile. Every answer is also kept as a CandidateNote; the resume (a DocumentPicker file) is fetched from
//   Meta at once (its address lives 5 minutes) and saved as the candidate's original resume (utils/resumeStore.js).
//
// SWITCH (AppSetting "waflow.registration", JSON; nothing happens until it is set):
//   numbers   Meta phone_number_id values whose Flow answers are saved; ["*"] = every number. Empty (the default) = none: the chat
//             still shows "[Registration form submitted]" and nothing else is done.
//   update    'replace' (default: the newest answers win, the old values are written in the note, as the web form) | 'fill' (only empty columns)
//   confirm   false (default) | true: after the save, one WhatsApp message from the same number ("Thank you ... saved ...")
//   confirmText  optional own words for it; {name} = the first name
//
// flow_token: a Flow sent by TeamLink carries makeToken({ numberId, requirementId, userId }) - signed (HMAC with INTEGRATION_SECRET_KEY, else
//   JWT_SECRET), 30 days. A valid token's sender keeps seeing the candidate (CandidateAddedBy) and is told. A Flow sent from elsewhere (Meta,
//   Omni-Channel) carries no token or "unused": still saved, with no sender attached.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const FF = require('./candidateFlowFields');

const KEY = 'waflow.registration';
const SOURCE = 'WhatsApp Flow';
const TOKEN_DAYS = 30;
const RESUME_MAX = 10 * 1024 * 1024;
const RESUME_MIME = new Set(['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const DEFAULT_CONFIRM = 'Thank you {name}. Your details are saved with TeamLink Consultants. A recruiter will contact you.';
const tail4 = (v) => `...${String(v || '').replace(/\D/g, '').slice(-4)}`;
const digits = (v) => String(v || '').replace(/\D/g, '');
const log = (msg) => console.log(`[wa-flow] ${msg}`); // eslint-disable-line no-console

// ---- the switch ----------------------------------------------------------------------------------------------------------------
async function settings() {
  let v = {};
  try { const row = await prisma.appSetting.findUnique({ where: { key: KEY } }); v = row ? JSON.parse(row.value) || {} : {}; } catch { v = {}; }
  return {
    numbers: (Array.isArray(v.numbers) ? v.numbers : []).map((x) => String(x).trim()).filter(Boolean),
    update: v.update === 'fill' ? 'fill' : 'replace',
    confirm: v.confirm === true,
    confirmText: typeof v.confirmText === 'string' && v.confirmText.trim() ? v.confirmText.trim().slice(0, 600) : DEFAULT_CONFIRM,
    flowIds: (Array.isArray(v.flowIds) ? v.flowIds : []).map((x) => String(x).trim()).filter((x) => /^\d{1,32}$/.test(x)), // more Flows like the founder's (built in: 1689283552788383)
  };
}
const allowed = (st, phoneNumberId) => st.numbers.includes('*') || (!!phoneNumberId && st.numbers.includes(String(phoneNumberId)));

// ---- the signed flow_token ------------------------------------------------------------------------------------------------------
const secret = () => process.env.INTEGRATION_SECRET_KEY || process.env.JWT_SECRET || '';
const mac = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url').slice(0, 22);
function makeToken({ numberId = '', requirementId = '', userId = '', now = Date.now() } = {}) {
  if (!secret()) return 'unused';
  const body = Buffer.from(JSON.stringify({ n: String(numberId || ''), r: String(requirementId || ''), u: String(userId || ''), t: Math.floor(now / 1000) })).toString('base64url');
  return `tlf1.${body}.${mac(`tlf1.${body}`)}`;
}
function readToken(token, now = Date.now()) {
  const m = /^tlf1\.([A-Za-z0-9_-]{8,400})\.([A-Za-z0-9_-]{22})$/.exec(String(token || ''));
  if (!m || !secret()) return { valid: false };
  const want = Buffer.from(mac(`tlf1.${m[1]}`)); const got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { valid: false, forged: true };
  let p; try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return { valid: false }; }
  if (!p || !Number.isFinite(p.t) || now / 1000 - p.t > TOKEN_DAYS * 86400) return { valid: false, expired: true };
  return { valid: true, numberId: p.n || null, requirementId: p.r || null, userId: p.u || null };
}

// ---- one submission per person at a time, and not again within a minute --------------------------------------------------------
const lines = new Map();
function serial(key, fn) {
  const prev = lines.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const done = run.catch(() => {});
  lines.set(key, done);
  done.then(() => { if (lines.get(key) === done) lines.delete(key); });
  return run;
}
const recent = new Map();
const GAP_MS = () => (process.env.TEST_MODE === '1' ? Number(process.env.TL_WA_FLOW_GAP_MS || 60000) : 60000);
function tooSoon(e164, now = Date.now()) {
  const last = recent.get(e164);
  if (recent.size > 5000) recent.clear();
  if (last && now - last < GAP_MS()) return true;
  recent.set(e164, now);
  return false;
}

// ---- helpers -------------------------------------------------------------------------------------------------------------------
async function convOf(e164) {
  try { return (await require('../outreach/store').q('SELECT * FROM "OmniWaConv" WHERE e164 = ?', e164))[0] || null; } catch { return null; } // eslint-disable-line global-require
}
async function referral(d) {
  if (d.referred_by_employee_id) {
    const emp = await prisma.employee.findFirst({ where: { employeeCode: d.referred_by_employee_id.toUpperCase(), employmentStatus: { notIn: ['Exited', 'Relieved'] } }, select: { id: true, name: true } }).catch(() => null)
      || await prisma.employee.findFirst({ where: { employeeCode: d.referred_by_employee_id, employmentStatus: { notIn: ['Exited', 'Relieved'] } }, select: { id: true, name: true } }).catch(() => null);
    if (emp) return { referredByEmployeeId: emp.id, referredByName: emp.name };
  }
  return d.referred_by_name ? { referredByName: d.referred_by_name } : {};
}
const SHOWN = { name: 'Name', email: 'Email', dob: 'Date of birth', education: 'Qualification', specialization: 'Specialisation', currentCompany: 'Current company', currentDesignation: 'Current designation', experienceYears: 'Experience', currentSalary: 'Current salary', expectedSalary: 'Expected salary', location: 'Current location', preferredLocation: 'Preferred locations', noticePeriod: 'Notice period', skills: 'Skills', alternatePhone: 'Other mobile' };
function changedLines(before, after) {
  if (!before) return [];
  return Object.entries(SHOWN).filter(([k]) => before[k] != null && String(before[k]).trim() !== '' && String(before[k]) !== String(after[k] == null ? '' : after[k]))
    .slice(0, 15).map(([k, label]) => `${label}: was "${String(before[k]).slice(0, 80)}"`);
}
function shaMatches(expected, bytes) {
  const s = String(expected || '').trim();
  if (!s) return true;
  const h = crypto.createHash('sha256').update(bytes).digest();
  if (/^[0-9a-f]{64}$/i.test(s)) return h.toString('hex') === s.toLowerCase();
  const b = Buffer.from(s, 'base64');
  return b.length === 32 ? b.equals(h) : true; // a form we do not know is not judged
}
async function note(candidateId, body) {
  await prisma.candidateNote.create({ data: { candidateId, body: String(body).slice(0, 8000), authorName: 'WhatsApp Flow', authorRole: 'Candidate' } }).catch((e) => log(`note not stored: ${e.message}`));
}

// ---- the resume ----------------------------------------------------------------------------------------------------------------
const RETRY_MS = () => (process.env.TEST_MODE === '1' && process.env.TL_WA_FLOW_RETRY_MS ? process.env.TL_WA_FLOW_RETRY_MS.split(',').map(Number) : [0, 20000, 60000]);
const wait = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });
async function fetchResume(candidateId, file, numberId, note = 'WhatsApp Flow') {
  if (file.mime && !RESUME_MIME.has(file.mime)) return { ok: false, note: 'The file was not a PDF or Word document.' };
  const W = require('../utils/waChats'); // eslint-disable-line global-require
  let got = null;
  for (const ms of RETRY_MS()) { // eslint-disable-line no-restricted-syntax
    if (ms) await wait(ms); // eslint-disable-line no-await-in-loop
    got = await W.downloadMetaMedia(file.id, { numberId, maxBytes: RESUME_MAX, mime: file.mime }); // eslint-disable-line no-await-in-loop
    if (got.ok || !got.transient) break;
  }
  if (!got || !got.ok) return { ok: false, note: (got && got.note) || 'The file could not be fetched.' };
  if (!shaMatches(file.sha256, got.bytes)) return { ok: false, note: 'The file did not match the copy WhatsApp described, so it was not kept.' };
  const store = require('../utils/resumeStore'); // eslint-disable-line global-require
  const upload = { filename: file.fileName, contentType: got.mime || file.mime, data: got.bytes };
  try {
    const { kind } = store.validateResumeFile(upload, { images: false });
    if (!['pdf', 'doc', 'docx'].includes(kind)) return { ok: false, note: 'The file was not a PDF or Word document.' };
    await store.saveOriginalResume({ candidateId, file: upload, note });
    return { ok: true };
  } catch (e) {
    return { ok: false, note: e && e.code === 'TOO_LARGE' ? 'The file is bigger than 10 MB.' : 'The file was not a readable PDF or Word document.' };
  }
}

// ---- the confirmation message (switch "confirm"; real people only after the founder's yes) --------------------------------------
async function confirm({ candidate, e164, numberId, st, resumeMissing }) {
  const c = await prisma.candidate.findUnique({ where: { id: candidate.id }, select: { id: true, name: true, doNotContact: true } });
  if (!c || c.doNotContact) return { sent: false, why: 'do not contact' };
  const first = String(c.name || '').trim().split(/\s+/)[0] || '';
  const text = `${st.confirmText.replace(/\{name\}/g, first).replace(/\s+\./g, '.').trim()}${resumeMissing ? ' Please send your resume here as a PDF.' : ''}`;
  const wa = require('../utils/whatsappCloud'); // eslint-disable-line global-require
  const r = await wa.sendWhatsApp({ to: e164, kind: 'bulk', text, vars: [text], ...(numberId ? { numberId } : {}), automatic: true, purpose: 'flow-confirmation', meta: { audience: 'candidates', personId: c.id, personName: c.name } });
  await prisma.candidateMessage.create({
    data: {
      candidateId: c.id, channel: 'WhatsApp', template: 'WA_FLOW_CONFIRM', templateLabel: 'WhatsApp Flow: details saved', trigger: 'WhatsApp Flow submitted', recipient: e164, body: text,
      status: r.ok ? 'SENT' : (r.blocked || r.invalid ? 'NOT_SENT_BLOCKED' : 'FAILED'), statusDetail: r.ok ? null : String(r.error || 'Not sent').slice(0, 500), providerRef: r.providerRef || null, sentAt: r.ok ? new Date() : null,
    },
  }).catch((e) => log(`confirmation row not stored: ${e.message}`));
  return { sent: !!r.ok, why: r.ok ? null : r.error };
}

// ---- after the save (behind the webhook): resume, then the confirmation -----------------------------------------------------------
async function finish({ candidate, d, e164, numberId, st }) {
  const out = { resume: 'none', confirm: null };
  if (d.resume) {
    const r = await fetchResume(candidate.id, d.resume, numberId).catch((e) => ({ ok: false, note: e.message }));
    out.resume = r.ok ? 'saved' : 'failed';
    if (!r.ok) {
      await note(candidate.id, `The resume from the WhatsApp Flow was not received: ${r.note} Ask the candidate to send it in the WhatsApp chat.`);
      log(`resume not received for ${tail4(e164)}: ${r.note}`);
    }
  }
  if (st.confirm) out.confirm = await confirm({ candidate, e164, numberId, st, resumeMissing: out.resume !== 'saved' }).catch((e) => ({ sent: false, why: e.message }));
  return out;
}

// ---- THE ENTRY: one nfm_reply message from the webhook ---------------------------------------------------------------------------
// msg = { from, id, at, name (WhatsApp profile name), nfm (interactive.nfm_reply), numberId (TeamLink WhatsApp number row id, or null),
//         phoneNumberId (Meta's), out (what messageDelivery.applyInbound answered) }
// -> { handled, saved?, candidateId?, created?, reason?, finished? (a Promise) }
async function onSubmission(msg) {
  const parsed = FF.parseReply(msg && msg.nfm);
  if (!parsed.ok) return { handled: false, reason: parsed.why };
  if (msg.out && msg.out.duplicate) return { handled: false, reason: 'already received' };
  const st = await settings();
  const kind = FF.isRegistration(parsed.data) ? 'tl' : (FF.isDetailsFlow(parsed.data, st.flowIds) ? 'details' : null);
  if (!kind) return { handled: false, reason: 'another Flow' };
  const e164 = digits(msg.from);
  if (!e164) return { handled: false, reason: 'no sender' };
  if (!allowed(st, msg.phoneNumberId)) { log(`registration from ${tail4(e164)} on number ${tail4(msg.phoneNumberId)} not saved: the switch is off for that number`); return { handled: false, reason: 'switched off' }; }
  if (tooSoon(e164)) { log(`second registration from ${tail4(e164)} within a minute: not saved`); return { handled: false, reason: 'too soon' }; }
  return serial(e164, () => save(msg, parsed.data, e164, st, kind));
}

// What each kind of Flow gives: the candidate columns, the note text, what the chat now knows, the resume, the typed contact details.
//   'tl'       TeamLink's own Flow JSON (docs/whatsapp-flow-candidate-registration.json): consent tick, referral by employee ID
//   'details'  the founder's Flow (8 Dec, Meta 1689283552788383): the web details form's questions -> that form's own toCandidate / summary;
//              it has no consent tick, so consent stays "Not recorded" (never set as given)
async function prepare(kind, msg, data, e164) {
  if (kind === 'details') {
    const F = require('./candidateFormFields'); // eslint-disable-line global-require
    const df = F.clean(FF.fromDetailsFlow(data));
    if (!df.name && !String(msg.name || '').trim()) return { blocked: 'full name' };
    const wa10 = FF.digits10(e164);
    const raw = F.toCandidate(df);
    const typed = String(raw.phone || '');
    const fields = Object.fromEntries(Object.entries({
      ...raw,
      name: df.name || String(msg.name || '').trim().slice(0, 120),
      phone: /^\d{10}$/.test(wa10) ? wa10 : e164,
      alternatePhone: typed && typed !== wa10 ? typed : (raw.alternatePhone || null),
      experienceYears: df.teachingYears || df.industryYears ? raw.experienceYears : null, // nothing typed = not "0 years"
    }).filter(([, v]) => v !== null && v !== undefined && v !== ''));
    return { fields, summary: (extra) => [F.summary(df), ...Object.entries(extra).map(([k, v]) => `${k}: ${v}`)].join('\n'), answers: F.toAnswers(df), resume: FF.resumeOf(data), email: df.email, mobile: typed && typed !== wa10 ? typed : '' };
  }
  const d = FF.clean(data);
  const missing = FF.blockers(d, msg.name);
  if (missing.length) return { blocked: missing.join(', ') };
  const at = msg.at ? new Date(msg.at) : new Date();
  const fields = {
    ...FF.toCandidate(d, { e164, profileName: msg.name }),
    ...(await referral(d)),
    consentStatus: 'GIVEN', consentPurposes: 'Recruitment, Messages', consentAt: at, consentSource: 'whatsapp-flow', consentProof: `WhatsApp Flow, message ${String(msg.id || '').slice(-24)}`,
  };
  fields.consentByName = fields.name;
  return { fields, summary: (extra) => FF.summary(d, extra), answers: FF.toAnswers(d), resume: d.resume, email: d.email, mobile: d.mobile };
}

async function save(msg, data, e164, st, kind = 'tl') {
  const p = await prepare(kind, msg, data, e164);
  if (p.blocked) { log(`registration from ${tail4(e164)} not saved: no ${p.blocked}`); return { handled: true, saved: false, reason: `missing ${p.blocked}` }; }
  const { fields } = p;
  const tok = readToken(data.flow_token);
  const conv = await convOf(e164);
  const { saveForWhatsApp } = require('./candidateForm'); // eslint-disable-line global-require
  const { candidate, created, before } = await saveForWhatsApp({
    candidateId: (conv && conv.candidateId) || (msg.out && msg.out.candidateId) || null, e164, fields, source: SOURCE, mode: st.update,
    extraCreate: { sourceCampaign: 'WhatsApp Flow: TeamLink Candidate Registration' },
  });
  // typed contact details that belong to ANOTHER candidate: never merged, only pointed out (Candidates > Duplicates)
  const J = require('../utils/jobPortalBridge'); // eslint-disable-line global-require
  const elsewhere = [];
  if (p.email) { const o = await J.findCandidateByContact({ email: p.email, phone: null }).catch(() => null); if (o && o.id !== candidate.id) elsewhere.push('email'); }
  if (p.mobile) { const o = await J.findCandidateByContact({ email: null, phone: p.mobile }).catch(() => null); if (o && o.id !== candidate.id) elsewhere.push('mobile'); }
  const extra = {};
  if (tok.valid && tok.requirementId) extra['Sent for job'] = tok.requirementId;
  if (elsewhere.length) extra['Check'] = `the typed ${elsewhere.join(' and ')} also belong${elsewhere.length > 1 ? '' : 's'} to another candidate (Candidates > Duplicates)`;
  if (kind === 'details') extra['Consent'] = 'not asked in this Flow (left as Not recorded)';
  const changed = st.update === 'replace' ? changedLines(before, candidate) : [];
  await note(candidate.id, `${created ? 'Registered' : 'Details updated'} through the WhatsApp Flow "TeamLink Candidate Registration" from WhatsApp ${tail4(e164)}:\n${p.summary(extra)}${changed.length ? `\n\nReplaced by these answers:\n${changed.join('\n')}` : ''}`);
  // who sent the Flow keeps seeing the person; the chat owner and the sender are told
  let sender = null;
  if (tok.valid && tok.userId) sender = await prisma.user.findUnique({ where: { id: tok.userId }, select: { id: true, name: true } }).catch(() => null);
  if (sender) await require('../utils/candidateAddedBy').record(candidate.id, sender, 'whatsapp-flow').catch(() => false); // eslint-disable-line global-require
  const tell = [conv && conv.ownerUserId, sender && sender.id].filter(Boolean);
  if (tell.length) await require('../utils/notify').notifyUsers(tell, { title: `WhatsApp Flow: ${candidate.name}`, message: [candidate.education, candidate.location].filter(Boolean).join(' · ') || 'Registration received', open: `/candidates/${candidate.id}` }).catch(() => null); // eslint-disable-line global-require
  await require('../utils/audit').logAudit({ action: created ? 'Candidate created (WhatsApp Flow)' : 'Candidate updated (WhatsApp Flow)', entity: 'Candidate', entityId: candidate.id, actorName: 'WhatsApp Flow', toValue: `from WhatsApp ${tail4(e164)}` }).catch(() => null); // eslint-disable-line global-require
  if (created) { try { require('../utils/webhooks').emit('candidate.created', { candidateId: candidate.id, name: candidate.name, source: SOURCE }); } catch { /* optional */ } } // eslint-disable-line global-require
  // the Education chat knows it is done: nothing in the Flow is asked again (same as the web form)
  if (conv) {
    try {
      const S = require('../outreach/store'); // eslint-disable-line global-require
      let mem = {}; try { mem = JSON.parse(conv.collected || '{}') || {}; } catch { mem = {}; }
      const edu = mem.edu || { campaignId: conv.campaignId || null };
      const { awaitTime, callAt, field, nearOffer, ...rest } = edu;
      mem.edu = { ...rest, key: null, done: true, formDone: true, answers: { ...(edu.answers || {}), ...p.answers } };
      await S.run('UPDATE "OmniWaConv" SET collected = ?, candidateId = COALESCE(candidateId, ?), updatedAt = ? WHERE id = ?', JSON.stringify(mem), candidate.id, Date.now(), conv.id);
    } catch (e) { log(`chat not marked done: ${e.message}`); }
  }
  log(`registration from ${tail4(e164)} saved (${created ? 'new' : 'existing'} candidate)`);
  const finished = finish({ candidate, d: { resume: p.resume }, e164, numberId: msg.numberId || null, st }).catch((e) => { log(`after-save step: ${e.message}`); return null; });
  if (process.env.TL_WA_MEDIA_WAIT === '1') await finished;
  return { handled: true, saved: true, candidateId: candidate.id, created, finished };
}

/** The chat line for a Flow answer: "[Registration form submitted]" for ours, "[Form submitted]" for any other Flow. */
function chatWords(nfm) {
  const p = FF.parseReply(nfm);
  return p.ok && (FF.isRegistration(p.data) || FF.isDetailsFlow(p.data)) ? '[Registration form submitted]' : '[Form submitted]';
}

module.exports = { onSubmission, chatWords, fetchResume, settings, makeToken, readToken, KEY, SOURCE, DEFAULT_CONFIRM, _test: { shaMatches, changedLines, allowed } };

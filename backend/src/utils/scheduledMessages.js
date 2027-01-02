// ---------------------------------------------------------------------------
// SCHEDULE A MESSAGE (founder 2026-11-20: "not only the interview / joining reminders: there must be an option to schedule ANY kind of message.
// In ATS, on the candidate's profile give a 'Schedule a message' tab").
//
//   A recruiter / team lead writes ANY message to ONE candidate and schedules it for a later date and time, on WhatsApp, SMS or Email.
//   It is a row of the SAME raw table as the automatic reminders ("ScheduledReminder", kind 'custom': no new table) and is sent by the SAME
//   worker (utils/scheduledReminders.run, every 5 minutes on the real server) through the same sender (utils/messaging.send with the CRM's
//   WhatsApp 24-hour-window / general-template rule, credits + the Omni ledger, delivery ticks, 3 tries with back-off).
//
//   THE ONE BEHAVIOUR DECISION: a manual message is a deliberate human action, so it is sent when it is due EVEN WHILE the Admin switch for the
//   automatic interview / joining reminders is OFF. It still respects: STOP / do-not-contact / withdrawn consent (refused when scheduling and
//   again when sending), the sending hours (07:00-20:00 India time: the Admin's hours of the reminders), the person's credits, the sandbox
//   (nothing real is sent on the test server), the 3 tries, and every row says what happened (status + reason).
//
//   RULES at scheduling: the time is at least 5 minutes ahead and inside the sending hours (otherwise refused with the nearest allowed time);
//   at most 20 waiting messages per candidate; the words are required (max 1000 characters); an email needs the candidate's email address,
//   WhatsApp / SMS the mobile number; the channel must be connected. Placeholders {name} {recruiter} {company} {requirement} {client} are
//   filled when the message is SENT (the client is never named unless an Admin allowed it for reminders: "our client").
//   WHO: recruiter - own candidates; TL / STL / Manager / Admin - their team; the BDE side sees only the COUNT, never the words, and cannot
//   schedule; client and candidate logins nothing. Every create / edit / cancel is audited.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const SR = require('./scheduledReminders');

const CHANNELS = ['WhatsApp', 'SMS', 'Email'];
const MAX_PLANNED = 20;
const MAX_BODY = 1000;
const MAX_SUBJECT = 150;
const MIN_AHEAD_MIN = 5;
const MAX_AHEAD_DAYS = 365;
const DEFAULT_SUBJECT = 'A message from TeamLink';
const STOP_FOOTER = 'Reply STOP to stop these messages.';
const FOOTER = { WhatsApp: STOP_FOOTER, SMS: STOP_FOOTER, Email: '' };

const PLACEHOLDERS = [
  ['name', 'Candidate first name'],
  ['recruiter', 'Your name (who scheduled the message)'],
  ['company', 'TeamLink'],
  ['requirement', 'Job title of the candidate\'s application'],
  ['client', 'The client ("our client" unless an Admin allows naming it)'],
];
const KNOWN = new Set(PLACEHOLDERS.map((p) => p[0]));
const TEMPLATES = [
  { key: 'callback', label: 'Follow-up call-back', subject: 'Please call me back', body: 'Hi {name}, this is {recruiter} from {company}. I tried to reach you earlier. Please call me back when you are free.' },
  { key: 'documents', label: 'Document request', subject: 'Documents needed for {requirement}', body: 'Hi {name}, this is {recruiter} from {company}. For {requirement}, please send me your updated resume, ID proof and your education and experience certificates.' },
  { key: 'interview', label: 'Interview details', subject: 'Your interview for {requirement}', body: 'Hi {name}, your interview for {requirement} is confirmed. Date and time: [write date and time]. Place or link: [write place or link]. Please carry your ID proof and updated resume. - {recruiter}, {company}' },
  { key: 'thanks', label: 'Thank you', subject: 'Thank you', body: 'Hi {name}, thank you for your time and for attending the interview for {requirement}. We will share the update as soon as we hear back from {client}. - {recruiter}, {company}' },
];

// the list on the screens: the approved templates of Administration > Message templates (utils/schedTemplates.js), then these ready
// wordings (WhatsApp and Email only - an SMS goes only on an approved DLT template)
async function templatesForScreens() {
  const approved = await require('./schedTemplates').list().catch(() => []); // eslint-disable-line global-require
  return [...approved, ...TEMPLATES.map((t) => ({ ...t, channel: null, ready: true, usable: true }))];
}
const { q, x, nowIso, newId, istMinutes, istDay, atIst, addHistory, stamp, txt, MIN, DAY } = SR.internals;
const txtML = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
const who = (u) => (u && u.name) || 'System';

// ------------------------------------------------------------------ the words
function fill(text, ctx) {
  return String(text || '').replace(/\{([a-z_]+)\}/gi, (m, n) => {
    const k = n.toLowerCase();
    return KNOWN.has(k) ? String(ctx[k] == null ? '' : ctx[k]) : m;
  });
}
function unknownPlaceholders(text) {
  return [...new Set([...String(text || '').matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1].toLowerCase()).filter((n) => !KNOWN.has(n)))];
}
const APP_INCLUDE = { requirement: { include: { client: true } } };
// the values of the placeholders: the named application (must be this candidate's), else the candidate's latest one
async function contextFor(cand, applicationId, creatorName, settings) {
  let app = null;
  if (applicationId) app = await prisma.application.findFirst({ where: { id: String(applicationId), candidateId: cand.id }, include: APP_INCLUDE });
  if (!app) app = await prisma.application.findFirst({ where: { candidateId: cand.id }, orderBy: { createdAt: 'desc' }, include: APP_INCLUDE });
  const r = (app && app.requirement) || null;
  const named = r && !r.internal && settings && settings.nameClient && r.client && r.client.name;
  // {recruiter} on an AUTOMATIC message (an ATS trigger: "Automatic: Selection message") is the candidate's recruiter, never the trigger's
  // own name (founder 2026-12-01: a candidate got "Automatic: Selection message will call you")
  let recruiter = creatorName;
  if (!recruiter || /^automatic:/i.test(recruiter)) {
    const uid = (app && app.ownerRecruiterId) || (r && r.recruiterId) || null;
    const u = uid ? await prisma.user.findUnique({ where: { id: uid }, select: { name: true } }).catch(() => null) : null;
    recruiter = (u && u.name) || 'TeamLink';
  }
  return {
    name: txt(cand.name, 80).split(' ')[0] || 'there',
    recruiter,
    company: 'TeamLink',
    requirement: (r && txt(r.title, 120)) || 'the role',
    client: r && r.internal ? 'TeamLink' : (named ? r.client.name : 'our client'),
    applicationId: app ? app.id : null,
  };
}
// what really goes: the words with the placeholders filled, and the STOP line for WhatsApp / SMS
const finalText = (channel, body, ctx) => [fill(body, ctx).trim(), FOOTER[channel] || ''].filter(Boolean).join('\n\n');

// ------------------------------------------------------------------ who may do what
const READ_ONLY_MSG = 'Your team reads these messages. The recruiter or the team lead schedules, edits and cancels them.';
async function accessOf(user, candidateId) {
  const P = require('./permissions'); // eslint-disable-line global-require
  if (!user || P.isExternalLogin(user)) return { status: 403, error: 'Not available to this login.' };
  const { candidateWhere } = require('./scope'); // eslint-disable-line global-require
  const cand = await prisma.candidate.findFirst({
    where: { AND: [{ id: String(candidateId || '') }, candidateWhere(user)] },
    select: { id: true, name: true, phone: true, email: true, doNotContact: true, consentStatus: true },
  });
  if (!cand) return { status: 404, error: 'Candidate not found.' };
  const admin = SR.internals.isAdminLogin(user);
  if (!admin && SR.internals.bdeSide(user)) return { cand, level: 'full', canCreate: false, hideContact: true }; // reads its own candidates' messages (2026-12-08); never writes
  const role = P.stageRoleOf(user);
  if (admin || ['TL', 'STL', 'RECRUITER', 'MANAGER'].includes(role)) return { cand, level: 'full', canCreate: true };
  return { status: 403, error: 'Scheduled messages are for recruiters and team leads.' };
}

// ------------------------------------------------------------------ the checks
const suggestion = (t, lo, hi) => {
  const m = istMinutes(t);
  const day = istDay(t);
  const at = m < lo ? atIst(day, hmOf(lo)) : atIst(istDay(new Date(new Date(t).getTime() + DAY)), hmOf(lo));
  return { sendAt: at.toISOString(), words: stamp(at) };
};
const hmOf = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
function checkTime(sendAtRaw, settings, now = new Date()) {
  const t = new Date(sendAtRaw);
  if (!sendAtRaw || Number.isNaN(t.getTime())) return { status: 400, error: 'Pick the date and time when the message should go.' };
  if (t.getTime() < now.getTime() + MIN_AHEAD_MIN * MIN) return { status: 400, error: `Pick a time at least ${MIN_AHEAD_MIN} minutes from now.` };
  if (t.getTime() > now.getTime() + MAX_AHEAD_DAYS * DAY) return { status: 400, error: 'Pick a time within the next year.' };
  const lo = settings.earliestHour * 60;
  const hi = settings.latestHour * 60;
  const m = istMinutes(t);
  if (m < lo || m > hi) {
    const s = suggestion(t, lo, hi);
    return { status: 400, error: `Messages go between ${hmOf(lo)} and ${hmOf(hi)} India time. The nearest allowed time is ${s.words}.`, suggestion: s };
  }
  return { t };
}
// the words / channel / contact / opt-out checks shared by create and edit. `cand` has phone, email, flags.
async function checkMessage(cand, { channel, subject, body, templateKey, viaPhone }, settings) {
  if (!CHANNELS.includes(channel)) return { status: 400, error: 'Pick WhatsApp, SMS or Email.' };
  // an approved template of Administration > Message templates (utils/schedTemplates.js); an SMS goes ONLY on one, word for word
  const TP = require('./schedTemplates'); // eslint-disable-line global-require
  const pk = await TP.pick(templateKey, channel);
  if (pk.error) return { status: 400, error: pk.error };
  // FROM MY PHONE (user 2026-12-29): the recruiter sends it from their own phone, so it takes their own words and needs no DLT template
  // or SMS company. Do-not-contact, consent, STOP and the number are still checked below.
  const byPhone = viaPhone === true && channel === 'SMS';
  const tpl = byPhone ? null : (pk.t || null);
  if (channel === 'SMS' && !byPhone && !tpl) return { status: 400, error: 'An SMS goes only on an approved DLT template (in India other words do not reach the phone): pick one in Template. They are kept in Administration > Message templates.' };
  // an SMS template with DLT blanks ({#var#}): the words come filled from the screen; the fixed words must be untouched (said at the end,
  // after the candidate's own checks, so the recipients preview still leaves out who cannot get it)
  let smsWords = channel === 'SMS' ? (byPhone ? body : tpl.body) : null;
  let blankErr = null;
  if (channel === 'SMS' && tpl && TP.blanksOf(tpl.body)) {
    if (TP.blankValues(tpl.body, body)) smsWords = body;
    else blankErr = `Fill every blank of the SMS template "${tpl.name}" (at most 30 characters each) and keep its other words exactly as they are: an SMS that is not word for word the DLT template does not reach the phone.`;
  }
  const text = txtML(channel === 'SMS' ? smsWords : body, channel === 'SMS' && !byPhone ? 5000 : MAX_BODY + 1);
  if (!text) return { status: 400, error: 'Write the message first.' };
  if (text.length > MAX_BODY && (channel !== 'SMS' || byPhone)) return { status: 400, error: `The message is too long: the most is ${MAX_BODY} characters.` };
  // with a template, its own blanks ({{name}} {{role}} ...) are known too
  const MT = require('./messageTemplates'); // eslint-disable-line global-require
  const bad = unknownPlaceholders(text).filter((n) => !(tpl && TP.FILLABLE.includes(MT.canonOf(n))));
  if (bad.length) return { status: 400, error: `These placeholders are not known: ${bad.map((b) => `{${b}}`).join(', ')}. Use ${PLACEHOLDERS.map((p) => `{${p[0]}}`).join(' ')}.` };
  if (/\[write [^\]]*\]/i.test(text)) return { status: 400, error: 'Fill in the [write ...] parts of the message before you schedule it.' };
  const subj = txt(subject, MAX_SUBJECT + 1);
  const badSubject = unknownPlaceholders(subj);
  if (badSubject.length) return { status: 400, error: `These placeholders are not known in the subject: ${badSubject.map((n) => `{${n}}`).join(', ')}.` };
  if (subj.length > MAX_SUBJECT) return { status: 400, error: `The subject is too long: the most is ${MAX_SUBJECT} characters.` };
  // not to be contacted: refused here with the reason, and again when sending
  if (cand.doNotContact) return { status: 409, error: `${cand.name} asked not to be contacted (do not contact), so no message can be scheduled.` };
  if (cand.consentStatus === 'WITHDRAWN') return { status: 409, error: `${cand.name} withdrew consent, so no message can be scheduled.` };
  const core = require('./messagingCore'); // eslint-disable-line global-require
  if (channel === 'Email') {
    if (!cand.email || !core.validEmail(cand.email)) return { status: 409, error: 'This candidate has no email address, so an email cannot be scheduled.' };
  } else {
    const m = cand.phone ? core.normalizeMobile(cand.phone) : { ok: false };
    if (!m.ok) return { status: 409, error: 'This candidate has no valid mobile number, so a WhatsApp or SMS message cannot be scheduled.' };
    if (await require('./messageDelivery').optedOut(channel, m.e164)) return { status: 409, error: `${cand.name} replied STOP on ${channel}, so nothing more can be sent there.` }; // eslint-disable-line global-require
  }
  const chs = byPhone ? null : await SR.channelsFor(cand, settings);
  const c = chs && chs.find((o) => o.channel === channel);
  if (c && !c.ready) return { status: 409, error: `${channel} is not connected yet, so it cannot be used (${String(c.reason || '').replace(/^Not ready: /, '') || 'ask an Admin'}).` };
  if (blankErr) return { status: 400, error: blankErr };
  return { text, subj, tplKey: tpl ? TP.keyOf(tpl.id) : null };
}
async function whatsappWarning(cand, channel) {
  if (channel !== 'WhatsApp') return '';
  try {
    const core = require('./messagingCore'); // eslint-disable-line global-require
    const m = core.normalizeMobile(cand.phone);
    if (!m.ok) return '';
    const open = await require('./waNumbers').windowOpenSystem(m.e164).catch(() => false); // eslint-disable-line global-require
    if (open) return '';
    return 'This candidate has not written to us on WhatsApp in the last 24 hours, so WhatsApp delivers this message only through the company\'s approved general template. If your WhatsApp is not set up for that, the message will show as failed with the reason.';
  } catch { return ''; }
}

// ------------------------------------------------------------------ rows
function shape(r, full = true) {
  let history = [];
  try { history = JSON.parse(r.history || '[]'); } catch { history = []; }
  return {
    id: r.id, kind: 'custom', automatic: false, candidateId: r.candidateId, applicationId: r.applicationId || null, channel: r.channel, sendAt: r.sendAt,
    status: r.status === 'sending' ? 'planned' : r.status, reason: r.reason,
    ...(full ? { subject: r.subject || '', body: r.body || '', text: r.message || null, history, templateKey: String(r.templateKey || '').startsWith('mt:') ? r.templateKey : null } : {}),
    createdBy: r.createdBy, editedBy: r.editedBy, createdAt: r.createdAt, updatedAt: r.updatedAt, sentAt: r.sentAt, deliveryStatus: r.deliveryStatus,
    attempts: Number(r.attempts) || 0, nextAttemptAt: r.nextAttemptAt,
    ...(full ? { providerRef: r.providerRef || null } : {}), // the provider's own reference, for the Delivery reports tab (2026-12-08)
    viaPhone: r.viaPhone === '1' && r.channel === 'SMS',
  };
}
// the person's own ONE-TIME messages (a repeating or automatic schedule is listed with its schedule: utils/messageSchedules.js)
const MS = () => require('./messageSchedules'); // eslint-disable-line global-require
const customRows = async (candidateId) => {
  await MS().ensure();
  return q(`SELECT r.*, s."viaPhone" AS "viaPhone" FROM "ScheduledReminder" r LEFT JOIN "MessageSchedule" s ON s."id" = r."scheduleId"
    WHERE r."kind" = 'custom' AND r."candidateId" = ? AND (s."id" IS NULL OR (s."kind" = 'one-time' AND s."trigger" IS NULL)) ORDER BY r."sendAt"`, String(candidateId));
};
const ONE_TIME_WAITING = `SELECT COUNT(*) AS n FROM "ScheduledReminder" r LEFT JOIN "MessageSchedule" s ON s."id" = r."scheduleId"
  WHERE r."kind" = 'custom' AND r."candidateId" = ? AND r."status" IN ('planned','sending') AND (s."id" IS NULL OR s."kind" = 'one-time')`;

// ------------------------------------------------------------------ reading
const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 6 ? `${'•'.repeat(Math.max(0, d.slice(-10).length - 4))}${d.slice(-4)}` : null; };
const maskEmail = (e) => { const m = /^([^@\s])[^@\s]*@([^@\s]+)$/.exec(String(e || '').trim()); return m ? `${m[1]}•••@${m[2]}` : null; };
async function list(user, candidateId, { applicationId = null } = {}) {
  await SR.ensure();
  const acc = await accessOf(user, candidateId);
  if (acc.error) return acc;
  const { cand } = acc;
  const settings = await SR.loadSettings();
  const rows = await customRows(cand.id);
  const counts = { planned: 0, sent: 0, failed: 0, cancelled: 0, skipped: 0, total: rows.length };
  rows.forEach((r) => {
    const s = r.status === 'sending' ? 'planned' : (r.status === 'delivered' ? 'sent' : r.status);
    if (s in counts) counts[s] += 1;
  });
  // the automatic interview / joining reminders of this person (read-only here): one place to see everything scheduled
  const panels = await SR.listForCandidate(user, cand.id).catch(() => []);
  const autoCount = panels.reduce((n, p) => n + ['interview', 'joining'].reduce((m, k) => m + ((p.kinds[k] && p.kinds[k].counts.total) || 0), 0), 0);
  if (acc.level === 'count') {
    return { status: 200, access: 'count', canCreate: false, candidate: { id: cand.id, name: cand.name }, counts, automaticCount: autoCount, note: 'Only the number of messages is shown to your team. The recruiter and the team lead see the words.' };
  }
  const apps = await prisma.application.findMany({ where: { candidateId: cand.id }, select: { id: true, requirement: { select: { title: true } } }, orderBy: { createdAt: 'desc' } });
  const titleOf = new Map(apps.map((a) => [a.id, a.requirement && a.requirement.title]));
  const automatic = [];
  panels.forEach((p) => ['interview', 'joining'].forEach((k) => {
    const kb = p.kinds[k];
    (kb && kb.rows ? kb.rows : []).forEach((r) => automatic.push({
      id: r.id, kind: k, automatic: true, applicationId: p.applicationId, role: titleOf.get(p.applicationId) || null, label: `${k === 'joining' ? 'Joining' : 'Interview'} reminder (${r.label})`,
      sendAt: r.sendAt, channel: r.channel, status: r.status, reason: r.reason, text: r.text, deliveryStatus: r.deliveryStatus,
    }));
  }));
  const ctx = await contextFor(cand, applicationId, who(user), settings);
  const chs = await SR.channelsFor(cand, settings);
  const channels = chs.map((c) => ({
    channel: c.channel, offered: c.ready && c.hasContact,
    reason: !c.hasContact ? `No ${c.channel === 'Email' ? 'email address' : 'mobile number'} on this candidate` : (!c.ready ? `Not connected${c.reason ? ` (${String(c.reason).replace(/^Not ready: /, '')})` : ''}` : ''),
  }));
  const blocked = cand.doNotContact ? 'This candidate asked not to be contacted: no message can be scheduled.' : (cand.consentStatus === 'WITHDRAWN' ? 'This candidate withdrew consent: no message can be scheduled.' : '');
  // ADVANCED SCHEDULING (utils/messageSchedules.js): the repeating and automatic schedules of this person, and the options of the Advanced section
  const adv = await MS().forCandidate(user, cand.id).catch(() => null);
  const opts = await MS().options(user).catch(() => null);
  return {
    status: 200, access: 'full', canCreate: acc.canCreate !== false, blocked,
    schedules: adv && adv.schedules ? adv.schedules.filter((s) => s.kind === 'recurring' || s.automatic) : [],
    advanced: opts && opts.status === 200 ? { timezones: opts.timezones, limits: opts.limits, window: { start: opts.hours.windowStart, end: opts.hours.windowEnd } } : null,
    // the Messages tab's recipient line (2026-12-08): which number / email the message goes to, masked (only the last digits / the domain show)
    candidate: { id: cand.id, name: cand.name, firstName: ctx.name, phoneHint: acc.hideContact ? null : maskPhone(cand.phone), emailHint: acc.hideContact ? null : maskEmail(cand.email) },
    context: { name: ctx.name, fullName: cand.name, recruiter: ctx.recruiter, company: ctx.company, requirement: ctx.requirement, client: ctx.client, applicationId: ctx.applicationId },
    messages: rows.map((r) => shape(r)), automatic, counts, channels, templates: await templatesForScreens(), placeholders: PLACEHOLDERS.map(([key, label]) => ({ key, label })), footer: FOOTER,
    hours: { earliest: settings.earliestHour, latest: settings.latestHour }, max: MAX_PLANNED, maxLength: MAX_BODY, minAheadMinutes: MIN_AHEAD_MIN,
    autoSwitchOn: settings.enabled,
    note: 'A message you schedule here goes at its time even when the automatic interview / joining reminders are switched off.',
  };
}

// ------------------------------------------------------------------ creating / editing / cancelling
async function create(user, candidateId, b = {}) {
  await SR.ensure();
  const acc = await accessOf(user, candidateId);
  if (acc.error) return acc;
  if (!acc.canCreate) return { status: 403, error: READ_ONLY_MSG };
  const { cand } = acc;
  const settings = await SR.loadSettings();
  const channel = b.channel;
  const m = await checkMessage(cand, { channel, subject: b.subject, body: b.body, templateKey: b.templateKey }, settings);
  if (m.error) return m;
  const tm = checkTime(b.sendAt, settings);
  if (tm.error) return tm;
  await MS().ensure();
  const planned = await q(ONE_TIME_WAITING, cand.id);
  if (Number(planned[0].n) >= MAX_PLANNED) return { status: 409, error: `There are already ${MAX_PLANNED} messages waiting for this candidate. Cancel one or wait until some are sent.` };
  const allPlanned = await require('./messageSchedules').internals.plannedFor(cand.id); // eslint-disable-line global-require
  if (allPlanned >= require('./messageSchedules').MAX_PLANNED_CANDIDATE) return { status: 409, error: `There are already ${allPlanned} messages planned for this candidate (repeating ones included): the most is ${require('./messageSchedules').MAX_PLANNED_CANDIDATE}.` }; // eslint-disable-line global-require
  const iso = tm.t.toISOString();
  const dup = await q('SELECT "id" FROM "ScheduledReminder" WHERE "kind" = \'custom\' AND "candidateId" = ? AND "channel" = ? AND "sendAt" = ? AND "body" = ? AND "status" IN (\'planned\',\'sending\') LIMIT 1', cand.id, channel, iso, m.text);
  if (dup.length) return { status: 409, error: 'This same message is already scheduled for that time.' };
  let applicationId = '';
  if (b.applicationId) {
    const { applicationWhere } = require('./scope'); // eslint-disable-line global-require
    const app = await prisma.application.findFirst({ where: { id: String(b.applicationId), candidateId: cand.id, ...applicationWhere(user) }, select: { id: true } });
    if (!app) return { status: 400, error: 'That application is not one of this candidate\'s.' };
    applicationId = app.id;
  }
  const id = newId();
  const t = nowIso();
  const history = JSON.stringify([{ at: t, by: who(user), text: `Scheduled for ${stamp(iso)} by ${channel}` }]);
  await x(`INSERT INTO "ScheduledReminder" ("id","applicationId","candidateId","kind","eventAt","sendAt","channel","templateKey","language","status","stepKey","createdById","createdBy","createdAt","updatedAt","notifyIds","history","subject","body")
    VALUES (?,?,?,'custom',?,?,?,?,?,'planned','MSG',?,?,?,?,?,?,?,?)`,
  id, applicationId, cand.id, iso, iso, channel, m.tplKey || 'custom', ['en', 'te'].includes(b.language) ? b.language : 'en', user.id, who(user), t, t, user.id, history, channel === 'Email' ? (m.subj || DEFAULT_SUBJECT) : null, m.text);
  await logAudit({ userId: user.id, actorName: who(user), action: 'Message scheduled to candidate', entity: 'Candidate', entityId: cand.id, toValue: `${channel} on ${stamp(iso)}: ${m.text.slice(0, 120)}`.slice(0, 300) }).catch(() => {});
  // every message is an occurrence of a schedule (here: a one-time schedule around this one row)
  await MS().adoptRow(id, { note: `One-time message for ${stamp(iso)} by ${channel}`, idemKey: `row:${id}` }).catch((e) => console.error('[scheduledMessages] schedule:', e.message)); // eslint-disable-line no-console
  const [row] = await q('SELECT * FROM "ScheduledReminder" WHERE "id" = ?', id);
  return { status: 201, message: shape(row), warning: await whatsappWarning(cand, channel) };
}

async function loadRow(user, id) {
  await SR.ensure();
  const [r] = await q('SELECT * FROM "ScheduledReminder" WHERE "id" = ? AND "kind" = \'custom\'', String(id));
  if (!r) return { status: 404, error: 'That message is not there.' };
  const acc = await accessOf(user, r.candidateId);
  if (acc.error) return { status: acc.status === 404 ? 404 : acc.status, error: acc.status === 404 ? 'That message is not there.' : acc.error };
  if (!acc.canCreate) return { status: 403, error: READ_ONLY_MSG };
  return { r, cand: acc.cand };
}

async function edit(user, id, b = {}) {
  const got = await loadRow(user, id);
  if (got.error) return got;
  const { r, cand } = got;
  if (r.status !== 'planned') return { status: 409, error: r.status === 'cancelled' ? 'This message was cancelled.' : (r.status === 'sending' ? 'This message is going out right now.' : 'This message has already been handled and cannot be changed. Schedule a new one instead.') };
  let byPhone = false;
  if (r.scheduleId) {
    const s = await MS().internals.getSched(r.scheduleId);
    byPhone = MS().isPhone(s);
    if (s && (s.kind === 'recurring' || s.trigger)) return { status: 409, error: 'This message is one of a repeating or automatic schedule: change the schedule itself (Edit on the schedule), or cancel just this one message.' };
  }
  const settings = await SR.loadSettings();
  const next = {
    channel: b.channel !== undefined ? b.channel : r.channel,
    body: b.body !== undefined ? b.body : r.body,
    subject: b.subject !== undefined ? b.subject : r.subject,
    sendAt: b.sendAt !== undefined ? b.sendAt : r.sendAt,
    templateKey: b.templateKey !== undefined ? b.templateKey : r.templateKey,
  };
  if (b.body === undefined && b.channel === undefined && b.subject === undefined && b.sendAt === undefined && b.templateKey === undefined) return { status: 400, error: 'Nothing to change.' };
  const m = await checkMessage(cand, { ...next, viaPhone: byPhone }, settings);
  if (m.error) return m;
  const timeChanged = b.sendAt !== undefined && (Number.isNaN(new Date(b.sendAt).getTime()) || new Date(b.sendAt).toISOString() !== r.sendAt);
  let iso = r.sendAt;
  if (timeChanged) {
    const tm = checkTime(b.sendAt, settings);
    if (tm.error) return tm;
    iso = tm.t.toISOString();
  } else if (Date.parse(r.sendAt) < Date.now() + 1000) {
    return { status: 400, error: 'The time of this message has come: pick a new time to change it.' };
  }
  const notes = [];
  if (timeChanged) notes.push(`Time changed to ${stamp(iso)} (was ${stamp(r.sendAt)})`);
  if (next.channel !== r.channel) notes.push(`Way changed to ${next.channel}`);
  if (m.text !== (r.body || '')) notes.push('Words changed');
  if ((m.tplKey || 'custom') !== (r.templateKey || 'custom')) notes.push(m.tplKey ? 'Template changed' : 'Template removed');
  if (next.channel === 'Email' && (m.subj || DEFAULT_SUBJECT) !== (r.subject || '')) notes.push('Subject changed');
  if (!notes.length) return { status: 400, error: 'Nothing to change.' };
  const claimed = await x('UPDATE "ScheduledReminder" SET "sendAt" = ?, "eventAt" = ?, "channel" = ?, "templateKey" = ?, "body" = ?, "subject" = ?, "reason" = NULL, "attempts" = 0, "nextAttemptAt" = NULL, "editedById" = ?, "editedBy" = ?, "updatedAt" = ?, "history" = ? WHERE "id" = ? AND "status" = \'planned\'',
    iso, iso, next.channel, m.tplKey || 'custom', m.text, next.channel === 'Email' ? (m.subj || DEFAULT_SUBJECT) : null, user.id, who(user), nowIso(), addHistory(r, who(user), notes.join('; ')), r.id);
  if (!claimed) return { status: 409, error: 'This message has just been handled and cannot be changed.' };
  await logAudit({ userId: user.id, actorName: who(user), action: 'Scheduled message changed', entity: 'Candidate', entityId: cand.id, toValue: notes.join('; ').slice(0, 300) }).catch(() => {});
  await MS().syncFromRow(r.id, user);
  const [row] = await q('SELECT * FROM "ScheduledReminder" WHERE "id" = ?', r.id);
  return { status: 200, message: shape(row), warning: await whatsappWarning(cand, next.channel) };
}

async function cancel(user, id, reason) {
  const got = await loadRow(user, id);
  if (got.error) return got;
  const { r, cand } = got;
  if (r.status !== 'planned') return { status: 409, error: r.status === 'cancelled' ? 'This message is already cancelled.' : (r.status === 'sending' ? 'This message is going out right now.' : 'This message has already been handled, so it cannot be cancelled.') };
  const why = txt(reason, 200);
  const text = `Cancelled by ${who(user)}${why ? `: ${why}` : ''}`;
  const done = await x('UPDATE "ScheduledReminder" SET "status" = \'cancelled\', "reason" = ?, "editedById" = ?, "editedBy" = ?, "updatedAt" = ?, "history" = ? WHERE "id" = ? AND "status" = \'planned\'',
    text, user.id, who(user), nowIso(), addHistory(r, who(user), text), r.id);
  if (!done) return { status: 409, error: 'This message has just been handled, so it cannot be cancelled.' };
  await logAudit({ userId: user.id, actorName: who(user), action: 'Scheduled message cancelled', entity: 'Candidate', entityId: cand.id, reason: why || undefined, toValue: `${r.channel} on ${stamp(r.sendAt)}`.slice(0, 300) }).catch(() => {});
  await MS().syncFromRow(r.id, user);
  const [row] = await q('SELECT * FROM "ScheduledReminder" WHERE "id" = ?', r.id);
  return { status: 200, message: shape(row) };
}

// ------------------------------------------------------------------ sending (called by scheduledReminders.run)
async function failBell(row, reason) {
  try {
    const ids = String(row.notifyIds || row.createdById || '').split(',').filter(Boolean);
    const c = await prisma.candidate.findUnique({ where: { id: String(row.candidateId) }, select: { name: true } });
    const name = (c && c.name) || 'Candidate';
    await SR.internals.bell(ids, {
      title: `Scheduled message NOT sent: ${name}`,
      message: `Your ${row.channel} message to ${name} (scheduled for ${stamp(row.sendAt)}) was not sent: ${reason}`,
      key: `schedmsg|fail|${row.id}`, open: `/candidates/${row.candidateId}?tab=scheduled`,
    });
  } catch { /* the bell is a courtesy */ }
}
// rings once, when its time comes
async function phoneBell(row) {
  try {
    const ids = String(row.notifyIds || row.createdById || '').split(',').filter(Boolean);
    const c = await prisma.candidate.findUnique({ where: { id: String(row.candidateId) }, select: { name: true } });
    const name = (c && c.name) || 'Candidate';
    await SR.internals.bell(ids, { title: `SMS to send from your phone: ${name}`, message: `Open Today's tasks and send it. It was set for ${stamp(row.sendAt)}.`, key: `schedmsg|phone|${row.id}`, open: `/candidates/${row.candidateId}?tab=scheduled` });
  } catch { /* the bell is a courtesy */ }
}
async function logToCandidate(row, cand, text, subject, res, label = null) {
  try {
    await prisma.candidateMessage.create({
      data: {
        candidateId: row.candidateId, applicationId: row.applicationId || null, channel: row.channel, template: 'SCHEDULED_MESSAGE', templateLabel: label || 'Scheduled message',
        trigger: 'Scheduled message', recipient: row.channel === 'Email' ? (cand.email || '') : (cand.phone || ''), subject: row.channel === 'Email' ? subject : null, body: text,
        status: 'SENT', statusDetail: res.detail || `Accepted by the provider${res && res.response ? ` - ${String(res.response).slice(0, 200)}` : ''}`, providerRef: res.providerRef || null, sentAt: new Date(), attempts: 1,
        senderUserId: row.createdById || null, senderName: row.createdBy || 'TeamLink',
      },
    });
  } catch { /* the log line is a courtesy */ }
}

// AN AUTOMATIC INTERVIEW CONFIRMATION OUTSIDE THE 24-HOUR WINDOW (owner 2026-12-21, "ats lo schedule msgs work avvatledu"): with no approved template
// attached it went on the company's general template, which Meta files as MARKETING and stops for a person who already had several (131049:
// 29 of the 79 confirmations were refused). It now goes on the approved UTILITY template the interview reminders already use (tl_interview_fixed:
// first name, role, date and time - utils/scheduledReminders.js buildMessage). Inside the 24-hour window the words go as before. -> the template
// spec whatsappSend takes, or null (any other message, or the interview time is not on the schedule).
function interviewUtility(g, ctx) {
  const s = g && g.schedule;
  const name = SR.UTILITY_TPL && SR.UTILITY_TPL.interview;
  if (!s || s.trigger !== 'interview_confirmation' || !s.triggerAnchor || !name) return null;
  const at = new Date(s.triggerAnchor);
  if (Number.isNaN(at.getTime())) return null;
  const { dateWords, timeWords } = SR.internals;
  const role = ctx && ctx.requirement && ctx.requirement !== 'the role' ? ctx.requirement : 'new';
  return { name, language: 'en', vars: [(ctx && ctx.name) || 'there', role, `${dateWords(at)}, ${timeWords(at)}`] };
}

// THE SELECTION MESSAGE OUTSIDE THE 24-HOUR WINDOW (owner 2026-12-21: vijayaraj was selected and the WhatsApp was refused, 131049): the same cause as the
// interview confirmation - no approved template attached, so it went on the company's general template, which Meta files as MARKETING and stops for a person
// who already had several (4 of 52 selection messages). It now goes on the UTILITY template tl_selected ("Hi {{1}}, congratulations! You are selected for the
// {{2}} role. Our team will share the next steps and your joining details with you soon."): first name, role. `fallback`: if Meta does not take that
// template (not approved there yet, other language ...), whatsappSend sends it the old way once, so nobody is left without a message. -> the template spec
// whatsappSend takes, or null (any other message).
const SELECTION_TPL = 'tl_selected';
function selectionUtility(g, ctx) {
  const s = g && g.schedule;
  if (!s || s.trigger !== 'selection') return null;
  const role = ctx && ctx.requirement && ctx.requirement !== 'the role' ? ctx.requirement : 'new';
  return { name: SELECTION_TPL, language: 'en', vars: [(ctx && ctx.name) || 'there', role], fallback: true };
}

// THE "CLIENT FEEDBACK PENDING" MESSAGE OUTSIDE THE 24-HOUR WINDOW (2026-12-26: Dharani's was refused, 131049): the same cause again. It goes on the UTILITY
// template tl_feedback_pending ("Hi {{1}}, this is an update on your job application. Position: {{2}} Status: Interview completed. Client feedback is
// awaited..."): first name, role. It was sent to Meta from the template screen, which only offers en_US. `fallback`: until Meta approves it (or in an
// account that does not have it) the message goes the old way.
const FEEDBACK_TPL = 'tl_feedback_pending';
function feedbackUtility(g, ctx) {
  const s = g && g.schedule;
  if (!s || s.trigger !== 'client_feedback') return null;
  const role = ctx && ctx.requirement && ctx.requirement !== 'the role' ? ctx.requirement : 'the role you applied for';
  return { name: FEEDBACK_TPL, language: 'en_US', vars: [(ctx && ctx.name) || 'there', role], fallback: true };
}

// THE "INTERVIEW COMPLETED FOLLOW-UP" OUTSIDE THE 24-HOUR WINDOW (2026-12-28: one was refused on 27 Dec, 131049): the same cause again. UTILITY template
// tl_interview_followup ("Hi {{1}}, this is a follow-up on your interview for the position of {{2}}. Please reply and tell us how the interview went..."):
// first name, role. Sent to Meta from the template screen, so en_US. `fallback`: until Meta approves it the message goes the old way.
const FOLLOWUP_TPL = 'tl_interview_followup';
function followupUtility(g, ctx) {
  const s = g && g.schedule;
  if (!s || s.trigger !== 'interview_followup') return null;
  const role = ctx && ctx.requirement && ctx.requirement !== 'the role' ? ctx.requirement : 'the role you applied for';
  return { name: FOLLOWUP_TPL, language: 'en_US', vars: [(ctx && ctx.name) || 'there', role], fallback: true };
}
const utilityFor = (g, ctx) => interviewUtility(g, ctx) || selectionUtility(g, ctx) || feedbackUtility(g, ctx) || followupUtility(g, ctx);

// is this row part of a schedule an ATS trigger made (not one a person scheduled by hand)?
function autoSchedule(g) { return !!(g && g.schedule && g.schedule.trigger); }

// One due row. -> { kind: 'none'|'deferred'|'sent'|'failed'|'skipped'|'retried', status, reason, sent }
async function runRow(r, { now = new Date(), settings } = {}) {
  const I = SR.internals;
  await MS().ensure();
  const t = now.getTime();
  const due = Date.parse(r.sendAt) <= t && (!r.nextAttemptAt || Date.parse(r.nextAttemptAt) <= t);
  if (!due) return { kind: 'none' };
  const st = settings || await SR.loadSettings();
  // a message of a schedule (utils/messageSchedules.js): paused / stopped / its ATS reason gone -> not sent; its own time zone and sending window
  const g = r.scheduleId ? await MS().gate(r, now) : null;
  if (g && g.stop) {
    await I.setStatus(r.id, g.status || 'cancelled', g.reason);
    await MS().after(r, now);
    return { kind: 'skipped', status: g.status || 'cancelled', reason: g.reason };
  }
  const done = async (out) => { await MS().after(r, now); return out; };
  const skip = async (why) => { await I.setStatus(r.id, 'skipped', why); await failBell(r, why); return done({ kind: 'skipped', status: 'skipped', reason: why }); };
  // FROM MY PHONE: never given to the SMS company. It waits in Today's tasks until the person sends it; after a day it is closed.
  if (g && MS().isPhone(g.schedule)) {
    if (t - Date.parse(r.sendAt) > MS().PHONE_OPEN_MS) return skip('Not sent from the phone within a day.');
    const p = await prisma.candidate.findUnique({ where: { id: String(r.candidateId) }, select: { doNotContact: true, consentStatus: true } });
    if (!p || p.doNotContact || p.consentStatus === 'WITHDRAWN') return skip('The candidate asked not to be contacted.'); // never ring "send it" for them
    await phoneBell(r);
    return { kind: 'none' };
  }
  // too late (the server was down): not sent any more, and its person is told
  if (t - Date.parse(r.sendAt) > I.STALE_MS && !r.attempts) {
    const why = 'Too late to send: its time passed more than 3 hours ago. Schedule it again.';
    await I.setStatus(r.id, 'skipped', why); await failBell(r, why);
    return done({ kind: 'skipped', status: 'skipped', reason: why });
  }
  if (g && g.window) {
    const lm = MS().internals.localMin(now.getTime(), g.window.tz);
    if (lm < g.window.lo || lm > g.window.hi + 5) return { kind: 'deferred' };
  } else {
    const mm = istMinutes(now);
    if (mm < st.earliestHour * 60 || mm > st.latestHour * 60 + 5) return { kind: 'deferred' };
  }
  // claimedAt marks a claim made by this code: a restart that finds it 'sending' with no providerCallAt knows the provider was never called
  const claimed = await x('UPDATE "ScheduledReminder" SET "status" = \'sending\', "claimedAt" = ?, "providerCallAt" = NULL, "updatedAt" = ? WHERE "id" = ? AND "status" = \'planned\'', nowIso(), nowIso(), r.id);
  if (!claimed) return { kind: 'none' };
  const cand = await prisma.candidate.findUnique({ where: { id: String(r.candidateId) } });
  if (!cand) return skip('The candidate is not there any more.');
  if (!I.sandboxOn() && (I.isTestPerson(cand.name) || I.isTestPerson(cand.email))) return skip('A test person: never messaged on the real server.');
  if (cand.doNotContact || cand.consentStatus === 'WITHDRAWN') return skip('The candidate asked not to be contacted.');
  const noContact = r.channel === 'Email' ? !cand.email : !cand.phone;
  if (noContact) {
    const why = `No ${r.channel === 'Email' ? 'email address' : 'mobile number'} on this candidate.`;
    await I.setStatus(r.id, 'failed', why); await failBell(r, why);
    return { kind: 'failed', status: 'failed', reason: why };
  }
  const ctx = await contextFor(cand, r.applicationId, r.createdBy, st);
  // an approved template (utils/schedTemplates.js): its blanks filled; an SMS goes word for word as the DLT approved it (no STOP line added)
  const TP = require('./schedTemplates'); // eslint-disable-line global-require
  const tpl = await TP.byKey(r.templateKey);
  const tk = tpl ? TP.tokens(ctx, cand) : null;
  // an SMS with DLT blanks goes with the values typed when it was scheduled (r.body), only while the template's fixed words are the same
  const blankVals = tpl && r.channel === 'SMS' && TP.blanksOf(tpl.body) ? TP.blankValues(tpl.body, r.body) : null;
  const text = tpl && r.channel === 'SMS' ? TP.render(blankVals ? r.body : tpl.body, tk).trim() : finalText(r.channel, tpl ? TP.render(r.body, tk) : r.body, ctx);
  const subject = fill(tpl ? TP.render(r.subject || DEFAULT_SUBJECT, tk) : (r.subject || DEFAULT_SUBJECT), ctx);
  const messaging = require('./messaging'); // eslint-disable-line global-require
  const core = require('./messagingCore'); // eslint-disable-line global-require
  const delivery = require('./messageDelivery'); // eslint-disable-line global-require
  const actor = r.createdById || undefined;
  // a message made by an ATS TRIGGER (interview confirmation, selection, follow-ups ...) is the company's own, so the personal credits of the
  // recruiter it is filed under never hold it back (owner 2026-12-21); one a person schedules by hand still needs that person's credits
  const sys = autoSchedule(g);
  const meta ={ audience: 'candidates', personId: r.candidateId, senderUserId: actor, purpose: 'Scheduled message', template: 'custom', module: 'ATS', ...(r.idemKey ? { idempotencyKey: r.idemKey } : {}) };
  let res;
  // the provider is about to be called: from here a crash means "it may have gone", and it is never sent again by itself
  await x('UPDATE "ScheduledReminder" SET "providerCallAt" = ? WHERE "id" = ?', nowIso(), r.id);
  try {
    if (r.channel === 'WhatsApp') res = await I.whatsappSend(r, cand.phone, text, 'Scheduled message', tpl ? TP.waSpec(tpl, tk) : utilityFor(g, ctx) || (sys ? null : await require('./ownWords').carrier(text)), sys); // eslint-disable-line global-require
    else if (r.channel === 'SMS') {
      const proven = await I.smsProven();
      const to = core.normalizeMobile(cand.phone);
      if (!proven.ok) res = { ok: false, notConfigured: true, error: proven.why };
      else if (!to.ok) res = { ok: false, invalid: true, error: `The mobile number does not look right: ${to.reason}` };
      else if (await delivery.optedOut('SMS', to.e164)) res = { ok: false, optout: true, error: 'They replied STOP to our SMS, so nothing more is sent to them there.' };
      else if (!tpl) res = { ok: false, invalid: true, error: 'An SMS goes only on an approved DLT template, and this message has none (it was scheduled before templates were required, or its template was removed). Schedule it again with a template.' };
      else if (!tpl.active || !String(tpl.dltTemplateId || '').trim()) res = { ok: false, invalid: true, error: `The template "${tpl.name}" is switched off or has no DLT Template ID any more, so the SMS was not sent.` };
      else if (TP.blanksOf(tpl.body) && !blankVals) res = { ok: false, invalid: true, error: `The template "${tpl.name}" was changed after this SMS was scheduled, so the values typed in its blanks no longer fit. Schedule it again.` };
      else {
        const blank = require('./smsGateway').dltBlankProblem(text); // eslint-disable-line global-require
        const sp = TP.smsSpec(tpl, tk, blankVals);
        res = blank ? { ok: false, invalid: true, error: blank } : await messaging.send('SMS', { to: to.e164, kind: 'bulk', text, templateId: sp.templateId, senderId: sp.senderId, vars: sp.vars, actorUserId: actor, ...(sys ? { skipCreditGuard: true } : {}), meta: { ...meta, template: tpl.name } });
      }
    } else res = await messaging.send('Email', { to: String(cand.email || '').trim(), subject, text, fromName: 'TeamLink', actorUserId: actor, ...(sys ? { skipCreditGuard: true } : {}), meta });
  } catch (e) { res = { ok: false, transient: true, error: `Internal error: ${e.message}` }; }
  const attempts = (Number(r.attempts) || 0) + 1;
  if (res && res.ok) {
    await I.setStatus(r.id, 'sent', null, { sentAt: now.toISOString(), providerRef: res.providerRef || null, deliveryStatus: 'Sent', attempts, message: text, nextAttemptAt: null });
    await logToCandidate(r, cand, text, subject, res, labelOf(r, g));
    return done({ kind: 'sent', status: 'sent', sent: true });
  }
  if (res && res.optout) return skip(I.WHY(res));
  if (res && res.transient && attempts < I.MAX_TRIES) {
    const wait = I.BACKOFF_MIN[Math.min(attempts - 1, I.BACKOFF_MIN.length - 1)];
    const [cur] = await q('SELECT * FROM "ScheduledReminder" WHERE "id" = ?', r.id);
    await x('UPDATE "ScheduledReminder" SET "status" = \'planned\', "attempts" = ?, "nextAttemptAt" = ?, "reason" = ?, "updatedAt" = ?, "history" = ? WHERE "id" = ?',
      attempts, new Date(now.getTime() + wait * MIN).toISOString(), `Try ${attempts} of ${I.MAX_TRIES} failed: ${I.WHY(res)}`, nowIso(), addHistory(cur, 'System', `Try ${attempts} of ${I.MAX_TRIES} failed: ${I.WHY(res)}. Next try in ${wait} minutes`), r.id);
    return { kind: 'retried', status: 'planned', reason: I.WHY(res) };
  }
  const reason = `${I.WHY(res)}${attempts > 1 ? ` (after ${attempts} tries)` : ''}`;
  await I.setStatus(r.id, 'failed', reason, { attempts, nextAttemptAt: null });
  await failBell({ ...r, attempts }, reason);
  return done({ kind: 'failed', status: 'failed', reason });
}
// the Communications line of a message of a schedule: "Scheduled message 2 of 5 (Daily x 5)" / "Automatic message: Interview reminder"
function labelOf(r, g) {
  const s = g && g.schedule;
  if (!s) return null;
  if (s.trigger) { const d = MS().TRIGGERS.find((t) => t.key === s.trigger); return `Automatic message: ${d ? d.label : s.trigger}`; }
  if (s.kind !== 'recurring') return null;
  const label = MS().frequencyLabel({ ...s, totalCount: Number(s.totalCount), weekdays: String(s.weekdays || '').split(',').filter(Boolean).map(Number), monthDay: Number(s.monthDay), intervalValue: Number(s.intervalValue) });
  return `Scheduled message ${Number(r.seq) || ''}${s.endMode === 'count' ? ` of ${Number(s.totalCount)}` : ''} (${label})`;
}

module.exports = {
  CHANNELS, MAX_PLANNED, MAX_BODY, PLACEHOLDERS, TEMPLATES, FOOTER, DEFAULT_SUBJECT, templatesForScreens,
  accessOf, list, create, edit, cancel, runRow, failBell, logToCandidate, fill, finalText, contextFor, checkTime, shape, checkMessage, unknownPlaceholders, interviewUtility, selectionUtility, utilityFor, autoSchedule,
};

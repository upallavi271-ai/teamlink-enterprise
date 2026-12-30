// ---------------------------------------------------------------------------
// SELECTED / REJECTED HISTORY (owner 2026-12-29: "reject or select ayina vallaki whatsapp or emails velthe maku history ledu, kanipinchela cheyu"):
// every message a candidate got (or that was tried) because they were Selected or Rejected, in one list. Nothing new is stored: it reads
//   * CandidateMessage  the step messages (stageTo), the automatic selection message when it was accepted, the client's decision mail;
//   * ScheduledReminder an automatic selection message that FAILED before the provider took it (no CandidateMessage is written for those);
//   * SelectionMail     the selection mail somebody pressed Send on.
// Who sees what: the same candidates the login already sees (utils/scope.js candidateWhere); never a client or other outside login.
// The number / email is not listed at all; a role that may not see contacts also gets the words scrubbed (utils/contactAccess.js).
// ---------------------------------------------------------------------------
const prisma = require('../db');

const IST = 330 * 60000;
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const startOf = (day) => new Date(`${day}T00:00:00+05:30`);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const SELECTION_LABEL = 'Automatic message: Selection message';
const STEP_WORD = { SELECTED: 'Selected', REJECTED: 'Rejected' };
const SENT = ['SENT', 'DELIVERED', 'READ'];
const resultGroup = (s) => (SENT.includes(s) ? 'sent' : s === 'FAILED' ? 'failed' : ['QUEUED', 'RETRY'].includes(s) ? 'waiting' : 'notsent');
const MAX_ROWS = 500;

const chunks = (list, n = 400) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// WHAT WHATSAPP REALLY SENDS (owner 2026-12-29: "which message goes"): an approved template goes with META'S words, not with the words
// recorded on the message. The record keeps the template's name and the values (CandidateMessage.sendSpec, utils/interviewNotices.js).
function templateOf(m) {
  if (m.channel !== 'WhatsApp' || !m.sendSpec) return null;
  try {
    const s = JSON.parse(m.sendSpec);
    return s && s.wa && s.wa.name ? { name: String(s.wa.name), vars: Array.isArray(s.vars) ? s.vars : [] } : null;
  } catch { return null; }
}

// {{1}} {{2}} by their number, a named blank ({{name}}) in the order it stands
function fillBlanks(body, vars) {
  let next = 0;
  return String(body).replace(/\{\{\s*(\w+)\s*\}\}/g, (blank, key) => {
    const i = /^\d+$/.test(key) ? Number(key) - 1 : next++; // eslint-disable-line no-plusplus
    return vars[i] === undefined || vars[i] === null ? blank : String(vars[i]);
  });
}

// the words of each template name, as the template library has them (the approved one first)
async function templateBodies(names) {
  if (!names.length) return new Map();
  const found = await prisma.$queryRawUnsafe(
    `SELECT "waTemplateName" AS "name", "body" FROM "OutreachTemplate" WHERE "waTemplateName" IN (${names.map(() => '?').join(',')})
     ORDER BY ("waApprovalStatus" = 'approved') DESC, "updatedAt" DESC`, ...names,
  ).catch(() => []);
  const out = new Map();
  found.forEach((t) => { if (t.body && !out.has(t.name)) out.set(t.name, t.body); });
  return out;
}

// the decision mail says it in words (utils/feedbackSend.js candidateMail); a "Hold" mail is neither
const feedbackStep = (body) => (/has selected you/i.test(body || '') ? 'Selected' : /decided not to go ahead/i.test(body || '') ? 'Rejected' : '');

function fromMessage(m) {
  let step = STEP_WORD[m.stageTo] || '';
  let how = String(m.trigger || '').startsWith('Automatic') ? 'Automatic' : 'With the step change';
  if (!step && m.templateLabel === SELECTION_LABEL) { step = 'Selected'; how = 'Automatic'; }
  if (!step && m.template === 'INTERVIEW_FEEDBACK') { step = feedbackStep(m.body); how = 'Feedback sent'; }
  if (!step) return null;
  return {
    id: m.id, at: (m.sentAt || m.createdAt).toISOString(), candidateId: m.candidateId, applicationId: m.applicationId, step, channel: m.channel,
    status: m.status, reason: SENT.includes(m.status) ? '' : (m.lastError || m.statusDetail || ''), how, by: m.senderName || '', subject: m.subject || '', body: m.body || '',
    providerRef: m.providerRef || null, // for the WhatsApp-number rule below; never sent to the screen
    tpl: templateOf(m),
  };
}

async function collect(from, to) {
  const range = { gte: startOf(from), lt: new Date(startOf(to).getTime() + 86400000) };
  const msgs = await prisma.candidateMessage.findMany({
    where: { createdAt: range, OR: [{ stageTo: { in: ['SELECTED', 'REJECTED'] } }, { templateLabel: SELECTION_LABEL }, { template: 'INTERVIEW_FEEDBACK' }] },
    orderBy: { createdAt: 'desc' }, take: 20000,
  });
  const rows = msgs.map(fromMessage).filter(Boolean);

  await require('./messageSchedules').ensure(); // eslint-disable-line global-require
  const failed = await prisma.$queryRawUnsafe(
    `SELECT r."id", r."candidateId", r."applicationId", r."channel", r."reason", r."sendAt", r."createdBy", r."message" FROM "ScheduledReminder" r
     JOIN "MessageSchedule" s ON s."id" = r."scheduleId"
     WHERE s."trigger" = 'selection' AND r."status" = 'failed' AND (r."providerRef" IS NULL OR r."providerRef" = '') AND r."sendAt" >= ? AND r."sendAt" < ?`,
    range.gte.toISOString(), range.lt.toISOString(),
  );
  failed.forEach((r) => rows.push({
    id: r.id, at: new Date(r.sendAt).toISOString(), candidateId: r.candidateId, applicationId: r.applicationId, step: 'Selected', channel: r.channel,
    status: 'FAILED', reason: r.reason || '', how: 'Automatic', by: /^automatic/i.test(r.createdBy || '') ? '' : (r.createdBy || ''), subject: '', body: r.message || '',
  }));

  (await require('./selectionMail').sentBetween(range.gte.toISOString(), range.lt.toISOString())).forEach((r) => rows.push({ // eslint-disable-line global-require
    id: r.id, at: r.sentAt, candidateId: r.candidateId, applicationId: r.applicationId, step: 'Selected', channel: 'Email',
    status: 'SENT', reason: '', how: 'Selection mail (Send pressed)', by: r.sentByName || '', subject: r.subject || '', body: r.body || '',
  }));
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

async function list(user, qs = {}, { now = Date.now() } = {}) {
  const P = require('./permissions'); // eslint-disable-line global-require
  if (!user || P.isExternalLogin(user)) return { status: 403, error: 'Not available to this login.' };
  const to = isDay(qs.to) ? qs.to : istDay(now);
  const from = isDay(qs.from) ? qs.from : istDay(now - 29 * 86400000);
  if (from > to) return { status: 400, error: 'The From date is after the To date.' };

  let rows = await collect(from, to);
  // only the people this login already sees
  const { candidateWhere, applicationWhere, atsScopeOf } = require('./scope'); // eslint-disable-line global-require
  const names = new Map();
  for (const part of chunks([...new Set(rows.map((r) => r.candidateId).filter(Boolean))])) {
    // eslint-disable-next-line no-await-in-loop
    (await prisma.candidate.findMany({ where: { AND: [candidateWhere(user), { id: { in: part } }] }, select: { id: true, name: true } })).forEach((c) => names.set(c.id, c.name));
  }
  rows = rows.filter((r) => names.has(r.candidateId));
  // AN HR LOGIN (owner 2026-12-29: "only HR vi HR ki kanipinchali"): TeamLink's own hiring only, not a client job the same person is also on.
  // Those messages show whichever of our numbers they left from: they go from the default number, which HR does not hold. This list only.
  const hr = atsScopeOf(user).atsRole === 'HR';
  if (hr) {
    const own = new Set();
    for (const part of chunks([...new Set(rows.map((r) => r.applicationId).filter(Boolean))])) {
      // eslint-disable-next-line no-await-in-loop
      (await prisma.application.findMany({ where: { AND: [applicationWhere(user), { requirement: { internal: true } }, { id: { in: part } }] }, select: { id: true } })).forEach((a) => own.add(a.id));
    }
    rows = rows.filter((r) => own.has(r.applicationId));
  }
  rows = await require('./waNumbers').filterRows(user, rows, hr ? { keep: () => true } : {}); // eslint-disable-line global-require
  const jobs = new Map();
  for (const part of chunks([...new Set(rows.map((r) => r.applicationId).filter(Boolean))])) {
    // eslint-disable-next-line no-await-in-loop
    (await prisma.application.findMany({ where: { id: { in: part } }, select: { id: true, requirement: { select: { title: true } } } }))
      .forEach((a) => jobs.set(a.id, (a.requirement && a.requirement.title) || ''));
  }
  rows.forEach((r) => { r.candidate = names.get(r.candidateId); r.job = jobs.get(r.applicationId) || ''; r.result = resultGroup(r.status); });

  const text = String(qs.q || '').trim().toLowerCase();
  const step = ['Selected', 'Rejected'].includes(qs.step) ? qs.step : '';
  const channel = ['WhatsApp', 'SMS', 'Email'].includes(qs.channel) ? qs.channel : '';
  const base = rows.filter((r) => (!channel || r.channel === channel) && (!text || `${r.candidate} ${r.job}`.toLowerCase().includes(text)));
  const inStep = base.filter((r) => !step || r.step === step);
  const result = ['sent', 'failed', 'notsent', 'waiting'].includes(qs.result) ? qs.result : '';
  const shown = inStep.filter((r) => !result || r.result === result);
  const count = (l, k, v) => l.filter((r) => r[k] === v).length;
  const counts = {
    all: base.length, Selected: count(base, 'step', 'Selected'), Rejected: count(base, 'step', 'Rejected'),
    sent: count(inStep, 'result', 'sent'), failed: count(inStep, 'result', 'failed'), notsent: count(inStep, 'result', 'notsent'), waiting: count(inStep, 'result', 'waiting'),
  };

  const page = shown.slice(0, MAX_ROWS);
  const bodies = await templateBodies([...new Set(page.map((r) => r.tpl && r.tpl.name).filter(Boolean))]);
  const out = page.map(({ providerRef, tpl, waNumber, ...r }) => ({
    ...r,
    fromNumber: waNumber ? [waNumber.label, waNumber.displayNumber].filter(Boolean).join(' ') : '', // which of our numbers it left from
    template: tpl ? tpl.name : '',
    body: tpl && bodies.has(tpl.name) ? fillBlanks(bodies.get(tpl.name), tpl.vars) : r.body,
  }));
  const CA = require('./contactAccess'); // eslint-disable-line global-require
  const rule = await CA.ruleFor(user, 'candidates').catch(() => null);
  if (!rule || rule.mode === 'masked' || !rule.allowed) {
    out.forEach((r) => { ['body', 'subject', 'reason'].forEach((k) => { if (r[k]) r[k] = CA.scrubFor(r[k]); }); });
  }
  return { status: 200, from, to, counts, total: shown.length, rows: out };
}

module.exports = { list, feedbackStep, fromMessage, fillBlanks, templateOf, templateBodies };

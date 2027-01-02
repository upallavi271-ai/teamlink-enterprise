// ---------------------------------------------------------------------------
// SCHEDULE A WHATSAPP TO A TYPED NUMBER (2 Jan 2027). "I type a name and a number, pick a template, and it must go to them", so a person can see
// for themselves that a scheduled message really goes. At the set time it goes through the same WhatsApp send a candidate's schedule uses
// (scheduledReminders.whatsappSend: the template's blanks filled, the 24-hour rule, the STOP list, credits). No candidate is created.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const core = require('./messagingCore');
const TP = require('./schedTemplates');
const SR = require('./scheduledReminders');
const RN = require('./rejectionNote');
const OW = require('./ownWords');

const OWN = 'own'; // templateKey of "Write my own": the words are in "body"

const MAX_WAITING = 5; // per person, at one time
const MAX_A_DAY = 20; // per person, made today
const LATE_MS = 30 * 60 * 1000; // the server was down past the time: too old to send by itself
const TICK_MS = 30 * 1000;

const I = () => SR.internals;
let ready = null;
function ensure() {
  if (!ready) {
    ready = prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TypedMessageSchedule" (
      "id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "phone" TEXT NOT NULL, "templateKey" TEXT NOT NULL, "templateName" TEXT, "sendAt" TEXT NOT NULL,
      "status" TEXT NOT NULL, "detail" TEXT, "createdById" TEXT NOT NULL, "createdBy" TEXT, "createdAt" TEXT NOT NULL, "sentAt" TEXT, "body" TEXT)`)
      // a table made before "Write my own" gets the column; "duplicate column" on any later start is the expected answer
      .then(() => prisma.$executeRawUnsafe('ALTER TABLE "TypedMessageSchedule" ADD COLUMN "body" TEXT').catch((e) => { if (!/duplicate column/i.test(e.message)) throw e; }))
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const q = async (sql, ...p) => { await ensure(); return prisma.$queryRawUnsafe(sql, ...p); };
const x = async (sql, ...p) => { await ensure(); return prisma.$executeRawUnsafe(sql, ...p); };

const view = (r) => ({ id: r.id, name: r.name, phone: r.phone, template: r.templateName, sendAt: r.sendAt, status: r.status, detail: r.detail || '', sentAt: r.sentAt });

async function list(user) {
  const rows = await q('SELECT * FROM "TypedMessageSchedule" WHERE "createdById" = ? ORDER BY "createdAt" DESC LIMIT 10', user.id);
  return { status: 200, rows: rows.map(view) };
}

// mayCreate: the same people who may schedule a message to a candidate (the caller asks utils/messageSchedules.scopeOf)
async function create(user, b = {}, { mayCreate = false, now = new Date() } = {}) {
  if (!mayCreate) return { status: 403, error: 'Your login can read scheduled messages but not make them.' };
  const name = String(b.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  if (!name) return { status: 400, error: 'Type the name.' };
  const m = core.normalizeMobile(String(b.to || '').trim());
  if (!m.ok) return { status: 400, error: 'Type the 10 digit mobile number.' };
  const key = String(b.templateKey || '').trim() || OWN;
  let words = null;
  let tplName = 'Write my own';
  if (key === OWN) {
    words = String(b.body || '').trim();
    if (!words) return { status: 400, error: 'Type the message.' };
    if (words.length > OW.MAX_LENGTH) return { status: 400, error: `Keep the message under ${OW.MAX_LENGTH} characters.` };
  } else {
    const pk = await TP.pick(key, 'WhatsApp');
    if (pk.error) return { status: 400, error: pk.error };
    if (!pk.t || !TP.waSpec(pk.t, {})) return { status: 400, error: 'Pick a template marked "Meta approved".' };
    tplName = pk.t.name;
  }
  const at = new Date(`${String(b.date || '')}T${String(b.time || '')}:00+05:30`);
  if (Number.isNaN(at.getTime())) return { status: 400, error: 'Pick the date and time.' };
  if (at.getTime() < now.getTime() - 60 * 1000) return { status: 400, error: 'That time has passed. Pick a later time.' };
  if (at.getTime() > now.getTime() + 30 * I().DAY) return { status: 400, error: 'Pick a date within 30 days.' };
  const settings = await SR.loadSettings();
  const mins = I().istMinutes(at);
  if (mins < settings.earliestHour * 60 || mins >= settings.latestHour * 60) {
    return { status: 400, error: `Messages go only between ${settings.earliestHour}:00 and ${settings.latestHour}:00. Pick a time inside that.` };
  }
  const iso = at.toISOString();
  const [waiting] = await q('SELECT COUNT(*) AS n FROM "TypedMessageSchedule" WHERE "createdById" = ? AND "status" = \'planned\'', user.id);
  if (Number(waiting.n) >= MAX_WAITING) return { status: 409, error: `You already have ${MAX_WAITING} waiting. Cancel one first.` };
  const today = new Date(`${I().istDay(now)}T00:00:00+05:30`).toISOString();
  const [made] = await q('SELECT COUNT(*) AS n FROM "TypedMessageSchedule" WHERE "createdById" = ? AND "createdAt" >= ?', user.id, today);
  if (Number(made.n) >= MAX_A_DAY) return { status: 429, error: `At most ${MAX_A_DAY} typed numbers a day.` };
  const [same] = await q('SELECT COUNT(*) AS n FROM "TypedMessageSchedule" WHERE "phone" = ? AND "templateKey" = ? AND IFNULL("body",\'\') = ? AND "sendAt" = ? AND "status" IN (\'planned\',\'sending\')', m.e164, key, words || '', iso);
  if (Number(same.n)) return { status: 409, error: 'This same message is already waiting for this number at that time.' };
  const id = `ty_${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await x('INSERT INTO "TypedMessageSchedule" ("id","name","phone","templateKey","templateName","sendAt","status","createdById","createdBy","createdAt","body") VALUES (?,?,?,?,?,?,\'planned\',?,?,?,?)',
    id, name, m.e164, key, tplName, iso, user.id, user.name || null, now.toISOString(), words);
  await logAudit({ userId: user.id, actorName: user.name, action: 'Message scheduled to a typed number', entity: 'User', entityId: user.id, toValue: `${tplName} to ${name}, …${m.e164.slice(-4)}, ${I().stamp(iso)}` });
  return { status: 201, message: `Scheduled for ${I().stamp(iso)}.` };
}

async function cancel(user, id) {
  const n = await x('UPDATE "TypedMessageSchedule" SET "status" = \'cancelled\' WHERE "id" = ? AND "createdById" = ? AND "status" = \'planned\'', String(id), user.id);
  return n ? { status: 200, message: 'Cancelled.' } : { status: 409, error: 'It is not waiting any more.' };
}

const done = (id, status, detail) => x('UPDATE "TypedMessageSchedule" SET "status" = ?, "detail" = ?, "sentAt" = ? WHERE "id" = ?',
  status, detail ? String(detail).slice(0, 400) : null, status === 'sent' ? new Date().toISOString() : null, id);

async function sendOne(r) {
  const first = String(r.name).split(/\s+/)[0];
  const row = { candidateId: null, templateKey: r.templateName, createdById: r.createdById, idemKey: `typed:${r.id}` };
  const purpose = 'Scheduled message to a typed number';
  if (r.templateKey === OWN) {
    const text = require('./scheduledMessages').fill(r.body, { name: first, requirement: 'the job', client: 'the client', company: 'TeamLink', recruiter: r.createdBy || 'TeamLink' }); // eslint-disable-line global-require
    const sent = await I().whatsappSend(row, r.phone, text, purpose, await OW.carrier(text));
    return sent && sent.ok ? done(r.id, 'sent', null) : done(r.id, 'failed', (sent && sent.error) || 'WhatsApp did not accept it.');
  }
  const pk = await TP.pick(r.templateKey, 'WhatsApp');
  if (pk.error || !pk.t) return done(r.id, 'failed', pk.error || 'The template is not there any more.');
  // a typed number has no job or client: the same words the screen's preview shows, never a bare "-"
  const tk = TP.tokens({ name: first, requirement: 'the job', client: 'the client', company: 'TeamLink', recruiter: r.createdBy || 'TeamLink' }, { name: r.name });
  // "Application Closed" sits on a Meta template with no blanks, which arrives with the name and job empty: it goes on the same built-in
  // wording a real rejection does (utils/rejectionNote.js)
  let spec = TP.waSpec(pk.t, tk);
  if (spec && spec.name === 'candidate_rejection' && !spec.vars.length) spec = { name: RN.NAME, language: RN.LANGUAGE, vars: [String(r.name), 'applied-for'] };
  const res = await I().whatsappSend(row, r.phone, TP.render(pk.t.body, tk), purpose, spec);
  return res && res.ok ? done(r.id, 'sent', null) : done(r.id, 'failed', (res && res.error) || 'WhatsApp did not accept it.');
}

async function runDue({ now = new Date() } = {}) {
  const due = await q('SELECT * FROM "TypedMessageSchedule" WHERE "status" = \'planned\' AND "sendAt" <= ? ORDER BY "sendAt" LIMIT 10', now.toISOString());
  let sent = 0;
  for (const r of due) {
    // claimed by one pass only: a second pass (or a second server) finds it no longer 'planned'
    // eslint-disable-next-line no-await-in-loop
    const mine = await x('UPDATE "TypedMessageSchedule" SET "status" = \'sending\' WHERE "id" = ? AND "status" = \'planned\'', r.id);
    if (!mine) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    if (now.getTime() - new Date(r.sendAt).getTime() > LATE_MS) { await done(r.id, 'failed', 'The time passed while the server was not running, so it was not sent.'); continue; } // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    try { await sendOne(r); sent += 1; } catch (e) { await done(r.id, 'failed', e.message); } // eslint-disable-line no-await-in-loop
  }
  return { sent };
}

let TIMER = null;
function start() {
  if (I().sandboxOn() || TIMER) return;
  TIMER = setInterval(() => runDue().catch((e) => console.error('[typed-schedules]', e.message)), TICK_MS); // eslint-disable-line no-console
  if (TIMER.unref) TIMER.unref();
}

module.exports = { list, create, cancel, runDue, start };

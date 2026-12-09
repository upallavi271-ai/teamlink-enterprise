// ---------------------------------------------------------------------------
// "ASK THE BDE FOR AN UPDATE" (founder 2026-12-09: "recruiters ki, oka particular candidate gurinchi em ayina update kaavali antey, bde ki,
// ee profile yokka update kaavali, ani msg pampey laaga vundali").
//
// A Recruiter / TL (a login that does not book interviews) opens a candidate and presses "Ask the BDE for an update", with a line of what
// they want to know. That
//   * sends a bell (and a mail, when company mail is connected) to the job's client manager - the client's BDE, else the BDE of the job's
//     desk, else the BDE TL (the same people utils/interviewRequest.js asks to book) - with the candidate's name, the job and the line typed,
//     never a phone, an email or a salary,
//   * puts "Give the update" on that BDE's follow-ups for today,
//   * shows on the candidate: "Update asked by <name>, <when>: <line>" until the BDE answers.
// The BDE answers on the same candidate; the asker gets a bell with the answer and the BDE's follow-up is closed.
// Nothing new in the schema: an ask and an answer are audit rows (actions below).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const IR = require('./interviewRequest');

const ASK = 'Profile update asked';
const ANSWER = 'Profile update answered';
const PURPOSE = 'Update request';
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

async function loadApp(appId) {
  return prisma.application.findUnique({
    where: { id: appId },
    include: { candidate: { select: { id: true, name: true } }, requirement: { include: { client: true } } },
  });
}
const jobOf = (r) => (r ? (r.reqCode ? `${r.reqCode} · ${r.title}` : r.title) || 'the job' : 'the job');

// The asks on one application (last 60 days), newest first, each with its answer (or null).
async function threadOf(appId) {
  const since = new Date(Date.now() - 60 * 86400000);
  const rows = await prisma.auditLog.findMany({
    where: { entity: 'Application', entityId: appId, action: { in: [ASK, ANSWER] }, createdAt: { gte: since } },
    select: { id: true, action: true, userId: true, actorName: true, reason: true, createdAt: true }, orderBy: { createdAt: 'asc' },
  });
  const asks = new Map();
  rows.forEach((r) => {
    const j = parse(r.reason);
    if (r.action === ASK) asks.set(r.id, { id: r.id, byId: r.userId || null, by: r.actorName || '', at: r.createdAt, note: j.note || '', to: j.to || [], answer: null });
    else if (j.askId && asks.has(j.askId)) asks.get(j.askId).answer = { by: r.actorName || '', at: r.createdAt, text: j.text || '' };
  });
  return [...asks.values()].reverse();
}

async function rolesFor(user, app) {
  const { can } = require('./permissions'); // eslint-disable-line global-require
  const books = await can(user, 'ats', 'interviews', 'Schedule Interview', 'create');
  const to = app && app.requirement ? await IR.recipientsFor(app.requirement) : { ids: [] };
  const isRecipient = to.ids.includes(user.id);
  return {
    canAsk: !books && !isRecipient && !(app.requirement && app.requirement.internal),
    canAnswer: isRecipient || books,
    to,
  };
}

async function state(user, appId) {
  const app = await loadApp(appId);
  if (!app) return { status: 404, body: { error: 'Application not found' } };
  const r = await rolesFor(user, app);
  return { status: 200, body: { canAsk: r.canAsk, canAnswer: r.canAnswer, asks: await threadOf(appId) } };
}

async function mail(people, title, text) {
  try {
    const ch = await require('./messaging').channelStatus().catch(() => ({})); // eslint-disable-line global-require
    if (!(ch.Email && ch.Email.configured)) return 0;
    let n = 0;
    for (const p of people) {
      if (!p.email) continue; // eslint-disable-line no-continue
      // eslint-disable-next-line no-await-in-loop
      const m = await require('./interviewNotices').mailTo(p.email, title, `Hello ${p.name},\n\n${text}\n\n- TeamLink`); // eslint-disable-line global-require
      if (m && m.ok) n += 1;
    }
    return n;
  } catch { return 0; }
}

async function ask(user, appId, noteIn) {
  const { logAudit } = require('./audit'); // eslint-disable-line global-require
  const app = await loadApp(appId);
  if (!app) return { status: 404, body: { error: 'Application not found' } };
  const roles = await rolesFor(user, app);
  if (!roles.canAsk) return { status: 403, body: { error: roles.canAnswer ? 'You are the client manager for this candidate: you give the update.' : "This action isn't included in your role's permissions" } };
  const note = clean(noteIn, 500);
  if (!note) return { status: 400, body: { error: 'Write what update you need.' } };
  // one open ask per person per candidate: a second press while it waits says so
  const open = (await threadOf(app.id)).find((a) => a.byId === user.id && !a.answer);
  if (open) return { status: 200, body: { ok: true, already: true, message: 'You have already asked. The client manager has not answered yet.' } };
  const people = roles.to.ids.length ? await prisma.user.findMany({ where: { id: { in: roles.to.ids }, status: 'Active' }, select: { id: true, name: true, email: true } }) : [];
  const target = people.filter((p) => p.id !== user.id);
  const name = app.candidate ? app.candidate.name : 'a candidate';
  const r = app.requirement || {};
  const client = (r.client && r.client.name) || '';
  const title = `Update needed: ${name}`;
  const line = `${user.name} asks for an update on ${name} - ${jobOf(r)}${client ? ` (${client})` : ''}:\n"${note}"`;
  for (const p of target) {
    // eslint-disable-next-line no-await-in-loop
    await prisma.notification.create({ data: { userId: p.id, title, message: `${line}\nOpen: /candidates/${app.candidateId}`, channel: 'In-App', recipient: `update-ask|${app.id}|${p.id}`, status: 'Sent' } });
  }
  const mailed = await mail(target, title, `${line}\n\nOpen TeamLink -> the candidate -> Give the update.`);
  // the BDE's follow-ups: "Give the update", today
  try {
    const owner = target[0];
    if (owner) {
      const FU = require('./followups'); // eslint-disable-line global-require
      const names = await FU.resolveNames([r]);
      const snap = FU.chainSnapshot(app, r, names);
      await prisma.applicationFollowUp.create({
        data: {
          applicationId: app.id, candidateId: app.candidateId, requirementId: app.requirementId, ...snap,
          ownerUserId: owner.id, ownerName: owner.name, ownerRole: 'BDE',
          purpose: PURPOSE, nextAction: 'Give the update', dueDate: istDay(), notes: `${user.name} asked: ${note}`.slice(0, 4000),
          createdById: user.id, createdByName: user.name,
        },
      });
    }
  } catch (err) { console.error('[update ask] follow-up not written:', err.message); } // eslint-disable-line no-console
  await logAudit({ userId: user.id, actorName: user.name, action: ASK, entity: 'Application', entityId: app.id, fromValue: String(app.candidateId), toValue: target.map((p) => p.name).join(', ') || null, reason: JSON.stringify({ note, to: target.map((p) => p.name), via: roles.to.via }) });
  const who = target.map((p) => p.name);
  return {
    status: 201,
    body: { ok: true, told: who, mailed, message: who.length ? `Sent to ${who.join(', ')}.` : 'Saved. No client manager is named for this requirement yet, so nobody was told.' },
  };
}

async function answer(user, appId, askId, textIn) {
  const { logAudit } = require('./audit'); // eslint-disable-line global-require
  const app = await loadApp(appId);
  if (!app) return { status: 404, body: { error: 'Application not found' } };
  const roles = await rolesFor(user, app);
  if (!roles.canAnswer) return { status: 403, body: { error: 'Only the client manager (BDE) answers this.' } };
  const text = clean(textIn, 1000);
  if (!text) return { status: 400, body: { error: 'Write the update.' } };
  const a = (await threadOf(app.id)).find((x) => x.id === askId);
  if (!a) return { status: 404, body: { error: 'That request was not found.' } };
  if (a.answer) return { status: 409, body: { error: `Already answered by ${a.answer.by}.` } };
  const name = app.candidate ? app.candidate.name : 'the candidate';
  const r = app.requirement || {};
  const title = `Update on ${name}`;
  const line = `${user.name} answered your question on ${name} - ${jobOf(r)}:\n"${text}"`;
  if (a.byId && a.byId !== user.id) {
    await prisma.notification.create({ data: { userId: a.byId, title, message: `${line}\nOpen: /candidates/${app.candidateId}`, channel: 'In-App', recipient: `update-answer|${app.id}|${a.byId}`, status: 'Sent' } });
    const asker = await prisma.user.findUnique({ where: { id: a.byId }, select: { id: true, name: true, email: true } }).catch(() => null);
    if (asker) await mail([asker], title, line);
  }
  // close the BDE's "Give the update" follow-up(s) for this candidate
  await prisma.applicationFollowUp.updateMany({
    where: { applicationId: app.id, purpose: PURPOSE, completedAt: null },
    data: { completedAt: new Date(), completedById: user.id, completedNote: `Update given: ${text}`.slice(0, 1000), outcome: 'Update given' },
  }).catch(() => {});
  await logAudit({ userId: user.id, actorName: user.name, action: ANSWER, entity: 'Application', entityId: app.id, fromValue: String(app.candidateId), toValue: a.by || null, reason: JSON.stringify({ askId, text }) });
  return { status: 201, body: { ok: true, message: `Sent to ${a.by || 'the person who asked'}.` } };
}

module.exports = { ASK, ANSWER, threadOf, state, ask, answer };

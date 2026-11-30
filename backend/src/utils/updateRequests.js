// ---------------------------------------------------------------------------
// ASK FOR AN UPDATE, UP THE CHAIN (founder 2026-11-30: "interview ayyindha ledha, selected ah kaadha, profile shortlisted ah kaadha ilaantivi
// konni times late avuthunnai kadha, oka 2 days kanna ekkuva late ithey, recruiters TL ki ahh update kosam raise chesthey, TL ahh update BDE ki
// raise chestharu, appudu client ki raise chestharu").
//
// When a person's step has not moved for more than LATE_DAYS (2) days at a step that waits on someone else (TL check ... interview, selected,
// offer), the profile offers "Ask for update":
//   recruiter -> their team lead     the TL gets a follow-up task due today + a bell notice
//   team lead -> the client's BDE    (a TL may forward a recruiter's question, or ask on their own)
//   BDE       -> "Asked the client"  recorded on the task; the asker is told
// Whoever holds the question answers it: the task closes with the answer and everybody on the chain (the asker first) gets it.
// The tasks are ordinary follow-ups (purpose "Update request", owner role TL / BDE), so they also sit in each person's Follow-ups list, and
// they never move a profile's seat or credit (a TL / BDE follow-up is not a recruiter's - utils/workers.js, utils/applicationSeat.js).
// ---------------------------------------------------------------------------
const prisma = require('../db');

const PURPOSE = 'Update request';
const LATE_DAYS = 2;
const WAITING = ['TL_REVIEW', 'WITH_BDE', 'BDE_APPROVED', 'SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
const STEP_WORD = {
  TL_REVIEW: 'the team lead check', WITH_BDE: 'the BDE check', BDE_APPROVED: 'sending to the client', SHARED_WITH_CLIENT: "the client's answer on the profile",
  CLIENT_REVIEW: "the client's answer on the profile", CLIENT_SHORTLISTED: 'the interview date', INTERVIEW_SCHEDULED: 'whether the interview happened',
  INTERVIEW_COMPLETED: "the client's decision after the interview", SELECTED: 'the offer and joining date', OFFER: 'the offer answer', OFFER_ACCEPTED: 'the joining date',
};
const LEFT = ['Exited', 'Relieved', 'Terminated', 'Exit Process', 'Absconded'];
const IST = 330 * 60000;
const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const dmy = (d) => new Date(new Date(d).getTime() + IST).toISOString().slice(0, 10).split('-').reverse().join('-');

function roleOf(user) {
  const r = String(user.atsRole || user.role || '').toUpperCase();
  if (['SUPER_ADMIN', 'ADMIN'].includes(String(user.role || '').toUpperCase()) || r === 'ADMIN') return 'admin';
  if (r === 'BDE' || (r === 'TL' && String(user.atsDepartment || '').toUpperCase() === 'BDE')) return 'bde';
  if (r === 'TL' || r === 'STL') return 'tl';
  if (r === 'RECRUITER') return 'recruiter';
  return 'other';
}
async function activeUser(id) {
  if (!id) return null;
  const u = await prisma.user.findFirst({ where: { id, status: 'Active' }, select: { id: true, name: true } });
  if (!u) return null;
  const e = await prisma.employee.findFirst({ where: { userId: id }, select: { employmentStatus: true } });
  return e && LEFT.includes(e.employmentStatus) ? null : u;
}
// the candidate's team lead: the one on their latest follow-up (it follows the recruiter's seat), else the job's
async function tlOf(app) {
  const fu = await prisma.applicationFollowUp.findFirst({ where: { applicationId: app.id, tlUserId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { tlUserId: true } });
  return (await activeUser(fu && fu.tlUserId)) || (await activeUser(app.requirement && app.requirement.tlId));
}
// the client's BDE: the job's, else the client's owner, else a BDE TL
async function bdeOf(app) {
  const r = app.requirement || {};
  let byName = null;
  if (!r.bdeId && r.client && r.client.bdeOwner) { const u = await prisma.user.findFirst({ where: { name: r.client.bdeOwner, status: 'Active' }, select: { id: true } }); byName = u ? u.id : null; }
  const direct = (await activeUser(r.bdeId)) || (await activeUser(byName));
  if (direct) return direct;
  const tls = await prisma.user.findMany({ where: { status: 'Active', atsRole: 'TL', atsDepartment: 'BDE' }, select: { id: true, name: true } });
  for (const t of tls) { const u = await activeUser(t.id); if (u) return u; } // eslint-disable-line no-await-in-loop
  return null;
}
const tagOf = (notes, key) => { const m = new RegExp(`^${key}: (.+)$`, 'm').exec(notes || ''); return m ? m[1].trim() : null; };

async function loadApp(id) {
  return prisma.application.findUnique({
    where: { id },
    select: {
      id: true, candidateId: true, requirementId: true, stage: true, createdAt: true, ownerRecruiterId: true,
      candidate: { select: { name: true } },
      requirement: { select: { id: true, title: true, tlId: true, bdeId: true, client: { select: { name: true, bdeOwner: true } } } },
    },
  });
}
async function lastMoveOf(app) {
  const ev = await prisma.applicationStageEvent.findFirst({ where: { applicationId: app.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  return ev ? ev.createdAt : app.createdAt;
}
async function chainOf(appId) {
  return prisma.applicationFollowUp.findMany({ where: { applicationId: appId, purpose: PURPOSE }, orderBy: { createdAt: 'asc' } });
}

// GET: what the profile shows
async function stateFor(appId, user) {
  const app = await loadApp(appId);
  if (!app) return null;
  const since = await lastMoveOf(app);
  const waitingDays = Math.floor((Date.now() - new Date(since).getTime()) / 86400000);
  const rows = await chainOf(app.id);
  const open = rows.filter((r) => !r.completedAt);
  const role = roleOf(user);
  const mine = open.find((r) => r.ownerUserId === user.id) || (role === 'admin' ? open[0] : null) || null;
  const late = WAITING.includes(app.stage) && waitingDays >= LATE_DAYS;
  const askTo = role === 'tl' ? 'BDE' : (role === 'bde' ? null : 'TL');
  return {
    stage: app.stage, waitingDays, lateAfter: LATE_DAYS, late, about: STEP_WORD[app.stage] || null,
    canAsk: late && !open.length && !!askTo, askTo,
    open: open.map((r) => ({ id: r.id, with: r.ownerName, role: r.ownerRole, askedBy: tagOf(r.notes, 'Asked by'), question: tagOf(r.notes, 'Question'), since: r.createdAt, log: (r.notes || '').split('\n').filter((l) => /^\d{2}-\d{2}-\d{4} /.test(l)) })),
    mine: mine ? { id: mine.id, canForward: role === 'tl' || role === 'admin', canAskClient: role === 'bde' || role === 'admin' } : null,
    history: rows.filter((r) => r.completedAt).slice(-6).reverse().map((r) => ({ id: r.id, by: r.ownerName, role: r.ownerRole, answer: r.completedNote, at: r.completedAt, question: tagOf(r.notes, 'Question') })),
  };
}

async function newTask(app, owner, ownerRole, { question, askedBy, askedById, root, actor }) {
  const due = todayIst();
  const t = await prisma.applicationFollowUp.create({ data: {
    applicationId: app.id, candidateId: app.candidateId, requirementId: app.requirementId,
    ownerUserId: owner.id, ownerName: owner.name, ownerRole, purpose: PURPOSE, dueDate: due, nextFollowUpAt: due,
    nextAction: `Give the update on ${app.candidate ? app.candidate.name : 'this candidate'}: ${STEP_WORD[app.stage] || 'the latest step'}`,
    notes: [`Question: ${question}`, `Asked by: ${askedBy}`, `Asked by id: ${askedById}`, ...(root ? [`Request: ${root}`] : [])].join('\n'),
    outcome: 'Waiting for an update', createdById: actor.id, createdByName: actor.name,
  } });
  if (!root) await prisma.applicationFollowUp.update({ where: { id: t.id }, data: { notes: `${t.notes}\nRequest: ${t.id}` } });
  return t;
}
async function tell(ids, title, message, app) {
  try {
    const N = require('./notify'); // eslint-disable-line global-require
    await N.notifyUsers(ids, { title, message, open: `/candidates/${app.candidateId}?app=${app.id}` });
  } catch (e) { console.error('[update-request] notice', e.message); } // eslint-disable-line no-console
}

// POST ask: a recruiter asks their TL; a TL asks the BDE
async function ask(appId, user, note) {
  const app = await loadApp(appId);
  if (!app) return { status: 404, error: 'Candidate not found.' };
  const st = await stateFor(appId, user);
  if (!st.late) return { status: 409, error: `The step moved ${st.waitingDays} day(s) ago. You can ask for an update when it has waited more than ${LATE_DAYS} days.` };
  if (st.open.length) return { status: 409, error: `An update is already asked and waiting with ${st.open[0].with}.` };
  const role = roleOf(user);
  if (role === 'bde') return { status: 409, error: 'You are the BDE: ask the client, then answer here.' };
  const to = role === 'tl' ? await bdeOf(app) : await tlOf(app);
  if (!to) return { status: 409, error: role === 'tl' ? 'No BDE is on this client yet.' : 'No team lead is on this candidate yet.' };
  const name = app.candidate ? app.candidate.name : 'this candidate';
  const question = String(note || '').trim().slice(0, 500) || `What is the update on ${name} (${app.requirement && app.requirement.client ? app.requirement.client.name : ''}): ${st.about || 'the latest step'}?`;
  const t = await newTask(app, to, role === 'tl' ? 'BDE' : 'TL', { question, askedBy: user.name, askedById: user.id, root: null, actor: user });
  await tell([to.id], `Update asked: ${name}`, `${user.name} asks: ${question} (waiting ${st.waitingDays} days)`, app);
  return { ok: true, message: `Asked ${to.name} for the update.`, taskId: t.id };
}

async function heldTask(fuId, user) {
  const t = await prisma.applicationFollowUp.findUnique({ where: { id: fuId } });
  if (!t || t.purpose !== PURPOSE) return { status: 404, error: 'That request was not found.' };
  if (t.completedAt) return { status: 409, error: 'That request is already answered.' };
  if (t.ownerUserId !== user.id && roleOf(user) !== 'admin') return { status: 403, error: `This question is with ${t.ownerName}.` };
  return { t };
}

// POST forward: the TL passes the question to the client's BDE
async function forward(fuId, user, note) {
  const h = await heldTask(fuId, user); if (!h.t) return h;
  const app = await loadApp(h.t.applicationId);
  const to = await bdeOf(app);
  if (!to) return { status: 409, error: 'No BDE is on this client yet.' };
  const extra = String(note || '').trim().slice(0, 300);
  await prisma.applicationFollowUp.update({ where: { id: h.t.id }, data: { completedAt: new Date(), completedById: user.id, completedNote: `Forwarded to the BDE ${to.name}${extra ? `: ${extra}` : ''}`, outcome: 'Forwarded to the BDE' } });
  const question = tagOf(h.t.notes, 'Question');
  await newTask(app, to, 'BDE', { question: extra ? `${question} (${user.name}: ${extra})` : question, askedBy: tagOf(h.t.notes, 'Asked by') || user.name, askedById: tagOf(h.t.notes, 'Asked by id') || user.id, root: tagOf(h.t.notes, 'Request') || h.t.id, actor: user });
  const name = app.candidate ? app.candidate.name : 'the candidate';
  await tell([to.id], `Update asked: ${name}`, `${user.name} forwards: ${question}`, app);
  await tell([tagOf(h.t.notes, 'Asked by id')], `Update on ${name}: asked the BDE`, `${user.name} passed your question to the BDE ${to.name}.`, app);
  return { ok: true, message: `Forwarded to ${to.name}.` };
}

// POST client: the BDE records that the client was asked (the task stays open for the answer)
async function askedClient(fuId, user, note) {
  const h = await heldTask(fuId, user); if (!h.t) return h;
  const app = await loadApp(h.t.applicationId);
  const line = `${dmy(new Date())} Asked the client${note ? `: ${String(note).trim().slice(0, 300)}` : ''} (${user.name})`;
  await prisma.applicationFollowUp.update({ where: { id: h.t.id }, data: { notes: `${h.t.notes}\n${line}`, outcome: 'Asked the client' } });
  const name = app.candidate ? app.candidate.name : 'the candidate';
  await tell([tagOf(h.t.notes, 'Asked by id')], `Update on ${name}: client asked`, `${user.name} has asked the client. You will get the answer here.`, app);
  return { ok: true, message: 'Saved: the client is asked. Answer here when they reply.' };
}

// POST answer: whoever holds the question answers; everybody on the chain is told
async function answer(fuId, user, text) {
  const h = await heldTask(fuId, user); if (!h.t) return h;
  const words = String(text || '').trim().slice(0, 1000);
  if (words.length < 3) return { status: 400, error: 'Write the update.' };
  const app = await loadApp(h.t.applicationId);
  await prisma.applicationFollowUp.update({ where: { id: h.t.id }, data: { completedAt: new Date(), completedById: user.id, completedNote: words, outcome: 'Answered', lastContactedAt: new Date() } });
  const root = tagOf(h.t.notes, 'Request') || h.t.id;
  const chain = (await chainOf(app.id)).filter((r) => (tagOf(r.notes, 'Request') || r.id) === root);
  // THE ANSWER GOES TO THE TL AND THE RECRUITER, AND THE RECRUITER TELLS THE CANDIDATE (founder 2026-11-30: "valalu update isthey, TL ki,
  // recruiter ki vellali, recruiter check cheskoni, candidate ki inform chestharu"): everybody on the chain and the candidate's TL are told,
  // and the candidate's recruiter gets a task due today, "Tell <name> the update", on their own seat (so nothing moves seat or credit).
  const tl = await tlOf(app);
  const rec = (await activeUser(app.ownerRecruiterId)) || (await activeUser(tagOf(chain[0] ? chain[0].notes : h.t.notes, 'Asked by id')));
  const ids = [tagOf(h.t.notes, 'Asked by id'), ...chain.map((r) => r.ownerUserId), tl && tl.id, rec && rec.id].filter((x) => x && x !== user.id);
  const name = app.candidate ? app.candidate.name : 'the candidate';
  await tell(ids, `Update on ${name}`, `${user.name}: ${words}`, app);
  if (rec) {
    const seat = await prisma.positionAssignment.findFirst({ where: { employee: { userId: rec.id }, toDate: null, position: { kind: 'RECRUITER' } }, select: { positionId: true, position: { select: { code: true } } } });
    // the seat goes on the task only when it IS the profile's seat already (a task never moves a profile to another seat)
    const SEAT = require('./applicationSeat'); // eslint-disable-line global-require
    const cur = SEAT.seatOfApp(app.id);
    const seatOk = !!seat && (!cur || SEAT.normSeat(seat.position.code) === cur);
    const due = todayIst();
    await prisma.applicationFollowUp.create({ data: {
      applicationId: app.id, candidateId: app.candidateId, requirementId: app.requirementId,
      ownerUserId: rec.id, ownerName: rec.name, ownerRole: 'Recruiter', ...(seatOk ? { ownerPositionId: seat.positionId, ownerPositionCode: seat.position.code } : {}),
      ...(tl ? { tlUserId: tl.id, tlName: tl.name } : {}),
      purpose: 'Tell the candidate the update', dueDate: due, nextFollowUpAt: due, nextAction: `Tell ${name} the update`,
      notes: `Update from ${user.name}: ${words}
Check it and tell ${name}.
Request: ${root}`, outcome: 'Update received', createdById: user.id, createdByName: user.name,
    } });
  }
  return { ok: true, message: `Saved. The update went to ${[tl && tl.name, rec && rec.name].filter(Boolean).join(' and ') || 'everyone who asked'}${rec ? `; ${rec.name} has a task to tell ${name}` : ''}.` };
}

module.exports = { stateFor, ask, forward, askedClient, answer, PURPOSE, LATE_DAYS };

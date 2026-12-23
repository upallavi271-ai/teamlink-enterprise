// WHAT ONLY TEAMLINK KNOWS, FOR THE JOB PORTAL'S TL DASHBOARD (founder 2026-12-22): who said they are interested on WhatsApp
// (Omni-channel assistant and Green Start), who registered through an Omni-channel form link or the chatbot, the interviews and
// joinings on the ATS, and the same by day. Counts only: no candidate's name or number leaves here. Read-only.
const prisma = require('../db');

const DAYS = 190; // enough for six whole months
const DONE = ['COMPLETED', 'PENDING_FEEDBACK', 'FEEDBACK_SUBMITTED', 'FEEDBACK_SENT'];
const SELECTED = /^(SELECTED|OFFER|JOINED|ONBOARD)/;

const istDay = (v) => new Date(new Date(v).getTime() + 330 * 60000).toISOString().slice(0, 10);
const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
// a table of a feature that was never switched on does not exist yet: that is a count of nothing, not a failure
const rows = (sql, ...a) => prisma.$queryRawUnsafe(sql, ...a).catch((e) => { if (/no such (table|column)/i.test(e.message)) return []; throw e; });

let kept = null; // { at, p }: the reading is the slow part; every filter within five minutes is counted from the same one
function read(now) {
  if (!kept || now - kept.at > 5 * 60000) {
    const mine = { at: now, p: readAll() };
    kept = mine;
    mine.p.catch(() => { if (kept === mine) kept = null; });
  }
  return kept.p;
}

async function readAll() {
  return {
    omni: await rows(`SELECT "e164", "updatedAt" FROM "OmniWaConv" WHERE "collected" LIKE '%"interested":true%' AND coalesce("personType",'CANDIDATE') NOT IN ('EMPLOYEE','CLIENT')`),
    green: await rows(`SELECT "phone", "lastAt" FROM "GsReply" WHERE "said" = 'yes'`),
    waForms: await rows('SELECT "updatedAt" FROM "OmniWaCandForm" WHERE "submits" > 0'),
    webForms: await rows('SELECT "at" FROM "OmniFormSubmission"'),
    chat: await prisma.candidate.findMany({ where: { OR: [{ source: { contains: 'whatsapp' } }, { source: { contains: 'chat' } }] }, select: { createdAt: true } }),
    apps: await prisma.application.findMany({ select: { stage: true, ownerRecruiterId: true, createdAt: true, interviewAt: true, interviewStatus: true, joinedAt: true } }),
    users: await prisma.user.findMany({ select: { id: true, email: true, employee: { select: { email: true } } } }),
  };
}

/*
 * from / to: India days, both included. emails: only these recruiters' applications (null = everybody's). A WhatsApp
 * answer or a form is nobody's in particular, so with recruiters chosen those three figures are null, not zero.
 */
async function analytics({ from = '', to = '', emails = null } = {}, now = Date.now()) {
  const data = await read(now);
  const dated = !!(from || to);
  const inRange = (at) => {
    if (!dated) return true;
    const t = new Date(at).getTime();
    if (!Number.isFinite(t)) return false;
    const d = istDay(t);
    return (!from || d >= from) && (!to || d <= to);
  };
  const since = now - DAYS * 86400000;
  const days = {};
  const bump = (at, key) => {
    const t = new Date(at).getTime();
    if (!Number.isFinite(t) || t < since || t > now || !inRange(t)) return;
    const d = istDay(t);
    days[d] = days[d] || {};
    days[d][key] = (days[d][key] || 0) + 1;
  };

  const emailsOf = (u) => [u.email, u.employee && u.employee.email].filter(Boolean).map((e) => e.toLowerCase());
  const wanted = emails ? new Set(data.users.filter((u) => emailsOf(u).some((e) => emails.includes(e))).map((u) => u.id)) : null;

  let interested = null, omniRegistrations = null, chatbot = null;
  if (!wanted) {
    // interested on WhatsApp: a person once, however many times they said it
    const omniSet = new Set(data.omni.filter((x) => inRange(Number(x.updatedAt))).map((x) => last10(x.e164)).filter(Boolean));
    const greenSet = new Set(data.green.filter((x) => inRange(Number(x.lastAt))).map((x) => last10(x.phone)).filter(Boolean));
    interested = { total: new Set([...omniSet, ...greenSet]).size, omni: omniSet.size, greenStart: greenSet.size };
    // registered through a link the assistant or Omni-channel gave
    const forms = [...data.waForms.map((x) => Number(x.updatedAt)), ...data.webForms.map((x) => x.at)].filter(inRange);
    forms.forEach((at) => bump(at, 'omniReg'));
    omniRegistrations = forms.length;
    const chat = data.chat.filter((c) => inRange(c.createdAt));
    chat.forEach((c) => bump(c.createdAt, 'chatbot'));
    chatbot = chat.length;
  }

  const blank = () => ({ scheduled: 0, completed: 0, noShow: 0, cancelled: 0, upcoming: 0, selected: 0, joined: 0 });
  const total = blank();
  const by = new Map();
  const funnel = { applications: 0, interview: 0, selected: 0, joined: 0 };
  for (const a of data.apps) {
    if (wanted && !wanted.has(a.ownerRecruiterId)) continue;
    const mine = a.ownerRecruiterId ? (by.get(a.ownerRecruiterId) || by.set(a.ownerRecruiterId, blank()).get(a.ownerRecruiterId)) : null;
    const add = (k) => { total[k] += 1; if (mine) mine[k] += 1; };
    const joined = a.stage === 'JOINED';
    // the funnel follows the applications made in the period; interviews and joinings are counted on their own day
    if (inRange(a.createdAt)) {
      funnel.applications += 1;
      if (a.interviewAt || SELECTED.test(a.stage)) funnel.interview += 1;
      if (SELECTED.test(a.stage)) funnel.selected += 1;
      if (joined) funnel.joined += 1;
      if (SELECTED.test(a.stage)) add('selected');
    }
    if (joined && (dated ? a.joinedAt && inRange(a.joinedAt) : true)) { add('joined'); if (a.joinedAt) bump(a.joinedAt, 'joined'); }
    if (!a.interviewAt || !inRange(a.interviewAt)) continue;
    add('scheduled');
    bump(a.interviewAt, 'interviews');
    const s = String(a.interviewStatus || '');
    if (DONE.includes(s)) add('completed');
    else if (s === 'NO_SHOW') add('noShow');
    else if (s === 'CANCELLED') add('cancelled');
    else if (new Date(a.interviewAt).getTime() > now) add('upcoming');
  }

  const recruiters = data.users.filter((u) => by.has(u.id)).map((u) => ({ emails: emailsOf(u), ...by.get(u.id) }));
  return { ok: true, interested, omniRegistrations, chatbot, interviews: total, funnel, recruiters, days };
}

module.exports = { analytics };

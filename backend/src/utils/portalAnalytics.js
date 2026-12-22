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

let kept = null; // { at, p }: every lead opening the dashboard within five minutes gets the same count
function analytics(now = Date.now()) {
  if (!kept || now - kept.at > 5 * 60000) {
    const mine = { at: now, p: count(now) };
    kept = mine;
    mine.p.catch(() => { if (kept === mine) kept = null; });
  }
  return kept.p;
}

async function count(now) {
  const from = new Date(now - DAYS * 86400000);
  const days = {};
  const bump = (at, key) => {
    const t = new Date(at).getTime();
    if (!Number.isFinite(t) || t < from.getTime() || t > now) return;
    const d = istDay(t);
    days[d] = days[d] || {};
    days[d][key] = (days[d][key] || 0) + 1;
  };

  // interested on WhatsApp: a person once, however many times they said it
  const omni = await rows(`SELECT "e164", "updatedAt" FROM "OmniWaConv" WHERE "collected" LIKE '%"interested":true%' AND coalesce("personType",'CANDIDATE') NOT IN ('EMPLOYEE','CLIENT')`);
  const green = await rows(`SELECT "phone", "lastAt" FROM "GsReply" WHERE "said" = 'yes'`);
  const omniSet = new Set(omni.map((x) => last10(x.e164)).filter(Boolean));
  const greenSet = new Set(green.map((x) => last10(x.phone)).filter(Boolean));
  const interestedSet = new Set([...omniSet, ...greenSet]);

  // registered through a link the assistant or Omni-channel gave
  const waForms = await rows('SELECT "updatedAt" FROM "OmniWaCandForm" WHERE "submits" > 0');
  const webForms = await rows('SELECT "at" FROM "OmniFormSubmission"');
  waForms.forEach((x) => bump(Number(x.updatedAt), 'omniReg'));
  webForms.forEach((x) => bump(x.at, 'omniReg'));

  const chat = await prisma.candidate.findMany({ where: { OR: [{ source: { contains: 'whatsapp' } }, { source: { contains: 'chat' } }] }, select: { createdAt: true } });
  chat.forEach((c) => bump(c.createdAt, 'chatbot'));

  const apps = await prisma.application.findMany({ select: { stage: true, ownerRecruiterId: true, interviewAt: true, interviewStatus: true, joinedAt: true } });
  const blank = () => ({ scheduled: 0, completed: 0, noShow: 0, cancelled: 0, upcoming: 0, selected: 0, joined: 0 });
  const total = blank();
  const by = new Map();
  const funnel = { applications: apps.length, interview: 0, selected: 0, joined: 0 };
  for (const a of apps) {
    const mine = a.ownerRecruiterId ? (by.get(a.ownerRecruiterId) || by.set(a.ownerRecruiterId, blank()).get(a.ownerRecruiterId)) : null;
    const add = (k) => { total[k] += 1; if (mine) mine[k] += 1; };
    const joined = a.stage === 'JOINED';
    if (a.interviewAt || joined || SELECTED.test(a.stage)) funnel.interview += 1;
    if (SELECTED.test(a.stage)) { funnel.selected += 1; add('selected'); }
    if (joined) { funnel.joined += 1; add('joined'); if (a.joinedAt) bump(a.joinedAt, 'joined'); }
    if (!a.interviewAt) continue;
    add('scheduled');
    bump(a.interviewAt, 'interviews');
    const s = String(a.interviewStatus || '');
    if (DONE.includes(s)) add('completed');
    else if (s === 'NO_SHOW') add('noShow');
    else if (s === 'CANCELLED') add('cancelled');
    else if (new Date(a.interviewAt).getTime() > now) add('upcoming');
  }

  const users = by.size ? await prisma.user.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, email: true, employee: { select: { email: true } } } }) : [];
  const recruiters = users.map((u) => ({ emails: [u.email, u.employee && u.employee.email].filter(Boolean).map((e) => e.toLowerCase()), ...by.get(u.id) }));

  return {
    ok: true,
    interested: { total: interestedSet.size, omni: omniSet.size, greenStart: greenSet.size },
    omniRegistrations: waForms.length + webForms.length,
    chatbot: chat.length,
    interviews: total,
    funnel,
    recruiters,
    days,
  };
}

module.exports = { analytics };

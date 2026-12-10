// ---------------------------------------------------------------------------
// EVERY CANDIDATE OF A CLIENT / A REQUIREMENT (founder 2026-12-10, notes 3 and 4: "clients & req select chesthey ahh req related candidates
// andharu raavali - reject ayina, process lo vunna, select lo vunna, join ayina"). GET /api/ats/history/people?clientId=&requirementId=
//
// One row per application, inside the login's own scope. Each row is in exactly ONE group, so the groups always add up to the total:
//   process   In process          every step before selection
//   hold      On hold
//   selected  Selected            selected / offer, not joined yet
//   joined    Joined              still working
//   left      Dropped / left      did not join after the offer, or joined and left
//   rejected  Rejected            with the day, whose decision, who entered it and why (utils/rejections.js, the one reader)
// Read only.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const SC = require('./scope');
const V = require('./atsVocab');

const GROUPS = [['process', 'In process'], ['hold', 'On hold'], ['selected', 'Selected'], ['joined', 'Joined'], ['left', 'Dropped / left'], ['rejected', 'Rejected']];
const groupOf = (a) => {
  if (a.joiningStatus === 'Dropped' || V.leftAfterJoining(a)) return 'left';
  if (['JOINED', 'HIRED'].includes(a.stage)) return 'joined';
  if (a.stage === 'REJECTED') return 'rejected';
  if (['SELECTED', 'OFFER', 'OFFER_ACCEPTED'].includes(a.stage)) return 'selected';
  if (a.stage === 'HOLD') return 'hold';
  return 'process';
};

// one rejection in plain words, for every screen: { on, side, by, reason }. by = the person who entered it; null for an imported sheet
function rejectedOf(rec) {
  if (!rec) return null;
  const sheet = /^imported/i.test(String(rec.by || ''));
  return {
    on: rec.at ? require('./atsHistory').istDay(rec.at) : null, // the IST day, YYYY-MM-DD // eslint-disable-line global-require
    side: rec.side === 'Internal' ? 'TeamLink' : (rec.side || null),
    by: sheet ? null : (rec.by || null),
    sheet,
    reason: rec.reason || null,
    detail: rec.detail || null,
  };
}

async function people(user, q = {}) {
  const clientId = q.clientId ? String(q.clientId) : null;
  const requirementId = q.requirementId ? String(q.requirementId) : null;
  if (!clientId && !requirementId) return null;
  const reqs = await prisma.requirement.findMany({
    where: { AND: [SC.requirementWhere(user), ...(clientId ? [{ clientId }] : []), ...(requirementId ? [{ id: requirementId }] : [])] },
    select: { id: true, title: true, reqCode: true, internal: true, recruiterId: true, client: { select: { name: true } } },
  });
  if (!reqs.length) return { total: 0, groups: GROUPS.map(([key, label]) => ({ key, label, count: 0 })), rows: [] };
  await require('./joinedRule').refresh().catch(() => null); // eslint-disable-line global-require
  const reqOf = new Map(reqs.map((r) => [r.id, r]));
  const ids = [...reqOf.keys()];
  const apps = [];
  for (let i = 0; i < ids.length; i += 800) {
    // eslint-disable-next-line no-await-in-loop
    apps.push(...await prisma.application.findMany({
      where: { AND: [{ requirementId: { in: ids.slice(i, i + 800) } }, SC.applicationWhere(user)] },
      select: {
        id: true, candidateId: true, requirementId: true, stage: true, joiningStatus: true, rollStatus: true, joiningDate: true, joinedAt: true, interviewAt: true,
        interviewStatus: true, ownerRecruiterId: true, createdAt: true, updatedAt: true, candidate: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    }));
  }
  const TEST = /zztest|example\.test/i;
  const withTest = TEST.test(`${user.name || ''} ${user.email || ''}`);
  const list = apps.filter((a) => withTest || !TEST.test(String((a.candidate && a.candidate.name) || '')));
  const uids = [...new Set(list.map((a) => a.ownerRecruiterId || reqOf.get(a.requirementId).recruiterId).filter(Boolean))];
  const names = new Map((uids.length ? await prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  const ix = list.some((a) => a.stage === 'REJECTED') ? await require('./rejections').index().catch(() => null) : null; // eslint-disable-line global-require
  const JD = require('./joinDayShared'); // eslint-disable-line global-require
  const now = Date.now();
  const rows = list.map((a) => {
    const r = reqOf.get(a.requirementId);
    const group = groupOf(a);
    const iv = a.interviewAt ? new Date(a.interviewAt).getTime() : null;
    return {
      id: a.id, candidateId: a.candidateId, name: (a.candidate && a.candidate.name) || '—', requirementId: r.id, requirement: r.title, reqCode: r.reqCode || null,
      recruiter: names.get(a.ownerRecruiterId || r.recruiterId) || null,
      group, step: V.stepShown(a, V.stageLabelFor ? V.stageLabelFor(a.stage, { internal: !!r.internal }) : V.stageLabel(a.stage)),
      interviewAt: a.interviewAt || null,
      interviewed: !!(iv && iv <= now && !['CANCELLED', 'NO_SHOW'].includes(String(a.interviewStatus || '').toUpperCase())),
      joinedOn: group === 'joined' || group === 'left' ? JD.joinDay(a, null) : null,
      joiningOn: group === 'selected' ? (a.joiningDate || null) : null,
      rejected: a.stage === 'REJECTED' && ix && ix.byApplication ? rejectedOf(ix.byApplication.get(a.id)) : null,
      addedOn: a.createdAt,
    };
  });
  return {
    total: rows.length,
    people: new Set(rows.map((x) => x.candidateId)).size,
    groups: GROUPS.map(([key, label]) => ({ key, label, count: rows.filter((x) => x.group === key).length })),
    rows,
  };
}

module.exports = { people, groupOf, rejectedOf, GROUPS };

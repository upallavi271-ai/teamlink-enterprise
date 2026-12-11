// ---------------------------------------------------------------------------
// THE CANDIDATES OF THE RECRUITER PICKED ON THE CLIENTS PAGE (founder 2026-12-11: "oka recruiter name select chesa, thanaki kindha candidates list
// filter kuda ravali ... unique profiles, repeated, thana joinings, rejecteds, droppeds, replacements"). Read only. The rows, and what counts as
// joined / rejected / dropped / a replacement / repeated, are the dashboard's own (utils/atsHome.js), inside what this login may see.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const S = require('./scope');

const key = (v) => String(v || '').replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
async function recruiterCandidates(user, q = {}) {
  const names = String(q.recruiter || '').split(',').map((v) => v.trim()).filter(Boolean).slice(0, 30);
  if (!names.length) return { rows: [] };
  const { rows: every, recs, H, markRepeats } = await require('./atsHome').reportBase(user, { range: 'all' }); // eslint-disable-line global-require
  const want = new Set(names.map(key));
  const ids = new Set((await prisma.user.findMany({ where: { name: { in: names } }, select: { id: true } })).map((u) => u.id));
  // a recruiter sees only their own, whoever is asked for
  const own = S.atsScopeOf(user).atsRole === 'RECRUITER' ? user.id : null;
  const mine = every.filter((x) => {
    const r = x.who && x.who.recruiter;
    if (!r || x.pre || (own && r.userId !== own)) return false;
    return (r.userId && ids.has(r.userId)) || want.has(key(r.label));
  });
  const left = new Map(recs.map((r) => [r.applicationId, r]));
  const noJoin = new Map(H.noJoinOf(mine, recs).map((o) => [o.x.a.id, o.day]));
  const rows = mine.map((x) => {
    const { a } = x;
    const r = a.requirement || {};
    const rec = left.get(a.id);
    const drop = rec ? H.dropExtra(rec) : null;
    const joined = H.isJoined(x) && !drop;
    const rejected = a.stage === 'REJECTED' && !noJoin.has(a.id);
    const dropped = drop ? 'Left after joining' : noJoin.has(a.id) ? 'Did not join' : '';
    const repl = drop && drop.replTone !== 'grey' ? drop.replacement : '';
    return {
      id: a.id, candidateId: a.candidateId, name: x.cand, reqId: r.id || a.requirementId, code: r.reqCode || '', job: r.title || '', clientId: (r.client && r.client.id) || null, client: (r.client && r.client.name) || '',
      by: x.who.recruiter.label || '', step: dropped ? 'Dropped' : H.stepWord(a.stage), added: H.istDayOf(a.createdAt),
      live: !!x.live, selected: ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'].includes(a.stage) && !dropped, joined, rejected, dropped, repl,
      joinedOn: joined ? H.joinDay(x) || null : (drop && drop.joinedOn) || null, rejectedOn: rejected ? H.istDayOf(H.rejectedAt(x)) : null, droppedOn: drop ? drop.droppedOn : noJoin.get(a.id) || null, why: (drop && drop.dropReason) || '',
    };
  });
  await markRepeats(rows); // same: { n: clients the person has gone to, others }
  rows.sort((p, n) => String(n.added).localeCompare(String(p.added)) || p.name.localeCompare(n.name));
  return { rows: rows.slice(0, 20000) };
}
module.exports = { recruiterCandidates };

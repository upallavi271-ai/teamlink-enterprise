// ---------------------------------------------------------------------------
// ON HOLD / REOPENED (founder 2026-12-10, note 5: "reqs tab lo open req, total req, hold, closed req, reopen reqs, ilaa complete history raavali").
// Read from the open / close history (utils/reqOpenClose.js), never stored twice:
//   hold       closed now, and its last close was a pause ("On hold"), so it is a part of Closed
//   reopened   opened again at least once after being closed, whatever it is today
// One load for the whole company, kept a minute.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const KEEP_MS = 60000;
let cache = null;
let at = 0;
async function load() {
  if (cache && Date.now() - at < KEEP_MS) return cache;
  const reqs = await prisma.requirement.findMany({ select: { id: true, createdAt: true, updatedAt: true, status: true } });
  const hist = await require('./reqOpenClose').historyOf(reqs); // eslint-disable-line global-require
  const hold = []; const reopened = [];
  reqs.forEach((r) => {
    const h = hist.get(r.id);
    if (r.status === 'ON_HOLD' || (r.status === 'CLOSED' && h && /^on hold/i.test(h.closedWhy || ''))) hold.push(r.id);
    if (h && h.reopenCount > 0) reopened.push(r.id);
  });
  cache = { hold, reopened }; at = Date.now();
  return cache;
}
// NO ACTIVITY FOR A WHILE (owner 2026-12-21: a recruiter who joined in 2026 as a replacement is shown the requirements of 2024 and does not know
// whether to close or hold them). ?life=quiet = a requirement that is still LIVE (not closed, not on hold, not a draft) and has had nothing
// happen for QUIET_DAYS days - the same "Last activity" the list shows: an edit / assign / status / posting of the requirement itself, or a
// person added / moved / rejected on it; a requirement with none counts from the day it was raised. The person who may close or hold it then
// does so from the list (the BDE team and above), or a TL / Recruiter asks the client manager (Ask to close). Kept five minutes.
const QUIET_DAYS = 60;
const QUIET_KEEP_MS = 5 * 60000;
let quietCache = null;
let quietAt = 0;
async function loadQuiet(days = QUIET_DAYS, now = Date.now()) {
  if (quietCache && quietCache.days === days && now - quietAt < QUIET_KEEP_MS) return quietCache.ids;
  const { Prisma } = require('@prisma/client'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('./atsVocab'); // eslint-disable-line global-require
  const live = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES } }, select: { id: true, createdAt: true } });
  const last = new Map();
  const put = (rid, at) => {
    const t = at instanceof Date ? at.getTime() : new Date(at).getTime();
    if (Number.isNaN(t)) return;
    if (!last.has(rid) || t > last.get(rid)) last.set(rid, t);
  };
  const ids = live.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    // eslint-disable-next-line no-await-in-loop
    const [audits, events] = await Promise.all([
      prisma.auditLog.groupBy({ by: ['entityId'], where: { entity: { in: ['Requirement', 'RequirementPosting'] }, entityId: { in: part } }, _max: { createdAt: true } }),
      prisma.$queryRaw`SELECT rid, at FROM (
        SELECT a.requirementId AS rid, e.createdAt AS at,
          ROW_NUMBER() OVER (PARTITION BY a.requirementId ORDER BY e.createdAt DESC) AS rn
        FROM ApplicationStageEvent e JOIN Application a ON a.id = e.applicationId
        WHERE a.requirementId IN (${Prisma.join(part)})) WHERE rn = 1`,
    ]);
    audits.forEach((a) => put(a.entityId, a._max && a._max.createdAt));
    (events || []).forEach((e) => put(e.rid, e.at));
  }
  const cutoff = now - days * 86400000;
  const quiet = live.filter((r) => {
    const t = last.get(r.id) || (r.createdAt ? new Date(r.createdAt).getTime() : 0);
    return t < cutoff;
  }).map((r) => r.id);
  quietCache = { days, ids: quiet }; quietAt = now;
  return quiet;
}
// ?life=hold | reopened | quiet -> a prisma where (null for anything else)
async function where(life) {
  if (life === 'quiet') { const q = await loadQuiet(); return { id: { in: q.length ? q : ['__none__'] } }; }
  if (!['hold', 'reopened'].includes(life)) return null;
  const list = (await load())[life];
  return { id: { in: list.length ? list : ['__none__'] } };
}
module.exports = { load, where, loadQuiet, QUIET_DAYS };

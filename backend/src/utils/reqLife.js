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

// STILL OPEN? - A FILLED REQUIREMENT, OR ONE WITH NOBODY IN PROCESS (owner 2026-12-21: a recruiter who joined in 2026 as a replacement is shown the
// requirements of the seat from earlier years and does not know whether to close or hold them). A time limit finds nothing here (every open
// requirement was touched in the last month, by people and by bulk updates), so it is read from the people on the requirement:
//   filled   still LIVE (not closed, not on hold, not a draft) and as many people have joined as it has openings (openings 1 when none is written;
//            a person whose record says Dropped is not counted as joined - utils/joinedRule.js, the same rule as every Joined number)
//   idle     still LIVE, has people on it, and not one of them is in process: all joined or rejected (a person on hold still counts as in process)
// ?life=filled | idle. The person who may close or hold it does so from the list (the BDE team and above), or a TL / Recruiter asks the client
// manager ("Ask the client manager to edit or close"). Kept five minutes.
const REVIEW_KEEP_MS = 5 * 60000;
const JOINED_STAGES = ['JOINED', 'HIRED'];
const DONE_STAGES = ['JOINED', 'HIRED', 'REJECTED'];
let reviewCache = null;
let reviewAt = 0;
async function loadReview(now = Date.now()) {
  if (reviewCache && now - reviewAt < REVIEW_KEEP_MS) return reviewCache;
  const { REQUIREMENT_LIVE_STATUSES } = require('./atsVocab'); // eslint-disable-line global-require
  const live = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES } }, select: { id: true, openings: true } });
  let dropped = new Set();
  try { dropped = new Set(await require('./joinedRule').excludedIds()); } catch { dropped = new Set(); } // eslint-disable-line global-require
  const ids = live.map((r) => r.id);
  const mine = new Map(ids.map((id) => [id, { n: 0, joined: 0, inProcess: 0 }]));
  for (let i = 0; i < ids.length; i += 400) {
    // eslint-disable-next-line no-await-in-loop
    const apps = await prisma.application.findMany({ where: { requirementId: { in: ids.slice(i, i + 400) } }, select: { id: true, requirementId: true, stage: true } });
    apps.forEach((a) => {
      const m = mine.get(a.requirementId);
      if (!m) return;
      m.n += 1;
      if (JOINED_STAGES.includes(a.stage) && !dropped.has(a.id)) m.joined += 1;
      if (!DONE_STAGES.includes(a.stage)) m.inProcess += 1;
    });
  }
  const filled = []; const idle = [];
  live.forEach((r) => {
    const m = mine.get(r.id);
    const openings = Number(r.openings) > 0 ? Number(r.openings) : 1;
    if (m.joined >= openings) filled.push(r.id);
    else if (m.n > 0 && m.inProcess === 0) idle.push(r.id);
  });
  reviewCache = { filled, idle }; reviewAt = now;
  return reviewCache;
}

// ?life=hold | reopened | filled | idle -> a prisma where (null for anything else)
async function where(life) {
  if (life === 'filled' || life === 'idle') { const list = (await loadReview())[life]; return { id: { in: list.length ? list : ['__none__'] } }; }
  if (!['hold', 'reopened'].includes(life)) return null;
  const list = (await load())[life];
  return { id: { in: list.length ? list : ['__none__'] } };
}
module.exports = { load, where, loadReview };

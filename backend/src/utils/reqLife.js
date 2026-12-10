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
// ?life=hold | reopened -> a prisma where (null for anything else)
async function where(life) {
  if (!['hold', 'reopened'].includes(life)) return null;
  const list = (await load())[life];
  return { id: { in: list.length ? list : ['__none__'] } };
}
module.exports = { load, where };

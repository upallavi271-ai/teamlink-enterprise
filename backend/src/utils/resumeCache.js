// ---------------------------------------------------------------------------
// EVERY MATCH READS THE RESUME (founder 2026-11-30: "complete ga resume ni confirm ga base cheskoni ivvali").
//
// utils/matching.js computeMatch() could read a resume (skills, years, education, place found in the text), but only the one screen that
// loaded it passed it in - the candidate list, the requirement page, the pipeline, auto-screening and the Job Portal scored from the typed
// profile only. This keeps each person's CURRENT resume (the newest version with text that is not hidden as a wrong file - the same rule as
// utils/resumeMatch.js currentResumeEvidence) in memory, read again every few minutes, so computeMatch can always use it.
// ---------------------------------------------------------------------------
const TTL = 3 * 60 * 1000;
let CACHE = { at: 0, map: new Map() };
let JOB = null;

const safeParse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

async function readAll() {
  const prisma = require('../db'); // eslint-disable-line global-require
  let heads;
  try {
    heads = await prisma.candidateResume.findMany({ where: { text: { not: null }, hiddenAt: null }, select: { id: true, candidateId: true }, orderBy: { createdAt: 'desc' } });
  } catch {
    heads = await prisma.candidateResume.findMany({ where: { text: { not: null } }, select: { id: true, candidateId: true }, orderBy: { createdAt: 'desc' } });
  }
  const latest = new Map();
  heads.forEach((h) => { if (!latest.has(h.candidateId)) latest.set(h.candidateId, h.id); });
  const ids = [...latest.values()];
  const map = new Map();
  for (let i = 0; i < ids.length; i += 400) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await prisma.candidateResume.findMany({ where: { id: { in: ids.slice(i, i + 400) } }, select: { id: true, candidateId: true, kind: true, text: true, parsed: true } });
    rows.forEach((r) => { if (r.text && r.text.length > 40) map.set(r.candidateId, { resumeId: r.id, kind: r.kind, text: r.text, lowerText: r.text.toLowerCase(), parsed: safeParse(r.parsed) || {} }); });
  }
  return map;
}

function refresh() {
  if (JOB) return JOB;
  JOB = readAll().then((map) => { CACHE = { at: Date.now(), map }; return map; })
    .catch((e) => { console.error('[resume-cache]', e && e.message); CACHE.at = Date.now(); return CACHE.map; }) // eslint-disable-line no-console
    .finally(() => { JOB = null; });
  return JOB;
}
// The resume to score with (null = none on file). Never waits: the first calls after a start use the profile until the read finishes.
function resumeOf(candidateId) {
  if (!candidateId) return null;
  if (Date.now() - CACHE.at > TTL) refresh();
  return CACHE.map.get(candidateId) || null;
}
async function ready() { if (!CACHE.at) await refresh(); return CACHE.map; }
function forget() { CACHE.at = 0; }

if (process.env.NODE_ENV !== 'test') setTimeout(() => { refresh(); }, 1500).unref();

module.exports = { resumeOf, ready, forget, refresh };

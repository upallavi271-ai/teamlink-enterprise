// ---------------------------------------------------------------------------
// A REQUIREMENT'S QUALIFICATION, AS A SHORT CLEAN LIST (founder 2026-12-10). The Qualification box of a requirement is free text: 902
// requirements carry 125 different lines ("M.Tech" typed, "M.Tech" from the master list, "M.Tech / M.E."; "BSC", "B.Sc", "B. Sc. / MSc.").
// namesOf(text) reads the qualifications in it; the ATS Dashboard's dropdown lists those, and the value "q:M.Tech" finds every requirement
// that asks for M.Tech, however it was written. The stored text is never changed.
// ---------------------------------------------------------------------------
const { QUALS } = require('./searchQualify');

const ANY = /\bany\b.*\b(degree|graduat|bachelor|discipline)|\bgraduat|\bany degree\b|^degree\b|bachelor|\bdegree in any\b/i;
function namesOf(text) {
  let t = ` ${String(text || '').replace(/\s+/g, ' ').trim()} `;
  if (!t.trim()) return [];
  const out = [];
  QUALS.forEach((x) => { const m = t.match(x.re); if (m) { out.push(x.label); t = t.split(m[0]).join(' / '); } });
  if (!out.length) out.push(ANY.test(t) ? 'Any Degree' : 'Other');
  return out;
}
const textOf = (r, masterName) => (r.qualificationId && masterName(r.qualificationId)) || r.education || '';

// Map of "q:<name>" -> how many requirements ('none' = nothing written)
function options(rows, masterName) {
  const m = new Map();
  rows.forEach((r) => {
    const names = namesOf(textOf(r, masterName));
    (names.length ? names.map((x) => `q:${x}`) : ['none']).forEach((k) => m.set(k, (m.get(k) || 0) + 1));
  });
  return m;
}

// the ids of the requirements asking for any of these names
async function idsFor(names, none = false) {
  const prisma = require('../db'); // eslint-disable-line global-require
  const labels = await require('./specialisations').labelsFor(); // eslint-disable-line global-require
  const want = new Set(names);
  const rows = await prisma.requirement.findMany({ select: { id: true, education: true, qualificationId: true } });
  return rows.filter((r) => { const got = namesOf(textOf(r, labels.qual)); return got.length ? got.some((x) => want.has(x)) : none; }).map((r) => r.id);
}

module.exports = { namesOf, options, idsFor };

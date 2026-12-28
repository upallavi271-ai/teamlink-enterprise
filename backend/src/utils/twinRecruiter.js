// THE RECRUITER FROM THE ATS WHEN THE JOINING WAS KEYED AS A SECOND RECORD (founder 2026-12-28: "the ATS has the recruiter, it does not come
// to Accounts"). A joining added again ("Vijay Raj", no recruiter) sits beside the record the team worked ("vijayaraj", same client).
// Used ONLY when the invoice's own application names no recruiter; nothing is written. A record counts when it is the same person's, or -
// at the same client, selected or joined - its name differs by at most one letter once spaces and initials are dropped. Two different
// recruiters among the matches = no recruiter: never a guess between two.
const SEATED = new Set(['SELECTED', 'OFFERED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED']);

const squash = (name) => String(name || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 1).join('');

// at most one letter added, dropped or changed
function nearly(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const rest = a.length === b.length ? [a.slice(i + 1), b.slice(i + 1)] : a.length > b.length ? [a.slice(i + 1), b.slice(i)] : [a.slice(i), b.slice(i + 1)];
  return rest[0] === rest[1];
}

const sameName = (x, y) => { const a = squash(x); const b = squash(y); return a.length >= 6 && b.length >= 6 && nearly(a, b); };

// wanted: [{ key, clientId, candidateId, name, ownAppId }] ; pool: applications with candidate.name, requirement.clientId ;
// attributeOf(app) -> { recruiterKey, ... }. -> Map key -> who
function pickTwins(wanted, pool, attributeOf) {
  const out = new Map();
  wanted.forEach((w) => {
    const found = pool.filter((a) => a.id !== w.ownAppId && a.requirement?.clientId === w.clientId
      && (a.candidateId === w.candidateId || (SEATED.has(a.stage) && sameName(a.candidate?.name, w.name))))
      .map(attributeOf).filter((who) => who && who.recruiterKey);
    if (new Set(found.map((f) => f.recruiterKey)).size === 1) out.set(w.key, found[0]);
  });
  return out;
}

module.exports = { pickTwins, sameName };

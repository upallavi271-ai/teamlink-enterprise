// ---------------------------------------------------------------------------
// What is REALLY open in the ATS, for the Education chat (founder 2026-12-04: "ATS lo unna requirements chusi cheppali", not "recruiter will confirm").
// Read-only. A line carries title, place and experience: never the client's name, never a salary (the ATS salary text is not reliable enough to quote).
// ---------------------------------------------------------------------------
const NOISE = new Set('i am iam im is are the a an for in of to any job jobs opening openings vacancy vacancies requirement requirements position positions post posts interested not looking want need please sir madam andi naaku naku kavali unda undha emaina unnaya what which role field teaching faculty professor department work apply how this that your you my me with and or'.split(' '));
const wordsOf = (t) => [...new Set(String(t || '').toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !NOISE.has(w) && !['tech', 'mtech', 'btech'].includes(w)))].slice(0, 8);

/** The ATS department the words are about. IT has none of ours: null. */
function departmentOf(text) {
  const t = String(text || '').toLowerCase();
  if (/medical|pharma|nurs|doctor|hospital|mbbs|physio/.test(t)) return ['Medical', 'Non IT Medical'];
  if (/non[\s-]*it\b|nonit|manufactur|production|industry job/.test(t)) return ['Manufacturing'];
  if (/\bit\b|software|java|python|developer|testing/.test(t) && !/faculty|professor|teaching|lecturer/.test(t)) return null;
  return ['Education'];
}

/** Rows scored by the words: title and specialisation count most, then the place. With no word that fits, the newest of the department. */
function rank(rows, words, limit = 3) {
  const has = (v, w) => new RegExp(`(^|[^a-z0-9])${w.replace(/\+/g, '\\+')}`, 'i').test(String(v || ''));
  const scored = rows.map((r) => ({ r, n: words.reduce((n, w) => n + (has(r.title, w) ? 3 : 0) + (has(r.specialisation, w) ? 3 : 0) + (has(r.qualifications, w) ? 2 : 0) + (has(r.location, w) ? 2 : 0), 0) }));
  const hits = scored.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const seen = new Set();
  const out = [];
  for (const { r } of (hits.length ? hits : scored)) {
    const key = `${r.title}|${r.location}`.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(r); }
    if (out.length >= limit) break;
  }
  return { rows: out, matched: hits.length > 0 };
}

const line = (r, i) => `${i + 1}. ${r.title}${r.location ? ` - ${r.location}` : ''}${r.experience ? ` - ${r.experience}` : ''}`;

/** { list: '1. …', matched, department } or null when nothing of that department is open. */
async function openJobs(text, extra = '') {
  const dept = departmentOf(text);
  if (!dept) return null;
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false, department: { in: dept } }, orderBy: { createdAt: 'desc' }, take: 300 });
  const picked = rank(rows.map((r) => ({ title: r.title, specialisation: r.specialisation, qualifications: r.qualifications || r.education, location: r.location, experience: r.experience || null })), wordsOf(`${text} ${extra}`));
  if (!picked.rows.length) return null;
  return { list: picked.rows.map(line).join('\n'), matched: picked.matched, department: dept[0] };
}

const ASKS_OPENINGS = /\b(openings?|vacanc\w*|requirements?|any jobs?|which jobs?|jobs? (available|unnaya|emaina|open)|available (jobs?|positions?|posts?))\b/i;
module.exports = { departmentOf, wordsOf, rank, openJobs, ASKS_OPENINGS };

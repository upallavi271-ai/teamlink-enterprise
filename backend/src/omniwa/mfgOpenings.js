'use strict';
/**
 * A manufacturing candidate asks for jobs in another place: the ATS is checked (OPEN requirements of the Manufacturing
 * department) and the answer comes from there - never invented (founder 2026-12-21).
 */
const JOBWORD = /\b(jobs?|openings?|vacanc\w+|positions?|requirements?|roles?|opportunit\w+)\b/i;
const OTHER = /\b(other|another|different|any other|vere|inko(ka)?|migata)\b.{0,14}\b(locations?|cit(y|ies)|places?|branch(es)?|states?)\b|\b(locations?|cit(y|ies)|places?)\b.{0,15}\b(other|another|different|vere)\b/i;
const PLACE_RE = [/\b(?:jobs?|openings?|vacanc\w+|positions?|roles?|requirements?)\s+(?:in|at|near|around)\s+([a-z]{3,})/i, /\b(?:in|at|near|around)\s+([a-z]{3,})\s+(?:jobs?|openings?|vacanc\w+|positions?)/i, /\b([a-z]{3,})\s+lo\s+(?:jobs?|openings?|vacanc\w+|positions?)/i];
const NOT_PLACES = new Set(['india', 'your', 'this', 'that', 'the', 'manufacturing', 'steel', 'sales', 'field', 'same', 'other', 'any', 'jindal', 'company', 'future', 'general', 'bangalore', 'bengaluru', 'location', 'locations', 'city', 'cities', 'place', 'places']);
const tokens = (loc) => String(loc || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !['village', 'north', 'south', 'east', 'west'].includes(w));

/** The open manufacturing jobs that have a place written on them. */
async function openJobs(prisma) {
  const p = prisma || require('../db'); // eslint-disable-line global-require
  const rows = await p.requirement.findMany({ where: { status: 'OPEN', department: { contains: 'anufactur' } }, select: { title: true, location: true, experience: true }, take: 60 });
  return rows;
}

/** Jobs that take people without experience (the ATS says fresher / 0 years). */
const forFreshers = (jobs) => jobs.filter((j) => /fresher|no experience|^\s*0\b/i.test(String(j.experience || '')));

const NO_EXPERIENCE = /\b(no|without|zero|lack of|not having|(do not|don'?t|dont) have)\s+(any\s+)?(work\s+|field\s+|sales\s+)*experience\b|\bfresher\b|experience\s+(ledu|ledhu|lekunda)|\bno exp\b/i;

/** What a candidate with no experience is told: fresher jobs from the ATS, else the Job Portal link. */
function noExperienceAnswer(jobs, lang, link) {
  const te = lang === 'te';
  const f = forFreshers(jobs).slice(0, 3);
  if (f.length) {
    const list = f.map((j) => `${j.title}${j.location ? ` (${String(j.location).replace(/\s+/g, ' ').trim()})` : ''}`).join('; ');
    return te ? `Experience lekunda ee openings unnayi: ${list}. Maa team details share chestundi.` : `For candidates without experience we have: ${list}. Our team can share the details.`;
  }
  return te
    ? `Ee Sales Officer role ki minimum 3 years field sales experience kavali, manufacturing lo experience lekunda ippudu openings levu. Maa TeamLink Job Portal lo register avvandi: ${link}. Mee ku suitable jobs vaste apply cheskovachu.`
    : `This Sales Officer role needs at least 3 years of field sales experience, and we have no manufacturing openings without experience right now. Please register on our TeamLink Job Portal here: ${link}. If suitable jobs come, you can apply.`;
}

/** null = not about other places; else { place, jobs[] }. */
function ask(text, jobs) {
  jobs = jobs.filter((j) => j.location && String(j.location).trim());
  const t = String(text || '');
  const known = new Map(); // token -> jobs
  for (const j of jobs) for (const w of tokens(j.location)) { if (!known.has(w)) known.set(w, []); known.get(w).push(j); }
  const low = t.toLowerCase();
  const asked = [...known.keys()].filter((w) => new RegExp(`\\b${w}\\b`).test(low));
  if (asked.length && (JOBWORD.test(t) || /\blo\b|\bin\b|\bat\b/i.test(t)) && /\?|jobs?|openings?|vacanc|any|unna|undha|undi/i.test(t)) {
    const hits = [...new Set(asked.flatMap((w) => known.get(w)))];
    return { place: asked[0], jobs: hits };
  }
  let place = null;
  for (const re of PLACE_RE) { const m = t.match(re); if (m && !NOT_PLACES.has(m[1].toLowerCase())) { place = m[1]; break; } }
  if (place) return { place, jobs: [] };
  if (OTHER.test(t) && (JOBWORD.test(t) || /\?/.test(t))) return { place: null, jobs: [...new Map(jobs.map((j) => [String(j.location).toLowerCase(), j])).values()] };
  return null;
}

const line = (j) => `${j.title} (${String(j.location).replace(/\s+/g, ' ').trim()}${j.experience && j.experience !== '—' ? `, ${j.experience}` : ''})`;
function answer(found, lang) {
  const te = lang === 'te';
  if (found.place && found.jobs.length) {
    const list = found.jobs.slice(0, 3).map(line).join('; ');
    return te ? `${found.place} lo ippudu ee openings unnayi: ${list}. Maa team details share chestundi.` : `We currently have these openings in ${found.place[0].toUpperCase()}${found.place.slice(1)}: ${list}. Our team can share the details.`;
  }
  if (found.place) {
    return te ? `${found.place} lo ippudu opening ledu andi; mee preference note chesanu, opening vaste maa team cheptundi.` : `I don't see an opening in ${found.place[0].toUpperCase()}${found.place.slice(1)} right now; I have noted your preference and our team will tell you if one opens.`;
  }
  if (found.jobs.length) {
    const list = found.jobs.slice(0, 4).map((j) => String(j.location).replace(/\s+/g, ' ').trim()).join('; ');
    return te ? `Ippudu openings unna places: ${list}. Meeku ye place kavali?` : `We currently have openings in: ${list}. Which place would you prefer?`;
  }
  return te ? 'Ippudu vere location openings ledu andi; note chesanu, maa team cheptundi.' : 'I do not see openings in other locations right now; I have noted it and our team will tell you if one opens.';
}
module.exports = { openJobs, ask, answer, forFreshers, NO_EXPERIENCE, noExperienceAnswer };

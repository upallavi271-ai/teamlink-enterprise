// ---------------------------------------------------------------------------
// IS THIS JOB ABOUT THIS PERSON AT ALL? (founder 2026-12-08: a CSE / HR resume was offered "Machine Operator" and medical posts)
// Most ATS jobs have no skills typed, so the Fit % alone scores almost every job high. A job is shown only when:
//   - every subject word of its title / specialisation is in the resume ("Faculty – CSE" needs CSE, "Professor — Anatomy" needs anatomy,
//     "Machine Operator" needs both words, so "machine learning" alone does not count)
//   - a title with no subject ("Faculty requirement") counts only when the subjects its own text names are in the resume (utils/matching.js reason)
//   - a teaching post (professor / faculty / lecturer) needs a PG on the resume (M.Tech, MBA, Ph.D, MD ...): never for a B.Tech only (AICTE)
// ---------------------------------------------------------------------------
const GENERIC = new Set(('assistant associate professor professors professior prof faculty faculties requirement requirements required consultant doctor '
  + 'senior junior resident residents executive executives manager officer chief head hod lead staff trainee intern and for the with post posts position '
  + 'positions vacancy vacancies opening openings job jobs role roles general cum level grade new urgent hiring wanted lecturer lecturers teacher teachers').split(' '));
const SAME = {
  cse: ['cse', 'computer science', 'computer'], computers: ['computer'], computer: ['computer'], ece: ['ece', 'electronics'], eee: ['eee', 'electrical'],
  mech: ['mechanical'], mechanical: ['mechanical'], civil: ['civil'], hr: ['hr', 'human resource', 'recruit'], it: ['information technology', 'software'],
  obg: ['obg', 'obstetric', 'gynae', 'gynec'], dvl: ['dvl', 'dermatolog'], ent: ['otorhino', ' ent '], mba: ['mba'], mca: ['mca'], tech: ['tech'],
};
// "MS Office", "Scrum Master" are no PG: an M.S. counts only with its speciality, a master's only as a degree
const PG = /m\.?\s?tech|\bm\.?e\.?\s*\(|\bm\.e\.? (in|cse|ece|eee|mech)|ph\.?\s?d|\bmba\b|\bmca\b|\bm\.?\s?sc\b|\bm\.?\s?com\b|\bm\.a\.?\b|master'?s? (of|in|degree)|post ?graduat|\bmd\b|\bm\.?s\.?\s*\(?(ortho|general|surgery|ent|obg|ophthal)|\bdnb\b/i;
const TEACHING = /professor|faculty|lecturer|\bm tech\b/;

const wordIn = (text, w) => text.includes(w.trim()) && new RegExp(`(^|[^a-z])${w.trim().replace(/[^a-z ]/g, '')}`).test(text);
const subjectsOf = (q) => `${(q && q.title) || ''} ${(q && q.specialisation) || ''}`.toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/)
  .filter((w) => w && (w.length >= 3 || SAME[w]) && !GENERIC.has(w));

/** q = the requirement; text = the resume text; match = what utils/matching.js computeMatch gave (its reasons). */
function relevant(q, text, match) {
  const t = ` ${String(text || '').toLowerCase()} `;
  const title = `${(q && q.title) || ''} ${(q && q.specialisation) || ''}`.toLowerCase().replace(/[^a-z ]+/g, ' ');
  if (TEACHING.test(title) && !PG.test(t)) return false;
  const words = subjectsOf(q);
  if (words.length) return words.every((w) => (SAME[w] || [w.length > 6 ? w.slice(0, 6) : w]).some((x) => wordIn(t, x)));
  return !!(match && Array.isArray(match.reasons) && match.reasons.some((r) => /Has the subject the job asks for/.test(String(r))));
}

module.exports = { relevant, subjectsOf, PG };

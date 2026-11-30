// ---------------------------------------------------------------------------
// WHAT A JOB'S OWN TEXT SAYS (founder 2026-11-30: "AI matching ... complete ga resume ni confirm ga base cheskoni ivvali, chaala accurate ga.
// add on lo location & salary kuda").
//
// Most requirements came from the clients' sheets: no skills, experience, salary or location typed in - only a block of text ("M.Tech CSE 4
// members, PhD CSE 1 person, MCA 12 members ... CSE - 40k, Physics - 20-25k ... Experience-3-8 Years ... Location: Hyderabad"). Matching
// read nothing from that text, so almost everyone scored the same. This reads it: the SUBJECTS / branches and the DEGREES the job asks for,
// the years of experience, the salary (the highest figure = the budget) and the place. utils/matching.js uses them where the typed fields
// are empty; a typed field always wins. Pure, memoised per requirement version.
// ---------------------------------------------------------------------------
const W = (...xs) => xs;
// the subjects / branches / specialities a job names and a resume can show (any ONE of them matches: a college asks for several at once)
const SUBJECTS = [
  ['CSE', W('cse', 'computer science', 'computer science and engineering', 'computer science & engineering', 'cs&e')],
  ['ECE', W('ece', 'electronics and communication', 'electronics & communication', 'electronics and communications')],
  ['EEE', W('eee', 'electrical and electronics', 'electrical & electronics', 'electrical engineering')],
  ['Mechanical', W('mechanical', 'mech')],
  ['Civil', W('civil')],
  ['Information Technology', W('information technology', 'b.tech it', 'm.tech it')],
  ['AI & ML', W('ai & ml', 'ai&ml', 'aiml', 'ai and ml', 'ai-ml', 'artificial intelligence', 'machine learning')],
  ['Data Science', W('data science')],
  ['Cyber Security', W('cyber security', 'cybersecurity')],
  ['Cloud Computing', W('cloud computing')],
  ['Physics', W('physics')],
  ['Chemistry', W('chemistry')],
  ['Mathematics', W('mathematics', 'maths', 'math')],
  ['English', W('english')],
  ['Telugu', W('telugu')],
  ['Hindi', W('hindi')],
  ['Biology', W('biology', 'zoology', 'botany', 'biotechnology')],
  ['Commerce', W('commerce', 'b.com', 'm.com', 'accountancy')],
  ['Management', W('mba', 'management', 'business administration')],
  ['Computer Applications', W('mca', 'bca', 'computer applications')],
  ['Pharmacy', W('pharmacy', 'b.pharm', 'm.pharm', 'pharm.d', 'pharmd', 'pharmaceutics', 'pharmacology')],
  ['Nursing', W('nursing', 'gnm', 'anm', 'staff nurse')],
  ['Social Studies', W('social studies', 'social science', 'history', 'geography', 'economics')],
  ['Humanities', W('humanities', 'h&s', 'h & s')],
];
// degrees (also any ONE of them)
const DEGREES = [
  ['PhD', W('ph.d', 'phd', 'ph. d', 'doctorate')],
  ['M.Tech', W('m.tech', 'mtech', 'm tech', 'm.e.', 'm.e ')],
  ['B.Tech', W('b.tech', 'btech', 'b tech', 'b.e.', 'b.e ')],
  ['M.Sc', W('m.sc', 'msc', 'm sc')],
  ['B.Sc', W('b.sc', 'bsc', 'b sc')],
  ['B.Ed', W('b.ed', 'bed ', 'b ed')],
  ['M.Ed', W('m.ed', 'm ed')],
  ['MBA', W('mba')],
  ['MCA', W('mca')],
  ['MBBS', W('mbbs')],
  ['MD / MS', W(' md ', 'm.d', ' ms ', 'm.s.', 'dnb')],
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RE = new Map();
function wordRe(w) {
  if (!RE.has(w)) RE.set(w, new RegExp(`(^|[^a-z0-9])${esc(w.trim()).replace(/ /g, '[\\s.-]*')}(?![a-z0-9])`, 'i'));
  return RE.get(w);
}
const hasWord = (lower, w) => !!lower && wordRe(w).test(lower);
const found = (lower, list) => list.filter(([, words]) => words.some((w) => hasWord(lower, w))).map(([k]) => k);

// The whole text a job carries.
function textOf(r) {
  return [r.title, r.specialisation, r.description, r.jobDescription, r.responsibilities, r.qualifications].filter(Boolean).join('\n');
}

// "3-8 Years", "5 years industrial experience", "Fresher & 1 to 2", "10+ yrs" -> "lo-hi" (the widest span named)
function experienceOf(lower) {
  let lo = null; let hi = null;
  const add = (a, b) => { if (a == null || a > 40 || (b != null && b > 45)) return; lo = lo == null ? a : Math.min(lo, a); hi = hi == null ? (b == null ? a : b) : Math.max(hi, b == null ? a : b); };
  let m;
  const range = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi;
  while ((m = range.exec(lower))) add(Number(m[1]), Number(m[2]));
  const single = /(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi;
  // a lone figure ("5 years industrial experience", "10+ yrs") is the least the job asks for
  while ((m = single.exec(lower))) { const n = Number(m[1]); if (lo == null || n < lo || n > hi) add(n, Math.max(n, 40)); }
  if (lo == null && /\bfreshers?\b/.test(lower)) return '0-2';
  if (lo == null) return null;
  if (/\bfreshers?\b/.test(lower)) lo = 0;
  return `${lo}-${Math.max(hi, lo)}`;
}

// the highest monthly figure the text pays ("Salary-35000", "CSE - 40k", "20 - 25k", "Rs. 45,000") -> rupees a month
function salaryOf(lower) {
  const vals = [];
  let m;
  const k = /(\d{2,3}(?:\.\d)?)\s*k\b/gi;
  while ((m = k.exec(lower))) vals.push(Number(m[1]) * 1000);
  const sal = /(?:salary|ctc|package|pay|budget)[^\d\n]{0,12}(\d{1,3}(?:,\d{3})+|\d{4,6})/gi;
  while ((m = sal.exec(lower))) vals.push(Number(m[1].replace(/,/g, '')));
  const rs = /(?:rs\.?|₹|inr)\s*(\d{1,3}(?:,\d{3})+|\d{4,6})/gi;
  while ((m = rs.exec(lower))) vals.push(Number(m[1].replace(/,/g, '')));
  const ok = vals.filter((v) => v >= 8000 && v <= 600000);
  return ok.length ? Math.max(...ok) : null;
}

function locationOf(text) {
  const m = /location\s*[:\-–]\s*([A-Za-z][A-Za-z .]{2,40})/i.exec(text || '');
  return m ? m[1].replace(/\s+/g, ' ').trim() : null;
}

const MEMO = new Map();
function factsOf(r) {
  if (!r) return { subjects: [], degrees: [], experience: null, salaryMax: null, location: null };
  const text = textOf(r);
  const key = `${r.id || ''}|${r.updatedAt ? new Date(r.updatedAt).getTime() : ''}|${text.length}`;
  if (MEMO.has(key)) return MEMO.get(key);
  const lower = ` ${text.toLowerCase()} `;
  const out = {
    subjects: found(lower, SUBJECTS),
    degrees: found(lower, DEGREES),
    experience: experienceOf(lower),
    salaryMax: salaryOf(lower),
    location: locationOf(text),
  };
  if (MEMO.size > 5000) MEMO.clear();
  MEMO.set(key, out);
  return out;
}

// Which of these subjects / degrees a person shows (profile fields + the resume text)
function personHas(lowerPersonText, keys, list) {
  const byKey = new Map(list.map(([k, words]) => [k, words]));
  return keys.filter((k) => (byKey.get(k) || []).some((w) => hasWord(lowerPersonText, w)));
}
const personSubjects = (lower, keys) => personHas(lower, keys, SUBJECTS);
const personDegrees = (lower, keys) => personHas(lower, keys, DEGREES);

module.exports = { factsOf, personSubjects, personDegrees, experienceOf, salaryOf, locationOf };

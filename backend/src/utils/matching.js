// Candidate <-> requirement matching, ported from the reference prototype's
// computeMatch() (line 1464) and matchingCandidatesFor() (line 6390).
//
// The prototype scores 14 signals and combines 12 weighted components. An
// earlier version of this file used an invented 60% skills / 20% keywords /
// 20% experience formula; that has been replaced, because the prototype is the
// specification. The weights below are the prototype's W object, except
// Salary (2026-10-13, user: "Salary ni match cheskoni profiles matching undali.
// Same as Resume, AI, location match"): Salary is now a REAL factor, read by the
// one helper utils/salaryFit.js (matchFactor), with a bigger default share
// (9 -> 16 points = 15%), and an optional AI-interview factor (default 0 points).
//
// THE FORMULA (computed on read, nothing stored):
//   Fit = sum(weight x value) / sum(weight)      over the factors that are KNOWN
// A factor whose value is not known (no expected salary, an unreadable one, a job
// with no budget; an AI score nobody has) is LEFT OUT and the rest are
// re-normalised: not knowing is neutral, never zero. The four parts a person
// sees (utils/fitBreakdown.js): Resume (skills, good-to-have, experience,
// relevant experience, education), AI (interview score), Location, Salary; the
// small signals (work mode, employment type, notice, job type, availability)
// are the "Other" share.

const MATCH_THRESHOLD = 70; // prototype MATCH_THRESHOLD (line 6383)
// Requirement and candidate detail screens list *suggestions* down to 50%.
const SUGGESTION_THRESHOLD = 50;
// resume_: ELIGIBLE = overall >= this AND no mandatory skill missing AND the
// location matches. No per-requirement column exists for it, so it is a
// settings default (env MATCH_ELIGIBLE_THRESHOLD, default 50).
const ELIGIBLE_THRESHOLD = Number(process.env.MATCH_ELIGIBLE_THRESHOLD) || 50;
// Location % at or above this counts as a location match (same city,
// preferred city, nearby within ~100 km, remote, or no location set).
const LOCATION_MATCH_PCT = 70;
const { citiesOf } = require('./locationMatch');
const SALARY = require('./salaryFit'); // the ONE salary helper (reading, budget, Salary fit %)
const JT = require('./jobTextFacts'); // what a job's own text asks for: subjects, degrees, years, salary, place (2026-11-30)
const RC = require('./resumeCache'); // every match reads the person's current resume (2026-11-30)

// Prototype weights, verbatim (line 1592). They sum to 1.00.
// Spec D (2026-10-03): an EXACT master-specialisation match (Requirement.
// specialisationId === Candidate.specialisationId) adds this many points to
// the overall score, capped at 100. No penalty for a different one, and no
// change while either side is not mapped yet.
const SPEC_EXACT_BONUS = 10;

const WEIGHTS = {
  mand: 0.28,
  good: 0.07,
  exp: 0.12,
  relev: 0.08,
  edu: 0.07,
  loc: 0.1,
  mode: 0.05,
  emp: 0.04,
  sal: 0.16, // was 0.09 (the prototype); 16 of 107 points = 15% of the Fit while salary is known
  notice: 0.06,
  jp: 0.02,
  avail: 0.02,
  ai: 0, // the AI interview score: 0 = shown beside the Fit, not counted (see the header). Counted only when it is > 0 AND the person has one.
};
// The four parts a person sees in the breakdown, and which weights belong to each.
const FIT_GROUPS = {
  resume: ['mand', 'good', 'exp', 'relev', 'edu'],
  ai: ['ai'],
  location: ['loc'],
  salary: ['sal'],
  other: ['mode', 'emp', 'notice', 'jp', 'avail'],
};

// fit_: the weights computeMatch() uses. Admin can change them (Fit settings,
// utils/resumeMatch.js loadFitSettings -> setActiveWeights). Any set of
// non-negative numbers is accepted and scaled so it sums to 1.
let activeWeights = { ...WEIGHTS };
function setActiveWeights(w) {
  const next = { ...WEIGHTS };
  if (w && typeof w === 'object') Object.keys(WEIGHTS).forEach((k) => { if (Number.isFinite(Number(w[k])) && Number(w[k]) >= 0) next[k] = Number(w[k]); });
  const sum = Object.values(next).reduce((a, b) => a + b, 0);
  activeWeights = sum > 0 ? Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v / sum])) : { ...WEIGHTS };
  return activeWeights;
}
const getActiveWeights = () => ({ ...activeWeights });
setActiveWeights(WEIGHTS); // the defaults add up to 1.07: scale them like any saved set
// fit_: the specialisation bonus is an Admin setting too (default SPEC_EXACT_BONUS).
let activeSpecBonus = SPEC_EXACT_BONUS;
function setActiveSpecBonus(n) {
  const v = Number(n);
  activeSpecBonus = Number.isFinite(v) && v >= 0 && v <= 50 ? v : SPEC_EXACT_BONUS;
  return activeSpecBonus;
}

// B8 (2026-10-05): the scoring VERSION every stored Fit records. v1 = every
// score saved before versioning; the first versioned setup is v2, and every
// change of the weights / specialisation points / meaning-based part in
// Admin → Fit settings makes the next one (utils/resumeMatch.js).
let activeVersion = 2;
function setActiveVersion(n) { const v = Number(n); activeVersion = Number.isInteger(v) && v >= 2 ? v : 2; return activeVersion; }
const getActiveVersion = () => activeVersion;
const versionLabel = (n) => (n == null || n === '' || Number(n) <= 1 ? 'v1 (before versioning)' : `v${Number(n)}`);
const versionCode = (n) => `fit-v${n == null ? activeVersion : n}`;

const lc = (v) => String(v == null ? '' : v).toLowerCase();

function splitList(value) {
  return String(value || '')
    .split(/[,;|]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// Straight-line distances between the cities the prototype operates in, used
// for its nearby-city fallback (locationProximity).
const CITY_DISTANCES_KM = {
  'hyderabad|bengaluru': 570,
  'hyderabad|pune': 560,
  'bengaluru|pune': 840,
  'hyderabad|warangal': 145,
  'hyderabad|vijayawada': 275,
  'bengaluru|mysuru': 145,
  'pune|mumbai': 150,
};

function locationProximity(fromCity, toCity) {
  const a = lc(fromCity).trim();
  const b = lc(toCity).trim();
  if (!a || !b) return null;
  if (a === b) return { km: 0, band: 'same city' };
  const km = CITY_DISTANCES_KM[[a, b].sort().join('|')];
  if (km == null) return null;
  const band = km <= 25 ? 'same metro' : km <= 100 ? 'nearby' : km <= 200 ? 'regional' : 'far';
  return { km, band };
}

// "₹14L - ₹20L" -> { lo: 14, hi: 20 }
function reqSalaryRange(requirement) {
  const nums = String(requirement.salary || '').match(/(\d+(?:\.\d+)?)/g);
  if (!nums || nums.length < 2) return null;
  return { lo: Number(nums[0]), hi: Number(nums[1]) };
}

function parseSalary(value) {
  const m = String(value || '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function noticeDays(value) {
  const s = lc(value);
  if (!s) return null;
  if (s.includes('immediate')) return 0;
  const m = s.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

// B8 eligibility: notice in DAYS, reading months / weeks properly ("1 Month"
// = 30, "2 weeks" = 14). null when it cannot be read. (noticeDays() above is
// the Fit score's own reading and stays as it is, so no Fit number moves.)
function noticeDaysStrict(value) {
  const s = lc(value).trim();
  if (!s) return null;
  if (/immediate|serving|^0\b|^nil|^none|^no notice/.test(s)) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)\s*(m|w|d)?/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] || (/month/.test(s) ? 'm' : /week/.test(s) ? 'w' : 'd');
  return Math.round(n * (unit === 'm' ? 30 : unit === 'w' ? 7 : 1));
}

function joiningDays(value) {
  const s = lc(value);
  if (!s) return 30;
  if (s.includes('immediate')) return 0;
  const m = s.match(/(\d+)/);
  return m ? Number(m[1]) : 30;
}

// as people type it: "2-5", "2 to 5", "upto 2", "5+", "minimum 3", "above 1 year", "3 years", "freshers". 40 = no upper limit.
function parseExperienceRange(value) {
  const s = String(value || '').toLowerCase();
  const range = s.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
  if (range) return { lo: Number(range[1]), hi: Number(range[2]) };
  const upto = s.match(/\bup\s*to\s*(\d+(?:\.\d+)?)/);
  if (upto) return { lo: 0, hi: Number(upto[1]) };
  if (s.includes('month') || (s.includes('fresher') && s.includes('experienced'))) return null;
  const least = s.match(/(\d+(?:\.\d+)?)\s*\+/)
    || s.match(/(?:\bmin(?:imum)?\b\.?|\bat\s*least|\babove|\bmore than)\s*(\d+(?:\.\d+)?)/)
    || s.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\b/);
  if (least) return { lo: Number(least[1]), hi: 40 };
  return s.includes('fresher') ? { lo: 0, hi: 1 } : null;
}

// DESIGNATION (26 Dec 2026, "matched to the requirement: salary, experience or designation"): the job title against the current designation.
// Level words and filler are dropped and the first four letters kept (nurse = nursing); no word in common = a different kind of work.
const DESIGNATION_PENALTY = 15;
const LEVEL_WORDS = new Set(['senior', 'sr', 'junior', 'jr', 'assistant', 'asst', 'associate', 'assoc', 'trainee', 'executive', 'officer', 'staff', 'head', 'lead', 'chief', 'deputy', 'manager',
  'the', 'of', 'in', 'for', 'and', 'dr', 'mr', 'ms', 'na', 'nil', 'none', 'not', 'applicable', 'student', 'fresher']);
const SAME_WORK = { lecturer: 'professor', faculty: 'professor', developer: 'engineer', programmer: 'engineer', recruiter: 'hr', recruitment: 'hr', accounts: 'accountant' };
const workWords = (text) => new Set(String(text || '').toLowerCase().split(/[^a-z]+/)
  .filter((w) => w.length > 1 && !LEVEL_WORDS.has(w)).map((w) => (SAME_WORK[w] || w).slice(0, 4)));
function designationFit(jobTitle, current) {
  const job = workWords(jobTitle);
  const has = workWords(current);
  if (!job.size || !has.size) return null; // either side says nothing: not judged
  return [...has].some((w) => job.has(w)) ? 'same' : 'different';
}

// resume_: does the resume text name this skill? Whole-word, copes with
// "c++", ".net", "node.js"; a one-letter skill only as a listed item.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function resumeHasSkill(lowerText, skill) {
  const t = String(skill || '').trim().toLowerCase();
  if (!t || !lowerText) return false;
  if (t.length === 1) return new RegExp(`(^|[,|•:;\\n]\\s*)${escapeRe(t)}\\s*([,|•;\\n]|$)`, 'im').test(lowerText);
  return new RegExp(`(^|[^a-z0-9+#])${escapeRe(t).replace(/ /g, '[\\s-]*')}(?![a-z0-9+#])`, 'i').test(lowerText);
}
const squashEdu = (v) => lc(v).replace(/[^a-z0-9]/g, '');

// FAIRNESS (2026-11-17, scripts/ai-bias-test.js; docs/AI-BIAS-TEST-REPORT.md):
// a skill is looked for in the resume's WORK text only. The person's own name,
// e-mail addresses, links, and the "Name: / Father's name: / Declaration"
// lines are taken out first, so a name that is also a skill word ("Ruby
// Fernandes" for a Ruby job, "java.dev@…") never adds a skill. The bias test
// found exactly that: same resume, "Ruby" scored 13 points more than "Robin".
// A skill the person really has is still found in the skills / work lines.
const PERSONAL_LINE = /^[ \t]*(?:(?:full |candidate |father'?s? |mother'?s? |husband'?s? |spouse'?s? )?name[ \t]*[:\-–]|declaration\b).*$/gim;
const scrubCache = new WeakMap();
function skillTextOf(resume, lowerText, name) {
  const key = lc(name).trim();
  const hit = resume && typeof resume === 'object' ? scrubCache.get(resume) : null;
  if (hit && hit.key === key) return hit.text;
  let t = String(lowerText || '')
    .replace(/[^\s@<>()[\]]+@[^\s@<>()[\]]+/g, ' ') // e-mail addresses
    .replace(/\b(?:https?:\/\/|www\.)\S+/g, ' ') // links
    .replace(/\b(?:linkedin|github)\.com\/\S*/g, ' ')
    .replace(PERSONAL_LINE, ' ');
  const parts = key.replace(/[^a-z0-9' .-]/g, ' ').split(/[\s.]+/).filter((p) => p.length >= 2);
  if (parts.length) {
    const seq = (list) => list.map(escapeRe).join('[\\s.,]+');
    const orders = parts.length > 1 ? [parts, [...parts].reverse()] : [parts];
    orders.forEach((o) => { t = t.replace(new RegExp(`(^|[^a-z0-9])${seq(o)}(?![a-z0-9])`, 'g'), '$1 '); });
    // A first line that is only the person's own name (or part of it): "RUBY".
    const lines = t.split('\n');
    const first = lines.findIndex((l) => l.trim());
    if (first >= 0 && lines[first].trim().split(/[\s.,]+/).filter(Boolean).every((w) => parts.includes(w))) lines[first] = ' ';
    t = lines.join('\n');
  }
  if (resume && typeof resume === 'object') scrubCache.set(resume, { key, text: t });
  return t;
}

// computeMatch(candidate, requirement, { resume })
//   resume (optional) = { text, parsed } of the candidate's CURRENT resume
//   (utils/resumeMatch.js). When present, skills / experience / education are
//   read from the RESUME (resume text + parsed fields, plus the profile's own
//   skills); without it they come from the profile fields, as before.
// Returns the prototype's breakdown plus the three numbers every match shows:
//   overall · resumePct (skills + experience + education) · locPct.
function computeMatch(candidate, requirementIn, opts = {}) {
  const reasons = []; // why it matched
  const gaps = []; // what reduced the score
  // THE JOB'S OWN TEXT (founder 2026-11-30, utils/jobTextFacts.js): most requirements came from the clients' sheets with only a block of
  // text. Where a typed field is empty, the years, the salary budget and the place are read from that text (a typed field always wins).
  const jt = JT.factsOf(requirementIn || {});
  const requirement = { ...(requirementIn || {}) };
  const fromText = [];
  if (!String(requirement.experience || '').trim() && jt.experience) { requirement.experience = jt.experience; fromText.push(`${jt.experience} years of experience`); }
  if (!/\d/.test(String(requirement.salary || '')) && jt.salaryMax) { requirement.salary = `up to ${jt.salaryMax}`; requirement.salaryType = 'Monthly'; fromText.push('the salary budget'); }
  if (!String(requirement.location || '').trim()) {
    const place = jt.location || (requirementIn && requirementIn.client && requirementIn.client.location) || null;
    if (place) { requirement.location = place; fromText.push(`the place (${place})`); }
  }
  if (fromText.length) reasons.push(`Read from the job's own text: ${fromText.join(', ')}`);
  // THE RESUME, ON EVERY SCREEN (founder 2026-11-30: "complete ga resume ni confirm ga base cheskoni"): the one passed in, else the
  // person's current resume on file (utils/resumeCache.js) - before, only one screen passed it and the rest scored the typed profile.
  const given = opts && opts.resume && (opts.resume.text || opts.resume.parsed) ? opts.resume : null;
  const resume = given || (opts && opts.noResume ? null : RC.resumeOf(candidate && candidate.id));
  const rParsed = (resume && resume.parsed) || {};
  // FAIRNESS: the resume text without the person's name, e-mail, links and personal lines (skillTextOf above).
  const rLower = resume ? skillTextOf(resume, lc(resume.lowerText != null ? resume.lowerText : resume.text), candidate && candidate.name) : '';

  // fit_ (2026-10-03): most real jobs have no must-have skills typed in, but
  // they do name a specialisation ("Dermatology"). Then that specialisation is
  // the one must-have — read from the profile's skills / specialisation and
  // from the resume text.
  const typedMand = splitList(requirement.skills);
  const specAsSkill = !typedMand.length && requirement.specialisation ? splitList(requirement.specialisation).slice(0, 1) : [];
  const mandList = typedMand.length ? typedMand : specAsSkill;
  let candSkills = [...splitList(candidate.skills), ...splitList(candidate.specialization)];
  if (resume) {
    const fromResume = new Set([...candSkills, ...(Array.isArray(rParsed.skills) ? rParsed.skills.map(lc) : [])]);
    [...mandList, ...splitList(requirement.goodToHaveSkills)].forEach((s) => {
      if (resumeHasSkill(rLower, s)) fromResume.add(s);
    });
    candSkills = [...fromResume];
  }
  // B8 semantic (only when the Admin switched "Match by meaning" on): a skill
  // written another way counts — "ReactJS" for "React.js", "accounts
  // executive" for "accountant". Without opts.semantic this block does nothing.
  const sem = opts && opts.semantic ? opts.semantic : null;
  const sameMeaning = [];
  if (sem && sem.canonical) {
    let have = null; // built only when a job skill is not there word for word
    const textHas = (s) => !!rLower && (sem.variantsOf ? sem.variantsOf(s) : [s]).some((v) => resumeHasSkill(rLower, v));
    [...mandList, ...splitList(requirement.goodToHaveSkills)].forEach((s) => {
      if (candSkills.includes(s)) return;
      if (!have) have = new Set(candSkills.map((x) => sem.canonical(x)));
      if (have.has(sem.canonical(s)) || textHas(s)) { candSkills.push(s); sameMeaning.push(s); }
    });
  }

  /* 1. Mandatory skills (heaviest single signal) */
  const mand = mandList;
  const mandMatched = mand.filter((s) => candSkills.includes(s));
  const mandMissing = mand.filter((s) => !candSkills.includes(s));
  let mandPct = mand.length ? mandMatched.length / mand.length : 0.6;
  // THE SUBJECTS THE JOB NAMES (its text: "CSE - 40k, Physics - 20-25k, Mathematics ..."), when no skill or specialisation is typed:
  // the person must show ONE of them - in the resume, the skills, the specialisation or the education (a college asks for several).
  const personText = ` ${[candidate.skills, candidate.specialization, candidate.education, rLower].filter(Boolean).join(' \n ').toLowerCase()} `;
  let subjectsAsked = [];
  let subjectsHad = [];
  if (!mand.length && jt.subjects.length) {
    subjectsAsked = jt.subjects;
    subjectsHad = JT.personSubjects(personText, jt.subjects);
    if (subjectsHad.length) {
      mandPct = 1;
      reasons.push(`Has the subject the job asks for: ${subjectsHad.join(', ')}${resume ? ' (from the resume and profile)' : ' (from the profile)'}`);
    } else {
      mandPct = 0.2;
      gaps.push(`None of the job's subjects found${resume ? ' in the resume or profile' : ' in the profile (no resume on file)'}: ${jt.subjects.join(', ')}`);
    }
  }
  if (mandMatched.length) {
    reasons.push(`Matches ${mandMatched.length} of ${mand.length} mandatory skill(s): ${mandMatched.join(', ')}`);
  }
  if (mandMissing.length) gaps.push(`Missing mandatory skill(s): ${mandMissing.join(', ')}`);
  if (sameMeaning.length) reasons.push(`Same meaning, written differently: ${sameMeaning.join(', ')}`);

  /* 2. Good-to-have skills (lighter) */
  const good = splitList(requirement.goodToHaveSkills);
  const goodMatched = good.filter((s) => candSkills.includes(s));
  const goodPct = good.length ? goodMatched.length / good.length : 0.5;
  if (goodMatched.length) {
    reasons.push(`Also has ${goodMatched.length} good-to-have skill(s): ${goodMatched.join(', ')}`);
  } else if (good.length) {
    gaps.push(`No good-to-have skills matched (${good.join(', ')})`);
  }

  /* 3. Total experience */
  let expPct = 0.6;
  let expReason = requirement.experience ? `Required ${requirement.experience}; candidate experience not on file` : "The requirement does not ask for a number of years";
  const resumeYears = resume && Number(rParsed.totalExperienceYears) > 0 ? Number(rParsed.totalExperienceYears) : null;
  const totalExp = resumeYears != null ? resumeYears : (Number(candidate.experienceYears) || 0);
  const range = parseExperienceRange(requirement.experience);
  // experience not on file is not "0 years": a freshers / "upto" job would otherwise count it as a fit
  if (range && (range.lo > 0 || resumeYears != null || candidate.experienceYears != null)) {
    const { lo, hi } = range;
    if (totalExp >= lo && totalExp <= hi) {
      expPct = 1;
      expReason = `${totalExp} yrs is inside the required ${requirement.experience}`;
      reasons.push(expReason);
    } else if (totalExp > hi) {
      expPct = 0.75;
      expReason = `${totalExp} yrs is above the required ${requirement.experience}`;
      gaps.push('Over-qualified on total experience');
    } else if (totalExp > 0) {
      expPct = Math.max(0.2, totalExp / lo);
      expReason = `${totalExp} yrs is below the required ${requirement.experience}`;
      gaps.push(expReason);
    }
  }

  /* 4. Relevant experience */
  const relRaw = candidate.relevantExperienceYears;
  const relev = relRaw === null || relRaw === undefined || relRaw === '' ? NaN : Number(relRaw); // empty is unknown, not 0
  let relevPct = 0.6;
  let relevReason = 'Relevant experience not on file';
  if (Number.isFinite(relev) && range) {
    const { lo } = range;
    if (relev >= lo) {
      relevPct = 1;
      relevReason = `${relev} yrs relevant experience meets the ${lo}+ yr bar`;
      reasons.push(relevReason);
    } else {
      relevPct = Math.max(0.2, relev / lo);
      relevReason = `${relev} yrs relevant vs ${lo} yrs required`;
      gaps.push(relevReason);
    }
  }

  /* 5. Education */
  let eduPct = 0.5;
  let eduReason = 'Education not on file';
  const resumeEdu = resume && Array.isArray(rParsed.education) && rParsed.education.length ? rParsed.education.join(', ') : null;
  const candEdu = resumeEdu || candidate.education;
  if (candEdu) {
    const need = lc(requirement.education);
    const needFirst = need.split(',')[0].trim();
    const degHad = jt.degrees.length ? JT.personDegrees(` ${lc(candEdu)} ${personText} `, jt.degrees) : [];
    if ((!need || need === '—' || need === 'any degree') && jt.degrees.length) {
      // the degrees the job's text names (M.Tech, PhD, MCA, B.Ed ...): any one of them
      eduPct = degHad.length ? 1 : 0.55;
      eduReason = degHad.length ? `Has the degree the job asks for: ${degHad.join(', ')}` : `The job asks for ${jt.degrees.join(' / ')}; education on file: ${candEdu}`;
      (degHad.length ? reasons : gaps).push(eduReason);
    } else if (!need || need === '—' || need === 'any degree') {
      eduPct = 0.85;
      eduReason = `Education on file: ${candEdu}`;
    } else if (lc(candEdu).includes(needFirst) || (squashEdu(needFirst) && squashEdu(candEdu).includes(squashEdu(needFirst)))) {
      eduPct = 1;
      eduReason = `Education matches (${requirement.education})`;
      reasons.push(eduReason);
    } else {
      eduPct = 0.6;
      eduReason = `Education is ${candEdu}; role asks for ${requirement.education}`;
      gaps.push(eduReason);
    }
  } else {
    gaps.push('No education on file');
  }

  /* 6/7. Current + preferred location */
  let locPct = 0.5;
  let locReason = 'Location preference not on file';
  let locKm = null;
  let locBand = null;
  // resume_: cities are compared NORMALISED (utils/locationMatch.js —
  // Secunderabad = Hyd = Kukatpally = Hyderabad). Same city 100, preferred
  // city 90, then the nearby-city distance bands. The resume's location
  // stands in when the profile has none.
  const candLocation = candidate.location || (resume && rParsed.location) || '';
  const pref = lc(candidate.preferredLocation);
  const curr = lc(candLocation);
  const reqLoc = lc(requirement.location).trim();
  const reqCities = citiesOf(requirement.location);
  const reqKeys = reqCities.map((c) => c.key);
  const currCities = citiesOf(candLocation);
  const prefCities = citiesOf(candidate.preferredLocation);
  const sameCity = reqKeys.length && currCities.some((c) => reqKeys.includes(c.key));
  const prefCity = reqKeys.length && prefCities.some((c) => reqKeys.includes(c.key));
  const nearest = (cands) => {
    let best = null;
    cands.forEach((c) => reqCities.forEach((r) => {
      const p = locationProximity(c.label, r.label);
      if (p && (!best || p.km < best.km)) best = { ...p, from: c.label };
    }));
    return best;
  };
  if (requirement.workMode === 'Remote') {
    locPct = 1;
    locReason = 'Remote role — no location constraint';
    reasons.push(locReason);
  } else if (!reqLoc) {
    locPct = 1;
    locReason = "The job's place is not known (not typed and not in its text): location not compared";
  } else if (sameCity || (curr && curr.includes(reqLoc))) {
    locPct = 1;
    locReason = `Same city — currently in ${candLocation}`;
    reasons.push(locReason);
  } else if (prefCity || (pref && pref.includes(reqLoc))) {
    locPct = 0.9;
    locReason = `Preferred location matches ${requirement.location}`;
    reasons.push(locReason);
  } else {
    const pNear = nearest(prefCities) || locationProximity(candidate.preferredLocation, requirement.location);
    const cNear = nearest(currCities) || locationProximity(candLocation, requirement.location);
    const best = [pNear, cNear].filter(Boolean).sort((x, y) => x.km - y.km)[0];
    if (best) {
      const fromCity = best.from || (pNear && best === pNear ? candidate.preferredLocation : candLocation);
      locKm = best.km;
      locBand = best.band;
      if (best.km <= 25) {
        locPct = 0.95;
        locReason = `${fromCity} is ${best.km} km from ${requirement.location} (${best.band})`;
        reasons.push(locReason);
      } else if (best.km <= 50) {
        locPct = 0.85;
        locReason = `${fromCity} is ${best.km} km from ${requirement.location} (${best.band})`;
        reasons.push(locReason);
      } else if (best.km <= 100) {
        locPct = 0.7;
        locReason = `${fromCity} is ${best.km} km from ${requirement.location} (${best.band}) — commutable with relocation`;
        reasons.push(locReason);
      } else if (best.km <= 200) {
        locPct = 0.5;
        locReason = `${fromCity} is ${best.km} km from ${requirement.location} (${best.band}) — relocation needed`;
        gaps.push(locReason);
      } else {
        locPct = 0.3;
        locReason = `${fromCity} is ${best.km} km from ${requirement.location} — outside the nearby radius`;
        gaps.push(locReason);
      }
    } else if (pref || curr) {
      locPct = 0.4;
      locReason = `Candidate in ${candLocation || '—'} (prefers ${candidate.preferredLocation || '—'}); role is in ${requirement.location}`;
      gaps.push(locReason);
    }
  }

  /* 8. Work mode */
  let modePct = 0.7;
  let modeReason = 'No work-mode preference on file';
  if (candidate.preferredWorkMode) {
    if (lc(candidate.preferredWorkMode) === lc(requirement.workMode)) {
      modePct = 1;
      modeReason = `Work mode matches (${requirement.workMode})`;
      reasons.push(modeReason);
    } else {
      modePct = 0.45;
      modeReason = `Prefers ${candidate.preferredWorkMode}; role is ${requirement.workMode}`;
      gaps.push(modeReason);
    }
  }

  /* 9. Employment type */
  let empPct = 0.7;
  let empReason = 'No employment-type preference on file';
  if (candidate.preferredEmploymentType && requirement.employmentType) {
    if (lc(candidate.preferredEmploymentType) === lc(requirement.employmentType)) {
      empPct = 1;
      empReason = `Employment type matches (${requirement.employmentType})`;
      reasons.push(empReason);
    } else {
      empPct = 0.5;
      empReason = `Prefers ${candidate.preferredEmploymentType}; role is ${requirement.employmentType}`;
      gaps.push(empReason);
    }
  }

  /* 10/11. Salary: what the person expects vs the client's budget (utils/salaryFit.js matchFactor: the ONE helper).
     Not known (no salary / unreadable / no budget) = null = left out of the score and the weights re-normalised.
     The wording never carries rupees, so a reason line can be shown to any login that may see a score. */
  const salF = SALARY.matchFactor(candidate, requirement);
  const salPct = salF.known ? salF.pct / 100 : null;
  let salReason;
  if (salF.known) {
    if (salF.band === 'within') {
      salReason = salF.belowRange ? "Wants less than the client's minimum: within budget" : "Wants pay inside the client's budget";
      reasons.push(salF.belowRange ? 'Salary is inside the client budget (below the minimum)' : 'Salary is inside the client budget');
    } else if (salF.band === 'slightly') {
      salReason = "Wants a little more than the client's maximum";
      gaps.push('Salary is slightly above the client budget');
    } else {
      salReason = "Wants more than the client's maximum";
      gaps.push('Salary is above the client budget');
    }
  } else {
    salReason = `Salary: not known. ${salF.why}`;
  }

  /* 16. AI interview score (optional factor; only when its weight is above 0 and the person has a score) */
  const aiRaw = opts && opts.aiScore;
  const aiPct = aiRaw !== null && aiRaw !== undefined && aiRaw !== '' && Number.isFinite(Number(aiRaw)) ? Math.max(0, Math.min(100, Number(aiRaw))) / 100 : null;

  /* 12. Notice period vs joining timeline */
  let notPct = 0.7;
  let notReason = 'Notice period not on file';
  const nd = noticeDays(candidate.noticePeriod);
  const jd = joiningDays(requirement.joiningTimeline);
  if (nd != null) {
    if (nd <= jd) {
      notPct = 1;
      notReason = `${candidate.noticePeriod} fits the ${requirement.joiningTimeline || 'joining'} timeline`;
      reasons.push(notReason);
    } else {
      notPct = Math.max(0.25, jd / Math.max(nd, 1));
      notReason = `${candidate.noticePeriod} is longer than the ${requirement.joiningTimeline || 'required'} timeline`;
      gaps.push(notReason);
    }
  }

  /* 13. Job preference */
  let jpPct = 0.7;
  let jpReason = 'No job preference on file';
  if (candidate.jobPreference && requirement.jobPreference) {
    const cp = splitList(candidate.jobPreference);
    const rp = splitList(requirement.jobPreference);
    const hit = cp.some((x) => rp.includes(x));
    jpPct = hit ? 1 : 0.5;
    jpReason = hit
      ? `Job preference matches (${requirement.jobPreference})`
      : `Prefers ${candidate.jobPreference}; role is ${requirement.jobPreference}`;
    (hit ? reasons : gaps).push(jpReason);
  }

  /* 14. Availability */
  let availPct = 0.8;
  let availReason = 'Availability not stated';
  if (candidate.availability) {
    const ok = !lc(candidate.availability).includes('not');
    availPct = ok ? 1 : 0.4;
    availReason = `Availability: ${candidate.availability}`;
    (ok ? reasons : gaps).push(availReason);
  }

  const W = activeWeights; // fit_: the Admin weights (setActiveWeights), else WEIGHTS
  // Every factor as [value 0..1 or null if not known, weight]; the known ones are re-normalised to 100%.
  const parts = {
    mand: [mandPct, W.mand], good: [goodPct, W.good], exp: [expPct, W.exp], relev: [relevPct, W.relev], edu: [eduPct, W.edu],
    loc: [locPct, W.loc], mode: [modePct, W.mode], emp: [empPct, W.emp], sal: [salPct, W.sal], notice: [notPct, W.notice],
    jp: [jpPct, W.jp], avail: [availPct, W.avail], ai: [aiPct, W.ai],
  };
  let num = 0;
  let den = 0;
  Object.keys(parts).forEach((k) => {
    const [v, w] = parts[k];
    if (v === null || !(w > 0)) return;
    num += v * w;
    den += w;
  });
  const base = den > 0 ? num / den : 0;
  let overall = Math.round(base * 100);
  // What each part counted for in THIS score (%), after the not-known ones were left out.
  const shares = {};
  Object.keys(FIT_GROUPS).forEach((g) => {
    const sum = FIT_GROUPS[g].reduce((a, k) => (parts[k][0] === null || !(parts[k][1] > 0) ? a : a + parts[k][1]), 0);
    shares[g] = den > 0 ? Math.round((sum / den) * 100) : 0;
  });
  // B8 semantic part: a small extra weight (s = its points / the weights'
  // points), averaged in. Only when opts.semantic carries a similarity —
  // otherwise `overall` above is untouched, to the digit.
  let semanticPct = null;
  if (sem && Number.isFinite(Number(sem.pct)) && Number(sem.share) > 0) {
    semanticPct = Math.max(0, Math.min(100, Math.round(Number(sem.pct))));
    const s = Number(sem.share);
    overall = Math.round(((base + (semanticPct / 100) * s) / (1 + s)) * 100);
    if (semanticPct >= 60) reasons.push(`Profile talks about the same work (${semanticPct}% similar${sem.shared && sem.shared.length ? `: ${sem.shared.join(', ')}` : ''})`);
    else if (semanticPct < 25) gaps.push(`Profile talks about different work (${semanticPct}% similar)`);
  }

  /* 15. Specialisation (spec D): an exact master-specialisation match gets extra weight */
  let specMatch = null; // 'exact' | 'different' | null (either side not mapped)
  if (requirement.specialisationId && candidate.specialisationId) {
    if (requirement.specialisationId === candidate.specialisationId) {
      specMatch = 'exact';
      overall = Math.min(100, overall + activeSpecBonus);
      reasons.push(`Same specialisation${requirement.specialisationName ? ` (${requirement.specialisationName})` : ''}`);
    } else {
      specMatch = 'different';
      gaps.push('Different specialisation');
    }
  }

  /* 16. Designation: only when both say something */
  const desig = designationFit(requirement.title, candidate.currentDesignation);
  if (desig === 'different') {
    overall = Math.max(0, overall - DESIGNATION_PENALTY);
    gaps.push(`Different designation: ${candidate.currentDesignation} (the job is ${requirement.title})`);
  } else if (desig === 'same') reasons.push(`Designation fits (${candidate.currentDesignation})`);

  // resume_: the RESUME number — skills, experience and education only,
  // on the same weights, renormalised to 100.
  const rW = W.mand + W.good + W.exp + W.relev + W.edu;
  const resumePct = Math.round(((mandPct * W.mand + goodPct * W.good + expPct * W.exp + relevPct * W.relev + eduPct * W.edu) / rW) * 100);
  const locationPctRounded = Math.round(locPct * 100);

  return {
    overall,
    // B8: which scoring version produced this number ("fit-v3").
    fitVersion: versionCode(),
    // B8 eligibility: the person's notice and the job's longest allowed notice, in days.
    noticeDaysNum: noticeDaysStrict(candidate.noticePeriod),
    noticeMaxDays: noticeDaysStrict(requirement.noticePeriodMax),
    noticeText: candidate.noticePeriod || null,
    noticeMaxText: requirement.noticePeriodMax || null,
    semanticPct,
    sameMeaningSkills: sameMeaning,
    specMatch,
    designationFit: desig,
    resumePct,
    resumeSource: resume ? 'resume' : 'profile',
    // what the job's own text asked for and what was found (utils/jobTextFacts.js, 2026-11-30)
    jobText: { subjects: subjectsAsked, subjectsHad, degrees: jt.degrees, readFromText: fromText },
    locationMatched: locationPctRounded >= LOCATION_MATCH_PCT,
    // fit_: plain numbers for the one-line reason ("3 years more experience").
    expYears: totalExp > 0 ? totalExp : null,
    expNeedMin: range ? range.lo : null,
    expShortYears: range && totalExp > 0 && totalExp < range.lo ? Math.round((range.lo - totalExp) * 10) / 10 : 0,
    mandatoryCount: mand.length,
    mandatoryFromSpecialisation: specAsSkill.length > 0,
    eduMatched: eduPct >= 0.85,
    reasons,
    gaps,
    matchedSkills: mandMatched,
    missingSkills: mandMissing,
    goodMatched,
    goodMissing: good.filter((s) => !candSkills.includes(s)),
    skillsPct: Math.round(mandPct * 100),
    goodPct: Math.round(goodPct * 100),
    expPct: Math.round(expPct * 100),
    expReason,
    relevPct: Math.round(relevPct * 100),
    relevReason,
    eduPct: Math.round(eduPct * 100),
    eduReason,
    locPct: Math.round(locPct * 100),
    locReason,
    locKm,
    locBand,
    modePct: Math.round(modePct * 100),
    modeReason,
    empPct: Math.round(empPct * 100),
    empReason,
    // Salary (utils/salaryFit.js matchFactor): % is null while it is not known. Never rupees.
    salPct: salF.known ? Math.round(salPct * 100) : null,
    salReason,
    salKnown: salF.known,
    salState: salF.state,
    salBand: salF.band,
    salWord: salF.word,
    salBelowRange: salF.belowRange,
    salWhy: salF.why,
    // The AI interview score (null = the person has none) and whether it counted in this Fit.
    aiPct: aiPct === null ? null : Math.round(aiPct * 100),
    aiCounted: aiPct !== null && W.ai > 0,
    // The four parts the breakdown shows (utils/fitBreakdown.js) and what each counted for.
    factors: { resume: resumePct, ai: aiPct === null ? null : Math.round(aiPct * 100), location: locationPctRounded, salary: salF.known ? Math.round(salPct * 100) : null },
    shares,
    notPct: Math.round(notPct * 100),
    notReason,
    jpPct: Math.round(jpPct * 100),
    jpReason,
    availPct: Math.round(availPct * 100),
    availReason,
  };
}

// resume_: ELIGIBLE = overall >= threshold AND no mandatory skill missing AND
// the location matches. Returns { eligible, why[] } (why = what failed).
function eligibilityOf(match, threshold = ELIGIBLE_THRESHOLD) {
  const why = [];
  if (match.overall < threshold) why.push(`Overall ${match.overall}% is below ${threshold}%`);
  if (match.missingSkills && match.missingSkills.length) why.push(`Missing mandatory: ${match.missingSkills.join(', ')}`);
  // fit_ (2026-10-03): a job that lists NO must-have skill cannot vouch for
  // anyone — otherwise every person "fits" every such job on location alone.
  // An exact master-specialisation match stands in for the skills.
  if (match.mandatoryCount === 0 && match.specMatch !== 'exact') why.push('The requirement lists no must-have skills yet');
  if (!match.locationMatched) why.push('Location does not match');
  // B8: a notice period longer than the job allows.
  if (match.noticeDaysNum != null && match.noticeMaxDays != null && match.noticeDaysNum > match.noticeMaxDays) {
    why.push(`Notice ${match.noticeText} is longer than the requirement allows (${match.noticeMaxText})`);
  }
  return { eligible: why.length === 0, why };
}

// B8 OVERRIDE: the reasons that make adding this person to the job an
// override — fails must-have skills, the minimum Fit, notice or location.
// ("The job lists no must-have skills yet" is about the JOB, not the person,
// so it never asks for an override.)
function overrideWhy(match, threshold = ELIGIBLE_THRESHOLD) {
  return eligibilityOf(match, threshold).why.filter((w) => !/lists no must-have skills/.test(w));
}

// Ranked list of candidates not already in this requirement's pipeline.
function rankCandidates(candidates, requirement, { excludeIds = new Set(), threshold = MATCH_THRESHOLD } = {}) {
  return candidates
    .filter((c) => !excludeIds.has(c.id))
    .map((c) => ({ ...c, match: computeMatch(c, requirement) }))
    .filter((c) => c.match.overall >= threshold)
    .sort((a, b) => b.match.overall - a.match.overall);
}

module.exports = {
  MATCH_THRESHOLD, SUGGESTION_THRESHOLD, ELIGIBLE_THRESHOLD, LOCATION_MATCH_PCT, WEIGHTS, FIT_GROUPS, SPEC_EXACT_BONUS, computeMatch, rankCandidates, eligibilityOf,
  setActiveWeights, getActiveWeights, setActiveSpecBonus,
  // B8 versioning
  setActiveVersion, getActiveVersion, versionLabel, versionCode, getActiveSpecBonus: () => activeSpecBonus,
  overrideWhy, noticeDaysStrict,
};

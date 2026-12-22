// ---------------------------------------------------------------------------
// "ARE THESE DETAILS CORRECT?" (founder 2026-12-05). After the questions the candidate sees what we hold and corrects what is wrong.
//   imported details (an ATS candidate or an Omni-Channel contact with this phone number): shown along with their answers (their answer wins)
//   only a phone number: their answers alone
// A correction is kept in the chat and told to the recruiter; the ATS record itself is not changed from here.
// ---------------------------------------------------------------------------

// [answers key, label, words that name it in a correction]  (order matters: "preferred location" before "location")
const FIELDS = [
  ['name', 'Name', 'full name|name|peru'],
  ['email', 'Email', 'e-?mail( id)?|mail id'],
  ['preferred', 'Preferred location', 'preferred (location|city|place)|preferred'],
  ['location', 'Current location', 'current (location|city)|location|city|place|area'],
  ['qualification', 'Qualification', 'highest qualification|qualification|degree|speciali[sz]ation'],
  ['passing', 'Passed / %', 'passing( year)?|passed out|passed|year of passing|percentage|cgpa'],
  ['teaching', 'Experience', 'teaching experience|experience|exp'],
  ['company', 'Working at', 'current (company|college|employer)|company|college|working at|employer'],
  ['expected', 'Expected salary', 'expected (salary|ctc)'],
  ['salary', 'Current salary', '(current )?(salary|ctc)'],
  ['ratification', 'Ratification', 'ratification( year)?'],
  ['notice', 'Notice period', 'notice( period)?'],
  ['joining', 'Can join', 'joining( date)?'],
  ['phd', 'Ph.D.', 'ph\\.? ?d\\.?( status)?'],
  ['netset', 'NET / SET / GATE', 'net|set|slet|gate'],
  ['research', 'Publications', 'publications?|research'],
  ['phdwhen', 'Ph.D. completes', 'ph\\.? ?d\\.? (completes?|completion|year)'],
  ['phdjoin', 'Join while pursuing Ph.D.', 'join(ing)? while'],
  ['role', 'Role applied for', 'role applied for|applied role'],
  ['registration', 'Registration / licence', 'registration|licen[cs]e'],
  ['dexp', 'Relevant experience', 'relevant experience'],
  ['stack', 'Skills / technologies', 'skills|technologies|stack'],
  ['plant', 'Machines / processes', 'machines|processes'],
  ['shift', 'Shift', 'shift'],
];

const Answers = require('./educationAnswers');

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

/** Their own answer, only when it can be that detail: chats from before the check still hold "ok" or a complaint as a value. */
function said(answers, key) {
  const v = answers && answers[key];
  return v && v !== 'told earlier' ? Answers.check(key, v) : null;
}

// THE VALUE, NOT THEIR SENTENCE (founder 2026-12-12: "nenem type chesthey adhey teeskuntundhi, specific number teesukovali"): "2026 with 8.6" is a year and a CGPA,
// "as a fresher im expecting 3 lpa" is an expected salary of 3 LPA, "no there is no early release, my notice period is 1 month" is No and 1 month.
// Only what is shown is shortened; their own words stay in the chat and in the answers. Where no value can be picked out, their words are shown.
const DURATION = /\b(\d{1,3}|one|two|three|four|six)\s*[- ]?\s*(days?|weeks?|months?)\b/i;
const AMOUNT = /(\d[\d,]*(?:\.\d+)?)\s*(lpa\b|lakhs?\b|lacs?\b|k\b|thousand\b)?(?!\s*\+?\s*(?:years?|yrs?|months?|days?)\b)/gi;
const NO_EARLY = /\bno\s+early\b|\b(early|release|relieving)\b[^.,;]{0,30}\b(no|not|ledu)\b|\bnot\s+possible\b|^\s*no\b/i;
const unit = (u) => (!u ? '' : /^l/i.test(u) ? ' LPA' : /^k$/i.test(u) ? 'k' : ' thousand');

function values(key, label, v) {
  if (key === 'passing') {
    const year = (v.match(/\b(19|20)\d{2}\b/) || [])[0];
    const rest = year ? v.replace(year, ' ') : v;
    const score = (rest.match(/\b\d{1,2}(\.\d{1,2})?\s*(%|percent\w*|cgpa|gpa)/i) || rest.match(/\b\d\.\d{1,2}\b/) || rest.match(/\b[4-9]\d(\.\d+)?\b/) || [])[0];
    const out = [];
    if (year) out.push(['Passed out year', year]);
    if (score) out.push(['Percentage / CGPA', score.replace(/\s*(cgpa|gpa)/i, '').replace(/\s*percent\w*/i, '%').trim()]);
    return out.length ? out : [[label, v]];
  }
  if (key === 'salary' || key === 'expected') {
    const found = [...v.matchAll(AMOUNT)].map((m) => `${m[1]}${unit(m[2])}`);
    if (!found.length) return [[label, v]];
    const month = /per month|monthly|\bpm\b|\/ ?month|nelaki/i.test(v) ? ' per month' : '';
    if (found.length > 1) {
      const first = v.search(/expect/i);
      const [x, y] = first >= 0 && first < v.search(/current|present|drawing/i) ? [found[1], found[0]] : found;
      return [['Current salary', x + month], ['Expected salary', y + month]];
    }
    const which = key === 'expected' || /expect|looking|want/i.test(v) ? 'Expected salary' : 'Current salary';
    return [[which, found[0] + month]];
  }
  if (key === 'teaching') {
    if (/fresher/i.test(v)) return [[label, 'Fresher']];
    const years = v.match(/\b\d{1,2}(\.\d)?\s*\+?\s*(years?|yrs?|months?)\b/i);
    return [[label, years ? years[0] : v]];
  }
  if (key === 'notice') {
    const out = [];
    if (/early|releas|reliev/i.test(v)) out.push(['Early release', NO_EARLY.test(v) ? 'No' : /\b(yes|possible|can|avunu)\b/i.test(v) ? 'Yes' : null]);
    const d = v.match(DURATION);
    if (d) out.push(['Notice period', d[0]]);
    const kept = out.filter((x) => x[1]);
    return kept.length ? kept : [[label, v]];
  }
  if (key === 'joining') {
    if (/early|releas/i.test(v) && NO_EARLY.test(v)) return [[label, 'No']]; // founder: "No" is enough
    const d = v.match(DURATION);
    if (d) return [[label, d[0]]];
    if (/immediat|any ?time|right away|now\b/i.test(v) && !/\bno\b|\bnot\b/i.test(v)) return [[label, 'Immediately']];
    return [[label, NO_EARLY.test(v) ? 'No' : v]];
  }
  return [[label, v]];
}

/** The lines we hold about them: their answers over the imported record. */
function summary(answers, record) {
  const out = [];
  for (const [key, label] of FIELDS) {
    const v = clean(said(answers, key) || (record && record[key]));
    if (!v) continue;
    for (const [name, value] of values(key, label, v)) {
      const line = `${name}: ${value.length > 45 ? `${value.slice(0, 45)}...` : value}`;
      if (!out.includes(line)) out.push(line);
    }
  }
  return out.join('\n');
}

const OK = /^\s*(yes|yeah|ya|ok|okay|correct|right|all (are )?(correct|right|ok)|yes[, ]+(all )?(correct|right)|avunu|avnu|sare|sari|haan|ha|correct (andi|ga unnayi?|ga undi)|anni correct\w*( ga unnayi?)?)\s*[.!👍]*\s*$/i;
const WRONG = /^\s*(no|2|wrong|not correct|incorrect|kaadu|kadu|ledu|tappu|mistake( undi)?)\s*[.!]*\s*$/i;

/** "Location: Guntur", "salary is 40k, name Ravi K" -> { changes: { location: 'Guntur' }, rest: [parts we could not place] } */
function corrections(input) {
  const labels = FIELDS.map((f) => f[2]).join('|');
  const parts = String(input || '').split(new RegExp(`[\\n;]+|,\\s*(?=(?:my |naa )?(?:${labels})\\b)`, 'i')).map((p) => p && p.trim()).filter(Boolean);
  const changes = {};
  const rest = [];
  for (const part of parts) {
    const bare = part.replace(/^(no|wrong|not correct)\b[\s,.:-]*/i, '').replace(/^(my|naa|the)\s+/i, '');
    const hit = FIELDS.map(([key, , words]) => [key, bare.match(new RegExp(`^(?:${words})\\b\\s*(?:is\\s+wrong\\s*[,.-]*)?\\s*(?:should be|is|:|-|=)?\\s*(.+)$`, 'i'))]).find(([, m]) => m);
    const value = hit && clean(hit[1][hit[1].length - 1]).replace(/^(it is|its|is)\s+/i, '');
    if (value && !/^(wrong|not correct|incorrect|tappu)\b/i.test(value)) changes[hit[0]] = value.slice(0, 200);
    else if (!WRONG.test(part)) rest.push(part.slice(0, 200));
  }
  return { changes, rest };
}

/** What was already on record for this chat (an imported sheet lands in one of these two), or null. */
async function record(conv) {
  /* eslint-disable global-require */
  if (conv && conv.candidateId) {
    const prisma = require('../db');
    const c = await prisma.candidate.findUnique({ where: { id: conv.candidateId } });
    if (!c) return null;
    const salary = [c.currentSalary, c.expectedSalary].filter(Boolean).join(' / ');
    return { name: c.name, email: c.email, location: c.location, preferred: c.preferredLocation, qualification: [c.education, c.specialization].filter(Boolean).join(' '), passing: c.passingYear, teaching: c.experienceYears != null ? `${c.experienceYears} years` : '', company: c.currentCompany, salary };
  }
  if (conv && conv.leadContactId) {
    const c = await require('../outreach/contacts').getRow(conv.leadContactId);
    // a contact made only because they wrote to us holds nothing but their WhatsApp name
    if (!c || !(c.city || c.experience || c.skills || c.company || c.email)) return null;
    return { name: c.name, email: c.email, location: c.city, qualification: c.skills, teaching: c.experience, company: c.company };
  }
  return null;
}

module.exports = { FIELDS, said, summary, corrections, record, OK, WRONG };

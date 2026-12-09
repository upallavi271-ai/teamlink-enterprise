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
  ['salary', 'Salary (current / expected)', '(current |expected )?(salary|ctc)'],
  ['notice', 'Notice period', 'notice( period)?'],
  ['joining', 'Can join', 'joining( date)?'],
  ['phd', 'Ph.D.', 'ph\\.? ?d\\.?( status)?'],
  ['netset', 'NET / SET / GATE', 'net|set|slet|gate'],
  ['research', 'Publications', 'publications?|research'],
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

/** The lines we hold about them: their answers over the imported record. */
function summary(answers, record) {
  const out = [];
  for (const [key, label] of FIELDS) {
    const v = clean(said(answers, key) || (record && record[key]));
    if (v) out.push(`${label}: ${v.length > 45 ? `${v.slice(0, 45)}...` : v}`);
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

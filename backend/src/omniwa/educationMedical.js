// ---------------------------------------------------------------------------
// MEDICAL FACULTY (Anatomy, Hyderabad): the CEO's "Medical Recruitment AI Voice Agent" document, 18 Dec 2026 (founder 2026-12-21: "medical chatbot must understand the
// candidate's questions and answer from the document"). A doctor's question about a fact of this opening is answered here from the document, never by the model:
// a model that is not sure had said "accommodation and transport are provided" and "Sundays are a busy day in hospitals".
//   - confirmed: Anatomy, Hyderabad, MD Anatomy, Professor / Associate Professor / Assistant Professor / Senior Resident, six days a week 9:00 AM to 4:00 PM,
//     salary figures per designation (monthly or yearly NOT confirmed)
//   - never given: the college name, the number of vacancies
//   - not confirmed (we get it checked, nothing is guessed): eligibility, registration, publications, benefits, accommodation, transport, leave, interview
// Only for a doctor / medical faculty chat. -> { ctx, calls, written, reply } or null.
// ---------------------------------------------------------------------------
const MEDICAL = /\b(doctors?|dr\.?|mbbs|md|ms|dnb|dm|mch|anatomy|nmc|senior resident|medical (college|faculty|field)|medico|tutor|demonstrator)\b/i;
const SALARY = { professor: 'Professor: Rs 1.8 to 3 lakh', associate: 'Associate Professor: Rs 1.6 to 2 lakh', assistant: 'Assistant Professor: Rs 1.2 lakh', resident: 'Senior Resident: Rs 90,000' };

const say = (te, en, tel) => (te ? tel : en);
const WHICH_COLLEGE = /\b(which|what|name of)\b[^.?\n]{0,25}\b(college|institution|institute|university|hospital)\b|\b(college|institution|institute|hospital)\b[^.?\n]{0,15}\b(name|which)\b|\btell me the (college|name)|college (peru|name)/i;
const VACANCIES = /\bhow many\b[^.?\n]{0,25}\b(vacanc\w*|posts?|openings?|seats?|positions?|candidates?)\b|\b(number|count) of (vacanc\w*|posts?|openings?|seats?)\b|\bvacanc\w*\b[^.?\n]{0,15}\b(how many|number|count|left|remaining|available)\b|enni (vacanc\w*|posts?|openings?)/i;
const FREQUENCY = /\b(monthly|per month|a month|yearly|per year|annual\w*|per annum|lpa|ctc|in hand|take.?home)\b[^.?\n]{0,30}\?|\bis (it|that|this)\b[^.?\n]{0,20}\b(monthly|yearly|annual\w*|per month|per year)\b|nela(ki|ku)?\s*(aa|a)\b/i;
const SALARY_Q = /\b(salary|package|pay|ctc|stipend|remuneration|jeetham)\b/i;
const SCHEDULE = /\b(working hours?|work(ing)? (days?|schedule|timings?)|timings?|duty hours?|shift|schedule|days? a week|how many days|9\s*(am|:00)|office hours?)\b/i;
const WEEKLY_OFF = /\b(sunday|weekly off|week ?off|saturday|holiday|holidays)\b/i;
const NOT_CONFIRMED = /\b(accommodat\w*|hostel|housing|quarters|transport\w*|cab|bus facility|food|meals?|pf|esi|provident|insurance|gratuity|benefits?|perks|leave\w*|bond|notice buy ?out|relocation (allowance|support)|increment|hike|bonus|incentives?|private practice|consultancy|research (grant|support|funding)|conference|sabbatical|nmc (registration|number)|registration|publications?|papers?|research|journals?|scopus|h.?index|experience (required|needed|criteria)|years? of experience|eligib\w*|criteria|dnb|equivalent qualification|ph\.?\s?d|bcme|teaching experience (is )?(compulsory|mandatory|required))\b/i;
const INTERVIEW = /\b(interview|selection process|process|rounds?|walk.?in|online or|face.?to.?face)\b/i;
const IS_BOT = /\b(are you|r u|you are)\b[^.?\n]{0,15}\b(bot|robot|ai|human|real person|machine|automated)\b|\bbot (or|aa)\b|\bhuman (or|aa)\b/i;
const DESIGNATIONS = /\b(which|what)\b[^.?\n]{0,20}\b(designations?|posts?|positions?|roles?)\b|\bdesignations?\b[^.?\n]{0,15}\b(available|considered|open)\b/i;
const WHERE = /\b(where|which (city|location|place|department))\b[^.?\n]{0,20}\b(job|post|position|role|college|location|opening)\b|\bjob location\b/i;

const NOT_CONFIRMED_EN = 'That has not been confirmed for this opportunity yet, so I do not want to give you wrong information. We will get it checked and tell you here.';
const NOT_CONFIRMED_TE = 'Idi ee opportunity ki inka confirm kaaledu andi, tappu information ivvalenu. Check chesi ikkade cheptamu.';

function salaryFor(t) {
  const picks = [];
  if (/\bassociate\b/i.test(t)) picks.push(SALARY.associate);
  else if (/\bassistant\b/i.test(t)) picks.push(SALARY.assistant);
  else if (/\bprofessor\b/i.test(t)) picks.push(SALARY.professor);
  if (/\b(senior )?resident\b|\bsr\b/i.test(t)) picks.push(SALARY.resident);
  return picks.length ? picks : Object.values(SALARY);
}

/** The medical chat? (their state, the words of this message, or what they said earlier) */
function isMedical(input, deps) {
  const st = (deps && deps.state) || {};
  if (st.answers && st.answers.dept === 'Medical') return true;
  const said = [String(input || ''), ...(((deps && deps.history) || []).filter((m) => m.role === 'user').slice(-6).map((m) => String(m.content || '')))].join(' ');
  return MEDICAL.test(said) || /anatomy|medical/i.test(String((deps && deps.job && deps.job.title) || ''));
}

function medicalReply(input, deps = {}, opts = {}) {
  const t = String(input || '').trim();
  if (!t || !isMedical(t, deps)) return null;
  const te = !!(deps.state && deps.state.te) || !!opts.te;
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const out = (en, tel, handoff) => ({ ctx: { ...ctx, handoff: handoff || null }, calls: [], written: true, reply: say(te, en, tel) });
  const asks = /\?|\b(what|which|how|is|are|do|does|can|will|tell|kya|enti|ela|entha|unda|undhaa)\b/i.test(t);
  if (!asks) return null;
  if (IS_BOT.test(t)) return out("I am TeamLink Consultants' AI assistant, not a human. I can help with this medical faculty opportunity, and if you want to speak to a person, tell me a convenient time.", 'Nenu TeamLink Consultants AI assistant ni andi, manishi ni kaadu. Ee medical faculty opportunity gurinchi help chestanu; manishi tho matladali ante convenient time cheppandi.');
  if (WHICH_COLLEGE.test(t)) return out('We share your profile with a medical college in Hyderabad and message you when the college finds you eligible. The college name is shared only when we are authorised to share it.', 'Mee profile ni Hyderabad lo oka medical college ki pampistamu, college mimmalni eligible ani anukunte ikkade cheptamu. College peru share cheyyadaniki authorisation vachinappudu maatrame cheptamu.', 'A doctor asked for the college name');
  if (VACANCIES.test(t)) return out('We are not able to share vacancy numbers. The designations being considered are Professor, Associate Professor, Assistant Professor and Senior Resident, in the Anatomy department, Hyderabad.', 'Vacancy numbers share cheyyalemu andi. Anatomy department, Hyderabad lo Professor, Associate Professor, Assistant Professor, Senior Resident designations consider chestunnamu.');
  if (FREQUENCY.test(t) && !/\b(working|hours|days)\b/i.test(t)) return out('Whether the figures are monthly or yearly has not been confirmed yet, so I do not want to give you wrong information. We will confirm it with you before you go ahead.', 'Ee figures monthly aa yearly aa ani inka confirm kaaledu andi. Meeru munduku veltaaniki mundu confirm chesi cheptamu.', 'A doctor asked whether the salary is monthly or yearly');
  if (SALARY_Q.test(t)) {
    const lines = salaryFor(t);
    return out(`The salary figures available are:\n${lines.join('\n')}\nWhether these are monthly or yearly is not confirmed yet, and the final terms are confirmed by our team. I cannot promise the maximum.`, `Available salary figures:\n${lines.join('\n')}\nIvi monthly aa yearly aa ani inka confirm kaaledu, final terms maa team confirm chestundi. Maximum promise cheyyalemu.`);
  }
  if (WEEKLY_OFF.test(t)) return out('The confirmed schedule is six days a week, 9:00 AM to 4:00 PM. The weekly off day has not been confirmed; we will check and tell you here.', 'Confirmed schedule: vaaraniki aaru rojulu, 9:00 AM nunchi 4:00 PM varaku. Weekly off day inka confirm kaaledu, check chesi cheptamu.', 'A doctor asked about the weekly off day');
  if (SCHEDULE.test(t)) return out('The schedule is six days a week, from 9:00 AM to 4:00 PM.', 'Schedule: vaaraniki aaru rojulu, 9:00 AM nunchi 4:00 PM varaku.');
  if (DESIGNATIONS.test(t)) return out('The designations being considered are Professor, Associate Professor, Assistant Professor and Senior Resident, in the Anatomy department, Hyderabad. The qualification shared for this requirement is MD Anatomy.', 'Anatomy department, Hyderabad lo Professor, Associate Professor, Assistant Professor, Senior Resident designations consider chestunnamu. Qualification: MD Anatomy.');
  if (WHERE.test(t)) return out('The opportunity is in the Anatomy department in Hyderabad.', 'Ee opportunity Hyderabad lo Anatomy department lo undi.');
  if (NOT_CONFIRMED.test(t)) return out(NOT_CONFIRMED_EN, NOT_CONFIRMED_TE, `A doctor asked something not confirmed yet: ${t.slice(0, 120)}`);
  if (INTERVIEW.test(t)) return out('The interview mode, date and process have not been confirmed yet. We will tell you here once they are confirmed.', 'Interview mode, date, process inka confirm kaaledu andi. Confirm ayyaka ikkade cheptamu.', 'A doctor asked about the interview (not confirmed yet)');
  return null;
}

module.exports = { medicalReply, isMedical, SALARY };

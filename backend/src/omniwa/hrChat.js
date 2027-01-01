// ---------------------------------------------------------------------------
// THE HR NUMBER'S AI CHAT (founder 2026-12-11): a WhatsApp number given to the HR department answers candidates ONLY with the standard HR responses (hrFaq.js, the
// founder's document). The words are sent exactly as written. A model, when there is one, may only POINT AT the matching question (any language): it never writes the
// answer. Anything the document does not cover is not guessed (the document's own rule 7): HR is asked, and the chat goes to Needs human.
// Which numbers: those with HR department access (Omni-Channel > WhatsApp numbers). The AI on / off switch of the number stays the Admin's.
// ---------------------------------------------------------------------------
const { FAQ, HR_PHONE, ADDRESS, MAP } = require('./hrFaq');

const UNKNOWN = `Thank you for your question. I will confirm this with our HR team and get back to you. You can also call HR on ${HR_PHONE}.`;
const GREETING = 'Hello! This is the TeamLink HR team. You can ask me about your interview, office timings, work location or the job.';
const THANKS = 'You are welcome. All the best!';

// what candidates send back to our job message, which is no question (the first live chats, 2026-12-11)
const INTERESTED = 'Thank you for your interest. Our interviews are held at our office between 9 AM and 3 PM. Which day can you attend?';
// whoever says or asks when they can come is told to come, with the office address: no "HR will confirm the time" (founder 2026-12-11)
const VISIT = `Okay, you can come for the interview. Please visit our office between 9 AM and 3 PM with your updated resume.\n\nTeamLink Consultants\n${ADDRESS}\nMap: ${MAP}`;
const NOTED = VISIT; // the new day after "May I know your availability?" gets the same answer
// today / tomorrow have their own words in the second document; the office address stays under them
const WHERE = `\n\nTeamLink Consultants\n${ADDRESS}\nMap: ${MAP}`;
const TODAY = `Yes, you can attend today between 9 AM to 3 PM. Please bring your resume while attending the interview.${WHERE}`;
const TOMORROW = `Yes, you can attend the interview tomorrow between 9 AM to 3 PM. Please bring your resume while attending the interview.${WHERE}`;
const saysToday = (t) => /\btoday\b|\bee ?roju\b|\beroju\b|\bivala\b/i.test(t);
const saysTomorrow = (t) => /\btomorrow\b|\btmrw?\b|\brepu\b/i.test(t);
const saysYesterday = (t) => /\byesterday\b|\bninna\b/i.test(t);
const comeReply = (t) => (saysTomorrow(t) ? TOMORROW : saysToday(t) ? TODAY : VISIT);
const cannotCome = (t) => /can'?t|can’t|cannot|can not|won'?t|won’t|unable|not (be )?able|not (coming|attending)|not (be )?possible|isn'?t possible|possible (ledu|kadu|kaadu)|kudara[dv]\w*|raale|ralenu|రాలేను|కుదరదు/i.test(t);
// "tomorrow is not possible" (founder 2026-12-23): okay, come on a later day, up to the JD's last date
const putsOff = (t) => cannotCome(t) && /\b(tomorrow|tmrw?|today|repu|this week|come|attend|interview|ra+lenu|ra+le\w*)\b|రేపు|రాలేను/i.test(t) && !/salary|\bctc\b|location|distance|\bfar\b|virtual|online/i.test(t);
// a date is 26/12 or 26-12-2026: "7.8 CGPA", "2.5 lpa" and "0-3 years" are not (founder 2026-12-29)
const OTHER_DAY = /\b(mon|tues?|wednes|thurs?|fri|satur)(day)?\b|\bnext week\b|\bday after\b|ellundi|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}[.-]\d{1,2}[.-]\d{2,4}\b/i;
const laterDay = (last) => `Okay, no problem. You can come on any day, Monday to Saturday, between 9 AM and 3 PM${last ? `, till ${dayText(last)}` : ''}. Please bring your updated resume.`;

// the interview update flow of the second document: when was it? today -> 2 days; yesterday -> any call or message? no -> not selected
const ASK_WHEN = 'When was your interview done?';
const IN_TWO_DAYS = 'We will update you in 2 days.';
const ASK_CALLED = 'Have you received any call or message from our team?';
const NOT_SELECTED = 'If you have not received any call or message from our team, that means you are not selected.';
const AFTER_PROCESS = 'Our HR team will update you after the interview process.';
// "not interested" is not the end: ask why - salary, location or another field (founder 2026-12-11)
const ASK_REASON = 'Thank you for letting us know. May we know the reason? Is it the salary, the job location, or are you interested in a different field?';
const ASK_SALARY = 'May I know your expected salary? Our HR team will check suitable openings for you.';
const ASK_PLACE = 'May I know your preferred job location? Our HR team will check suitable openings for you.';
const ASK_FIELD = 'Which field or role are you interested in? Our HR team will check suitable openings for you.';
const REASON_NOTED = 'Thank you, we have noted it. Our HR team will contact you if there is a suitable opening.';
const NO_PROBLEM = 'No problem. Thank you for your time. All the best!';
const notInterested = (t) => /\bnot\s+(at all\s+|really\s+)?inter+est|\bno interest\b|\bnot looking\b|interest ledu|don'?t want (this|the|that) (job|role|position)|not suitable for me/i.test(t);
const reasonAsk = (t) => (/salary|\bctc\b|package|\bpay\b|jeet?h?am|\blpa\b|\bless\b|\blow\b/i.test(t) ? ASK_SALARY
  : /location|distance|\bfar\b|\bplace\b|\bcity\b|relocat|dooram|\barea\b/i.test(t) ? ASK_PLACE
    : /field|\brole\b|profile|domain|different|\bother\b|remote|work.?from.?home|\bwfh\b/i.test(t) ? ASK_FIELD : null);
const asksUpdate = (t) => !/thank(s| you)( so much)? for (the |your |this )?updat|contact|hr number/i.test(t)
  && /\b(any|interview|my|the|know|waiting for|give|need|want)\s+(me\s+)?(an?\s+|the\s+)?(interview\s+)?(updates?|result|status|feedback)\b|\b(update|result)\b.{0,15}(please|plz|pls|sir|mam|madam|cheppandi|enti|ivvandi)|interview.{0,25}\b(update|result|status|feedback)\b|^\s*(any )?updates?\s*[?.!]*\s*$|selected or not|am i (selected|rejected)/i.test(t);
const asksToCome = (t) => /\b(can|may|shall) (i|we)\b.{0,20}\b(attend|come|visit)/i.test(t) && !/online|phone|video|virtual|\bcall/i.test(t);
const DETAILS = 'Thank you for sharing your details. Our HR team will review them and get back to you.';
const isInterested = (t) => /^\s*(yes|yes+ ?(sir|madam|mam)?|(yes[ ,]*)?(i am|i'?m|im)? ?interested)\s*[.!]*\s*$/i.test(t);
const saysWillCome = (t) => !/\?\s*$/.test(t) && /\bi\s*('|’)?\s*(will|ll|shall|am going to|can)\b.{0,20}\b(attend|come|visit)/i.test(t) && looksLikeAvailability(t);
const aboutThemselves = (t) => !/\?\s*$/.test(t) && /^\s*(my (name|qualification|experience|current)|i am (a |an )?\w+ (graduate|fresher)|i have (done|completed|\d))/i.test(t);

const isGreeting = (t) => /^\s*(hi+|hello|hey|hai|namaste|namaskaram|good (morning|afternoon|evening))(\s+(sir|madam|mam|team))?\s*[.!]*\s*$/i.test(t);
// "Sure thank you", "Ok thanks sir", "thank you so much" (founder 2026-12-21: it answered the same "I will confirm with HR" to a thank you): a short message of only such words is a thank you
const THANK_WORDS = /^(ok|okay|k|sure|fine|thanks?|thank|you|u|so|much|very|tq|tqs|bye|noted|great|good|nice|welcome|sir|madam|mam|ma'am|team|hr|alright|right|got|it|will|do|oh|hmm+|hm+|okk+|okey|yes ok|ohh+|yeah|ya|yep|thankyou|thanku|thx|ty|dhanyavadalu|thanks+|sare|ok+)$/i;
// ---- the job description and the dates (founder 2026-12-21) ----
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST = 19800000;
const istDate = (ms) => new Date(ms + IST); // read with the UTC getters: this is the date and day in India
const dayText = (d) => `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
/** The interview day that is n days from today: Sundays and the office holidays are skipped (off: Map 'YYYY-MM-DD' -> name). */
function interviewDay(now, n, off = new Map()) {
  let d = istDate(now + n * 86400000);
  while (d.getUTCDay() === 0 || off.has(d.toISOString().slice(0, 10))) d = new Date(d.getTime() + 86400000);
  return d;
}
// the office holidays (HR > Holidays; an Optional one is a working day) (founder 2026-12-23: "25 is a holiday, so come on 26")
async function holidayRows(given) {
  if (given !== undefined) return given || [];
  try { return await require('../db').holiday.findMany({ select: { date: true, name: true, type: true } }); } catch { return []; } // eslint-disable-line global-require
}
async function holidaysOf(given) {
  const rows = await holidayRows(given);
  return new Map((rows || []).filter((h) => !/optional/i.test(h.type || '')).map((h) => [String(h.date).slice(0, 10), h.name]));
}
// no interviews on this day: the office holiday, or Sunday (founder 2026-12-26: follow the calendar from today on)
const dayOff = (d, off) => off.get(d.toISOString().slice(0, 10)) || (d.getUTCDay() === 0 ? 'weekly off' : null);
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_DM = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH}\\b`, 'i');
const DATE_MD = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i');
/** The day they are asking to come on, when nobody can come then ("tomorrow", "Sunday", "26th", "14 January", "Christmas") -> its date, or null. */
function holidayNamed(input, now, off) {
  const t = String(input || '');
  // a date with its month, however far ahead: that day only
  const dm = DATE_DM.exec(t); const md = dm ? null : DATE_MD.exec(t);
  if (dm || md) {
    const day = Number(dm ? dm[1] : md[2]);
    const month = MONTHS.findIndex((m) => m.toLowerCase() === (dm ? dm[2] : md[1]).slice(0, 3).toLowerCase());
    const today = istDate(now);
    let d = new Date(Date.UTC(today.getUTCFullYear(), month, day, 12));
    if (d.getTime() < today.getTime() - 86400000) d = new Date(Date.UTC(today.getUTCFullYear() + 1, month, day, 12));
    return d.getUTCDate() === day && dayOff(d, off) ? d : null;
  }
  const dayAfter = /day after|ellundi/i.test(t);
  for (let n = 0; n <= 400; n++) {
    const d = istDate(now + n * 86400000);
    if (!dayOff(d, off)) continue;
    const word = (off.get(d.toISOString().slice(0, 10)) || '').split(/[^A-Za-z]+/)[0];
    if (word.length > 4 && new RegExp(`\\b${word}\\b`, 'i').test(t)) return d; // the festival by name
    if (dayAfter ? n === 2 : (n === 0 && saysToday(t)) || (n === 1 && saysTomorrow(t))) return d;
    if (n <= 7 && new RegExp(`\\b${DAYS[d.getUTCDay()]}\\b`, 'i').test(t)) return d;
    if (n <= 27 && new RegExp(`\\b${d.getUTCDate()}(st|nd|rd|th)\\b`, 'i').test(t)) return d;
  }
  return null;
}
// Sundays and holidays are never offered for an interview (founder 2026-12-26)
const OFFICE_DAYS = 'Our office is open and interviews are scheduled only Monday to Saturday';
const holidayLine = (d, off) => { // the holiday and the next day they can come
  let next = new Date(d.getTime() + 86400000);
  while (next.getUTCDay() === 0 || off.has(next.toISOString().slice(0, 10))) next = new Date(next.getTime() + 86400000);
  return `${dayText(d)} is a holiday (${dayOff(d, off)}). ${OFFICE_DAYS}, so please come on ${dayText(next)}, between 9 AM and 3 PM, with your updated resume.`;
};
/** A holiday in the coming week, said beside a "come any day" answer; '' = none. */
function comingHoliday(now, off) {
  for (let n = 0; n <= 6; n++) {
    const d = istDate(now + n * 86400000);
    const name = off.get(d.toISOString().slice(0, 10));
    if (name) return `\n${dayText(d)} is a holiday (${name}); please do not come on that day.`;
  }
  return '';
}
const lastDateOf = (jd) => { // the JD's closing date: the last day an interview can be
  if (!jd || !jd.closingDate) return null;
  const t = Date.parse(String(jd.closingDate));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t); return new Date(Date.UTC(d.getFullYear() > 2000 ? d.getUTCFullYear() : d.getFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
// AT THE OFFICE (founder 2026-12-22: a candidate waiting in the office was answered with timings, "tomorrow" and reschedule): once they say they have arrived, the rest
// of that day's chat is read with that in mind. The chat goes to HR.
const ARRIVED = /\b(i\s*am|i'?m|iam|we are)\b[^.?!\n]{0,25}\b(in|at|inside|outside)\b[^.?!\n]{0,15}\b(office|reception|ground floor|building|gate)\b|\b(reached|arrived)\b|\bwaiting\b[^.?!\n]{0,15}\b(office|reception|outside|downstairs)\b|\boffice (lo|daggara) v?unna|\bvacch?anu\b/i;
const NOT_YET = /\b(not|never|haven'?t|will|shall|once|after|when|before|if)\b[^.?!\n]{0,14}\b(reach|reached|arrive|arrived)\b|\b(reached|arrived) home\b/i;
const LOST = /\b(unable|not able|can'?t|cannot|couldn'?t)\b[^.?!\n]{0,15}\b(find|locate)\b|\bwhich floor\b|\bground floor\b/i;
const FORM = /\bqr\b|\bscan\w*|\bform\b|\b(mobile?|mobil|phone)\b[^.?!\n]{0,15}\bnot (support|work|scann|open)\w*/i;
const AT_OFFICE = 'We will come to you. Please be seated on the sofa, scan the photo (QR code) on the table and register in the form.'; // the founder's words (2026-12-22)
const FIND_US = `Please come to the 6th floor, office 606.\n\nTeamLink Consultants\n${ADDRESS}\nMap: ${MAP}\n\nIf you cannot find it, call HR on ${HR_PHONE}.`;
const FORM_HELP = 'No problem. Please be seated on the sofa, we will come to you and help you with the form.';
const STILL_HERE = `Please stay at the office; this chat is marked for our HR team. You can also call HR on ${HR_PHONE}.`;
// THE HR RECRUITER JOB DESCRIPTION (founder 2026-12-22): questions about the job or the JD are answered from this, in this chat only
const JD_ROLE = 'The position is HR Recruiter at TeamLink Consultants (OPC) Pvt. Ltd., KPHB, Hyderabad.';
const JD_WORK = [
  'Job responsibilities:',
  '1. Source candidates through Naukri, Shine, LinkedIn and other job portals',
  '2. Screen and shortlist candidates as per client requirements',
  '3. Do HR screening calls and check suitability',
  '4. Explain job roles and company requirements to candidates',
  '5. Schedule and coordinate interviews',
  '6. Follow up on interview status and joining',
  '7. Maintain candidate data in the ATS',
  '8. Coordinate with Team Leads and clients',
  '9. Close assigned positions on time',
].join('\n');
const JD_SKILLS = 'Required skills: good communication in Telugu and English, basic knowledge of recruitment and sourcing, calling candidates, follow-up and coordination, basic computer and MS Excel, target-oriented and willing to learn.';
const JD_QUAL = 'The qualification required is any degree.';
const JD_FULL = [JD_ROLE, 'Qualification: Any Degree', 'Working days: Monday to Saturday, 9:00 AM to 6:00 PM, work from office', JD_WORK, JD_SKILLS].join('\n\n');
function jdAnswer(t) {
  const x = String(t || '');
  if (/\bmy\b|\bi (am|have|did|completed)\b/i.test(x)) return null;
  if (/\bjd\b|job description|(job|role|position) (details?|gurinchi)|about (the |this )?(job|role)|full details/i.test(x)) return JD_FULL;
  if (/job role|which (job|role|position|post)|what (is|are) (the |this |that )?(job|role|position|post)|(job|role|position) enti|designation/i.test(x)) return `${JD_ROLE}\n\n${JD_WORK}`;
  if (/responsibilit|\bduties\b|what (work|is the work|will i do|i have to do)|work (details?|enti)|nature of (the )?(job|work)/i.test(x)) return JD_WORK;
  if (/skills?\b.{0,20}(need|requir)|(need|requir)\w*.{0,20}skills?|what skills|skills enti/i.test(x)) return JD_SKILLS;
  if (/qualification|eligib|which degree|degree (required|needed|enti)|can (a )?fresher|freshers? (can|allowed|ok)/i.test(x) && !/fresher/i.test(x)) return JD_QUAL;
  return null;
}
// no virtual interview (founder 2026-12-22, his words): whoever asks for online / video / phone is told no and asked to come
const NO_VIRTUAL = `No, we do not conduct virtual interviews. It is a face-to-face interview only, so please come to our office. For any doubts, contact 9032321414.`;
const MODE = '(online|video|tele-?phonic|telephone|phone|zoom|google meet|g-?meet|skype|call)';
const AFTER_MODE = '(interview|round|mode|connect|attend|possible|available|option)';
const asksVirtual = (t) => {
  const x = String(t || '');
  if (/\b(work|job|apply|applied|assistant)\b/i.test(x)) return false;
  return /\bvirtual(ly)?\b/i.test(x)
    || new RegExp(`\\b${MODE}\\b[^.?!\\n]{0,20}\\b${AFTER_MODE}\\b`, 'i').test(x)
    || new RegExp(`\\b(interview|connect|attend)\\b[^.?!\\n]{0,25}\\b(online|virtual|video|tele-?phonic|zoom|google meet|g-?meet|skype|(on|through|over|via|by) (the )?(phone|call))\\b`, 'i').test(x);
};
// "are you AI / a human?" (founder 2026-12-22: Manojna's name): the truth, with the HR person they can speak to
const WHO_AM_I = 'I am the virtual assistant of the TeamLink HR team. Manojna from our HR team can speak with you directly. Please call 9032321414.';
const asksIfAi = (t) => /\b(are|r) (you|u) (an? |the )?(real |actual )?(ai|a\.i\.?|bot|chat ?bot|robot|human|person|machine|computer)\b(?! (engineer|developer|interview))|\bis (this|it) (an? )?(ai|bot|chat ?bot|robot|automated|human|real person)\b(?! (engineer|developer|interview|job|role))|\b(talking|chatting|speaking) (to|with) (an? )?(real )?(ai|bot|robot|human|person|machine)\b|\b(nuvvu|nuvu|meeru|miru)\b.{0,15}\b(ai|bot|human|manishi)\b|^\s*(ai|bot|human|robot)\s*(aa+|ah+|na|enti)?\s*\?+\s*$/i.test(String(t || ''));
const CTC_ANSWER = 'For the first 3 months we will provide ₹12,500 per month, and after 3 months, based on your performance, it will be up to 3 LPA.';
const asksSalary = (t) => /\bsalary\b|\bctc\b|\bpackage\b|\bpay\b|jeet?h?am|stipend|in.?hand|take.?home|break.?up|how much\b.{0,25}\b(expect|get|paid|offer)/i.test(t) && !/deduct|\bpf\b|\besi|credit|\bwhen\b|\bdate\b/i.test(t);
const SALARY_FAQ = ['Is the salary negotiable?', 'What is the salary package?', 'What is the monthly in-hand salary?'];
const THANKS_ONCE = 'Thank you for your response.';
// SEVERAL QUESTIONS IN ONE MESSAGE (founder 2026-12-23: each one is answered), in his words: targets, hours and weekly off, no fee
const TARGETS = 'Yes, there will be targets; they will be discussed during the interview.';
const HOURS = 'Working hours are 9 AM to 6 PM, Monday to Saturday; Sunday is the weekly off.';
const NO_FEE = 'There is no registration fee or joining fee.';
const TOPICS = [
  [/\b(job\s*role|which (role|post|position)|what (is (the )?)?(role|position))\b/i, () => JD_ROLE],
  [/\bsalary\b|\bctc\b|\bpackage\b|stipend|in.?hand|paid training|jeet?h?am/i, () => CTC_ANSWER],
  [/\btargets?\b|performance criteria/i, () => TARGETS],
  [/\b(work(ing)?|office|duty) ?(hours?|timings?|days?)\b|\bweek(ly)?[ -]?(off|offs|holidays?)\b|\bshifts?\b|\bsaturday\b.{0,15}\b(off|working|holiday)\b/i, () => HOURS],
  [/\b(registration|joining|consultancy|placement|service|processing)\s*(fees?|charges?|amount)\b|\b(any|is there)\b[^?.\n]{0,20}\b(fees?|charges?|deposit)\b|\b(fees?|charges?) (unda|enti|emaina)\b/i, () => NO_FEE],
  [/\b(location|address|where is (the )?office)\b/i, () => `Our office: ${ADDRESS}\nMap: ${MAP}`],
];
/** -> the answers for everything asked, or null when the usual single answer serves. */
function manyAnswers(input) {
  const t = String(input || '');
  if (/\b(my|i am|i'?m|i have)\b/i.test(t) && !/\?/.test(t)) return null;
  const hit = TOPICS.map(([re, say], i) => (re.test(t) ? { i, say: say() } : null)).filter(Boolean);
  // targets, hours and fees are answered even alone; role, salary and place alone keep their own answers
  if (!hit.some((h) => h.i >= 2 && h.i <= 4) && hit.length < 2) return null;
  return hit.map((h) => h.say).join('\n\n');
}

/** The JD the chat talks about: the chat's own job, else the one open HR job. */
async function jdOf(conv, given) {
  if (given !== undefined) return given;
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const sel = { id: true, title: true, location: true, salary: true, salaryType: true, experience: true, closingDate: true, jobDescription: true, description: true, skills: true };
    if (conv && conv.requirementId) { const r = await prisma.requirement.findUnique({ where: { id: conv.requirementId }, select: sel }); if (r) return r; }
    const open = await prisma.requirement.findMany({ where: { department: 'HR', status: 'OPEN' }, select: sel, take: 2 });
    return open.length === 1 ? open[0] : null;
  } catch { return null; }
}
const isThanks = (t) => {
  const w = String(t || '').toLowerCase().replace(/[^\p{L}\s']/gu, ' ').split(/\s+/).filter(Boolean);
  return w.length > 0 && w.length <= 6 && !/\?/.test(t) && w.every((x) => THANK_WORDS.test(x)) && w.some((x) => /^(thanks?|thank|tq|tqs|thankyou|thanku|thx|ty|ok|okay|k|sure|fine|bye|noted|great|good|nice|alright|sare|dhanyavadalu|ok+)$/i.test(x));
};
// "Welcome", "Good" ... is no question (founder 2026-12-22: it got "thank you for your question"): only a question or a request gets the HR-will-confirm line
const asksSomething = (t) => /\?/.test(t) || /^\W*(what|when|where|which|why|who|how|can|could|may|shall|is|are|am|do|does|did|will|would|have|has|any|tell|send|share|give|pls|plz|please|kindly)\b|\b(i (want|need|have a (doubt|question|query))|please|plz|pls|kindly|send me|tell me|details|doubt|enti|ekkada|eppudu|entha|ela|unda|undha|cheppandi|chepandi|kavali|pampandi|kya|kab|kahan|kitna|bataiye)\b/i.test(t);
const looksLikeAvailability = (t) => /\b(today|tomorrow|tmrw?|repu|ellundi|mon|tues?|wednes|thurs?|fri|satur)(day)?\b|\bsunday\b|\bday after\b|\b\d{1,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}[.-]\d{1,2}[.-]\d{2,4}\b|\b\d{1,2}(:\d\d)? ?(am|pm)\b|\bafter \w+ days?\b|\bnext week\b/i.test(t);

// up to three of the document's questions that this message asks (a candidate often asks two at once)
function match(input) {
  const parts = String(input || '').toLowerCase().split(/[?\n]+|\band\b|\balso\b/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const hit = FAQ.find((f) => f.re.test(p));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  if (!out.length) { const hit = FAQ.find((f) => f.re.test(String(input || '').toLowerCase())); if (hit) out.push(hit); }
  return out.slice(0, 3);
}

async function pick(model, input) {
  if (!model) return null;
  const list = FAQ.map((f, i) => `${i + 1}. ${f.q}`).join('\n');
  const out = await model(`A candidate wrote on WhatsApp (English, Telugu or Hindi, any letters). Which ONE question of this list are they asking? Answer only {"n": number}. Use {"n": 0} when none of them is clearly what they ask.\n${list}`,
    [{ role: 'user', content: String(input).slice(0, 600) }]).catch(() => null);
  return FAQ[Number(out && out.n) - 1] || null;
}

// a Digital Marketing promotion run on the HR number: the founder's job description is what the chat sends (founder 2026-12-26)
const DM_JD = [
  '*Job Description – Digital Marketing*',
  '*Position:* Digital Marketing',
  ['*Responsibilities:*', '• Manage overall digital marketing activities.', '• Perform SEO (On-page, Off-page & Technical SEO) to improve website rankings.', '• Create and manage Google Ads campaigns.',
    '• Manage website content, images, and updates.', '• Handle social media accounts and regular posts, reels, and stories.', '• Conduct keyword research and competitor analysis.',
    '• Monitor website traffic, campaign performance, and social media engagement.', '• Generate leads and improve online brand visibility.'].join('\n'),
  ['*Required Skills:*', '• Knowledge of SEO.', '• Practical knowledge of Google Ads.', '• Website content management.', '• Social media management.', '• Knowledge of Google Analytics and Search Console.',
    '• Good communication and analytical skills.', '• Knowledge of Canva and AI marketing tools is an added advantage.'].join('\n'),
].join('\n\n');
const DM_RE = /digital[\s*_-]*marketing/i;
// the job description only when it is asked for; timings, place and everything else get the interview invite (founder 2026-12-26)
const DM_ASKS = /\bjd\b|job description|responsibilit|\bduties\b|skills?\b|what (work|is the (work|job|role)|will i do|i have to do)|(work|job|role) (details?|enti)|about (the |this )?(job|role|position|work)|^\W*details?\W*$|full details/i;
const DM_TIMES = /\btimings?\b|\b(what|which) time\b|\btime (enti|entha|cheppandi)|work(ing)? hours|\bvenue\b|\baddress\b|\blocation\b|\bwhere\b/i;
// yes to the promotion: come for the interview, with the timings (founder 2026-12-26)
const DM_YES = /^\W*((yes+|ya+|yeah|yep|sure|ok(ay)?|avunu|ha+n?)\b[\s,.]*)?((i am|i'?m|im)\s+)?(very\s+)?(interested)?([\s,.]*(sir|madam|mam|please|pls))*\W*$/i;
const DM_INVITE = `Please come for the interview. Interview timings: Monday to Saturday, 9 AM to 3 PM. Please bring your updated resume.${WHERE}`;

// salary, timings and place are what the promotion they got says; no cab, no work from home (founder 2026-12-26)
const asksCab = (t) => /\bcabs?\b|pick.?up|drop facilit|transport facilit/i.test(t);
const asksWfh = (t) => /work(ing)?.?from.?home|\bwfh\b|\bremote\b|\bhybrid\b/i.test(t);
const asksFriend = (t) => /\b(friend|frnd|frend)s?\b/i.test(t);
const FRIEND_OK = 'Yes, please bring your friend along and come together.';
const NO_CAB = 'No, we do not have a cab facility.';
const NO_WFH = 'No, there is no work from home. This is an office-based role, work from office only.';
function promoDetails(bodies) {
  const text = (bodies || []).map(String).find((b) => /interview details|shortlisted|\bvenue\b|\b(salary|package|ctc)\s*[:\-–]/i.test(b)) || '';
  const line = (re) => { const m = text.match(re); return m ? m[1].replace(/[*_]/g, '').trim() : ''; };
  return {
    text,
    days: line(/\bdays?\s*\*?\s*:\s*([^\n]+)/i),
    time: line(/\btim(?:e|ings?)\s*\*?\s*:\s*([^\n]+)/i),
    salary: line(/\b(?:salary|package|ctc)\b[^\n:]{0,25}:\s*([^\n]+)/i),
  };
}
const inviteFrom = (p) => (p && p.time ? DM_INVITE.replace('Monday to Saturday, 9 AM to 3 PM', `${p.days || 'Monday to Saturday'}, ${p.time}`) : DM_INVITE);

// founder 2027-01-01: after their yes no resume is asked for, only whether they can attend by tomorrow (a Sunday or holiday tomorrow: the next working day)
const ASK_ATTEND = 'Are you available to attend the interview by tomorrow?';
const askAttend = (now, off = new Map()) => {
  const tomorrow = istDate(now + 86400000);
  return dayOff(tomorrow, off) ? `Are you available to attend the interview on ${dayText(interviewDay(now, 1, off))}?` : ASK_ATTEND;
};
const ASK_ATTEND_WHEN = 'When will you attend? Please tell us the day and time (Monday to Saturday, between 9 AM and 3 PM).';
const SAYS_YES = /^\s*(yes+|yeah|yep|ya|sure|ok(ay)?( sir| madam)?|avunu|avnu|ha+|haan|yes,? (i )?(will|can)( attend| come)?( sir| madam| andi)?|i (will|can) (attend|come)|(will )?attend|interested|vast?h?anu( andi)?)\s*[.!👍]*\s*$/i;

async function reply(conv, input, { state = {}, save: save0 = async () => {}, model = null, jd: jdGiven, now = Date.now(), holidays, sent = [] } = {}) {
  let cur = state || {}; // the newest state, so a late save never writes an older one over it
  const save = async (x) => { cur = x; return save0(x); };
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const calls = [];
  const trusted = [];
  const off = await holidaysOf(holidays);
  // where they say they will come: the holiday they named is said with the next day, else the usual words
  const come = (t) => {
    const h = holidayNamed(t, now, off);
    if (h) return `${holidayLine(h, off)}${WHERE}`;
    return saysTomorrow(t) || saysToday(t) ? comeReply(t) : `${comeReply(t)}${comingHoliday(now, off)}`;
  };
  const done = (text) => {
    // the same "I will confirm with HR" is not sent twice running (founder 2026-12-21): the second time it is one short line
    if (text === UNKNOWN && cur.lastAnswer === UNKNOWN) text = `Noted. Our HR team will get back to you; you can also call HR on ${HR_PHONE}.`;
    if (text === UNKNOWN) Promise.resolve(save({ ...cur, lastAnswer: UNKNOWN })).catch(() => {});
    else if (cur.lastAnswer) Promise.resolve(save({ ...cur, lastAnswer: null })).catch(() => {});
    (text.match(/https?:\/\/\S+/g) || []).forEach((u) => trusted.push(u));
    return { ctx, calls, reply: text, written: true, trusted };
  };
  // a thank you or okay is answered once, never again (founder 2026-12-21), and always with the same line: no "interview" in it (founder 2026-12-22)
  const thanks = async () => {
    if (cur.thanked) return { ctx, calls, reply: '', silent: true, written: true, trusted };
    await save({ ...cur, thanked: true, askedAttend: false });
    return { ctx, calls, reply: THANKS_ONCE, written: true, trusted };
  };
  const about = `"${String(input).slice(0, 100)}"`;
  const today = istDate(now).toISOString().slice(0, 10);
  const here = state && state.arrived === today;
  const arriving = ARRIVED.test(input) && !NOT_YET.test(input);
  if (arriving || LOST.test(input) || (here && FORM.test(input))) {
    const text = LOST.test(input) ? FIND_US : here && FORM.test(input) ? FORM_HELP : !here ? AT_OFFICE : STILL_HERE;
    ctx.handoff = `URGENT - the candidate is at the office now: ${about}`;
    // the same line is not sent over and over
    if (here && cur.atOffice === text) return { ctx, calls, reply: '', silent: true, written: true, trusted };
    await save({ ...cur, arrived: today, atOffice: text, askedDay: false, askedAvailability: false, update: null, declined: false });
    return done(text);
  }
  // still at the office: "yes", "but why ..?" are not a new interview day; a real question (salary, role, reschedule) is answered below
  if (here && !notInterested(input) && !isThanks(input) && !/salary|\bctc\b|package|\brole\b|\bjob\b|experience|location|document|resume|\bjd\b|responsibilit|skill|qualification|timing|work|re-?schedul|another day|contact|number|whom/i.test(input)) {
    ctx.handoff = `URGENT - the candidate is at the office now: ${about}`;
    if (cur.atOffice === STILL_HERE) return { ctx, calls, reply: '', silent: true, written: true, trusted };
    await save({ ...cur, atOffice: STILL_HERE });
    return done(STILL_HERE);
  }
  const promo = promoDetails(sent);
  const isDm = !!(state.dm || (conv && conv.campaignId && DM_RE.test(String(sent[0] || ''))));
  if (!notInterested(input) && !cannotCome(input)) {
    const told = [];
    if (asksSalary(input) && promo.salary) told.push(`Salary: ${promo.salary}`);
    const timing = !!promo.time && DM_TIMES.test(input) && !looksLikeAvailability(input);
    if (timing) told.push(inviteFrom(promo));
    if (asksFriend(input)) told.push(FRIEND_OK);
    if (asksCab(input)) told.push(NO_CAB);
    if (asksWfh(input)) told.push(NO_WFH);
    if (told.length) {
      if (asksSalary(input) && !promo.salary) told.unshift(CTC_ANSWER);
      if (isDm) await save({ ...state, dm: true, ...(timing ? { dmInvited: true, askedDay: true } : {}), declined: false });
      ctx.handoff = `Candidate asked, answered: ${about}`;
      return done(told.join('\n\n'));
    }
  }
  if (isDm) {
    jdGiven = null; // the HR Recruiter's own job is not this talk
    if (!notInterested(input) && !cannotCome(input) && !asksVirtual(input) && !/^\s*(no+|nope|not now|vaddu)\s*[.!]*\s*$/i.test(input)) {
      const later = looksLikeAvailability(input); // "tomorrow", "sunday": the calendar answers below
      const invite = async () => {
        await save({ ...state, dm: true, dmInvited: true, askedDay: true, declined: false });
        ctx.handoff = `Digital Marketing: interview timings sent: ${about}`;
        return done(inviteFrom(promo));
      };
      if (asksSalary(input)) return done(CTC_ANSWER);
      if (DM_TIMES.test(input) && !later) return invite();
      if (DM_ASKS.test(input) && !later) return done(DM_JD);
      // a yes, or a first message that asks nothing else: come for the interview
      if (!state.dmInvited && !later && !/\?\s*$/.test(input) && (/[a-z]/i.test(input) && DM_YES.test(input) || !state.dm)) return invite();
    }
  }
  if (state && state.reason && !/\?\s*$/.test(input)) {
    const noMore = notInterested(input) || /^\s*(no+|nothing|no thanks?( you)?|not required|vaddu|ledu)\s*[.!]*\s*$/i.test(input);
    if (noMore) { await save({ ...state, reason: null, declined: true }); ctx.handoff = `Not interested: ${about}`; return done(NO_PROBLEM); }
    if (isThanks(input)) return thanks();
    const next = state.reason === 'why' ? reasonAsk(input) : null;
    // a bare reason ("salary", "location issue") is asked about; one that already says what they want is noted
    if (next && String(input).trim().split(/\s+/).length <= 4 && !/\d/.test(input)) {
      await save({ ...state, reason: 'detail', declined: true });
      ctx.handoff = `Not interested, reason: ${about}`;
      return done(next);
    }
    await save({ ...state, reason: null });
    ctx.handoff = `Not interested, they said: ${about}`;
    return done(REASON_NOTED);
  }
  if (notInterested(input)) {
    const next = reasonAsk(input);
    await save({ ...state, declined: true, reason: next ? 'detail' : 'why', askedDay: false, askedAvailability: false, update: null });
    ctx.handoff = `Not interested: ${about}`;
    return done(next || ASK_REASON);
  }
  if (asksIfAi(input)) {
    ctx.handoff = `Asked whether this is AI or a person (told: virtual assistant): ${about}`;
    return done(WHO_AM_I);
  }
  if (asksVirtual(input)) {
    ctx.handoff = `Asked for a virtual interview (told no, asked to come): ${about}`;
    return done(NO_VIRTUAL);
  }
  const when = async () => { // step 2: when the interview was done
    if (saysToday(input)) { await save({ ...state, update: null }); ctx.handoff = `Interview update asked (interview today): ${about}`; return done(IN_TWO_DAYS); }
    if (saysYesterday(input)) { await save({ ...state, update: 'called' }); return done(ASK_CALLED); }
    return null;
  };
  if (state && state.update === 'called') {
    if (/^\s*(no+\b|not (yet|received)|nothing|ledu|raaledu|raledu)|(have not|haven'?t|did not|didn'?t) (received?|got|get)/i.test(input)) {
      await save({ ...state, update: null });
      ctx.handoff = 'Told "not selected" (interview yesterday, no call or message received)';
      return done(NOT_SELECTED);
    }
    if (/^\s*(yes|yeah|yep|avunu|received|i (have )?(got|received))\b/i.test(input)) {
      await save({ ...state, update: null });
      ctx.handoff = `Interview update: they did receive a call or message ${about}`;
      return done(AFTER_PROCESS);
    }
    await save({ ...state, update: null });
  } else if (state && state.update === 'when') {
    const r = await when();
    if (r) return r;
    await save({ ...state, update: null });
    if (!/\?\s*$/.test(input) && /\b\d|\bago\b|\blast\b|day before|monna|monday|tuesday|wednesday|thursday|friday|saturday/i.test(input)) {
      ctx.handoff = `Interview update asked, interview was ${about}`;
      return done(UNKNOWN); // an older interview is not in the document: HR answers
    }
  }
  if (asksUpdate(input)) {
    const r = await when();
    if (r) return r;
    await save({ ...state, update: 'when', askedDay: false, askedAvailability: false });
    return done(ASK_WHEN);
  }
  // "I will come on Sunday": the next day they can come, not only that Sunday is off
  if (saysWillCome(input) && !cannotCome(input) && holidayNamed(input, now, off)) {
    await save({ ...state, askedDay: false, askedAvailability: false, availability: String(input).slice(0, 200) });
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(come(input));
  }
  // Sunday or "any holidays?": no interview then, and which days are off (founder 2026-12-26)
  if (/\bsunday\b|\bholidays?\b|\bselavu|సెలవు|ఆదివారం/i.test(input) && !cannotCome(input) && !/salary|\bctc\b|package|\bfees?\b|target|location|timing|hours|week ?-?(ly)? ?-?off|\b(mon|tues?|wednes|thurs?|fri|satur)(day)?\b/i.test(input)) {
    const h = holidayNamed(input, now, off);
    if (h) return done(holidayLine(h, off));
    const soon = [];
    for (let n = 0; n <= 90 && soon.length < 4; n++) { const d = istDate(now + n * 86400000); const name = off.get(d.toISOString().slice(0, 10)); if (name) soon.push(`${dayText(d)} (${name})`); }
    return done(`${OFFICE_DAYS}, between 9 AM and 3 PM. Sundays and office holidays are off.${soon.length ? ` Upcoming holidays: ${soon.join(', ')}.` : ''}`);
  }
  const all = manyAnswers(input);
  if (all) return done(all);
  // "is it a holiday?": said directly from the HRMS holiday calendar (founder 2026-12-23)
  if (/\b(holiday|selavu)\b|సెలవు/i.test(input)) {
    const h = holidayNamed(input, now, off);
    if (h) return done(holidayLine(h, off));
    if (/\bsunday\b/i.test(input)) return done('Sunday is a holiday. Interviews are held Monday to Saturday, between 9 AM and 3 PM.');
    let next = null;
    for (let n = 0; n <= 30 && !next; n++) { const d = istDate(now + n * 86400000); if (off.has(d.toISOString().slice(0, 10))) next = d; }
    if (next) return done(`The next holiday is ${dayText(next)} (${off.get(next.toISOString().slice(0, 10))}). Interviews are held Monday to Saturday, between 9 AM and 3 PM.`);
  }
  if (putsOff(input)) {
    const last = lastDateOf(await jdOf(conv, jdGiven));
    // a day they name with it is theirs to come on
    const named = OTHER_DAY.test(input);
    await save({ ...state, declined: false, askedDay: !named, askedAvailability: false, update: null, availability: String(input).slice(0, 200) });
    ctx.handoff = `Cannot come on that day: "${String(input).slice(0, 100)}"`;
    if (last && interviewDay(now, 1).getTime() > last.getTime()) return done(`The interview dates for this opening are over (last date ${dayText(last)}). Our HR team will tell you if a new date opens.`);
    return done(named ? come(input) : `${laterDay(last)}${comingHoliday(now, off)}`);
  }
  // "can I attend tomorrow" is a question even without "?": the document answers it
  const asking = /\?\s*$/.test(input) || /^\s*(can|could|may|shall|is|are|do|does|what|when|where|how)\b/i.test(input);
  if (state && state.askedAttend && SAYS_YES.test(input)) {
    const day = interviewDay(now, 1, off);
    await save({ ...state, askedAttend: false, askedDay: false, declined: false, availability: dayText(day) });
    ctx.handoff = `Coming for interview: ${dayText(day)} (said yes)`;
    return done(come(dayOff(istDate(now + 86400000), off) ? String(input) : 'tomorrow'));
  }
  // "no" to "by tomorrow?" is about the day, not the job
  if (state && state.askedAttend && /^\s*(no+|nope|not possible|ledu|kaadu|kadu)(\s+(sir|madam|mam|andi))?\s*[.!]*\s*$/i.test(input)) {
    await save({ ...state, askedAttend: false, askedDay: true, declined: false });
    ctx.handoff = 'Cannot attend by tomorrow: asked when';
    return done(ASK_ATTEND_WHEN);
  }
  // the day they name after "Which day can you attend?" is a first visit, not a new time for an old one
  if (state && state.askedDay && looksLikeAvailability(input) && !asking && !cannotCome(input)) {
    await save({ ...state, askedAttend: false, askedDay: false, availability: String(input).slice(0, 200) });
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(come(input));
  }
  if (state && state.askedAvailability && looksLikeAvailability(input) && !asking && !cannotCome(input)) {
    await save({ ...state, askedAvailability: false, availability: String(input).slice(0, 200) });
    ctx.handoff = `Interview reschedule: they can come "${String(input).slice(0, 100)}"`;
    return done(come(input));
  }
  if (saysWillCome(input) && !cannotCome(input)) {
    await save({ ...state, availability: String(input).slice(0, 200) });
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(come(input));
  }
  // a bare "No" to the campaign (nothing else being asked) is a refusal: the reason is asked, once
  if (!state.update && !state.askedAvailability && /^\s*(no+|nope|nahi|not now|no thanks?( you)?|vaddu)\s*[.!]*\s*$/i.test(input)) {
    await save({ ...state, declined: true, reason: 'why', askedDay: false, askedAvailability: false, update: null });
    ctx.handoff = `Not interested: ${about}`;
    ctx.notInterested = true;
    return done(ASK_REASON);
  }
  if (isInterested(input)) {
    await save({ ...cur, askedAttend: true, askedDay: true, declined: false });
    const jd = await jdOf(conv, jdGiven);
    const last = lastDateOf(jd);
    const day = interviewDay(now, 1, off);
    if (last && day.getTime() > last.getTime()) return done(`The interview dates for this opening are over (last date ${dayText(last)}). Our HR team will tell you if a new date opens.`);
    return done(`Thank you for confirming your interest! ${askAttend(now, off)}`);
  }
  if (aboutThemselves(input)) {
    ctx.handoff = `Sent their details: "${String(input).slice(0, 120)}"`;
    return done(DETAILS);
  }
  if (/^\s*\[reaction\]\s*$/i.test(input)) return thanks();
  // "." or "?" alone says nothing: no answer
  if (!/[\p{L}\p{N}]/u.test(String(input || ''))) return { ctx, calls, reply: '', silent: true, written: true, trusted };
  // "Role", "job role?", "which post": the role first, then where to come (founder 2026-12-23: "Role" was answered with the map alone)
  if (/^\W*(what\s+)?(the\s+)?(job\s*)?(role|post|position|designation|profile)(\s+(sir|madam|mam))?\W*$/i.test(input)) {
    const jd = await jdOf(conv, jdGiven);
    if (!jd || !jd.title || /recruit/i.test(jd.title)) return done(`${JD_ROLE}${WHERE}`);
  }
  // what the job description says: salary, location, experience, the last date (founder 2026-12-21: "answer from the JD")
  {
    const jd = await jdOf(conv, jdGiven);
    if ((!jd || !jd.title || /recruit/i.test(jd.title)) && jdAnswer(input)) {
      // the role is said with where to come (founder 2026-12-23)
      const said = jdAnswer(input);
      return done(said !== JD_FULL && said.startsWith(JD_ROLE) ? `${said}${WHERE}` : said);
    }
    const last = lastDateOf(jd);
    const ask = String(input);
    // "what is the job role / what work / responsibilities / skills" (founder 2026-12-21: no answer came): from the JD
    if (jd && jd.title && /\b(job role|which (job|role|position|post)|what (is|are) (the |this |that )?(job|role|position|post|work|responsibilit\w*|skills?)|(job|role|position) (details?|enti|gurinchi)|job description|jd\b|responsibilit\w+|designation|work (enti|details?)|skills? (required|needed))\b/i.test(ask)) {
      const about = String(jd.jobDescription || jd.description || '').replace(/\s+/g, ' ').trim().slice(0, 260);
      return done(`The role is ${jd.title}${jd.location ? ` in ${jd.location}` : ''}.${about ? ` ${about}` : ''}${jd.skills ? ` Skills: ${jd.skills}.` : ''}`);
    }
    // CTC / salary: the founder's fixed answer and nothing else, "how much can we expect" and "negotiable?" too (2026-12-22)
    if (asksSalary(ask)) return done(CTC_ANSWER);
    if (jd && /\bexperience\b/i.test(ask) && /\?|how much|how many|required|need/i.test(ask) && jd.experience) return done(`The experience required is ${jd.experience} years.`);
    if (jd && /\b(location|where is (the )?(job|office)|which (city|place))\b/i.test(ask) && /\?|which|where/i.test(ask) && jd.location && !/\bmy\b|\bprefer/i.test(ask)) return done(`The job location is ${jd.location}.`);
    if (/\b(last date|closing date|till when|until when|how long)\b.{0,25}\b(interview|apply|walk|open)\b|\b(interview|walk.?in)\b.{0,25}\b(last date|till when|until when)\b/i.test(ask)) {
      return done(last ? `The last date for the interview is ${dayText(last)}, between 9 AM and 3 PM.` : 'Interviews are held Monday to Saturday, between 9 AM and 3 PM.');
    }
  }
  let hits = match(input);
  if (!hits.length) {
    if (isGreeting(input)) return done(GREETING);
    if (isThanks(input)) return thanks();
    const chosen = await pick(model, input);
    if (chosen && chosen.q === 'When will I get interview feedback?') { await save({ ...state, update: 'when' }); return done(ASK_WHEN); }
    if (chosen) hits = [chosen];
  }
  if (!hits.length && !asksSomething(input) && !asksToCome(input)) {
    if (!/^\W*(you(\W*(are|re))?\W*)?(most\W*)?welcome\b|^\W*(good|nice|great|super|cool)\W*$/i.test(input)) ctx.handoff = `They wrote (not a question): "${String(input).slice(0, 120)}"`;
    return thanks();
  }
  // "can I come today / on Monday": yes, with the address (a narrower question, e.g. after 3 PM or next week, keeps its own answer)
  if (asksToCome(input) && !cannotCome(input) && (!hits.length || (hits.length === 1 && hits[0].q === 'Can I attend tomorrow?'))) {
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(come(input));
  }
  if (!hits.length) {
    ctx.handoff = `HR question not in the standard answers: "${String(input).slice(0, 120)}"`;
    return done(UNKNOWN);
  }
  calls.push({ tool: 'hr_faq', args: {}, result: { questions: hits.map((h) => h.q) } });
  if (hits.some((h) => h.q === 'Can I reschedule my interview?')) await save({ ...state, askedAvailability: true });
  // a new interview day: within 2 days, and never after the last date of the JD (founder 2026-12-21)
  const jd2 = hits.some((h) => h.q === 'Can I reschedule my interview?') ? await jdOf(conv, jdGiven) : null;
  const within = () => {
    const last = lastDateOf(jd2);
    let limit = interviewDay(now, 2, off);
    if (last && limit.getTime() > last.getTime()) limit = last;
    if (last && interviewDay(now, 0).getTime() > last.getTime()) return `The interview dates for this opening are over (last date ${dayText(last)}). Our HR team will tell you if a new date opens.`;
    return `Sure. You can reschedule, but please attend within 2 days, by ${dayText(limit)}, between 9 AM and 3 PM.${last ? ` The last date for this opening is ${dayText(last)}.` : ''}${comingHoliday(now, off)}`;
  };
  return done([...new Set(hits.map((h) => (SALARY_FAQ.includes(h.q) ? CTC_ANSWER : h.q === 'Can I attend tomorrow?' ? come(input) : h.q === 'Can I reschedule my interview?' ? within() : h.a)))].join('\n\n'));
}

async function isHrNumber(numberId) {
  if (!numberId) return false;
  const rows = await require('../utils/waNumbers').accessOf(numberId); // eslint-disable-line global-require
  return (rows || []).some((a) => a.kind === 'DEPARTMENT' && String(a.refId).trim().toLowerCase() === 'hr');
}

module.exports = { askAttend, ASK_ATTEND, ASK_ATTEND_WHEN, promoDetails, FRIEND_OK, NO_CAB, NO_WFH, HR_PHONE, WHERE, JD_FULL, holidayRows, DM_JD, DM_INVITE, WHO_AM_I, asksIfAi, NO_VIRTUAL, asksVirtual, CTC_ANSWER, THANKS_ONCE, interviewDay, dayText, lastDateOf, reply, match, isHrNumber, UNKNOWN, GREETING, NOTED, INTERESTED, VISIT, DETAILS, TODAY, TOMORROW, ASK_WHEN, IN_TWO_DAYS, ASK_CALLED, NOT_SELECTED, AFTER_PROCESS, ASK_REASON, ASK_SALARY, ASK_PLACE, ASK_FIELD, REASON_NOTED, NO_PROBLEM };

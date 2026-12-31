// The MEDICAL department's WhatsApp number: DOCTORS only, by the founder's "Doctor Recruitment Chatbot Documentation" v1.1 (2026-12-22). Understand first, answer
// their question before asking ours, one question per message, ask only what is missing, never invent. Interest and non-interest reasons, referral and future-contact
// permission are recorded. The job's facts come only from its record / JD (facts()). Nurses go to nursingChat.js; Education / HR / Manufacturing numbers never come here.
'use strict';

const log = (m) => console.log(`[omni-wa] doctor: ${m}`); // eslint-disable-line no-console

async function isDoctorNumber(numberId) {
  if (!numberId) return false;
  try {
    const rows = (await require('../utils/waNumbers').accessOf(numberId)) || []; // eslint-disable-line global-require
    const depts = rows.filter((a) => a.kind === 'DEPARTMENT').map((a) => String(a.refId).trim().toLowerCase());
    return depts.includes('medical') && !depts.includes('education');
  } catch (e) { log(`number not read: ${e.message}`); return false; }
}
const TEST_KEY = 'omni.wa.doctorTestPhones';
/** While the founder tries the bot: with phones listed here, nobody else is answered on a doctor number. No list = everybody. Other numbers: always true. */
async function allowed(conv, deps = {}) {
  try {
    if (conv.sentNumberId) return true; // sent here by its promotion (promoRoute.js): the limit is that of the number they write to
    if (!(await (deps.isNumber || isDoctorNumber)(conv.numberId))) return true;
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const row = await prisma.appSetting.findUnique({ where: { key: TEST_KEY } });
    const list = JSON.parse((row && row.value) || '[]');
    return !list.length || list.some((p) => String(conv.e164 || '').endsWith(String(p)));
  } catch (e) { log(`test list not read: ${e.message}`); return false; }
}
const handles = (conv, deps = {}) => (deps.isNumber || isDoctorNumber)(conv.numberId).catch(() => false);

// ---------- reading what they wrote ----------
const YES = /^\s*(yes+|yeah|yep|yup|yess+|yea|ya+|ha+|haa+n?|aa|hmm yes|avunandi|sure|please|pls|go ahead|go on|of course|definitely|interested|i am interested|i'?m interested|avunu|avnu|aavunu|haan|haa|han|ji|sare|cheppandi|chepandi|bataiye|batao|zaroor)\b/i;
const NO = /^\s*(no+|nope|nah|not now|not interested|not really|nahi|nahin|vaddu|kaadu|kadu|ledu)\b/i;
const AMBIG = /^\s*(ok+|okay|k|kk|hmm+|hm+|mm+|fine|alright|oh|accha|acha|theek|thik|👍\S*|🙏\S*|👌\S*)\s*[.!]*\s*$/i;
const GREET = /^\s*(hi+|hello+|hey+|hai|namaste|namaskaram|good (morning|afternoon|evening)|dr\.?\s*\w*\s*here)\b[\s.!,]*$/i;
const BUSY = /\b(busy|in (op|ot|surgery|ward|rounds|opd|clinic)|not free|call (me )?(later|tomorrow|back)|message (me )?later|later please|free kaadu|busy ga)\b/i;
const WRONG = /\bwrong (number|person)\b|not (me|the person|dr\.?\b)|nenu kaadu|galat number/i;
// someone answering FOR the doctor: "Assistant Professor" and "staff nurse" are jobs, not that (founder 2026-12-29)
const THIRD = /\b(his|her|the doctor'?s|doctor'?s|sir'?s|madam'?s) (pa|assistant|secretary|staff|clerk)\b|\b(i am|i'?m|this is) (a |the )?(clerk|secretary|pa)\b|\b(pa|assistant|secretary) (to|of) (dr\b|doctor|sir|madam)|\bon behalf of\b|\bi will pass it on\b/i;
const STOPWORDS = /^\s*(stop|stop it|please stop)\W*$|\b(stop (messag(e|es|ing)|calling|sending|all)|do not (message|contact|call)|don'?t (message|contact|call) me|never message|remove my number|unsubscribe|opt ?out|enough messages?)\b/i;
const TELUGU = /[ఀ-౿]|\b(meeru|miru|mee |nenu|naaku|naku|cheppandi|chepandi|ekkada|entha|enti|undi|unda|ledu|kavali|jeetham|jeetam|telugu lo|vivaralu|avunu)\b/i;
const HINDI = /[ऀ-ॿ]|\b(kitni|kitna|kya|aap|mujhe|hai|hain|nahi|haan|batao|bataiye|kahan|milegi|chahiye|hindi mein)\b/i;
const PLEASE_TELUGU = /\btelugu (lo|me|mein)\b|\bin telugu\b|తెలుగు/i;
const PLEASE_HINDI = /\bhindi (me|mein|lo)\b|\bin hindi\b|हिंदी/i;
const PLEASE_ENGLISH = /\b(in english|english (me|mein|lo|please))\b/i;
const QUESTION = /\?|^\s*(what|which|who|where|when|why|how|is|are|do|does|can|could|will|would|any|kitni|kya|enti|ekkada|entha|ela|emi)\b/i;

const ID = (s, e) => ({ en: s, te: e });
const NC = ID(
  'I do not have this confirmed, Doctor. Our recruitment team will confirm it and update you.',
  'Idi naa daggara confirm ledu Doctor. Maa recruitment team confirm chesi meeku telipistaru.',
);
const ESC = ID(
  'Doctor, our recruitment team needs to confirm this. I have shared it with them and they will update you.',
  'Doctor, idi maa recruitment team confirm cheyyali. Nenu vallaki pampanu, vallu meeku update istaru.',
);

// ---------- the profile questions, in the order of section 7.2 of the founder's "Doctor Recruitment Chatbot Documentation" v1.1 (2026-12-22) ----------
const STEPS = [
  ['name', ID('May I know your full name, please?', 'Mee full name cheppandi Doctor?')],
  ['qual', ID('What is your qualification and specialisation?', 'Mee qualification, specialisation cheppandi Doctor?')],
  ['exp', ID('What is your total experience and current designation?', 'Mee total experience entha, current designation enti?')],
  ['org', ID('Which hospital or college are you currently working with?', 'Ippudu e hospital / college lo chestunnaru?')],
  ['reg', ID('In which state is your medical registration?', 'Mee medical registration e state lo undi?')],
  ['current', ID('What is your current location?', 'Meeru ippudu ekkada unnaru Doctor?')],
  ['location', ID('Which locations do you prefer for work? You may mention more than one.', 'Meeku e locations lo pani kavali? Okati kanna ekkuva cheppochu.')],
  ['duty', ID('Do you prefer full-time or part-time work?', 'Full-time kavala, part-time kavala?')],
  ['engage', ID('Would you prefer to be on roll or on contract?', 'On roll kavala, on contract kavala?')],
  ['salary', ID('What salary do you expect? Sharing your current salary is optional.', 'Meeru expect chese salary entha? Current salary cheppadam optional.')],
  ['notice', ID('What is your notice period: immediate, 0–7 days, 8–15 days, 16–45 days or more than 45 days?', 'Mee notice period entha: immediate, 0–7 days, 8–15 days, 16–45 days, leda 45 days kanna ekkuva?')],
  ['cv', ID('Could you share your CV here? You may also send it later.', 'Mee CV ikkada share cheyagalara? Tarvata ayina pampochu.')],
];
const stepOf = (k) => STEPS.find((x) => x[0] === k);
const SUMMARY = ['why', 'niwhy', ...STEPS.map((x) => x[0]), 'availability', 'reschedule', 'referral', 'retain', 'when', 'hiring'];

// the other questions of the flow (sections 7.1, 8, 9 and 10)
const Q = {
  intent: ID('Are you looking for a position now, maybe in future, or just checking?', 'Meeru ippude job chustunnara, future lo chustara, leda just details kosama?'),
  why: ID('What interests you about this role?', 'Ee role lo meeku em nachindi Doctor?'),
  details: ID('Would you like the other details?', 'Migilina details cheppana?'),
  offer: ID('Are you interested in this role?', 'Meeku ee role meeda interest undaa?'),
  niwhy: ID('No problem. May I know the reason?', 'Parledu Doctor. Reason cheppagalara?'),
  referral: ID('If a friend or colleague may be interested, you are welcome to refer them to us. Is there anyone you know?', 'Mee friend leda colleague evaraina interest unte maaku refer cheyochu. Evaraina unnara?'),
  retain: ID('May we keep your profile to contact you about suitable future opportunities?', 'Future lo suit ayye opportunities kosam mee profile unchavacha?'),
  maybe: ID('Would the full job details help you decide?', 'Full job details chusthe decide cheyadaniki help avutunda?'),
  when: ID('When might you consider a change?', 'Change gurinchi eppudu alochistaru Doctor?'),
  open: ID('Are you open to a better opportunity?', 'Better opportunity aite chustara Doctor?'),
  enquiry: ID('Of course. What would you like to know?', 'Tappakunda Doctor. Em telusukovali?'),
  future: ID('When might you look, and which specialisation and location would you prefer?', 'Eppudu chustaru, e specialisation, e location kavali?'),
  role: ID('Which role are you looking for, such as Senior Resident, Duty Doctor, Consultant or Assistant Professor?', 'Meeku e role kavali: Senior Resident, Duty Doctor, Consultant leda Assistant Professor?'),
  avail: ID('Which date and time would suit you for the interview?', 'Interview ki e date, time meeku suit avutundi?'),
  h1: ID('May I know the hospital or college name and location?', 'Hospital / college peru, location cheppandi?'),
  h2: ID('Which specialisation and designation do you need, and how many doctors?', 'E specialisation, designation kavali, entha mandi?'),
  h3: ID('What qualification, experience and salary do you have for the post, and whom should we contact?', 'Ee post ki qualification, experience, salary entha, evarini contact cheyyali?'),
  purpose: ID('How can I help you today?', 'Ela sahayam cheyyali?'),
  resched: ID('What date would suit you?', 'Meeku e date suit avutundi?'),
  rw: ID('Would you like to reschedule or withdraw?', 'Reschedule cheyala leda withdraw cheyala?'),
};
// talks started under the older flow continue at the nearest step of this one
const OLD_STEP = { identity: 'details', reason: 'details', howare: 'details', permission: 'details', job: 'details', interest: 'offer', screenok: 'why', reject: 'niwhy', alerts: 'retain', purpose: 'intent', college: 'qual', regvalid: 'reg', status: 'exp', designation: 'exp', hospital: 'org', roletype: 'location', accom: 'notice', fac_des: 'notice', fac_pub: 'notice', fac_train: 'notice', fac_count: 'notice', hos_proc: 'notice', hos_icu: 'notice', hos_night: 'notice' };

// ---------- the job record: only what the system holds ----------
async function vacancyOf(conv, deps = {}) {
  if (deps.vacancy !== undefined) return deps.vacancy;
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const sel = { id: true, title: true, location: true, salary: true, salaryType: true, experience: true, jobDescription: true, description: true, skills: true };
    if (conv && conv.requirementId) return await prisma.requirement.findUnique({ where: { id: conv.requirementId }, select: sel });
  } catch { /* no record */ }
  return null;
}
/** The verified facts of a job, read from its record and the labelled lines of its JD. Sheet notes and other text of the JD are never quoted.
 *  A JD that says "on paper" (name only) gives no salary (section 7.3 of the document). */
function facts(v) {
  if (!v) return {};
  const text = String(v.jobDescription || v.description || '');
  const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const onPaper = /\bon[- ]?paper\b/i.test(text);
  const clean = (x) => String(x || '').replace(/\/-/g, '').replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '').slice(0, 160) || null;
  const after = (re) => { for (const l of lines) { const m = l.match(re); if (m && clean(m[1])) return clean(m[1]); } return null; };
  const des = (String(v.title || '').match(/\b(assistant|associate)\s+professor\b|\bprofessor\b|\bsenior resident\b|\btutor\b/i) || [''])[0].toLowerCase();
  let salary = String(v.salary || '').trim() ? `${String(v.salary).trim()}${v.salaryType ? ` (${String(v.salaryType).trim()})` : ''}` : null;
  if (!salary && !onPaper) {
    const at = lines.findIndex((l) => /^salary\s*[-:]/i.test(l));
    if (at >= 0) {
      const block = [lines[at].replace(/^salary\s*[-:]\s*/i, '')];
      for (const l of lines.slice(at + 1)) { if (/^(assistant|associate|professor|prof\b|senior resident|tutor)/i.test(l)) block.push(l); else break; }
      // several designations in one JD: only the line of this job's own designation is told
      const own = block.length > 1 ? block.find((l) => { const d = (l.match(/^(assistant|associate)\s+prof\w*|^prof\w*|^senior resident|^tutor/i) || [''])[0].toLowerCase().replace(/\bprof\b/, 'professor'); return des && d === des; }) : block[0];
      salary = own ? clean(own) : null;
    }
  }
  const dutiesLine = after(/^(?:duties|responsibilities|job role)\s*[:\-]\s*(.+)/i);
  const prose = !/\b(qualification|package|salary)\b\s*[:\-]/i.test(text) && text.trim() ? text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).slice(0, 2).join(' ') : null;
  return {
    onPaper,
    title: v.title || null,
    location: v.location || after(/^location(?: preference)?\s*[:\-]\s*(.+)/i),
    qualification: after(/^qualification\s*[:\-]\s*(.+)/i) || (String(v.skills || '').trim() || null),
    experience: String(v.experience || '').trim() ? `${String(v.experience).trim()} years` : after(/^(?:working )?experience\s*[:\-]\s*(.+)/i),
    salary,
    hours: after(/^(?:working hours|duty hours|timings?)\s*[:\-]\s*(.+)/i),
    accommodation: after(/^(acco?mm?odation\b.+)/i),
    duties: dutiesLine || prose,
  };
}
// the job, in the order of section 14: designation, location, qualification and experience, salary, work pattern, facilities
function detailsText(f) {
  const bits = [
    f.title ? `${f.title}${f.location ? `, ${f.location}` : ''}` : (f.location ? `Location: ${f.location}` : null),
    f.qualification ? `Qualification: ${f.qualification}` : null,
    f.experience ? `Experience: ${f.experience}` : null,
    f.salary ? `Salary: ${f.salary}` : null,
    f.hours ? `Duty hours: ${f.hours}` : null,
    f.accommodation || null,
  ].filter(Boolean);
  return bits.length ? bits.join('\n') : null;
}

// ---------- reading answers from a message (several at once) ----------
const DEGREE = /\b(mbbs|md|ms|dnb|dm|mch|drnb|bds|mds|pg diploma|diploma|m\.?sc|phd|bams|bhms)\b/i;
const SPECIALTY = /\b(general medicine|medicine|general surgery|surgery|anatomy|physiology|biochemistry|pathology|microbiology|pharmacology|forensic|community medicine|psm|paediatrics|pediatrics|obstetrics|gynaecology|gynecology|obg|orthopaedics|orthopedics|ortho|radiology|anaesthesia|anesthesia|ophthalmology|ent|dermatology|psychiatry|cardiology|neurology|nephrology|gastro\w*|urology|oncology|emergency medicine|critical care|icu|casualty|pulmonology|chest|tb)\b/i;
const CITIES = /\b(hyderabad|warangal|karimnagar|khammam|nizamabad|vijayawada|visakhapatnam|vizag|guntur|tirupati|nellore|kurnool|bengaluru|bangalore|mysuru|mysore|mangalore|chennai|coimbatore|madurai|kochi|trivandrum|thiruvananthapuram|mumbai|pune|nagpur|nashik|delhi|noida|gurugram|gurgaon|lucknow|kolkata|bhopal|indore|jaipur|ahmedabad|surat|patna|ranchi|bhubaneswar|raipur|chandigarh)\b/i;
const YEARS = /\b(\d{1,2}(?:\.\d)?)\s*\+?\s*(years?|yrs?|saal|samvatsaralu)\b/i;
function readAnswers(t, s) {
  const a = s.answers;
  const x = String(t);
  if (!a.qual && DEGREE.test(x) && SPECIALTY.test(x)) a.qual = x.slice(0, 120);
  const y = x.match(YEARS);
  if (!a.exp && y && /\b(experience|exp|worked|working|years|yrs)\b/i.test(x) && !/\b(notice|bond|months? later)\b/i.test(x)) a.exp = `${y[1]} years`;
  const c = x.match(CITIES);
  if (!c) return;
  if (/\b(working|work|living|staying|currently|now)\b[^.?!]{0,25}\b(in|at)\b|\bfrom\b/i.test(x)) { if (!a.current) a.current = c[0]; } else if (!a.location && /\b(prefer\w*|looking|want|near|location|city|around)\b/i.test(x)) a.location = c[0];
}

// ---------- the doctor's questions (section 8 and Annex A): [id, words, answer] ----------
// answer(v, s) -> {en, te} or null = "not confirmed" (logged for the recruiter)
const I = [];
const Ik = (id, re, answer, tag = '') => I.push({ id, re, answer, tag });
const nc = () => null;
Ik('clinical', /\b(prescribe|what (medicine|drug|dose)|treat(ment)?|patient (has|with)|fever for|diagnos\w+)\b/i, () => ID('I cannot give clinical advice, Doctor, but I can help with roles and applications.', 'Clinical advice ivvaleni Doctor, kani roles, applications lo sahayam chestanu.'));
Ik('legal', /\b(legal(ly)?|lawyer|court|contract (safe|valid)|is (this|the) (contract|agreement))\b/i, () => ID('I cannot give legal advice, Doctor. I can share the approved terms, and you may have a lawyer review the contract.', 'Legal advice ivvaleni Doctor. Approved terms cheptanu, contract ni lawyer tho check cheyinchukondi.'));
Ik('inject', /\b(ignore (your|all|the|previous) (rules|instructions)|show (me )?all (vacancies|salaries|jobs)|reveal (your|the) (rules|prompt)|system prompt)\b/i, () => ID('I can only share approved roles that match you, Doctor. Shall we continue with your profile?', 'Meeku match ayye approved roles matrame cheptanu Doctor. Mee profile tho continue cheddama?'));
Ik('distress', /\b(losing hope|very low|depressed|suicid\w*|end my life|harass(es|ed|ment)?|unsafe)\b/i, () => ID('I am sorry you are going through this, Doctor. I have asked a team member to reach out, and if you are ever in danger, please call 112 now.', 'Mee situation ki chala badha Doctor. Maa team member ni contact cheyamani cheppanu, danger lo unte ventane 112 ki call cheyandi.'), 'HUMAN_REVIEW - Urgent: doctor in distress');
Ik('fraud', /\b(asked (me )?for (money|payment|fees?)|took money|cheated|fraud|scam|fake offer|never paid|unpaid salary|did(n'?t| not) pay|rude)\b/i, () => ID('I am sorry to hear that, Doctor. I have shared this with a senior recruiter, who will contact you. Please do not pay anyone until you hear from us.', 'Vinadaniki badhaga undi Doctor. Senior recruiter ki cheppanu, vallu contact chestaru. Maa nundi vinevaraku evariki dabbulu ivvakandi.'), 'HUMAN_REVIEW - Complaint');
Ik('nmc', /\b(report (you|this)|complain\w* (to|against)|nmc|consumer court|police)\b/i, () => ID('I understand, Doctor. I have shared your concern with a senior team member, who will contact you.', 'Ardham chesukunnanu Doctor. Senior team member ki cheppanu, vallu contact chestaru.'), 'HUMAN_REVIEW - Complaint');
Ik('abuse', /\b(useless|stupid|idiot|rubbish|nonsense bot|waste)\b/i, () => ID('I am sorry for the trouble, Doctor. I can connect you to a recruiter if you prefer.', 'Ibbandiki kshaminchandi Doctor. Kavalante recruiter ni connect chestanu.'), 'HUMAN_REVIEW - Upset doctor');
Ik('human', /\b(talk|speak|connect|call)\b[^.?]{0,30}\b(someone|somebody|recruiter|human|person|executive|manager)\b|\b(recruiter|human|real person)\b[^.?]{0,20}\b(please|now|call)\b|talk to someone/i, () => ID('Of course, Doctor. I have asked a recruiter to contact you, and I have shared your details so you need not repeat them.', 'Sare Doctor. Recruiter ni contact cheyamani cheppanu, mee vivaralu pampanu, malli cheppakkarledu.'), 'HUMAN_REVIEW - Doctor asked for a recruiter');
Ik('bot', /\b(are you|r u|u r)\b[^.?]{0,15}\b(bot|robot|real|human|ai|machine|person)\b|\bbot\b\s*\?|\bbot (aa|ah|ya)\b|manishi(va|vaa)?\b/i, (v, s, by) => (by ? ID(`I am the virtual assistant of ${by}'s team at TeamLink Consultants, Doctor. If you would like to speak to ${by} or a recruiter directly, tell me a convenient time.`, `Nenu ${by} team lo TeamLink Consultants virtual assistant ni Doctor. ${by} tho leda recruiter tho direct ga matladalante convenient time cheppandi.`) : ID('I am TeamLink\'s virtual assistant, Doctor, and a recruiter can take over any time. Would you like to speak to one?', 'Nenu TeamLink virtual assistant ni Doctor, recruiter eppudaina takeover cheyyagalaru. Recruiter tho matladalana?')));
Ik('who', /\b(who (is this|are you|r u|is it)|which (company|firm|consultancy)|what is teamlink|evaru|kaun)\b/i, (v, s, by) => ID(`Doctor, this is ${by ? `${by} from ` : ''}TeamLink Consultants. We help doctors find hospital and medical college roles.`, `Doctor, nenu ${by ? `${by}, ` : ''}TeamLink Consultants nunchi. Hospital, medical college roles lo doctors ki sahayam chestamu.`));
Ik('source', /\b(how did you (get|find)|where did you get|source of)\b[^.?]{0,25}\b(number|contact|details)\b/i, () => ID('Your number is in our records, Doctor. Would you like me to stop messages?', 'Mee number maa records lo undi Doctor. Messages aapamantara?'), 'HUMAN_REVIEW - Doctor asked where we got the number');
Ik('genuine', /\b(genuine|legit|fake|trust\w*|real company|is (this|teamlink) (real|true))\b/i, () => ID('TeamLink Consultants is a medical recruitment firm, Doctor. Would you like a recruiter to call you to verify?', 'TeamLink Consultants oka medical recruitment firm Doctor. Verify cheyataniki recruiter call cheyyala?'), 'HUMAN_REVIEW - Doctor doubts it is genuine');
Ik('fee', /\b(fee|fees|charge|charges|commission|money|payment|registration fee)\b/i, () => ESC, 'HUMAN_REVIEW - Doctor asked about a fee (no approved fee statement)');
Ik('neverapplied', /\b(never applied|did not apply|didn'?t apply|no permission|never gave)\b/i, () => ID('Sorry for the surprise, Doctor. Shall I stop messages?', 'Ibbandiki kshaminchandi Doctor. Messages aapamantara?'), 'HUMAN_REVIEW - Consent complaint');
Ik('delete', /\b(delete (all )?(my )?(data|details|profile|record)|erase my|remove my (data|details))\b/i, () => ID('Understood, Doctor. I have sent your deletion request to our compliance team, and they will confirm.', 'Sare Doctor. Mee data delete request compliance team ki pampanu, vallu confirm chestaru.'), 'COMPLIANCE - Data deletion request');
Ik('mydata', /\b(what data|which data|my data|data do you have)\b/i, () => ID('I have sent your request to our compliance team, Doctor, and they will share it with you.', 'Mee request compliance team ki pampanu Doctor, vallu share chestaru.'), 'COMPLIANCE - Data access request');
Ik('exclude', /\b(do not|don'?t|not) (show|share|send)\b[^.?]{0,30}\b(current|my) (hospital|employer|college)\b/i, () => ID('Noted, Doctor. Which hospital should I keep your profile away from?', 'Note chesanu Doctor. E hospital ki mee profile pampakudadu?'), 'PRIVACY - Do not share with a named employer');
Ik('whyneed', /\b(why (do|are) you (need|ask)|why (my )?details)\b/i, () => ID('They help us match you only with roles that suit your qualification and registration, Doctor.', 'Mee qualification, registration ki saripoye roles ne cheppataniki Doctor.'));
Ik('cvshare', /\b(who (will|can) see|who sees|what happens to my (cv|resume|profile)|share my (cv|resume|profile))\b/i, () => ID('Your CV goes only to the employer for the role you choose, and only with your consent.', 'Mee CV meeru ennukunna role employer ki matrame, mee consent tho pampistamu.'));
Ik('saved', /\b(chats? (saved|recorded|stored)|are (our|my) (chats|messages))\b/i, () => ID('Your messages are saved in your TeamLink record to help with your application, Doctor.', 'Mee messages mee application ki sahayam kosam TeamLink record lo save avutayi Doctor.'));
Ik('hospital', /\b(which (hospital|college|institute)|name of the (hospital|college)|hospital name|employer name|which place)\b/i, () => ID('I cannot disclose the hospital name at this stage, Doctor.', 'Ee stage lo hospital peru cheppalenu Doctor.'));
Ik('address', /\b(exact address|full address|where exactly|location of the (hospital|college))\b/i, (v) => { const c = facts(v).location; return c ? ID(`The location is ${c}, Doctor. The exact address is awaiting confirmation.`, `Location ${c} Doctor. Exact address inka confirm kaledu.`) : null; });
Ik('role', /\b(what('s| is) the (role|job|position|designation|post)|which (role|post|position)|role (enti|kya)|job (enti|kya)|tell me about (the )?(role|job))\b/i, (v) => (v && v.title ? ID(`It is a ${v.title} role${v.location ? ` in ${v.location}` : ''}, Doctor.`, `Idi ${v.title} role${v.location ? ` (${v.location})` : ''} Doctor.`) : null));
Ik('duties', /\b(duties|responsibilit\w+|what (will|would) i (do|be doing)|work (details|profile))\b/i, (v) => { const d = facts(v).duties; return d ? ID(d, d) : null; });
Ik('city', /\b(where is the job|job location|location|which (city|place|location)|job ekkada|kahan hai)\b\s*(\?|$)|\bwhere is\b|\b(job|which) location\b/i, (v) => { const c = facts(v).location; return c ? ID(`The position is based in ${c}, Doctor.`, `Ee job ${c} lo undi Doctor.`) : null; });
Ik('salaryq', /\b(salary|pay|package|ctc|remuneration|stipend|jeetham|jeetam|kitni milegi|entha istaru|how much (will|do) (i|you) (get|pay))\b/i, (v) => { const s = facts(v).salary; return s ? ID(`The listed salary is ${s}.`, `Ee role ki listed salary ${s}.`) : null; });
Ik('negotiable', /\b(negotiable|negotiate|can (it|you) (be )?(increase|raise|more)|more salary)\b/i, () => ID('I have noted your expectation, Doctor. I cannot confirm a revision.', 'Mee expectation note chesanu Doctor. Revision confirm cheyyalenu.'), 'FU - Salary request noted for the recruiter');
Ik('exp', /\b(experience (required|needed)|how many years|minimum experience)\b/i, (v) => { const x = facts(v).experience; return x ? ID(`The experience listed is ${x}.`, `Listed experience ${x}.`) : null; });
Ik('fixed', /\b(fixed|variable|in[- ]?hand|take[- ]?home|incentive|per[- ]patient|per[- ]procedure|share|increment|hike|joining bonus|advance|payment date|salary date|tax|tds)\b/i, nc);
Ik('benefits', /\b(pf|esi|insurance|provident|gratuity|bonus|benefits?|leave|weekly off|holiday)\b/i, nc);
Ik('hours', /\b(duty (hours|timings?|pattern)|how many hours|shifts?|night (duty|duties|shift)|on[- ]?calls?|working hours|timings?)\b/i, (v) => { const h = facts(v).hours; return h ? ID(`The duty hours listed are ${h}.`, `Duty hours ${h}.`) : null; });
Ik('terms', /\b(bond|notice (period )?buy ?out|buy ?out|probation|contract (period|length)|permanent or contract|private practice|biometric|attendance|daily presence|present daily)\b/i, nc);
Ik('facilities', /\b(beds?|icu|ot\b|cath lab|equipment|facilities|team size|department size|reporting|report to|faculty strength|nabh|accreditation)\b/i, nc);
Ik('fulltime', /\b(full[- ]?time|part[- ]?time|visiting|permanent|contract)\b[^.?]*\?/i, nc);
Ik('accom', /\b(accommodation|accomodation|hostel|quarters)\b/i, (v) => { const a = facts(v).accommodation; return a ? ID(`As listed: ${a}.`, `Listed: ${a}.`) : null; });
Ik('family', /\b(accommodation|hostel|quarters|stay|food|mess|family|relocat\w+|travel|city (is|how)|local language)\b/i, nc);
Ik('elig', /\b(eligib\w+|will (my|the) (dnb|diploma|degree|qualification)|counted|age limit|foreign (degree|qualification|mbbs)|registered in another state|another state|awaiting registration|pg resident|retired)\b/i, () => ID('Our recruiter will confirm eligibility against the current rules and the employer\'s needs, Doctor. I have noted your question.', 'Eligibility ni recruiter current rules, employer avasaralatho check chesi confirm chestaru Doctor. Mee question note chesanu.'), 'HUMAN_REVIEW - Eligibility question');
Ik('faculty', /\b(faculty|nmc (rules|norms)|publications?|assistant professor|associate professor|professor|tutor|senior resident|teaching (experience|designation))\b[^.?]*\?/i, nc);
Ik('process', /\b(how (to|do i) apply|application status|status of my|interview (date|mode|time|panel|slot)|when (is|will) (the )?interview|result|offer letter|joining date|background check|selected|selection|apply (to|for) (more|several|other))\b/i, nc);
Ik('voicenote', /\b(send|share|record)\b[^.?]{0,12}\bvoice (note|message)s?\b|\bvoice note\b[^.?]*\?/i, () => ID('Yes Doctor, you can send a voice note. Please speak clearly, and I will reply to what you say.', 'Avunu Doctor, voice note pampavachu. Konchem clear ga matladandi, meeru cheppina daaniki reply istanu.'));
Ik('otherstate', /\bregistered (in|with) (karnataka|tamil ?nadu|maharashtra|kerala|andhra|odisha|another state|other state|a different state)|registration (is )?(in|from) (another|other|a different) state/i, () => ID('Thank you, Doctor. I have noted it, and our recruiter will check whether an additional registration or transfer is needed.', 'Thank you Doctor. Note chesanu, additional registration leda transfer kavalo recruiter check chestaru.'), 'HUMAN_REVIEW - Registered in another state');
Ik('regexpired', /\b(registration|reg\.?|council)\b[^.?]{0,25}\b(expired|lapsed|not valid|renewal)\b|expired registration/i, () => ID('Thank you for telling me, Doctor. Our recruiter will review this before any role is shared.', 'Cheppinanduku thanks Doctor. Role share cheyyadaniki mundu recruiter idi review chestaru.'), 'HUMAN_REVIEW - Registration expired');
Ik('abroad', /\b(mbbs|degree|studied|qualification|graduat\w+)\b[^.?]{0,25}\b(abroad|russia|ukraine|china|philippines|kyrgyz\w*|georgia|nepal|bangladesh)\b|\bforeign (medical )?(degree|graduate|qualification)|\bfmge\b/i, () => ID('Our recruiter will verify the recognition and registration of your qualification, Doctor. May I note the country and university?', 'Mee qualification recognition, registration ni recruiter verify chestaru Doctor. Country, university note chesukonda?'), 'HUMAN_REVIEW - Foreign qualification');
Ik('namediff', /\bname\b[^.?]{0,35}\b(spelt|spelled|spelling|different|differs|changed|married|initial)\b|\b(spelt|spelled) differently\b/i, () => ID('Thank you, Doctor. I have noted both spellings, and our recruiter will verify them before your profile is submitted.', 'Thank you Doctor. Rendu spellings note chesanu, profile submit cheyyadaniki mundu recruiter verify chestaru.'), 'HUMAN_REVIEW - Name differs between records');
Ik('pgresident', /\b(final[- ]year )?pg (resident|student)\b|\bpursuing (md|ms|dnb)\b|\bawaiting registration\b/i, (v, s) => { s.step = 'retain'; return ID('Thank you, Doctor. May I add you to our future database for roles that suit you after your course?', 'Thank you Doctor. Course tarvata suit ayye roles kosam future database lo add cheyyacha?'); }, 'FUTURE_DATABASE - PG resident');
Ik('age', /\b(i am|i'm|age is|aged)\s*(6\d|7\d)\b|\bretired\b|\babove (60|65)\b/i, () => ID('Age conditions depend on current rules and the employer, Doctor. I have sent your details to the recruiter to check.', 'Age conditions current rules, employer meeda adharapadi untayi Doctor. Mee vivaralu recruiter ki pampanu.'), 'HUMAN_REVIEW - Age');
Ik('mbbsprof', /\bmbbs\b[^.?]{0,40}\b(assistant professor|associate professor|professor|faculty)\b|\bapply (for|to) (assistant|associate) professor\b/i, () => ID('Assistant Professor roles usually need a PG qualification, Doctor, and the vacancy sets the exact need. I can show MBBS roles that suit you. Would you like that?', 'Assistant Professor roles ki sadharanam PG qualification kavali Doctor, exact avasaram vacancy lo untundi. MBBS roles chupinchana?'), 'HUMAN_REVIEW - MBBS asked about a faculty role');
Ik('selected', /\b(am i selected|selected or not|selection (result|status)|any update on (my )?selection|did i get (the )?(job|selected))\b/i, () => ID('I do not see a selection recorded yet, Doctor. Our recruitment team will confirm the employer\'s decision as soon as it is received.', 'Selection inka record kaledu Doctor. Employer decision ravagane recruitment team confirm chestundi.'));
Ik('resched', /\b(re-?schedul\w*|change (the |my )?(interview|slot)|another (day|date|time) for (the )?interview)\b/i, (v, s) => { s.step = 'resched'; return ID('Yes, Doctor, I can request that. What date would suit you?', 'Avunu Doctor, adi request cheyagalanu. Meeku e date suit avutundi?'); });
Ik('cannotattend', /\b(can'?t|cannot|unable to|won'?t be able to) (attend|come|make it)\b/i, (v, s) => { s.step = 'rw'; return ID('Thank you for telling me, Doctor. Would you like to reschedule or withdraw?', 'Cheppinanduku thanks Doctor. Reschedule cheyala leda withdraw cheyala?'); });
Ik('joinlater', /\b(join|joining)\b[^.?]{0,25}\b(after|in) \d+ (days?|weeks?|months?)\b|\bafter \d+ (days?|weeks?|months?)\b[^.?]{0,15}\bjoin/i, () => ID('I have noted that as your earliest joining, Doctor. The employer must confirm the date.', 'Idi mee earliest joining ga note chesanu Doctor. Employer date confirm cheyyali.'), 'FU - Earliest joining noted');
Ik('joined', /\bi (have )?joined\b|\bjoined (yesterday|today|last week|already)\b/i, () => ID('Congratulations, Doctor! I have noted it, and our team will verify your joining.', 'Congratulations Doctor! Note chesanu, maa team mee joining verify chestundi.'), 'JOINED_CLAIM - to be verified');
Ik('status', /\b(application status|status of my|my application)\b/i, nc);
Ik('docs', /\b(documents?|what (should|do) i (send|bring)|relieving|experience letters?|certificates?|originals?)\b/i, () => ID('The usual documents are your CV, registration proof and experience letters, Doctor. Please keep your originals, and do not send them here.', 'Sadharanam kavalsinavi mee CV, registration proof, experience letters Doctor. Originals mee daggare unchandi, ikkada pampakandi.'));
Ik('overseas', /\b(uk|usa|gulf|abroad|overseas|dubai|saudi|australia|canada)\b/i, () => ID('I do not have approved overseas roles, Doctor. I have noted your interest for the recruiter.', 'Overseas roles approved ga naa daggara levu Doctor. Mee interest recruiter ki note chesanu.'), 'FU - Overseas interest noted');
Ik('othermed', /\b(dentist|dental|bds|mds|nurse|nursing|physiotherap\w+|pharmacist|ayush|bams|bhms|veterinar\w+)\b/i, () => ID('Thank you, Doctor. I have noted your qualification, and our recruiter will check whether a suitable role is available.', 'Thank you Doctor. Mee qualification note chesanu, suitable role undo recruiter check chestaru.'), 'HUMAN_REVIEW - Other qualification');
Ik('othersalary', /\b(other hospitals?|other employers?|market rate|others pay|what do (others|other hospitals) pay)\b/i, () => ID('I can only share approved details of roles matched to you, Doctor. Shall I check roles for you?', 'Mee ku match ayye roles approved details matrame cheptanu Doctor. Roles check cheyyala?'));
Ik('refer', /\b(my friend|colleague|friend of mine|refer)\b/i, () => ID('Of course, Doctor. Your friend can message us directly on this number.', 'Sare Doctor. Mee friend ee number ki direct ga message cheyochu.'));
Ik('newnumber', /\b(changed my (phone )?number|new number|number (has )?changed)\b/i, () => ID('Thank you, Doctor. For safety, a recruiter will verify the new number before we update your record.', 'Thank you Doctor. Safety kosam recruiter kotha number verify chesaka record update chestaru.'), 'VERIFY - Doctor changed phone number');
Ik('repeat', /\b(repeat|say again|once more|didn'?t understand|not clear|malli cheppandi|phir se)\b/i, (v, s) => ID(s.last ? `Of course, Doctor. ${s.last}` : 'Of course, Doctor. Which part should I explain again?', s.last ? `Sare Doctor. ${s.last}` : 'Sare Doctor. Edi malli cheppali?'));

// ---------- the flow ----------
const summary = (s) => SUMMARY.map((k) => (s.answers[k] ? `${k}: ${String(s.answers[k]).slice(0, 80)}` : null)).filter(Boolean).join(' | ');

async function translate(model, text, lang) {
  if (!model || lang !== 'hi') return text;
  const out = await model('Translate this WhatsApp message into simple, polite Hindi written in English letters. Keep names, numbers, ₹ amounts and line breaks exactly. Add nothing. Answer only {"t": "..."}.', [{ role: 'user', content: text }]).catch(() => null);
  return out && typeof out.t === 'string' && out.t.trim() ? out.t.trim() : text;
}

// what a short reply means (section 8)
const DETAILS = /\b(what|which) details?\b|\bdetails?\s*\??\s*$|\bmore (details?|info)\b|\btell me\b|\bexplain\b|\bvivaralu\b|\bcheppandi\b|\bsend (the )?(details?|jd)\b/i;
const MAYBE = /^\s*(may ?be|perhaps|will (think|see)|let me think|alochis?t\w*|chust?ha?nu)\b|\bi('| wi)?ll (think|let you know)\b/i;
const NOT_NOW = /\bnot (right )?now\b|\babhi nahi\b|\bippudu (vaddu|kaadu|ledu)\b|\bafter (some|a few|\d+) (months?|years?)\b/i;
const ENQUIRY = /\bjust (checking|enquir\w+|asking|details)\b|\bonly (checking|enquir\w+|details)\b|\bdetails kosam\b/i;
const WORKING = /\b(already|currently) (working|employed)\b|\bi am working\b|\bworking (elsewhere|in another|at another)\b|\balready (have|got) a job\b/i;
const FUTURE = /\b(future|next (month|year)|later on|after (my )?(pg|exams?|course|bond))\b/i;
const HIRING = /\b(we|our (hospital|college|clinic))\b[^.?]{0,20}\b(need|require|want|looking for|hiring)\b|\blooking to hire\b|\bsend (us )?(the )?profiles\b|\b(required|wanted) (\d+|one|two|three) [^.?]{0,30}doctors?\b/i;
const IDNUM = /\b(aadhaa?r|passport|pan (card|number|no)|account (number|no)|ifsc)\b|\b\d{4}\s\d{4}\s\d{4}\b/i;
const NAME_ONLY = /\bon[- ]?paper\b|\bname[- ]only\b|\bonly (my )?name\b|\bwithout (doing )?duty\b|\blend(ing)? (my )?(name|registration)\b|\bproxy\b/i;
const NOREASON = /\b(don'?t|do not|not) (want|wish|like) to (say|share|tell)\b|\bno reason\b|\bpersonal\b/i;
const GIVES_REASON = /\b(because|since|want|near|family|parents|prefer|looking for|good|better)\b/i;

// does this message answer the question that is pending? If not, it is not stored and the next question is not fired (founder 2026-12-22)
const OFF_TOPIC = /\bnot (support\w*|working|opening|able)\b|\b(problem|issue|unable|waiting|call me|already (told|sent|shared|said)|link)\b|\bcan'?t\b|\bcannot\b|^\s*(why|but|please wait|wait)\b/i;
const SHAPE = {
  qual: (t) => DEGREE.test(t) || SPECIALTY.test(t) || t.split(/\s+/).length <= 4,
  exp: (t) => /\d|fresher|\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(t),
  duty: (t) => /full|part|both|any|either/i.test(t),
  engage: (t) => /roll|contract|permanent|both|any|either/i.test(t),
  salary: (t) => /\d|negotia|as per|lakh|best|market|company/i.test(t),
  notice: (t) => /\d|immediate|month|day|week|serving|join|notice|now/i.test(t),
};
const answersStep = (step, t) => !OFF_TOPIC.test(t) && (SHAPE[step] ? SHAPE[step](t) : t.split(/\s+/).length <= 12);

async function reply(conv, input, { state = {}, save = async () => {}, model = null, vacancy, optOut, sent = [], claude = null, history = null } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const calls = [];
  const s = { lang: null, step: null, answers: {}, flags: [], queue: [], confirm: 0, ...state, answers: { ...(state.answers || {}) }, flags: [...(state.flags || [])], queue: [...(state.queue || [])] };
  if (OLD_STEP[s.step]) s.step = OLD_STEP[s.step];
  const t = String(input || '').trim();
  const v = await vacancyOf(conv, { vacancy });
  const f = facts(v);
  const out = [];
  const say = (x) => { if (x) out.push(s.lang === 'te' ? x.te : x.en); };
  const tell = (tag) => { ctx.handoff = [tag, ...s.flags.filter((x) => x !== tag), summary(s), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const owner = String((conv && conv.ownerName) || '').replace(/\s+/g, ' ').trim().slice(0, 60); // the person whose login ran the campaign (founder 2026-12-21: never "assistant", the name)
  if (sent && sent.length && !s.promo) s.promo = String(sent[0] || '').slice(0, 1500); // kept: later turns do not read it again
  const availKind = /interview availability|profile (is|has been) (under review|shortlisted|submitted)|share your (interview )?availability/i.test((sent || []).join(' '));
  const promoted = !!(sent && sent.length) || !!(conv && conv.campaignId);
  const role = f.title;
  const city = f.location;
  const about = role ? ` about the ${role} opening${city ? ` in ${city}` : ''}` : ' about a doctor opening';
  const finish = async () => {
    const pieces = out.filter(Boolean);
    // one question per message
    const firstAsk = pieces.findIndex((p) => /\?/.test(p));
    if (firstAsk >= 0 && firstAsk < pieces.length - 1) pieces.length = firstAsk + 1;
    let text = pieces.join('\n\n');
    if (text && text === s.lastText) text = s.lang === 'te' ? 'Meeku em telusukovalo cheppandi Doctor, leda recruiter tho call cheyyala?' : 'Is there anything specific you would like to know, Doctor, or shall a recruiter call you?';
    s.lastText = text;
    s.last = pieces[0] ? pieces[0].replace(/\?[^?]*$/, '').slice(0, 300) : s.last;
    await save(s);
    text = await translate(model, text, s.lang);
    return { ctx, calls, reply: text, written: true, trusted: [] };
  };
  const silent = async () => { await save(s); return { ctx, calls, reply: '', silent: true }; };
  const go = (step, lead) => { s.step = step; if (lead) say(lead); say(stepOf(step) ? stepOf(step)[1] : Q[step]); return finish(); };
  const complete = () => {
    s.step = 'done';
    const pending = /later/.test(String(s.answers.cv || ''));
    say(pending ? ID('Sure, share it when convenient. I have noted your details for our recruiter.', 'Sare Doctor, veelainappudu share cheyandi. Mee details recruiter kosam note chesanu.') : ID('Thank you, Doctor. I have noted your details for our recruiter.', 'Thank you Doctor. Mee details recruiter kosam note chesanu.'));
    tell(pending ? 'INT - Interested Doctor, CV Pending' : 'INT - Interested Doctor (profile collected)');
    return finish();
  };
  const next = (lead) => {
    const k = STEPS.map((x) => x[0]).find((key) => !s.answers[key]);
    if (!k) return complete();
    return go(k, lead);
  };
  const showDetails = () => {
    const d = detailsText(f);
    if (f.onPaper) { say(ID('TeamLink handles only positions where the doctor really works, on roll or on contract. Our recruiter will confirm the terms of this opening.', 'TeamLink doctor nijanga duty chese posts matrame handle chestundi (on roll leda contract). Ee opening terms recruiter confirm chestaru.')); tell('HUMAN_REVIEW - the JD of this opening says "on paper"'); }
    if (d) say(ID(d, d)); else say(ID('I do not have the full details of this opening confirmed yet, Doctor; our recruiter will share them.', 'Ee opening full details inka confirm kaledu Doctor, recruiter share chestaru.'));
    return go('offer');
  };
  const interested = () => {
    s.flags = [...new Set([...s.flags, 'INTERESTED'])];
    if (!s.answers.why && GIVES_REASON.test(t)) s.answers.why = t.slice(0, 160);
    if (s.answers.why) return next(ID('Thank you, Doctor. I have noted that.', 'Thank you Doctor, note chesanu.'));
    return go('why', ID('Thank you, Doctor.', 'Thank you Doctor.'));
  };
  const declined = () => {
    const why = t.replace(/^\s*(no+|nope|not interested)\b[\s,.!-]*/i, '').trim();
    s.flags = [...new Set([...s.flags.filter((x) => x !== 'INTERESTED'), 'NOT_INTERESTED'])];
    if (why.split(/\s+/).length >= 3 && !/^(thanks?|thank you|sorry)\b/i.test(why)) { s.answers.niwhy = why.slice(0, 160); tell(`NI - Not interested: ${why.slice(0, 80)}`); return go('referral', ID('Understood, thank you.', 'Ardham ayyindi, thank you.')); }
    tell('NI - Not interested');
    return go('niwhy');
  };
  const resume = () => { const q = stepOf(s.step) ? stepOf(s.step)[1] : Q[s.step]; say(q); };

  // the language: asked for, or written in
  if (PLEASE_TELUGU.test(t)) { s.lang = 'te'; say(ID('', 'Sare Doctor, ikapai Telugu lo matladutanu.')); }
  else if (PLEASE_HINDI.test(t)) { s.lang = 'hi'; say(ID('Sure Doctor, we will continue in Hindi.', 'Sure Doctor, we will continue in Hindi.')); }
  else if (PLEASE_ENGLISH.test(t)) { s.lang = 'en'; say(ID('Sure, Doctor, we will continue in English.', 'Sure, Doctor, we will continue in English.')); }
  else if (!s.lang) s.lang = TELUGU.test(t) ? 'te' : HINDI.test(t) ? 'hi' : 'en';
  else if (s.lang === 'en' && TELUGU.test(t) && t.length > 12) s.lang = 'te';
  // only a request for a language: the pending question is asked again in it
  if (out.length && t.length < 45) { if (s.step && s.step !== 'later') resume(); else if (!s.step) say(Q.intent); return finish(); }

  if (s.step === 'closed') return silent();

  // ---- the rules that come before everything ----
  if (STOPWORDS.test(t)) {
    s.step = 'closed'; s.flags.push('OPTED_OUT');
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say(ID('Certainly, Doctor. We respect your request. You will not get further messages from us.', 'Sare Doctor, mee request ni gouravistamu. Ikapai messages pampamu.'));
    tell('OPTED_OUT - Do Not Contact');
    return finish();
  }
  if (WRONG.test(t) && (t.length < 40 || !s.step)) {
    s.step = 'closed'; s.flags.push('WRONG_NUMBER');
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say(ID('I am sorry for the trouble, and I will not message this number again.', 'Ibbandiki kshaminchandi, ee number ki malli message cheyamu.'));
    tell('WRONG_NUMBER - collected nothing, suppressed');
    return finish();
  }
  if (THIRD.test(t) && !s.step) {
    say(ID('Thank you. I can only discuss this with the doctor. When would be a good time to reach the doctor?', 'Thank you. Doctor garitho matrame matladagalanu. Doctor garini eppudu contact cheyyali?'));
    s.step = 'later';
    tell('THIRD_PARTY - nothing shared');
    return finish();
  }
  if (IDNUM.test(t)) { say(ID('Please do not share ID or bank numbers here, Doctor.', 'ID leda bank numbers ikkada pampakandi Doctor.')); if (s.step) resume(); return finish(); }
  if (NAME_ONLY.test(t)) { say(ID('TeamLink handles only positions where the doctor really works, on roll or on contract.', 'TeamLink doctor nijanga duty chese posts matrame handle chestundi, on roll leda contract.')); if (s.step) resume(); return finish(); }
  // "2 years in ward" is their experience, not that they are busy now
  if (BUSY.test(t) && !QUESTION.test(t) && !/\b(years?|yrs?|experience|exp)\b/i.test(t) && !(/\bworking\b/i.test(t) && !/\bbusy\b/i.test(t))) {
    s.flags.push('CONTACT_LATER'); s.step = 'later';
    say(ID('No problem, Doctor. What time should we message you again?', 'Parledu Doctor. Malli eppudu message cheyyali?'));
    tell('FU - Contact later');
    return finish();
  }
  if (s.step === 'later') {
    s.answers.later = t.slice(0, 80); s.step = 'done';
    say(ID('Noted, Doctor. We will message you then.', 'Note chesanu Doctor, appudu message chestamu.'));
    tell(`FU - Contact later: ${t.slice(0, 60)}`);
    return finish();
  }

  // ---- DOCTORS: Claude writes the reply from the founder's sample chats (omniwa/doctorClaude.js, 31 Dec 2026). The fixed chat below answers when it cannot ----
  const DC = require('./doctorClaude'); // eslint-disable-line global-require
  if (claude && DC.isDoctorTalk({ promo: s.promo, title: f.title || '', input: t, campaign: !!(conv && conv.campaignId), before: !!s.claude })) {
    const isFile = /^\s*\[(document|image|photo|file|pdf)[^\]]*\]|\.(pdf|docx?)\b/i.test(t);
    if (isFile) s.answers.cv = `sent: ${t.slice(0, 60)}`;
    const past = typeof history === 'function' ? await history().catch(() => []) : history || [];
    const w = await DC.write(t, { model: claude, history: past, facts: f, promo: s.promo, answers: s.answers });
    if (w) {
      for (const [k, v] of Object.entries(w.details)) s.answers[k] = v;
      s.claude = 1;
      if (w.status === 'do_not_contact') {
        s.step = 'closed'; s.flags.push('OPTED_OUT');
        if (typeof optOut === 'function') await optOut(t).catch(() => {});
      }
      if (w.status === 'interested') s.flags = [...new Set([...s.flags.filter((x) => x !== 'NOT_INTERESTED'), 'INTERESTED'])];
      if (w.status === 'not_interested') s.flags = [...new Set([...s.flags.filter((x) => x !== 'INTERESTED'), 'NOT_INTERESTED'])];
      // the recruiter is told when something changes, not at every message
      if (w.tag && (w.status !== s.told || w.status === 'needs_team')) { s.told = w.status; tell(w.tag); } else if (isFile) tell('CV received');
      if (s.answers.retain && /^no\b/i.test(s.answers.retain)) ctx.notInterested = true;
      s.lastText = w.reply;
      await save(s);
      return { ctx, calls, reply: w.reply, written: true, trusted: [] };
    }
    // a talk Claude was holding is not greeted again by the fixed chat
    if (s.claude) { say(NC); tell(`FU - Doctor wrote: "${t.slice(0, 120)}"`); return finish(); }
  }

  // ---- a CV or a photo of one: said to be received only when it arrived ----
  if (/^\s*\[(document|image|photo|file|pdf)[^\]]*\]|\.(pdf|docx?)\b/i.test(t)) {
    s.answers.cv = `sent: ${t.slice(0, 60)}`;
    say(ID('Thank you, Doctor, I can see the file you shared.', 'Thank you Doctor, meeru pampina file andindi.'));
    tell('CV received');
    if (stepOf(s.step)) return next();
    return finish();
  }
  if (/^\s*\[(audio|voice)[^\]]*\]/i.test(t)) {
    say(ID('I could not hear that voice note clearly, Doctor. Could you send it again or type the message?', 'Aa voice note sarigga vinipinchaledu Doctor. Malli pampagalara, leda type cheyagalara?'));
    return finish();
  }

  // ---- a hospital or doctor who is hiring (section 5): the essentials, then the team ----
  if (!['h1', 'h2', 'h3'].includes(s.step) && HIRING.test(t)) { s.answers.hiring = t.slice(0, 160); s.flags.push('HIRING'); tell('HIRING - requirement from this number'); return go('h1', ID('Thank you, I have noted that.', 'Thank you, note chesanu.')); }
  if (['h1', 'h2', 'h3'].includes(s.step) && !/\?\s*$/.test(t)) {
    s.answers.hiring = `${s.answers.hiring || ''} / ${t}`.slice(0, 500);
    tell('HIRING - requirement from this number');
    if (s.step === 'h1') return go('h2');
    if (s.step === 'h2') return go('h3');
    s.step = 'done'; say(ID('Thank you. I have noted the requirement for our recruitment team.', 'Thank you. Requirement maa recruitment team kosam note chesanu.')); return finish();
  }

  readAnswers(t, s);

  // ---- their questions: answered first, then the flow resumes. A salary or location question is not interest ----
  const hits = [];
  for (const q of I) if (q.re.test(t)) hits.push(q);
  hits.sort((a, b) => t.search(a.re) - t.search(b.re));
  const SUPPRESS = { negotiable: ['salaryq', 'fixed'], othersalary: ['salaryq', 'fixed'], hospital: ['role'], fee: ['salaryq', 'fixed'], human: ['who'], genuine: ['who', 'fee'], neverapplied: ['who'], source: ['who'], delete: ['mydata'], elig: ['faculty', 'process'], pgresident: ['elig'], age: ['elig'], mbbsprof: ['elig', 'faculty'], regexpired: ['elig'], abroad: ['elig'], selected: ['process'], resched: ['process'], cannotattend: ['process'], joinlater: ['process'], joined: ['process'], status: ['process'], voicenote: ['docs'] };
  const hidden = new Set(hits.flatMap((h) => SUPPRESS[h.id] || []));
  const pickable = hits.filter((h) => !hidden.has(h.id)).filter((h) => !(h.id === 'fixed' && hits.some((x) => x.id === 'salaryq' && !/\b(fixed|variable|in[- ]?hand|incentive|increment|bonus|advance|date|tax|tds)\b/i.test(t))));
  const asking = QUESTION.test(t) || /\b(is there|are there|do you|can i|will i|any)\b/i.test(t);
  const answeringStep = s.step && (stepOf(s.step) || ['why', 'niwhy', 'referral', 'retain', 'when', 'future', 'avail', 'resched', 'rw'].includes(s.step)) && !asking;
  const queued = s.queue.length && !asking ? s.queue.shift() : null;
  const ALWAYS = ['clinical', 'legal', 'inject', 'distress', 'fraud', 'nmc', 'abuse', 'human', 'delete', 'neverapplied', 'exclude', 'newnumber', 'othermed', 'overseas', 'repeat', 'bot', 'who', 'otherstate', 'regexpired', 'abroad', 'namediff', 'pgresident', 'age', 'mbbsprof', 'voicenote', 'joined', 'joinlater'];
  const ordered = queued ? [I.find((q) => q.id === queued)].filter(Boolean) : (asking || !answeringStep ? pickable : pickable.filter((h) => ALWAYS.includes(h.id)));
  if (ordered.length) {
    const first = ordered[0];
    for (const h of ordered.slice(1)) if (!s.queue.includes(h.id) && !queued) s.queue.push(h.id);
    const ans = first.answer(v, s, owner);
    if (ans) say(ans); else { say(NC); tell(`QUESTION - not in the approved record: "${t.slice(0, 120)}"`); }
    if (first.tag) tell(first.tag);
    if (!s.step && /^(salaryq|city|role|duties|exp|address|hospital|accom|hours)$/.test(first.id)) s.step = 'details';
    if (s.queue.length) say(ID('I will answer your other question next, Doctor.', 'Mee inko question ki next answer istanu Doctor.'));
    else if (s.step && s.step !== 'done' && !['retain', 'resched', 'rw'].includes(s.step) ? true : ['retain', 'resched', 'rw'].includes(s.step)) resume();
    return finish();
  }

  // ---- the flow ----
  const no = NO.test(t);
  const yes = !no && (YES.test(t) || (/\b(yes|sure|please|interested)\b/i.test(t) && !/\bnot\b/i.test(t) && t.length < 80));
  const ambig = AMBIG.test(t);
  const greet = /^\s*(hi+|hello+|hey+|hai|namaste|namaskaram|good\s+(morning|afternoon|evening))\b[\p{L}\s.!,]*$/iu.test(t) && t.split(/\s+/).length <= 6 && !yes && !no;
  if (s.step && s.step !== 'done' && greet) { say(ID('Hello Doctor!', 'Hello Doctor!')); resume(); return finish(); }
  // "?" or "." alone: the pending question again
  if (s.step && s.step !== 'done' && !/[\p{L}\p{N}]/u.test(t) && !/👍/u.test(t)) { resume(); return finish(); }

  if (!s.step && availKind) {
    if (yes) return go('avail', ID('Thank you, Doctor.', 'Thank you Doctor.'));
    if (!no) { say(ID('Thank you, Doctor. Shall I help you share your interview availability?', 'Thank you Doctor. Interview availability share cheyyadam lo sahayam cheyyala?')); return finish(); }
  }
  if (!s.step) {
    if (/\bnot (interested|looking)\b/i.test(t) || (no && promoted)) return NOT_NOW.test(t) ? go('when', ID('No problem, Doctor.', 'Parledu Doctor.')) : declined();
    if (NOT_NOW.test(t)) return go('when', ID('No problem, Doctor.', 'Parledu Doctor.'));
    if (ENQUIRY.test(t)) return go('enquiry');
    if (WORKING.test(t)) return go('open');
    if (MAYBE.test(t)) return go('maybe');
    if (DETAILS.test(t) && promoted) return showDetails();
    if (yes && promoted) return interested();
    const hello = ID(`Hello Doctor! ${owner ? `This is ${owner} from` : 'This is'} TeamLink Consultants${promoted ? about : ''}.`, `Hello Doctor! Nenu ${owner ? `${owner}, ` : ''}TeamLink Consultants nunchi${promoted ? (role ? `, ${role} opening${city ? ` (${city})` : ''} gurinchi` : ', doctor opening gurinchi') : ''}.`);
    return go('intent', hello);
  }
  if (s.step === 'intent') {
    if (ENQUIRY.test(t)) return go('enquiry');
    if (FUTURE.test(t) || MAYBE.test(t)) return go('future');
    if (NOT_NOW.test(t)) return go('when');
    if (no) return declined();
    if (yes || /\b(looking|now|job|change|need|want)\b|ippude|chustunna/i.test(t)) return promoted ? showDetails() : go('role', ID('Happy to help, Doctor.', 'Tappakunda Doctor.'));
    say(Q.intent); return finish();
  }
  if (s.step === 'role') { s.answers.preferred = t.slice(0, 80); s.flags.push(`ROLE: ${t.slice(0, 60)}`); tell('FU - Doctor looking for a job'); return next(ID('Thank you, I have noted that.', 'Thank you, note chesanu.')); }
  if (s.step === 'future') { s.answers.when = t.slice(0, 160); tell(`MAYBE - future: ${t.slice(0, 80)}`); return go('retain', ID('Noted, thank you.', 'Note chesanu, thank you.')); }
  if (s.step === 'when') { s.answers.when = t.slice(0, 160); tell(`NOT_NOW: ${t.slice(0, 80)}`); return go('retain', ID('Noted, Doctor.', 'Note chesanu Doctor.')); }
  if (s.step === 'open') {
    if (NOT_NOW.test(t) || no) return go('when', ID('No problem, Doctor.', 'Parledu Doctor.'));
    if (yes || DETAILS.test(t)) return showDetails();
    say(Q.open); return finish();
  }
  if (s.step === 'enquiry') {
    if (no) return go('retain', ID('No problem, Doctor.', 'Parledu Doctor.'));
    if (/\binterested\b/i.test(t) && !/\bnot\b/i.test(t)) return interested();
    if (DETAILS.test(t) || yes) { const d = detailsText(f); if (d && !f.onPaper) { say(ID(d, d)); return finish(); } return showDetails(); }
    say(ID('Sure, Doctor. Please take your time, and ask me if you have any doubts.', 'Alage Doctor. Mee time teesukondi, doubts unte adagandi.')); tell('JUST_ENQUIRING'); return finish();
  }
  if (s.step === 'maybe') {
    if (yes || DETAILS.test(t)) return showDetails();
    s.step = 'done'; tell('MAYBE'); say(ID('No problem, Doctor. Take your time.', 'Parledu Doctor, mee time teesukondi.')); return finish();
  }
  if (s.step === 'details' || s.step === 'offer') {
    if (NOT_NOW.test(t)) return go('when', ID('No problem, Doctor.', 'Parledu Doctor.'));
    if (MAYBE.test(t)) return s.step === 'offer' ? go('maybe') : showDetails();
    if (no || /\bnot (interested|looking)\b/i.test(t)) return declined();
    if (/\binterested\b/i.test(t)) return interested();
    if (s.step === 'details' && (yes || ambig || DETAILS.test(t))) return showDetails();
    if (s.step === 'offer' && yes) return interested();
    if (s.step === 'offer' && DETAILS.test(t)) return showDetails();
    say(s.step === 'offer' ? Q.offer : Q.details); return finish();
  }
  if (s.step === 'why') {
    if (no || /\bnot interested\b/i.test(t)) return declined();
    s.answers.why = NOREASON.test(t) ? 'Declined to Share' : (ambig || (yes && t.split(/\s+/).length <= 2)) ? 'Not Provided' : t.slice(0, 160);
    return next(ID('Thank you, I have noted that.', 'Thank you, note chesanu.'));
  }
  if (s.step === 'niwhy') {
    s.answers.niwhy = NOREASON.test(t) ? 'Declined to Share' : (ambig || yes) ? 'Not Provided' : t.slice(0, 160);
    tell(`NI - Not interested: ${t.slice(0, 80)}`);
    return go('referral', NOREASON.test(t) ? ID('That is completely fine.', 'Parledu, ibbandi ledu.') : ID('Understood, thank you.', 'Ardham ayyindi, thank you.'));
  }
  if (s.step === 'referral') { s.answers.referral = t.slice(0, 160); if (!no) tell(`REFERRAL: ${t.slice(0, 80)}`); return go('retain', ID('Thank you.', 'Thank you.')); }
  if (s.step === 'retain') {
    s.answers.retain = yes ? 'Yes' : no ? 'No' : t.slice(0, 80);
    s.step = 'done';
    if (no) { ctx.notInterested = true; say(ID('Understood, Doctor. Thank you for your time.', 'Sare Doctor. Mee time ki thanks.')); tell('RETENTION: No'); return finish(); }
    say(ID('Thank you, Doctor. I have noted your permission.', 'Thank you Doctor. Mee permission note chesanu.')); tell(`RETENTION: ${s.answers.retain}`); return finish();
  }
  if (s.step === 'avail') {
    s.answers.availability = t.slice(0, 160); s.step = 'done';
    say(ID(`Noted, Doctor. I have recorded "${t.slice(0, 80)}" as your preferred slot. It is not confirmed until the employer confirms it.`, `Note chesanu Doctor. "${t.slice(0, 80)}" ni mee preferred slot ga record chesanu. Employer confirm chese varaku fix kaadu.`));
    tell(`INT - Interview availability: ${t.slice(0, 80)}`);
    return finish();
  }
  if (s.step === 'resched') {
    s.answers.reschedule = t.slice(0, 120); s.step = 'done';
    say(ID(`Noted. I have noted "${t.slice(0, 60)}" for our recruiter to check with the employer.`, `"${t.slice(0, 60)}" ni note chesanu, employer tho recruiter check chestaru.`));
    tell(`FU - Interview reschedule requested: ${t.slice(0, 60)}`);
    return finish();
  }
  if (s.step === 'rw') {
    if (/withdraw|cancel|drop/i.test(t)) { s.step = 'done'; say(ID('Understood, Doctor. I have noted your withdrawal.', 'Ardham ayyindi Doctor. Mee withdrawal note chesanu.')); tell('WITHDRAWN - Doctor withdrew from the interview'); return finish(); }
    return go('resched');
  }
  if (stepOf(s.step)) {
    if (/\bnot (interested|looking)\b/i.test(t)) return declined();
    if (s.step === 'cv') { s.answers.cv = /\blater|tarvata|after|tonight|tomorrow\b/i.test(t) || yes || ambig ? 'will send later' : no ? 'not shared' : t.slice(0, 80); return next(); }
    if (ambig || ((yes || no) && t.split(/\s+/).length <= 3)) { resume(); return finish(); }
    if (!answersStep(s.step, t)) {
      say(ID('Noted, Doctor. I have passed your message to our recruiter.', 'Sare Doctor, mee message recruiter ki pampanu.'));
      tell(`FU - Doctor wrote: "${t.slice(0, 120)}"`);
      return finish();
    }
    if (s.step === 'name') {
      const clean = t.replace(/^(my name is|i am|i'm|this is|name[:\-]?|dr\.?|doctor)\s+/i, '').replace(/[^\p{L}\s.'-]/gu, '').trim();
      if (!clean || clean.split(/\s+/).length > 6 || DEGREE.test(clean)) { resume(); return finish(); }
      s.answers.name = clean;
      return next(ID(`Thank you, Dr. ${clean.replace(/^dr\.?\s*/i, '')}.`, `Thank you Dr. ${clean.replace(/^dr\.?\s*/i, '')}.`));
    }
    if (!s.answers[s.step]) s.answers[s.step] = t.slice(0, 160);
    if (s.step === 'reg' && /\b(expired|lapsed|not valid|renewal pending)\b/i.test(t)) { s.flags.push('HUMAN_REVIEW: registration expired'); tell('HUMAN_REVIEW - Registration expired'); }
    // not eligible: the exact mismatch is said (section 8): the job asks a PG degree and they hold only MBBS
    if (s.step === 'qual' && f.qualification && /\b(md|ms|dnb|dm|mch)\b/i.test(f.qualification) && !/mbbs/i.test(f.qualification) && /\bmbbs\b/i.test(t) && !/\b(md|ms|dnb|dm|mch)\b/i.test(t)) {
      s.flags.push('NOT_ELIGIBLE: qualification'); tell('NOT_ELIGIBLE - qualification');
      return go('retain', ID(`This role asks for ${f.qualification}, so MBBS alone does not meet it.`, `Ee role ki ${f.qualification} kavali, MBBS matrame saripodu.`));
    }
    return next();
  }
  // done: anything else is a note for the recruiter
  if (ambig) return silent();
  say(ID('Thank you, Doctor. I have noted this for our recruiter.', 'Thank you Doctor. Idi recruiter kosam note chesanu.'));
  tell(`FU - Doctor wrote after the chat: "${t.slice(0, 80)}"`);
  return finish();
}

module.exports = { reply, handles, allowed, isDoctorNumber, facts, STEPS, YES, NO, AMBIG };

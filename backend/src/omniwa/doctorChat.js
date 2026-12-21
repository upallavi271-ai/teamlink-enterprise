// The MEDICAL department's WhatsApp number (founder 2026-12-21, "TeamLink Doctor Recruitment Chat Agent" spec v1.4): a doctor is met like a person, not a questionnaire.
// Order: greeting + identity, reason + good time, full name, friendly word, permission, the job in small pieces, explicit interest, permission to screen, then the questions
// one at a time. Every doctor question is answered first (from the job record, else "the recruitment team will confirm", logged for the recruiter), then the flow resumes.
// One message at a time, one or two short sentences, at most one question. "ok", "hmm", a thumbs-up and silence are never interest. Never invents salary, bond, beds,
// accommodation, interview slots or selection; never gives clinical or legal advice; never answers for a third party. Education / HR / Manufacturing numbers never come here.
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
    if (!(await (deps.isNumber || isDoctorNumber)(conv.numberId))) return true;
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const row = await prisma.appSetting.findUnique({ where: { key: TEST_KEY } });
    const list = JSON.parse((row && row.value) || '[]');
    return !list.length || list.some((p) => String(conv.e164 || '').endsWith(String(p)));
  } catch (e) { log(`test list not read: ${e.message}`); return false; }
}
const handles = (conv, deps = {}) => (deps.isNumber || isDoctorNumber)(conv.numberId).catch(() => false);

// ---------- reading what they wrote ----------
const YES = /^\s*(yes+|yeah|yep|yup|ya|sure|please|pls|go ahead|go on|of course|definitely|interested|i am interested|i'?m interested|avunu|avnu|aavunu|haan|haa|han|ji|sare|cheppandi|chepandi|bataiye|batao|zaroor)\b/i;
const NO = /^\s*(no+|nope|nah|not now|not interested|not really|nahi|nahin|vaddu|kaadu|kadu|ledu)\b/i;
const AMBIG = /^\s*(ok+|okay|k|kk|hmm+|hm+|mm+|fine|alright|oh|accha|acha|theek|thik|👍\S*|🙏\S*|👌\S*)\s*[.!]*\s*$/i;
const GREET = /^\s*(hi+|hello+|hey+|hai|namaste|namaskaram|good (morning|afternoon|evening)|dr\.?\s*\w*\s*here)\b[\s.!,]*$/i;
const BUSY = /\b(busy|in (op|ot|surgery|ward|rounds|opd|clinic)|not free|call (me )?(later|tomorrow|back)|message (me )?later|later please|free kaadu|busy ga)\b/i;
const WRONG = /\bwrong (number|person)\b|not (me|the person|dr\.?\b)|nenu kaadu|galat number/i;
const THIRD = /\b(clerk|assistant|pa to|secretary|staff|his (pa|assistant)|her (pa|assistant)|on behalf of|i will pass it on)\b/i;
const STOPWORDS = /^\s*(stop|stop it|please stop)\W*$|\b(stop (messag|calling|sending|all)|do not (message|contact|call)|don'?t (message|contact|call) me|never message|remove my number|unsubscribe|opt ?out|enough messages?)\b/i;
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

// ---------- the questions, in the order of the document (section 5) ----------
const STEPS = [
  ['qual', ID('What is your highest qualification, your specialty, college and passing year?', 'Mee highest qualification, specialty, college, passing year cheppandi Doctor?')],
  ['reg', ID('Which medical council are you registered with (state council or NMC), and what is the registration number and validity?', 'Meeru e medical council lo registered (State council leda NMC)? Registration number, validity cheppandi.')],
  ['status', ID('What is your current status and designation: working, resident, serving notice or available?', 'Mee current status, designation enti: working, resident, notice period leda available?')],
  ['exp', ID('How many years of total experience do you have, and how many after your PG?', 'Mee total experience entha, PG tarvata entha years?')],
  ['hospital', ID('Which hospital or college are you working at, or worked at last?', 'Ippudu (leda last) e hospital / college lo chesaru?')],
  ['roletype', ID('Do you prefer a clinical role, a teaching role or both?', 'Clinical, teaching leda renduno e role kavali?')],
  ['location', ID('Which cities would you prefer to work in?', 'Meeku e cities lo pani cheyyalani undi?')],
  ['duty', ID('What duty pattern do you prefer: full-time, part-time, visiting or on-call?', 'Duty pattern ela kavali: full-time, part-time, visiting leda on-call?')],
  ['salary', ID('What monthly salary do you expect? Sharing your current salary is optional.', 'Meeru expect chese monthly salary entha? Current salary cheppadam optional.')],
  ['notice', ID('What is your notice period, and when can you join at the earliest?', 'Mee notice period entha, earliest ga eppudu join avvagalaru?')],
  ['accom', ID('Do you need accommodation, yes or no?', 'Meeku accommodation kavala, avunu leda ledu?')],
  ['cv', ID('Please send your CV here, or tell me if you will send it later.', 'Mee CV ikkade pampandi, leda tarvata pampistara cheppandi.')],
];
const stepOf = (k) => STEPS.find((x) => x[0] === k);
const SUMMARY = ['qual', 'reg', 'status', 'exp', 'hospital', 'roletype', 'location', 'duty', 'salary', 'notice', 'accom', 'cv'];

// the opening and the job explanation
const Q = {
  identity: (by) => ID(`Hello Doctor! This is ${by ? `${by} from ` : ''}TeamLink Consultants. Am I speaking with the right person?`, `Hello Doctor! Nenu ${by ? `${by}, ` : ''}TeamLink Consultants nunchi. Meetho matladutunnana?`),
  reason: (role, city, by) => ID(`Thank you! I am ${by ? `${by} from ` : ''}TeamLink Consultants, contacting you about the ${role} position${city ? ` in ${city}` : ''}. Is this a good time to chat?`,
    `Thank you! Nenu ${by ? `${by}, ` : ''}TeamLink Consultants nunchi, ${role} position${city ? ` (${city})` : ''} gurinchi contact chesthunnanu. Ippudu matladataniki time undaa?`),
  name: ID('May I know your full name, please?', 'Mee full name cheppandi (medical registration lo unnattu).'),
  howare: (n) => ID(`Nice to connect with you, Doctor ${n}. How are you today?`, `Parichayam ayyinanduku santosham Doctor ${n}. Ela unnaru?`),
  permission: ID('Would you like to hear a little about this opportunity?', 'Ee opportunity gurinchi koncham cheppana?'),
  interest: ID('Does this opportunity sound relevant to your career interests?', 'Idi mee career ki relevant ga anipisthunda?'),
  screenok: ID('Great! May I ask a few questions about your background to check the match?', 'Super! Match chudataniki mee background gurinchi konni questions adagacha?'),
};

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
const sentences = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).slice(0, n).join(' ');
const salaryOf = (v) => (v && String(v.salary || '').trim() ? `${String(v.salary).trim()}${v.salaryType ? ` (${String(v.salaryType).trim()})` : ''}` : null);
const dutiesOf = (v) => sentences((v && (v.jobDescription || v.description)) || '', 2);

// the job told in small pieces (section 4.1, stage 6): one part, then wait
const PARTS = ['duties', 'salary', 'qualification'];
function partText(k, v) {
  if (k === 'duties') {
    const d = dutiesOf(v);
    return d ? ID(`The duties: ${d} Shall I tell you about the salary?`, `Duties: ${d} Salary gurinchi cheppana?`) : ID('The duties are not confirmed with me, Doctor; our recruitment team will confirm them. Shall I tell you about the salary?', 'Duties naa daggara confirm ledu Doctor, maa team confirm chestundi. Salary gurinchi cheppana?');
  }
  if (k === 'salary') {
    const s = salaryOf(v);
    return s ? ID(`The approved salary for this role is ${s}. Shall I tell you the qualification and experience needed?`, `Ee role ki approved salary ${s}. Kavalsina qualification, experience cheppana?`) : ID('The salary is not confirmed with me, Doctor; our recruitment team will confirm it. Shall I tell you the qualification and experience needed?', 'Salary naa daggara confirm ledu Doctor, maa team confirm chestundi. Kavalsina qualification, experience cheppana?');
  }
  const x = v && String(v.experience || '').trim();
  const sk = v && String(v.skills || '').trim();
  const bits = [sk ? `qualification / skills: ${sk}` : null, x ? `experience: ${x} years` : null].filter(Boolean);
  return bits.length ? ID(`For this role, ${bits.join('; ')}. The duty pattern and benefits will be confirmed by our team.`, `Ee role ki ${bits.join('; ')}. Duty pattern, benefits maa team confirm chestundi.`) : ID('The qualification and experience are not confirmed with me; our recruitment team will confirm them.', 'Qualification, experience naa daggara confirm ledu, maa team confirm chestundi.');
}

// ---------- reading answers from a message (several at once) ----------
const DEGREE = /\b(mbbs|md|ms|dnb|dm|mch|drnb|bds|mds|pg diploma|diploma|m\.?sc|phd|bams|bhms)\b/i;
const SPECIALTY = /\b(general medicine|medicine|general surgery|surgery|anatomy|physiology|biochemistry|pathology|microbiology|pharmacology|forensic|community medicine|psm|paediatrics|pediatrics|obstetrics|gynaecology|gynecology|obg|orthopaedics|orthopedics|ortho|radiology|anaesthesia|anesthesia|ophthalmology|ent|dermatology|psychiatry|cardiology|neurology|nephrology|gastro\w*|urology|oncology|emergency medicine|critical care|icu|casualty|pulmonology|chest|tb)\b/i;
const CITIES = /\b(hyderabad|warangal|karimnagar|khammam|nizamabad|vijayawada|visakhapatnam|vizag|guntur|tirupati|nellore|kurnool|bengaluru|bangalore|mysuru|mysore|mangalore|chennai|coimbatore|madurai|kochi|trivandrum|thiruvananthapuram|mumbai|pune|nagpur|nashik|delhi|noida|gurugram|gurgaon|lucknow|kolkata|bhopal|indore|jaipur|ahmedabad|surat|patna|ranchi|bhubaneswar|raipur|chandigarh)\b/i;
const YEARS = /\b(\d{1,2}(?:\.\d)?)\s*\+?\s*(years?|yrs?|saal|samvatsaralu)\b/i;
function readAnswers(t, s) {
  const a = s.answers;
  const d = String(t).match(DEGREE);
  const sp = String(t).match(SPECIALTY);
  if (!a.qual && d && sp) a.qual = String(t).slice(0, 120);
  const y = String(t).match(YEARS);
  if (!a.exp && y && /\b(experience|exp|worked|working|years|yrs)\b/i.test(t) && !/\bnotice\b/i.test(t)) a.exp = `${y[1]} years`;
  const c = String(t).match(CITIES);
  if (!a.location && c && /\b(in|at|near|prefer|location|city|around|work)\b|^\s*\w+\s*$|,/i.test(t)) a.location = c[0];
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
Ik('hospital', /\b(which (hospital|college|institute)|name of the (hospital|college)|hospital name|employer name|which place)\b/i, () => ID('The hospital name is shared once you confirm interest and consent, Doctor.', 'Hospital peru mee interest, consent confirm chesaka cheptamu Doctor.'));
Ik('address', /\b(exact address|full address|where exactly|location of the (hospital|college))\b/i, (v) => (v && v.location ? ID(`The location is ${v.location}, Doctor. The recruiter will share exact directions before the interview.`, `Location ${v.location} Doctor. Interview mundu recruiter exact directions istaru.`) : null));
Ik('role', /\b(what('s| is) the (role|job|position|designation|post)|which (role|post|position)|role (enti|kya)|job (enti|kya)|tell me about (the )?(role|job))\b/i, (v) => (v && v.title ? ID(`It is a ${v.title} role${v.location ? ` in ${v.location}` : ''}, Doctor.`, `Idi ${v.title} role${v.location ? ` (${v.location})` : ''} Doctor.`) : null));
Ik('duties', /\b(duties|responsibilit\w+|what (will|would) i (do|be doing)|work (details|profile))\b/i, (v) => { const d = dutiesOf(v); return d ? ID(`${d}`, `${d}`) : null; });
Ik('city', /\b(where is the job|job location|location|which (city|place|location)|job ekkada|kahan hai)\b/i, (v) => (v && v.location ? ID(`The job is in ${v.location}, Doctor.`, `Ee job ${v.location} lo undi Doctor.`) : null));
Ik('salaryq', /\b(salary|pay|package|ctc|remuneration|stipend|jeetham|jeetam|kitni milegi|entha istaru|how much (will|do) (i|you) (get|pay))\b/i, (v) => { const s = salaryOf(v); return s ? ID(`The approved salary for this role is ${s}.`, `Ee role ki approved salary ${s}.`) : null; });
Ik('negotiable', /\b(negotiable|negotiate|can (it|you) (be )?(increase|raise|more)|more salary)\b/i, (v) => { const s = salaryOf(v); return s ? ID(`The approved salary is ${s}, and I have noted your request for the recruiter. I cannot promise any change.`, `Approved salary ${s}, mee request recruiter ki note chesanu. Marpu promise cheyyalenu.`) : ID('I have noted your request for the recruiter, Doctor. I cannot promise any change.', 'Mee request recruiter ki note chesanu Doctor. Marpu promise cheyyalenu.'); }, 'FU - Salary request noted for the recruiter');
Ik('exp', /\b(experience (required|needed)|how many years|minimum experience)\b/i, (v) => (v && String(v.experience || '').trim() ? ID(`The experience required is ${String(v.experience).trim()} years.`, `Kavalsina experience ${String(v.experience).trim()} years.`) : null));
Ik('fixed', /\b(fixed|variable|in[- ]?hand|take[- ]?home|incentive|per[- ]patient|per[- ]procedure|share|increment|hike|joining bonus|advance|payment date|salary date|tax|tds)\b/i, nc);
Ik('benefits', /\b(pf|esi|insurance|provident|gratuity|bonus|benefits?|leave|weekly off|holiday)\b/i, nc);
Ik('hours', /\b(duty (hours|timings?|pattern)|how many hours|shifts?|night (duty|duties|shift)|on[- ]?calls?|working hours|timings?)\b/i, nc);
Ik('terms', /\b(bond|notice (period )?buy ?out|buy ?out|probation|contract (period|length)|permanent or contract|private practice|biometric|attendance|daily presence|present daily)\b/i, nc);
Ik('facilities', /\b(beds?|icu|ot\b|cath lab|equipment|facilities|team size|department size|reporting|report to|faculty strength|nabh|accreditation)\b/i, nc);
Ik('fulltime', /\b(full[- ]?time|part[- ]?time|visiting|permanent|contract)\b[^.?]*\?/i, nc);
Ik('accom', /\b(accommodation|hostel|quarters|stay|food|mess|family|relocat\w+|travel|city (is|how)|local language)\b/i, nc);
Ik('elig', /\b(eligib\w+|will (my|the) (dnb|diploma|degree|qualification)|counted|age limit|foreign (degree|qualification|mbbs)|registered in another state|another state|awaiting registration|pg resident|retired)\b/i, () => ID('Our recruiter will confirm eligibility against the current rules and the employer\'s needs, Doctor. I have noted your question.', 'Eligibility ni recruiter current rules, employer avasaralatho check chesi confirm chestaru Doctor. Mee question note chesanu.'), 'HUMAN_REVIEW - Eligibility question');
Ik('faculty', /\b(faculty|nmc (rules|norms)|publications?|assistant professor|associate professor|professor|tutor|senior resident|teaching (experience|designation))\b[^.?]*\?/i, nc);
Ik('process', /\b(how (to|do i) apply|application status|status of my|interview (date|mode|time|panel|slot)|when (is|will) (the )?interview|result|offer letter|joining date|background check|selected|selection|apply (to|for) (more|several|other))\b/i, nc);
Ik('docs', /\b(documents?|what (should|do) i (send|bring)|relieving|experience letters?|certificates?|originals?)\b/i, () => ID('Please send only your CV for now, Doctor. Do not send OTPs, bank details or original documents; the recruiter will tell you the document list.', 'Ippudu mee CV matrame pampandi Doctor. OTP, bank details, originals pampakandi; documents list recruiter cheptaru.'));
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

async function reply(conv, input, { state = {}, save = async () => {}, model = null, vacancy, optOut } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const calls = [];
  const s = { lang: null, step: null, answers: {}, flags: [], queue: [], parts: 0, confirm: 0, ...state, answers: { ...(state.answers || {}) }, flags: [...(state.flags || [])], queue: [...(state.queue || [])] };
  const t = String(input || '').trim();
  const v = await vacancyOf(conv, { vacancy });
  const out = [];
  const say = (x) => { if (x) out.push(s.lang === 'te' ? x.te : x.en); };
  const tell = (tag) => { ctx.handoff = [tag, ...s.flags.filter((f) => f !== tag), summary(s), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const owner = String((conv && conv.ownerName) || '').replace(/\s+/g, ' ').trim().slice(0, 60); // the person whose login ran the campaign (founder 2026-12-21: never "assistant", the name)
  const role = (v && v.title) || 'doctor';
  const city = v && v.location;
  const name = () => String(s.answers.name || '').trim();
  const finish = async () => {
    const pieces = out.filter(Boolean);
    // one question per message: an answer that already asks something is not followed by the re-asked question
    const firstAsk = pieces.findIndex((p) => /\?/.test(p));
    if (firstAsk >= 0 && firstAsk < pieces.length - 1) pieces.length = firstAsk + 1;
    let text = pieces.join('\n\n');
    s.last = pieces[0] ? pieces[0].replace(/\?[^?]*$/, '').slice(0, 300) : s.last;
    await save(s);
    text = await translate(model, text, s.lang);
    return { ctx, calls, reply: text, written: true, trusted: [] };
  };
  const silent = async () => { await save(s); return { ctx, calls, reply: '', silent: true }; };

  // the language: asked for, or written in
  if (PLEASE_TELUGU.test(t)) { s.lang = 'te'; say(ID('', 'Sare Doctor, ikapai Telugu lo matladutanu.')); }
  else if (PLEASE_HINDI.test(t)) { s.lang = 'hi'; say(ID('Sure Doctor, we will continue in Hindi.', 'Sure Doctor, we will continue in Hindi.')); }
  else if (PLEASE_ENGLISH.test(t)) { s.lang = 'en'; say(ID('Sure, Doctor, we will continue in English.', 'Sure, Doctor, we will continue in English.')); }
  else if (!s.lang) s.lang = TELUGU.test(t) ? 'te' : HINDI.test(t) ? 'hi' : 'en';
  else if (s.lang === 'en' && TELUGU.test(t) && t.length > 12) s.lang = 'te';
  const switched = out.length > 0;
  // only a request for a language: the state is kept and the pending question is asked again in it
  if (switched && t.length < 45) { if (s.step && s.step !== 'later') resume(s, say, v); else if (!s.step) say(Q.identity(owner)); return finish(); }

  // a closed chat stays quiet (wrong person, stopped)
  if (s.step === 'closed') return silent();

  // ---- the rules that come before everything ----
  if (STOPWORDS.test(t)) {
    s.step = 'closed'; s.flags.push('OPTED_OUT');
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say(ID('Understood, Doctor. I will not send you any more messages.', 'Sare Doctor. Ikapai messages pampamu.'));
    tell('OPTED_OUT - Doctor asked to stop');
    return finish();
  }
  if (WRONG.test(t) && (t.length < 40 || !s.step || s.step === 'identity' || s.step === 'reason')) {
    s.step = 'closed'; s.flags.push('WRONG_NUMBER');
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say(ID('I am sorry for the trouble, and I will not message this number again.', 'Ibbandiki kshaminchandi, ee number ki malli message cheyamu.'));
    tell('WRONG_NUMBER - collected nothing, suppressed');
    return finish();
  }
  if (THIRD.test(t) && !s.step) {
    say(ID('Thank you. I can only discuss this with the doctor. When would be a good time to reach the doctor?', 'Thank you. Doctor garitho matrame matladagalanu. Doctor garini eppudu contact cheyyali?'));
    s.step = 'identity';
    tell('THIRD_PARTY - nothing shared');
    return finish();
  }
  if (BUSY.test(t) && !QUESTION.test(t)) {
    s.flags.push('CONTACT_LATER');
    say(ID('No problem, Doctor. What time should we message you again?', 'Parledu Doctor. Malli eppudu message cheyyali?'));
    s.step = 'later';
    tell('FU - Contact later');
    return finish();
  }
  if (s.step === 'later') {
    s.answers.later = t.slice(0, 80);
    say(ID('Noted, Doctor. We will message you then.', 'Note chesanu Doctor, appudu message chestamu.'));
    s.step = 'permission_wait';
    tell(`FU - Contact later: ${t.slice(0, 60)}`);
    return finish();
  }

  // ---- a CV or a photo of one ----
  if (/^\s*\[(document|image|photo|file|pdf)[^\]]*\]|\.(pdf|docx?)\b/i.test(t)) {
    s.answers.cv = `sent: ${t.slice(0, 60)}`;
    say(ID('Thank you, Doctor, I have received your CV. Our recruiter will review it.', 'Thank you Doctor, mee CV andindi. Recruiter review chestaru.'));
    if (s.step === 'cv') { s.step = 'done'; tell('INT - Interested Doctor (CV received)'); }
    return finish();
  }
  if (/^\s*\[(audio|voice)[^\]]*\]/i.test(t)) {
    say(ID('Thank you, Doctor. Could you please type the key detail, or shall a recruiter call you?', 'Thank you Doctor. Mukhyamaina vivaram type cheyandi, leda recruiter call cheyyala?'));
    return finish();
  }

  readAnswers(t, s);

  // ---- the doctor's questions: answered first, then the flow resumes ----
  const hits = [];
  for (const q of I) if (q.re.test(t)) hits.push(q);
  hits.sort((a, b) => t.search(a.re) - t.search(b.re)); // in the order the doctor asked
  const SUPPRESS = { negotiable: ['salaryq', 'fixed'], othersalary: ['salaryq', 'fixed'], hospital: ['role'], fee: ['salaryq', 'fixed'], human: ['who'], genuine: ['who', 'fee'], neverapplied: ['who'], source: ['who'], delete: ['mydata'], elig: ['faculty'] };
  const hidden = new Set(hits.flatMap((h) => SUPPRESS[h.id] || []));
  const pickable = hits.filter((h) => !hidden.has(h.id)).filter((h) => !(h.id === 'fixed' && hits.some((x) => x.id === 'salaryq' && !/\b(fixed|variable|in[- ]?hand|incentive|increment|bonus|advance|date|tax|tds)\b/i.test(t))));
  // the answer to a screening question can mention a city or years: not a question unless it asks
  const asking = QUESTION.test(t) || /\b(is there|are there|do you|can i|will i|any)\b/i.test(t);
  const answeringStep = s.step && (stepOf(s.step) || ['reject', 'alerts', 'name'].includes(s.step)) && !asking;
  const queued = s.queue.length && !asking ? s.queue.shift() : null;
  const ordered = queued ? [I.find((q) => q.id === queued)].filter(Boolean) : (asking || !answeringStep ? pickable : pickable.filter((h) => ['clinical', 'legal', 'inject', 'distress', 'fraud', 'nmc', 'abuse', 'human', 'delete', 'neverapplied', 'exclude', 'newnumber', 'othermed', 'overseas', 'repeat', 'bot', 'who'].includes(h.id)));
  if (ordered.length && !(switched && ordered.length === 0)) {
    const first = ordered[0];
    for (const h of ordered.slice(1)) if (!s.queue.includes(h.id) && !queued) s.queue.push(h.id);
    const ans = first.answer(v, s, owner);
    if (s.step === 'job' && ans) { if (first.id === 'duties') s.parts = Math.max(s.parts, 1); if (first.id === 'salaryq') s.parts = Math.max(s.parts, 2); }
    if (ans) say(ans); else { say(NC); tell(`QUESTION - not in the approved record: "${t.slice(0, 120)}"`); }
    if (first.tag) tell(first.tag);
    if (first.id === 'neverapplied' || first.id === 'source') { /* the doctor decides next */ }
    if (s.queue.length) say(ID('I will answer your other question next, Doctor.', 'Mee inko question ki next answer istanu Doctor.'));
    else if (/^(inject|clinical|legal|othersalary)$/.test(first.id) || s.step) {
      // resume the flow from the right place
      resume(s, say, v);
    }
    return finish();
  }

  // ---- the flow ----
  const yes = YES.test(t) || /\b(yes|sure|please|go ahead|interested)\b/i.test(t) && !NO.test(t) && t.length < 60;
  const no = NO.test(t) && !yes;
  const ambig = AMBIG.test(t);
  const CONFIRMS = { chat: ['is this a good time to chat', 'ippudu matladataniki time undaa'], share: ['shall I share the role details with you', 'role details cheppana'], next: ['would you like me to share the next detail', 'next detail cheppana'], interest: ['are you interested in this role', 'meeku ee role meeda interest undaa'], ask: ['may I ask a few questions about your background', 'mee background gurinchi konni questions adagacha'] };
  const confirmAsk = (k) => { s.confirm += 1; say(ID(`Just to confirm, Doctor, ${CONFIRMS[k][0]}?`, `Confirm cheskovadaniki Doctor, ${CONFIRMS[k][1]}?`)); return finish(); };

  if (!s.step) {
    if (GREET.test(t) || ambig || !t) { s.step = 'identity'; say(Q.identity(owner)); return finish(); }
    if (yes) { s.step = 'name'; say(ID(`Thank you! ${owner ? `This is ${owner} from TeamLink Consultants. ` : ''}May I know your full name as on your medical registration?`, `Thank you! ${owner ? `Nenu ${owner}, TeamLink Consultants nunchi. ` : ''}Medical registration lo unnattu mee full name cheppandi.`)); return finish(); }
    s.step = 'identity'; say(Q.identity(owner)); return finish();
  }
  if (s.step === 'identity') {
    if (no) { s.step = 'closed'; say(ID('I am sorry for the trouble, and I will not message this number again.', 'Ibbandiki kshaminchandi, malli message cheyamu.')); tell('WRONG_NUMBER'); return finish(); }
    s.step = 'reason'; say(Q.reason(role, city, owner)); return finish();
  }
  if (s.step === 'reason') {
    if (no) { s.step = 'later'; say(ID('No problem, Doctor. What time should we message you again?', 'Parledu Doctor. Malli eppudu message cheyyali?')); tell('FU - Contact later'); return finish(); }
    if (ambig) return confirmAsk('chat');
    s.step = 'name'; say(Q.name); return finish();
  }
  if (s.step === 'name') {
    const clean = t.replace(/^(my name is|i am|i'm|this is|name[:\-]?|dr\.?|doctor)\s+/i, '').replace(/[^\p{L}\s.'-]/gu, '').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (!clean || words.length > 6 || NO.test(t)) { say(Q.name); return finish(); }
    if (words.length < 2) { s.answers.namePartial = clean; say(ID('Thank you, Doctor. Could you share your full name as on your medical registration?', 'Thank you Doctor. Medical registration lo unnattu full name cheppandi.')); return finish(); }
    s.answers.name = clean; s.step = 'howare'; say(Q.howare(clean)); return finish();
  }
  if (s.step === 'howare') {
    s.step = 'permission';
    if (asking) say(ID(`It is the ${role} role${city ? ` in ${city}` : ''}, Doctor.`, `Idi ${role} role${city ? ` (${city})` : ''} Doctor.`));
    say(Q.permission); return finish();
  }
  if ((s.step === 'permission' || s.step === 'job') && /\binterested\b/i.test(t) && !/\bnot\b/i.test(t) && !asking) { s.step = 'interest'; }
  if (s.step === 'permission') {
    if (no) { s.step = 'reject'; say(ID('Thank you for your time, Doctor. May I ask the reason, so that we send only suitable roles?', 'Mee time ki thanks Doctor. Reason cheppagalara, suitable roles matrame pampistamu?')); return finish(); }
    if (ambig || !yes) return confirmAsk('share');
    s.step = 'job'; say(ID(`This is the ${role} role${city ? ` in ${city}` : ''}. Would you like to know the duties?`, `Idi ${role} role${city ? ` (${city})` : ''}. Duties cheppana?`)); return finish();
  }
  if (s.step === 'job') {
    if (no) { s.step = 'interest'; say(Q.interest); return finish(); }
    if (ambig || !yes) return confirmAsk('next');
    const k = PARTS[s.parts] || 'qualification';
    say(partText(k, v)); s.parts += 1;
    if (s.parts >= PARTS.length) { s.step = 'interest'; say(Q.interest); }
    return finish();
  }
  if (s.step === 'interest') {
    if (no) { s.step = 'reject'; say(ID('Thank you for your time, Doctor. May I ask the reason, so that we send only suitable roles?', 'Mee time ki thanks Doctor. Reason cheppagalara, suitable roles matrame pampistamu?')); return finish(); }
    if (ambig || !yes) return confirmAsk('interest');
    s.flags.push('INTERESTED'); s.step = 'screenok'; say(Q.screenok); return finish();
  }
  if (s.step === 'screenok') {
    if (no) { s.step = 'done'; say(ID('No problem, Doctor. Our recruiter will get in touch with you.', 'Parledu Doctor. Recruiter contact chestaru.')); tell('INT - Interested Doctor (screening declined)'); return finish(); }
    if (ambig || !yes) return confirmAsk('ask');
    return nextQuestion(s, say, tell, finish);
  }
  if (s.step === 'reject') {
    s.answers.reason = t.slice(0, 120);
    s.flags.push(`NOT_INTERESTED: ${t.slice(0, 60)}`);
    s.step = 'alerts';
    const r = REASONS.find(([re]) => re.test(t));
    say(r ? r[1] : ID('Noted, Doctor. May I keep your profile for future suitable roles?', 'Note chesanu Doctor. Future suitable roles kosam mee profile unchavacha?'));
    tell(`NI - Not interested: ${t.slice(0, 80)}`);
    return finish();
  }
  if (s.step === 'alerts') {
    if (yes) { say(ID('Thank you, Doctor. I will send only suitable roles.', 'Thank you Doctor. Suitable roles matrame pampistanu.')); tell('FUTURE_DATABASE - alerts consent given'); }
    else { say(ID('Understood, Doctor. Thank you for your time.', 'Sare Doctor. Mee time ki thanks.')); ctx.notInterested = true; }
    s.step = 'done'; return finish();
  }
  if (stepOf(s.step)) {
    // a screening answer: kept, and the next unanswered question is asked
    if ((ambig || ((YES.test(t) || NO.test(t)) && t.split(/\s+/).length <= 3)) && !['cv', 'accom'].includes(s.step)) { say(stepOf(s.step)[1]); return finish(); }
    if (s.step === 'accom') s.answers.accom = NO.test(t) ? 'No' : YES.test(t) ? 'Yes' : t.slice(0, 80);
    if (s.step === 'qual' && !s.answers.qual) s.answers.qual = t.slice(0, 160);
    else if (s.step === 'cv') { s.answers.cv = /\blater|tarvata|after\b/i.test(t) ? 'will send later' : t.slice(0, 80); }
    else if (!s.answers[s.step]) s.answers[s.step] = t.slice(0, 160);
    if (s.step === 'accom' && !s.answers.accom) s.answers.accom = t.slice(0, 80);
    if (s.step === 'reg' && /\b(expired|lapsed|not valid|renewal pending)\b/i.test(t)) { s.flags.push('HUMAN_REVIEW: registration expired'); tell('HUMAN_REVIEW - Registration expired'); }
    if (s.step === 'qual' && /\b(foreign|russia|ukraine|china|philippines|kyrgyz|georgia|fmge|neet)\b/i.test(t)) s.flags.push('HUMAN_REVIEW: foreign qualification');
    return nextQuestion(s, say, tell, finish);
  }
  // done: anything else is a short note for the recruiter
  if (ambig) return silent();
  say(ID('Thank you, Doctor. I have noted this for our recruiter, who will follow up with you.', 'Thank you Doctor. Idi recruiter ki note chesanu, vallu follow up chestaru.'));
  tell(`FU - Doctor wrote after screening: "${t.slice(0, 80)}"`);
  return finish();
}

// the "reason" answers of section 7: each asks the one follow-up that fits
const REASONS = [
  [/\b(salary|pay|package|low|jeetham)\b/i, ID('Thank you, Doctor. I have noted your expectation for the recruiter. May I know the amount you expect?', 'Thank you Doctor. Mee expectation recruiter ki note chesanu. Entha expect chestunnaru?')],
  [/\b(location|far|distance|city|relocat\w+|family|ekkada)\b/i, ID('Understood, Doctor. Which cities would you prefer?', 'Ardham ayyindi Doctor. Meeku e cities lo kavali?')],
  [/\b(duty|hours|night|on-?call|shift)\b/i, ID('Noted, Doctor. What duty pattern would suit you?', 'Note chesanu Doctor. Meeku e duty pattern suit avutundi?')],
  [/\b(designation|junior|senior|post|position)\b/i, ID('Noted, Doctor. Which designation are you looking for?', 'Note chesanu Doctor. Meeku e designation kavali?')],
  [/\b(accommodation|stay|hostel)\b/i, ID('Understood, Doctor. Shall I share roles with accommodation if I find any?', 'Ardham ayyindi Doctor. Accommodation unna roles dorikithe cheppana?')],
  [/\b(bond)\b/i, ID('Understood, Doctor. Would you like me to look for roles without a bond?', 'Ardham ayyindi Doctor. Bond lekunda unna roles chudala?')],
  [/\b(already (joined|placed)|joined (another|a new)|got (a )?job)\b/i, ID('Congratulations, Doctor! May I keep you in our database for future roles?', 'Congratulations Doctor! Future roles kosam mee profile unchavacha?')],
  [/\b(neet|pg (preparation|exam)|studies|studying|exam)\b/i, ID('All the best, Doctor! May I send you suitable roles after your exams?', 'All the best Doctor! Exams tarvata suitable roles pampacha?')],
];

function nextQuestion(s, say, tell, finish) {
  const k = STEPS.map((x) => x[0]).find((key) => !s.answers[key]);
  if (!k) {
    s.step = 'done';
    say(ID('Thank you, Doctor, that is all I need. Our recruiter will review your profile and update you on the next step.', 'Thank you Doctor, antha chalu. Recruiter mee profile review chesi next step cheptaru.'));
    tell('INT - Interested Doctor (screening complete)');
    return finish();
  }
  s.step = k; say(stepOf(k)[1]);
  return finish();
}

// after an answer to a doctor's question: the pending question of the flow again
function resume(s, say, v) {
  const sk = stepOf(s.step);
  if (sk) say(sk[1]);
  else if (s.step === 'permission') say(Q.permission);
  else if (s.step === 'interest') say(Q.interest);
  else if (s.step === 'screenok') say(Q.screenok);
  else if (s.step === 'name') say(Q.name);
  else if (s.step === 'job') {
    const next = PARTS[s.parts];
    if (next === 'duties') say(ID('Would you like to know the duties?', 'Duties cheppana?'));
    else if (next === 'salary') say(ID('Shall I tell you about the salary?', 'Salary gurinchi cheppana?'));
    else if (next) say(ID('Shall I tell you the qualification and experience needed?', 'Kavalsina qualification, experience cheppana?'));
    else say(Q.interest);
  }
  else if (s.step === 'reason') say(ID('Is this a good time to chat?', 'Ippudu matladataniki time undaa?'));
}

module.exports = { reply, handles, allowed, isDoctorNumber, STEPS, YES, NO, AMBIG };

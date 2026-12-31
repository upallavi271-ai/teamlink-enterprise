// The BDE department's WhatsApp number (founder 2026-12-22, "TeamLink AI Business Development Chatbot - 360 degree client conversation scenarios"): the chatbot behaves like a
// professional Business Development Executive for CLIENTS (employers). Only a number whose department is BDE comes here; Education / Medical / Manufacturing / HR numbers never do.
// Flow (founder's "AI Client Calling & Recruitment Chatbot Script", revised, 2026-12-26): department -> school / college / hospital / clinic -> organization name -> kind of
// requirement -> positions (confirmed back) -> vacancies and joining -> consultancy terms (acceptable? if not, their proposal) -> replacement period -> qualification,
// experience, location, salary, skills -> summary "Is everything correct?" -> handover to the human BDE.
// One short message, one question, English. Never invents anything; never approves a discount, refund, special charge or a replacement beyond one month (those go to the human BDE);
// never discusses why a candidate failed; never says a profile, proposal, invoice or meeting has been sent or fixed. A job-seeker who writes here is noted for the recruitment team.
'use strict';

const log = (m) => console.log(`[omni-wa] bde: ${m}`); // eslint-disable-line no-console

const TEST_KEY = 'omni.wa.bdeTestPhones';
async function isBdeNumber(numberId) {
  if (!numberId) return false;
  try {
    const rows = (await require('../utils/waNumbers').accessOf(numberId)) || []; // eslint-disable-line global-require
    const depts = rows.filter((a) => a.kind === 'DEPARTMENT').map((a) => String(a.refId).trim().toLowerCase());
    return depts.includes('bde') && !depts.some((d) => ['education', 'medical', 'manufacturing', 'hr'].includes(d));
  } catch (e) { log(`number not read: ${e.message}`); return false; }
}
/** While the founder tries the bot: phones listed in omni.wa.bdeTestPhones only; no list = everybody. Other numbers: always true. */
async function allowed(conv, deps = {}) {
  try {
    if (conv.sentNumberId) return true; // sent here by its promotion (promoRoute.js): the limit is that of the number they write to
    if (!(await (deps.isNumber || isBdeNumber)(conv.numberId))) return true;
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const row = await prisma.appSetting.findUnique({ where: { key: TEST_KEY } });
    const list = JSON.parse((row && row.value) || '[]');
    return !list.length || list.some((p) => String(conv.e164 || '').endsWith(String(p)));
  } catch (e) { log(`test list not read: ${e.message}`); return false; }
}
const handles = (conv, deps = {}) => (deps.isNumber || isBdeNumber)(conv.numberId).catch(() => false);

// ---------- reading what they wrote ----------
const YES = /^\s*(yes+|yeah|yep|yup|yea|ya+|sure|please|ok yes|of course|definitely|we do|i do|haan|haa|ha+|avunu|avnu|correct|right|yes we do|yes we have)\b/i;
const NO = /^\s*(no+|nope|nah|not now|not really|nahi|nahin|we don'?t|we do not|no requirement|vaddu|ledu)\b/i;
const AMBIG = /^\s*(ok+|okay|k|kk|hmm+|hm+|fine|alright|accha|acha|thanks?|thank you|👍\S*|🙏\S*|👌\S*)\s*[.!]*\s*$/i;
// spelling slips count too ("good mornig", "good morningf", 2026-12-28)
const GREET = /^\s*(h+i+|hello+|helo|hlo|hey+|hai+|namaste|namaskaram|gm|good\s*(mor\w*|mrng|mng|after\w*|aftr\w*|eve\w*|evng|night))(?![a-z])[\p{L}\s.!,]*$/iu;
const STOPWORDS = /^\s*(stop|stop it|please stop)\W*$|\b(stop (messag|calling|sending|all)|do not (message|contact|call)|don'?t (message|contact|call) me|never message|remove my number|unsubscribe|opt ?out)\b/i;
const WRONG = /\bwrong (number|person)\b/i;
const QUESTION = /\?|^\s*(what|which|who|where|when|why|how|is|are|do|does|can|could|will|would|any)\b/i;

const DEPTS = {
  Education: /\b(college|university|school|faculty|professors?|lecturers?|hods?|principal|dean|teachers?|academic|education|institute|campus|semester)\b/i,
  Medical: /\b(hospital|clinic|doctors?|nurses?|nursing|medical|radiolog\w+|specialists?|icu|healthcare|health care|lab technicians?|ot technicians?|surgeons?|physicians?)\b/i,
  Manufacturing: /\b(factory|manufactur\w*|production|plant|machine|operators?|cnc|iti|fitters?|welders?|quality|maintenance|supervisors?|shifts?|workers?|assembly|unit|industrial)\b/i,
};
const deptOf = (t) => {
  const s = String(t || '');
  if (/\bmedical college\b/i.test(s)) return 'Medical';
  const hits = Object.entries(DEPTS).filter(([, re]) => re.test(s)).map(([d]) => d);
  return hits.length === 1 ? hits[0] : (/\b(education)\b/i.test(s) ? 'Education' : /\b(medical)\b/i.test(s) ? 'Medical' : /\b(manufacturing)\b/i.test(s) ? 'Manufacturing' : (hits[0] || null));
};
const CANDIDATE = /\b(looking for (a )?(job|work)|need (a )?job|want (a )?job|any (job|vacanc\w+|openings?)\b|job (vacanc\w+|openings?)\b|my (resume|cv)\b|send (my )?(resume|cv)|apply(ing)? for (the )?(job|post)|jobs? kavali|udyogam)\b/i;

const FEE = 'Our standard consultancy fee is 8.33% of the selected candidate\'s annual CTC, plus applicable 18% GST. We also provide one month of free replacement, subject to the terms and conditions of the signed service agreement.';
const ORG_Q = {
  Education: 'May I know the name of your school, college or university?',
  Medical: 'May I know the name of your hospital, clinic or medical college?',
  Manufacturing: 'May I know your company name?',
};
const posAsk = (key, p) => {
  if (key === 'vacancies') return `How many vacancies do you currently have for ${p}?`;
  if (key === 'qual') return `What qualification is required for ${p}?`;
  if (key === 'exp') return `What minimum experience is required for ${p}?`;
  return `What is the salary range for ${p}?`;
};
const TERMS = 'Our standard consultancy charges are 8.33% of the selected candidate\'s annual CTC, plus 18% GST. We provide one-month free replacement as per the signed agreement. Are these charges and terms acceptable to you?';
const TERMS_AGAIN = 'Apart from the replacement period, are the consultancy charges acceptable to you?';
const PROPOSE = 'May I know what consultancy fee or percentage you would be comfortable with? I can record your proposed terms and request our Business Development team to discuss them with you.';
const CONTACT = 'Would you like our team to contact you to discuss and negotiate the consultancy charges?';
const STD = 'Our standard charges are 8.33% plus applicable GST. For any special commercial discussion, I can connect you with our business development team.';
const SHARE = 'Certainly. I will share your proposed charges with our Business Development team. Any revised fee or discount will be subject to management approval and confirmation by TeamLink. I will not confirm an unapproved rate.';
const REPL_Q = 'Our standard replacement period is one month. Do you require a longer replacement period?';
const MONTHS_Q = 'May I confirm how many months of replacement you are requesting?';
const REPL_NOTED = 'Thank you for clarifying. I will note your requested replacement period and refer it to our Business Development team for review. Any extension beyond one month is subject to management approval and written confirmation in the agreement.';
// the script's own lines before the details and before the read-back (founder's document, sections 7)
const DETAILS_INTRO = 'Thank you for considering TeamLink Consultants. I will collect a few details so our recruitment team can understand your requirement.';
const UNDERSTOOD = 'Thank you for sharing these details. I have understood your requirement. Our recruitment team can review the details and coordinate the next steps with you.';
const URGENT = 'Absolutely. We understand the importance of urgent requirements. Our recruitment team can prioritize sourcing and screening relevant profiles based on your expectations.';
const SUPPORT = {
  Education: 'Thank you. We support educational institutions with recruitment for teaching and non-teaching positions.',
  Medical: 'Thank you. We support healthcare institutions with recruitment for medical, faculty and non-medical positions.',
  Manufacturing: 'Thank you. We support manufacturing companies with recruitment for various technical, non-technical and management positions.',
};
const TYPE_Q = {
  Education: 'May I know whether you are representing a school, engineering college, degree college or university?',
  Medical: 'May I know whether you are representing a medical college, hospital or clinic?',
};
const TYPES = {
  Education: /\b(school|engineering college|degree college|junior college|polytechnic|university|college|institute|institution)\b/i,
  Medical: /\b(medical college|nursing college|hospital|clinic|nursing home|diagnostic cent(re|er))\b/i,
};
const KIND_Q = 'May I know what kind of recruitment requirement you currently have: technical, non-technical, teaching, medical or administrative?';
// "we need faculty members" names a kind of person, not a position
const GENERIC = /^\s*(?:(?:we\s+)?(?:are\s+)?(?:looking for|need|require|want|hiring)\s+)?(?:(?:some|more|good|a few)\s+)?(?:(?:technical|non[- ]?technical|teaching|non[- ]?teaching|medical|non[- ]?medical|administrative|admin|faculty|staff)\b\s*(?:and\s+|or\s+|,\s*|\/\s*|&\s*)?)*(?:faculty|staff|candidates?|members?|people|employees|manpower|positions?|posts?|roles?)?\s*[.!]*\s*$/i;
const ACCEPT = /\b(acceptable|accepted|accept|agreed?|fine|ok(ay)?|proceed|no problem|go ahead)\b/i;
const DECLINE = /\b(not acceptable|not accept\w*|cannot accept|can'?t accept|not ok(ay)?|not fine|don'?t agree|not agree\w*|negot\w*|negoc\w*|reduce|discount|less|lower)\b/i;
// the recruiter whose login ran the promotion, by name (founder 2026-12-28: never "AI assistant"); a team or system login is not a name
const personName = (v) => { const n = String(v || '').replace(/\(.*?\)/g, '').trim(); return !n || /\b(developer|admin|team|system|ai|assistant|chatbot|bot|teamlink)\b/i.test(n) ? '' : n.slice(0, 40); };
const intro = (name) => (name ? `This is ${name} from TeamLink Consultants.` : 'This is TeamLink Consultants.');
const greeting = (name, at = Date.now()) => {
  const h = new Date(at + 19800000).getUTCHours();
  return `Hello, good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}! ${intro(name)} We help organizations find suitable candidates for their recruitment requirements. May I know which department or industry you are looking for recruitment support in: Education, Medical or Manufacturing?`;
};

// ---------- the client's questions (the guide's scenarios), answered first ----------
const nc = () => 'I do not want to give you incorrect information. I can record your requirement and arrange confirmation from our concerned TeamLink representative.';
const ESCALATE = 'ESCALATION';
const I = [];
const Ik = (id, re, answer, tag) => I.push({ id, re, answer, tag });
Ik('stop', STOPWORDS, () => 'Understood. We respect your preference and will record your request to stop further communication.', 'OPTED_OUT');
Ik('candcomplaint', /\b(candidates?|profiles?|(doctor|faculty|employee|staff) (you sent|sent))\b[^.?]{0,40}\b(not suitable|unsuitable|rejected|failed|absconded|left without|did not join|didn'?t join|mistake|wrong profile|poor|bad|not good)\b|\b(profiles?|candidates?) (are|were) not suitable\b/i, () => 'Thank you for the feedback. I have noted it and will forward it to the concerned BDE.', ESCALATE);
Ik('high', /\b(charges?|fees?|rates?|commission|it)\b[^.?]{0,20}\b(high|costly|expensive|too much)\b|\btoo (high|costly|expensive)\b/i, () => 'I understand your concern. We help you save valuable time by sourcing and screening suitable candidates and coordinating interviews. Our goal is to help you find the right candidate for your organization.');
Ik('discount', /\b(negot\w*|negoc\w*|nego)\b[^.?]{0,40}(\d+\s*%|percent|fee|charges?|commission|rate|price|terms)|\b(till|upto|up to|only|at)\s*\d+(\.\d+)?\s*%|\d+(\.\d+)?\s*%\s*(\+|plus|and)?\s*(\d+\s*%\s*)?gst|how much (will |can |could )?you (will |can |could )?(provide|offer|give|reduce|charge)|\b(reduce|discount|waive|special (rate|price|pricing)|lower (the )?(fee|charges?)|negotiat\w+[^.?]{0,15}(fee|charges?|rate)|bulk[^.?]{0,15}(rate|price|charges?))\b/i, () => STD, ESCALATE);
Ik('cheaper', /\banother (consultancy|agency|firm)[^.?]{0,25}(less|cheaper|lower)\b|\b(charges?|fees?|rates?) (less|lower|cheaper)\b/i, () => 'We understand that commercial terms are important. We would be happy to explain our service process and discuss your expectations with our authorized team.', ESCALATE);
Ik('refund', /\brefund\b/i, () => 'I understand your concern. Refunds are subject to the signed agreement and management approval. I can record your request and arrange a discussion with our authorized representative.', ESCALATE);
Ik('replext', /\b(replacement)\b[^.?]{0,30}\b(\d+|two|three|four|six)\s*months?\b|\b(\d+|two|three|four|six)\s*months?\b[^.?]{0,25}\breplacement\b|\bextended replacement\b/i, () => 'I understand your requirement. Our standard replacement period is one month as per the signed agreement.', ESCALATE);
Ik('replcase', /\b(resign\w*|absconds?|absconded|leaves? without|left without|leaves? the job|quits?)\b/i, () => 'Replacement eligibility will depend on the conditions in the signed agreement. Our team can review the specific situation and explain the applicable process.', ESCALATE);
Ik('replace', /\breplacement\b/i, () => 'Our standard policy includes one month of free replacement, subject to the signed agreement and its conditions.');
Ik('free', /\b(without|no|free of)\b[^.?]{0,20}\b(consultancy )?(charges?|fees?)\b|\bfree (recruitment|service)/i, () => 'Thank you for your expectation. Our recruitment services are subject to agreed commercial terms. I can forward your request to our authorized team for review.', ESCALATE);
Ik('fee', /\b(consultancy|recruitment|service|your|teamlink)\b[^.?]{0,25}\b(fees?|charges?|commission|cost)\b|\bwhat (are|is) (the |your )?(fees?|charges?|commission|cost)\b|\bhow much (do you|will you) charge\b|\b(fee|charges?) (structure|details)\b/i, () => FEE);
Ik('paymentterms', /\b(when|how)\b[^.?]{0,25}\b(pay|payment)\b[^.?]{0,25}\b(fee|consultancy|charges?)\b|\bpayment terms\b/i, () => 'Payment terms will be explained according to the approved commercial agreement. I can arrange clarification from our authorized team.', ESCALATE);
Ik('paid', /\b(received|got|confirm)\b[^.?]{0,20}\b(our )?payment\b|\bpayment (status|received|confirm\w*)\b|\binvoice\b/i, () => 'I will need to check the payment status with our authorized finance team. May I have the invoice reference or payment details?', ESCALATE);
Ik('agreement', /\b(change|revise|modify|amend)\b[^.?]{0,25}\b(agreement|contract|conditions|clauses?)\b/i, () => 'Certainly. Please share the clauses you would like to revise. Our authorized team will review the requested changes before confirming.', ESCALATE);
Ik('agreevalid', /\bagreement\b[^.?]{0,25}\b(valid|validity|period|duration)\b|\bhow long is the agreement\b/i, () => 'Agreement validity depends on the mutually approved terms. Our authorized team can share the applicable conditions.', ESCALATE);
Ik('nda', /\bnda\b|non[- ]disclosure/i, () => 'Certainly. Please share your NDA requirements for review by our authorized team.', ESCALATE);
Ik('exclusive', /\bexclusive(ly)?\b/i, () => 'Thank you for your interest. I can forward your request to our authorized team to discuss the arrangement.', ESCALATE);
Ik('ceo', /\b(ceo|director|owner|md|management|manager)\b[^.?]{0,20}\b(speak|talk|meet|call)\b|\b(speak|talk|meet) (to|with) (your |the )?(ceo|director|owner|management|manager|team lead)\b/i, () => 'Certainly. May I know the purpose of the discussion and your preferred contact time? I can forward the request to the appropriate representative.', ESCALATE);
Ik('badexp', /\b(bad|poor|worst|terrible|disappointed|unhappy|complaint)\b[^.?]{0,30}\b(experience|service|recruitment|consultancy|your)\b|\b(complain\w*)\b/i, () => 'I sincerely understand your concern. May I know what happened so I can record the details and arrange assistance from our Team Lead?', ESCALATE);
Ik('meeting', /\b(meeting|meet you|visit (your|our) office|appointment)\b/i, () => 'Certainly. May I know your preferred date, time and meeting mode? I can pass the request to our team for confirmation.', 'WARM - meeting requested');
Ik('callback', /\b(call me|give me a call|call back|callback|phone me|ring me)\b/i, () => 'Certainly. What time would be convenient for you?', 'WARM - callback requested');
Ik('profile', /\b(company profile|your profile|brochure|presentation)\b/i, () => 'Certainly. May I have your official email address or preferred WhatsApp contact so our team can coordinate the company profile?', 'WARM - company profile asked');
Ik('proposal', /\b(proposal|quotation|quote)\b/i, () => 'Certainly. May I have your official email address and vacancy details so our team can coordinate the proposal?', 'WARM - proposal asked');
Ik('references', /\b(previous|past|existing|other) clients?\b|\breferences?\b|\bclient (list|details)\b/i, () => 'We can share approved company information and references where authorized. I can connect you with our team for further details.', 'WARM - references asked');
Ik('guarantee', /\bguarantee\b/i, () => 'We will work according to your approved recruitment requirements and agreed process. However, final selection and joining depend on candidate suitability and mutual acceptance. We cannot guarantee a placement before the process is completed.');
Ik('otheragency', /\b(already|currently)\b[^.?]{0,45}\b(consultanc\w+|agenc\w+|firm)\b|\b(working|tied up) with (another|other)\b/i, () => 'That is good to know. We would be happy to support any additional, urgent or specialized vacancies whenever required.');
Ik('timeline', /\b(how (much )?(time|long)|timeline|how many days)\b[^.?]{0,30}\b(recruit\w*|hire|hiring|candidates?|take|process)\b/i, () => 'The timeline depends on the positions and requirements. May I know your expected recruitment completion date?');
Ik('process', /\b(how does|how do)\b[^.?]{0,25}\b(process|work|recruit\w*)\b|\brecruitment process\b/i, () => 'We understand your requirements, source suitable profiles, coordinate shortlisting and interviews, and support the recruitment process through joining.');
Ik('coverage', /\b(across india|all over india|pan india|other (cities|states)|which (cities|states)|service (coverage|area))\b|\bprovide[^.?]{0,20}\bacross\b/i, () => 'We can discuss your location-specific requirements. May I know the cities or states where recruitment support is needed?');
Ik('services', /\bwhat (recruitment )?(services?|do you (do|provide|offer))\b|\bwhat (does|do) (teamlink|you)\b/i, () => 'TeamLink supports three recruitment divisions: Education, Medical and Manufacturing. We assist organizations with faculty, healthcare and industrial manpower requirements.');
Ik('provideedu', /\b(do you|can you)\b[^.?]{0,25}\b(faculty|teachers?|professors?|academic)\b/i, () => 'Yes. We support educational institutions with recruitment for Assistant Professors, Associate Professors, Professors, HODs, Principals, Deans and other academic positions.');
Ik('providemed', /\b(do you|can you)\b[^.?]{0,25}\b(doctors?|nurses?|hospital|medical|healthcare)\b/i, () => 'Yes. We support hospitals and healthcare organizations with recruitment of doctors, specialists, nurses, technicians and other healthcare professionals.');
Ik('providemfg', /\b(do you|can you)\b[^.?]{0,25}\b(factory|manufactur\w*|production|workers?|manpower|engineers?)\b/i, () => 'Yes. We support manufacturing organizations with recruitment for production, engineering, quality, maintenance, operations and other positions.');
Ik('whois', /\b(who (is this|are you)|which company|about teamlink|what is teamlink)\b/i, (who) => `${intro(who)} We provide recruitment and manpower consultancy services for Education, Medical and Manufacturing organizations.`);
Ik('bot', /\b(are you|r u)\b[^.?]{0,15}\b(bot|robot|ai|human|real person|machine)\b/i, () => 'I am TeamLink\'s virtual assistant, and a human BDE from our team can take over any time.');
Ik('human', /\b(talk|speak|connect)\b[^.?]{0,20}\b(someone|person|human|executive|bde|representative|team)\b|\bhuman bde\b/i, () => 'Certainly. I have asked our BDE team to contact you, and I will share your details so you need not repeat them.', 'HOT - asked for a BDE');
Ik('payment', /\b(send|share)\b[^.?]{0,15}\b(invoice|agreement|contract)\b/i, () => nc(), ESCALATE);
Ik('novacancy', /\b(no|don'?t have|do not have|not having)\b[^.?]{0,25}\b(requirements?|vacanc\w+|openings?|hiring)\b|\bnot hiring\b/i, () => 'No problem. Would you be comfortable if our team follows up when you have future recruitment requirements?', 'COLD - no requirement now');
Ik('stopfuture', /\b(not interested|no need|no thanks)\b/i, () => 'I understand. May I know if you are currently managing all recruitment internally, or if there is no active requirement at the moment?', 'COLD - not interested now');
Ik('hrteam', /\b(internal|own|in[- ]house)\b[^.?]{0,15}\b(hr|recruitment|talent)\b|\b(we )?(already )?have (an? )?(hr|recruitment) (team|department)\b/i, () => 'That\'s absolutely fine. We can work as an additional recruitment support partner and help your HR team source suitable candidates, especially for urgent or difficult-to-close positions. This can reduce your team\'s recruitment workload.');
Ik('think', /\bthink (about|over) (it|this)\b|\bwe(\'ll| will) (think|get back|let you know)\b/i, () => 'Of course. I understand. Since you already have an active requirement, we would be happy to support you. You can start with the current openings and evaluate our recruitment support. Shall I arrange a follow-up from our team?', 'WARM - will think about it');
Ik('urgentq', /\b(can|could|will) you\b[^.?]{0,30}\b(provide|send|give|share|arrange)\b[^.?]{0,30}\b(candidates?|profiles?|cvs?|resumes?)\b[^.?]{0,20}\b(immediate\w*|urgent\w*|today|tomorrow|now)\b/i, () => 'We will make every effort to prioritize your requirement and share relevant profiles as soon as possible. Candidate availability and selection depend on the market and your interview process.');

// department scenarios: a requirement detail that needs one relevant follow-up question; the answer is kept with the requirement
const SCEN = [
  [/\bph\.?\s?d\b/i, 'Understood. Is Ph.D. mandatory for all positions or only for specific designations?', 'Ph.D'],
  [/\bfreshers?\b/i, 'We can discuss the requirement. Which designations and qualifications are acceptable for fresh candidates?', 'Freshers'],
  [/\b(aicte|ugc)\b/i, 'We can source candidates based on the eligibility criteria shared by your institution. The final qualification and regulatory eligibility verification should be completed by your institution according to applicable norms.', null],
  [/\bsalary\b[^.?]{0,25}\b(negotiable|negotiate)\b|\bnegotiable\b/i, 'Thank you. We can record the salary as negotiable based on experience and expectations. Is there an approximate budget range?', 'Salary negotiable'],
  [/\b(budget (is )?(limited|tight|low)|limited budget)\b/i, 'Understood. May I know your maximum approved budget and the minimum qualifications required?', 'Limited budget'],
  [/\baccommodation\b|\bfood\b/i, 'Thank you for sharing that. Is it available for all selected employees or only for candidates relocating from other locations?', 'Accommodation'],
  [/\b(outside|other) (telangana|states?|cities)\b|\brelocat\w+\b/i, 'Certainly. Are candidates willing to relocate acceptable, and will you provide any relocation assistance?', 'Relocation'],
  [/\b(join|joining)\b[^.?]{0,25}\b(immediate\w*|within \d+ days?|two days)\b|\bimmediate (joining|joiners?)\b|\bimmediately\b/i, 'Understood. Is immediate joining mandatory, or can candidates join within a specified notice period?', 'Immediate joining'],
  [/\b(online|video) interviews?\b/i, 'Certainly. May I know the interview platform, available schedule and number of interview rounds?', 'Online interviews'],
  [/\b(direct|walk[- ]?in|face[- ]to[- ]face|in[- ]person) interviews?\b|\bmust (attend|visit)\b/i, 'Certainly. Please share the interview location, preferred dates and reporting details, and whether any travel assistance is available for outstation candidates.', 'Direct interviews'],
  [/\bdemo (lecture|class|session)s?\b/i, 'Certainly. Is the demo required for all candidates, and how long should each demo session be?', 'Demo lecture'],
  [/\b(feedback|reply)\b[^.?]{0,15}\blater\b/i, 'No problem. May I know when our team can follow up for the feedback?', 'Feedback later'],
  [/\bresearch (publications?|papers?|experience)\b|\bpublications?\b/i, 'Certainly. Is there a minimum number of publications or any specific research requirement?', 'Research'],
  [/\b(naac|nba)\b/i, 'Understood. Is previous accreditation-related experience mandatory, and for which positions?', 'NAAC/NBA'],
  [/\b(visiting|part[- ]time)\b/i, 'Certainly. Which subjects or specializations, schedules and engagement duration are required?', 'Visiting / part-time'],
  [/\b(contract(ual)?|temporary)\b/i, 'Understood. What is the contract duration and expected working schedule?', 'Contract'],
  [/\b(new (college|campus|hospital|factory|unit|branch)|starting a new|opening a new)\b/i, 'Congratulations. May I know the location, departments and total manpower requirement?', 'New unit'],
  [/\b(branches|multiple (locations|hospitals|campuses|units))\b/i, 'Certainly. Please share the branch locations, positions and vacancy count for each.', 'Branches'],
  [/\b(next (academic )?(year|semester)|upcoming)\b/i, 'Certainly. When do you expect the recruitment process and joining to begin?', 'Upcoming'],
  [/\bfemale\b|\bwomen\b|\blady\b/i, 'Understood. May I know the job responsibilities, qualifications and any genuine role-related requirements for this position?', 'Gender preference'],
  [/\b(registration)\b[^.?]{0,30}\b(telangana|state|nmc|council)\b|\b(telangana|state) registration\b/i, 'Understood. Is valid state registration mandatory before joining, or can candidates complete the applicable process before the joining date?', 'Registration'],
  [/\b(duty hours|shifts?|rotational|night duty)\b/i, 'Understood. How many shifts are there, what are the working hours, and are weekly offs provided?', 'Shifts'],
  [/\b(technical|skill) test\b/i, 'Understood. What skills or technical areas will be assessed during the test?', 'Technical test'],
  [/\b(local|nearby) (candidates|only)\b|\bnearby locations?\b/i, 'Certainly. May I know the location and preferred commuting distance?', 'Local candidates'],
  [/\b(introduction|intro) videos?\b|\bcandidate videos?\b/i, 'Understood. Please share the required video format, duration and topics so the recruitment team can coordinate with candidates, subject to their consent.', 'Candidate videos'],
  [/\boffer letters?\b/i, 'Understood. May I know the expected feedback and offer-release process so we can communicate the joining timeline clearly to shortlisted candidates?', 'Offer letters'],
  [/\b(industry|automobile|automotive|pharma|steel|textile)\b[^.?]{0,20}\bexperience\b|\bfrom the (automobile|pharma|steel|textile)\b/i, 'Certainly. Which designations and minimum industry experience are required?', 'Industry experience'],
];

const sentenceCase = (x) => String(x || '').trim().replace(/\s+/g, ' ');
const splitPositions = (t) => sentenceCase(t).replace(/^(we\s+)?(are\s+)?(now\s+)?(hiring|looking for|need|require|want|have vacanc\w+ (in|for))\s+(for\s+)?/i, '').split(/\s*(?:,|;|&|\band\b|\/|\n)\s*/i).map((x) => x.replace(/^(also|the)\s+/i, '').trim()).map((x) => x.replace(/\s+(for|in|at)\s+(our|my|the)\b.*$/i, '').trim()).filter((x) => x.length > 1).slice(0, 4);
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100 };
const numberIn = (t) => { const m = String(t).match(/\b(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred)\b/i); return m ? (NUM[m[1].toLowerCase()] || Number(m[1])) : null; };
const EXP = /(\d+(?:\.\d+)?)\s*(?:[-–]|to)?\s*(\d+)?\s*\+?\s*(?:years?|yrs?)\b/i;
const SAL = /(?:₹|rs\.?|inr)\s*[\d,.]+\s*(?:k|lakhs?|lpa|per month|\/month|pm)?|[\d.]+\s*(?:lpa|lakhs?|k)\b/i;
const QUALRE = /\b(ph\.?\s?d|m\.?\s?tech|b\.?\s?tech|b\.?\s?e|mbbs|md|ms|dnb|gnm|b\.?\s?sc|m\.?\s?sc|diploma|iti|mba|bba|b\.?\s?com|graduate|post ?graduate|pg|ug|12th|10th)\b/i;

function summary(s) {
  return (s.reqs || []).map((r) => {
    const ps = (r.positions || []).map((p) => `${p.name}${p.vacancies ? ` x${p.vacancies}` : ''}${p.qual ? `, ${p.qual}` : ''}${p.exp ? `, ${p.exp}` : ''}${p.salary ? `, ${p.salary}` : ''}`).join('; ');
    const terms = r.proposed ? `PROPOSED FEE: ${r.proposed}` : r.terms === 'ok' ? 'fee accepted' : r.terms === 'nego' ? 'wants to negotiate the fee' : null;
    const repl = r.repl && r.repl !== 'standard' && r.repl !== 'ask' ? `REPLACEMENT ASKED: ${r.repl}` : null;
    return [`${r.dept || '?'}${r.orgType ? ` / ${r.orgType}` : ''}`, r.org, ps, terms, repl, r.location && `loc ${r.location}`, r.joining && `join ${r.joining}`, r.other && `note ${r.other}`, (r.notes || []).length && `notes ${(r.notes || []).join(' / ')}`].filter(Boolean).join(' | ');
  }).join(' || ').slice(0, 700);
}
/** The requirement read back to the client before closing. */
function readBack(r) {
  const many = (r.positions || []).length > 1;
  const each = (key) => (r.positions || []).map((p) => (many ? `${p.name} - ${p[key]}` : p[key])).join('; ');
  return ['Let me quickly confirm your requirement:', `Organization: ${r.org}`, `Department: ${r.dept}`, `Position: ${r.positions.map((p) => p.name).join(', ')}`,
    `Number of Vacancies: ${each('vacancies')}`, `Qualification: ${each('qual')}`, `Experience: ${each('exp')}`, `Location: ${r.location}`, `Salary Range: ${each('salary')}`,
    `Joining: ${r.joining}`, 'Is everything correct?'].join('\n');
}

async function reply(conv, input, { state = {}, save = async () => {}, optOut, sender, claude = null, history = null, promo = null } = {}) {
  const who = personName(sender || (conv && conv.ownerName));
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const s = { step: null, reqs: [], cur: 0, flags: [], follow: null, ...state, reqs: JSON.parse(JSON.stringify(state.reqs || [])), flags: [...(state.flags || [])] };
  const t = String(input || '').trim();
  // a NEWER CAMPAIGN starts its own talk: its "yes" is never the answer to a question left open by an earlier one (founder 2026-12-31)
  const camp = (conv && conv.campaignId) || null;
  if (camp && s.step && s.step !== 'closed' && (s.camp ? s.camp !== camp : !(Date.now() - s.at < 24 * 3600000))) { s.step = null; s.follow = null; s.lastText = null; s.cur = s.reqs.length; s.data = {}; s.claude = 0; }
  if (camp) s.camp = camp;
  const out = [];
  const say = (x) => { if (x) out.push(x); };
  const tell = (tag) => { ctx.handoff = [`BDE - ${tag}`, summary(s), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const R = () => s.reqs[s.cur];
  const finish = async () => {
    const pieces = out.filter(Boolean);
    const firstAsk = pieces.findIndex((p) => /\?/.test(p));
    if (firstAsk >= 0 && firstAsk < pieces.length - 1) pieces.length = firstAsk + 1;
    let text = pieces.join('\n\n');
    if (text && text === s.lastText) { text = 'Is there anything specific you would like to know, or shall our BDE call you?'; }
    s.lastText = text;
    if (text) s.at = Date.now();
    await save(s);
    return { ctx, calls: [], reply: text, written: true, trusted: [] };
  };
  const silent = async () => { await save(s); return { ctx, calls: [], reply: '', silent: true }; };
  const newReq = (dept) => { s.reqs.push({ dept, orgType: null, org: null, kind: null, positions: [], posOk: false, location: null, joining: null, other: null, notes: [], terms: null, repl: null, confirmed: false }); s.cur = s.reqs.length - 1; return R(); };
  const setDept = (r, text) => { r.dept = deptOf(text); const m = TYPES[r.dept] && String(text).match(TYPES[r.dept]); if (m) r.orgType = m[0]; };

  // where the flow is: the question to ask next for the current requirement
  const ask = (step, q) => { s.step = step; return q; };
  const nextQ = () => {
    const r = R();
    if (!r || !r.dept) return ask('dept', 'Which department are you looking for recruitment support in: Education, Medical or Manufacturing?');
    if (TYPE_Q[r.dept] && !r.orgType && !r.org) return ask('orgtype', TYPE_Q[r.dept]);
    if (!r.org) return ask('org', ORG_Q[r.dept] || 'May I know your organization name?');
    // the client brought up the fee or the replacement period: that is settled first
    if (r.terms === 'propose') return ask('propose', PROPOSE);
    if (r.terms === 'contact') return ask('contact', CONTACT);
    if (r.repl === 'ask') return ask('replm', MONTHS_Q);
    if (!r.positions.length) return r.kind ? ask('positions', 'Certainly! Could you please tell me which specific positions you are looking to fill?') : ask('kind', KIND_Q);
    if (!r.posOk) return ask('confirmpos', `Understood. So, you are looking for ${r.positions.map((p) => p.name).join(' and ')}, correct?`);
    for (const [i, p] of r.positions.entries()) if (!p.vacancies) return ask(`p:vacancies:${i}`, posAsk('vacancies', p.name));
    if (!r.joining) return ask('r:joining', 'Are these positions urgent, or do you have a specific joining timeline?');
    if (!r.terms) return ask('terms', r.repl ? TERMS_AGAIN : TERMS);
    if (!r.repl) return ask('repl', REPL_Q);
    for (const [i, p] of r.positions.entries()) for (const key of ['qual', 'exp']) if (!p[key]) {
      const intro = r.intro ? '' : `${DETAILS_INTRO}\n\n`; r.intro = true;
      return ask(`p:${key}:${i}`, `${intro}${posAsk(key, p.name)}`);
    }
    if (!r.location) return ask('r:location', 'Which is the job location?');
    for (const [i, p] of r.positions.entries()) if (!p.salary) return ask(`p:salary:${i}`, posAsk('salary', p.name));
    if (!r.other) return ask('r:other', 'Any mandatory skills or additional requirements?');
    if (!r.confirmed) return ask('confirm', `${UNDERSTOOD}\n\n${readBack(r)}`);
    s.step = 'done';
    return null;
  };
  // the next question, with what has to be said before it in the same message
  const advance = (before) => {
    const q = nextQ();
    say([before, q].filter(Boolean).join('\n\n'));
    if (s.step === 'confirm') tell('WARM lead - requirement collected, waiting for their confirmation');
  };
  const resume = () => { if (s.step !== 'done') advance(); };
  const close = (before) => {
    const r = R(); r.confirmed = true; s.step = 'done';
    say([before, 'Thank you for confirming. We appreciate your time and the opportunity to support your recruitment requirements. Our team will connect with you regarding the next steps. Have a wonderful day!'].filter(Boolean).join(' '));
    tell(`${r.positions.some((p) => p.vacancies && p.salary) ? 'HOT' : 'WARM'} lead - requirement complete`);
  };
  const toFuture = () => { s.step = 'future'; say('No problem. Would you be comfortable if our team follows up when you have future recruitment requirements?'); tell('COLD - no requirement now'); };

  // ---- the rules that come before everything ----
  if (s.step === 'closed') return silent();
  if (STOPWORDS.test(t)) {
    s.step = 'closed'; s.flags.push('OPTED_OUT');
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say('Understood. We respect your preference and will record your request to stop further communication.');
    tell('OPTED_OUT - asked to stop');
    return finish();
  }
  if (WRONG.test(t)) {
    s.step = 'closed';
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    say('I am sorry for the trouble, and I will not message this number again.');
    tell('WRONG_NUMBER');
    return finish();
  }
  if (/^\s*\[(audio|voice)[^\]]*\]/i.test(t)) { say('Could you please type the key detail, or shall our BDE call you?'); return finish(); }
  if (/^\s*\[(document|image|photo|file|pdf)[^\]]*\]|\.(pdf|docx?|xlsx?)\b/i.test(t)) { say('Thank you, I have received it. Our BDE team will review it.'); tell('FU - a file was sent'); return finish(); }

  // Claude writes the reply from the founder's client script (omniwa/bdeClaude.js, 31 Dec 2026). The fixed flow below answers when it cannot
  if (claude) {
    const past = typeof history === 'function' ? await history().catch(() => []) : history || [];
    const sent = String((typeof promo === 'function' ? await promo().catch(() => '') : promo) || '');
    const w = await require('./bdeClaude').write(t, { model: claude, history: past, promo: sent, data: s.data || {} }); // eslint-disable-line global-require
    if (w) {
      s.data = { ...(s.data || {}), ...w.details }; s.claude = 1; s.step = s.step || 'claude'; s.lastText = w.reply; s.at = Date.now();
      if (w.status === 'do_not_contact') { s.step = 'closed'; if (typeof optOut === 'function') await optOut(t).catch(() => {}); }
      if (w.status === 'not_interested') ctx.notInterested = true;
      // the BDE is told when something changes, not at every message
      if (w.tag && (w.status !== s.told || w.status === 'escalate')) { s.told = w.status; ctx.handoff = [`BDE - ${w.tag}`, Object.entries(s.data).map(([k, v]) => `${k}: ${v}`).join(' | '), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); }
      await save(s);
      return { ctx, calls: [], reply: w.reply, written: true, trusted: [] };
    }
    // a talk Claude was holding is not restarted by the fixed flow
    if (s.claude) { say('Thank you. I have noted this for our BDE, who will follow up with you.'); tell(`FU - written: "${t.slice(0, 80)}"`); return finish(); }
  }

  // a job-seeker writing to the business line
  if (s.step === 'cand') {
    s.candidate = t.slice(0, 140); s.step = 'candidate_done';
    say('Thank you. I have noted it for our recruitment team.');
    tell(`CANDIDATE - job seeker on the BDE line: ${t.slice(0, 100)}`);
    return finish();
  }
  const fresh = !s.step || s.step === 'req' || (s.step === 'dept' && !R());
  if (fresh && CANDIDATE.test(t) && !/\b(hiring|recruit\w*|vacanc\w+ (in|at) our|our (company|college|hospital))\b/i.test(t)) {
    s.step = 'cand';
    say('Thank you. This line is for employers\' recruitment requirements. I will pass your message to our recruitment team. May I know your name and the role you are looking for?');
    return finish();
  }

  // a fresh "hi" after a finished talk starts the script again (2026-12-28: it stayed silent, so the new script never showed in a test)
  if (['done', 'candidate_done', 'closed_future'].includes(s.step) && t.split(/\s+/).length <= 4
    // ...and a "yes" long after our last message is an answer to a new campaign, not to the finished talk (founder 2026-12-28)
    && (GREET.test(t) || (YES.test(t) && !(Date.now() - s.at < 30 * 60000)))) {
    s.step = 'dept'; s.cur = s.reqs.length; say(greeting(who));
    return finish();
  }

  const flowStep = /^(dept|orgtype|org|kind|positions|confirmpos|terms|propose|contact|repl|replm|confirm|fix|p:|r:)/.test(s.step || '');
  const flowing = flowStep && !!R();
  const asking = QUESTION.test(t) || /\b(can you|could you|do you|will you|are you|need to know)\b/i.test(t);

  // why they are not interested, then nothing more is pushed
  if (s.step === 'why' && !asking) {
    s.step = 'closed_future'; ctx.notInterested = true;
    say('Understood. We would be happy to support you whenever recruitment assistance is needed.');
    tell(`COLD - not interested: ${t.slice(0, 80)}`);
    return finish();
  }

  // a follow-up answer to a question the bot asked on the way ("Is Ph.D. mandatory...?"): kept with the requirement, then the flow goes on
  if (s.follow && !QUESTION.test(t) && !(deptOf(t) && /\b(need|require|hiring|looking|vacanc\w+)\b/i.test(t))) {
    const lbl = s.follow; s.follow = null;
    const r = R();
    if (r) r.notes.push(`${lbl}: ${t.slice(0, 100)}`); else (s.misc = s.misc || []).push(`${lbl}: ${t.slice(0, 100)}`);
    if (lbl === 'proposed fee') { say(SHARE); tell(`ESCALATION - proposed fee: ${t.slice(0, 80)}`); return finish(); }
    if (flowing) { advance(); return finish(); }
    say('Thank you. I have noted this for our BDE, who will follow up with you.');
    tell(`FU - ${lbl}: ${t.slice(0, 100)}`);
    return finish();
  }

  // ---- the answers to the terms and replacement questions (before the client's questions: "can you negotiate?" is such an answer) ----
  if (flowing && s.step === 'terms') {
    const r = R();
    const longer = /\b(replacement|months?)\b/i.test(t);
    const declined = DECLINE.test(t) || NO.test(t) || /(?<![\d.])(?!8\.33|18(?![\d.]))\d+(\.\d+)?\s*(%|percent)/i.test(t);
    if (!declined && !asking && (YES.test(t) || ACCEPT.test(t) || longer)) {
      if (YES.test(t) || ACCEPT.test(t)) r.terms = 'ok';
      if (longer) { const n = numberIn(t); if (n > 1) { r.repl = `${n} months`; tell(`ESCALATION - replacement ${n} months`); advance(REPL_NOTED); } else { r.repl = 'ask'; advance('Understood.'); } return finish(); }
      advance('Thank you for confirming. I will note that the commercial terms are acceptable.'); return finish();
    }
    if (declined) {
      const pct = /\d+(\.\d+)?\s*(%|percent)/i.test(t);
      if (pct) r.proposed = t.slice(0, 80);
      r.terms = pct ? 'contact' : 'propose';
      tell(`ESCALATION - fee not accepted: ${t.slice(0, 80)}`);
      advance('I understand. We are open to discussing your concerns.'); return finish();
    }
  }
  if (flowing && s.step === 'propose' && !asking) {
    const r = R();
    if (AMBIG.test(t) || YES.test(t)) { advance(); return finish(); }
    if (!NO.test(t)) r.proposed = t.slice(0, 80);
    r.terms = 'contact';
    tell(`ESCALATION - proposed fee: ${t.slice(0, 80)}`);
    advance(); return finish();
  }
  if (flowing && s.step === 'contact' && !asking) {
    const r = R(); const no = NO.test(t);
    r.terms = 'nego';
    tell(`ESCALATION - fee discussion ${no ? 'not asked for' : 'wanted'}${r.proposed ? `, proposed: ${r.proposed}` : ''}`);
    advance(no ? 'Understood. I have noted it.' : SHARE); return finish();
  }
  if (flowing && (s.step === 'repl' || s.step === 'replm') && !asking) {
    const r = R(); const n = numberIn(t);
    if (n > 1) { r.repl = `${n} months`; tell(`ESCALATION - replacement ${n} months`); advance(REPL_NOTED); return finish(); }
    if (NO.test(t) || n === 1 || /\b(standard|enough|fine|ok(ay)?|acceptable)\b/i.test(t)) { r.repl = 'standard'; advance(); return finish(); }
    if (s.step === 'repl' && (YES.test(t) || /\b(longer|more|extend\w*)\b/i.test(t))) { r.repl = 'ask'; advance(); return finish(); }
    if (s.step === 'replm') { r.repl = t.slice(0, 60); tell(`ESCALATION - replacement: ${t.slice(0, 60)}`); advance(REPL_NOTED); return finish(); }
    advance(); return finish();
  }

  // ---- the client's questions: answered first, then the flow goes on ----
  const hits = I.filter((q) => q.re.test(t));
  const SUP = { high: ['fee', 'discount'], discount: ['fee', 'replace', 'cheaper', 'free'], cheaper: ['fee', 'discount', 'high'], replext: ['replace'], replcase: ['replace'], refund: ['replace', 'fee'], free: ['fee'], candcomplaint: ['replace'], human: ['whois'], bot: ['whois'], meeting: ['callback'], services: ['whois', 'provideedu', 'providemed', 'providemfg'], paid: ['fee'], paymentterms: ['fee'], agreement: ['agreevalid'], profile: ['whois'], proposal: ['fee'], timeline: ['process'], process: ['timeline'], coverage: ['services'], urgentq: ['provideedu', 'providemed', 'providemfg'] };
  const hid = new Set(hits.flatMap((h) => SUP[h.id] || []));
  const real = hits.filter((h) => !hid.has(h.id));
  const stepAnswer = flowStep;
  // while a detail is being asked, only a real question (or a commercial / complaint topic) is a question; "Ph.D" etc. in an answer is not
  const usable = (stepAnswer && !asking) ? real.filter((h) => ['fee', 'high', 'discount', 'refund', 'replext', 'replcase', 'cheaper', 'free', 'candcomplaint', 'ceo', 'badexp', 'human', 'bot', 'agreement', 'nda', 'hrteam', 'think', 'stopfuture', 'novacancy'].includes(h.id)) : real;
  if (usable.length && (asking || !stepAnswer || usable.some((h) => h.tag || ['high', 'hrteam'].includes(h.id)))) {
    const first = usable[0];
    if (first.id === 'discount') {
      tell(`ESCALATION - discount: ${t.slice(0, 80)}`);
      const r = flowing ? R() : null;
      if (!r) { say(`${STD}\n\nMay I know what consultancy fee or percentage you would be comfortable with?`); s.follow = 'proposed fee'; return finish(); }
      if (r.terms === 'nego') { advance('Noted. Any revised fee or discount is subject to management approval and confirmation by TeamLink.'); return finish(); }
      const pct = /\d+(\.\d+)?\s*(%|percent)/i.test(t);
      if (pct) r.proposed = t.slice(0, 80);
      r.terms = pct ? 'contact' : 'propose';
      advance(STD); return finish();
    }
    if (first.id === 'replext') {
      const r = flowing ? R() : null; const n = numberIn(t);
      tell(`ESCALATION - replacement: ${t.slice(0, 80)}`);
      if (!r) { say(`${first.answer(who)} ${n > 1 ? REPL_NOTED : MONTHS_Q}`); if (!(n > 1)) s.follow = 'replacement months'; return finish(); }
      r.repl = n > 1 ? `${n} months` : 'ask';
      advance(n > 1 ? `${first.answer(who)} ${REPL_NOTED}` : first.answer(who)); return finish();
    }
    say(first.answer(who));
    if (first.tag === 'OPTED_OUT') { s.step = 'closed'; if (typeof optOut === 'function') await optOut(t).catch(() => {}); tell('OPTED_OUT'); return finish(); }
    if (first.id === 'stopfuture') { s.step = 'why'; s.flags.push('COLD'); tell('COLD - not interested now'); return finish(); }
    if (first.id === 'novacancy') { s.step = 'future'; s.flags.push('COLD'); tell('COLD - no requirement now'); return finish(); }
    if (first.tag) { tell(first.tag === ESCALATE ? `ESCALATION - ${first.id}` : first.tag); }
    if (/\?/.test(first.answer(who))) { s.follow = first.id; } // the answer asks the client something: what they write next is kept as a note
    else if (flowing) resume(); // the flow's pending question is asked once more
    else if (/^provide/.test(first.id)) { const d = first.id === 'provideedu' ? 'Education' : first.id === 'providemed' ? 'Medical' : 'Manufacturing'; newReq(d); say(nextQ()); }
    else if (first.id === 'services') { s.step = 'dept'; say('Which department would you like to discuss?'); }
    return finish();
  }

  // ---- the client starts with a need, or brings another department after a finished requirement: a separate record ----
  const dept0 = deptOf(t);
  if (['done', 'candidate_done', 'req'].includes(s.step) || fresh) {
    const same = s.step === 'done' && R() && R().dept === dept0;
    if (dept0 && !same && !GREET.test(t) && t.length > 6 && !YES.test(t) && !NO.test(t)) {
      const r = newReq(null);
      setDept(r, t);
      if (/\b(need|require|looking|hiring|vacanc\w+|want)\b/i.test(t)) {
        const named = splitPositions(t).filter((x) => !GENERIC.test(x) && !/\b(recruit\w*|hiring|support|requirement)\b/i.test(x));
        if (named.length) r.hint = named;
      }
      s.flags.push('REQUIREMENT');
      say(`Certainly. I can help with your ${r.dept} recruitment requirement.`);
      say(nextQ());
      return finish();
    }
  }

  // ---- the flow ----
  // the campaign's own message asked the requirement question (Yes / No buttons): a first "YES" (even with "good morning" in front) answers it
  const tt = t.replace(/^\s*((hi+|hello+|hey+|hai|namaste|namaskaram|good\s+(morning|afternoon|evening|night))\b[\s,.!]*)+/i, '').trim();
  if (fresh) {
    if (NO.test(tt)) { toFuture(); return finish(); }
    if (YES.test(tt)) { newReq(null); say('Great!'); say(nextQ()); return finish(); }
    s.step = 'dept';
    say(greeting(who));
    return finish();
  }
  if (s.step === 'future') {
    if (YES.test(t)) { say('Thank you. We will follow up when you have a requirement.'); tell('COLD - future contact allowed'); }
    else { say('Understood. Thank you for your time.'); ctx.notInterested = true; }
    s.step = 'closed_future';
    return finish();
  }
  if (s.step === 'closed_future') {
    if (AMBIG.test(t) || GREET.test(t)) return silent();
    s.step = 'dept'; s.cur = s.reqs.length; say(nextQ()); return finish();
  }
  if (s.step === 'dept') {
    if (!deptOf(t)) {
      if (NO.test(t)) { toFuture(); return finish(); }
      say('We support Education, Medical and Manufacturing recruitment. Which department are you hiring for?'); return finish();
    }
    setDept(R() || newReq(null), t); say(nextQ()); return finish();
  }
  if (flowing && s.step === 'orgtype') {
    if (!t || t.length > 90 || YES.test(t) || NO.test(t) || AMBIG.test(t)) { advance(); return finish(); }
    R().orgType = sentenceCase(t).slice(0, 60); advance('Understood.'); return finish();
  }
  if (flowing && s.step === 'org') {
    if (!t || t.length > 90 || YES.test(t) || NO.test(t) || AMBIG.test(t)) { advance(); return finish(); }
    const r = R(); r.org = sentenceCase(t.replace(/^(it'?s|it is|we are|this is|our (company|college|hospital) is|name is)\s+/i, '')).slice(0, 90);
    if (r.hint) { r.positions = r.hint.map((name) => ({ name })); r.hint = null; } // they told us the position already
    advance(SUPPORT[r.dept]); return finish();
  }
  if (flowing && (s.step === 'kind' || s.step === 'positions')) {
    const r = R();
    const pos = splitPositions(t);
    if (!pos.length || YES.test(t) || NO.test(t) || AMBIG.test(t)) { advance(); return finish(); }
    if (s.step === 'kind') { r.kind = t.slice(0, 60); if (GENERIC.test(t)) { advance(); return finish(); } }
    r.positions = pos.map((name) => ({ name })); r.posOk = false;
    // a message that already carries a count, experience or salary for a single position
    if (r.positions.length === 1) { const p = r.positions[0]; const n = t.match(/\b(\d{1,4})\s*(?:vacanc|posts?|openings?|members?|nos?)/i); if (n) p.vacancies = n[1]; const e = t.match(EXP); if (e) p.exp = e[0]; const sa = t.match(SAL); if (sa) p.salary = sa[0]; const q = t.match(QUALRE); if (q) p.qual = q[0]; }
    // a scenario word inside the answer ("Ph.D faculty") is kept as a note
    const sc = SCEN.find(([re]) => re.test(t));
    if (sc && sc[2]) r.notes.push(`${sc[2]}: mentioned`);
    advance();
    return finish();
  }
  if (flowing && s.step === 'confirmpos') {
    const r = R();
    if (NO.test(t)) { r.positions = []; r.kind = r.kind || 'asked'; advance(); return finish(); }
    if (YES.test(t) || ACCEPT.test(t)) { r.posOk = true; advance('Great! We can help you identify suitable candidates based on your qualification, experience and other requirements.'); return finish(); }
    if (numberIn(t)) { r.posOk = true; r.positions[0].vacancies = String(numberIn(t)); advance(); return finish(); }
    r.positions = splitPositions(t).map((name) => ({ name })); advance(); return finish(); // they wrote the position again
  }
  const pm = /^p:(vacancies|qual|exp|salary):(\d+)$/.exec(s.step || '');
  if (pm && R()) {
    const r = R(); const p = r.positions[Number(pm[2])]; const key = pm[1];
    if (AMBIG.test(t) || YES.test(t) || NO.test(t)) { advance(); return finish(); }
    // a scenario sentence is a question to ask back, then the flow resumes
    const sc = !asking && SCEN.find(([re]) => re.test(t) && (key === 'salary' || !/accommodation|food|relocat/i.test(t)));
    if (key === 'vacancies' && !numberIn(t) && asking) { advance(); return finish(); }
    if (key === 'vacancies') {
      p.vacancies = String(numberIn(t) || t.slice(0, 40));
      // "CSE 3, ECE 2": each position takes its own number
      for (const q of r.positions) {
        const w = q.name.split(/\s+/)[0].replace(/[^\w]/g, '');
        if (!w || q.vacancies) continue;
        const m = t.match(new RegExp(`\\b${w}\\b\\W{0,6}(\\d{1,4})\\b`, 'i')) || t.match(new RegExp(`\\b(\\d{1,4})\\W{0,6}${w}\\b`, 'i'));
        if (m) q.vacancies = m[1];
      }
    }
    else if (key === 'exp') p.exp = (t.match(EXP) || [t.slice(0, 50)])[0];
    else if (key === 'salary') p.salary = (t.match(SAL) || [t.slice(0, 60)])[0];
    else p.qual = t.slice(0, 80);
    // other details given in the same message are kept (never asked again)
    if (key !== 'exp' && !p.exp && EXP.test(t)) p.exp = t.match(EXP)[0];
    if (key !== 'salary' && !p.salary && SAL.test(t)) p.salary = t.match(SAL)[0];
    if (key !== 'qual' && !p.qual && QUALRE.test(t)) p.qual = t.match(QUALRE)[0];
    if (sc && sc[2] && /\?$/.test(sc[1])) { r.notes.push(`${sc[2]}: ${t.slice(0, 60)}`); s.follow = sc[2]; say(sc[1]); return finish(); }
    advance(); return finish();
  }
  const rm = /^r:(location|joining|other)$/.exec(s.step || '');
  if (rm && R()) {
    const r = R(); const key = rm[1];
    if ((AMBIG.test(t) || NO.test(t)) && key !== 'other') { advance(); return finish(); }
    r[key] = NO.test(t) && key === 'other' ? 'none' : t.slice(0, 120);
    advance(key === 'joining' && /\b(immediate\w*|urgent\w*|asap|right away)\b/i.test(t) ? URGENT : null); return finish();
  }
  if (flowing && s.step === 'confirm') {
    if (YES.test(t) || /^\s*(all )?(correct|right|ok(ay)?|fine|perfect)\b/i.test(t)) { close(); return finish(); }
    if (/^\s*(no+|nope|not correct|wrong)\s*[.!]*\s*$/i.test(t)) { s.step = 'fix'; say('Sure. Please tell me what needs to be corrected.'); return finish(); }
    R().notes.push(`correction: ${t.slice(0, 100)}`); close('I have noted the correction.'); return finish();
  }
  if (flowing && s.step === 'fix') { R().notes.push(`correction: ${t.slice(0, 100)}`); close('I have noted the correction.'); return finish(); }
  // a requirement begun under the earlier flow: its next question
  if (flowStep && R()) { advance(); return finish(); }
  // done / candidate_done / anything else: a short note for the human BDE
  if (AMBIG.test(t) || GREET.test(t) || ((YES.test(t) || NO.test(t)) && t.split(/\s+/).length <= 4)) return silent();
  const sc = SCEN.find(([re]) => re.test(t));
  if (sc && sc[1] && sc[2]) { s.follow = sc[2]; say(sc[1]); return finish(); }
  say('Thank you. I have noted this for our BDE, who will follow up with you.');
  tell(`FU - written after the requirement: "${t.slice(0, 80)}"`);
  return finish();
}

module.exports = { reply, handles, allowed, isBdeNumber, FEE, deptOf };

// The MANUFACTURING department's WhatsApp numbers (founder 16 Dec 2026): the Sales Officer (Jindal Steel, Bangalore) screening of the founder's document,
// one question at a time, concerns answered from omniwa/manufacturingKb.js, every outcome told to the recruiter with its disposition.
// Education, HR and marketing numbers never come here (agent.js checks them first), and nothing here changes them.
'use strict';

const { JOB, RANGE, DETAILS, FAQ } = require('./manufacturingKb');

const log = (m) => console.log(`[omni-wa] manufacturing: ${m}`); // eslint-disable-line no-console

async function isMfgNumber(numberId) {
  if (!numberId) return false;
  const rows = await require('../utils/waNumbers').accessOf(numberId); // eslint-disable-line global-require
  return (rows || []).some((a) => a.kind === 'DEPARTMENT' && String(a.refId).trim().toLowerCase() === 'manufacturing');
}

const TEST_KEY = 'omni.wa.manufacturingTestPhones';
/** While the founder tries the bot: with phones listed here, nobody else is answered on a manufacturing number. No list = everybody. Other numbers: always true. */
async function allowed(conv, deps = {}) {
  try {
    if (conv.sentNumberId) return true; // sent here by its promotion (promoRoute.js): the limit is that of the number they write to
    if (!(await (deps.isNumber || isMfgNumber)(conv.numberId))) return true;
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const row = await prisma.appSetting.findUnique({ where: { key: TEST_KEY } });
    const list = JSON.parse((row && row.value) || '[]');
    return !list.length || list.some((p) => String(conv.e164 || '').endsWith(String(p)));
  } catch (e) { log(`test list not read: ${e.message}`); return false; }
}

/** This bot answers only chats about this job (or about no job), and only while it is open. */
async function handles(conv, deps = {}) {
  if (!(await (deps.isNumber || isMfgNumber)(conv.numberId).catch(() => false))) return false;
  const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
  // founder 2026-12-21: on a Manufacturing number the document's chat answers. Only a chat for ANOTHER Manufacturing job (Hardware Engineer ...) is left to the general agent;
  // a link to some other department's old campaign (an HR Recruiter test, a closed doctor job) is not a reason to answer from that job
  if (conv.requirementId && conv.requirementId !== JOB.requirementId) {
    const other = await prisma.requirement.findUnique({ where: { id: conv.requirementId }, select: { department: true } }).catch(() => null);
    if (!other || String(other.department || '').trim().toLowerCase() === 'manufacturing') return false;
  }
  const r = await prisma.requirement.findUnique({ where: { id: JOB.requirementId }, select: { status: true } }).catch(() => null);
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  return !!r && REQUIREMENT_LIVE_STATUSES.includes(r.status);
}

// ---------- reading what they wrote ----------
const TE = /\b(meeru|miru|mee|meedi|naa|naaku|naku|andi|ledu|ledha|unnanu|undi|unda|cheppandi|cheppu|kavali|avunu|enti|ela|ekkada|chesanu|chestunna|chestanu|sare|parledu)\b|[ఀ-౿]/i;
const HI = /\b(hai|hain|nahi|nahin|kya|mujhe|mera|chahiye|kaise|kitna|haan|bolo|bataiye|karta|karti)\b|[ऀ-ॿ]/i;
function languageChoice(t) {
  const s = String(t).toLowerCase();
  if (/telugu|తెలుగు/.test(s)) return 'te';
  if (/hindi|हिन्दी|हिंदी/.test(s)) return 'hi';
  if (/kannada|ಕನ್ನಡ/.test(s)) return 'kn';
  if (/english/.test(s)) return 'en';
  if (/^\s*[1-6]\s*\.?\s*$/.test(s)) return ({ 1: 'en', 2: 'hi', 3: 'te', 4: 'te', 5: 'hi', 6: 'kn' })[s.trim()[0]];
  return null;
}
const YES = /^\s*(yes|yeah|yep|yup|sure|ok(ay)?|fine|ha+|haan|avunu|sare|interested|i am interested|i'?m interested|go ahead|cheppandi|tell me( more)?|maybe)\b|\b(i am|i'?m) interested\b|ఆసక్తి|అవును/i;
const NO = /^\s*(no+|nope|nah|ledu|leadu|vaddu|nahi+n?|not now)\b|not interested|no interest|interest ledu|వద్దు|లేదు/i;
const GREETING = /^\s*(hi+|hello+|hey+|hai|namaste|good (morning|afternoon|evening))\b[\s!.]*$/i;
const FILE = /^\s*\[Documents?: [^\]]*\]\s*$|\.(pdf|docx?)\b/i;
const QUESTION = /\?\s*$|^\s*(what|which|who|where|when|why|how|is|are|can|could|will|do|does|may i|shall i)\b|\b(entha|enti|unda|undha|untaya|untayi|untunda|istara|ekkada|eppudu|ela|cheppandi|kya|kitna)\s*[.!]*\s*$/i;
// things people simply state (no question mark) that the document still answers; other words in an answer ("insurance industry") stay an answer
const STATEMENTS = new Set(['noemployer', 'noncompete', 'vehicle', 'namemismatch', 'distance', 'lowsalary', 'negotiate', 'joindate', 'withdraw', 'joining', 'reschedule', 'link', 'feedback', 'bond', 'relieving', 'otheroffer', 'manager', 'samecompany', 'otherconsultant', 'nowhatsapp', 'details', 'whynumber', 'aboutjob', 'fieldjob', 'wfh', 'salaryhigh', 'nokannada', 'travelocc', 'notarget', 'excel', 'voice', 'duplicate', 'salaryoffer', 'betteroffer', 'lowerpost', 'shareprofile', 'penalty2', 'legal', 'explainexp', 'longterm', 'beforeinterview', 'sendresume', 'targets', 'reportstruct', 'complaintown', 'orderprocess', 'paymentcoll', 'softwareworry', 'expuseful', 'rejectfear', 'counteroffer', 'joindate2', 'afterresume', 'privacy', 'whysalary', 'who']);
// a note these are not answered while that very question is being asked (the answer itself is then the answer)
const END_AFTER = new Set(['betteroffer', 'duplicate']); // the talk is closed after these: no screening question
const NOT_IN = { salaryhigh: ['salary', 'expected'], nokannada: ['languages'] };
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const digits = (t) => String(t).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (w) => NUMW[w.toLowerCase()]);
const YEARS = /\b\d+(\.\d+)?\s*(\+)?\s*(years?|yrs?)\b/i;
const LEFT_JOB = /\b(left|resigned|quit|laid off|unemployed|jobless|not working|between jobs|no job)\b/i;

// ---------- things that end or park the talk, whatever was being asked ----------
const EXITS = [
  { tag: 'WN - Wrong Number', re: /wrong number|wrong person|tappu number|galat number/i,
    en: 'Sorry for the inconvenience. Thank you for telling me; we will update our records so this number is not contacted again for this opening.', te: 'Sorry andi. Cheppinanduku thanks; ee opening gurinchi ee number ki malli message raakunda update chestamu.', end: true },
  { tag: 'DNC - Profile Removal Request', re: /(remove|delete).{0,30}(my )?(resume|profile|data|details|number)|(resume|details|data).{0,30}(database).{0,10}(vaddu|don'?t)|don'?t want my (resume|details)/i,
    en: 'I understand and respect your request. I am forwarding it to our team to handle as per our data privacy process.', te: 'Sare andi, mee request respect chestamu. Data privacy process prakaram maa team handle chestundi.', end: true },
  { tag: 'DNC - Candidate Requested No Further Contact', re: /(don'?t|do not|stop) (call|message|messag|disturb|contact|text)\w*(?!.{0,30}\b(company|employer|manager|boss|office)\b)|disturb (cheyaku|cheyyaku|mat)|message (cheyaku|cheyyaku|pettaku)|wasting my time/i,
    en: 'I sincerely apologize for the inconvenience. I respect your decision and have noted that you should not be contacted again for this opening. Have a good day.', te: 'Inconvenience ki sorry andi. Mee decision respect chestamu; ee opening gurinchi malli contact cheyakunda note chesanu.', end: true },
  { tag: 'CB - Callback Required', re: /\b(busy|driving|in (a )?meeting|not free|can'?t talk|call (me )?(later|tomorrow)|later chestha|tarvata|baad mein)\b/i,
    en: 'No problem. What time would be convenient for us to reach you again?', te: 'Parledu andi. Meeku ye time lo convenient ga untundi?', wait: 'callback' },
  { tag: 'CB - Recruiter Contact Number Requested', re: /(another|alternate|direct|recruiter'?s?|hr) (contact |phone |mobile )?number|number (ivvandi|ivvu|send)|give me (a|the|your) number/i,
    en: "I don't have a verified direct number to share. I will ask our recruitment team to contact you. What time is convenient?", te: 'Share cheyadaniki verified direct number naa daggara ledu andi. Maa recruitment team contact chestundi. Meeku ye time convenient?', wait: 'callback' },
  { tag: 'CB - Human Recruiter Callback Requested', re: /(speak|talk|matlad\w*).{0,30}(recruiter|person|human|hr|sir|madam|team|someone)|recruiter (tho|se) (matlad|baat)|arrange (a )?(discussion|call|meeting)|(prefer|want) (a )?(human|person)|(automated|ai|bot|machine|robot) (caller|call)\b/i,
    en: 'Certainly. Our recruitment team will speak with you directly. What time is convenient for their call?', te: 'Sare andi, maa recruitment team direct ga matladutundi. Meeku ye time convenient?', wait: 'callback' },
  { tag: 'CB - Callback Required', re: /\bwhen (will|would|can).{0,25}(call|contact|reach)\b/i,
    en: 'I cannot confirm an exact time. Tell me a convenient time and I will pass it to our recruitment team.', te: 'Exact time confirm cheyalenu andi. Convenient time cheppandi, maa recruitment team ki pamputanu.', wait: 'callback' },
  { tag: 'FU - Candidate Details Pending', re: /(can|may) i (call|get back|reply|revert|come back).{0,25}(back|later|after)|(let me|i will|i'll) (check|confirm).{0,30}(get back|revert|come back|tell you)/i,
    en: 'Sure, you can reply here whenever you are ready. I have noted that your details are pending.', te: 'Sare andi, ready ayyaka ikkade reply ivvandi. Mee details pending ani note chesanu.' },
  { tag: 'CB - Callback Required', re: /(?<![\d.])\d{1,2}([.:](00|15|30|45))?\s*(am|pm)\b/i, // "2.5 pm" is a month's pay, not a time
    en: 'Noted. Our recruitment team will contact you then.', te: 'Note chesanu andi. Maa recruitment team appudu contact chestundi.' },
  { tag: 'FU - Family Discussion Pending', re: /(discuss|talk|ask|matlad\w*).{0,25}(family|parents|wife|home|intlo)|intlo (adig|matlad)/i,
    en: `Certainly, it is an important decision. Here are the details to review with your family:\n${DETAILS.en}\nMay we follow up with you in two days?`, te: `Sare andi, important decision kada. Family tho chudadaniki details:\n${DETAILS.te}\n2 rojula tarvata malli adagocha?`, wait: 'followup' },
  { tag: 'FU - Candidate Decision Pending', re: /(need|want|give me).{0,20}(time|\d+ days?|two days|few days|(two|three|\d+) or (two|three|\d+) days).{0,20}(decide|think)|think (about it|and (tell|let))|alochis|sochna/i,
    en: `Certainly. Here are the details for you to review:\n${DETAILS.en}\nMay I follow up with you after three days?`, te: `Sare andi. Chusi decide cheyadaniki details:\n${DETAILS.te}\n3 rojula tarvata malli adagocha?`, wait: 'followup' },
  { tag: 'NI - Preparing for Higher Studies', re: /higher studies|\b(mba|m\.?tech) (chestunna|prepar)|preparing for (studies|exam|higher)|chaduvu(kuntunna)?\b.{0,15}(focus|priority)/i,
    en: 'All the best with your studies. I have updated our records; whenever you look for a job in future, we will be happy to help.', te: 'Mee studies ki all the best andi. Records update chesanu; future lo job kavalante help chestamu.', end: true },
  { tag: 'NI - Work-from-Home Preference', re: /(only|looking for|want|kavali).{0,30}(work[ -]?from[ -]?home|wfh|remote)|(work[ -]?from[ -]?home|wfh).{0,20}(only|matrame|kavali)/i,
    en: 'Understood. This role needs regular field visits, so it may not match your preference. May we keep your profile and contact you if a suitable work-from-home opening comes?', te: 'Sare andi. Ee role lo regular field visits untayi, mee preference ki match kakapovachu. Work from home openings vaste cheppadaniki mee profile unchamantara?', wait: 'keep' },
  { tag: 'NI - Part-Time Preference', re: /part[- ]?time|(only|prefer|want).{0,20}(freelanc\w*|commission)|freelanc\w* only|commission (basis|only)|on commission/i,
    en: 'Thank you. This is a full-time position with field visits, so it may not suit your availability. May we note your preference for part-time openings?', te: 'Thanks andi. Idi full-time position, field visits untayi. Part-time openings kosam mee preference note cheyyala?', wait: 'keep' },
  { tag: 'NI - Office Job Preference', re: /(looking for|want|only|prefer|kavali).{0,25}office[- ]?(based|job|work)|office (job|work).{0,15}(kavali|matrame|only)/i,
    en: 'Thank you for sharing. This role involves regular field visits and customer meetings. May we keep your profile for suitable office-based sales openings?', te: 'Sare andi. Ee role lo field visits untayi. Office-based sales openings vaste cheppadaniki mee profile unchamantara?', wait: 'keep' },
  { tag: 'NI - Not Looking for a Change', re: /not looking (for )?(a )?(job|change)|job change (ledu|vaddu)|change avvalani ledu/i,
    en: `That's perfectly fine. You may still see the details and decide later:\n${DETAILS.en}`, te: `Parledu andi. Details chusi tarvata decide cheyyochu:\n${DETAILS.te}` },
];

// ---------- the screening, in the document's order ----------
const STEPS = [
  ['experience', 'May I know how many years of field sales experience you have?', 'Meeku field sales lo enni years experience undi?'],
  ['industry', 'Have you worked in the steel or manufacturing industry, or another one?', 'Steel leda manufacturing industry lo pani chesara, leka vere industry aa?'],
  ['designation', 'What is your current (or last) designation and company?', 'Mee current (leda last) designation, company enti?'],
  ['customers', 'Have you handled dealers, contractors, builders or fabricators and closed orders yourself?', 'Dealers, contractors, builders, fabricators ni handle chesi orders meere close chesara?'],
  ['working', 'Are you currently working?', 'Meeru ippudu work chestunnara?'],
  ['notice', 'What is your notice period, or how soon can you join?', 'Mee notice period entha, leda eppudu join avvagalaru?'],
  ['salary', 'What is your current monthly salary?', 'Mee current monthly salary entha?'],
  ['expected', 'What monthly salary do you expect?', 'Monthly entha salary expect chestunnaru?'],
  ['location', 'Are you currently based in Bangalore, or open to relocating?', 'Meeru ippudu Bangalore lo unnara, leka relocate avvagalara?'],
  ['fieldwork', 'Are you comfortable with regular field visits and monthly sales targets?', 'Regular field visits, monthly sales targets meeku okay na?'],
  ['languages', 'Can you communicate in English, Kannada and Hindi?', 'English, Kannada, Hindi lo matladagalara?'],
  // founder 2026-12-21 (master instructions, strict flow): after the screening interest is confirmed again, and only then is an interview day and exact time asked
  ['proceed', 'Thank you for sharing your details. Would you be comfortable proceeding to the next stage?', 'Details share chesinanduku thanks andi. Next stage ki munduku veltaaraa?'],
  ['slot', 'Which day and time would be convenient for an interview?', 'Interview ki meeku ye roju, ye time convenient?'],
  ['resume', 'Please share your updated resume here on WhatsApp.', 'Mee updated resume ikkade WhatsApp lo pampandi.'],
];
// founder 2026-12-21 (master instructions, priority 1): a friendly start before any job details or screening: name, how are you, permission, the job, relevance, then "is that okay?"
const RAPPORT = [
  // founder 2026-12-21 (master instructions): one message, one or two short sentences, one question, then wait; the job is explained in small parts
  ['name', 'Hello! This is TeamLink Consultants, about a Sales Officer opportunity with Jindal Steel Limited in Bangalore. May I know your name, please?', 'Hello andi! Nenu TeamLink Consultants nundi, Jindal Steel Limited, Bangalore lo Sales Officer opportunity gurinchi. Mee peru cheppagalara?'],
  ['howare', 'How are you doing today?', 'Ela unnaru andi?'],
  ['permission', 'Would you be interested in hearing about a Sales Officer opportunity with Jindal Steel Limited in Bangalore?', 'Jindal Steel Limited, Bangalore lo Sales Officer opportunity gurinchi vinataniki interest unda?'],
  ['job1', `We have a Sales Officer opening with Jindal Steel Limited in Bangalore: field sales, lead generation and meeting builders, contractors, dealers and fabricators, with at least 3 years of field sales experience (steel or manufacturing preferred) and a salary of ${RANGE} per month. Would you be interested in knowing more about this opportunity?`, `Jindal Steel Limited, Bangalore lo Sales Officer opening undi: field sales, lead generation, builders, contractors, dealers, fabricators ni kalavadam, minimum 3 years field sales experience (steel / manufacturing preferred), salary ${RANGE} per month. Ee opportunity gurinchi inka telusukovalani unda?`],
  ['ready', "Great! May I ask a few questions about your background?", 'Super andi! Mee background gurinchi konni questions adagocha?'],
];
const stepOf = (key) => STEPS.find((s) => s[0] === key) || RAPPORT.find((s) => s[0] === key);
const nameOf = (t) => {
  const w = String(t).replace(/^(?:hi|hello|hey)\b[\s,!.]*/i, '').replace(/^(?:my name is|this is|i am|i'm|im|naa peru|na peru|nenu|peru)\s+/i, '').replace(/[^\p{L}\s.]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
  if (/^(yes|yeah|ok|okay|no|nope|sure|hi|hello|hey|avunu|ledu|sare|why|who|what|interested|busy|tell|ask)\b/i.test(w)) return '';
  return /^[\p{L}][\p{L}\s.]{0,38}$/u.test(w) && w.split(/\s+/).length <= 3 ? w.replace(/\b\p{L}/gu, (x) => x.toUpperCase()) : '';
};

const ASK_LANG = 'Hello! This is TeamLink Consultants\' recruitment team, about a job opening.\nWhich language are you comfortable with?\n1. English\n2. Hindi\n3. Telugu\n4. Telugu + English\n5. Hindi + English\n6. Kannada';
const INTRO = {
  en: `This is a field sales opening for a Sales Officer with Jindal Steel Limited, Bangalore, at ${RANGE} per month. Would you be interested?`,
  te: `Idi Jindal Steel Limited, Bangalore lo Sales Officer field sales opening, ${RANGE} per month. Meeku interest unda?`,
};
const ASK_REASON = { en: 'No problem. May I know the reason: location, salary, field sales, job role or career plans? It helps us find better openings for you.', te: 'Parledu andi. Reason cheppagalara: location, salary, field sales, job role leda career plans? Meeku saripoye openings cheppadaniki help avutundi.' };
const KEEP = { en: 'May we keep your profile and contact you about openings that match?', te: 'Match ayye openings vaste cheppadaniki mee profile unchamantara?' };
const BYE = { en: 'Thank you for your time. Wish you all the best!', te: 'Mee time ki thanks andi. All the best!' };
const DONE = { en: 'Thank you. Our recruitment team will review your profile and contact you about the next steps.', te: 'Thanks andi. Maa recruitment team mee profile chusi next steps gurinchi contact chestundi.' };
const TEAM = { en: 'I have noted your question; our recruitment team will confirm it with you.', te: 'Mee question note chesanu andi; maa recruitment team confirm chestundi.' };
const LABEL = { experience: 'Field sales experience', industry: 'Industry', designation: 'Designation / company', customers: 'Customers / closures', working: 'Working', notice: 'Notice / joining', salary: 'Current salary', expected: 'Expected salary', location: 'Location', fieldwork: 'Field visits & targets', proceed: 'Proceed to next stage', slot: 'Interview time asked', name: 'Name', languages: 'Languages', resume: 'Resume' };
const summary = (s) => Object.entries(s.answers || {}).map(([k, v]) => `${LABEL[k] || k}: ${String(v).slice(0, 80)}`).join(' | ');

/** Monthly rupee figures in what they wrote ("30k", "4.5 LPA", "32,000"). */
const moneyOf = (t) => (String(t).replace(/,/g, '').match(/\d+(\.\d+)?\s*(k\b|lakhs?|lpa|l\b)?/gi) || [])
  .map((x) => (/k/i.test(x) ? parseFloat(x) * 1000 : /l/i.test(x) ? Math.round((parseFloat(x) * 100000) / 12) : parseFloat(x))).filter((n) => n >= 5000);
const UNSURE = /don'?t (remember|know)|not (sure|remember)|need to check|check (and|chesi)|gurtu ?(ledu|levu)|telusukuni|later (cheptanu|i'?ll tell)/i;
const NO_DISCLOSE = /(don'?t|do not|not) (want|wish|like)?.{0,10}(to )?(disclose|share|tell|reveal)|cheppanu\b|cheppalenu|confidential|personal/i;
const FIX = /that'?s (wrong|not (right|correct))|that is (wrong|incorrect)|\bcorrection\b|wrong(ly)? (noted|recorded)|tappu (cheppanu|ga (rasaru|note))|^\s*sorry,? (it'?s|i have|my)|\bactually\b.{0,60}\d/i;
/** Which answer a correction is about. */
function fixKey(t) {
  if (/expect/i.test(t)) return 'expected';
  if (/salary|ctc|lpa|package/i.test(t)) return 'salary';
  if (/notice|\bdays?\b/i.test(t)) return 'notice';
  if (/years?|experience/i.test(t)) return 'experience';
  if (/bangalore|bengaluru|location|\bcity\b/i.test(t)) return 'location';
  return null;
}
/** Things said in passing answer their question too, so it is not asked again. */
function alsoSaid(t, s) {
  const put = (k, v) => { if (!s.answers[k]) s.answers[k] = v; };
  if (/\b(\d+\s*(days?|months?)).{0,10}notice|notice.{0,20}\b\d+\s*(days?|months?)|immediate(ly)? join|immediate joiner/i.test(t)) { put('notice', t.slice(0, 120)); put('working', t.slice(0, 120)); }
  if (/\b(i am|i'?m|currently|based|staying|living)\b.{0,25}(bangalore|bengaluru)|(bangalore|bengaluru) lo (unna|untunna)/i.test(t)) put('location', t.slice(0, 120));
  if (/family business|own business|self[- ]?employed/i.test(t) && !s.flags.includes('HR - Self-employed / family business')) s.flags.push('HR - Self-employed / family business');
}

/** A note that goes with the answer just given (what the document says after that answer). */
function remark(key, t0, s) {
  const t = digits(t0);
  if (key === 'experience' && /inside sales|tele ?(sales|calling)|calls? and (online )?enquir|mostly (inside|office|calls)|office[- ]?based/i.test(t)) {
    s.flags.push('HR - Experience mostly inside sales');
    return { en: 'Thank you. This role needs regular field visits and customer meetings, not inside sales. Have you done field or dealer visits? Our team will review your profile.', te: 'Thanks andi. Ee role lo regular field visits, customer meetings untayi, inside sales kaadu. Field leda dealer visits chesara? Maa team mee profile chustundi.' };
  }
  if (key === 'experience' && /\b(area|regional|zonal|senior|assistant|deputy|general) (sales )?manager\b|\b(agm|dgm|gm)\b|sales head/i.test(t)) {
    s.flags.push('HR - Seniority review');
    return { en: 'Thank you. This is a Sales Officer role (individual field sales); our team will review whether it suits your seniority.', te: 'Thanks andi. Idi Sales Officer role (individual field sales); mee seniority ki suit avutundo ledo maa team chustundi.' };
  }
  if (key === 'experience' && /\b(\d+) (companies|jobs|organi[sz]ations)\b/i.test(t)) {
    s.flags.push('HR - Frequent job changes');
    return { en: 'Noted. Our team may ask about the reasons for the changes.', te: 'Note chesanu andi. Marpulaku reasons maa team adugochu.' };
  }
  if (key === 'customers' && /(manager|boss|senior|team lead).{0,25}(close|closes|handle|handles|finali[sz]e)/i.test(t)) {
    s.flags.push('HR - Does not close orders independently');
    return { en: 'Noted. This role needs closing orders independently; our team will review your profile.', te: 'Note chesanu andi. Ee role lo orders meere close cheyali; maa team mee profile chustundi.' };
  }
  if (key === 'experience') {
    const m = String(t).match(/(\d+(\.\d+)?)\s*(\+)?\s*(years?|yrs?|samvatsar|saal)?/i);
    const none = /fresher|no experience|experience ledu/i.test(t);
    if (none || (m && Number(m[1]) < 3 && !/month/i.test(m[0]))) {
      s.flags.push('HR - Experience below 3 years');
      return { en: 'Thank you. This position generally needs 3 years of field sales experience; our team will review your profile.', te: 'Thanks andi. Ee position ki generally 3 years field sales experience kavali; maa team mee profile review chestundi.' };
    }
  }
  if (key === 'industry' && NO.test(t)) return { en: "That's fine. Field sales experience in other industries can also be considered.", te: 'Parledu andi. Vere industries field sales experience kuda consider chestaru.' };
  if ((key === 'working' || key === 'notice') && /\b(60|90)\s*days?\b|[23]\s*months?/i.test(t)) {
    s.flags.push('Long notice period');
    return { en: 'Noted. This position prefers early joiners; if early release is possible, please tell us.', te: 'Note chesanu andi. Twaraga join ayye vallani prefer chestaru; early release possible aithe cheppandi.' };
  }
  if (key === 'expected' || (key === 'salary' && (moneyOf(t).length > 1 || /expect/i.test(t)))) {
    const nums = moneyOf(t);
    const expected = nums.length ? nums[nums.length - 1] : 0;
    if (expected > JOB.max) {
      s.flags.push('Salary above budget');
      return { en: `The approved range for this position is ${RANGE} per month. I can't promise flexibility; our team will take it up only if the company allows.`, te: `Ee position approved range ${RANGE} per month andi. Flexibility promise cheyalenu; company allow cheste maa team matladutundi.` };
    }
  }
  if (key === 'location' && NO.test(t)) {
    s.flags.push('Location mismatch');
    return { en: 'Understood. This position is based in Bangalore; I have noted your preferred location too.', te: 'Sare andi. Ee position Bangalore lo untundi; mee preferred location kuda note chesanu.' };
  }
  if (key === 'fieldwork' && (NO.test(t) || /target.{0,20}(not|don'?t|vaddu)|non[- ]?target/i.test(t))) {
    s.flags.push('NI - Field visits / targets not comfortable');
    return { en: 'Understood. Field visits and monthly targets are important in this role; our team will review whether it suits you.', te: 'Sare andi. Ee role lo field visits, monthly targets mukhyam; suit avutundo ledo maa team chustundi.' };
  }
  if (key === 'languages' && /kannada.{0,30}(no|not|don'?t|radu|raadu|ledu)|(no|not|don'?t know).{0,20}kannada/i.test(t)) {
    s.flags.push('HR - Language requirement review (no Kannada)');
    return { en: 'Thank you for telling me. Kannada is a listed requirement; if you are willing to learn basic Kannada, I will note that.', te: 'Cheppinanduku thanks andi. Kannada requirement lo undi; basic Kannada nerchukogalaru ante note chestanu.' };
  }
  return null;
}

async function pick(model, input) {
  if (!model) return null;
  const list = FAQ.map((f, i) => `${i + 1}. ${f.q}`).join('\n');
  const out = await model(`A job candidate wrote on WhatsApp (English, Telugu or Hindi, any letters) about a Sales Officer job. Which ONE question of this list are they asking? Answer only {"n": number}. Use {"n": 0} when none of them.\n${list}`,
    [{ role: 'user', content: String(input).slice(0, 600) }]).catch(() => null);
  return FAQ[Number(out && out.n) - 1] || null;
}

const TRANSLATE = { hi: 'simple, polite Hindi written in English letters', kn: 'simple, polite Kannada (Kannada script)' };
async function translate(model, text, lang) {
  if (!model) return text;
  const out = await model('Translate this WhatsApp message into ' + TRANSLATE[lang] + '. Keep names, numbers, ₹ amounts, bullets and line breaks exactly. Add nothing. Answer only {"t": "..."}.', [{ role: 'user', content: text }]).catch(() => null);
  return out && typeof out.t === 'string' && out.t.trim() ? out.t.trim() : text;
}

async function reply(conv, input, { state = {}, save = async () => {}, model = null, jobs = null, allJobs = null } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const calls = [];
  const s = { lang: null, step: null, asked: null, wait: null, answers: {}, flags: [], ...state, answers: { ...(state.answers || {}) }, flags: [...(state.flags || [])] };
  const t = String(input || '').trim();
  const out = [];
  const say = (x) => out.push(s.lang === 'te' ? x.te : x.en);
  const tell = (tag) => { ctx.handoff = [tag, ...s.flags.filter((f) => f !== tag), summary(s), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const askStep = (key) => { s.step = key; const q = stepOf(key); say({ en: q[1], te: q[2] }); };
  const again = () => {
    if (s.step === 'interest' && s.rapport) say({ en: 'Does this opportunity sound relevant to your experience and career interests?', te: 'Idi mee experience, career interests ki relevant ga anipistunda?' });
    else if (s.step === 'interest') say({ en: 'Would you like to go ahead with this opening?', te: 'Ee opening ki mundhuku velladama?' });
    else if (stepOf(s.step)) askStep(s.step);
  };
  const done = async () => {
    await save(s);
    const pieces = out.filter(Boolean);
    while (pieces.length > 1 && pieces[0].length < 48 && !/\?/.test(pieces[0]) && /^(great|super|okay|ok|noted|sure|thank you|thanks|glad|understood|perfect|excellent|nice|santosham|sare|parledu|note chesanu)\b/i.test(pieces[0])) pieces.shift();
    // one question per message (master script): an answer that already asks something is not followed by the re-asked screening question
    const firstAsk = pieces.findIndex((p) => /\?/.test(p));
    if (firstAsk >= 0 && firstAsk < pieces.length - 1) pieces.length = firstAsk + 1;
    let text = pieces.join('\n\n');
    if (TRANSLATE[s.lang]) text = await translate(model, text, s.lang);
    return { ctx, calls, reply: text, written: true, trusted: [] };
  };

  const chosenLang = languageChoice(t);
  if (!s.lang) {
    if (chosenLang && (s.asked === 'lang' || t.length < 40)) { s.lang = chosenLang; s.asked = null; }
    else if (GREETING.test(t) && s.asked !== 'lang') { s.asked = 'lang'; out.push(ASK_LANG); return done(); }
    else s.lang = HI.test(t) ? 'hi' : TE.test(t) ? 'te' : 'en';
    if (chosenLang && t.length < 40) { s.rapport = true; askStep('name'); return done(); }
  } else if (chosenLang && t.length < 40 && /[a-zऀ-ॿఀ-౿]{3}/i.test(t)
    && (s.step !== 'languages' || /speak in|talk in|reply in|lo (cheppandi|matlad|pampandi)|mein (bolo|bataiye)/i.test(t))) { // "speak in Hindi"; at the languages question it is their answer
    s.lang = chosenLang;
    say({ en: `Sure, we will continue in ${s.lang === 'hi' ? 'Hindi' : s.lang === 'kn' ? 'Kannada' : 'English'}.`, te: 'Sare andi, Telugu + English lo matladudam.' });
    again();
    return done();
  }

  // a resume file, at any point
  if (FILE.test(t)) {
    s.answers.resume = `sent: ${t.slice(0, 80)}`;
    s.step = 'done';
    say({ en: 'Received your resume, thank you.', te: 'Mee resume andindi, thanks andi.' });
    say(DONE);
    tell('INT - Interested Candidate (resume received)');
    return done();
  }
  // "not this one, I want other jobs": the ATS is searched and the answer comes from each job's JD (founder 2026-12-22, omniwa/otherJobs.js)
  {
    const r = await require('./otherJobs').turn(t, s.other, { rows: allJobs, exclude: JOB.requirementId }); // eslint-disable-line global-require
    if (r) {
      s.other = r.memory; s.wait = null; s.step = 'done';
      say(r.say);
      if (r.tag) tell(r.tag);
      return done();
    }
  }
  // the answer to "what time?" / "may we follow up?" / "may we keep your profile?"
  if (s.wait) {
    const w = s.wait;
    s.wait = null;
    if (w === 'keep') {
      say(NO.test(t) ? { en: 'Sure, we will not keep it for other openings.', te: 'Sare andi, vere openings kosam unchamu.' } : { en: 'Noted, we will contact you if a suitable opening comes.', te: 'Note chesanu, saripoye opening vaste contact chestamu.' });
      say(BYE);
      s.step = 'done';
      tell(`${s.exit || 'NI - Not Interested'}${NO.test(t) ? '' : ' (keep profile)'}`);
      return done();
    }
    if (!QUESTION.test(t)) {
      say(NO.test(t) ? BYE : { en: `Noted: "${t.slice(0, 60)}". Our team will connect with you then.`, te: `Note chesanu: "${t.slice(0, 60)}". Maa team appudu contact chestundi.` });
      tell(`${s.exit || 'CB - Callback Required'}: ${t.slice(0, 60)}`);
      return done();
    }
  }
  if (s.asked === 'reason' && !QUESTION.test(t)) {
    s.asked = null;
    s.answers.reason = t.slice(0, 160);
    const where = /location|bangalore|bengaluru|far|dooram|relocat|place/i.test(t);
    const money = /salary|package|money|pay|jeetam/i.test(t);
    const tag = where && money ? 'NI - Salary and Location Mismatch' : where ? 'NI - Location Mismatch' : money ? 'NI - Salary Mismatch' : 'NI - Not Interested (Reason Captured)';
    s.exit = tag;
    if (where) say({ en: 'Understood. Which work location would you prefer?', te: 'Sare andi. Meeku ye work location kavali?' });
    else if (money && !/\d/.test(t)) say({ en: 'Understood. What salary do you expect?', te: 'Sare andi. Entha salary expect chestunnaru?' });
    if (where || (money && !/\d/.test(t))) { s.asked = 'detail'; tell(tag); return done(); }
    say(KEEP); s.wait = 'keep'; tell(tag); return done();
  }
  if (s.asked === 'detail' && !QUESTION.test(t)) {
    s.asked = null;
    s.answers.preference = t.slice(0, 160);
    say(KEEP); s.wait = 'keep'; tell(s.exit || 'NI - Not Interested (Reason Captured)'); return done();
  }

  if (s.asked === 'concern') {
    s.asked = null;
    if (!QUESTION.test(t)) {
      s.answers.concern = t.slice(0, 160);
      say({ en: 'Thank you for telling me. I have noted it; our recruitment team will address it.', te: 'Cheppinanduku thanks andi. Note chesanu; maa recruitment team address chestundi.' });
      tell('HR - Candidate concern');
      if (s.step === 'done') return done();
      again();
      return done();
    }
  }
  const fixed = s.step && FIX.test(t) && !/wrong (number|person)/i.test(t) ? fixKey(t) : null;
  if (fixed && s.answers[fixed]) {
    s.answers[fixed] = `${t.slice(0, 160)} (corrected)`;
    say({ en: 'Sorry about that, and thank you. I have corrected it.', te: 'Sorry andi, thanks. Correct chesanu.' });
    if (s.step === 'done') tell('Candidate details corrected'); else again();
    return done();
  }

  if (/\b(have|got) (one|a|some|1)( small)? (concern|doubt|condition|question|clarification|query)\b|\bone (concern|condition|doubt)\b/i.test(t) && !QUESTION.test(t)) {
    s.asked = 'concern';
    say({ en: 'Sure, please tell me your concern.', te: 'Cheppandi andi, mee concern enti?' });
    return done();
  }
  // "Bangalore is too far for me": the preferred place is asked, as the document does
  if (s.step && s.step !== 'location' && s.step !== 'done' && /too far|far (for|from) me|dooram|not (my )?preferred location|can'?t (move|relocate|shift)|bangalore.{0,25}(far|not (suitable|possible|preferred))/i.test(t)) {
    s.asked = 'detail'; s.exit = 'NI - Location Mismatch';
    if (/(salary|pay|package).{0,25}(low|less)|expect/i.test(t)) say({ en: `The approved salary range for this position is ${RANGE} per month, by skills and experience.`, te: `Ee position approved salary range ${RANGE} per month (skills, experience batti).` });
    say({ en: 'I understand. This position is based in Bangalore. Which work location would you prefer? I will note it.', te: 'Ardham ayyindi andi. Ee position Bangalore lo untundi. Meeku ye work location kavali? Note chestanu.' });
    tell('NI - Location Mismatch');
    return done();
  }
  // "tomorrow at 11 AM" at the interview question is their answer, not a request to call back
  const exit = EXITS.find((e) => e.re.test(t) && !(s.step === 'slot' && e.re.source.includes('(am|pm)')));
  if (exit) {
    say(exit);
    s.exit = exit.tag;
    s.wait = exit.wait || null;
    if (exit.end) { s.step = 'done'; ctx.notInterested = true; }
    tell(exit.tag);
    return done();
  }

  // "are you there?" and "why again / I told you": one short line and the question they owe
  if (s.step && /are you (there|online)|unnara\b|^\s*hello\s*\?+\s*$/i.test(t)) { say({ en: "Yes, I'm here.", te: 'Unnanu andi.' }); again(); return done(); }
  if (s.step && /many times|again and again|same question|(already|informed|told).{0,15}(already|informed|told|you)|malli malli|cheppanu kada/i.test(t)) { say({ en: 'Sorry for repeating.', te: 'Malli adiginanduku sorry andi.' }); again(); return done(); }
  // no experience: related jobs without an experience need from the ATS, else the Job Portal link (founder 2026-12-21)
  {
    const O = require('./mfgOpenings'); // eslint-disable-line global-require
    const freeText = !['industry', 'customers', 'designation', 'working', 'notice', 'salary', 'expected', 'location', 'visits', 'languages'].includes(s.step);
    if (!s.noExpSent && O.NO_EXPERIENCE.test(t) && (s.step === 'experience' || (freeText && (/\?|\bhow\b|\bthen\b/i.test(t) || ['resume', 'proceed', 'slot', 'done', 'interest', null].includes(s.step))))) {
      const list = await (jobs ? jobs() : O.openJobs()).catch(() => []);
      s.noExpSent = true;
      s.flags.push('HR - No experience (jobs / Job Portal link given)');
      const link = require('./educationFlow').REGISTER_LINK; // eslint-disable-line global-require
      say({ en: O.noExperienceAnswer(list, 'en', link), te: O.noExperienceAnswer(list, 'te', link) });
      calls.push({ tool: 'mfg_no_experience', args: {}, result: { fresherJobs: O.forFreshers(list).length } });
      s.step = 'done';
      tell('HR - No experience (jobs / Job Portal link given)');
      return done();
    }
  }
  // jobs in another place: the ATS is looked at (founder 2026-12-21)
  if (/\b(jobs?|openings?|vacanc\w+|positions?|requirements?|roles?|opportunit\w+|locations?|cit(y|ies)|places?)\b|\blo\b/i.test(t)) {
    const O = require('./mfgOpenings'); // eslint-disable-line global-require
    const list = await (jobs ? jobs() : O.openJobs()).catch(() => null);
    const found = list ? O.ask(t, list) : null;
    if (found) {
      s.flags.push('INT - Other Location Interest');
      say({ en: O.answer(found, 'en'), te: O.answer(found, 'te') });
      calls.push({ tool: 'mfg_openings', args: { place: found.place }, result: { n: found.jobs.length } });
      if (!s.step) s.step = 'interest';
      again();
      tell('INT - Other Location Interest');
      return done();
    }
  }
  const hit = FAQ.find((f) => f.re.test(t) && !(NOT_IN[f.id] || []).includes(s.step));
  // "yeah, I have worked with contractors?" is their answer, however it is punctuated
  const isQuestion = QUESTION.test(t) && !(stepOf(s.step) && !hit && /^\s*(yes|yeah|yep|no|avunu|ledu|i (have|am|was|worked|handled))\b/i.test(t));
  // "not interested" at the start of the talk: the reason is asked, once
  if (!isQuestion && /not interested|no interest|interest ledu/i.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
  // the same answer is not sent twice in five minutes: several messages often arrive together
  // founder 2026-12-18: "who are you / bot or human?" names the person whose team runs the campaign; it stays true: a virtual assistant, never a person
  const owner = String((conv && conv.ownerName) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const answer = (f0) => {
    // a figure inside the approved range is only noted
    if (f0.id === 'salaryhigh') {
      const nums = moneyOf(t);
      if (nums.length && nums[nums.length - 1] <= JOB.max && !/\blow\b|\bless\b|not enough|minimum/i.test(t)) {
        if (!s.answers.expected) s.answers.expected = t.slice(0, 160);
        say({ en: `Noted. That is within the approved range of ${RANGE} per month.`, te: `Note chesanu andi. Idi approved range ${RANGE} per month lo ne undi.` });
        return true;
      }
    }
    const f = f0.id === 'who' && owner ? {
      id: 'who',
      en: `I am the virtual assistant of ${owner}'s team at TeamLink Consultants. If you would like to speak to ${owner} directly, tell me a convenient time and they will contact you.`,
      te: `Nenu TeamLink Consultants virtual assistant ni andi, ${owner} team tho kalisi pani chestunna. ${owner} tho direct ga matladalante meeku convenient time cheppandi, vaaru contact chestaru.`,
    } : f0;
    if (s.last === f.id && Date.now() - s.lastAt < 300000) say({ en: 'As mentioned above.', te: 'Paina cheppinattu andi.' });
    else say(f);
    s.last = f.id; s.lastAt = Date.now();
    return false;
  };
  if (hit && (isQuestion || s.step === null || s.step === 'interest' || STATEMENTS.has(hit.id))) {
    const inRange = answer(hit);
    calls.push({ tool: 'mfg_faq', args: {}, result: { id: hit.id } });
    if (hit.tag && !inRange) tell(hit.tag);
    if (END_AFTER.has(hit.id)) { s.step = 'done'; return done(); }
    if (!s.step) s.step = 'interest';
    again();
    return done();
  }
  if (isQuestion) {
    const chosen = await pick(model, t);
    if (chosen) answer(chosen); else say(TEAM);
    calls.push({ tool: 'mfg_faq', args: {}, result: { id: chosen ? chosen.id : 'unknown' } });
    if (!chosen) tell('Question not in the document');
    else if (chosen.tag) tell(chosen.tag);
    if (s.step) again(); else { s.step = 'interest'; say(INTRO); }
    return done();
  }

  if (!s.step) { if (YES.test(t)) { s.step = 'interest'; askStep('experience'); return done(); } s.rapport = true; askStep('name'); return done(); }
  if (s.step === 'name') {
    const nm = nameOf(t);
    if (nm) s.answers.name = nm;
    s.step = 'howare';
    say({ en: nm ? `Nice to connect with you, ${nm}, how are you doing today?` : 'Nice to connect with you, how are you doing today?', te: nm ? `${nm} garu, mimmalni kalavadam santosham, ela unnaru?` : 'Mimmalni kalavadam santosham andi, ela unnaru?' });
    return done();
  }
  if (s.step === 'howare') {
    askStep('permission');
    return done();
  }
  if (s.step === 'permission') {
    if (NO.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
    askStep('job1');
    return done();
  }
  if (s.step === 'job1') {
    if (NO.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
    if (!YES.test(t) && !/more|tell|details|cheppandi/i.test(t)) { say({ en: 'Would you like to know more about this opportunity? Please reply Yes or No.', te: 'Ee opportunity gurinchi inka telusukovalani unda? Yes leda No cheppandi.' }); return done(); }
    askStep('ready');
    return done();
  }
  if (s.step === 'ready') {
    if (NO.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
    if (!YES.test(t)) { say({ en: 'May I ask a few questions about your background? Please reply Yes or No.', te: 'Mee background gurinchi konni questions adagocha? Yes leda No cheppandi.' }); return done(); }
    askStep('experience');
    return done();
  }
  if (s.step === 'interest') {
    // their experience, or that they left their job, is information, never a refusal ("No, I left my company two months ago")
    if (YEARS.test(digits(t)) && !/not interested/i.test(t)) { s.step = 'experience'; }
    else if (LEFT_JOB.test(t) && !/not interested|no interest/i.test(t)) {
      s.answers.working = t.slice(0, 160); if (!s.answers.salary) s.answers.salary = 'not working now';
      say({ en: 'Thank you for sharing.', te: 'Cheppinanduku thanks andi.' }); askStep('experience'); return done();
    }
  }
  if (s.step === 'interest') {
    if (NO.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
    if (YES.test(t)) { if (s.rapport) { askStep('ready'); return done(); } say({ en: 'Great!', te: 'Super andi!' }); askStep('experience'); return done(); }
    { say({ en: 'May I know if you are interested in this Sales Officer opening? I can share more details too.', te: 'Ee Sales Officer opening meeku interest unda? Kavalante inka details cheptanu.' }); return done(); }
  }
  if (s.step === 'done') {
    say(/thank|thanks|ok\b|okay|sare/i.test(t) ? { en: "You're welcome. Have a good day!", te: 'Welcome andi!' } : TEAM);
    if (!/thank|thanks|ok\b|okay|sare/i.test(t)) tell('Message after screening');
    return done();
  }
  // the answer to the question they were asked
  const key = s.step;
  if (key === 'proceed') {
    if (NO.test(t)) { s.asked = 'reason'; s.step = null; say(ASK_REASON); return done(); }
    if (!YES.test(t)) { say({ en: 'Would you like to proceed to the next stage for this opening? Please reply Yes or No.', te: 'Ee opening ki next stage ki munduku veltaara? Yes leda No cheppandi.' }); return done(); }
    s.answers.proceed = 'yes';
    askStep('slot');
    return done();
  }
  if (key === 'slot') {
    const clock = /\b\d{1,2}(:\d{2})?\s*(am|pm|o'?clock|baje)\b|\b\d{1,2}:\d{2}\b|\bat \d{1,2}\b/i.test(t);
    const day = /\b(today|tomorrow|tmrw|day after|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|repu|ee roju|rey)\b|\b\d{1,2}(st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(t);
    if (NO.test(t)) { say({ en: 'No problem. Tell me whenever a day and time suits you.', te: 'Parledu andi. Meeku convenient ayye roju, time eppudaina cheppandi.' }); return done(); }
    if (!clock) {
      // a bare "yes" or only a day is not an interview time (master instructions): the exact time is asked, once more if still unclear
      const dayWord = (t.match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i) || [])[1];
      say(dayWord ? { en: `Sure. Would ${dayWord.toLowerCase()} at 11 AM be convenient for you?`, te: `Sare andi. ${dayWord.toLowerCase()} 11 AM ki convenient aa?` } : { en: 'Sure. Please tell me the day and the exact time that suit you, for example tomorrow at 11 AM.', te: 'Sare andi. Meeku convenient ayye roju, exact time cheppandi, udaharanaki repu 11 AM.' });
      return done();
    }
    s.answers.slot = t.slice(0, 120);
    say({ en: 'Noted your preferred time; our team will confirm it. Please share your updated resume here on WhatsApp.', te: 'Mee preferred time note chesanu, maa team confirm chestundi. Mee updated resume ikkade WhatsApp lo pampandi.' });
    tell('INT - Interview time requested');
    s.step = 'resume';
    return done();
  }
  if (key === 'resume') {
    // never the same line twice (master instructions): the first time it is asked, the second time the team is promised, then only short thanks
    // they did not understand, or want an answer first: say what the resume is for, without counting it as a nudge
    if (/(didn'?t|did not|don'?t|do not|not) (get|understand|follow)|what do you mean|samajh|artham kaledu|answer (first|without)|without (a )?resume|need (the )?answer/i.test(t)) {
      say({ en: 'Sorry for the confusion. You can ask me your question about the job first, and share your resume whenever you are ready.', te: 'Confusion ki sorry andi. Mundu job gurinchi mee question adagandi, resume ready ayinappudu pampandi.' });
      return done();
    }
    s.resumeNudge = (s.resumeNudge || 0) + 1;
    if (NO.test(t)) say({ en: 'No problem. You can share your resume here whenever you are ready.', te: 'Parledu andi. Ready ayinappudu resume ikkade pampandi.' });
    else if (s.resumeNudge === 1) say({ en: 'Sure. Please send your resume here whenever it is ready, or tell me your email.', te: 'Sare andi. Resume ready ayyaka ikkade pampandi, leda mee email cheppandi.' });
    else if (s.resumeNudge === 2) say({ en: 'Noted. Our recruitment team will follow up on your resume.', te: 'Note chesanu andi. Maa recruitment team mee resume gurinchi follow up chestundi.' });
    else say({ en: 'Thank you. Our recruitment team will take it from here.', te: 'Thanks andi. Maa recruitment team munduku teesukeltundi.' });
    tell('INT - Resume Awaited');
    return done();
  }
  const moneyStep = key === 'salary' || key === 'expected';
  if (moneyStep && !/\d/.test(t) && NO_DISCLOSE.test(t)) {
    s.answers[key] = 'not disclosed';
    say({ en: "That's completely fine.", te: 'Parledu andi.' });
  } else if ((moneyStep || key === 'notice') && UNSURE.test(t)) {
    s.answers[key] = 'to be confirmed by candidate';
    say({ en: 'No problem, no need to guess. You can tell us after checking.', te: 'Parledu andi, guess cheyyakandi. Check chesi tarvata cheppandi.' });
  } else s.answers[key] = t.slice(0, 200);
  // both salaries, or "yes, 30 days notice", in one message: not asked again
  if (key === 'salary' && moneyOf(t).length > 1) s.answers.expected = t.slice(0, 200);
  if (key === 'working' && /\d+\s*(days?|months?)|immediate/i.test(t)) s.answers.notice = t.slice(0, 200);
  if (key === 'working' && /(not (currently )?working|^\s*(no|ledu)\b|left|resigned|fresher)/i.test(t) && !s.answers.salary) s.answers.salary = 'not working now';
  alsoSaid(t, s);
  const note = remark(key, t, s);
  if (note) say(note);
  const next = STEPS.find(([k]) => k !== 'resume' && !s.answers[k]);
  if (next) {
    askStep(next[0]);
    if (next[0] === 'proceed') tell(s.flags.some((f) => /^HR|^NI/.test(f)) ? 'HR - Profile Review Required' : 'INT - Interested Candidate (screening done)');
  } else {
    askStep('resume');
    tell(s.flags.some((f) => /^HR|^NI/.test(f)) ? 'HR - Profile Review Required' : 'INT - Interested Candidate (screening done)');
  }
  return done();
}

/** What they answered in the screening, for the recruiter's note on the candidate. */
function screened(conv) {
  try {
    const s = JSON.parse(conv.collected || '{}').mfg || {};
    const lines = [summary(s), ...(s.flags || [])].filter(Boolean);
    return lines.length ? `\nScreening: ${lines.join(' | ')}` : '';
  } catch { return ''; }
}

/** A resume file on a manufacturing number goes into the app: candidate, Resume tab, application on the Sales Officer job. */
async function onFile(conv, media, deps = {}) {
  try {
    const { isResume, fieldsOf, PORTAL_SOURCE } = require('./educationResume'); // eslint-disable-line global-require -- the same file checks; nothing there changes
    if (!conv || !isResume(media) || !(await handles(conv, deps))) return { saved: false };
    // only somebody this bot has been talking to: a file from another campaign on the same number is not an application for this job
    if (!String(conv.collected || '').includes('"mfg":') || !(await allowed(conv, deps))) return { saved: false };
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const save = deps.saveCandidate || require('./candidateForm').saveForWhatsApp; // eslint-disable-line global-require
    const { candidate } = await save({ candidateId: conv.candidateId || null, e164: conv.e164, fields: fieldsOf(conv, {}), source: PORTAL_SOURCE, mode: 'fill', extraCreate: { sourceCampaign: 'WhatsApp Manufacturing chat' } });
    const fetch = deps.fetchResume || require('./candidateFlow').fetchResume; // eslint-disable-line global-require
    const got = await fetch(candidate.id, { id: media.id, mime: media.mime, sha256: media.sha256, fileName: media.filename || 'resume.pdf' }, conv.numberId || null, 'WhatsApp Manufacturing chat').catch((e) => ({ ok: false, note: e.message }));
    const had = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId: JOB.requirementId } } }).catch(() => null);
    if (!had) await prisma.application.create({ data: { candidateId: candidate.id, requirementId: JOB.requirementId, stage: 'NEW', source: PORTAL_SOURCE, firstSource: 'WhatsApp', applicationMethod: 'WhatsApp', sourceCampaign: conv.campaignName || null } });
    await prisma.candidateNote.create({ data: { candidateId: candidate.id, authorName: 'WhatsApp Manufacturing chat', authorRole: 'Candidate', body: `Resume received in the WhatsApp Manufacturing chat for ${JOB.title} (${JOB.company}): ${media.filename || 'resume'}${got.ok ? '' : ' (file not saved, ask again)'}${screened(conv)}` } }).catch(() => null);
    try { require('../utils/candidateListCache').markCandidateDirty(candidate.id); } catch { /* optional */ } // eslint-disable-line global-require
    if (!conv.candidateId) await (deps.store || require('../outreach/store')).run('UPDATE "OmniWaConv" SET candidateId = COALESCE(candidateId, ?), updatedAt = ? WHERE id = ?', candidate.id, Date.now(), conv.id).catch(() => null);
    log(`resume ${got.ok ? 'saved' : 'not saved'} for a chat`);
    return { saved: true, candidateId: candidate.id };
  } catch (e) {
    log(`resume not saved: ${e.message}`);
    return { saved: false, why: e.message };
  }
}

module.exports = { reply, handles, isMfgNumber, onFile, allowed };

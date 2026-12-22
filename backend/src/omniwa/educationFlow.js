// ---------------------------------------------------------------------------
// EDUCATION CHAT, STAGE BY STAGE (founder 2026-12-03, "Ai Agent Update Using Modules"): greeting and full name, then the screening ONE question at a time (qualification,
// academics, experience, location, salary, joining, documents), consent, and the Job Portal registration link. A question in between is answered and the owed one follows.
// Nothing is promised and nobody is pushed twice. Pure functions: the state is a small object the caller keeps.
// ---------------------------------------------------------------------------
const Confirm = require('./educationConfirm');
const Answers = require('./educationAnswers');
const REGISTER_LINK = 'https://teamlink.teamlinks.in/careers?ref=rwnuv2w';

const hasPhd = (a) => /ph\.?\s?d|doctorate/i.test(a.qualification || '');
// a Ph.D. still being done (founder 2026-12-22): asked when it completes, when the documents come and whether they can join meanwhile - never about publications or guided scholars
const PHD_ONGOING = /pursu|ongoing|on ?going|\bdoing\b|course ?work|registered|submitted|not (yet )?(complet|awarded|done|finished)|in progress|thesis|appearing|part[- ]?time|will (complete|finish)|expected|still/i;
const phdOngoing = (a) => hasPhd(a) && PHD_ONGOING.test(a.phd || (a.phd ? '' : a.qualification) || '');
const postGrad = (a) => /m\.?\s?tech|m\.?e\b|m\.?\s?sc|mca|mba|m\.?\s?pharm|m\.?\s?phil|ph\.?\s?d|\bm\.\s?a\b|\bma\b|\bm\.?\s?com\b/i.test(a.qualification || '');
const noTeaching = (a) => /fresher|^\s*(no|nil|none|0)\b|no (teaching )?experience|ledu/i.test(a.teaching || '');
const working = (a) => !/not working|not currently|resigned|relieved|available (now|to join)|^\W*(i am |iam )?((presently|currently) )?available\W*$|imm?[ei]d|ledu|fresher|^\s*no\b/i.test(a.working || '');
// "immediate" (however it is spelled) or "available to join" already says when: it is not asked again (founder 2026-12-11)
const NOW = /\bimm?[ei]d\w*|\basap\b|\bany ?time\b|\bavailable (to join|now)\b/i;
const readyNow = (a) => [a.notice, a.working].some((v) => NOW.test(String(v || '')) && !/\b(not|after)\b/i.test(String(v)));

// their B.Tech branch and year are already in what they said (2026-12-05: "btech ece" then "btech 2019" and it was asked again)
const toldUg = (a) => /\bb\.?\s?tech\W{0,4}(ece|cse|eee|it|mech\w*|civil|chem\w*|aiml|ai)\b/i.test(`${a.qualification || ''} ${a.passing || ''}`) && /\b(b\.?\s?tech|b\.?e|degree)\b[^,;\n]{0,25}(19|20)\d\d/i.test(`${a.qualification || ''}, ${a.passing || ''}`);

// NET / SET / SLET is asked of Humanities & Sciences postgraduates only (founder 2026-12-05), not of engineering, MBA, MCA or pharmacy
const hsSubject = (a) => postGrad(a) && !/m\.?\s?tech|m\.?e\b|mca|mba|pharm/i.test(a.qualification || '') && /english|math|physics|chemistry|botany|zoology|bio|statistic|economic|commerce|telugu|hindi|sanskrit|history|politic|sociology|psychology|humanities|h\s?&\s?s|m\.\s?a\b|\bma\b|m\.?\s?com/i.test(a.qualification || '');

// years of experience as they wrote it: "18 years", "18+", "18"
const yearsOf = (a) => Number((String((a && a.teaching) || '').match(/(\d{1,2})(\.\d)?\s*\+?\s*(years?|yrs?)\b/i) || String((a && a.teaching) || '').match(/^\s*(\d{1,2})(\.\d)?\s*\+?\s*$/) || [])[1]) || 0;
const senior = (a) => yearsOf(a) >= 15;
const SENIOR = ['name', 'teaching', 'qualification', 'salary', 'expected', 'ratification', 'notice', 'resume', 'consent'];

// WHICH QUESTION IS THIS THE ANSWER TO? (founder 2026-12-17: "they answer the earlier question and it is taken for the present one")
const AMOUNT_ONLY = /^\s*(?:rs\.?|inr|₹)?\s*(\d[\d,]{3,8}|\d{1,3}(\.\d+)?\s*(k|lpa|lakhs?|thousand))\s*(\/-)?\s*$/i;
const isMoney = (t) => AMOUNT_ONLY.test(t) && !/^\s*(19[5-9]\d|20[0-4]\d)\s*$/.test(t);
const YEARS_ONLY = /^\W*\d{1,2}(\.\d)?\s*\+?\s*(years?|yrs?)(\s+(of\s+)?(teaching\s+)?(experience|exp))?\W*$/i;
const SCORE_ONLY = /^\W*((19|20)\d\d\W{0,6})?\d{2}(\.\d+)?\s*(%|percent\w*)\W*((19|20)\d\d)?\W*$|^\W*((19|20)\d\d\W{0,6})?\d(\.\d{1,2})?\s*cgpa\W*$/i;
const MAIL_ONLY = /^\s*[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}\s*$/i;
/** -> [detail, value] when the text plainly belongs to another question than the one asked; else null. */
function otherAnswer(t, asked) {
  const v = String(t).trim();
  if (MAIL_ONLY.test(v)) return asked === 'email' ? null : ['email', v];
  if (YEARS_ONLY.test(v)) return ['teaching', 'dexp', 'industry', 'research', 'joining', 'notice', 'passing', 'ratification'].includes(asked) ? null : ['teaching', v];
  if (SCORE_ONLY.test(v)) return ['passing', 'ug', 'ratification'].includes(asked) ? null : ['passing', v];
  return null;
}

const WONT_MOVE = /\b(not|no|can'?t|cannot|won'?t|unable|don'?t)\b[^.?\n]{0,30}\breloca\w*|\breloca\w*\b[^.?\n]{0,25}\b(not|no|ledu|avvanu|avvalenu|cheyyanu|cheyanu|cheyyalenu|kaanu|kudaradu)\b|\b(location|place)\b[^.?\n]{0,15}\b(not ok\w*|not suitable|set avvadu|kudaradu|nacchaledu)\b|\bnot interested\b[^.?\n]{0,15}\b(location|place)\b|రీలొకేట్/i;

// [key, applies when, English, Tenglish]
const STEPS = [
  ['name', null, 'May I know your full name, please?', 'Mee full name cheppagalara?'],
  ['location', null, 'Which city are you in now, and which area?', 'Ippudu ee city lo, ee area lo untunnaru?'],
  ['teaching', null, 'How many years of teaching experience do you have? (Fresher is also fine)', 'Mee teaching experience entha? (Fresher ayina parledu)'],
  // founder 2026-12-17: current and expected salary are two questions, never one
  // a fresher has no current salary (founder 2026-12-18: "fresher annakaa malli current salary radhu"): it is not asked
  ['salary', (a) => !/\bfresher\b/i.test(a.teaching || ''), 'What is your current salary, monthly or yearly ("none" if you are not working)?', 'Mee current salary entha, monthly aa yearly aa (work cheyakapothe "none" anandi)?'],
  ['expected', null, 'What salary are you expecting? (per month or per year)', 'Meeru entha salary expect chesthunnaru? (monthly / yearly)'],
  ['qualification', null, 'May I know your highest qualification and specialization?', 'Mee highest qualification, specialization enti?'],
  ['phd', hasPhd, 'Is your Ph.D. completed or ongoing, and from which university?', 'Mee Ph.D. complete ayinda, ongoing aa? Ee university?'],
  ['research', (a) => hasPhd(a) && !phdOngoing(a), 'How many research publications (SCI / Scopus / UGC-CARE) do you have, and have you guided any Ph.D. scholars?', 'Mee research publications (SCI / Scopus / UGC-CARE) enni? Ph.D. scholars ki guide chesara?'],
  ['phdwhen', phdOngoing, 'In which year will your Ph.D. be completed, and when can we expect your Ph.D. documents (degree certificate)?', 'Mee Ph.D. ee year lo complete avutundi? Documents (degree certificate) ennallaku vastayi?'],
  ['phdjoin', phdOngoing, 'Are you ready to join while your Ph.D. is still ongoing?', 'Ph.D. chestunnappude join avvadaniki ready aa?'],
  // founder 2026-12-17: asked of candidates with 15+ years
  ['ratification', (a) => senior(a), 'In which year was your ratification completed? (say "no" if not ratified)', 'Mee ratification ee year lo complete ayindi? (avvakapothe "no" anandi)'],
  ['netset', hsSubject, 'Have you qualified NET / SET / SLET? If yes, which subject and year?', 'NET / SET / SLET qualify ayyara? Ayite ee subject, ee year?'],
  ['passing', null, 'Which year did you complete it, and with what percentage / CGPA?', 'Ee year lo complete chesaru? Percentage / CGPA entha?'],
  ['ug', (a) => postGrad(a) && !toldUg(a), 'What is your B.Tech / degree specialization and passing year?', 'Mee B.Tech / degree specialization, passing year enti?'],
  ['industry', noTeaching, 'Do you have any industry or corporate work experience?', 'Industry / corporate experience emaina unda?'],
  ['preferred', null, 'Which location would you prefer for your next job?', 'Next job ki ee location prefer chestaru?'],
  ['working', null, 'Are you currently working, or presently available to join?', 'Ippudu work chesthunnara, leda join avvadaniki available aa?'],
  ['notice', working, 'What is your notice period, and is an early release possible?', 'Mee notice period entha? Early release possible aa?'],
  ['joining', (a) => !readyNow(a), 'If you are selected, how soon can you join? (earliest date)', 'Select ayite enni rojullo join avvagalaru? (earliest date)'],
  ['docs10', null, 'Do you have your 10th and Intermediate original certificates and marks memos?', 'Mee 10th, Inter original certificates, marks memos unnaya?'],
  ['docsug', null, 'Do you have your B.Tech / degree marks memos, PC, CMM and Original Degree (OD)?', 'Mee B.Tech / degree memos, PC, CMM, OD unnaya?'],
  ['docspg', postGrad, 'Do you have your M.Tech / PG marks memos, PC, CMM and OD (and Ph.D. certificate, if any)?', 'Mee M.Tech / PG memos, PC, CMM, OD (Ph.D. certificate unte adi kooda) unnaya?'],
  ['docsexp', (a) => !noTeaching(a), 'Do you have your previous experience certificates and relieving letters?', 'Mee experience certificates, relieving letters unnaya?'],
  ['email', null, 'May I have your email ID, please?', 'Mee email ID cheppandi?'],
  // founder 2026-12-08: "resume pampinchandi ani adagadam ledu"
  ['resume', null, 'Please send your resume here as a PDF or Word file. (If it is not ready now, you can send it later.)', 'Mee resume ikkade PDF / Word file ga pampandi. (Ippudu ready lekapothe tarvata pampavachu.)'],
  // what we hold is shown above this question (founder 2026-12-05)
  ['confirm', null, 'Are these details correct? Reply Yes, or send the correct one (example: Location: Guntur).', 'Ee details anni correct ga unnaya? Correct ayite Yes anandi, tappu unte correct detail pampandi (example: Location: Guntur).'],
  ['consent', null, 'May we save your details in our candidate database to contact you for suitable openings? (Yes / No)', 'Suitable openings kosam mee details maa database lo save cheyyochaa? (Yes / No)'],
  // after consent (founder 2026-12-04: an interested candidate must not be lost): which open role, and when they can attend. Never picked by nextKey.
  ['interview', () => false, 'Which of these would you attend an interview for, and which day and time suit you?', 'Veetilo deniki interview attend avutaru? Ee roju, ee time meeku veelu?'],
];

const START = /^\s*(1|hi|hii+|hello|hey|yes|yes\s*(please|sir|madam|andi|i am|interested)[\s\S]{0,20}|interested|i am interested|i'm interested|i am looking for a job|looking for (a )?job|i saw your job[\s\S]{0,40}|(please )?share (the )?job details|avunu|avnu|haan|ha|అవును|ఆసక్తి ఉంది)\s*[.!]*\s*$/i;
// real candidates write it many ways: "YES IAM INTERESTED", "i'm intrested sir", "I am looking for associate professor position" (founder 2026-12-04: the chat did not start)
const WANTS = /\b(interested|intrested|intersted|interest undi|looking for)\b/i;
// "Hello" then "Yes" arrive as one input (2026-12-05: the questions did not start and the model promised an interview): every line a greeting or a yes starts them
const opener = (t) => { const lines = String(t).split(/\n+/).map((l) => l.replace(/[\s,]+(sir|madam|mam|andi)\s*[.!]*\s*$/i, '').trim()).filter(Boolean); return !!lines.length && lines.every((l) => START.test(l)); };
const starts = (t) => opener(t) || START.test(t) || (t.length <= 120 && WANTS.test(t) && !/\b(not|no)\b|\?/i.test(t));
const APPLY = /\bhow\b[^.]{0,25}\b(apply|aply|aplly|register)\b|\b(apply|aply|aplly|register)\b[^.]{0,25}\b(how|ela|elaa)\b|\b(ela|elaa)\b[^.]{0,15}\bapply\b|^\s*(i want to )?apply\s*[.!]*\s*$/i;
// they lean to IT ("IT lo interest", "teaching and IT both"): not the branch "M.Tech IT", which has none of these words
const LEANS_IT = /\b(interest\w*|intrest\w*|prefer\w*|looking|want|chestaa?nu|kavali)\b[^.]{0,30}\b(it (field|job|jobs|industry|sector|side|company)|software|in it\b)|\b(it (field|job|jobs|industry|sector|side)|software( job| field| side)?|\bit lo)\b[^.]{0,30}\b(interest\w*|intrest\w*|prefer\w*|undi|kavali|chestaa?nu)|\bboth\b[^.]{0,30}\b(it|teaching)\b|\bteaching\b[^.]{0,20}\b(and|or)\s+it\b|\bit lo+\b[^.]{0,30}\w*(ntere?st|undi|kavali)|^\s*it\s+(interest|intrest)/i;
// IT named as the other role they want ("IT sector - software developer role")
const IT_ROLE = /\b(it|software|developer|development|coding|programm\w*|full ?stack|java|python|testing|tester|data (science|analyst|engineer)|web|cloud|devops|mnc)\b/i;
const NOT_INTERESTED = /\bnot looking (for )?(a |any )?(job|change)\b(?!\s+(in|at|as)\b)|\b(not\s*interested|no\s*thanks|don'?t\s*want|do not want|interest\s*ledu|interested\s*(ga\s*)?(le|ledu)|vaddu|vaddandi|nahi chahiye)\b|^\s*(2|no)\s*[.!]*\s*$|ఆసక్తి లేదు|వద్దు/i;
const QUESTION = /\?\s*$|^\s*(what|where|when|how|which|why|who|can|could|do|does|is|are|will|would|shall|any|tell me|send)\b|\b(enti|entha|enta|ekkada|elaa?|eppudu|evaru|unda|undha|cheppandi|chepandi|cheppu|kavali)\b|\b(em|emi|emiti)\s+(undi|undhi|unnayi|unnai|untundi|chestaru|chestunnaru|kavali|ivvali|cheyyali|adugutunnaru)\b|\b(enduku|emundi|emundhi|emiti)\b|ఎంత|ఎక్కడ|ఏంటి|ఏమి/i;
const TENGLISH = /\b(meeru|miru|mee|mii|andi|ledu|chestara|cheppandi|ekkada|unda|undi|undhi|naku|naaku|kavali|ela|enti|entha|avunu|vaddu|chesthunnanu|ayyanu|sare)\b|[ఀ-౿]/i;
// "naa details mii database lo em undhi" (founder 2026-12-08: it was taken as their city and the next question came): what we hold is shown, then the owed question
const MY_DETAILS = /\b(naa|na|my|mana)\b[^?\n]{0,15}\b(details|data|info\w*|profile)\b[^?\n]{0,40}\b(em|emi|enti|emundi|emundhi|unnay\w*|undhi|undi|what|have|show|chupinch\w*|cheppandi)\b|\bwhat (details|data|information) (do|did) you (have|keep|save)\b/i;

// a doubt we can answer honestly: one reason, no pressure, nothing promised
const OBJECTIONS = [
  [/\b(salary|pay|package)\b[^?]*\b(low|less|takkuva|kam)\b|\b(low|less|takkuva)\b[^?]*\b(salary|pay)\b/i, 'I understand. The final salary is decided by the college from your experience and interview. We can share your expectation with the college; there is no charge for you.', 'Ardham ayindi andi. Final salary mee experience, interview batti college decide chesthundi. Mee expectation college ki cheptamu; meeku ye charge undadu.'],
  [/\b(far|dooram|distance|relocat\w*|too long)\b/i, 'I understand. Tell us your preferred location and we will check suitable college requirements there too. Accommodation depends on the college and we share only confirmed details.', 'Ardham ayindi andi. Meeku kavalsina location cheppandi, akkada requirements kuda chustamu. Accommodation college batti untundi, confirm ayinadi matrame cheptamu.'],
  [/\b(busy|later|tarvata|taruvata|not now|ippudu kaadu|time ledu)\b/i, 'No problem. You can reply whenever you are free; it takes only a few short questions.', 'Parledu andi. Meeku time unnappudu reply cheyyandi; konni chinna questions matrame.'],
];

// the buttons of a promotion, as they arrive (25 characters at most, so "Interested in other dep") and as people type them
const OTHER_DEPT = /\b(interest\w*|intrest\w*|intersted|looking)\b[^.?\n]{0,15}\b(other|another|different|vere|any)\s+(dep\w*|dept|branch|subject|stream)\b|^\s*(other|another|different)\s+(dep\w*|dept|branch)\s*[.!]*\s*$/i;
const OTHER_JOB = /\b(interest\w*|intrest\w*|intersted|looking)\b[^.?\n]{0,15}\b(other|another|different|vere)\s+(jobs?|roles?|posts?|positions?|openings?|field)\b|^\s*(other|another|different)\s+(jobs?|roles?|posts?|openings?)\s*[.!]*\s*$/i;
const CALL_ME = /\b(call me|call back|callback|please call|give (me )?a call|talk to (hr|someone|a person|you)|speak (to|with) (hr|someone|a person)|call cheyy?\w*)\b/i;

const ROLE_WORDS = /guest|school|\bit\b|non|teach|faculty|\bhr\b|account|pharm|medical|nurs|lab|admin|professor|lecturer|manufactur|production|software|developer|market|sales|engineer/i;
// an answer to "which one, which day and time?": a number of the list, a role, a day, a time, or a plain yes
const NAMES_A_SLOT = /^\s*[1-6](?![\d%])|\d{1,2}([:.]\d{2})?\s*(a\.?m|p\.?m|ki\b|o'?\s?clock)|\d{1,2}[:.]\d{2}|\b(today|tomorrow|repu|ivala|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|morning|afternoon|evening|night|udayam|sayantram|any ?(day|time)|first|second|third|faculty|professor|teacher|lecturer|cse|ece|m\.?tech|yes|ok|okay|all|both|avunu|sare)\b/i;
// a question without a question mark (2026-12-05: "First let me know what job opportunities you have" was taken as their name): answered first, then our question
// "share me the position and college details", "first share this" (founder 2026-12-07: taken as their email answer) are asks too
const ASKING = /\b(let me know|may i know|can i know|could you (tell|share|explain)|tell me|(i )?want to know|please (share|explain|tell)|explain|(first |pls |please )?(share|send|give) (me|us|the|those|these|this|that|details|position|job|list)\b)\b|\b(what|which|where|when|why|how)\b(?!\s+(is|i|we)\b)/i;
// "this job is fine": an answer to our "this job role, or another role / industry?"
const STAY = /^\s*(ok|okay|okk+|k|yes|ya|yeah|sure|fine|sare|sari|avunu|avnu|interested|i am interested|i'?m interested|this (one|job|role)|same( (job|role))?|ee (job|role)( (chalu|ok|kavali))?|idhe|ide|this job is (fine|ok|okay))(\s+(sir|madam|mam|andi|only|chalu))?\s*[.!👍🙏]*\s*$/i;
// a file sent on WhatsApp reaches us as "[Document: name.pdf]" (routes/webhooks.js, utils/waChats.mediaWords)
const FILE = /^\s*\[Documents?: [^\]]*\]\s*$|\.(pdf|docx?)\b/i;
const RESUME_SENT = /^sent:/;
// "not looking for engineering college", "I don't want teaching": the field they turn down (never a field to search)
const NOT_THIS = /\b(?:not|no|dont|don'?t|do not|never)\b(?:\s+\w+){0,2}?\s+(?:looking|interested|want(?:ed)?|need|prefer|like)\s+(?:for|in|to do|to work in|a|an|the)?\s*([a-z][a-z .&/-]{2,40}?)\s*[.!]*$/i;
// "send you later" is a promise, not a question (founder 2026-12-12: it got the "we cannot guarantee" line)
const SENDS_LATER = /^\s*(ok(ay)?[\s,.]+)?((i\s*('ll|will|shall|can)?|will|shall)\s+)?(send|share|forward)\b(?!\s+(me|us)\b)[^?]*\b(later|tomorrow|evening|tonight|night|soon|after\w*)\b[^?]*$/i;
const isQuestion = (t) => !SENDS_LATER.test(String(t || '')) && (QUESTION.test(String(t || '')) || ASKING.test(String(t || '')));
const say = (te, en, tel) => (te ? tel : en);
// THE OTHER DEPARTMENTS (spec "360 AI Recruitment Agent", 2026-12-09, sections 6.3-6.5 and 19.4): a candidate who picked a Doctor / Nurse / Pharmacy, IT, Manufacturing or
// other-industry role is asked about THAT role, never about teaching, Ph.D., NET or college documents. answers.dept says which; answers.role is the role they picked.
const DEPT_STEPS = {
  Medical: [
    ['registration', null, 'Do you hold the professional registration / licence this role needs (for example the State Medical, Nursing or Pharmacy Council)? (Yes / No / Renewal in progress)', 'Ee role ki kavalsina professional registration / licence (State Medical, Nursing, Pharmacy Council) mee daggara undaa? (Yes / No / Renewal lo undi)'],
    ['dexp', null, 'How many years of relevant experience do you have in this role, and at which hospital or institution?', 'Ee role lo mee relevant experience entha, ee hospital / institution lo?'],
  ],
  IT: [
    ['dexp', null, 'How many years of relevant IT experience do you have?', 'Mee relevant IT experience entha?'],
    ['stack', null, 'Which technologies do you mainly work on, and what was your most recent project?', 'Meeru ekkuvaga ee technologies meeda panichestaru, mee latest project enti?'],
  ],
  Manufacturing: [
    ['dexp', null, 'How many years of relevant experience do you have, and in which industry or plant?', 'Mee relevant experience entha, ee industry / plant lo?'],
    ['plant', null, 'Which machines, processes or systems have you worked on?', 'Ee machines / processes / systems meeda panichesaru?'],
    ['shift', null, 'Which shift can you work: day, night or rotational?', 'Ee shift cheyyagalaru: day, night, rotational?'],
  ],
  Other: [
    ['dexp', null, 'How many years of relevant experience do you have in this role?', 'Ee role lo mee relevant experience entha?'],
    ['stack', null, 'Which skills or tools do you use in this role?', 'Ee role lo ee skills / tools vadutaru?'],
  ],
};
const DEPT_ORDER = ['name', 'location', 'qualification', 'passing', '@dept', 'salary', 'expected', 'preferred', 'working', 'notice', 'joining', 'email', 'resume', 'confirm', 'consent'];
const ALL_STEPS = [...STEPS, ...Object.values(DEPT_STEPS).flat()];
const stepOf = (key, dept) => (dept && DEPT_STEPS[dept] && DEPT_STEPS[dept].find((s) => s[0] === key)) || STEPS.find((s) => s[0] === key) || null;
const nextKey = (answers) => {
  const dept = answers && answers.dept;
  if (dept && DEPT_STEPS[dept]) {
    for (const k of DEPT_ORDER) {
      for (const key of k === '@dept' ? DEPT_STEPS[dept].map((x) => x[0]) : [k]) {
        const st = stepOf(key, dept);
        if (answers[key] === undefined && (!st[1] || st[1](answers))) return key;
      }
    }
    return null;
  }
  // 15+ years (founder 2026-12-17): after name and qualification only the two salaries, ratification, notice period and resume (consent to keep the details stays)
  const short = senior(answers || {});
  if (short) return SENIOR.find((key) => answers[key] === undefined) || null;
  const s = STEPS.find(([key, when]) => answers[key] === undefined && (!when || when(answers)));
  return s ? s[0] : null;
};
const ask = (key, te, state) => {
  const s = stepOf(key, state && state.answers && state.answers.dept);
  if (!s) return '';
  const q = s[te ? 3 : 2];
  if (key !== 'confirm' || !state) return q;
  return `${te ? 'Maa daggara unna mee details:' : 'These are the details we have:'}\n${Confirm.summary(state.answers, state.record)}\n\n${q}`;
};

// both figures given to the first question: "expected" is not asked again (the summary shows them apart)
function bothSalaries(a) {
  const v = String(a.salary || '');
  if (a.expected === undefined && /expect/i.test(v) === /current|present|drawing/i.test(v) && (v.match(/\d[\d,.]*/g) || []).length > 1) a.expected = '';
}

// the next step of the IT / Software talk (see turnOnce)
function itNext(s, te) {
  s.key = null;
  if (!s.answers.qualification) { s.itStep = 'qual'; return { reply: say(te, 'May I know your highest qualification and specialization?', 'Mee highest qualification, specialization enti?'), state: s }; }
  if (s.answers.itExperience === undefined) { s.itStep = 'exp'; return { reply: say(te, 'How many years of experience do you have in the IT / Software industry? (Fresher is also fine)', 'IT / Software industry lo mee experience entha? (Fresher ayina parledu)'), state: s }; }
  if (!s.itPitched) {
    s.itPitched = true;
    s.itStep = 'phd';
    const pg = postGrad(s.answers);
    const doctor = hasPhd(s.answers) || /\bph\.?\s?d\b/i.test(s.answers.qualification || '');
    const askEn = pg && !doctor ? 'Have you done a Ph.D.? Are you looking for Visiting Faculty or a full-time position?' : 'Are you looking for Visiting Faculty or a full-time position?';
    const askTe = pg && !doctor ? 'Meeru Ph.D. chesara andi? Visiting Faculty ga chustunnara, leda full-time position aa?' : 'Visiting Faculty ga chustunnara, leda full-time position aa?';
    const payEn = 'Monthly salary (freshers: about ₹25,000-30,000 in AP, ₹30,000-35,000 in Hyderabad)';
    const payTe = 'Monthly salary (freshers: AP lo sumaru ₹25,000-30,000, Hyderabad lo ₹30,000-35,000)';
    return { reply: say(te, `Thank you. We also hire for IT / Software requirements. There are none at present, but as you are interested, we will tell you when one matching your profile comes to us. Please register here:\n${REGISTER_LINK}\n\nAbout IT right now:\n• Layoffs in many companies\n• AI tools are reducing entry-level coding work\n\nCollege teaching is a much steadier career:\n• Fixed academic hours\n• ${payEn}\n• Growth with experience, research and a Ph.D.\n\n${askEn}`,
      `Thanks andi. Maa daggara IT / Software requirements ki kooda hiring chestamu. Prastutaniki levu, kaani meeku interest undi kabatti, mee profile ki taggadi vachinappudu cheptamu. Ikkada register cheyyandi:\n${REGISTER_LINK}\n\nIppudu IT lo:\n• Chala companies lo layoffs\n• AI tools valla entry-level coding jobs taggutunnayi\n\nCollege teaching chala stable career:\n• Fixed academic timings\n• ${payTe}\n• Experience, research, Ph.D. tho career growth\n\n${askTe}`), state: s, link: REGISTER_LINK };
  }
  s.itStep = null;
  if (!s.done) s.key = nextKey(s.answers);
  return { reply: `${say(te, 'Thank you, noted.', 'Thanks andi, note chesamu.')}${s.key ? ` ${ask(s.key, te, s)}` : ''}`, state: s };
}

// nothing open in IT / Software (founder 2026-12-12: not a bare "we have no IT opening"): we do hire for it, none at present, and we will tell them. null = not IT
const itNone = (role, te) => (IT_ROLE.test(String(role || ''))
  ? say(te, 'We also hire for IT / Software requirements. There are none at present, but as you are interested, we will tell you when one matching your profile comes to us.', 'Maa daggara IT / Software requirements ki kooda hiring chestamu andi. Prastutaniki levu, kaani meeku interest undi kabatti, mee profile ki taggadi vachinappudu cheptamu.')
  : null);

const REGISTERED = /\b((already|have|i'?ve)\s+(already\s+)?register(ed)?|i\s+registered|register(ed)?\s+already|registration\s+(is\s+)?(done|completed)|register(ed)?\s*(ayyanu|ayya|ayipoy\w*|chesanu|chesaanu|chesa|chesam|done))\b/i;
const NOT_REGISTERED = /\b(not|nurse|pharmacist|council|ledu|leadu|kaaledu)\b|n't\b/i;

// not now, in any words (founder 2026-12-12: "i will apply it soon" was asked for a PDF again)
const SAYS_LATER = /\b(later|soon|busy|tarvata|taruvata|not (ready|now|available)|don'?t have|no resume|ledu|leadu|repu|tomorrow|tonight|evening)\b|\b(i\s*('ll|will|shall)|will)\s+(send|share|apply|submit|upload|give)\b|\bpamp(utha\w*|istha\w*|ista\w*)\b|^\s*(no|nope)\s*[.!]*\s*$/i;

const VOLUNTEERED = [
  ['qualification', /\b(m\.?\s?tech|b\.?\s?tech|ph\.?\s?d|m\.?\s?sc|mba|mca|m\.?\s?pharm)\b/i],
  ['teaching', /\bfresher\b|\b\d+\+?\s*(years?|yrs?)\b[^.\n]{0,20}\b(teaching|experience|exp)\b|\bexperience\b[^.\n]{0,15}\b\d+\s*(years?|yrs?)\b/i],
  ['salary', /\b\d+(\.\d+)?\s*(lpa|lakhs?)\b|\bsalary\b[^.\n]{0,25}\d/i],
  ['location', /\b(i am (from|in|at)|iam (from|in|at)|staying (in|at)|living (in|at)|residing (in|at))\b/i],
];

/**
 * One turn. state: { campaignId, key, answers, declined, done } (or empty). null = the ordinary answering takes this message (a question, or a chat that has not
 * started). Otherwise { reply, state, handoff?, notInterested? }.
 */
const LATE_LABEL = { salary: ['current salary', 'Current salary'], expected: ['expected salary', 'Expected salary'], location: ['current location', 'Current location'], preferred: ['preferred location', 'Preferred location'], teaching: ['teaching experience', 'Teaching experience'], qualification: ['qualification', 'Qualification'], passing: ['passing year and percentage', 'Passing year, percentage'], notice: ['notice period', 'Notice period'], joining: ['joining time', 'Joining time'] };
const LATE_KEYS = Object.keys(LATE_LABEL);
const SAYS_EXPECT = /expect|kavali|kosam/i;
const SAYS_CURRENT = /current|present|drawing|ippud|ippati/i;
/** A figure with its period when the text shows it (thousands = monthly, lakhs = yearly). */
const lateValue = (key, t) => {
  if (key !== 'salary' && key !== 'expected') return String(t).trim().slice(0, 300);
  const period = /month|annum|annual|year|\byrs?\b|lpa|\bp\.?\s?[ma]\b|\bctc\b|nela|samvatsar/i.test(t) ? '' : /lakh|\blacs?\b|\d\s*l\b|\d,\d{2},\d{3}|\d{6,}/i.test(t) ? ' (per year)' : /\d\s*k\b|thousand|\bvelu\b|(?<![\d,.])\d{1,2},?\d{3}(?![\d,])/i.test(t) ? ' (per month)' : '';
  return `${String(t).trim().slice(0, 280)}${period}`;
};
/** The earlier question this text answers, while another one (`asked`) is open; null when it is not one. */
function lateKey(t, asked, answers) {
  const v = String(t).trim();
  const blank = LATE_KEYS.filter((k) => k !== asked && answers[k] === '');
  // an amount: the earlier salary question that was left blank; with both (or none) blank, or the open one being a salary, the old "current or expected?" stays
  const bare = v.replace(/\b(my|is|am|i|expecting|expected|expect|current|presently|present|salary|drawing|now|please|rs|inr|per|month|monthly)\b/gi, ' ').replace(/[:=,.\s]+/g, ' ').trim();
  if (isMoney(bare) && !['salary', 'expected', 'passing', 'ratification', 'research', 'ug'].includes(asked)) {
    if (SAYS_EXPECT.test(v) !== SAYS_CURRENT.test(v) && blank.includes(SAYS_EXPECT.test(v) ? 'expected' : 'salary')) return SAYS_EXPECT.test(v) ? 'expected' : 'salary';
    const money = blank.filter((k) => k === 'salary' || k === 'expected');
    return money.length === 1 ? money[0] : null;
  }
  if (isMoney(bare) || MAIL_ONLY.test(v) || YEARS_ONLY.test(v) || SCORE_ONLY.test(v) || Answers.isNoise(v) || Answers.isFiller(v)) return null;
  if (Answers.check(asked, v)) return null; // it fits the open question: it is that answer
  for (const k of blank.filter((x) => x !== 'salary' && x !== 'expected').reverse()) if (Answers.check(k, v)) return k;
  return null;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The name of this month in India (or the next one). */
const monthName = (plus = 0) => MONTH_NAMES[(new Date(Date.now() + 19800000).getUTCMonth() + plus) % 12];
// a month and no date: "this month", "next month", "end of the month", "within a month"
const MONTH_ONLY = /\b(this|current|next|coming|end of( the| this)?|within( a| the| this| one)?|by (the )?end of( the| this)?)\s+month\b|\bmonth[- ]?end\b|\bee nela(lo)?\b|\bvache nela(lo)?\b/i;

function turnOnce(input, state, campaignId, record) {
  const t = String(input || '').trim();
  // A new promotion in the MIDDLE of the questions keeps the place (2026-12-04: the same question came again and again); a fresh "yes" to it, or a finished chat, starts over.
  const same = state && (state.campaignId === (campaignId || null) || ((state.key || state.field || state.resumeAsk) && !starts(t)));
  // a "yes" to a NEW promotion is a fresh application for THIS job (founder 2026-12-08: "candidate kothaga vachina vallu ani anukoni chat cheyyu"): every detail is asked again, once
  const fresh = !same && starts(t);
  const s = same ? { ...state, campaignId: campaignId || null, answers: { ...(state.answers || {}) } } : { campaignId: campaignId || null, key: null, answers: fresh ? {} : { ...((state && state.answers) || {}) } };
  const te = TENGLISH.test(t) || !!s.te;
  s.te = te;
  bothSalaries(s.answers); // chats from before 2026-12-17 gave both in one answer
  if (record) s.record = record;
  if (record && record.email && s.answers.email === undefined) s.answers.email = record.email;
  const owed = () => (s.key ? ask(s.key, te, s) : '');

  // "I have registered" (founder 2026-12-12): thanked, told we will update them, and the talk goes on
  if (((REGISTERED.test(t) && !NOT_REGISTERED.test(t)) || (s.registerAsk && !s.key && /^\s*(yes|done|avunu|ayyanu|ayindi|chesanu)(\s+(sir|madam|andi))?\W*$/i.test(t))) && !isQuestion(t)) {
    if (s.resumeAsk) { s.resumeAsk = false; if (!s.done) s.key = nextKey(s.answers); }
    s.answers.registered = 'yes';
    return { reply: `${say(te, 'Thank you for registering. We will update you here about your details and your upcoming interview.', 'Register ayinanduku thanks andi. Mee details, interview gurinchi ikkade update chestamu.')}${s.key ? `\n\n${ask(s.key, te, s)}` : ''}`, state: s };
  }
  // the time they will send the resume (asked below): noted for the team, and the questions go on
  if (s.resumeAsk && !isQuestion(t) && !NOT_INTERESTED.test(t)) {
    s.resumeAsk = false;
    s.answers.resumeTime = t.slice(0, 120);
    if (!s.done) s.key = nextKey(s.answers);
    return { reply: `${say(te, 'Okay, noted. Our team will check with you then.', 'Sare andi, note chesamu. Aa time ki maa team adugutundi.')}${s.key ? `\n\n${ask(s.key, te, s)}` : ''}`, state: s, handoff: `Education candidate will send the resume later: ${t.slice(0, 120)}` };
  }

  // the promotion's buttons (founder 2026-12-08): "Interested in other dep(artment)" / "Interested in other job" each start their own talk; their next answer is searched
  // in the ATS (the field branch below) and the screening follows. "Interested" and "Not interested" go on as before.
  if (OTHER_DEPT.test(t)) {
    return { reply: say(te, 'Sure. Which department are you interested in? (for example CSE, ECE, EEE, Mechanical, Civil, MBA, MCA, Maths / Physics / Chemistry / English, Pharmacy)\nTell me and I will check what is open there now.', 'Tappakunda andi. Ee department lo interest undi? (example: CSE, ECE, EEE, Mechanical, Civil, MBA, MCA, Maths / Physics / Chemistry / English, Pharmacy)\nCheppandi, akkada ippudu open ga unnavi chusi cheptamu.'), state: { ...s, key: null, done: false, field: true, askedRole: true, wants: 'department' } };
  }
  if (OTHER_JOB.test(t)) {
    return { reply: say(te, 'Sure. Which job role are you looking for? (Guest Faculty, Assistant / Associate Professor, School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)\nTell me and I will check what is open now.', 'Tappakunda andi. Ee job role kosam chustunnaru? (Guest Faculty, Assistant / Associate Professor, School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)\nCheppandi, ippudu open ga unnavi chusi cheptamu.'), state: { ...s, key: null, done: false, field: true, askedRole: true, wants: 'role' } };
  }
  if (MY_DETAILS.test(t)) {
    const held = Confirm.summary(s.answers, s.record);
    const head = held
      ? `${say(te, 'These are the details you have given us in this chat:', 'Ee chat lo meeru ichina details ivi andi:')}\n${held}\n${say(te, 'We use them only to find suitable openings for you, and we share them with a college only with your consent.', 'Veetini meeku suitable openings chudadaniki matrame vaadutamu; mee consent tho matrame college ki pamputamu.')}`
      : say(te, 'We do not have any of your details from this chat yet. We use them only to find suitable openings for you.', 'Ee chat lo mee details inka emi maa daggara levu andi. Veetini meeku suitable openings chudadaniki matrame vaadutamu.');
    return { reply: `${head}${owed() ? `\n\n${owed()}` : ''}`, state: s };
  }
  // they will not move (founder 2026-12-17): the portal link, a notification when something comes up, and silentRemind.js asks whether they registered
  if (WONT_MOVE.test(t) && !isQuestion(t)) {
    s.registerAsk = true;
    s.portalSent = true;
    if (s.key === 'preferred') { s.answers.preferred = t.slice(0, 200); s.key = nextKey(s.answers); }
    const head = say(te, 'No problem. Please register on our TeamLink Job Portal. When a vacancy matches your profile and location, you will get a notification:', 'Parledu andi. Maa TeamLink Job Portal lo register avvandi. Mee profile, location ki taggadi vacancy vasthe meeku notification vasthundi:');
    return { reply: `${head}\n${REGISTER_LINK}${s.key ? `\n\n${ask(s.key, te, s)}` : ''}`, state: s, link: REGISTER_LINK };
  }
  if (CALL_ME.test(t) && !s.callAsked) {
    return { reply: say(te, 'Sure. Our HR team will call you on this number. What time suits you today or tomorrow?', 'Tappakunda andi. Maa HR team ee number ki call chestundi. Ivala leda repu ee time meeku veelu?'), state: { ...s, callAsked: true }, handoff: 'An education candidate asked for a call' };
  }
  if (s.callAsked === true && !s.key && !isQuestion(t) && NAMES_A_SLOT.test(t)) {
    return { reply: `${say(te, 'Thank you, noted. Our HR team will call you then.', 'Thanks andi, note chesamu. Aa time ki maa HR team call chestundi.')}${owed() ? `\n\n${owed()}` : ''}`, state: { ...s, callAsked: 'done', answers: { ...s.answers, callTime: t.slice(0, 120) } }, handoff: `Call the education candidate: ${t.slice(0, 120)}` };
  }

  // "how to apply?": the way in, and the first question
  if (APPLY.test(t) && !s.field) {
    if (!s.key && !s.done) s.key = nextKey(s.answers || {});
    return { reply: `${say(te, 'You can apply here: answer a few short questions in this chat, or register on our TeamLink Job Portal:', 'Ila apply cheyyavachu: ikkada konni chinna questions ki answer ivvandi, leda maa TeamLink Job Portal lo register avvandi:')}\n${REGISTER_LINK}${owed() ? `\n\n${owed()}` : ''}`, state: s, link: REGISTER_LINK };
  }
  // honest comparison, once: nothing is claimed that we cannot stand behind (no "no one is ever removed", no IT opening we do not have)
  // founder 2026-12-08: an IT answer to "which other role?" ("IT sector - software developer role") gets this talk too, with what is happening in IT now and why
  // teaching is a good career; still nothing we cannot stand behind (no "guaranteed job", the salary is the approved range and the college decides)
  // IT / SOFTWARE INDUSTRY (founder 2026-12-12): qualification, then experience, then "no IT / software openings now - register on the portal", the honest talk for
  // teaching, and "Ph.D.? visiting or full time?"; the screening goes on after that answer
  if (s.itStep) {
    if (NOT_INTERESTED.test(t) && !(s.itStep === 'phd' && /^\s*no\b/i.test(t))) s.itStep = null;
    else if (isQuestion(t)) return null;
    else {
      if (s.itStep === 'qual') s.answers.qualification = t.slice(0, 200);
      else if (s.itStep === 'exp') s.answers.itExperience = t.slice(0, 200);
      else {
        if (postGrad(s.answers) && !hasPhd(s.answers) && !/\bph\.?\s?d\b/i.test(s.answers.qualification || '')) s.answers.phd = t.slice(0, 200);
        s.answers.jobType = t.slice(0, 200);
      }
      return itNext(s, te);
    }
  }
  if ((LEANS_IT.test(t) || (s.field && IT_ROLE.test(t))) && !s.itTalked) {
    s.itTalked = true;
    s.field = false;
    const first = itNext(s, te);
    const lead = say(te, 'I understand your interest in the IT / Software industry.', 'IT / Software industry meeda mee interest ardham ayindi andi.');
    return { ...first, reply: `${lead}\n${first.reply}`, showOpen: true, itLean: true };
  }
  // our "this job role, or another role / industry?" after their "okay" (founder 2026-12-08): staying with this job ends the talk; another role is searched in the ATS
  if (s.field && s.wants === 'check') {
    const back = { ...s, field: false, askedRole: false, wants: null };
    if (STAY.test(t)) return { reply: say(te, 'Okay, noted. Our team will update you here about the next step for this job. You can ask any question here anytime.', 'Sare andi, note chesamu. Ee job next step gurinchi maa team ikkade update chestundi. Emaina question unte eppudaina adagandi.'), state: back };
    if (isQuestion(t)) return null;
    if (!NOT_INTERESTED.test(t)) return { reply: '', search: t, checked: true, state: { ...back, answers: { ...s.answers, field: t.slice(0, 200) } } };
  }
  if (s.field && OBJECTIONS.some(([re]) => re.test(t))) { s.field = false; s.key = nextKey(s.answers || {}); } // they gave a reason, not a field
  if (s.field && /^\s*(salary|location|timing|timings)\s*[.!]*\s*$/i.test(t)) {
    s.field = false; s.key = nextKey(s.answers || {});
    return { reply: `${say(te, 'Thank you for telling me. Share your expectation and we will look for a college that fits it; you decide only after seeing the offer.', 'Cheppinanduku thanks andi. Mee expectation cheppandi, daaniki taggattu college chustamu; offer chusaake meeru decide cheyyavachu.')}${s.key ? ` ${ask(s.key, te, s)}` : ''}`, state: s };
  }
  // "No, actually I am not looking for engineering college" (founder 2026-12-08: engineering openings came back): what they do NOT want is not searched;
  // we ask which other role or industry they want, and those words are kept out of every list we show them
  const notThis = s.field && t.match(NOT_THIS);
  if (notThis && !/^(a |any |this |the )?(jobs?|work|change|anything|it|this|that|now)\b/i.test(notThis[1])) {
    const what = notThis[1].replace(/\s+(jobs?|roles?|side|field|posts?|openings?)$/i, '').trim();
    const avoid = [...new Set([...(s.avoid || []), ...what.toLowerCase().split(/[\s/&,-]+/).filter((w) => w.length > 3 && !/^(college|colleges|jobs?|role|field|side|work)$/.test(w))])].slice(0, 8);
    return { reply: say(te, `Understood, not ${what}. Which job role or industry would you like instead? (for example School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)\nTell us, and we will check what we have and let you know.`, `Ardham ayindi andi, ${what} vaddu. Mari ee job role / ee industry lo job kavali? (example: School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)\nCheppandi, maa daggara unnayo chusi cheptamu.`), state: { ...s, askedRole: true, wants: s.wants || 'role', avoid } };
  }
  if (s.field && !NOT_INTERESTED.test(t) && !s.askedRole && !ROLE_WORDS.test(t)) {
    return { reply: say(te, 'Noted. Is there another job role you would be interested in? Tell me the role and I will check what is open.', 'Note chesamu andi. Vere ee job role meeda interest undha? Role cheppandi, open ga unnavi chusi cheptamu.'), state: { ...s, askedRole: true, answers: { ...s.answers, reason: t.slice(0, 200) } } };
  }
  if (s.field && !NOT_INTERESTED.test(t)) { // they told us which other field they want: show what is open there (the caller reads the ATS) and carry on
    // a button's "which department / role?" is not a no: a later "not interested" gets the usual first answer (founder 2026-12-08)
    return { reply: '', search: t, state: { ...s, field: false, declined: s.wants ? !!s.declined : true, key: nextKey({ ...s.answers, field: t.slice(0, 200) }), answers: { ...s.answers, field: t.slice(0, 200) } } };
  }
  // asking for somebody else (2026-12-05: our questions went on being asked to them)
  if (/\b(for|kosam) (my |a |naa )?(friend|brother|sister|wife|husband|relative|cousin)\b|\b(friend|brother|sister|wife|husband) (kosam|gurinchi)\b|\bnot for me\b/i.test(t)) {
    return { reply: say(te, 'Sure. Please ask them to message us on this number with their name, qualification, experience and preferred location, and we will check the openings that suit them. We never charge candidates.\nMay I know their qualification and subject?', 'Tappakunda andi. Vaarini ee number ki vaari name, qualification, experience, preferred location message cheyyamani cheppandi; vaariki set ayye openings chustamu. Memu charge cheyyamu.\nVaari qualification, subject cheppagalara?'), state: { ...s, key: null, field: false, done: true, forFriend: true }, handoff: 'An education candidate is asking for a friend or relative' };
  }
  // a plain "no" to one of our questions is an answer, not a goodbye
  if (NOT_INTERESTED.test(t) && !(s.key && /^\s*(2|no)\s*[.!]*\s*$/i.test(t))) {
    // a second "no" gets one more honest, job-related reason and the questions that find a better fit; the third is accepted
    if (s.declined && !s.askedAgain) {
      // the second 'no' (founder 2026-12-05): ask WHY, with one honest reason to stay; their answer is then taken up
      return { reply: say(te, 'I understand. One thing before you go: sharing your details does not commit you to anything and we never charge you. It only lets us look for a college that suits your location and expected salary.\nMay I know why you are not interested: salary, location, timing, or are you happy in your present job?', 'Ardham ayindi andi. Okka maata: details ivvadam valla meeru deeniki commit avvaru, memu eppudu charge cheyyamu. Mee location, expected salary ki taggattu college chudadaniki matrame.\nEnduku interest ledo cheppagalara: salary, location, timing, leda ippudunna job lo happy ga unnara?'), state: { ...s, key: null, field: true, askedRole: false, askedAgain: true } };
    }
    if (s.declined) return { reply: say(te, 'No problem. Thank you for your time.', 'Parledu andi, mee time ki thanks.'), state: { ...s, key: null, done: true }, notInterested: true };
    return { reply: say(te, 'I understand. Before you decide: we do not charge candidates, and there is no harm in attending one interview and comparing the offer.\nMay I know why you are not interested? Is there any issue with this job role, such as salary, location or timing?\nOr are you interested in another job role? (Guest Faculty, School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)', 'Ardham ayindi andi. Decide chese mundu: memu charge cheyyamu, oka interview attend ayyi offer compare cheskovadam lo nashtam ledu.\nEnduku interest ledo cheppagalara? Ee job role lo emaina issue unda: salary, location, timing?\nLeda vere job role meeda interest undha? (Guest Faculty, School Teaching, IT / Software Industry, Non-Teaching, HR / Accounts, Pharmacy / Medical, Other)'), state: { ...s, key: null, declined: true, field: true }, showOpen: true };
  }
  // their check of what we hold: a correction is never read as a worry or as another answer
  if (s.key === 'confirm' && !isQuestion(t)) {
    const goOn = (lead) => {
      s.answers.confirm = 'checked';
      s.key = nextKey(s.answers);
      // a chat that had finished earlier: nothing is left to ask after the check
      if (!s.key || (s.key === 'consent' && s.answers.consent !== undefined)) return { reply: `${lead} ${say(te, 'We have your details and will take it forward.', 'Mee details maa daggara unnayi, memu munduku teesukeltamu.')}`, state: { ...s, key: null, done: true }, handoff: `An education candidate checked their details${s.corrected ? `. Corrected: ${s.corrected.join('; ')}` : ''}`.slice(0, 300) };
      return { reply: `${lead} ${owed()}`.trim(), state: s };
    };
    if (Confirm.OK.test(t)) return goOn(say(te, 'Noted.', 'Sare andi.'));
    // "I already told you", "update me", "ok sir": no correction in it, and the check is not asked again
    if (Answers.COMPLAINT.test(t)) return goOn(say(te, 'Sorry about that.', 'Sorry andi.'));
    if (!Confirm.WRONG.test(t) && (Answers.META.test(t) || Answers.isFiller(t))) return goOn(say(te, 'Noted.', 'Sare andi.'));
    if (Confirm.WRONG.test(t)) return { reply: say(te, 'Which detail is wrong? Send the correct one, for example: Location: Guntur', 'Ee detail tappu ga undi? Correct detail pampandi, example: Location: Guntur'), state: s };
    const { changes, rest } = Confirm.corrections(t);
    // "Name: ok" is not a correction of the name: it goes to the team as written
    for (const [k, v] of Object.entries(changes)) {
      const good = Answers.check(k, v);
      if (good) changes[k] = good;
      else { delete changes[k]; rest.push(`${k}: ${v}`); }
    }
    Object.assign(s.answers, changes);
    s.corrected = [...(s.corrected || []), ...Object.entries(changes).map(([k, v]) => `${k}: ${v}`), ...rest].slice(-8);
    s.checks = (s.checks || 0) + 1;
    // three rounds are enough: every correction is on record
    if (s.checks >= 3) return goOn(say(te, 'Noted, we will update your details.', 'Note chesamu andi, mee details update chestamu.'));
    const noted = rest.length ? `${say(te, 'Noted your correction:', 'Mee correction note chesamu:')} ${rest.join('; ').slice(0, 120)}\n\n` : '';
    return { reply: `${noted}${ask('confirm', te, s)}`, state: s };
  }
  const objection = s.key !== 'resume' && !isQuestion(t) && OBJECTIONS.find(([re]) => re.test(t));
  if (objection) return { reply: `${say(te, objection[1], objection[2])}${owed() ? `\n\n${owed()}` : ''}`, state: s };

  // a resume file sent when nothing was asked: kept, and the team adds it to the profile
  if (!s.key && FILE.test(t) && !RESUME_SENT.test(String(s.answers.resume || ''))) {
    s.answers.resume = `sent: ${t.slice(0, 120)}`;
    return { reply: say(te, 'We have received your resume, and our team will add it to your profile.', 'Mee resume andindi andi, maa team mee profile ki add chestundi.'), state: s, handoff: `An education candidate sent the resume on WhatsApp: ${t}`.slice(0, 200) };
  }
  if (!s.key) {
    // finished earlier without a mail id or a check of the details (founder 2026-12-05): asked now
    if (starts(t) && s.answers.consent !== undefined && s.answers.confirm === undefined) {
      s.done = false;
      s.key = s.answers.email === undefined ? 'email' : 'confirm';
      return { reply: owed(), state: s };
    }
    if (s.done || !starts(t)) return null;
    s.key = nextKey(s.answers);
    // everything was answered earlier: nothing is asked a second time
    if (!s.key) return { reply: say(te, 'Thank you for your interest. We already have your details and we will take it forward for this opening.', 'Mee interest ki thanks andi. Mee details maa daggara unnayi, ee opening ki memu munduku teesukeltamu.'), state: { ...s, done: true }, handoff: 'An education candidate with all details on record is interested again' };
    return { reply: `${say(te, 'Greetings from TeamLink Consultants OPC Pvt Ltd!\nThank you for contacting us. We are happy to assist you with suitable career opportunities.', 'TeamLink Consultants OPC Pvt Ltd nunchi namaskaram andi!\nMaaku message chesinanduku thanks. Meeku suitable opportunities lo help chesthamu.')}\n${owed()}`, state: s };
  }
  if (isQuestion(t)) return null; // answered as usual; the owed question follows it

  const asked = s.key;
  // "this month" / "next month" as a notice period or joining time (founder 2026-12-18: "this month ante December, aa date adagali"): the month is named and its date asked
  if (s.monthAsk) {
    const m = s.monthAsk;
    delete s.monthAsk;
    const day = t.match(/\b(\d{1,2})\s*(st|nd|rd|th)?\b/i);
    if (day && Number(day[1]) >= 1 && Number(day[1]) <= 31) {
      s.answers[m.key] = `${m.v} (${m.month}), date: ${Number(day[1])} ${m.month}`.slice(0, 300);
      s.key = nextKey(s.answers);
      return { reply: `${say(te, 'Noted.', 'Sare andi.')} ${owed()}`.trim(), state: s };
    }
  }
  if ((asked === 'notice' || asked === 'joining') && MONTH_ONLY.test(t) && !/\d/.test(t) && !s.monthAsked) {
    const month = monthName(/next|coming|vache|next nela/i.test(t) ? 1 : 0);
    const what = asked === 'notice' ? 'is your last working day' : 'can you join';
    const whatTe = asked === 'notice' ? 'mee last working day' : 'join avvagalaru';
    s.monthAsked = true;
    return { reply: say(te, `Which date in ${month} ${what}? (for example 25 ${month})`, `${month} lo ye date ki ${whatTe}? (example: 25 ${month})`), state: { ...s, monthAsk: { key: asked, v: t.slice(0, 80), month } } };
  }
  // a LATE answer (founder 2026-12-18: "previous question ki answer istey AI teesukovatledhu"): a question asked earlier was left blank, another one is open now, and what they send
  // fits the earlier one and not the open one. It is kept under the earlier question and the open question is asked again.
  if (asked && asked !== 'interview' && asked !== 'consent' && asked !== 'resume' && !s.unitAsked) {
    const late = lateKey(t, asked, s.answers);
    if (late) {
      s.answers[late] = lateValue(late, t);
      return { reply: `${say(te, `Noted as your ${LATE_LABEL[late][0]}.`, `${LATE_LABEL[late][1]} ga note chesamu andi.`)} ${owed()}`.trim(), state: s };
    }
  }
  // we asked "current or expected?" about a bare amount
  if (s.moneyAsk) {
    const amount = s.moneyAsk;
    const which = /expect|kavali|kosam/i.test(t) ? 'expected' : /current|present|drawing|ippud|ippati|salary now/i.test(t) ? 'salary' : null;
    delete s.moneyAsk;
    if (which) {
      s.answers[which] = amount;
      s.key = nextKey(s.answers);
      return { reply: `${say(te, 'Noted.', 'Sare andi.')} ${owed()}`.trim(), state: s };
    }
  }
  if (asked !== 'interview' && asked !== 'consent') {
    // the question they got with both salaries in one (chats from before 2026-12-17) leaves a bare amount unclear too
    const oldAsk = asked === 'salary' && (s.askedQ || []).some((q) => /current and expected salary|current salary, expected salary/.test(q));
    if (isMoney(t) && (oldAsk || !['salary', 'expected', 'passing', 'ratification', 'research', 'ug'].includes(asked))) {
      return { reply: say(te, `Is ${t} your current salary or the salary you expect?`, `${t} mee current salary aa, leda expected salary aa andi?`), state: { ...s, moneyAsk: t } };
    }
    const other = otherAnswer(t, asked);
    if (other) {
      s.answers[other[0]] = other[1].slice(0, 300);
      if (other[0] === 'teaching') s.key = nextKey(s.answers); // 15+ years changes which questions are left
      return { reply: `${say(te, 'Noted.', 'Sare andi.')} ${owed()}`.trim(), state: s };
    }
  }
  if (asked === 'interview') {
    // one honest reason, once; their second answer is accepted
    if (/^\s*(no|vaddu|ledu)\b/i.test(t) && !s.askedWhy) return { reply: say(te, 'I understand. Attending does not commit you to joining, and we do not charge you: you decide after seeing the offer. What is holding you back: salary, location or timing?', 'Ardham ayindi andi. Interview attend ayithe join avvalani em ledu, memu charge cheyyamu: offer chusaake decide cheyyavachu. Enduku aalochistunnaru: salary, location, leda timing?'), state: { ...s, askedWhy: true } };
    // a bare "yes" chooses no opening and no time (founder 2026-12-17: it was answered as an interview booked): asked once, then left to the team
    if (/^\s*(yes|ya|ok|okay|sare|sari|avunu|avnu|haan)(\s+(sir|madam|mam|andi))?\W*$/i.test(t)) {
      if (!s.askedWhen) return { reply: say(te, 'Please tell me which opening (its number) and which day and time suit you, for example: 1, tomorrow 11 am.', 'Ee opening (number), ee roju, ee time veelo cheppandi. Example: 1, repu 11 am.'), state: { ...s, askedWhen: true } };
      return { reply: say(te, 'Okay, noted that you are interested. Our team will contact you about suitable openings.', 'Sare andi, mee interest note chesamu. Suitable openings gurinchi maa team meeku contact chestundi.'), state: { ...s, key: null, done: true }, handoff: 'An education candidate is interested but has not chosen an opening or a time: please contact them' };
    }
    // "80%" is not a role, a day or a time: asked once more
    if (!NAMES_A_SLOT.test(t) && !s.askedWhen) return { reply: say(te, 'Please tell me which opening (its number) and which day and time suit you, for example: 1, tomorrow 11 am.', 'Ee opening (number), ee roju, ee time veelo cheppandi. Example: 1, repu 11 am.'), state: { ...s, askedWhen: true } };
    s.answers.interview = t.slice(0, 300);
    return { reply: say(te, 'Thank you, I have noted that and we will arrange it. The interview date is final only after the college confirms it.', 'Thanks andi, note chesamu, memu arrange chestamu. College confirm chesaake interview date final avutundi.'), state: { ...s, key: null, done: true }, handoff: `Arrange an interview: ${t.slice(0, 120)}` };
  }
  // "yes iam interested" again is not a name (or any other answer): thank them and ask the owed question once more
  // (founder 2026-12-08: a second "yes" just goes on with the questions; worded anew, so it is not taken for a repeat and dropped)
  if (asked !== 'consent' && starts(t) && (asked === 'name' || /int[a-z]*sted/i.test(t))) { const q = owed(); return { reply: `${say(te, 'Sure, let us continue:', 'Sare andi, munduku veldam:')} ${q.charAt(0).toLowerCase()}${q.slice(1)}`, state: s }; }
  // "i already told you": say sorry and move on, never the same detail again
  if (asked !== 'consent' && Answers.COMPLAINT.test(t)) {
    s.answers[asked] = 'told earlier';
    s.key = nextKey(s.answers);
    return { reply: `${say(te, 'Sorry about that, noted.', 'Sorry andi, note chesamu.')} ${owed()}`, state: s };
  }
  // told in the same message without being asked: kept, so it is not asked later
  const volunteered = () => {
    for (const [key, re] of VOLUNTEERED) {
      const v = key !== asked && s.answers[key] === undefined && re.test(t) && Answers.check(key, t);
      if (v) s.answers[key] = v.slice(0, 300);
    }
  };
  // not an answer to this question: asked once more, then left blank (never a third time)
  const unclear = (text) => {
    volunteered();
    if (s.retried !== asked) return { reply: text, state: { ...s, retried: asked } };
    s.answers[asked] = '';
    s.key = nextKey(s.answers);
    if (s.key === 'consent' && s.answers.consent !== undefined) s.key = null;
    return { reply: owed(), state: s.key ? s : { ...s, done: true } };
  };
  // the second half of the salary question ("monthly") is read with the figure already held
  let value = asked === 'email' || asked === 'consent' || (asked === 'resume' && SAYS_LATER.test(t)) || ((asked === 'salary' || asked === 'expected') && s.unitAsked) ? t : Answers.check(asked, t);
  if (value === null) return unclear(Answers.retryText(asked, te));
  // a figure with no period: monthly or yearly is asked once, and kept with the figure
  if (asked === 'salary' || asked === 'expected') {
    if (s.unitAsked) {
      if (!Answers.isNoise(t) && /\d|month|annum|annual|year|\byrs?\b|lpa|lakh|lac|\bp\.?\s?[ma]\b|\bctc\b|nela|samvatsar/i.test(t)) s.answers[asked] = `${s.answers[asked] || ''} ${t}`.trim().slice(0, 300);
    }
    else if (/\d/.test(t) && !/month|annum|annual|year|\byrs?\b|lpa|\bp\.?\s?[ma]\b|\bctc\b|nela|samvatsar/i.test(t)) {
      // founder 2026-12-10: "18k and 35k" or thousands is a monthly salary, lakhs is a yearly one; only a bare small figure is asked about
      const period = /lakh|\blacs?\b|\d\s*l\b|\d,\d{2},\d{3}|\d{6,}/i.test(t) ? 'per year' : /\d\s*k\b|thousand|\bvelu\b|(?<![\d,.])\d{1,2},?\d{3}(?![\d,])/i.test(t) ? 'per month' : null;
      if (!period) {
        s.answers[asked] = t.slice(0, 300);
        return { reply: say(te, 'Is that per month or per year?', 'Adi monthly aa, yearly aa?'), state: { ...s, unitAsked: true } };
      }
      value = `${String(value).slice(0, 280)} (${period})`;
    }
    if (s.unitAsked) {
      s.unitAsked = false;
      bothSalaries(s.answers);
      s.key = nextKey(s.answers);
      return { reply: owed(), state: s };
    }
    // only what they expect, given to "current salary?": kept as expected, and the current one is asked again
    if (asked === 'salary' && /expect/i.test(t) && !/current|present|drawing/i.test(t) && (t.match(/\d[\d,.]*/g) || []).length === 1 && s.answers.expected === undefined) {
      s.answers.expected = value.slice(0, 300);
      return { reply: say(te, 'Noted your expected salary. And what is your current salary?', 'Expected salary note chesamu andi. Mee current salary entha?'), state: s };
    }
  }
  // the resume: a PDF / Word file, or "later"; a photo is asked once more as a file
  if (asked === 'resume') {
    const later = SAYS_LATER.test(t);
    if (!FILE.test(t) && !later && s.retried !== asked) return { reply: say(te, 'Please send the resume as a PDF or Word file (not a photo). If it is not ready now, reply "later".', 'Resume ni PDF / Word file ga pampandi (photo kaadu). Ippudu ready lekapothe "later" ani pampandi.'), state: { ...s, retried: asked } };
    s.answers.resume = FILE.test(t) ? `sent: ${t.slice(0, 120)}` : 'later';
    // not now (founder 2026-12-12): ask when they will be free, and give the portal link to register meanwhile
    if (!FILE.test(t) && later) {
      s.key = null;
      s.resumeAsk = true;
      return { reply: say(te, `Okay. Your resume is not with you right now, so what time will you be free to send it?\nYou can also send it here yourself when it is ready.\n\nPlease register on our TeamLink Job Portal too:\n${REGISTER_LINK}`, `Sare andi. Resume ippudu ready ga ledu kada. Eppudu pampagalaru, mee free time cheppandi; leda ready ayyaka meere ikkade pampandi.\n\nMaa TeamLink Job Portal lo kooda register avvandi:\n${REGISTER_LINK}`), state: s, link: REGISTER_LINK };
    }
    s.key = nextKey(s.answers);
    if (s.key === 'consent' && s.answers.consent !== undefined) s.key = null;
    const got = FILE.test(t) ? say(te, 'Received your resume.', 'Mee resume andindi andi.') : say(te, 'Okay, please send it here when it is ready.', 'Sare andi, ready ayyaka ikkade pampandi.');
    return { reply: `${got} ${owed()}`.trim(), state: s, ...(FILE.test(t) ? { handoff: `An education candidate sent the resume on WhatsApp: ${t}`.slice(0, 200) } : {}) };
  }
  // a mail id that cannot be one is asked once more
  if (asked === 'email') {
    const mail = t.match(/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/i);
    if (!mail && !s.mailAsked && !/^\s*(no|ledu|nahi)\b|\bdon'?t have\b/i.test(t)) return { reply: say(te, 'That does not look like an email ID. Please send it like name@gmail.com', 'Adi email ID laaga ledu andi. name@gmail.com laaga pampandi.'), state: { ...s, mailAsked: true } };
    s.answers.email = mail ? mail[0] : '';
    s.key = nextKey(s.answers);
    if (s.key === 'consent' && s.answers.consent !== undefined) s.key = null;
    return { reply: owed(), state: s };
  }
  s.answers[asked] = value.slice(0, 300);
  volunteered();
  if (asked === 'salary') bothSalaries(s.answers);
  if (asked === 'consent') {
    const done = { ...s, key: null, done: true };
    const refused = /^\s*(no|2|vaddu|ledu)\b|\b(do not|don'?t) save\b/i.test(t);
    // saving their details needs a clear yes: "update me" is not one
    if (!refused && !/^\s*(yes|yeah|yep|ya|ok|okay|sure|avunu|avnu|sare|sari|haan|ha|1|y)\b|\b(you (can|may)|please save|save (it|them|cheyy?\w*)|cheyy?ochu)\b|👍/i.test(t)) {
      delete s.answers.consent;
      if (s.retried !== asked) return { reply: say(te, 'Please reply Yes or No: shall we keep your details for suitable openings?', 'Yes leda No cheppandi: suitable openings kosam mee details unchamantara?'), state: { ...s, retried: asked } };
      return { reply: say(te, 'No problem. We will not save them without your Yes.', 'Parledu andi. Mee Yes lekunda save cheyyamu.'), state: { ...done, answers: { ...s.answers, consent: '' } }, handoff: 'An education candidate finished the screening without a clear yes to saving the details' };
    }
    if (refused) return { reply: say(te, 'No problem, we will not save them. Thank you for your time.', 'Sare andi, save cheyyamu. Mee time ki thanks.'), state: done, handoff: 'An education candidate finished the screening and said no to saving the details' };
    return { reply: say(te, `Thank you for providing your professional details. Our team will share your profile with matching colleges within 24 hours and update you here.\nPlease complete your registration on our official TeamLink Job Portal:\n${REGISTER_LINK}\nOnce you complete it, please confirm here.`, `Mee details ichinanduku thanks andi. Maa team 24 gantallo mee profile ni match ayye colleges ki pampi, ikkade update chestundi.\nMaa official TeamLink Job Portal lo registration complete cheyyandi:\n${REGISTER_LINK}\nComplete ayyaka ikkada cheppandi.`), state: done, handoff: `An education candidate answered all the questions${s.corrected ? `. Corrected: ${s.corrected.join('; ')}` : ''}`.slice(0, 300), link: REGISTER_LINK, offerInterview: true };
  }
  s.key = nextKey(s.answers);
  const thanks = asked === 'name' ? say(te, `Thank you, ${value}.`, `Thanks ${value} garu.`) : '';
  return { reply: `${thanks} ${owed()}`.trim(), state: s };
}

/** The question still owed, to follow an ordinary answer. */
const again = (state) => (state && state.key ? `\n\n${ask(state.key, state.te, state)}` : '');

// a candidate in another department reads "employers", not "colleges" (spec 6.3-6.5)
// The master instructions (founder 2026-12-18, "AI_Voice_Calling_Agent_with_Master_Instructions"): a wrong number, an application made before, the final status with its
// reason, and a short summary of what the candidate said, for the recruiter.
const WRONG_NUMBER = /\b(wrong\s*number|you (have|got) (the )?wrong|not the (right )?(person|candidate)|this is not (my|the) (number|job)|number\s*(tappu|thappu)|nenu\s*(kaadu|kadu)|galat\s*number)\b/i;
const APPLIED_BEFORE = /\b(already|earlier|before|previously)\b[^.\n]{0,25}\b(appl(ied|ication)|submitted|shared (my )?(resume|profile)|sent (my )?(resume|cv))\b|\b(appl(ied|ication)|submitted)\b[^.\n]{0,25}\b(already|earlier|before|previously)\b|\b(ippatike|munde)\b[^.\n]{0,20}\b(apply|chesanu|pampanu)\b/i;
const SUMMARY_KEYS = [['name', 'Name'], ['qualification', 'Qualification'], ['teaching', 'Experience'], ['salary', 'Current'], ['expected', 'Expected'], ['location', 'Location'], ['preferred', 'Prefers'], ['notice', 'Notice']];
const summaryLine = (answers) => SUMMARY_KEYS.map(([k, l]) => (answers && answers[k] ? `${l}: ${String(answers[k]).replace(/\s+/g, ' ').slice(0, 30)}` : '')).filter(Boolean).join(', ');
/** The final status of this turn, in the words of the script's dispositions. */
function disposition(r, wrong, dup) {
  if (wrong) return 'WN - Wrong Number';
  if (dup) return 'DUP - Duplicate Application';
  if (r.notInterested) return 'NI - Not Interested';
  const h = String((r && r.handoff) || '');
  if (/finished the screening and said no|without a clear yes/i.test(h)) return 'INT - Interested (details not saved)';
  if (/call the education|asked for a call/i.test(h)) return 'CB - Callback Required';
  if (/resume later|will send the resume/i.test(h)) return 'FU - Follow-up (resume pending)';
  if (/arrange an interview|interested/i.test(h)) return 'INT - Interested Candidate';
  if (/friend or relative/i.test(h)) return 'FU - Follow-up (referral)';
  return 'HR - Human Recruiter Required';
}
function turn(input, state, campaignId, record) {
  const text = String(input || '').trim();
  const te0 = TENGLISH.test(text) || !!(state && state.te);
  // an emoji is never an answer (founder 2026-12-18: a thumbs-up became the name, the city, the experience): the open question is asked again in words.
  // A thumbs-up to "are these details correct?" or "may we save them?" is a Yes, as before.
  if (state && state.key && text && !/[\p{L}\p{N}]/u.test(text) && !['confirm', 'consent', 'resume'].includes(state.key)) {
    const s1 = { ...state, answers: { ...(state.answers || {}) }, te: te0 };
    return { reply: `${say(te0, 'Please type your answer in words so that I can note it correctly.', 'Mee answer ni words lo type cheyyandi, appudu correct ga note chestanu.')}\n\n${ask(s1.key, te0, s1)}`, state: s1 };
  }
  if (WRONG_NUMBER.test(text) && !isQuestion(text)) {
    const s0 = { ...(state || {}), campaignId: campaignId || null, answers: { ...((state && state.answers) || {}) }, key: null, done: true, te: te0 };
    return { reply: say(te0, 'Sorry for the trouble. We will correct our records. Thank you for your time.', 'Sorry andi, ibbandi kaligindi. Maa records sari chestamu. Mee time ki thanks.'), state: s0, notInterested: true, handoff: 'WN - Wrong Number: this person says it is the wrong number' };
  }
  const r = turnOnce(input, state, campaignId, record);
  const dup = !!(r && !r.handoff && APPLIED_BEFORE.test(text) && !isQuestion(text));
  if (dup) r.handoff = 'An education candidate says they applied before';
  if (dup) r.reply = `${say(te0, 'Noted, you applied with us earlier. Our team will check that application.', 'Sare andi, mundu apply chesaru ani note chesamu. Maa team aa application check chestundi.')}${r.reply ? `\n\n${r.reply}` : ''}`;
  if (r && r.handoff && !/^(WN|NI|INT|CB|FU|HR|DUP) - /.test(String(r.handoff || ''))) {
    const tag = disposition(r, false, dup);
    const sum = summaryLine(r.state && r.state.answers);
    r.handoff = `${tag}. ${String(r.handoff).slice(0, 95)}${sum ? ` | ${sum}` : ''}`.slice(0, 200);
  }
  const dept = r && r.state && r.state.answers && r.state.answers.dept;
  if (dept && r.reply) r.reply = r.reply.replace(/matching colleges/g, 'matching employers').replace(/match ayye colleges/g, 'match ayye employers');
  return r;
}

module.exports = { itNone, STEPS, ALL_STEPS, REGISTER_LINK, turn, again, isQuestion, nextKey };

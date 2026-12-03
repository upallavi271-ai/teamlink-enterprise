// ---------------------------------------------------------------------------
// EDUCATION CHAT AFTER OUR PROMOTION (founder 2026-12-03, "Ai Agent Content 3 December"): the candidate who replies is helped towards joining. Their questions are
// answered, their doubts get one honest answer from facts we can stand behind, and ONE question about this job is asked at a time. Nothing unrelated to the job is
// asked (no other careers, no IT / pharmacy menu), nobody is pushed twice, and nothing is promised. Pure functions: the state is a small object the caller keeps.
// ---------------------------------------------------------------------------
const STEPS = [
  ['qualification', 'May I know your highest qualification and specialization?', 'Mee highest qualification, specialization enti?'],
  ['passing', 'Which year did you complete it, and with what percentage / CGPA?', 'Ee year lo complete chesaru? Percentage / CGPA entha?'],
  ['experience', 'How many years of teaching experience do you have? (Fresher is also fine)', 'Mee teaching experience entha? (Fresher ayina parledu)'],
  ['location', 'Where are you staying now (city and area)?', 'Ippudu ekkada untunnaru (city, area)?'],
  ['preferred', 'Is the job location in our message comfortable for you? If not, which location do you prefer?', 'Maa message lo unna job location meeku okena? Lekapothe ee location kavali?'],
  ['joining', 'Are you working now? If selected, how soon can you join?', 'Ippudu work chesthunnara? Select ayite enni rojullo join avvagalaru?'],
  ['salary', 'May I know your current and expected salary?', 'Mee current salary, expected salary entha?'],
  ['documents', 'Do you have your original certificates (10th, Inter, B.Tech, M.Tech / PhD) with you?', 'Mee original certificates (10th, Inter, B.Tech, M.Tech / PhD) mee daggara unnaya?'],
];

const INTERESTED = /^\s*(yes|yes\s*(please|sir|madam|andi|i am|interested)[\s\S]{0,20}|interested|i am interested|i'm interested|avunu|avnu|haan|ha|అవును|ఆసక్తి ఉంది)\s*[.!]*\s*$/i;
const NOT_INTERESTED = /\b(not\s*interested|no\s*thanks|don'?t\s*want|do not want|interest\s*ledu|interested\s*(ga\s*)?(le|ledu)|vaddu|vaddandi|nahi chahiye)\b|^\s*no\s*[.!]*\s*$|ఆసక్తి లేదు|వద్దు/i;
const QUESTION = /\?\s*$|^\s*(what|where|when|how|which|why|who|can|could|do|does|is|are|will|would|shall|any|please tell|tell me|send)\b|\b(enti|entha|enta|ekkada|elaa?|eppudu|evaru|unda|undha|cheppandi|chepandi|cheppu|kavali)\b|ఎంత|ఎక్కడ|ఏంటి/i;
const TENGLISH = /\b(meeru|miru|mee|andi|ledu|chestara|cheppandi|ekkada|unda|undi|naku|naaku|kavali|ela|enti|entha|avunu|vaddu|chesthunnanu|ayyanu|sare)\b|[ఀ-౿]/i;

// a doubt we can answer honestly: one reason, no pressure, nothing promised
const OBJECTIONS = [
  [/\b(salary|pay|package)\b[^?]*\b(low|less|takkuva|kam)\b|\b(low|less|takkuva)\b[^?]*\b(salary|pay)\b/i, 'I understand. The final salary is decided by the college from your experience and interview. We can share your expectation with the college; there is no charge for you.', 'Ardham ayindi andi. Final salary mee experience, interview batti college decide chesthundi. Mee expectation college ki cheptamu; meeku ye charge undadu.'],
  [/\b(far|dooram|distance|relocat\w*|too long)\b/i, 'I understand. Tell us your preferred location and we will check suitable college requirements there too. Accommodation depends on the college and we share only confirmed details.', 'Ardham ayindi andi. Meeku kavalsina location cheppandi, akkada requirements kuda chustamu. Accommodation college batti untundi, confirm ayinadi matrame cheptamu.'],
  [/\b(busy|later|tarvata|taruvata|not now|ippudu kaadu|time ledu)\b/i, 'No problem. You can reply whenever you are free; it takes only a few short questions.', 'Parledu andi. Meeku time unnappudu reply cheyyandi; konni chinna questions matrame.'],
  [/\b(already working|working now|currently working|job lo unna\w*)\b[^?]*\b(not|no|vaddu|ledu)\b/i, 'That is fine. Many candidates explore while working; you can plan joining after your notice period.', 'Parledu andi. Job chesthune chudavachu; notice period tarvata join plan cheyyavachu.'],
];

const isQuestion = (t) => QUESTION.test(String(t || ''));
const say = (te, en, tel) => (te ? tel : en);

/**
 * One turn of the flow. state: { campaignId, step, answers, declined, done } (or empty). Returns null when this message is for the ordinary
 * answering (a question, or a chat that has not said yes), else { reply, state, handoff?, notInterested? }.
 * `again` (second function) is the question still owed after an ordinary answer.
 */
function turn(input, state, campaignId) {
  const t = String(input || '').trim();
  let s = state && state.campaignId === (campaignId || null) ? { ...state, answers: { ...(state.answers || {}) } } : { campaignId: campaignId || null, step: null, answers: {} };
  const te = TENGLISH.test(t) || !!s.te;
  s.te = te;
  const owed = () => (s.step != null && STEPS[s.step] ? STEPS[s.step][te ? 2 : 1] : '');

  if (NOT_INTERESTED.test(t) && !(s.step != null && /^\s*no\s*[.!]*\s*$/i.test(t))) { // a "no" to one of our questions is an answer, not a goodbye
    if (s.declined) return { reply: say(te, 'No problem. Thank you for your time. If your friends are looking for a faculty job, please share our number.', 'Parledu andi, mee time ki thanks. Mee friends evaraina faculty job chusthunte maa number share cheyyandi.'), state: { ...s, step: null, done: true }, notInterested: true };
    return { reply: say(te, 'I understand. Before you decide: we do not charge candidates, and you are welcome to visit our office and enquire.\nMay I know your concern: salary, location or timing?', 'Ardham ayindi andi. Decide chese mundu: memu candidates daggara charge cheyyamu, maa office ki vachi enquiry cheyyavachu.\nMee concern enti: salary, location leda timing?'), state: { ...s, declined: true } };
  }
  const objection = !isQuestion(t) && OBJECTIONS.find(([re]) => re.test(t));
  if (objection) {
    if (s.step == null && !s.done) s.step = 0;
    return { reply: `${say(te, objection[1], objection[2])}${owed() ? `\n\n${owed()}` : ''}`, state: s };
  }
  if (s.step == null) {
    if (s.done || !INTERESTED.test(t)) return null;
    s.step = 0;
    return { reply: `${say(te, 'Thank you for your interest. We help you with suitable college faculty openings, with no charge to you.', 'Mee interest ki thanks andi. College faculty openings ki memu help chesthamu, meeku ye charge undadu.')}\n\n${owed()}`, state: s };
  }
  if (isQuestion(t)) return null; // answered as usual; the owed question follows it
  s.answers[STEPS[s.step][0]] = t.slice(0, 300);
  s.step += 1;
  if (s.step >= STEPS.length) {
    return { reply: say(te, 'Thank you, we have noted your details. Our HR team will check them with the college requirement and contact you.', 'Thanks andi, mee details note chesamu. Maa HR team college requirement tho chusi meeku contact chestharu.'), state: { ...s, step: null, done: true }, handoff: 'An education candidate answered all the questions' };
  }
  return { reply: `${say(te, 'Thank you.', 'Thanks andi.')} ${owed()}`, state: s };
}

/** The question still owed, to follow an ordinary answer. */
const again = (state) => (state && state.step != null && STEPS[state.step] ? `\n\n${STEPS[state.step][state.te ? 2 : 1]}` : '');

module.exports = { STEPS, turn, again, isQuestion };

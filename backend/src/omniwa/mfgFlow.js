// ---------------------------------------------------------------------------
// MANUFACTURING CAMPAIGN, THE YES (founder 2026-12-21): a candidate who taps YES on the Manufacturing template (the one with the Google Form link) used to get
// "Which date and time would be convenient for your interview?". Now the chat goes the way the Education chat goes, one question at a time:
// full name, fresher or experienced, and for the experienced: the company they work in, current salary, years of experience; then expected salary and the resume.
// A question from the candidate in between is answered as usual and the question still owed follows it. Pure functions; the state is a small object the caller keeps
// (conv.collected.mfg): { campaignId, key, answers, te, done }.
// ---------------------------------------------------------------------------
const experienced = (a) => !FRESHER.test(a.level || '');
const FRESHER = /\bfresher\b|\bfreshers\b|\bno\s+(work\s+)?experience\b|\bnot\s+experienced\b|^\s*(0|nil|none|no)\s*[.!]*\s*$|\bexperience\s+(ledu|lekapovadam)\b|\bfresh\s*graduate\b/i;

// [key, applies when, English, Tenglish]
const STEPS = [
  ['name', null, 'May I know your full name, please?', 'Mee full name cheppagalara?'],
  ['level', null, 'Are you a fresher or experienced? (Fresher / Experienced)', 'Meeru fresher aa, experienced aa? (Fresher / Experienced)'],
  ['company', experienced, 'Which company are you working in now?', 'Ippudu ee company lo work chesthunnaru?'],
  ['currentSalary', experienced, 'What is your current salary (per month)?', 'Mee current salary entha (per month)?'],
  ['years', experienced, 'How many years of experience do you have?', 'Mee experience enni years?'],
  ['expectedSalary', null, 'What is your expected salary (per month)?', 'Mee expected salary entha (per month)?'],
  ['resume', null, 'Please send your resume here (as a PDF or a photo). If you do not have one, tell us and we will help.', 'Mee resume ikkada pampandi (PDF leda photo). Lekapote cheppandi, memu help chestamu.'],
];

const TENGLISH = /\b(meeru|miru|mee|andi|ledu|chestara|cheppandi|ekkada|unda|undi|naku|naaku|kavali|ela|enti|entha|avunu|vaddu|chesthunnanu|ayyanu|sare)\b|[ఀ-౿]/i;
const QUESTION = /\?\s*$|^\s*(what|where|when|how|which|why|who|can|could|do|does|is|are|will|would|shall|any|tell me)\b|\b(enti|entha|enta|ekkada|elaa?|eppudu|evaru|unda|undha|cheppandi|chepandi)\b|ఎంత|ఎక్కడ|ఏంటి/i;
// a plain "yes" / "ok" / "interested" to the template starts it; so do the usual ways of saying it
const START = /^\W*(y+e+s+|y+e+a+h*|y+a+|y+e+p+|o+k+|o+k+a+y+|s+u+r+e+|interested|i am interested|i'm interested|im interested|a+v+u+n+u+|h+a+a*n*|ji|అవును)\W*(sir|madam|mam|maam|andi)?\W*$/i;
// the founder's words for the chat: a candidate who turns the whole thing down is not asked again
const NO = /^\W*(no|nope|not interested|no thanks|vaddu|vaddandi|nahi|ledu)\W*$/i;

const say = (te, en, tel) => (te ? tel : en);
const stepOf = (key) => STEPS.find((s) => s[0] === key) || null;
const nextKey = (answers) => { const s = STEPS.find(([key, when]) => answers[key] === undefined && (!when || when(answers))); return s ? s[0] : null; };
const ask = (key, te) => { const s = stepOf(key); return s ? s[te ? 3 : 2] : ''; };
const isQuestion = (t) => QUESTION.test(String(t || ''));
const starts = (t) => START.test(String(t || ''));

/**
 * One turn. state: { campaignId, key, answers, te, done } or empty. null = the ordinary answering takes this message (a question, or a chat that has not started).
 * Otherwise { reply, state, handoff?, notInterested?, interested? }.
 */
function turn(input, state, campaignId) {
  const t = String(input || '').trim();
  const same = state && state.campaignId === (campaignId || null);
  const s = same ? { ...state, answers: { ...(state.answers || {}) } } : { campaignId: campaignId || null, key: null, answers: {} };
  const te = TENGLISH.test(t) || !!s.te;
  s.te = te;

  if (!s.key) {
    if (s.done || !starts(t)) return null;
    s.key = 'name';
    return { reply: `${say(te, 'Thank you for your interest.', 'Interest chupinchinanduku thanks andi.')}\n${ask('name', te)}`, state: s, interested: true };
  }
  if (isQuestion(t)) return null; // answered as usual; the owed question follows it
  if (NO.test(t) && s.key === 'name') {
    return { reply: say(te, 'No problem. Thank you for your time.', 'Parledu andi, mee time ki thanks.'), state: { ...s, key: null, done: true }, notInterested: true };
  }
  const asked = s.key;
  s.answers[asked] = t.slice(0, 300);
  s.key = nextKey(s.answers);
  if (!s.key) {
    s.done = true;
    return { reply: say(te, 'Thank you for providing your details. Our recruitment team will review them and contact you regarding the next steps.', 'Mee details ichinanduku thanks andi. Maa recruitment team review chesi next steps gurinchi contact chestundi.'), state: s, handoff: 'A Manufacturing candidate answered all the questions (name, fresher / experienced, salary, resume)' };
  }
  const thanks = asked === 'name' ? say(te, `Thank you, ${t.slice(0, 60)}.`, `Thanks ${t.slice(0, 60)} garu.`) : say(te, 'Thank you.', 'Thanks andi.');
  return { reply: `${thanks} ${ask(s.key, te)}`, state: s };
}

/** The question still owed, to follow an ordinary answer. */
const again = (state) => (state && state.key ? `\n\n${ask(state.key, state.te)}` : '');

/** A Manufacturing chat: the job's department, the campaign's name or the message we sent says Manufacturing. */
const MFG = /manufactur/i;
const isManufacturing = ({ department, campaignName, sent } = {}) => MFG.test(String(department || '')) || MFG.test(String(campaignName || '')) || (sent || []).slice(0, 3).some((b) => MFG.test(String(b || '')));

module.exports = { STEPS, turn, again, isQuestion, nextKey, starts, isManufacturing };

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
const asksToCome = (t) => /\b(can|may|shall) (i|we)\b.{0,20}\b(attend|come|visit)/i.test(t) && !/online|phone|video|virtual|\bcall/i.test(t);
const DETAILS = 'Thank you for sharing your details. Our HR team will review them and get back to you.';
const isInterested = (t) => /^\s*(yes|yes+ ?(sir|madam|mam)?|(yes[ ,]*)?(i am|i'?m|im)? ?interested)\s*[.!]*\s*$/i.test(t);
const saysWillCome = (t) => !/\?\s*$/.test(t) && /\bi\s*('|’)?\s*(will|ll|shall|am going to|can)\b.{0,20}\b(attend|come|visit)/i.test(t) && looksLikeAvailability(t);
const aboutThemselves = (t) => !/\?\s*$/.test(t) && /^\s*(my (name|qualification|experience|current)|i am (a |an )?\w+ (graduate|fresher)|i have (done|completed|\d))/i.test(t);

const isGreeting = (t) => /^\s*(hi+|hello|hey|hai|namaste|namaskaram|good (morning|afternoon|evening))(\s+(sir|madam|mam|team))?\s*[.!]*\s*$/i.test(t);
const isThanks = (t) => /^\s*(ok(ay)?[ ,]*)?(thanks?( you)?|thank u|tq|ok(ay)?|sure|fine|bye)(\s+(sir|madam|mam))?\s*[.!]*\s*$/i.test(t);
const looksLikeAvailability = (t) => /\b(today|tomorrow|tmrw?|repu|ellundi|mon|tues?|wednes|thurs?|fri|satur)(day)?\b|\bday after\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}[/.-]\d{1,2}\b|\b\d{1,2}(:\d\d)? ?(am|pm)\b|\bafter \w+ days?\b|\bnext week\b/i.test(t);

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

async function reply(conv, input, { state = {}, save = async () => {}, model = null } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const calls = [];
  const trusted = [];
  const done = (text) => {
    (text.match(/https?:\/\/\S+/g) || []).forEach((u) => trusted.push(u));
    return { ctx, calls, reply: text, written: true, trusted };
  };
  // "can I attend tomorrow" is a question even without "?": the document answers it
  const asking = /\?\s*$/.test(input) || /^\s*(can|could|may|shall|is|are|do|does|what|when|where|how)\b/i.test(input);
  // the day they name after "Which day can you attend?" is a first visit, not a new time for an old one
  if (state && state.askedDay && looksLikeAvailability(input) && !asking) {
    await save({ ...state, askedDay: false, availability: String(input).slice(0, 200) });
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(VISIT);
  }
  if (state && state.askedAvailability && looksLikeAvailability(input) && !asking) {
    await save({ ...state, askedAvailability: false, availability: String(input).slice(0, 200) });
    ctx.handoff = `Interview reschedule: they can come "${String(input).slice(0, 100)}"`;
    return done(NOTED);
  }
  if (saysWillCome(input)) {
    await save({ ...state, availability: String(input).slice(0, 200) });
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(VISIT);
  }
  if (isInterested(input)) {
    await save({ ...state, askedDay: true });
    return done(INTERESTED);
  }
  if (aboutThemselves(input)) {
    ctx.handoff = `Sent their details: "${String(input).slice(0, 120)}"`;
    return done(DETAILS);
  }
  if (/^\s*\[reaction\]\s*$/i.test(input)) return done(THANKS);
  let hits = match(input);
  if (!hits.length) {
    if (isGreeting(input)) return done(GREETING);
    if (isThanks(input)) return done(THANKS);
    const chosen = await pick(model, input);
    if (chosen) hits = [chosen];
  }
  // "can I come today / on Monday": yes, with the address (a narrower question, e.g. after 3 PM or next week, keeps its own answer)
  if (asksToCome(input) && (!hits.length || (hits.length === 1 && hits[0].q === 'Can I attend tomorrow?'))) {
    ctx.handoff = `Coming for interview: "${String(input).slice(0, 100)}"`;
    return done(VISIT);
  }
  if (!hits.length) {
    ctx.handoff = `HR question not in the standard answers: "${String(input).slice(0, 120)}"`;
    return done(UNKNOWN);
  }
  calls.push({ tool: 'hr_faq', args: {}, result: { questions: hits.map((h) => h.q) } });
  if (hits.some((h) => h.q === 'Can I reschedule my interview?')) await save({ ...state, askedAvailability: true });
  return done(hits.map((h) => (h.q === 'Can I attend tomorrow?' ? VISIT : h.a)).join('\n\n'));
}

async function isHrNumber(numberId) {
  if (!numberId) return false;
  const rows = await require('../utils/waNumbers').accessOf(numberId); // eslint-disable-line global-require
  return (rows || []).some((a) => a.kind === 'DEPARTMENT' && String(a.refId).trim().toLowerCase() === 'hr');
}

module.exports = { reply, match, isHrNumber, UNKNOWN, GREETING, NOTED, INTERESTED, VISIT, DETAILS };

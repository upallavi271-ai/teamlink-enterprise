// ---------------------------------------------------------------------------
// MISSING CERTIFICATES AND NOTICE PERIOD (founder 2026-12-11, "Candidate Document Verification & Notice Period Negotiation - Recruitment SOP"). A candidate
// who says a document is missing is not dropped and not simply moved on: we ask whether it was applied for and by when it comes, and tell them it does not
// stop their profile. A 1 / 2 / 3 month notice period is asked once whether an early release is possible. Nothing is promised (a soft copy or acknowledgement
// is only "we will confirm"), originals are never asked to TeamLink, nobody is pushed to resign, and nothing already answered is asked again.
// state.sub = { kind: 'doc' | 'notice', step, name, months } while one of these short talks is open.
// ---------------------------------------------------------------------------
const Flow = require('./educationFlow');

const DOC = /\b(ods?|o\.d\.?|original degree|pc|provisional|cmm|consolidated|marks? ?memos?|memos?|certificates?|documents?|originals?)\b/i;
const MISSING = /\b(no|not|don'?t|dont|haven'?t|without|pending|applied|awaiting|waiting|levu|ledu|raa?ledu|lost|missing)\b|\bsoft ?cop\w*|\b(in|at|with) (my )?(the )?present(ly working)? (college|company)/i;
const WORRY = /\b(give|ivva\w*|submit\w*|collect\w*|hand ?over|keep|return|tirigi|safe|deposit|take away)\b/i;
const MONTHS = { one: 1, two: 2, three: 3, 1: 1, 2: 2, 3: 3 };
const monthsIn = (t) => { const m = /\b(1|2|3|one|two|three)\s*-?\s*months?\b/i.exec(t); if (m) return MONTHS[m[1].toLowerCase()]; return /\b90\s*days\b/i.test(t) ? 3 : /\b60\s*days\b/i.test(t) ? 2 : /\b30\s*days\b/i.test(t) ? 1 : 0; };
const TEL = /\b(andi|ledu|levu|unnaya|undi|chesthanu|chestanu|repu|nenu|naaku|kavali|ayindi|avunu)\b/i;
const STOP = /^\W*(stop|unsubscribe)\W*$|\bnot interested\b/i;
const HAS_TIME = /\b((\d+|one|two|three|four|six)\s*(-\s*\d+\s*)?(days?|weeks?|months?)|next (week|month)|this (week|month)|january|february|march|april|may|june|july|august|september|october|november|december|tomorrow|repu)\b/i;

const docName = (t) => (/soft ?cop/i.test(t) ? 'soft' : /\bods?\b|o\.d|original degree/i.test(t) ? 'OD' : /\bpc\b|provisional/i.test(t) ? 'PC' : /cmm|consolidated|marks? ?memo/i.test(t) ? 'CMM' : 'documents');

function docOpen(name, t, te) {
  if (name === 'soft') {
    return te
      ? 'Sare andi, no problem. Initial verification ki soft copies ikkade pampavachu. Taruvata stage lo college originals adagavachu. Originals eppatilopu arrange cheyagalaru?'
      : 'Thank you for telling us. You can share the soft copies here for an initial check. The employer may need the originals at the next stage. By when can you arrange the originals?';
  }
  if (/present(ly working)? (college|company)/i.test(t)) {
    return te
      ? 'Ardhamayindi andi, originals present college daggara unnayi. Adi mee profile ni aapadu. Vaatini eppatilopu teesukogalaru? Soft copies unte ippude pampavachu.'
      : 'Understood, your originals are with your present college. That does not stop your profile. By when can you get them back? Meanwhile you can share soft copies here.';
  }
  const label = name === 'documents' ? (te ? 'aa documents' : 'those documents') : name;
  const extra = name === 'CMM' ? (te ? ' Semester-wise marks memos unnaya?' : ' Do you have the semester-wise marks memos meanwhile?') : '';
  return te
    ? `Parvaledu andi. ${label} lekapothe mee profile reject cheyamu. ${name === 'documents' ? 'Ye documents pending lo unnayi, apply chesara?' : `${name} ki apply chesara?`}${extra}`
    : `No problem. A pending document does not stop us from reviewing your profile. ${name === 'documents' ? 'Which documents are pending, and have you applied for them?' : `Have you already applied for your ${label}?`}${extra}`;
}

function noticeOpen(months, te) {
  const ask = {
    1: ['Mee organisation early release istunda? 15 leda 20 rojullo join avvadam possible aa?', 'Does your organisation allow an early release? Would joining in 15 or 20 days be possible?'],
    2: ['Early release adagagalara? 1 month leda 45 rojulaki thagginchadam possible aa (mee employer approval tho)?', "Would you be able to ask for an early release? Is 1 month or 45 days possible, subject to your employer's approval?"],
    3: ['Early release possible aa? 1 month, 45 rojulu leda 2 months ki thagginchagalara (mee employer approval tho)?', "Is an early release possible? Could it be reduced to 1 month, 45 days or 2 months, subject to your employer's approval?"],
  }[months];
  return te
    ? `Sare andi, mee notice period ${months} month${months > 1 ? 's' : ''} ani note chesamu. Twaraga join ayye candidates ki avakasalu ekkuva untayi. ${ask[0]}`
    : `Understood, your notice period is ${months} month${months > 1 ? 's' : ''}. An earlier joining date can widen the openings that suit you. ${ask[1]}`;
}

/** The next line of an open talk: { reply, sub } (sub null = finished). */
function step(sub, t, te) {
  const say = (tel, en) => (te ? tel : en);
  if (sub.kind === 'doc') {
    const closing = say('Thanks andi, note chesamu. Appati varaku acknowledgement / soft copy saripothunda ani college tho confirm chesi ikkade cheptamu.', 'Thank you for clarifying, we have noted it. We will confirm with the concerned college whether an acknowledgement or soft copy can be considered for now, and tell you here.');
    if (sub.step === 'applied' && !HAS_TIME.test(t)) {
      if (/\b(not|no|ledu|inka)\b/i.test(t) && !/\byes\b/i.test(t)) return { reply: say('Parvaledu andi. Eppudu apply cheyagalaru? Tvaraga apply chesi acknowledgement receipt pampithe mee profile delay lekunda munduku veltundi.', 'No problem. When can you apply? If you apply soon and share the acknowledgement receipt, your profile can move without delay.'), sub: { ...sub, step: 'when' } };
      return { reply: say('Thanks andi. Acknowledgement receipt unda? Eppatiki vasthundani anukuntunnaru?', 'Thank you. Do you have the acknowledgement receipt, and when do you expect to receive it?'), sub: { ...sub, step: 'when' } };
    }
    // "yes" to the receipt still leaves the date unknown: asked once
    if (sub.step === 'when' && !sub.askedDate && /^\W*(yes|yeah|avunu|ha+n?|undi)\W*$/i.test(t)) return { reply: say('Thanks andi. Eppatiki vasthundani anukuntunnaru?', 'Thank you. By when do you expect to receive it?'), sub: { ...sub, askedDate: true } };
    return { reply: closing, sub: null, done: true };
  }
  const held = `${sub.months} month${sub.months > 1 ? 's' : ''}`;
  if (sub.step === 'early') {
    if (/\balready\b.{0,30}\b(told|said|informed|mentioned)\b/i.test(t)) return { reply: say(`Sorry andi, note chesamu: ${held} notice.`, `Sorry, noted: your notice period is ${held}.`), sub: null, done: true };
    if (/\b(not possible|cannot|can'?t|mandatory|compulsory|kudaradu|avvadu|ledu)\b|^\W*no\b/i.test(t)) return { reply: say(`Parvaledu andi, mee commitment ni gouravistamu. ${held} ani note chesamu. Mee last working date eppudu avutundi?`, `No problem, we respect your commitment. We have noted ${held}. What would your last working date be?`), sub: { ...sub, step: 'date' } };
    if (/\b(check|discuss|ask|confirm|not sure|try chesi|adigi|matladi)\b/i.test(t) && !HAS_TIME.test(t)) return { reply: say('Sare andi, mee HR / manager tho matladandi. Eppatilopu confirm cheyagalaru?', 'Sure, please check with your HR or manager. By when can you confirm it?'), sub: { ...sub, step: 'date' } };
    return { reply: say('Chala manchidi andi. Mee HR approve chesaka confirm ani note chestamu. Mee expected last working date eppudu?', "That's helpful. We will treat it as confirmed once your HR approves it. What would your expected last working date be?"), sub: { ...sub, step: 'date' } };
  }
  return { reply: say(`Thanks andi, note chesamu. Early release approve ayye varaku mee notice period ${held} gane untundi.`, `Thank you, noted. Until an early release is approved we will keep your notice period as ${held}.`), sub: null, done: true };
}

async function sopReply(input, deps) {
  const t = String(input || '').trim();
  const state = deps.state;
  if (!state || !t || t.length > 250 || /^\[(Document|Image|Voice|reaction|unsupported)/i.test(t)) return null;
  const te = TEL.test(t) || !!state.te;
  const asks = /\?\s*$/.test(t) || Flow.isQuestion(t);
  const answers = { ...(state.answers || {}) };
  const done = async (reply, next, handoff) => {
    if (deps.save) await deps.save(next);
    const owed = !next.sub && next.key ? `\n\n${String(Flow.again(next)).trim()}` : '';
    return { ctx: { links: [], handoff: handoff || null, notInterested: false, facts: [] }, calls: [], written: true, reply: `${reply}${owed}` };
  };

  if (state.sub) {
    if (STOP.test(t)) { if (deps.save) await deps.save({ ...state, sub: null }); return null; }
    if (asks) return null; // their question is answered the usual way; the talk stays open
    const r = step(state.sub, t, te);
    const field = state.sub.kind === 'doc' ? 'documentsPlan' : 'noticePlan';
    answers[field] = [answers[field], t].filter(Boolean).join(' | ').slice(0, 300);
    const what = state.sub.kind === 'doc' ? `${state.sub.name} pending (${answers[field]}): please confirm with the college what it accepts` : `notice ${state.sub.months} months, said: ${answers[field]}`;
    return done(r.reply, { ...state, answers, sub: r.sub }, r.done ? `Candidate ${what}`.slice(0, 200) : null);
  }
  if (asks || STOP.test(t)) return null;

  const key = String(state.key || '');
  const months = monthsIn(t);
  if (!state.askedNotice && months && (key === 'notice' || key === 'joining' || /\bnotice\b/i.test(t))) {
    if (answers.working === undefined) answers.working = 'working';
    answers.notice = t; answers.joining = t;
    const next = { ...state, answers, askedNotice: true, key: state.key ? Flow.nextKey(answers) : state.key, sub: { kind: 'notice', step: 'early', months } };
    return done(noticeOpen(months, te), next);
  }
  const atDocs = /^docs/.test(key);
  const says = (DOC.test(t) && MISSING.test(t)) || (atDocs && MISSING.test(t));
  if (!state.askedDocs && says && !WORRY.test(t)) {
    const name = docName(t);
    if (atDocs) answers[key] = t;
    answers.documentsPlan = t.slice(0, 300);
    const first = name === 'soft' || /present(ly working)? (college|company)/i.test(t) ? 'when' : 'applied';
    const next = { ...state, answers, askedDocs: true, key: atDocs ? Flow.nextKey(answers) : state.key, sub: { kind: 'doc', step: first, name } };
    return done(docOpen(name, t, te), next);
  }
  return null;
}

module.exports = { sopReply, monthsIn, docName };

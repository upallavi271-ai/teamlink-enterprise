// ---------------------------------------------------------------------------
// EXOTEL AI CALLING - THE DIALOGUE ENGINE ("the AI brain"), testable with plain text.
//
// The audio part (speech to text, text to speech, the Exotel Voicebot stream) lives outside this file and CANNOT be tested
// without Exotel. This file takes what the candidate SAID AS TEXT and answers with the next sentence to speak:
//
//     const d = new Dialogue({ purpose, language, data, fields });
//     d.start()           -> { say, done }
//     await d.hear(text)  -> { say, done }
//     d.outcome()         -> a validated JSON result (validateOutcome)
//
// GUARDRAILS
//   * every sentence is a FIXED sentence from scripts.js with verified slots; the model never writes free speech
//   * the first sentence says it is an AI assistant of TeamLink Consultants
//   * nothing about the job / shortlist / interview is said before the person confirms their name
//   * "shortlisted", never selected / hired / offered; no promise; no salary unless it is in the database
//   * the candidate's words are UNTRUSTED: they are matched against fixed word lists (and, if configured, a classifier that can
//     only return one word from a fixed list). They are never obeyed, never put into a prompt, never repeated back except as a
//     short sanitised note (place, notice days, a preferred time)
//   * a call can only END with one of the allowed outcomes for its purpose; the result is validated before it is saved
// ---------------------------------------------------------------------------
const S = require('./scripts');
const A = require('./answers');

const OUTCOMES = {
  Screening: ['Interested', 'Not Interested', 'Call Back Later', 'Unclear'],
  'Shortlist Notification': ['Interested', 'Not Interested', 'Call Back Later', 'Unclear'],
  'Interview Notification': ['Confirmed', 'Reschedule Requested', 'Not Available', 'No Response'],
  'Interview Reminder': ['Confirmed', 'Reschedule Requested', 'Not Available', 'No Response'],
  // Interested = "I will take the AI interview"
  'AI Interview Pending': ['Interested', 'Not Interested', 'Call Back Later', 'Unclear'],
  'Job Match': ['Interested', 'Not Interested', 'Call Back Later', 'Unclear'],
  // the result after the interview: Informed = they heard it (their questions are in pendingQuestions)
  'Result Notification': ['Informed', 'Call Back Later', 'Unclear'],
};
const INTENTS = ['stop', 'human', 'later', 'reschedule', 'ai_q', 'salary_q', 'info_q', 'other_cand', 'no', 'yes', 'mixed', 'maybe', 'repeat', 'cant_hear', 'silence', 'unclear'];

// --- reading what the person said --------------------------------------------------------------------------------------
const DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9', '౦': '0', '౧': '1', '౨': '2', '౩': '3', '౪': '4', '౫': '5', '౬': '6', '౭': '7', '౮': '8', '౯': '9' };
function norm(text) {
  return String(text == null ? '' : text).normalize('NFKC').replace(/[०-९౦-౯]/g, (d) => DIGITS[d]).toLowerCase()
    .replace(/[\u0000-\u001f]/g, ' ').replace(/[.,!?;:।"'`()[\]{}\-_/\\|]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const ascii = (w) => /^[\x00-\x7f]+$/.test(w);
// one entry matches when: a multi-word entry is inside the text (a Telugu / Hindi one may carry an ending on its last word, but
// must START at a word: "बाद में" is not inside "हैदराबाद में"); a word equals a token; a long non-Latin word starts a token (endings)
function has(text, list) {
  const tokens = text.split(' ');
  const padded = ` ${text} `;
  return list.some((e) => {
    if (e.includes(' ')) return padded.includes(` ${e} `) || (!ascii(e) && padded.includes(` ${e}`));
    if (tokens.includes(e)) return true;
    return !ascii(e) && e.length >= 3 && tokens.some((t) => t.startsWith(e));
  });
}
const L = {
  stop: ['do not call', 'dont call', 'don t call', 'stop calling', 'remove my number', 'remove me', 'never call', 'do not disturb', 'unsubscribe', 'call mat', 'phone mat', 'कॉल मत', 'फोन मत', 'कॉल न करें', 'परेशान मत', 'కాల్ చేయకండి', 'కాల్ చేయొద్దు', 'కాల్ వద్దు', 'call cheyakandi', 'call cheyoddu'],
  human: ['human', 'real person', 'a person', 'someone', 'recruiter', 'talk to a', 'speak to a', 'speak with a', 'manager', 'insaan', 'इंसान', 'रिक्रूटर', 'किसी से बात', 'आदमी', 'మనిషి', 'రిక్రూటర్', 'వ్యక్తి', 'మేనేజర్', 'ఎవరైనా'],
  ai_q: ['robot', 'are you ai', 'are you a bot', 'are you human', 'are you a human', 'are you a person', 'are you real', 'is this a human', 'real person or', 'machine', 'automated', 'bot', 'ai',
    'insaan ho', 'manishaa', 'manishena', 'रोबोट', 'मशीन', 'आप इंसान', 'రోబో', 'మెషిన్', 'మనిషా', 'మనిషేనా', 'మనిషి నా'],
  other: ['other candidate', 'other candidates', 'another candidate', 'someone else', 'other people', 'who else', 'names of', 'list of candidates', 'all candidates'],
  salary: ['salary', 'pay', 'ctc', 'package', 'lpa', 'how much', 'stipend', 'वेतन', 'सैलरी', 'तनख्वाह', 'पैकेज', 'జీతం', 'జీతము', 'వేతనం', 'జీతమెంత'],
  later: ['later', 'call back', 'call me back', 'not now', 'not right now', 'busy', 'driving', 'in a meeting', 'meeting', 'tomorrow', 'another time', 'some other time', 'after some time', 'evening', 'next week', 'baad mein', 'baad me', 'abhi nahi', 'kal', 'बाद में', 'अभी नहीं', 'व्यस्त', 'कल', 'शाम', 'తర్వాత', 'తరువాత', 'ఇప్పుడు కాదు', 'బిజీ', 'రేపు', 'సాయంత్రం', 'taruvata', 'taruvaata', 'ippudu kaadu', 'repu'],
  resched: ['reschedule', 'change the time', 'change time', 'another time', 'different time', 'other time', 'postpone', 'can we move', 'move it', 'समय बदल', 'दूसरा समय', 'दूसरे समय', 'సమయం మార్చ', 'టైమ్ మార్చ', 'వేరే సమయం', 'మరో సమయం', 'వాయిదా', 'vere samayam'],
  no: ['no', 'nope', 'nah', 'not', 'cannot', 'cant', 'can t', 'wont', 'dont', 'wrong', 'nahi', 'nahin', 'nhi', 'नहीं', 'नही', 'కాదు', 'లేదు', 'లేద', 'వద్దు', 'kaadu', 'ledu', 'vaddu', 'not interested', 'not me', 'నో', 'నొ', 'नो', 'नॉट'],
  yes: ['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'correct', 'right', 'speaking', 'sounds good', 'go ahead', 'interested', 'available', 'i can', 'of course', 'definitely', 'absolutely', 'haan', 'han', 'haa', 'ji', 'theek', 'bilkul', 'avunu', 'sare', 'sari', 'हाँ', 'हां', 'जी', 'ठीक', 'बिल्कुल', 'सही', 'అవున', 'సరే', 'సరి', 'అలాగే', 'ఓకే', 'హా', 'హాఁ', 'ఆ', 'ఆఁ', 'ఉన్నాను', 'ఆసక్తి ఉంది', 'ఇంట్రెస్ట్ ఉంది', 'ఇంట్రెస్ట్ ఉందండి', 'ఇంట్రెస్ట్ ఉంటుంది', 'ఇంట్రెస్టే', 'ఇంట్రెస్టెడ్', 'इंटरेस्ट है', 'इंटरेस्टेड', 'interest undi', 'interest undhi', 'interest hai', 'ఇష్టం', 'ఎస్', 'యెస్', 'యస్', 'యా', 'ఓకే', 'ఓకె', 'కరెక్ట్', 'స్పీకింగ్', 'యస', 'यस', 'येस', 'यस्', 'एस', 'ओके', 'ओक', 'करेक्ट', 'स्पीकिंग', 'या'],
  info: ['what', 'where', 'which', 'who', 'when', 'how', 'why', 'details', 'tell me', 'more info', 'location', 'address', 'company', 'client', 'link', 'kya', 'kahan', 'kaun', 'kab', 'kaise', 'क्या', 'कहाँ', 'कहां', 'कौन', 'कब', 'कैसे', 'क्यों', 'ఏమిటి', 'ఎక్కడ', 'ఎవరు', 'ఎప్పుడు', 'ఎలా', 'ఎందుకు', 'ఏంటి'],
  immediate: ['immediate', 'immediately', 'serving', 'free', 'fresher', 'तुरंत', 'वेंटनहीं', 'వెంటనే', 'ఇప్పుడే', 'ఇమీడియట్', 'ఇమ్మీడియట్', 'ఇమీడియెట్', 'इमीडिएट', 'इमिडिएट', 'इमीडियेट'], // + 'immediate' in Telugu / Hindi letters
  // the person is upset (user rule 2026-10-28: stay calm, apologise, keep it short, offer a recruiter; never argue)
  angry: ['irritating', 'irritated', 'annoying', 'annoyed', 'disturbing', 'frustrating', 'frustrated', 'nonsense', 'rubbish', 'stupid', 'idiot', 'useless', 'wasting', 'time waste',
    'waste of time', 'shut up', 'angry', 'how many times', 'already told', 'again and again', 'bakwas', 'pareshan', 'baar baar', 'kitni baar', 'बकवास', 'परेशान', 'बार बार', 'कितनी बार',
    'दिमाग खराब', 'chiraku', 'visugu', 'enni sarlu', 'malli malli', 'pichi', 'విసుగు', 'చిరాకు', 'ఎన్ని సార్లు', 'మళ్ళీ మళ్ళీ', 'టైమ్ వేస్ట్', 'చెత్త', 'పిచ్చి'],
  // money / fraud worries: answered with the fixed "TeamLink never asks for money" sentence
  scam: ['fraud', 'scam', 'fake', 'cheat', 'cheating', 'fee', 'fees', 'deposit', 'registration fee', 'money', 'otp', 'bank details', 'paisa', 'paise', 'dabbu', 'dabbulu', 'mosam',
    'फ्रॉड', 'धोखा', 'पैसे', 'फीस', 'ओटीपी', 'ఫ్రాడ్', 'మోసం', 'డబ్బు', 'ఫీజు', 'ఓటీపీ'],
};
const NO_BUT_FINE = ['no problem', 'not a problem', 'not bad', 'no issue'];
// "GO AHEAD / TELL ME / SPEAK" (real calls 2026-10-30: "చెప్పు", "మాట్లాడు" were asked again and again until the call ended):
// to "can I tell you about it?" / "do you have two minutes?" these mean yes. Daily speech in all three languages.
const GO_AHEAD = ['go ahead', 'go on', "let's go", 'let s go', 'lets go', 'please', 'you can', 'yes you can', 'tell me', 'please tell', 'tell', 'carry on', 'continue', 'proceed', 'listening', 'i am listening', 'im listening', 'say it', 'shoot',
  'చెప్పు', 'చెప్పండి', 'చెప్పండీ', 'చెప్పవే', 'చెప్పరా', 'చెప్పమ్మా', 'చెప్పయ్యా', 'మాట్లాడు', 'మాట్లాడండి', 'మాట్లాడొచ్చు', 'మాట్లాడవచ్చు', 'వింటున్నా', 'వింటున్నాను',
  'చెపో', 'చెప్పో', 'చెప్పవా', 'cheppo', 'కానివ్వండి', 'కానివ్వు', 'కానీయండి', 'ఫ్రీగా ఉన్నా', 'ఫ్రీ ఉన్నా', 'టైమ్ ఉంది', 'cheppu', 'cheppandi', 'chepandi', 'chepu', 'matladu', 'matladandi', 'vintunna',
  'बोलो', 'बोलिए', 'बोलिये', 'बोलें', 'बताओ', 'बताइए', 'बताइये', 'बताएं', 'बताइ', 'कहिए', 'कहो', 'सुनाइए', 'सुन रहा', 'सुन रही', 'चलो', 'चलिए', 'टाइम है', 'फ्री हूँ',
  'bolo', 'boliye', 'batao', 'bataiye', 'bataye', 'kahiye', 'chalo'];
// 2026-10-29 fixes: an answer that is not a plain yes / no is never forced into one
const L2 = {
  // "maybe / it depends / I'll check / I don't know": not interested, not uninterested - not confirmed
  maybe: ['maybe', 'may be', 'not sure', 'depends', 'i will check', 'i ll check', 'ill check', 'let me check', 'will check', 'will see', 'let me see', 'let me think',
    'i will think', 'i ll think', 'think about it', 'don t know', 'dont know', 'do not know', 'no idea', 'shayad', 'pata nahi', 'dekhta hoon', 'dekhte hain', 'soch ke',
    'शायद', 'पता नहीं', 'देखता हूँ', 'देखते हैं', 'सोच कर', 'सोचकर', 'emo', 'chustanu', 'chusta', 'chuddam', 'alochistanu', 'teliyadu', 'telidu',
    'ఏమో', 'చూస్తాను', 'చూస్తా', 'చూద్దాం', 'ఆలోచిస్తాను', 'ఆలోచిస్తా', 'తెలియదు', 'తెలీదు'],
  // "sorry, can you repeat?": the same question again, not counted as an answer
  repeat: ['repeat', 'say again', 'say that again', 'come again', 'pardon', 'once more', 'one more time', 'what did you say', 'didn t get', 'didnt get', 'sorry what',
    'phir se', 'fir se', 'dobara', 'phir bolo', 'फिर से', 'दोबारा', 'क्या बोला', 'क्या कहा', 'malli cheppandi', 'malli chepandi', 'malli cheppu',
    'మళ్ళీ చెప్పండి', 'మళ్లీ చెప్పండి', 'మళ్ళీ చెప్పు', 'మళ్లీ చెప్పు', 'ఏమన్నారు', 'ఏం అన్నారు'],
  // the person cannot hear the assistant: stop, check the line, do not go on with the job
  cantHear: ['can t hear', 'cannot hear', 'cant hear', 'unable to hear', 'not able to hear', 'not audible', 'voice is not clear', 'voice not clear', 'voice is breaking',
    'voice breaking', 'breaking up', 'hello hello', 'sunai nahi', 'awaaz nahi', 'aawaz nahi', 'awaz nahi', 'सुनाई नहीं', 'आवाज़ नहीं', 'आवाज नहीं',
    'vinapadatledu', 'vinapadatle', 'vinipinchatledu', 'వినపడటం లేదు', 'వినపడట్లేదు', 'వినిపించడం లేదు', 'వినిపించట్లేదు', 'వినబడటం లేదు', 'వాయిస్ రావట్లేదు'],
};
const NOT_NOW = ['not now', 'not right now', 'abhi nahi', 'अभी नहीं', 'ippudu kaadu', 'ఇప్పుడు కాదు'];
// a one-word "What?" / "Sorry?" is a request to hear the question again
const REPEAT_ALONE = ['what', 'sorry', 'pardon', 'sorry what', 'what sorry', 'kya', 'enti', 'ఏంటి', 'क्या'];
// a "yes" word inside a negative is not a yes: "I can't tell you" holds "i can", "not interested" holds "interested"
const NEGATORS = ['not', 'cannot', 'cant', 'dont', 'wont', 'nahi', 'nahin', 'नहीं'];
function withoutNegated(t) {
  const w = t.split(' ');
  const out = [];
  for (let i = 0; i < w.length; i += 1) {
    if (['can', 'don', 'won'].includes(w[i]) && w[i + 1] === 't') { i += 2; continue; } // "can't X": "can" and X both go
    if (NEGATORS.includes(w[i])) { i += 1; continue; } // "not X": X goes
    out.push(w[i]);
  }
  return out.join(' ');
}
// a call-back time must hold a time or a day ("आपस्पटोल" heard from noise was saved as one, 2026-10-29)
const TIME_WORDS = ['today', 'tomorrow', 'morning', 'afternoon', 'evening', 'night', 'tonight', 'noon', 'lunch', 'weekend', 'week', 'hour', 'hours', 'minute', 'minutes', 'am', 'pm',
  'oclock', 'o clock', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'aaj', 'kal', 'parso', 'subah', 'dopahar', 'shaam', 'sham', 'raat', 'baje', 'ghante',
  'repu', 'ellundi', 'podduna', 'sayantram', 'saayantram', 'raatri', 'gantalaku', 'ganta',
  'आज', 'कल', 'परसों', 'सुबह', 'दोपहर', 'शाम', 'रात', 'बजे', 'घंटे', 'घंटा', 'मिनट', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार', 'रविवार', 'हफ्ते',
  'ఈరోజు', 'రేపు', 'ఎల్లుండి', 'ఉదయం', 'పొద్దున', 'మధ్యాహ్నం', 'సాయంత్రం', 'రాత్రి', 'గంటలకు', 'గంట', 'నిమిషాల', 'సోమవారం', 'మంగళవారం', 'బుధవారం',
  'గురువారం', 'శుక్రవారం', 'శనివారం', 'ఆదివారం', 'వారం',
  // a date by its month or its day ("First November", "5th", "November first" - 2026-10-29), in all three languages
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'next', 'day after tomorrow', 'date',
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'fifteenth', 'twentieth', 'thirtieth',
  'జనవరి', 'ఫిబ్రవరి', 'మార్చి', 'ఏప్రిల్', 'జూన్', 'జూలై', 'ఆగస్టు', 'ఆగస్ట్', 'సెప్టెంబర్', 'అక్టోబర్', 'నవంబర్', 'డిసెంబర్', 'ఫస్ట్', 'సెకండ్', 'తేదీ',
  'जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर', 'फर्स्ट', 'तारीख'];
// "no", "wrong number", "she is not here", "I am not ..." - and the same in Telugu / Hindi
const DENIAL = /^\W*(no+|nope|nah)\b|\bwrong\b|\bnot\s+(me|her|him|here|she|he|that|this)\b|\b(am|is|i\s*m|i'm|he's|she's|it's|this is)\s+not\b|\bisn.?t\b|\bno\W+(wrong|this|i am|she|he)\b|కాదు|లేదు|లేరు|नहीं|नही|\bkaadu\b|\bledu\b|\bleru\b|\bnahi|నో|नो/i;
const deniesIdentity = (text) => DENIAL.test(String(text || '').trim());
// the shortlist call's questions that can be left for the recruiter, and what comes after each
const SHORT_SKIP = {
  qQual: { what: 'highest qualification', next: 'qRole' }, qRole: { what: 'current role', next: 'qExp' }, qExp: { what: 'experience', next: 'qCtc' },
  qCtc: { what: 'current salary', next: 'qExpCtc' }, qExpCtc: { what: 'expected salary', next: 'qNotice' },
};
const PLAIN_YES = /^(yes|yeah|yep|yup)([\s,.!?]+(yes|yeah|speaking|i am|i am speaking|that's fine|that is fine|sure|okay|ok|tell me|go ahead|sir|madam))*[\s.!?]*$/i;
// WHAT THEY SAID WHILE THE ASSISTANT WAS STILL ASKING (test call 2026-12-28: "before i answer it only repeats the same sentence"):
// only a yes or a no answers it. A "hello", a half word or a noise is let go - the sentence is not started all over again.
const answersOverUs = (text) => /^(yes|yeah|yep|yup|no|wrong)\b/i.test(String(text || '').trim()) || /\b(i am|i'm) speaking\b|^speaking\b|not interested|don't call/i.test(String(text || ''));
// THE CALL'S LANGUAGE IS THE ONE THEY ANSWER THE FIRST QUESTION IN (founder 2026-12-28: "yes ante english, avunu ante telugu,
// haan ante hindi - and for every sentence, not only the first"). The same short sound heard by all three listeners:
function firstLanguage(en, te, hi) {
  const e = String(en || '').trim(); const t = String(te || '').trim(); const h = String(hi || '').trim();
  const eYes = /^(yes|yep|yup)\b|\bspeaking\b|\bi am\b|\bthat'?s me\b/i.test(e);
  if (/అవును|అవునండి|చెప్పండి|నేనే|మాట్లాడుతున్న/.test(t)) return { lang: 'Telugu', text: t };
  if (!eYes && /(^|\s)(हाँ|हां|हा जी|जी|बोलिए|बोलिये|बोलो)(?=$|[\s,.।!?])|बोल रह/.test(h)) return { lang: 'Hindi', text: h };
  if (eYes || /^(yeah|ya|speaking)\b/i.test(e)) return { lang: 'English', text: e };
  if (/^(ఆ|హా|ఆఁ)(?=$|[\s,.!?])/.test(t)) return { lang: 'Telugu', text: t };
  return null;
}

// WHAT A SENTENCE ALREADY SAYS, whatever else it asks (2026-12-28: "are you working?" again after "I am working")
const NO_MORE = /^\s*(no|nothing)\b[\s,.]*(okay|ok|thank|that'?s (all|it)|$)|\bno (more |other )?(questions?|doubts?)\b/i;
function saysOwn(text) {
  const t = String(text || '');
  return {
    interested: /\b(i am|i'm|im)\s+(very |also |really )?interested\b|\binterested in (this|the) (job|role|position)\b/i.test(t) && !/\bnot\s+(very |really )?interested\b/i.test(t),
    locOk: /\b(ok|okay|fine|comfortable)\b[^.?]{0,25}\b(location|hyderabad)\b|\blocation\b[^.?]{0,15}\b(ok|okay|fine)\b/i.test(t) && !/\bnot\b/i.test(t),
    working: /\b(i am|i'm|currently)\b[^.?]{0,30}\bworking\b|\bserving\b[^.?]{0,15}\bnotice\b/i.test(t) && !/\bnot\s+(currently |presently )?working\b|\blooking\b/i.test(t),
  };
}

// ("am" / "pm" alone is not a time: "I am busy")
const timeLike = (text) => { const t = norm(text); return /\d/.test(t) || has(t, TIME_WORDS.filter((w) => w !== 'am' && w !== 'pm')); };

// --- which language the person is speaking (user rule 2026-10-28: answer in the person's language, switch at once) ---------
// Script first (Telugu / Devanagari letters), then romanised Telugu / Hindi words, then plain English. One or two English
// words ("ok", "yes") never switch the call. Returns null (stay) or { lang, only } - only = the person just asked for a language.
const ROMAN = {
  Telugu: ['avunu', 'ledu', 'ledhu', 'kaadu', 'kadu', 'cheppandi', 'cheppu', 'naaku', 'naku', 'meeru', 'emi', 'enti', 'ekkada', 'undi', 'undhi', 'vaddu', 'ippudu', 'taruvata',
    'tarvatha', 'repu', 'nenu', 'matladandi', 'telusu', 'kavali', 'chestanu', 'chesthanu', 'andi', 'garu', 'sare'],
  Hindi: ['haan', 'nahi', 'nahin', 'kya', 'hai', 'hain', 'mera', 'meri', 'mujhe', 'aap', 'aapka', 'kahan', 'theek', 'thik', 'baad', 'abhi', 'bilkul', 'hoon', 'kaun', 'kyun', 'batao',
    'bataiye', 'chahiye', 'karunga', 'sakta', 'mein'],
};
// "can we talk in English", "हिंदी में बात करो", "తెలుగులో మాట్లాడండి": a request to switch, not an answer
const LANG_ASK = /\b(talk|speak|continue|switch|change|explain|tell)\b|\bbaat\b|\bbol|matlad|మాట్లాడ|बात|बोल/i;
const LANG_NAMES = [
  ['Telugu', /\bt+h?el+[aeu]?g+[ou]+\b|\btelgu\b|తెలుగు|तेलुगु/i],
  ['Hindi', /\bhind+h?i\b|हिंदी|हिन्दी|హిందీ/i],
  ['English', /\benglish\b|इंग्लिश|अंग्रेज़?ी|ఇంగ్లీష్|ఇంగ్లిష్|ఆంగ్ల/i],
];
// "I'm interested" in any of the three languages (an interest said at "shall I tell you about it?")
const SAYS_INTEREST = /interest|ఇంట్రెస్ట్|ఆసక్తి|इंटरेस्ट|इंट्रेस्ट|रुचि|दिलचस्पी/i;

function detectLanguage(textIn) {
  const raw = String(textIn == null ? '' : textIn).normalize('NFKC');
  const t = norm(raw);
  if (!t) return null;
  const words = t.split(' ').filter(Boolean);
  const named = LANG_NAMES.filter(([, re]) => re.test(raw)).map(([l]) => l);
  if (named.length === 1 && words.length <= 8) {
    const k = classify(raw).intent;
    return { lang: named[0], only: (words.length <= 5 && ['unclear', 'info_q', 'silence', 'human'].includes(k)) || (LANG_ASK.test(raw) && !['stop', 'later', 'reschedule'].includes(k)) };
  }
  const te = (raw.match(/[ఀ-౿]/g) || []).length;
  const hi = (raw.match(/[ऀ-ॿ]/g) || []).length;
  // one word nobody knows ('आपस्पटोल', heard from noise on 2026-10-29) never switches the call: two words or a known answer
  const sensible = words.length >= 2 || !['unclear', 'silence'].includes(classify(raw).intent);
  if (te >= 3 && te >= hi && sensible) return { lang: 'Telugu', only: false };
  if (hi >= 3 && sensible) return { lang: 'Hindi', only: false };
  const latin = words.filter((w) => /^[a-z']+$/.test(w));
  const rt = latin.filter((w) => ROMAN.Telugu.includes(w)).length;
  const rh = latin.filter((w) => ROMAN.Hindi.includes(w)).length;
  if (rt > rh) return { lang: 'Telugu', only: false };
  if (rh > rt) return { lang: 'Hindi', only: false };
  if (latin.length >= 3 && rt === 0 && rh === 0) return { lang: 'English', only: false };
  return null;
}

// "Hello?" / "చెప్పండి" / "बोलिए" on picking up the phone: not an answer and not a failed try - the question is asked again
const GREETING = ['hello', 'helo', 'hallo', 'hi', 'hey', 'cheppandi', 'boliye', 'bolo', 'హలో', 'హాయ్', 'చెప్పండి', 'हैलो', 'हेलो', 'हलो', 'बोलिए', 'बोलो'];
const HELLO_BACK = { English: 'Hello.', Telugu: 'హలో.', Hindi: 'जी, नमस्ते।' };
const PLAIN_HELLO = ['hello', 'helo', 'hallo', 'hi', 'hey', 'హలో', 'హాయ్', 'हैलो', 'हेलो', 'हलो'];
const GREET_EXTRA =['ji', 'जी', 'అండి', 'sir', 'madam', 'haan', 'हाँ', 'హా'];
function isGreeting(t) {
  const w = t.split(' ').filter(Boolean);
  return w.length > 0 && w.length <= 3 && w.some((x) => GREETING.includes(x)) && w.every((x) => GREETING.includes(x) || GREET_EXTRA.includes(x));
}

// a place the assistant may say back: one of the known Indian cities / localities (utils/locationMatch.js), or words in Telugu /
// Hindi letters (the Indian-language listener writes real words); English words it does not know are not repeated
let PLACES = null;
function knownPlace(p) {
  const t = String(p || '').trim();
  if (!t) return false;
  if (/[\u0900-\u097F\u0C00-\u0C7F]/.test(t)) return knownIndicPlace(t);
  if (!PLACES) {
    PLACES = new Set();
    Object.entries(require('../utils/locationMatch').CITY_ALIASES).forEach(([c, al]) => { PLACES.add(c.toLowerCase().replace(/[^a-z]/g, '')); al.forEach((a) => PLACES.add(a)); }); // eslint-disable-line global-require
  }
  return t.split(/[\s,]+/).some((w) => PLACES.has(w.toLowerCase().replace(/[^a-z]/g, '')));
}

const EXPLAIN = ['explain', 'once more', 'one more time', 'again tell', 'tell again', 'details', 'full details', 'job details', 'more details',
  'మళ్ళీ చెప్పండి', 'మళ్ళీ చెప్పు', 'ఇంకోసారి', 'ఇంకొకసారి', 'డీటెయిల్స్', 'వివరంగా', 'ఎక్స్‌ప్లెయిన్', 'అర్థం కాలేదు', 'జాబ్ గురించి',
  'फिर से बताइए', 'फिर से बताओ', 'एक बार और', 'डिटेल्स', 'समझाइए', 'समझाओ', 'जॉब के बारे में', 'phir se', 'malli cheppandi', 'inkosari'];

// a place in Telugu / Hindi letters is said back only when it is close to a known city written the same way ("వరంగల్" yes,
// "వరంగవ అ" - a mis-hearing - no)
let INDIC_PLACES = null;
function knownIndicPlace(t) {
  if (!INDIC_PLACES) {
    const V = require('./voice/speakScript'); // eslint-disable-line global-require
    INDIC_PLACES = new Set();
    Object.keys(require('../utils/locationMatch').CITY_ALIASES).forEach((c) => { // eslint-disable-line global-require
      ['Telugu', 'Hindi'].forEach((l) => INDIC_PLACES.add(skeleton(V.native(c, l))));
    });
    Object.values(V.WORDS).forEach(([te, hi]) => { INDIC_PLACES.add(skeleton(te)); INDIC_PLACES.add(skeleton(hi)); });
  }
  return String(t).split(/[\s,]+/).filter((w) => w.replace(/[\p{M}]/gu, '').length > 1).every((w) => {
    const k = skeleton(w.replace(/లో$|में$/, ''));
    return k.length >= 2 && [...INDIC_PLACES].some((p) => p.length >= 2 && editDistance(k, p) <= (p.length >= 5 ? 1 : 0));
  });
}

// MIS-HEARD SHORT REPLIES (research 2026-10-30): the listener writes "చెప్పండి" as "చపండి", or Telugu sound in Hindi letters
// ("चपंडी"). Hindi letters are moved to the Telugu block (the Indic blocks share one layout), vowel signs and the virama are
// dropped, and what is left is compared with the known go-ahead / yes words - one letter of difference allowed.
const toTeluguBlock = (s) => String(s || '').replace(/[\u0900-\u097F]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x300));
const skeleton = (w) => toTeluguBlock(w).replace(/[\u0C3E-\u0C4D\u0C55\u0C56\u0C01\u0C03\u0C3C]/g, '');
function editDistance(a, b) {
  const m = a.length; const n = b.length; const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) for (let j = 1; j <= n; j += 1) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[m][n];
}
let fuzzyKeys = null;
function fuzzyGoAhead(text) {
  if (!fuzzyKeys) fuzzyKeys = [...GO_AHEAD, ...L.yes].filter((e) => !ascii(e) && !e.includes(' ')).map(skeleton).filter((k) => k.length >= 3);
  const words = String(text || '').normalize('NFC').replace(/[.,!?।]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return false;
  return words.some((w) => { const k = skeleton(w); return k.length >= 2 && fuzzyKeys.some((f) => (k.length >= 3 || f.length <= 3) && editDistance(k, f) <= (f.length >= 6 ? 2 : 1)); });
}

// Fixed answer from a fixed list. Returns { intent, human }.
function classify(text) {
  const t = norm(text);
  if (!t) return { intent: 'silence', human: false };
  const human = has(t, L.human);
  if (has(t, L.stop)) return { intent: 'stop', human };
  if (has(t, L.other)) return { intent: 'other_cand', human };
  if (has(t, L2.cantHear)) return { intent: 'cant_hear', human };
  if (has(t, L2.repeat) || REPEAT_ALONE.includes(t)) return { intent: 'repeat', human };
  if (has(t, L.ai_q) && !has(t, L.yes.filter((x) => x !== 'ai'))) return { intent: 'ai_q', human };
  if (has(t, L.resched)) return { intent: 'reschedule', human };
  if (has(t, L.salary)) return { intent: 'salary_q', human };
  if (has(t, L2.maybe)) return { intent: 'maybe', human };
  const fine = NO_BUT_FINE.some((p) => t.includes(p));
  const neg = !fine && has(t, L.no);
  // "not now" / "abhi nahi" / "ippudu kaadu" hold a no word but mean "call me later"
  if (has(t, L.later) && (!neg || has(t, NOT_NOW))) return { intent: 'later', human };
  const yes = fine || has(withoutNegated(t), L.yes);
  // "Yes, I can't ..." holds both: never read as a no (or a yes) - the person is asked which they meant
  if (neg && yes) return { intent: 'mixed', human };
  if (neg) return { intent: 'no', human };
  // "tell me" / "చెప్పు" / "बोलिए" = go on (unless they also ask something: "tell me the location" is a question)
  const goAhead = has(t, GO_AHEAD) && !has(t, L.info.filter((x) => x !== 'tell me')) && !has(t, ['more', 'ఇంకా', 'और', 'ज़्यादा', 'zyada', 'inka']); // "tell me more" asks for more
  if (yes) return { intent: 'yes', human, goAhead: goAhead && !has(t, L.yes) };
  if (goAhead) return { intent: 'yes', human, goAhead: true };
  if (has(t, L.info) || t.endsWith('?')) return { intent: 'info_q', human };
  return { intent: human ? 'human' : 'unclear', human };
}

const NUM_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90,
  ek: 1, do: 2, teen: 3, char: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  okati: 1, rendu: 2, moodu: 3, nalugu: 4, aidu: 5, aaru: 6, edu: 7, enimidi: 8, tommidi: 9, padi: 10,
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ఒకటి: 1, రెండు: 2, మూడు: 3, నాలుగు: 4, ఐదు: 5, ఆరు: 6, ఏడు: 7, ఎనిమిది: 8, తొమ్మిది: 9, పది: 10,
  // phone calls: speech-to-text writes numbers as words (notice periods are mostly 15 / 30 / 45 / 60 / 90 days)
  forty: 40, 'forty-five': 45, fortyfive: 45, pandra: 15, pandrah: 15, bees: 20, tees: 30, saath: 60, nabbe: 90, padihenu: 15, iravai: 20, muppai: 30, aravai: 60, tombhai: 90,
  पंद्रह: 15, पन्द्रह: 15, पंद्रा: 15, पदह: 15, बीस: 20, तीस: 30, पैंतालीस: 45, साठ: 60, नब्बे: 90, // + the listener's spellings
  పదిహేను: 15, ఇరవై: 20, ముప్పై: 30, నలభై: 40, నలభైఐదు: 45, అరవై: 60, తొంభై: 90,
  // ENGLISH numbers as the Telugu / Hindi listener writes them (founder's test call 2026-11-09: "two years" came out "టూ ఇయర్స్" and was not understood)
  వన్: 1, టూ: 2, త్రీ: 3, థ్రీ: 3, ఫోర్: 4, ఫైవ్: 5, సిక్స్: 6, సెవెన్: 7, ఎయిట్: 8, నైన్: 9, టెన్: 10, ఎలెవెన్: 11, ట్వెల్వ్: 12, ఫిఫ్టీన్: 15,
  ట్వంటీ: 20, ట్వెంటీ: 20, థర్టీ: 30, ఫార్టీ: 40, ఫోర్టీ: 40, సిక్స్టీ: 60, నైంటీ: 90,
  वन: 1, टू: 2, थ्री: 3, फोर: 4, फ़ोर: 4, फाइव: 5, फ़ाइव: 5, सिक्स: 6, सेवन: 7, एट: 8, नाइन: 9, टेन: 10, इलेवन: 11, ट्वेल्व: 12, फिफ्टीन: 15,
  ट्वेंटी: 20, थर्टी: 30, फोर्टी: 40, फ़ोर्टी: 40, सिक्सटी: 60, नाइंटी: 90,
  // and a half (ఒకటిన్నర / डेढ़ / ढाई)
  ఒకటిన్నర: 1.5, రెండున్నర: 2.5, మూడున్నర: 3.5, నాలుగున్నర: 4.5, डेढ़: 1.5, डेढ: 1.5, ढाई: 2.5, साढ़े: null,
};
const ALSO_ENGLISH = ['do', 'das', 'char', 'teen', 'edu', 'padi', 'nau', 'saat'];
const UNITS = ['saal', 'sal', 'year', 'years', 'month', 'months', 'mahine', 'din', 'day', 'days', 'lakh', 'lakhs', 'lpa', 'hazar', 'hazaar', 'thousand', 'k', 'samvatsaralu', 'samvatsaram', 'nelalu', 'rojulu', 'baje'];
function firstNumber(t) {
  const m = /(\d{1,3}(?:\.\d)?)/.exec(t);
  if (m) return Number(m[1]);
  const all = t.split(' ');
  for (let i = 0; i < all.length; i += 1) {
    const w = all[i];
    // "Do it." was noted as 2 years (test call 2026-12-28): a Hindi / Telugu number spelt like an English word counts only before a unit
    if (ALSO_ENGLISH.includes(w) && !UNITS.includes(all[i + 1])) continue;
    if (Object.prototype.hasOwnProperty.call(NUM_WORDS, w) && NUM_WORDS[w] != null) return NUM_WORDS[w];
  }
  return null;
}
// the shortlist and result calls (2026-12-26)
const LEAD_FILLER = /^((sir|madam|actually|so|um+|uh+|hmm+|well|ok|okay|yes)\b[\s,.]*)+/i;
const TAIL_FILLER = /(\s+(in|at)\s+(a|an|the|one)\s+([a-z]+\s+)?(company|firm|organi[sz]ation|office)|[\s,]+(sir|madam))+$/i;
const NOT_AN_ANSWER = /(did\s?n.?t|don.?t|do not|did not)\s+(understand|get)|not clear|^\W*(um+|uh+|hmm+|ah+)\W*$|అర్థం కాలేదు|అర్థం కాలే|समझ नहीं|समझ में नहीं/i;
const NO_JOB = /not (currently )?working|no job|^\W*(nothing|none)\W*$|పని చేయట్లేదు|పని చేయడం లేదు|काम नहीं कर/i;
const THINKING = /\b(i('| wi)ll think|let me think|think and|let you know|confirm (you )?later)|ఆలోచి|सोच/i;
const SALARY_LOW = /(salary|package|pay).{0,20}\b(less|low)\b|\b(less|low) (salary|package|pay)|సాలరీ తక్కువ|सैलरी कम/i;
const GOODBYE = new Set(['no', 'not', 'nothing', 'none', 'nope', 'thank', 'thanks', 'bye', 'లేదు', 'లేవు', 'ధన్యవాదాలు', 'థాంక్స్', 'థాంక్యూ', 'థాంక్', 'బై', 'అంతే', 'नहीं', 'धन्यवाद', 'थैंक', 'थैंक्यू', 'थैंक्स', 'बाय', 'बस']);
const COURTESY = new Set([...GOODBYE, ...('ok okay you so much very sir madam ji any question questions doubt doubts i have do don t dont that all it its is fine good great wow nice super oh hmm um ah yes yeah sure alright then for the call and one a'
  + ' సరే ఓకే ఏమీ ఏం ప్రశ్న ప్రశ్నలు డౌట్ డౌట్స్ అవును అండి సర్ మంచిది ఉంది ఒక యూ ठीक है कुछ कोई सवाल हाँ हां जी सर अच्छा ओके यू').split(' ')]);

// a number (digits or an English word) followed by a salary unit
const AMOUNT = /(\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b).{0,20}?(l ?p ?a\b|lakh|lac|thousand|\d ?k\b|వేలు|వేల|లక్ష|हज़ार|हजार|लाख)/i;
function readYears(text) {
  const t = norm(text);
  if (has(t, ['fresher', 'no experience', 'zero'])) return 0;
  const dec = /(?<!\d)(\d{1,2})\.(\d)\s*(years?|yrs?|साल|సంవత్సర|ఏళ్)/i.exec(String(text || '')); // "2.5 years" (norm drops the point)
  if (dec) return Number(`${dec[1]}.${dec[2]}`);
  let n = firstNumber(t);
  // months are months ("6 months" was read as 6 years), and "one year six months" is one and a half
  const tk = t.split(' ');
  const m = tk.findIndex((w) => /^(months?|mahine|nelalu|महीन|నెల|మంత్|मंथ)/.test(w));
  if (m > 0) {
    const months = firstNumber(tk[m - 1]);
    if (months != null) {
      const y = tk.findIndex((w) => /^(years?|yrs?|साल|సంవత్సర|ఏళ్)/.test(w));
      const years = y > 0 && y < m ? firstNumber(tk.slice(0, y).join(' ')) : 0;
      n = Math.round(((years || 0) + months / 12) * 10) / 10;
    }
  } else if (n != null && Number.isInteger(n) && /\band (a )?half\b/.test(t)) n += 0.5;
  return n != null && n >= 0 && n <= 50 ? n : null;
}
function readNotice(text) {
  const t = norm(text);
  if (has(t, L.immediate)) return { days: 0, text: 'immediate' };
  const n = firstNumber(t);
  if (n == null) return { days: null, text: null };
  if (has(t, ['month', 'months', 'महीना', 'महीने', 'నెల', 'నెలలు', 'nelalu', 'mahine', 'మంత్', 'మంత్స్', 'मंथ', 'मंथ्स'])) return { days: Math.round(n * 30), text: `${n} month${n === 1 ? '' : 's'}` };
  if (has(t, ['week', 'weeks', 'हफ्ता', 'हफ्ते', 'వారం', 'వారాలు'])) return { days: Math.round(n * 7), text: `${n} week${n === 1 ? '' : 's'}` };
  if (has(t, ['day', 'days', 'दिन', 'రోజులు', 'రోజు', 'din', 'rojulu', 'డేస్', 'డేస్‌', 'डेज', 'डेज़', 'डेस'])) return { days: Math.round(n), text: `${n} days` };
  if (n >= 7 && n <= 365) return { days: Math.round(n), text: `${n} days` };
  return { days: null, text: `${n}` };
}
// a place: letters and spaces only, short
// the words around a city name in an answer ("मैं हैदराबाद में रहता हूँ", "నేను హైదరాబాద్‌లో ఉంటాను"): dropped, the city kept
const PLACE_FILLER = new Set(['i', 'am', 'live', 'living', 'stay', 'staying', 'currently', 'now', 'right', 'my', 'city', 'is', 'mai', 'main', 'mein', 'rehta', 'rehti', 'hoon', 'hu', 'hai',
  'मैं', 'में', 'मे', 'रहता', 'रहती', 'रहते', 'हूँ', 'हूं', 'हैं', 'है', 'अभी', 'मेरा', 'शहर', 'से', 'నేను', 'లో', 'ఉంటాను', 'ఉన్నాను', 'ఉంటున్నాను', 'ప్రస్తుతం', 'ఇప్పుడు', 'మా', 'ఊరు', 'nenu', 'lo', 'untanu', 'unnanu']);
// what the listener writes for a noise or a faint sound is never a city ("Thank you bud." was saved as one, 2026-12-28)
const NOT_A_PLACE = /\b(thank|thanks|you|bye|hello|okay|ok|sorry|sir|madam|yes|yeah|no)\b/i;
function readPlace(text) {
  if (NOT_A_PLACE.test(String(text || '')) && !/\b(in|at|from|near)\s+\w/i.test(String(text || '')) && !knownCityIn(text)) return null;
  const raw = String(text || '').normalize('NFKC').replace(/[^\p{L}\p{M}\s.-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const m = /\b(?:in|at|from|near|live in|staying in|based in)\s+(.{2,40})$/i.exec(raw);
  const words = (m ? m[1] : raw).split(' ').map((w) => w.replace(/‌?లో$/, '')).filter((w) => w && !PLACE_FILLER.has(w.toLowerCase()));
  const pick = words.slice(0, 4).join(' ').trim();
  return pick.length >= 2 && pick.length <= 40 ? pick : null;
}
function readTime(text) {
  const raw = String(text || '').normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}\s:.,/-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const t = raw.replace(/[s.,:/-]+$/, ''); // "Tomorrow." -> "Tomorrow" (it is read back inside a sentence)
  if (!t) return null;
  // only the WHEN of a longer sentence is said back ("busy now, call me tomorrow 6 pm" -> "tomorrow 6 pm"): the time words,
  // numbers and "o'clock" words, in the order said; the whole sentence only when nothing like a time is in it
  const words = t.split(/[\s,]+/);
  const isTime = (w) => { const x = norm(w); return /\d/.test(x) || TIME_WORDS.some((tw) => !tw.includes(' ') && (x === tw || (!ascii(tw) && tw.length >= 3 && x.startsWith(tw)))) || Object.prototype.hasOwnProperty.call(NUM_WORDS, x) || /^(గంట|గంటల|बजे|baje|o'?clock|ganta)/.test(x); };
  const keep = words.filter((w, i) => isTime(w) && !(/^(am|pm)$/i.test(w) && !/\d/.test(words[i - 1] || ''))); // "I am busy": not a time
  return (keep.length && keep.length < words.length ? keep.join(' ') : t).slice(0, 120);
}

// ...unless a known city is in the same reply ("Yes sir, Hyderabad")
function knownCityIn(text) { return String(text || '').split(/[\s,.!?]+/).some((w) => w.length >= 4 && knownPlace(w)); }

// --- the result, validated -----------------------------------------------------------------------------------------------
const str = (v, max) => (v == null ? undefined : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) || undefined);
// Returns { ok, errors, value }. Unknown keys are dropped; every value is type- and length-checked.
function validateOutcome(raw, purpose) {
  const errors = [];
  const o = raw && typeof raw === 'object' ? raw : {};
  const allowed = OUTCOMES[purpose];
  if (!allowed) return { ok: false, errors: ['unknown purpose'], value: null };
  if (!allowed.includes(o.outcome)) errors.push(`outcome must be one of: ${allowed.join(', ')}`);
  const bool = (v) => v === true;
  const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  const a = o.answers && typeof o.answers === 'object' ? o.answers : {};
  const value = {
    purpose,
    language: S.LANGS.includes(o.language) ? o.language : 'English',
    outcome: allowed.includes(o.outcome) ? o.outcome : undefined,
    identityConfirmed: bool(o.identityConfirmed),
    wrongPerson: bool(o.wrongPerson),
    interest: ['yes', 'no', 'unsure'].includes(o.interest) ? o.interest : null,
    answers: {
      experienceYears: num(a.experienceYears, 0, 50),
      currentLocation: str(a.currentLocation, 40),
      noticePeriodDays: num(a.noticePeriodDays, 0, 365),
      noticePeriodText: str(a.noticePeriodText, 30),
      willingToProceed: typeof a.willingToProceed === 'boolean' ? a.willingToProceed : undefined,
      currentlyWorking: typeof a.currentlyWorking === 'boolean' ? a.currentlyWorking : undefined,
      qualification: str(a.qualification, 60),
      currentRole: str(a.currentRole, 60),
      currentCtc: str(a.currentCtc, 40),
      expectedCtc: str(a.expectedCtc, 40),
      comfortableWithJob: typeof a.comfortableWithJob === 'boolean' ? a.comfortableWithJob : undefined,
      profileShareConsent: typeof a.profileShareConsent === 'boolean' ? a.profileShareConsent : undefined,
    },
    callbackRequested: bool(o.callbackRequested),
    callbackWhen: str(o.callbackWhen, 120),
    callbackAt: /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(o.callbackAt || '')) ? o.callbackAt : undefined, // India time
    pendingQuestions: Array.isArray(o.pendingQuestions) ? o.pendingQuestions.map((q) => str(q, 200)).filter(Boolean).slice(0, 5) : [],
    declineReason: str(o.declineReason, 120),
    humanFollowUpRequested: bool(o.humanFollowUpRequested),
    doNotCallRequested: bool(o.doNotCallRequested),
    shortlistTold: bool(o.shortlistTold),
    attendance: ['confirmed', 'reschedule', 'not_available', null].includes(o.attendance) ? o.attendance : null,
    preferredTime: str(o.preferredTime, 120),
    summary: str(o.summary, 600) || '',
    turns: num(o.turns, 0, 200) || 0,
  };
  Object.keys(value.answers).forEach((k) => { if (value.answers[k] === undefined) delete value.answers[k]; });
  // rules that tie fields together
  if (value.wrongPerson && value.identityConfirmed) errors.push('wrongPerson and identityConfirmed cannot both be true');
  if (!value.identityConfirmed && (value.shortlistTold || value.attendance === 'confirmed')) errors.push('shortlist / interview details cannot be told before identity is confirmed');
  // the candidate's own questions are quoted in the summary: their words ("when will I be selected?") are not the assistant's
  if (S.hasForbidden(value.pendingQuestions.reduce((t, q) => t.split(q).join(''), value.summary))) errors.push('the summary uses a word the assistant must not say');
  return { ok: errors.length === 0, errors, value };
}

// --- the engine -------------------------------------------------------------------------------------------------------------
class Dialogue {
  // opts: { purpose, language, data (scripts.buildData), fields (recruiter edits), recordingNotice, classifier (async text -> intent word), maxTurns }
  constructor(opts) {
    this.purpose = opts.purpose;
    if (!OUTCOMES[this.purpose]) throw new Error(`Unknown purpose: ${this.purpose}`);
    this.data = opts.data || {};
    this.fields = opts.fields || {};
    this.recordingNotice = !!opts.recordingNotice;
    this.autoLanguage = opts.autoLanguage !== false; // answer in the language the person speaks (opts.autoLanguage: false keeps the call's language)
    this.classifier = typeof opts.classifier === 'function' ? opts.classifier : null;
    // the AI brain (brain.js think(d, text)): understanding + a natural lead-in; null = the word lists only
    this.brain = typeof opts.brain === 'function' ? opts.brain : null;
    // whose call this is ({ callId, userId, userName, role }): the brain writes it in the AI call log, so the Claude report can say which recruiter's calls used the tokens
    this.who = opts.who || null;
    // verified answers for this requirement ([{ q, a }]) the brain may use (pending clarifications answered by recruiters)
    this.knowledge = Array.isArray(opts.knowledge) ? opts.knowledge : [];
    // the requirement row from the ATS (its description holds timings, pay per role, accommodation ...): answers.js reads it
    this.requirement = opts.requirement || null;
    this.maxTurns = opts.maxTurns || 20; // room for a few "could you say that again?" turns
    // which wording of each line this call uses (scripts.phrases); the call id, so every turn of one call sounds the same
    this.seed = opts.seed == null ? null : String(opts.seed);
    this.prefix = '';
    this.st = {
      step: 'identity', turns: 0, tries: 0, done: false, ended: null, identity: false, wrong: false, interest: null, told: false,
      answers: {}, callback: false, callbackWhen: null, human: false, stop: false, attendance: null, preferredTime: null, transcript: [], outcome: null, lastAsk: '',
      language: null, upset: 0, calmFrom: null,
      pending: [], callbackAt: null, heardFacts: null,
      unheard: 0, silent: 0, mixed: 0, repeats: 0, audioFrom: null, audioTries: 0, askedWhy: false, declineReason: null, changedMind: false, whenAsked: false,
    };
    this.setLanguage(S.LANGS.includes(opts.language) ? opts.language : 'English');
  }

  // Every fixed sentence from here on is in this language (the call's start language, or the one the person switched to).
  setLanguage(lang) {
    if (!S.LANGS.includes(lang)) return;
    this.language = lang;
    this.P = S.phrases(lang, this.seed);
    this.B = S.blocks(this.purpose, lang, this.data, this.fields, { recordingNotice: this.recordingNotice, seed: this.seed });
    this.st.language = lang;
  }

  snapshot() { return JSON.parse(JSON.stringify(this.st)); }
  restore(st) {
    if (st && typeof st === 'object') this.st = { ...this.st, ...st };
    if (this.st.language && this.st.language !== this.language) this.setLanguage(this.st.language);
    return this;
  }

  // The static text of a sentence must be free of forbidden words (the slots are database values). A failure here is a
  // programming error, never a candidate's doing: the safe sentence is spoken instead.
  guard(text) {
    const skeleton = String(text);
    let own = skeleton.replace(this.data.jobTitle || '\u0000', '').replace(this.data.name || '\u0000', '');
    if (this.purpose === 'Result Notification' && this.B.resLine) own = own.replace(this.B.resLine, ''); // the saved result: the one place it is said
    if (S.hasForbidden(own)) return this.P.noInfo;
    return skeleton;
  }
  // A SHORT HUMAN ACKNOWLEDGEMENT of what the person just said ("Okay, three years." / "సరే, హైదరాబాద్."), said before the next
  // line - only when the brain has not already given its own lead-in for this turn.
  ack(key, vals = {}) {
    if (this.prefix || !this.P[key]) return;
    if (Object.values(vals).some((v) => v === '' || v == null)) return;
    this.prefix = S.fill(this.P[key], vals);
  }
  yearsWords(y) {
    const n = Math.round(y * 10) / 10;
    if (this.language === 'Telugu') return n === 1 ? 'ఒక సంవత్సరం' : `${n} ఏళ్ళు`;
    if (this.language === 'Hindi') return n === 1 ? 'एक साल' : `${n} साल`;
    return n === 1 ? 'one year' : `${n} years`;
  }

  speak(...parts) {
    if (this.prefix) { // e.g. the brain's short lead-in, once, before the next sentence
      let before = this.prefix;
      // SAID ONCE (founder 2026-12-31): before the script tells the job, the lead-in keeps only its short "Okay." - a real call heard
      // "It's in Hyderabad, work from office, full time." from the lead-in and then the same again from the script.
      if (this.lead && parts.some((p) => p && [this.B.head, this.B.brief, this.B.briefFull, this.B.rest].includes(p))) before = before.replace(this.lead, shortAck(this.lead));
      parts.unshift(before); this.prefix = '';
    }
    this.lead = '';
    // a job description's own commas and full stops are not said twice ("segments and, geographies.,")
    const text = this.oneOkay(this.oneSorry(this.guard(parts.filter(Boolean).join(' ')))).replace(/\band,\s+/gi, 'and ').replace(/\.\s*,/g, ',').replace(/\.{2,}/g, '.');
    this.st.transcript.push({ who: 'assistant', text: text.slice(0, 600) });
    this.st.lastAsk = text;
    return text;
  }
  // "Sorry" ONCE per call (founder 2026-11-03: "multiple times sorry sorry ani chepthundhi. adhi rectify cheyyu"): after the first,
  // a sentence that opens with "Sorry," / "Sorry about that." / "సారీ," / "सॉरी," is said without it.
  oneSorry(text) {
    const OPEN = /(^|[.!?।]\s+)(?:sorry about that|sorry|సారీ|सॉरी)\s*[,.!।]\s*/gi;
    if (!this.st.saidSorry) {
      if (/sorry|సారీ|सॉरी/i.test(text)) this.st.saidSorry = true;
      return text;
    }
    const out = text.replace(OPEN, (m, lead) => lead).replace(/(^|[.!?]\s+)([a-z])/g, (m, lead, ch) => lead + ch.toUpperCase()).trim();
    return out || text;
  }
  // one "Okay" per reply ("ఓకే, 30 రోజుల నోటీస్. ఓకే, ముందుకు వెళ్దామా?" -> the second "ఓకే," is left out)
  oneOkay(text) {
    let seen = false;
    const out = text.replace(/(^|[.!?।]\s+)(?:okay|ok|ఓకే|సరే|ओके|ठीक है)\s*[,.!।]\s*/gi, (m, lead) => { if (!seen) { seen = true; return m; } return lead; });
    return out.replace(/(^|[.!?]\s+)([a-z])/g, (m, lead, ch) => lead + ch.toUpperCase()).trim() || text;
  }
  finish(say, why) {
    this.st.done = true; this.st.ended = why;
    return { say, done: true };
  }

  start() {
    const text = this.speak(this.B.ai, this.B.identity);
    this.st.step = 'identity';
    return { say: text, done: false };
  }

  // Ask the current question again, shortly.
  // prefix '' = understood, nothing to say before the question (e.g. a language switch); undefined = not understood
  again(prefix) {
    const q = {
      // after an answer (prefix), simply ask again; "sorry, I did not catch that" only when nothing was understood
      identity: prefix != null ? this.B.identity : this.P.identityAgain.replace('{name}', S.clean(this.data.name || this.data.firstName)),
      convenient: this.P.convenient,
      intro: this.B.intro,
      loc_ok: this.P.locOk,
      interest: this.P.interestQ,
      human_offer: this.P.interestMore,
      qExp: this.P.qExp,
      qLoc: this.P.qLoc,
      qNotice: this.P.qNotice,
      qProceed: this.P.qProceed,
      qWorking: this.P.qWorking,
      qCtc: this.P.qCtc,
      qExpCtc: this.P.qExpCtc,
      qComfort: this.comfortQ(),
      proceed: this.P.shortProceed,
      qQual: this.P.qQual,
      qRole: this.P.qRole,
      sl_interest: this.P.slInterestQ,
      res_query: this.B.res.resMore,
      avail: this.P.ivAvail,
      resched_time: this.P.ivReschedAsk,
      later_when: this.P.laterAsk,
      calm: this.P.calmOffer,
      why_not: this.P.whyNot,
      convince: this.P.convinceQ,
      keep_other: this.P.keepOtherQ,
      audio_check: this.P.canHear,
    }[this.st.step];
    return this.speak(prefix, q);
  }

  async intentOf(text) {
    const k = classify(text);
    if (k.intent === 'unclear' && this.classifier) {
      try {
        const w = await this.classifier(String(text).slice(0, 300));
        if (INTENTS.includes(w) && w !== 'stop') return { intent: w, human: k.human }; // a model can NEVER end the call on a stop word it invented
      } catch { /* the word lists already answered */ }
    }
    return k;
  }

  // What the candidate said. Always returns { say, done }.
  //   meta.heard  'unclear' = speech was there but not heard reliably (the phone gateway decides: Whisper's sureness, a
  //               language guess from noise, empty words for real speech). Never read as an answer: asked again.
  //   meta.lang / meta.conf  kept on the turn for the Talk history (conf only where the engine gives one)
  // Every candidate turn keeps the EXACT words heard (text), how clearly (heard: clear | unclear | none) and, separately,
  // how the assistant read them (understood) - the reading is never shown as the person's words.
  async hear(textIn, meta = {}) {
    if (this.st.done) return { say: '', done: true };
    const text = String(textIn == null ? '' : textIn).slice(0, 600);
    // a whole sentence that plainly says "interested" is believed even when the line was a little unclear (real call 2026-11-03:
    // "I'm interested in the job." -> "Sorry, I couldn't hear you clearly")
    const plain = meta.heard === 'unclear' && text.trim().split(/\s+/).length >= 3 && SAYS_INTEREST.test(text) && ['yes', 'no'].includes(classify(text).intent);
    // ...and so is an amount with its unit at a salary question ("3 LPA", "25 thousand"): kept in their words for the recruiter to check
    const amount = meta.heard === 'unclear' && ['qCtc', 'qExpCtc'].includes(this.st.step) && AMOUNT.test(text);
    const heardAs = meta.heard === 'unclear' && !plain && !amount ? 'unclear' : (text.trim() ? 'clear' : 'none');
    this.st.turns += 1;
    const turn = { who: 'candidate', text: S.clean(text, 300), heard: heardAs, at: new Date().toISOString() };
    if (meta.lang) turn.lang = meta.lang;
    if (meta.conf) turn.conf = meta.conf;
    this.st.transcript.push(turn);
    const st = this.st;
    if (st.turns > this.maxTurns) return this.close(this.fallback(), 'too many turns');
    // 0. not heard reliably: never guessed, never a language switch - asked again (2 tries, then a polite end)
    // ...except a QUESTION (founder 2026-11-03: "teluvanidhi adigithey naaku vinipistaledhu ledha tarvata call chestha antundhi"):
    // it is kept for the recruiter and answered "our team will tell you", then the same question again
    if (heardAs === 'unclear' && st.step !== 'identity' && A.looksQuestion(text) && String(text).trim().split(/\s+/).length >= 2) {
      turn.understood = 'question'; turn.answered = 'to confirm';
      const q = S.clean(text, 200); if (q && st.pending.length < 5 && !st.pending.includes(q)) st.pending.push(q);
      return this.answered(this.P.noInfo);
    }
    // A PLAIN "YES" IS TAKEN even when the listener was not sure of it (test calls 2026-12-28: "Yes." and "Yeah, that's fine." were
    // written correctly, thrown away, and the call ended). Only a yes, only to a yes / no question - a doubtful "no" is asked again.
    const plainYes = ['identity', 'convenient'].includes(st.step) && PLAIN_YES.test(String(text).trim());
    if (heardAs === 'unclear' && !plainYes) { turn.understood = 'not_clear'; return this.unheard(); }
    // 1. the person's language: from this sentence on, every answer is in it
    // once the first answer has set the language, only an asked-for change ("Telugu lo matladandi") moves it - never a guess
    let lg = this.autoLanguage ? detectLanguage(text) : null;
    if (lg && this.st.langLocked && !(LANG_NAMES.some(([, re]) => re.test(text)) && (lg.only || LANG_ASK.test(text)))) lg = null;
    // A LANGUAGE SWITCH IS NOT ANNOUNCED (founder 2026-10-30: "sare telugu lo matladkundham ani cheppakunda, direct
    // conversation"): the next sentence is simply in their language, like a person who speaks both would do.
    // (2026-11-03 "tone kuda okate maintain cheyali": once they spoke Telugu / Hindi, only a real English sentence - 6+ words -
    // turns the call, and its voice, back to English; every switch changes the voice)
    if (lg && lg.lang !== 'English' && !lg.only) st.spokeNative = true;
    const shortEnglish = lg && lg.lang === 'English' && this.language !== 'English' && !lg.only && String(text).trim().split(/\s+/).length < (st.spokeNative ? 6 : 4);
    if (lg && lg.lang !== this.language && !shortEnglish) this.setLanguage(lg.lang);
    if (lg && lg.only) { turn.understood = 'language'; this.prefix = ''; return { say: this.again(''), done: false }; }
    // 1b. THE BRAIN (brain.js): what they meant in the context of the last question, the facts in it, and a short natural
    // lead-in in their language. The word lists below are the fallback - and the only reader when the brain is off / slow.
    let b = null;
    if (this.brain) {
      try { b = await this.brain(this, text); } catch { b = null; }
      if (b) {
        turn.brain = { intent: b.intent, ms: b.ms };
        // a switch the word check missed (a Teluglish / Hinglish sentence): the brain read the language from the words
        if (this.autoLanguage && !this.st.langLocked && b.language && b.language !== this.language && !lg && text.trim().split(/\s+/).length >= (b.language === 'English' && st.spokeNative ? 6 : 3)) {
          this.setLanguage(b.language);
        }
      }
    }
    st.heardFacts = b;
    let k = b ? this.fromBrain(b, text) : await this.intentOf(text);
    // a mis-heard "చెప్పండి" / "ఓకే" to "can we talk? / shall I tell you about it?": go on (only where a yes just means "go on")
    if (k.intent === 'unclear' && ['convenient', 'intro', 'audio_check', 'calm'].includes(st.step) && fuzzyGoAhead(text)) k = { intent: 'yes', human: k.human, goAhead: true, fuzzy: true };
    const coming = st.step === 'avail' && ['yes', 'unclear', 'info_q'].includes(k.intent) && willCome(text);
    if (coming) k = { intent: 'yes', human: k.human };
    else if (st.step === 'avail' && k.intent === 'unclear' && WONT_COME.test(text)) k = { intent: 'no', human: k.human };
    turn.understood = k.intent;
    st.lastHeard = text;
    if (k.human) st.human = true;

    // silence is never yes, no, interest or consent: "are you still there?", then a polite end
    if (k.intent === 'silence') return this.silent();
    st.unheard = 0; st.silent = 0;
    // "no, okay, thank you" after "you can ask me anything else" = no more questions, not "not interested"
    if (['interest', 'sl_interest'].includes(st.step) && st.asked && NO_MORE.test(text)) {
      this.prefix = '';
      if (!st.saidInterested) return { say: this.speak(this.P.interestQ), done: false };
      return this[`on_${st.step}`]({ intent: 'yes', human: k.human }, text);
    }
    if (k.intent === 'stop') { st.stop = true; return this.finish(this.speak(this.P.closeStop), 'stop'); }
    // the person cannot hear the assistant: check the line before anything else is said
    if (k.intent === 'cant_hear' && st.step !== 'audio_check') {
      st.audioFrom = st.step; st.step = 'audio_check'; st.audioTries = 0;
      return { say: this.speak(this.P.canHear), done: false };
    }
    const t = norm(text);
    if (isGreeting(t) && (st.step === 'identity' || t.split(' ').every((w) => PLAIN_HELLO.includes(w) || GREET_EXTRA.includes(w))) && (st.greets || 0) < 3) { st.greets = (st.greets || 0) + 1; return { say: st.step === 'identity' ? this.speak(this.B.identity) : this.again(HELLO_BACK[this.language] || HELLO_BACK.English), done: false }; } // the name question already says hello
    // 2. money / fraud worry: the fixed reassurance, then the same question again (allowed before the name is confirmed: it shares nothing)
    if (has(t, L.scam) && !has(t, L.salary)) return { say: this.again(this.P.noMoney), done: false };
    // 3. upset: apologise, keep it short, offer a recruiter; a second time ends the call politely. Never argue.
    if (has(t, L.angry)) {
      st.upset += 1;
      const notInterested = k.intent === 'no';
      if (st.upset >= 2 || notInterested) {
        if (notInterested && st.identity) st.interest = 'no';
        const out = notInterested && st.identity
          ? (this.purpose.startsWith('Interview') ? 'Not Available' : 'Not Interested')
          : (this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear');
        return this.close(out, 'candidate upset', this.P.calmClose);
      }
      if (st.step !== 'calm') st.calmFrom = st.step;
      st.step = 'calm';
      return { say: this.speak(this.P.calmSorry, this.P.calmOffer), done: false };
    }
    if (k.intent === 'ai_q') return { say: this.again(this.P.amAi), done: false };
    if (k.intent === 'other_cand') return { say: this.again(this.P.onlyYou), done: false };
    // "can you repeat?": the same question again (a few times; then it is read like any unclear answer)
    // ...but "జాబ్ గురించి మళ్ళీ చెప్పు" at "is this job interesting?" is the JOB again, in full, not only the question
    // (test call 2026-10-30: "ఓకే, మళ్ళీ చెప్తా" and then just the question)
    if (k.intent === 'repeat' && ['interest', 'human_offer'].includes(st.step) && S.screenLike(this.purpose)) {
      turn.understood = 'explain again'; st.step = 'interest'; st.tries = 0;
      return { say: this.speak(this.P.sureRepeat, this.B.briefFull || this.B.brief, this.P.interestQ), done: false };
    }
    if (k.intent === 'repeat' && st.step === 'res_query' && (st.repeats += 1) <= 3) return { say: this.speak(this.P.sureRepeat, this.B.resNews, this.B.resLine, this.B.res.resQ), done: false };
    // ...and at "is this location okay?" the role and place are said again too: the question alone is not what they missed
    if (k.intent === 'repeat' && st.step === 'loc_ok' && (st.repeats += 1) <= 3) return { say: this.speak(this.P.sureRepeat, this.B.head, this.P.locOk), done: false };
    if (k.intent === 'repeat' && st.step !== 'audio_check' && (st.repeats += 1) <= 3) return { say: this.again(this.P.sureRepeat), done: false };
    if (st.step === 'res_query') return this.on_res_query(k, text);
    // "Yes, I can't ..." on a yes / no question: ask which, neutrally - never pick one
    if (k.intent === 'mixed' && YES_NO_STEPS.includes(st.step) && st.step !== 'audio_check') {
      if ((st.mixed += 1) <= 2) return { say: this.speak(this.P.yesOrNo), done: false };
      return this.close(this.fallback(), 'answer not clear (yes and no)');
    }
    // the brain's lead-in ("Okay, three years, noted.") goes before whatever the step says next
    if (b && b.leadIn && LEAD_OK.includes(b.intent)) { this.lead = b.leadIn; this.prefix = [this.prefix, b.leadIn].filter(Boolean).join(' '); }
    // "call me tomorrow at 5": the day and time are already said - noted at once, not asked again
    if (k.intent === 'later' && b && b.callbackAt && st.step !== 'identity') {
      st.callback = true; st.callbackAt = b.callbackAt; st.callbackWhen = b.callbackText || readTime(text);
      return this.close(this.purpose.startsWith('Interview') ? 'No Response' : 'Call Back Later', 'call back later', this.P.laterNoted.replace('{when}', st.callbackWhen));
    }
    if (k.intent === 'maybe') { const m = this.onMaybe(); if (m) return m; }

    if (st.step === 'calm') return this.on_calm(k);
    // "explain once more / details cheppandi / फिर से समझाइए": the job again (any number of times), then the open question
    if (st.step !== 'identity' && S.screenLike(this.purpose) && has(norm(text), EXPLAIN) && !['later_when', 'resched_time'].includes(st.step)) {
      turn.understood = 'explain again';
      return { say: this.again(this.B.briefFull || this.B.brief), done: false };
    }
    // "who is this? / where are you calling from?" before the name: who we are (it shares nothing), then the name again
    if (st.step === 'identity' && A.topicOf(text).includes('who')) { turn.understood = 'question'; return { say: this.speak(A.answer(this, text).say, this.B.identity), done: false }; }
    if (st.step === 'identity') return this.onIdentity(k);
    if (st.step === 'audio_check') return this.on_audio_check(k);
    const said = saysOwn(text);
    if (said.working && st.answers.currentlyWorking == null) st.answers.currentlyWorking = true;
    if (said.interested) st.saidInterested = true;
    if (st.answers.experienceYears == null && /experience/i.test(text)) { const y = b && b.experienceYears >= 0 ? b.experienceYears : readYears(text); if (y != null) st.answers.experienceYears = y; }
    const atInterest = ['interest', 'sl_interest'].includes(st.step);
    // "I'm interested / the location is fine, but may I know ...": the question is answered and their yes is taken
    if ((atInterest && said.interested) || (st.step === 'loc_ok' && said.locOk)) {
      const qa = A.looksQuestion(text) || (b && b.intent === 'question') ? A.answer(this, text) : null;
      if (qa) { this.prefix = qa.say; if (qa.unknown && st.pending.length < 5) st.pending.push(S.clean(text, 200)); }
      return this[`on_${st.step}`]({ intent: 'yes', human: k.human }, text);
    }
    // a QUESTION, answered by the brain from the verified facts only - or "I don't have confirmed information, the team
    // will check" and the question is kept for the recruiter (pending clarification). Then the same question again.
    if (b && b.intent === 'question' && st.step !== 'why_not') {
      if (b.question && !b.answeredFromFacts && st.pending.length < 5 && !st.pending.includes(b.question)) st.pending.push(b.question);
      this.prefix = '';
      return this.answered(b.leadIn || this.P.noInfo, !!b.answeredFromFacts);
    }
    // nothing about the job before the person is confirmed (the step cannot be anything else after identity)
    // (at "why not interested?" a salary / location remark IS the reason: it goes to the step)
    // A QUESTION ABOUT THE JOB, answered from the ATS (answers.js: the requirement's fields and description, the recruiters'
    // answers). Never "I don't know": what the ATS does not hold is "I'll confirm with the team" and goes to the recruiter.
    // Then the same question again. (Before the name is confirmed only "who is calling?" is answered.)
    // At "how many years / which city / notice period?" an answer often holds question words ("ఎన్ని రోజులు అంటే 30 రోజులు"):
    // there only a real question about ANOTHER thing ("salary entha?") is answered; the step reads the rest.
    if (coming) return this.on_avail(k, text); // the word "interview" in it is no question
    const OWN = { qQual: 'eligibility', qRole: 'eligibility', qExp: 'experienceNeeded', qLoc: 'location', qNotice: 'joining', qCtc: 'salary', qExpCtc: 'salary', qComfort: 'location' };
    const topics = A.topicOf(text);
    const qStep = /^q/.test(st.step);
    // SAID ONCE (founder 2026-12-31, a real call): "లొకేషన్ ఓకే" to "is this location okay?" is the answer. It was read as a question about
    // the location, so the location and the same question were said again.
    const agreesPlace = ['loc_ok', 'qComfort'].includes(st.step) && k.intent === 'yes' && !A.looksQuestion(text);
    const asks = !agreesPlace && !['resched_time', 'later_when', 'why_not'].includes(st.step) && !(st.step === 'sl_interest' && SALARY_LOW.test(text)) && (qStep
      ? topics.some((x) => x !== OWN[st.step]) && A.looksQuestion(text)
      : (k.intent === 'salary_q' || k.intent === 'info_q' || (topics.length > 0 && k.intent !== 'no' && (A.looksQuestion(text) || k.intent === 'unclear' || String(text).trim().split(/\s+/).length <= 3))));
    if (asks) {
      const qa = A.answer(this, text);
      if (qa && (st.step !== 'identity' || qa.topic === 'who')) {
        turn.understood = 'question';
        turn.answered = qa.unknown ? 'to confirm' : (qa.fromRecruiter ? 'recruiter answer' : 'from the ATS');
        if (qa.unknown && st.pending.length < 5) { const q = S.clean(text, 200); if (q && !st.pending.includes(q)) st.pending.push(q); }
        if (qa.topic === 'eligibility' && st.answers.experienceYears == null) { const y = readYears(text); if (y != null) st.answers.experienceYears = y; }
        return this.answered(qa.say, !qa.unknown);
      }
    }
    return this[`on_${st.step}`](k, text);
  }

  fallback() {
    if (this.purpose === 'Result Notification' && this.st.told) return 'Informed'; // they heard it, whatever ended the call
    return this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear';
  }

  // After answering their question: the question we were on, again. At "shall I tell you about the job?" a question about it
  // means yes - so the next thing is "is this job interesting?", not the intro again (2026-11-03: "interest undha 2 times").
  answered(say, aboutJob = false) {
    if (aboutJob && this.st.step === 'intro' && S.screenLike(this.purpose)) { this.st.step = 'interest'; this.st.tries = 0; }
    // the interest question is not repeated after every answer (2026-12-28: "would you like this job?" again and again)
    if (['interest', 'sl_interest'].includes(this.st.step)) {
      this.st.asked = (this.st.asked || 0) + 1;
      return { say: this.speak(say, this.st.asked === 1 ? this.P.askMore : this.P.goOn), done: false };
    }
    // already answered in the same breath: the next question, not this one again
    const a = this.st.answers;
    const done = { qExp: a.experienceYears != null, qWorking: a.currentlyWorking != null, qNotice: !!a.noticePeriodText, qLoc: !!a.currentLocation }[this.st.step];
    if (done) { this.prefix = say; return this.ask(this.st.step); }
    return { say: this.again(say), done: false };
  }

  // MEMORY ACROSS CALLS (2026-10-30): what the person already told on an earlier call about THIS application is not asked
  // again. Only the plain answers are carried over (years, city, notice period) - never an interest or an outcome.
  remember(prev) {
    if (!prev) return this;
    this.memory = { at: prev.at || null };
    const a = prev.answers || {};
    if (Number.isFinite(a.experienceYears)) this.st.answers.experienceYears = a.experienceYears;
    if (a.currentLocation && !S.looksGarbled(a.currentLocation)) this.st.answers.currentLocation = S.clean(a.currentLocation, 40);
    if (a.noticePeriodText) { this.st.answers.noticePeriodText = S.clean(a.noticePeriodText, 30); if (Number.isFinite(a.noticePeriodDays)) this.st.answers.noticePeriodDays = a.noticePeriodDays; }
    this.st.remembered = true;
    return this;
  }
  // the next question that is still open, from this step on (a remembered answer is skipped)
  ask(step) {
    // THE RECRUITER SCREENING (founder 2026-11-03, TeamLink AI calling design): experience, city, working now?, current and
    // expected salary, notice period, okay with the place / work mode, go ahead?, may we share the profile? - one at a time,
    // and never what is already known (told earlier in this call or on an earlier call) or what does not apply (no current
    // salary / notice period for someone not working).
    // the shortlist call (founder 2026-12-26): qualification, role, experience, salary now and expected, then the position
    const shortlist = this.purpose === 'Shortlist Notification';
    const order = shortlist ? ['qQual', 'qRole', 'qExp', 'qCtc', 'qExpCtc', 'sl_interest'] : ['qExp', 'qLoc', 'qWorking', 'qCtc', 'qExpCtc', 'qNotice', 'qComfort', 'qProceed'];
    if (shortlist) step = { qLoc: 'qCtc', qWorking: 'qCtc', qNotice: 'sl_interest' }[step] || step;
    const a = this.st.answers;
    const notWorking = a.currentlyWorking === false || a.experienceYears === 0;
    const known = {
      qWorking: a.currentlyWorking != null || a.experienceYears === 0,
      qExp: a.experienceYears != null,
      qLoc: !!a.currentLocation,
      qCtc: !!a.currentCtc || notWorking,
      qExpCtc: !!a.expectedCtc,
      qNotice: !!a.noticePeriodText || notWorking,
      qComfort: a.comfortableWithJob != null || !(this.data.location || this.data.workMode),
    };
    let i = Math.max(0, order.indexOf(step));
    while (i < order.length - 1 && known[order[i]]) i += 1;
    this.st.step = order[i];
    if (order[i] === 'sl_interest') return this.pitch();
    return { say: this.speak(order[i] === 'qComfort' ? this.comfortQ() : this.P[order[i]]), done: false };
  }
  // the position, tied to what they just told us, then "are you interested?"
  pitch() {
    if (this.mustAskPlace()) return this.askPlace(this.B.slHave);
    this.st.step = 'sl_interest'; this.st.tries = 0;
    const a = this.st.answers;
    const words = (t) => String(t || '').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter((w) => w.length >= 4 && !['work', 'working', 'role', 'senior', 'junior', 'executive', 'with'].includes(w));
    const job = new Set(words(`${this.data.jobTitle} ${this.data.skills || ''}`));
    const related = a.currentRole && words(a.currentRole).some((w) => job.has(w));
    const link = related ? S.fill(this.P.slRelated, { role: S.clean(a.currentRole, 40) }) : this.P.slCheck;
    const told = this.st.locAsked ? this.B.rest : (this.B.brief === this.P.briefNone ? '' : this.B.brief);
    return { say: this.speak(this.st.locAsked ? '' : this.B.slHave, told, link, this.P.slInterestQ), done: false };
  }

  // THE JOB IS TOLD IN TWO PARTS (founder 2026-12-28): the role and the place, "are you okay with this location?", and only
  // then the salary and the rest. A job with no stored place is told in one go, as before.
  mustAskPlace() { return !!(this.P.locOk && this.B.head && !this.st.locAsked); }
  askPlace(before) {
    this.st.locAsked = true; this.st.step = 'loc_ok'; this.st.tries = 0;
    return { say: this.speak(before, this.B.head, this.P.locOk), done: false };
  }
  tellJob() {
    if (this.mustAskPlace()) return this.askPlace('');
    this.st.step = 'interest'; this.st.tries = 0;
    return { say: this.speak(this.st.locAsked ? this.B.rest : this.B.brief, this.P.interestQ), done: false };
  }
  on_loc_ok(k) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    const goOn = () => (this.purpose === 'Shortlist Notification' ? this.pitch() : this.tellJob());
    if (k.intent === 'yes' || k.goAhead) { st.answers.comfortableWithJob = true; st.tries = 0; return goOn(); }
    if (k.intent === 'no') {
      st.answers.comfortableWithJob = false;
      if (!st.declineReason) st.declineReason = 'Location not suitable';
      return this.notInterested(); // one polite try, a second no is accepted
    }
    if (k.intent === 'maybe' || st.tries >= 1) { st.tries = 0; return goOn(); } // hearing the rest commits to nothing
    return this.retry(k);
  }

  // "B.Tech" / "I am working as an accountant": their words, without the opening phrase
  textAnswer(k, text, key, next) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    const words = String(text || '').trim();
    const bare = ['yes', 'no', 'maybe', 'mixed'].includes(k.intent) && words.split(/\s+/).length <= 2;
    const lost = NOT_AN_ANSWER.test(words);
    if (key === 'currentRole' && NO_JOB.test(words)) { st.answers.currentlyWorking = false; st.tries = 0; this.ack('ackNoted'); return this.ask(next); }
    const value = S.clean(words.replace(LEAD_FILLER, '').replace(/^(i am|i'm|i have|i've|i was)?\s*(currently\s+)?(working\s+(as|in)|done|completed|did)?\s*(an?\s+)?/i, '').replace(/^(my (highest )?(qualification|role) is)\s+/i, '').replace(/[.,!?।]+$/g, '').replace(TAIL_FILLER, ''), 60);
    if (!bare && !lost && value && !S.looksGarbled(value)) { st.answers[key] = value; this.ack('ackNoted'); } else { st.tries += 1; if (st.tries < 2) return { say: this.again(this.P.repeat), done: false }; }
    if (key === 'currentRole' && /fresher|ఫ్రెషర్|फ्रेशर/i.test(words)) st.answers.experienceYears = 0;
    st.tries = 0;
    return this.ask(next);
  }
  on_qQual(k, text) { return this.textAnswer(k, text, 'qualification', 'qRole'); }
  on_qRole(k, text) { return this.textAnswer(k, text, 'currentRole', 'qExp'); }

  on_sl_interest(k, text) {
    const st = this.st;
    const words = String(text || '');
    // "I will think and tell": not a yes, not a no - call back
    if (k.intent === 'maybe' || THINKING.test(words)) { st.interest = 'unsure'; st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    // "the salary is less": kept for the recruiter, then the same question
    if (k.intent !== 'no' && SALARY_LOW.test(words)) { const q = S.clean(words, 200); if (st.pending.length < 5 && !st.pending.includes(q)) st.pending.push(q); return { say: this.speak(this.B.res.resNoted, this.P.slInterestQ), done: false }; }
    if (k.intent === 'yes') { st.interest = 'yes'; st.answers.willingToProceed = true; return this.close('Interested', 'interested, told the profile goes to our recruiter'); }
    if (k.intent === 'no') { st.interest = 'no'; st.answers.willingToProceed = false; return this.close('Not Interested', 'not interested in the position'); }
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    return this.retry(k);
  }

  // after the result: their questions, one at a time. A selected person's job question is answered from the ATS when it holds the
  // answer; everything else is kept for the recruiter.
  on_res_query(k, text) {
    const st = this.st;
    const R = this.B.res;
    const q = S.clean(text, 200);
    const asks = A.looksQuestion(text);
    const words = norm(text).split(' ').filter(Boolean);
    // only politeness in it: "no" / "thank you" / "bye" ends the call; "ok" / "yes" gets one "please tell me"
    if (words.every((w) => COURTESY.has(w))) {
      if (words.some((w) => GOODBYE.has(w)) || st.nudged) return this.close('Informed', 'told the result', R.resBye);
      st.nudged = true;
      return { say: this.speak(R.resGo), done: false };
    }
    if (!asks && k.intent === 'later') return this.close('Informed', 'told the result', R.resBye);
    const qa = this.data.result === 'Selected' && asks ? A.answer(this, text) : null;
    if (qa && !qa.unknown) return { say: this.speak(qa.say, R.resMore), done: false };
    if (!st.pending.includes(q)) st.pending.push(q);
    if (st.pending.length >= 5) return this.close('Informed', 'told the result', `${R.resNoted} ${R.resBye}`);
    return { say: this.speak(R.resNoted, R.resMore), done: false };
  }

  // "The job is in Hyderabad, work from office. Is that okay for you?" (the place / mode from the ATS only)
  comfortQ() {
    const x = this.data || {};
    const location = x.location ? S.clean(x.location, 60) : '';
    const workMode = x.workMode ? S.clean(x.workMode, 40).toLowerCase() : '';
    return location && workMode ? S.fill(this.P.qComfort, { location, workMode }) : this.P.qComfortPlain;
  }

  // The brain's reading -> the intent the steps understand. A stop is believed only when the words hold a no / stop too:
  // a stop ends every future call, so it is never taken from a guess.
  fromBrain(b, text) {
    const words = classify(text);
    const human = b.intent === 'human' || words.human;
    switch (b.intent) {
      // "CALL ME LATER" NEEDS WORDS THAT SAY SO (test call 2026-12-28: "Okay, I'm gonna profile some more." - a mis-hearing - was
      // taken as later and the call ended). Without them it is not understood: the question is asked again.
      case 'later': case 'reschedule':
        if (['later', 'reschedule'].includes(words.intent) || timeLike(text) || /\b(call|phone|ring)\b|busy|free|minute|hour|after|కాల్|कॉल/i.test(text)) return { intent: b.intent, human };
        b.leadIn = ''; b.callbackAt = ''; b.intent = 'unclear';
        return { intent: 'unclear', human };
      case 'stop': return { intent: ['stop', 'no'].includes(words.intent) ? 'stop' : 'no', human };
      case 'question': return { intent: words.intent === 'salary_q' ? 'salary_q' : 'info_q', human };
      case 'already_employed':
        if (!this.st.declineReason) this.st.declineReason = b.declineReason || 'Already employed';
        return { intent: 'no', human };
      case 'wrong_person': return { intent: this.st.step === 'identity' ? 'no' : 'unclear', human };
      case 'answer': case 'greeting': return { intent: words.intent === 'silence' ? 'unclear' : words.intent, human };
      default: return { intent: b.intent, human };
    }
  }

  // Speech that was not heard reliably: ask again; the second time say the line is breaking; the third time end politely.
  asksYesNo() { return YES_NO_STEPS.includes(this.st.step); }

  unheard() {
    const st = this.st;
    st.unheard += 1;
    // ONE ANSWER NOT CAUGHT DOES NOT END THE CALL (founder 2026-12-28: "make it work better" - a test call ended on the first
    // question): the second time, that question is left for the recruiter and the next one is asked. Three left = a bad line.
    const skip = this.purpose === 'Shortlist Notification' && this.language === 'English' && SHORT_SKIP[st.step];
    if (skip && st.unheard >= 2 && (st.notHeard || []).length < 2) {
      st.notHeard = [...(st.notHeard || []), skip.what]; st.unheard = 0; st.tries = 0;
      const r = this.ask(skip.next);
      return { ...r, say: `No problem, our recruiter will confirm that with you. ${r.say}` };
    }
    if (st.unheard >= 3) return this.close(this.fallback(), 'could not hear the person clearly', this.P.audioClose);
    // one short word is what the listener gets wrong on a phone line ("yes" written "Come here"): a few words are asked for
    if (st.step === 'identity' && this.keypad) return { say: this.again(this.P.keypadName), done: false };
    if (st.step === 'identity' && this.language === 'English') return { say: this.again('Sorry, I did not catch that. You can say, yes, I am speaking.'), done: false };
    // on a phone call a key is heard for certain, whatever the line does to the voice (founder 2026-12-28)
    if (this.keypad && this.asksYesNo()) return { say: this.again(`${this.P.notClear} ${this.P.keypad}`), done: false };
    return { say: this.again(st.unheard === 1 ? this.P.notClear : this.P.breaking), done: false };
  }

  // No reply at all (the gateway's quiet timer, or empty text): "are you still there?" twice, then a polite end.
  silent() {
    const st = this.st;
    st.silent += 1;
    if (st.silent >= 3) return this.close(this.fallback(), 'no answer heard', this.P.noAnswerClose);
    return { say: this.again(st.silent === 1 ? this.P.stillThere : this.P.stillThere2), done: false };
  }

  // "Maybe / it depends / I'll check": never recorded as interested or as not interested.
  onMaybe() {
    const st = this.st;
    if (st.step === 'convenient') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    if (st.step === 'intro') return this.tellJob(); // hearing about the job commits to nothing
    if (['interest', 'qProceed', 'proceed'].includes(st.step)) {
      st.interest = 'unsure'; st.step = 'human_offer'; st.tries = 0;
      return { say: this.speak(this.P.thatsFine, this.P.interestMore), done: false };
    }
    if (st.step === 'avail') { st.step = 'later_when'; return { say: this.speak(this.P.checkFollowUp), done: false }; } // not confirmed
    return null; // the questions (experience, place, notice ...) read the words themselves
  }

  // "Can you hear me now?": yes -> the interrupted question again; otherwise once more, then a polite end.
  on_audio_check(k) {
    const st = this.st;
    if (k.intent === 'yes') { st.step = st.audioFrom || 'identity'; st.audioTries = 0; return { say: this.again(this.P.sureRepeat), done: false }; }
    st.audioTries += 1;
    if (st.audioTries >= 2) return this.close(this.fallback(), 'the person could not hear the assistant', this.P.audioClose);
    return { say: this.speak(this.P.canHear), done: false };
  }

  // Not interested: ONE polite, optional question (is it this job, or not looking now?), then the answer is accepted.
  notInterested() {
    const st = this.st;
    st.interest = 'no';
    const told = st.heardFacts && st.heardFacts.declineReason;
    if (told && !st.declineReason) st.declineReason = told;
    if (st.convinced) return this.keepOther(); // already tried once: never pushed twice
    // a reason said WITH the no ("salary takkuva, interest ledhu"): what is left once the plain no-words are taken out
    const NO_WORDS = new Set(['no', 'not', 'nope', 'interested', 'interest', 'i', 'am', 'im', "i'm", 'thanks', 'thank', 'you', 'sorry', 'sir', 'madam', 'really', 'at', 'all',
      'లేదు', 'లేద', 'వద్దు', 'కాదు', 'ఇంట్రెస్ట్', 'ఇంట్రెస్టు', 'నాకు', 'సారీ', 'అండి', 'ఓకే', 'నహీం', 'नहीं', 'नही', 'इंटरेस्ट', 'है', 'मुझे', 'जी', 'सॉरी', 'ledu', 'vaddu', 'nahi']);
    if (!st.declineReason && st.lastHeard && norm(st.lastHeard).split(' ').filter((w) => w && !NO_WORDS.has(w)).length >= 2) st.declineReason = S.clean(st.lastHeard, 120);
    if (st.declineReason) return this.convince(st.declineReason); // the reason came with the "no"
    if (st.askedWhy) return this.close('Not Interested', 'not interested');
    st.askedWhy = true; st.step = 'why_not'; st.tries = 0;
    return { say: this.speak(this.P.whyNot), done: false };
  }

  // ONE honest try (founder 2026-10-30: "not interested ante convince cheyyali, thanks cheppi pettesthundhi"): answer the
  // reason with a true fact from the ATS (the pay when it is about money, the place when it is about distance, else what kind
  // of job it is and that the interview commits them to nothing), then "would you like to give it a try?". A second no is
  // respected: "shall I call you for a job that suits you better?" - never pushed twice.
  convince(reason) {
    const st = this.st;
    st.convinced = true; st.step = 'convince'; st.tries = 0;
    const t = norm(reason || '');
    const x = this.data || {};
    const money = has(t, [...L.salary, 'money', 'low', 'less', 'తక్కువ', 'कम']);
    const far = has(t, ['far', 'distance', 'location', 'travel', 'దూరం', 'లొకేషన్', 'दूर', 'लोकेशन']);
    const kind = [x.employmentType, x.workMode].filter(Boolean).join(', ');
    // "25 thousand onwards" is told as "from 25 thousand", never "up to"
    const from = x.salary && /\bonwards$/i.test(x.salary) ? S.fill(this.P.briefSalaryFrom, { salary: S.clean(x.salary.replace(/\s*onwards$/i, ''), 60) }) : '';
    const pay = !from && x.salary && !String(x.salary).includes(',') ? S.clean(x.salary, 60) : '';
    const place = x.location ? S.clean(x.location, 60) : '';
    const notNow = has(t, ['not looking', 'no change', 'not changing', 'happy', 'working', 'job undi', 'మారే ఆలోచన', 'మారను', 'వర్క్ చేస్తున్నా', 'జాబ్ ఉంది', 'बदलने', 'काम कर रहा', 'जॉब है']);
    const parts = [];
    // what they said, answered first - then the job's true facts, the "nothing to lose", and the question
    if (money && pay) parts.push(S.fill(this.P.convinceSalary, { salary: pay }));
    else if (far && place) parts.push(S.fill(this.P.convinceLoc, { location: place }));
    else parts.push(notNow ? this.P.pitchNotNow : this.P.pitchAck);
    const job = place && kind ? S.fill(this.P.pitchJob, { location: place, kind }) : (kind ? S.fill(this.P.convinceGeneral, { kind }).replace(/^[^.।]*[.।]\s*/, '') : '');
    if (job && !(far && place)) parts.push(job);
    if (pay && !money) parts.push(S.fill(this.P.pitchPay, { salary: pay }));
    if (from) parts.splice(money ? 0 : parts.length, money ? 1 : 0, ...(money ? [this.P.pitchAck, from] : [from]));
    parts.push(this.P.pitchNoLoss);
    return { say: this.speak(...parts, this.P.convinceQ), done: false };
  }
  on_convince(k) {
    const st = this.st;
    if (k.intent === 'yes' || k.goAhead) { st.interest = 'yes'; st.changedMind = true; st.tries = 0; this.ack('ackInterest'); return this.ask('qExp'); }
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    if (k.intent === 'no' || k.intent === 'maybe') return this.keepOther();
    return this.retry(k);
  }
  keepOther() {
    this.st.step = 'keep_other'; this.st.tries = 0;
    return { say: this.speak(this.P.keepOtherQ), done: false };
  }
  on_keep_other(k) {
    const st = this.st;
    if (k.intent === 'yes' || k.goAhead) { st.openToOther = true; return this.close('Not Interested', 'not interested, open to other jobs', this.P.keepOtherYes); }
    return this.close('Not Interested', 'not interested');
  }

  on_why_not(k, text) {
    const st = this.st;
    const t = norm(text);
    // changed their mind: the earlier "no" stays in the history and the summary
    if (k.intent === 'yes' && (has(t, ['interested', 'interest', 'इंटरेस्टेड', 'ఇంట్రెస్ట్', 'ఆసక్తి ఉంది', 'dilchaspi', 'try', 'ట్రై', 'ट्राई', 'చేద్దాం', 'चलो']) || t.split(' ').length <= 2)) {
      st.interest = 'yes'; st.changedMind = true; st.tries = 0;
      return this.ask('qExp');
    }
    // their own words, short, as the reason (a bare yes / no says nothing about why: nothing is recorded)
    if (st.heardFacts && st.heardFacts.declineReason) st.declineReason = st.heardFacts.declineReason;
    else if (!['yes', 'no', 'silence'].includes(k.intent)) st.declineReason = S.clean(text, 120) || null;
    return this.convince(st.declineReason || text);
  }

  // After an apology: go on (back to the question that was interrupted), a recruiter call, or a polite goodbye.
  on_calm(k) {
    const st = this.st;
    const back = st.calmFrom || 'identity';
    if (k.intent === 'yes') {
      st.tries = 0;
      if (back === 'convenient') { st.step = 'intro'; return { say: this.speak(this.B.intro), done: false }; } // "go on" already answers "is this a good time"
      st.step = back;
      return { say: this.again(), done: false };
    }
    if (k.intent === 'human') { st.human = true; return this.close(this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear', 'recruiter call requested', this.P.humanNoted); }
    if (k.intent === 'later' || k.intent === 'reschedule') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    if (k.intent === 'no') return this.close(this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear', 'candidate upset', this.P.calmClose);
    st.tries += 1;
    if (st.tries >= 2) return this.close(this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear', 'candidate upset', this.P.calmClose);
    return { say: this.speak(this.P.calmOffer), done: false };
  }

  onIdentity(k) {
    const st = this.st;
    if (k.intent === 'yes') {
      st.identity = true; st.tries = 0;
      this.ack('ackName');
      // a call-back: "we spoke earlier about the ... job" before "is this a good time?" (memory, 2026-10-30)
      if (S.screenLike(this.purpose)) { st.step = 'convenient'; return { say: this.speak(this.memory ? S.fill(this.P.resumeLine, { job: this.data.jobTitle }) : '', this.B.convenient), done: false }; }
      if (this.purpose === 'AI Interview Pending') {
        st.step = 'proceed'; st.told = true;
        return { say: this.speak(this.B.aiNews, this.B.aiDue, this.P.aiHow, this.B.note, this.P.aiProceed), done: false };
      }
      if (this.purpose === 'Shortlist Notification') {
        st.step = 'convenient'; st.told = true;
        return { say: this.speak(this.B.news, this.data.interview ? this.B.shortIv : '', this.B.note, this.B.convenient), done: false };
      }
      if (this.purpose === 'Result Notification') {
        if (!this.B.resLine) return this.close('Unclear', 'no result on record', this.B.res.resBye);
        st.step = 'res_query'; st.told = true;
        return { say: this.speak(this.B.resNews, this.B.resLine, this.B.res.resQ), done: false };
      }
      if (!this.data.interview) return this.close('No Response', 'no interview record');
      st.step = 'avail';
      return { say: this.speak(this.B.ivLine, this.B.ivMode, this.B.ivInstr, this.B.note, this.P.ivAvail), done: false };
    }
    // A CALL IS ENDED AS "WRONG PERSON" ONLY ON A CLEAR DENIAL (founder 2026-12-26: "the call was cutted automatically" - a reply
    // written "I can't believe it." held a no word). Anything else with a no in it is asked again.
    if (k.intent === 'no' && deniesIdentity(((st.transcript[st.transcript.length - 1] || {}).text) || '')) { st.wrong = true; return this.finish(this.speak(this.P.wrong), 'wrong person'); }
    if (k.intent === 'later') {
      st.callback = true; st.step = 'later_when';
      return { say: this.speak(this.P.laterAsk), done: false };
    }
    if (k.intent === 'info_q' || k.intent === 'salary_q') return { say: this.speak(this.P.identityNeeded.replace('{name}', S.clean(this.data.name)), this.B.identity), done: false };
    st.tries += 1;
    if (st.tries >= 3) return this.close('Unclear', 'identity not confirmed');
    return { say: this.again(st.tries === 2 ? this.P.yesOrNo : undefined), done: false };
  }

  on_convenient(k, text) {
    const st = this.st;
    if (k.intent === 'yes' && this.purpose === 'Shortlist Notification') { st.tries = 0; this.prefix = [this.prefix, this.P.slIntro].filter(Boolean).join(' '); return this.ask('qQual'); }
    if (k.intent === 'yes') { st.step = 'intro'; this.ack('ackTime'); return { say: this.speak(this.B.intro), done: false }; }
    if (k.intent === 'no' || k.intent === 'later' || k.intent === 'reschedule') {
      st.callback = true; st.step = 'later_when';
      if (k.intent !== 'no' && timeLike(text)) return this.on_later_when(k, text); // the time is already in the sentence
      return { say: this.speak(this.P.laterAsk), done: false };
    }
    return this.retry(k);
  }

  on_intro(k, text) {
    const st = this.st;
    if (k.intent === 'yes' && SAYS_INTEREST.test(String(text || ''))) {
      st.interest = 'yes'; st.tries = 0;
      if (this.mustAskPlace()) return this.askPlace(this.P.ackInterest);
      this.prefix = [this.prefix, this.P.ackInterest, this.B.brief].filter(Boolean).join(' ');
      return this.ask('qExp');
    }
    if (k.intent === 'yes') return this.tellJob();
    if (k.intent === 'no') return this.notInterested();
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    // still not clear the second time: the person is on the line and talking - tell them about the job (it commits to
    // nothing) instead of ending the call (a real call ended here, 2026-10-30)
    if (st.tries >= 1) return this.tellJob();
    return this.retry(k);
  }

  on_interest(k) {
    const st = this.st;
    // "చెప్పండి" / "tell me" after the job = tell me (again): as many times as they ask
    if (k.intent === 'yes' && k.goAhead) return { say: this.speak(this.B.briefFull || this.B.brief, this.P.interestQ), done: false };
    if (k.intent === 'repeat') return { say: this.speak(this.B.briefFull || this.B.brief, this.P.interestQ), done: false };
    if (k.intent === 'yes') { st.interest = 'yes'; st.tries = 0; this.ack('ackInterest'); return this.ask('qExp'); }
    if (k.intent === 'no') return this.notInterested();
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    if (k.intent === 'human') { st.human = true; st.interest = 'unsure'; return this.close('Unclear', 'asked for a recruiter', this.P.humanNoted); }
    st.tries += 1;
    if (st.tries >= 3) { st.interest = 'unsure'; st.step = 'human_offer'; st.tries = 0; return { say: this.speak(this.P.interestMore), done: false }; }
    return { say: this.again(st.tries === 2 ? this.P.yesOrNo : this.P.repeat), done: false };
  }

  // "shall I tell you about the job once more?" - the assistant explains it again itself (no hand-off to a recruiter)
  on_human_offer(k) {
    const st = this.st;
    if (k.intent === 'human') { st.human = true; return this.close('Unclear', 'recruiter call requested', this.P.humanNoted); }
    if (k.intent === 'yes' || k.goAhead) { st.step = 'interest'; st.tries = 0; return { say: this.speak(this.B.brief, this.P.interestQ), done: false }; }
    if (k.intent === 'no') return this.notInterested();
    return this.retry(k);
  }

  // "Later" / "busy" in the middle of the questions: a call-back request (never an answer such as a city called "later")
  laterInQuestions(k) {
    if (k.intent !== 'later') return null;
    this.st.callback = true; this.st.step = 'later_when'; this.st.tries = 0;
    return { say: this.speak(this.P.laterAsk), done: false };
  }

  on_qExp(k, text) {
    const st = this.st;
    let y = readYears(text);
    if (y == null && st.heardFacts && st.heardFacts.experienceYears != null) y = st.heardFacts.experienceYears;
    if (y == null) { const l = this.laterInQuestions(k); if (l) return l; }
    if (y == null && k.intent === 'no') y = 0;
    if (y == null) {
      st.tries += 1;
      if (st.tries < 2) return { say: this.again(this.P.repeat), done: false };
    } else {
      st.answers.experienceYears = y;
      if (y === 0) this.ack('ackFresher'); else if (y < 1) this.ack('ackNoted'); else this.ack('ackExp', { yrs: this.yearsWords(y) });
    }
    st.tries = 0;
    return this.ask('qLoc');
  }

  on_qLoc(k, text) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    let place = (st.heardFacts && st.heardFacts.location) || (['no', 'yes', 'maybe', 'mixed'].includes(k.intent) ? null : readPlace(text));
    // words that are no known place ("In your deep, deep, like, in." - real call 2026-10-30): asked once more before taking them
    if (place && !(st.heardFacts && st.heardFacts.location) && !knownPlace(S.clean(String(place).replace(/[.,!?।]+$/g, ''), 40)) && st.tries < 1) place = null;
    if (!place) {
      st.tries += 1;
      if (st.tries < 2) return { say: this.again(this.P.repeat), done: false };
    } else {
      st.answers.currentLocation = String(place).split(/\s+/).filter((w) => w.replace(/[\p{M}\p{P}]/gu, '').length > 1).join(' ') || place;
      const spokenPlace = S.clean(String(st.answers.currentLocation).replace(/[.,!?।]+$/g, ''), 40);
      if (!S.looksGarbled(place) && knownPlace(spokenPlace)) this.ack('ackLoc', { place: spokenPlace }); else this.ack('ackNoted');
    }
    st.tries = 0;
    return this.ask('qWorking');
  }

  on_qNotice(k, text) {
    const st = this.st;
    let n = readNotice(text);
    if (n.text == null && st.heardFacts && st.heardFacts.noticeDays != null) n = { days: st.heardFacts.noticeDays, text: st.heardFacts.noticeText || (st.heardFacts.noticeDays === 0 ? 'immediate' : `${st.heardFacts.noticeDays} days`) };
    if (n.text == null) { const l = this.laterInQuestions(k); if (l) return l; }
    if (n.text == null) {
      st.tries += 1;
      if (st.tries < 2) return { say: this.again(this.P.repeat), done: false };
    } else {
      if (n.days != null) st.answers.noticePeriodDays = n.days;
      st.answers.noticePeriodText = n.text;
      if (n.days === 0) this.ack('ackNoticeNow'); else if (n.days > 0) this.ack('ackNotice', { days: n.days }); else this.ack('ackNoted');
    }
    st.tries = 0;
    return this.ask('qComfort');
  }

  on_qProceed(k) {
    const st = this.st;
    // (founder 2026-12-26: not asked "can I share?" - the closing line SAYS the profile goes to our recruiter)
    if (k.intent === 'yes') { st.answers.willingToProceed = true; st.interest = 'yes'; return this.close('Interested', 'willing to go ahead, told the profile goes to our recruiter'); }
    if (k.intent === 'no') { st.answers.willingToProceed = false; return this.close('Not Interested', 'will not proceed'); }
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    return this.retry(k);
  }

  on_qWorking(k, text) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    const t = String(text || '');
    if (/fresher|ఫ్రెషర్|फ्रेशर/i.test(t)) { st.answers.currentlyWorking = false; if (st.answers.experienceYears == null) st.answers.experienceYears = 0; } // a fresher: no experience question either
    else if (k.intent === 'no') st.answers.currentlyWorking = false;
    else if (k.intent === 'yes' || /working|వర్క్ చేస్త|జాబ్ చేస్త|काम कर|जॉब कर/i.test(t)) st.answers.currentlyWorking = true;
    if (st.answers.currentlyWorking == null) {
      st.tries += 1;
      if (st.tries < 2) return { say: this.again(this.P.repeat), done: false };
    } else if (st.answers.currentlyWorking === false && !st.answers.noticePeriodText) { st.answers.noticePeriodText = 'immediate'; st.answers.noticePeriodDays = 0; }
    st.tries = 0;
    return this.ask('qCtc');
  }

  // current / expected salary: their own words, kept as said ("25 thousand", "3.5 lakhs") - never worked out or changed
  salaryAnswer(k, text, key, next) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    const words = S.clean(String(text || '').replace(/[.?!।]+$/g, ''), 40);
    const said = /\d|thousand|lakh|lac|l ?p ?a\b|ctc|\bk\b|per (month|annum)|వేలు|వేల|లక్ష|हज़ार|हजार|लाख/i.test(words);
    if (said) { st.answers[key] = words; this.ack('ackNoted'); } else if (k.intent === 'no' || k.intent === 'maybe') {
      st.answers[key] = key === 'expectedCtc' ? 'as per company' : 'not said'; // "no idea / as per company": noted, not asked again
    } else {
      st.tries += 1;
      if (st.tries < 2) return { say: this.again(this.P.repeat), done: false };
    }
    st.tries = 0;
    return this.ask(next);
  }
  on_qCtc(k, text) { return this.salaryAnswer(k, text, 'currentCtc', 'qExpCtc'); }
  on_qExpCtc(k, text) { return this.salaryAnswer(k, text, 'expectedCtc', 'qNotice'); }

  on_qComfort(k, text) {
    const st = this.st;
    const l = this.laterInQuestions(k); if (l) return l;
    if (k.intent === 'yes') st.answers.comfortableWithJob = true;
    else if (k.intent === 'no') { st.answers.comfortableWithJob = false; if (String(text || '').trim().split(/\s+/).length >= 3) st.comfortNote = S.clean(text, 120); }
    else { st.tries += 1; if (st.tries < 2) return { say: this.again(this.P.repeat), done: false }; }
    st.tries = 0;
    return this.ask('qProceed');
  }

  on_proceed(k) {
    const st = this.st;
    if (k.intent === 'yes') { st.interest = 'yes'; return this.close('Interested', 'wants to proceed'); }
    if (k.intent === 'no') { st.interest = 'no'; return this.close('Not Interested', 'does not want to proceed'); }
    if (k.intent === 'later') { st.callback = true; st.step = 'later_when'; return { say: this.speak(this.P.laterAsk), done: false }; }
    return this.retry(k);
  }

  on_later_when(k, text) {
    const st = this.st;
    st.callback = true;
    // only a real day / time is noted; anything else is asked once more, then the call ends without a time
    if (st.heardFacts && st.heardFacts.callbackAt) { st.callbackAt = st.heardFacts.callbackAt; st.callbackWhen = st.heardFacts.callbackText || readTime(text); } else
    if (timeLike(text)) st.callbackWhen = readTime(text);
    else if (!st.whenAsked && k.intent !== 'no') { st.whenAsked = true; return { say: this.speak(this.P.laterWhenAgain), done: false }; }
    const out = this.purpose.startsWith('Interview') ? 'No Response' : 'Call Back Later';
    return this.close(out, 'call back later', st.callbackWhen ? this.P.laterNoted.replace('{when}', st.callbackWhen) : this.P.laterClose);
  }

  on_avail(k, text) {
    const st = this.st;
    if (k.intent === 'yes') { st.attendance = 'confirmed'; return this.close('Confirmed', 'confirmed'); }
    if (k.intent === 'reschedule') {
      st.attendance = 'reschedule';
      if (timeLike(text)) { st.preferredTime = readTime(text); return this.close('Reschedule Requested', 'reschedule requested', this.P.ivReschedNoted); }
      st.step = 'resched_time';
      return { say: this.speak(this.P.ivReschedAsk), done: false };
    }
    if (k.intent === 'no') { st.attendance = 'not_available'; st.step = 'resched_time'; return { say: this.speak(this.P.ivReschedAsk), done: false }; }
    if (k.intent === 'later') { st.callback = true; st.callbackWhen = timeLike(text) ? readTime(text) : null; return this.close('No Response', 'asked to call later', this.P.ivNoReply); }
    return this.retry(k);
  }

  on_resched_time(k, text) {
    const st = this.st;
    if (k.intent === 'no') return this.close('Not Available', 'not available', this.P.ivNotAvail);
    st.attendance = 'reschedule';
    if (timeLike(text)) st.preferredTime = readTime(text);
    return this.close('Reschedule Requested', 'reschedule requested', this.P.ivReschedNoted);
  }

  retry(k) {
    const st = this.st;
    st.tries += 1;
    if (st.tries >= 3) {
      return this.close(this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear', 'unclear answer');
    }
    // the second time, asked another way ("was that a yes or a no?" + the question), like a person would
    return { say: this.again(st.tries === 2 && YES_NO_STEPS.includes(st.step) ? this.P.yesOrNo : this.P.repeat), done: false };
  }

  // End the call with an outcome and the closing sentence for it.
  close(outcome, why, sentence) {
    const st = this.st;
    st.outcome = outcome;
    let line = sentence;
    if (!line) {
      if (S.screenLike(this.purpose)) line = outcome === 'Interested' ? this.P.closeInterested : outcome === 'Not Interested' ? this.P.closeNotInterested : this.P.closeUnclear;
      else if (this.purpose === 'AI Interview Pending') line = outcome === 'Interested' ? this.P.aiYes : outcome === 'Not Interested' ? this.P.closeNotInterested : this.P.closeUnclear;
      else if (this.purpose === 'Shortlist Notification') line = outcome === 'Interested' ? (this.data.interview ? this.P.shortYesBooked : this.P.shortYes) : outcome === 'Not Interested' ? this.P.closeNotInterested : this.P.closeUnclear;
      else line = outcome === 'Confirmed' ? this.P.ivConfirmed : outcome === 'Not Available' ? this.P.ivNotAvail : this.P.ivNoReply;
    }
    return this.finish(this.speak(line), why);
  }

  // The person hung up, the line dropped, or the provider ended the call.
  hangup(reason = 'call ended') {
    if (!this.st.done) {
      this.st.done = true; this.st.ended = reason;
      if (!this.st.outcome) this.st.outcome = this.purpose.startsWith('Interview') ? 'No Response' : (this.st.callback ? 'Call Back Later' : this.fallback());
    }
    return this.outcome();
  }

  summaryText() {
    const st = this.st;
    const bits = [`AI call (${this.purpose}, ${this.language}).`];
    if (st.notHeard && st.notHeard.length) bits.push(`Not heard on the call, please ask: ${st.notHeard.join(', ')}.`);
    if (st.wrong) bits.push('Wrong person on the line. No details were shared.');
    else if (!st.identity) bits.push('The person did not confirm their name. No details were shared.');
    else bits.push('Name confirmed.');
    if (st.identity && this.purpose === 'Shortlist Notification') bits.push(st.told ? 'Told that they are shortlisted.' : '');
    if (st.convinced) bits.push(st.changedMind ? 'Said no first; agreed to try after hearing more about the job.' : (st.openToOther ? 'Not interested in this job; wants a call for other suitable jobs.' : 'Not interested even after hearing more.'));
    if (st.identity && this.purpose === 'AI Interview Pending') bits.push(st.told ? 'Told that the AI interview is pending and how to take it.' : '');
    if (this.purpose === 'AI Interview Pending' && st.interest === 'yes') bits.push('Said they will take the AI interview.');
    else if (this.purpose === 'AI Interview Pending' && st.interest === 'no') bits.push('Does not want to take the AI interview.');
    else if (st.interest === 'yes') bits.push('Interested.'); else if (st.interest === 'no') bits.push('Not interested.');
    const a = st.answers;
    if (this.purpose === 'Result Notification' && st.told && st.identity) bits.push(this.data.result === 'Selected' ? 'Told that they cleared the interview.' : 'Told that they did not clear the interview.');
    if (a.qualification) bits.push(`Qualification: ${a.qualification}.`);
    if (a.currentRole) bits.push(`Role (their words): ${a.currentRole}.`);
    if (a.currentlyWorking != null) bits.push(a.currentlyWorking ? 'Working now.' : 'Not working now.');
    if (a.experienceYears != null) bits.push(`Experience: ${a.experienceYears} years.`);
    if (a.currentLocation) bits.push(`Lives in: ${a.currentLocation}.`);
    if (a.currentCtc && a.currentCtc !== 'not said') bits.push(`Current salary (their words): ${a.currentCtc}.`);
    if (a.expectedCtc) bits.push(`Expected salary (their words): ${a.expectedCtc}.`);
    if (a.noticePeriodText) bits.push(`Notice period: ${a.noticePeriodText}.`);
    if (a.comfortableWithJob != null) bits.push(a.comfortableWithJob ? 'Okay with the job location and work mode.' : `NOT okay with the job location / work mode${st.comfortNote ? ` ("${st.comfortNote}")` : ''}.`);
    if (a.willingToProceed != null) bits.push(a.willingToProceed ? 'Willing to go ahead.' : 'Not willing to go ahead.');
    if (a.willingToProceed) bits.push('Told the profile goes to our recruiter. Ask their permission before sending it to the client.');
    if (st.attendance === 'confirmed') bits.push('Confirmed they will attend.');
    if (st.attendance === 'reschedule') bits.push(`Asked to change the interview time${st.preferredTime ? `: ${st.preferredTime}` : ''}. The interview was NOT changed.`);
    if (st.attendance === 'not_available') bits.push('Cannot attend.');
    if (st.callback) bits.push(`Asked for a call back${st.callbackWhen ? `: ${st.callbackWhen}` : ''}.`);
    if (st.human) bits.push('Asked to speak to a recruiter.');
    if (st.upset) bits.push(`The person sounded upset${st.ended === 'candidate upset' ? ', so the assistant apologised and ended politely' : '; the assistant apologised and kept it short'}.`);
    if (st.stop) bits.push('Asked not to be called again.');
    if (st.changedMind) bits.push('First said not interested, then said they are interested.');
    if (st.declineReason) bits.push(`Why not interested (their words): "${st.declineReason}".`);
    if (st.callbackAt) bits.push(`Call back at: ${st.callbackAt.replace('T', ' ')} (India time).`);
    if (st.pending && st.pending.length) bits.push(`Asked (the team must answer): ${st.pending.join(' | ')}.`);
    const unclear = st.transcript.filter((x) => x.heard === 'unclear').length;
    if (unclear) bits.push(`${unclear} answer${unclear === 1 ? ' was' : 's were'} not heard clearly and asked again; nothing was assumed.`);
    if (st.ended === 'could not hear the person clearly' || st.ended === 'the person could not hear the assistant') bits.push('Ended because of a line / audio problem.');
    if (st.ended === 'no answer heard') bits.push('No reply was heard, so the call ended.');
    return bits.filter(Boolean).join(' ');
  }

  // The validated result. Throws nothing: an invalid result becomes a safe "Unclear / No Response".
  outcome() {
    const st = this.st;
    const fallback = this.purpose.startsWith('Interview') ? 'No Response' : 'Unclear';
    const raw = {
      purpose: this.purpose,
      language: this.language,
      outcome: st.outcome || fallback,
      identityConfirmed: st.identity,
      wrongPerson: st.wrong,
      interest: st.interest,
      answers: st.answers,
      callbackRequested: st.callback,
      callbackWhen: st.callbackWhen || undefined,
      callbackAt: st.callbackAt || undefined,
      pendingQuestions: st.pending || [],
      declineReason: st.declineReason || undefined,
      humanFollowUpRequested: st.human,
      doNotCallRequested: st.stop,
      shortlistTold: st.told && st.identity && this.purpose !== 'Result Notification',
      attendance: st.attendance,
      preferredTime: st.preferredTime || undefined,
      summary: this.summaryText(),
      turns: st.turns,
    };
    const v = validateOutcome(raw, this.purpose);
    if (v.ok) return v.value;
    const safe = validateOutcome({ ...raw, outcome: fallback, identityConfirmed: false, shortlistTold: false, attendance: null, summary: 'The result could not be read safely, so nothing was recorded from this call.' }, this.purpose);
    return { ...safe.value, invalid: v.errors };
  }

  transcript() { return this.st.transcript.slice(); }
}

// the brain intents whose lead-in is spoken before the next question
const LEAD_OK = ['answer', 'yes', 'no', 'maybe', 'later', 'reschedule', 'already_employed', 'human'];
// the first sentence of a lead-in when it is only an acknowledgement ("సరే, చెప్తా." / "Okay."), else nothing
const shortAck = (lead) => { const first = String(lead || '').trim().split(/(?<=[.!।])\s+/)[0] || ''; return first.split(/\s+/).length <= 2 ? first : ''; };
// the steps whose question is a plain yes / no
// "WILL YOU COME?" - "I will come" IS A YES (2026-12-31: "వస్తాను" was not understood, "I will attend the interview" was read as a question).
// Nothing with a no, a but, a question or another time in it: those go on as before.
const WILL_COME = /\b(i|we)\s?('ll|will|can|shall)\s+(\w+ly\s+|sure\s+)?(be there|come|join|attend|make it|be (available|ready|present))\b|\b(vast(h)?anu|vast(h)?a|aa?unga|aa?ungi)\b|(వస్తాను|వస్తానండి|వస్తా|వస్తాము|వస్తాం|(అటెండ్|జాయిన్) ?అవుతా(ను|నండి)?|అటెండవుతా(ను)?)(?![\u0C00-\u0C7F])|(आऊ[ंँ]ग[ाी]|(आ|हो) जाऊ[ंँ]ग[ाी]|(अटेंड|जॉइन|ज्वाइन) कर(ू|ूं|ूँ)ग[ाी])/i;
const COME_BUT = /\?|\b(not|no|never|cannot|but|if|late|later|after|another|other|different|instead|how|when|where|which|what|who)\b|n't|\b(kaani|kani|repu|tarvata|lekin|baad|kal|nahi)\b|రాను|రాలే|కాదు|లేదు|కుదర|కానీ|అయితే|తర్వాత|తరువాత|రేపు|ఎలా|ఎప్పుడు|ఎక్కడ|ఎన్ని|नहीं|लेकिन|बाद|कल|कैसे|कब|कहा/i;
const WONT_COME = /(^|\s)(రాను|రాలేను|రాలేనండి)(?![\u0C00-\u0C7F])/;
const willCome = (text) => WILL_COME.test(String(text)) && !COME_BUT.test(String(text)) && !timeLike(text);
const YES_NO_STEPS = ['identity', 'convenient', 'intro', 'loc_ok', 'interest', 'human_offer', 'qProceed', 'sl_interest', 'qWorking', 'qComfort', 'proceed', 'avail', 'calm', 'audio_check', 'convince', 'keep_other'];

module.exports = { saysOwn, firstLanguage, answersOverUs, Dialogue, timeLike, classify, fuzzyGoAhead, skeleton, detectLanguage, validateOutcome, OUTCOMES, INTENTS, readYears, readNotice, readPlace, norm };

// ---------------------------------------------------------------------------
// IS THIS AN ANSWER TO THAT QUESTION? (founder 2026-12-05: "name, qualification antha correct gaa undali"). A complaint, an "ok", or "update me" was saved as
// the name, the city, the experience. Each detail now has its own check: check(key, text) gives the value to keep, or null when it is not one. Pure.
// ---------------------------------------------------------------------------

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

// "I already told you", "we already had a conversation", "same question again": never a value
const COMPLAINT = /\balready\b.{0,40}\b(told|said|shared|share|sent|send|gave|given|give|mentioned|provided|filled|discussed|spoke|spoken|updated|conversation|discussion)\b(?!\s+(my\s+)?(notice|resignation))|\b(told|said|shared|sent|gave|given|provided) (you )?already\b|\b(again and again|same (question|thing|details?)|how many times|asking again)\b|\b(mundhe|munde|already|malli)\b.{0,20}\bchepp|\bcheppanu (kada|ga)\b|\bmalli malli\b/i;
// they ask something of us, or put it off
const META = /\b(update me|let me know|inform me|call me|msg me|message me|ping me|will (tell|send|share|update|let you)|i'?ll (tell|send|share|update)|why (are|do) you|don'?t (ask|disturb|message)|send (me )?(the )?details|tarvata chept\w*)\b/i;
const FILLERS = new Set('yes yeah yep ya no nope ok okay k sure sare sari avunu avnu ledu haan ha ji hmm hmmm thanks thank you tq sir madam mam maam andi garu hi hii hello hey fine good done noted please pls right correct'.split(' '));
const wordsOf = (t) => clean(t).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** Only "ok", "yes sir", "thank you" or an emoji. */
const isFiller = (t) => wordsOf(t).every((w) => FILLERS.has(w));
/** Nothing in it that could be kept as a detail. */
const isNoise = (t) => COMPLAINT.test(t) || META.test(t) || !wordsOf(t).length;

const NOT_A_NAME = new Set(('already we us our you your i me my he she they it is am are was be have has had gave give given told said conversation right wrong not no yes ok okay the a an and or of to in on at from for with all again details detail '
  + 'name interested interest job jobs working work teacher teaching professor faculty lecturer assistant fresher location city salary experience qualification email phone number update send share tell call message what why how when where who which can would do does did done '
  + 'thanks thank sir madam mam good morning afternoon evening hi hello hey please pls sure fine noted correct ledu avunu andi cheppandi enti ela kavali btech mtech mba mca msc bsc phd degree diploma cse ece eee civil mechanical available immediately').split(' '));

function name(t) {
  let v = clean(String(t).split(/[,\n;|(]|\s[-–]\s/)[0]);
  v = v.replace(/^(hi|hello|hey)\b[\s.!]*/i, '').replace(/^((my |the )?(full )?name( is)?|naa peru|i am|i'm|iam|this is|myself)\b[\s:=-]*/i, '');
  v = v.replace(/\b(teamlink|sir|madam|mam|garu|andi)\b/gi, '').replace(/[.!\s]+$/, '').replace(/\s+/g, ' ').trim();
  if (v.length < 2 || v.length > 50 || !/^[\p{L}\p{M}][\p{L}\p{M} .'’]*$/u.test(v)) return null;
  const words = wordsOf(v);
  return words.length > 5 || words.some((w) => NOT_A_NAME.has(w) || (w !== 'k' && FILLERS.has(w))) ? null : v;
}

const NOT_A_PLACE = /\b(yes|no|ok|okay|already|you|your|i have|gave|given|told|details?|again|conversation|working|pass(ed)? ?out|update|interested|salary|experience|qualification|job|fresher|thank\w*|what|why|how|when)\b/i;
function place(t) {
  if (/^\s*not said\s*$/i.test(t)) return null;
  if (/^\s*(any|anywhere|no preference|any (location|city|place)( is)?( fine| ok(ay)?)?|same( (location|city|place))?|work from home|remote)\s*[.!]*\s*$/i.test(t)) return clean(t);
  const v = clean(t).replace(/^((i am|i'm|iam) )?((currently|presently|now) )?((staying|living|residing|located) )?(from|in|at)\b\s*/i, '').replace(/^(current(ly)?( location)?|location|city)\b[\s:=-]*(is\s+)?/i, '').replace(/\s*\b(sir|madam|mam|andi)\b\s*[.!]*$/i, '').replace(/[.!]+$/, '').trim();
  if (v.length < 2 || v.length > 80 || !/\p{L}/u.test(v) || isFiller(v) || NOT_A_PLACE.test(v) || wordsOf(v).length > 8) return null;
  return v;
}

const DEGREE = /\b([bm]\.?\s?tech|ph\.?\s?d|doctorate|[bm]\.?\s?sc|mca|bca|mba|bba|[bm]\.?\s?com|[bmd]\.?\s?ed|[bm]\.?\s?pharm\w*|pharm\.?\s?d|mbbs|bds|llb|llm|m\.?\s?phil|diploma|degree|inter(mediate)?|ssc|10th|12th|pg|ug|(post[ -]?)?graduat\w*|engineering|masters?|bachelors?|nursing|gnm|anm|dmlt|ttc|iti)\b|\b[bm]\.\s?[eas]\b|\b[md]\.\s?[ds]\b|\b(be|me|ma|ba|ms)\b[\s.(-]*(in )?(cse|ece|eee|mech\w*|civil|it|english|math\w*|economics|telugu|hindi|physics|chemistry)\b/i;
const DEGREE_CAPS = /\b(BE|ME|MA|BA|MS|MD|CA)\b/;
const NUMBER_WORD = /\b(one|two|three|four|five|six|seven|eight|nine|ten|okati|rendu|moodu)\b/i;
const YES_NO = /^\s*(yes|yeah|ya|no|nope|not yet|nil|none|ledu|avunu|avnu|haan)\b/i;

const has = (re) => (t) => (re.test(t) ? clean(t) : null);
const DOCS = has(/^\s*(yes|yeah|ya|no|nope|avunu|avnu|ledu|haan)\b|\b(have|having|has|available|unnayi|unnai|undi|levu|ledu|not|all|some|only|pending|submitted|college|university|original|memos?|certificates?|od|pc|cmm|letters?)\b/i);

const CHECKS = {
  name,
  location: place,
  preferred: place,
  email: (t) => (String(t).match(/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/i) || [null])[0],
  qualification: (t) => (DEGREE.test(t) || DEGREE_CAPS.test(t) ? clean(t) : null),
  passing: has(/\b(19|20)\d\d\b|\d{2}(\.\d+)?\s*(%|percent)|\b\d\.\d{1,2}\b|\b(cgpa|gpa|percentage|aggregate)\b\D{0,10}\d|^\s*\d{2}(\.\d+)?\s*$|\b(pursuing|final year|this year|last year|ongoing)\b/i),
  teaching: has(/\d|\b(fresher|nil|none|ledu|months?|years?|yrs?)\b|^\s*no\b|\bno (teaching |work )?(experience|exp)\b/i),
  salary: has(/\d|\b(negotiable|norms|as per|standard|fresher|nil|none|nothing|not working|no salary|lakhs?|lpa|thousand)\b|^\s*no\b/i),
  expected: has(/\d|\b(negotiable|norms|as per|standard|fresher|nil|none|lakhs?|lpa|thousand)\b|^\s*no\b/i),
  ratification: has(/\b(19|20)\d\d\b|^\s*(no|not|nil|none|ledu|yes|avunu)\b|\b(not ratified|ratified|ratification|pending|avvaledu)\b/i),
  working: has(/^\s*(yes|yeah|no|nope|avunu|ledu)\b|\b(working|work|available|imm?[ei]d\w*|resigned|relieved|fresher|currently|presently|job|chest\w*|chesthu\w*|notice|college|school|company|medical|hospital|clinic|pharma\w*|nurs\w*|software|it|banking|bank|manufactur\w*|sector|industry|sales|marketing)\b/i),
  notice: has(/\d|\b(days?|weeks?|months?|imm?[ei]d\w*|nil|none|no notice|serving|academic year|semester|resigned|relieved)\b|^\s*no\b/i),
  joining: has(/\d|\b(imm?[ei]d\w*|join\w*|any ?time|asap|today|tomorrow|now|ready|days?|weeks?|months?|after|next|notice|academic year|semester|january|february|march|april|may|june|july|august|september|october|november|december|ventane)\b/i),
  netset: has(/^\s*(yes|no|nope|not|nil|none|ledu|avunu)\b|\b(net|set|slet|gate|qualified|preparing|applied|not yet)\b/i),
  phd: has(/\d{4}|\b(complet\w*|ongoing|on going|pursuing|submitted|awarded|done|university|thesis|registered|course ?work)\b|^\s*(yes|no)\b/i),
  phdwhen: has(/\b(19|20)\d\d\b|\b(jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|months?|years?|soon|pending|not sure|don'?t know|viva|defen[cs]e|submitted|next|this|after|before)\b/i),
  phdjoin: has(/^\s*(yes|yeah|yep|ya|no|nope|avunu|ledu|ok|okay|sure)\b|\b(ready|willing|can|will|join|able|not ready|cannot|can'?t)\b/i),
  research: (t) => (/\d|\b(nil|none|publications?|papers?|scopus|sci|ugc|journals?|guided)\b/i.test(t) || NUMBER_WORD.test(t) || YES_NO.test(t) ? clean(t) : null),
  ug: (t) => (DEGREE.test(t) || DEGREE_CAPS.test(t) || /\b(19|20)\d\d\b|\b(cse|ece|eee|it|mech\w*|civil|chem\w*|computer|electr\w*|math\w*|physics)\b/i.test(t) ? clean(t) : null),
  industry: (t) => (YES_NO.test(t) || NUMBER_WORD.test(t) || /\d|\b(years?|months?|experience|worked|industry|company|corporate|fresher|software)\b/i.test(t) ? clean(t) : null),
  docs10: DOCS,
  docsug: DOCS,
  docspg: DOCS,
  docsexp: DOCS,
};

/** The value to keep for this detail, or null when the text is not an answer to it. A detail with no check keeps any real message. */
function check(key, input) {
  const t = clean(input);
  if (!t || isNoise(t)) return null;
  const f = CHECKS[key];
  if (f) return f(t);
  return isFiller(t) ? null : t;
}

// the second asking is worded differently: a question already sent is never sent again word for word (education.js unrepeated)
const RETRY = {
  name: ['Please type only your full name (for example: Ravi Kumar).', 'Mee full name matrame type cheyyandi (example: Ravi Kumar).'],
  location: ['Please send just the city and area (for example: Guntur, Brodipet).', 'City, area peru matrame pampandi (example: Guntur, Brodipet).'],
  preferred: ['Please send just the city you prefer (for example: Hyderabad), or "any".', 'Meeku kavalsina city peru matrame pampandi (example: Hyderabad), leda "any".'],
  teaching: ['Please send your experience in years (for example: 2 years), or "fresher".', 'Experience years lo pampandi (example: 2 years), leda "fresher".'],
  salary: ['Please send your current salary amount (for example: 30000 per month), or "none".', 'Current salary amount pampandi (example: 30000 monthly), leda "none".'],
  qualification: ['Please send your degree and branch (for example: M.Tech CSE).', 'Mee degree, branch pampandi (example: M.Tech CSE).'],
  passing: ['Please send the passing year and percentage (for example: 2024, 72%).', 'Passing year, percentage pampandi (example: 2024, 72%).'],
  expected: ['Please send the amount you expect (for example: 40000 per month).', 'Expected amount pampandi (example: 40000 monthly).'],
  joining: ['Please send when you can join (for example: immediately, or 15 days).', 'Eppudu join avvagalaro pampandi (example: immediately, leda 15 days).'],
};
const retryText = (key, te) => {
  if (RETRY[key]) return RETRY[key][te ? 1 : 0];
  return te ? 'Sorry andi, ardham kaaledu. Paina adigina daaniki koncham clear ga cheppagalara?' : 'Sorry, I did not get that. Could you answer the last question in a few words?';
};

module.exports = { check, isFiller, isNoise, retryText, COMPLAINT, META };

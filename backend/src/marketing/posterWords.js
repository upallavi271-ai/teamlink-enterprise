'use strict';
// A person often TYPES an order to a designer ("Create a premium banner for our clinic", "I want a poster about Diwali offers") where TeamLink expects the words FOR the picture.
// When the AI writer cannot answer, TeamLink builds the words from what was typed, so the order itself was printed on a poster (seen in a client's login, 12 Dec 2026).
// askedFor(text) tells an order from ordinary words and keeps only its subject ("Our clinic"). Plain code: no AI, no database.
const ABOUT = '(?:for|about|on|regarding|announcing|to\\s+announce)';
const DESIGNED = '(?:banner|poster|flyer)s?';
const OTHER = '(?:post|image|picture|design|creative|graphic|advertisement|ad)s?';
const POLITE = "(?:(?:please|kindly|pls|plz)\\s+|(?:can|could|will|would)\\s+you\\s+(?:please\\s+)?|(?:i|we)(?:\\s+(?:want|need|would\\s+like)|'d\\s+like)\\s+(?:you\\s+to\\s+)?)";
const VERB = '(?:create|make|design|generate|build|prepare|draw|write|produce)';
// what may follow the thing asked for: the end, punctuation or the subject. Never another word ("we need a post graduate teacher", "want a picture-perfect smile?")
const END = `(?=\\s*(?:$|[.,:;!?\\n–—])|\\s+-\\s|\\s+${ABOUT}\\b)`;
const MORE = '(?=\\s+(?:with|that|which|showing|using)\\b)'; // only after a banner, poster or flyer: "make a picture that lasts" is an ordinary line
const ORDER = new RegExp(`^\\s*(?:(?:hi|hello|hey)\\b[,!]?\\s*)?(?<lead>${POLITE}|(?:need|want)\\s+)?(?<verb>${VERB}\\s+(?:(?:me|us)\\s+)?)?(?<mid>(?:(?!\\byour\\b)[^.!?\\n]){0,80}?)\\b(?:(?<designed>${DESIGNED})(?![\\w-])(?:${END}|${MORE})|${OTHER}(?![\\w-])${END})`, 'i');
const ABOUT_FIRST = new RegExp(`^\\s*(?:(?:a|an)\\s+)?${DESIGNED}\\s+(?=${ABOUT}\\b)`, 'i'); // "Poster for Diwali offers"
const STARTS_ORDER = /^(?:(?:a|an|one|some)\b|(?:instagram|facebook|linkedin|whatsapp|youtube|social|premium|professional|attractive|new)\b)/i;

// an order about the LOOK ("use blue colours", "add the phone number"); "use sunscreen daily" is the client's own advice and stays
const LOOK = "(?:please|use|add|make|include|keep|put|also|show)\\b[^.\\n]{0,60}?\\b(?:colou?rs?|logo|background|photo|image|phone|number|font|theme|size|address|website)\\b";
// the subject after the thing asked for; further orders about the look are not words for the picture either
function subjectOf(tail) {
  let t = String(tail || '');
  if (/^\s*(?:with|that|which|showing|using)\b/i.test(t)) return '';
  t = t.replace(/^(?:\s*[.,:;!?–—-]+)*\s*/, '').replace(new RegExp(`^${ABOUT}\\b[\\s:]*`, 'i'), '');
  if (new RegExp(`^${LOOK}`, 'i').test(t)) return '';
  t = t.split(new RegExp(`[.!?]\\s+(?=${LOOK})`, 'i'))[0];
  t = t.replace(/,?\s+(?:with|using)\s+(?=[^.\n]*\b(?:colou?rs?|logo|background|photo|image|phone number|font|theme)\b)[\s\S]*$/i, '');
  t = t.replace(/[\s.,:;!?–—-]+$/, '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function askedFor(text) {
  const s = String(text || ''); const no = { asked: false, subject: s };
  const first = ABOUT_FIRST.exec(s); if (first) return { asked: true, subject: subjectOf(s.slice(first[0].length)) };
  const m = ORDER.exec(s); if (!m) return no;
  const { lead, verb, mid, designed } = m.groups;
  if (!lead && !verb) return no;
  const polite = !!lead && !/^(?:need|want)\s/i.test(lead);
  if (!polite && /\?\s*$/.test(s)) return no; // a question to the reader is an ordinary line
  if (!verb && mid && !/^(?:a|an|one|some|the)\b/i.test(mid)) return no;
  if (verb && !polite && mid && !STARTS_ORDER.test(mid)) return no; // "write to us about our job post", "make the most of every post"
  const tail = s.slice(m[0].length);
  if (verb && !lead && !designed && !new RegExp(`^\\s+${ABOUT}\\b`, 'i').test(tail)) return no; // "create a lasting image"
  const subject = subjectOf(tail);
  if (!lead && /^your\b/i.test(subject)) return no; // "design a banner for your shop" is a line spoken to the reader
  return { asked: true, subject };
}
const looksLikePrompt = (t) => askedFor(t).asked;
const ownWords = (t) => { const a = askedFor(t); return a.asked ? a.subject : String(t || ''); };

// the two headline lines of a picture, read together too: an order is often split across them
function headlineWords(headline, headline2) {
  const a = String(headline || ''); const b = String(headline2 || '');
  const both = askedFor([a, b].filter(Boolean).join(' '));
  if (both.asked) {
    const w = both.subject.split(/\s+/).filter(Boolean); const cut = w.length < 4 ? w.length : Math.ceil(w.length / 2);
    return { headline: w.slice(0, cut).join(' '), headline2: w.slice(cut).join(' '), changed: true };
  }
  const second = askedFor(b);
  if (second.asked) return { headline: a, headline2: second.subject, changed: true };
  return { headline: a, headline2: b, changed: false };
}
// words on a picture are never cut in the middle: a text that is too long ends at a whole word, without a dangling "for", "our" or comma
function wordCut(value, max) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const space = s.slice(0, max + 1).lastIndexOf(' ');
  if (space < Math.floor(max * 0.4)) return s.slice(0, max); // one very long word (a web address): nothing to cut at
  let t = s.slice(0, space); let before;
  do { before = t; t = t.replace(/[\s,;:&(\[\-–—|]+$/, '').replace(/\s+(?:and|or|for|of|to|the|a|an|in|on|at|with|our|your)$/i, ''); } while (t !== before);
  return t;
}
module.exports = { askedFor, looksLikePrompt, ownWords, headlineWords, wordCut };

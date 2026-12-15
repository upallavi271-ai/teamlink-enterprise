// WHOSE MONEY IS AN UNMATCHED BANK CREDIT? (founder 2026-12-16: "bank lo clients vesina amount 56 lakhs ravali")
// A bank credit not yet tied to an invoice is the client's money when the bank line itself names the client: the
// line's clientName / counterparty, or the narration, holds the client's name. Anything that names no client
// (loans, funds, own-account transfers) stays out. Returns the client id, or null when nobody is named.
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['college', 'engineering', 'of', 'and', 'the', 'institute', 'technology', 'for', 'private', 'limited', 'pvt', 'ltd', 'school', 'university', 'society', 'sciences', 'science', 'medical', 'management', 'women', 'womens', 'education', 'educational', 'academy', 'research', 'center', 'centre']);

function buildMatcher(clients) {
  const list = (clients || []).map((c) => {
    const full = norm(c.name);
    const words = full.split(' ').filter((w) => w.length >= 3 && !STOP.has(w));
    return { id: c.id, full, words: words.slice(0, 2) };
  }).filter((c) => c.full.length >= 5 && c.words.length);
  const keyOf = (c) => c.words.join(' ');
  const count = new Map();
  list.forEach((c) => count.set(keyOf(c), (count.get(keyOf(c)) || 0) + 1));
  // a word of the client's name is in the line as itself or with one letter more ("prabas" for "praba"), never inside a longer word ("novapay")
  const has = (hay, w) => hay.split(' ').some((tok) => tok === w || (tok.startsWith(w) && tok.length - w.length <= 1));
  return (t) => {
    const hay = ` ${norm([t.clientName, t.counterparty, t.description].filter(Boolean).join(' '))} `;
    if (hay.trim().length < 4) return null;
    const hits = list.filter((c) => hay.includes(` ${c.full} `) || (count.get(keyOf(c)) === 1 && (c.words.length === 1 ? c.words[0].length >= 4 && has(hay, c.words[0]) : c.words.every((w) => has(hay, w)))));
    const ids = [...new Set(hits.map((h) => h.id))];
    return ids.length === 1 ? ids[0] : null; // one client named: sure; several or none: not guessed
  };
}
module.exports = { buildMatcher, norm };

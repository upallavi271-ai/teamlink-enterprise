// NAME SEARCH (29 Dec 2026): a person is found however their name is typed.
// "k mercy" / "k.mercy" find "k. Mercy Priyanka", "sai kumar" finds "Saikumar" (and the other way), the words may be in any order.
// Only ever ADDS matches: callers keep their own "text contains" check first.

// letters (any language, with their vowel signs) and numbers; everything else is a space
const words = (v) => String(v || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

function nameHit(name, term) {
  const t = words(term);
  const n = words(name);
  if (!t || !n) return false;
  const parts = n.split(' ');
  // one letter is an initial: it must stand on its own in the name, or "k mercy" would take any name with a k in it
  if (t.split(' ').every((w) => (w.length === 1 ? parts.includes(w) : n.includes(w)))) return true;
  // spaces left out or put in ("sai kumar" / "Saikumar"): from the start of a word only
  const tight = t.replace(/ /g, '');
  return tight.length >= 4 && parts.some((_, i) => parts.slice(i).join('').startsWith(tight));
}

module.exports = { nameHit };

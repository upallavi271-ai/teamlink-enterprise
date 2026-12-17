// ONE PERSON, ONE NAME (founder 2026-12-16: "oka person ni repeat cheyaku, oka name okate time undali"): the banks write a
// person in many ways (title in front, CAPITALS, run together, words swapped, cut short, an initial for the surname). This
// only decides what a list SHOWS as one name; no entry or statement line is changed.
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'sri', 'smt', 'dr', 'shri', 'kum']);
const tokens = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((t) => t && !TITLES.has(t));

// the same word, or one cut short by the bank ("Revath" for "Revathi")
const sameWord = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 2 && (a.startsWith(b) || b.startsWith(a)));

// at most one letter added, dropped or changed ("Venkatalakshmi" / "Venkatlakshmi")
const oneApart = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1;
  return Math.max(a.length, b.length) - i - j <= 1;
};

// PEOPLE THE FOUNDER NAMED AS ONE (2026-12-16: "P Vinod aney person okate"): every way the bank writes them shows as this name.
const KNOWN = [{
  show: 'P Vinod Kumar',
  is: (t) => t.some((w) => /^p?vinod/.test(w)) && t.every((w) => /^(p|pendyala|p?vinod(k(u(m(a(r)?)?)?)?)?|k|ku|kum|kuma|kumar)$/.test(w)),
}, { // Venkateswara Rao: with or without the surname, however the bank spelt or cut it
  show: 'Chitturi Venkateswara Rao',
  is: (t) => /^venkat(a)?e?(s|sh|w)[a-z]{0,8}$/.test(t.filter((w) => w !== 'chitturi').join('')) && !/lakshmi|lax/.test(t.join('')),
}, {
  show: 'Chitturi Venkata Lakshmi',
  is: (t) => /^venkata?la(k|x)sh?mi$/.test(t.filter((w) => w !== 'chitturi').join('')),
}, { // the bank writes this surname two ways
  show: 'Muddagiri Naveen Kumar',
  is: (t) => /^mu(dd|gdh)agirinaveen(k(u(m(a(r)?)?)?)?)?$/.test(t.join('')),
}];
const knownAs = (t) => (KNOWN.find((k) => k.is(t)) || {}).show || null;

function sameName(x, y) {
  const kx = knownAs(x); if (kx && kx === knownAs(y)) return true;
  const a = x.join(''); const b = y.join('');
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 10 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2) return true;
  if (Math.min(a.length, b.length) >= 12 && oneApart(a, b)) return true;
  if (x.length >= 2 && x.length === y.length) { // the same words in another order
    const left = [...y];
    return x.every((w) => { const i = left.findIndex((v) => sameWord(w, v)); if (i < 0) return false; left.splice(i, 1); return true; });
  }
  return false;
}

// "P Vinod Kumar" for "Pendyala Vinod Kumar": the initial stands for the surname, the rest is the same
const initialOf = (short, full) => short.length >= 3 && short.length === full.length
  && short.filter((w) => w.length === 1).length === 1
  && short.every((w) => (w.length === 1 ? full.some((v) => v.length > 1 && v[0] === w && !short.includes(v)) : full.includes(w)));

// every name given -> the one name to show for that person
export function oneNamePerPerson(names) {
  const list = [...new Set(names.filter(Boolean))].map((n) => ({ n, t: tokens(n) }));
  const groups = [];
  list.forEach((p) => {
    const g = p.n === 'Name not recorded' ? null : groups.find((gr) => gr.some((q) => sameName(p.t, q.t)));
    if (g) g.push(p); else groups.push([p]);
  });
  // an initial joins a full name only when exactly ONE full name can be meant
  groups.forEach((g) => {
    if (!g.length || !g.some((p) => p.t.some((w) => w.length === 1))) return;
    const meant = groups.filter((h) => h !== g && h.length && g.some((p) => h.some((q) => initialOf(p.t, q.t))));
    if (meant.length === 1) meant[0].push(...g.splice(0));
  });
  const best = (a, b) => (b.t.length - a.t.length)
    || (b.t.filter((w) => w.length > 1).join('').length - a.t.filter((w) => w.length > 1).join('').length) || (Number(a.n === a.n.toUpperCase()) - Number(b.n === b.n.toUpperCase())) || a.n.localeCompare(b.n);
  const out = new Map();
  groups.filter((g) => g.length).forEach((g) => { const shown = g.map((p) => knownAs(p.t)).find(Boolean) || [...g].sort(best)[0].n; g.forEach((p) => out.set(p.n, shown)); });
  return out;
}

// founder 2026-12-17 ("villa idharini teseyu hand loan nunchi"): Vasudeva Rao and Koti Purna are our own people - not listed under Hand loans.
// Only the Hand loans lists leave them out: the bank lines, the Purna / Vasu accounts window and the books are as they were.
export const notHandLoan = (name) => /vasu ?dev|koti ?purna|purna ?chandra/i.test(String(name || ''));

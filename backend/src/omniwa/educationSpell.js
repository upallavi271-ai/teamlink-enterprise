// ---------------------------------------------------------------------------
// SPELLING (founder 2026-12-04: "spelling mistake unte adhi correct gaa ardam chesukoni answer evvali"). Only the words that decide what a candidate MEANS are corrected;
// every other word (a name, a college, a city we do not list) stays exactly as typed.
// ---------------------------------------------------------------------------
const WORDS = 'interested salary location experience qualification openings vacancy vacancies interview college documents certificates joining fresher company genuine charges details required guarantee teaching professor faculty hyderabad eligible eligibility register'.split(' ');
// short or badly broken spellings the distance rule below would miss
const COMMON = { aply: 'apply', aplly: 'apply', appply: 'apply', aplay: 'apply', mach: 'much', sallary: 'salary', salry: 'salary', sal: 'salary', intrsted: 'interested', intrstd: 'interested', intersted: 'interested', intrested: 'interested', intreseted: 'interested', jab: 'job', jobb: 'job', collage: 'college', clg: 'college', xperience: 'experience', exp: 'experience', loc: 'location', dtls: 'details', plz: 'please', pls: 'please' };

/** Letter edits between two words; two letters swapped count as one. */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function word(w) {
  const l = w.toLowerCase();
  if (Object.hasOwn(COMMON, l)) return COMMON[l];
  if (l.length < 6 || WORDS.includes(l)) return w;
  // the same first letter; one wrong letter, two only in a long word
  return WORDS.find((t) => t[0] === l[0] && `${t}s` !== l && distance(l, t) <= (l.length >= 9 ? 2 : 1)) || w;
}

const fixSpelling = (text) => String(text || '').replace(/[A-Za-z]+/g, word);
module.exports = { fixSpelling, distance };

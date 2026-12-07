// ---------------------------------------------------------------------------
// The founder's "WhatsApp Screening Agent - Knowledge Base" (3 Dec 2026): the candidate-facing sections (eligibility norms, FAQs, salary lines, objections) in
// educationKb.txt. The parts the document itself marks as unconfirmed practice (NPTEL cross-branch) are left out. The closest sections go to the model with a question.
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');

const STOP = new Set('the and for with you are can what how will does this that from have not your our any who when which about tell please sir madam'.split(' '));
const wordsOf = (t) => [...new Set(String(t || '').toLowerCase().replace(/\./g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)))];
const SECTIONS = fs.readFileSync(path.join(__dirname, 'educationKb.txt'), 'utf8').split(/^## /m).filter(Boolean).map((s) => {
  const lines = s.trim().split(/\r?\n/);
  return { title: lines[0], lines: lines.slice(1) };
});
// every line is a candidate answer on its own (a table row, a question and its answer)
const LINES = SECTIONS.flatMap((s) => s.lines.map((line, i) => ({ title: s.title, line, next: s.lines[i + 1] || '', words: new Set(wordsOf(line)) })));

/** The closest lines with their section names, or ''. A rare word counts for more than a common one. */
function search(input, limit = 10) {
  const ws = wordsOf(input);
  const weight = new Map(ws.map((w) => [w, 1 / Math.sqrt(1 + LINES.filter((l) => l.words.has(w)).length)]));
  const hits = LINES.map((l) => ({ l, n: ws.reduce((n, w) => n + (l.words.has(w) ? weight.get(w) : 0), 0) }))
    .filter((h) => h.n > 0.15).sort((a, b) => b.n - a.n).slice(0, limit);
  // a FAQ question is followed by its answer ("Q: " marks a candidate's statement that has one, as "I want only Hyderabad.")
  const out = [...new Set(hits.map((h) => `[${h.l.title}] ${h.l.line}${/\?$/.test(h.l.line) || /^Q: /.test(h.l.line) ? ` ${h.l.next}` : ''}`))];
  return out.join('\n').slice(0, 2500);
}

module.exports = { search, SECTIONS };

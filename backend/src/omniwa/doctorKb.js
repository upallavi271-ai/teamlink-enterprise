// The founder's "TeamLink Consultants: Chat Conversations" (31 Dec 2026): 356 sample chats with doctors and with hospitals that hire, in doctorKb.txt.
// DOCTORS ONLY (omniwa/doctorClaude.js). The samples closest to the message go to Claude; "[...]" in a sample means a detail that must come from the job's own record.
'use strict';
const fs = require('fs');
const path = require('path');

const STOP = new Set('the and for with you are can what how will does this that from have not your our any who when which about tell please sir madam candidate teamlink hospital person noted thank yes doctor'.split(' '));
const wordsOf = (t) => [...new Set(String(t || '').toLowerCase().replace(/\./g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)))];
const CHATS = fs.readFileSync(path.join(__dirname, 'doctorKb.txt'), 'utf8').split(/^(?=\d{1,3}\. )/m).slice(1).map((s) => {
  const lines = s.trim().split(/\r?\n/);
  const at = lines.findIndex((l) => /^(Person|Candidate|Hospital|TeamLink):/.test(l));
  const body = lines.filter((l, i) => i >= at && /^(Person|Candidate|Hospital|TeamLink):/.test(l));
  return { no: Number(lines[0].match(/^\d+/)[0]), title: lines[0], text: `${lines[0]}\n${body.join('\n')}`, words: new Set(wordsOf(`${lines[0]} ${body.filter((l) => !/^TeamLink:/.test(l)).join(' ')}`)), head: new Set(wordsOf(lines[0])) };
});
const DF = new Map();
for (const c of CHATS) for (const w of c.words) DF.set(w, (DF.get(w) || 0) + 1);

/** The closest sample chats. A word in the sample's title counts double; a rare word counts for more than a common one. */
function search(input, limit = 12) {
  const ws = wordsOf(input);
  return CHATS.map((c) => ({ c, n: ws.reduce((n, w) => n + (c.words.has(w) ? (c.head.has(w) ? 2 : 1) / Math.sqrt(DF.get(w)) : 0), 0) }))
    .filter((h) => h.n > 0.15).sort((a, b) => b.n - a.n).slice(0, limit).map((h) => h.c);
}

// how every chat starts and how a doctor who says yes or no is answered: always shown
const ALWAYS = [1, 4, 32, 33, 37];
const HIRING = [3, 9, 19, 262, 268, 280];
function pick(input, { hiring = false } = {}) {
  const seen = new Set();
  return [...search(input), ...CHATS.filter((c) => (hiring ? HIRING : ALWAYS).includes(c.no))]
    .filter((c) => !seen.has(c.no) && seen.add(c.no)).map((c) => c.text).join('\n\n').slice(0, 9000);
}

module.exports = { pick, search, CHATS };

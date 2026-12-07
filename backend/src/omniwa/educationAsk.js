// ---------------------------------------------------------------------------
// QUESTIONS THE AI COULD NOT ANSWER (founder 2026-12-07). A candidate's question the Education chat had no answer for is kept here, once per question
// (asked again = the count goes up). Recruiters and team leads answer it in Omni-Channel > WhatsApp > Q&A; from then on the AI answers that kind of
// question with the team's answer. No phone number or name is kept with a question: only the words, how often, and when.
// The founder's document answers (educationDocFaq.js) are put in once as answered questions, so the team can change them here too.
// ---------------------------------------------------------------------------
const S = require('../outreach/store');
const { DOC_FAQ, DOC_WORDS } = require('./educationDocFaq');

const STOP = new Set('a an the is are am i you we they it this that what which when where why how do does did can could will would shall should to of in on for and or with my your me any there please sir madam andi'.split(' '));
const wordsOf = (t) => [...new Set(String(t || '').toLowerCase().replace(/[^a-z0-9ఀ-౿ ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)))];
const normOf = (t) => wordsOf(t).sort().join(' ');
// how close two questions are: the share of the shorter one's words the other has
const close = (a, b) => { const x = wordsOf(a); const y = new Set(wordsOf(b)); const n = Math.min(x.length, y.size); return n ? x.filter((w) => y.has(w)).length / n : 0; };

const SEEDED = 'omniwa.eduDocFaqSeeded';
// the founder's document answers go in once; one the team deletes later stays deleted
async function seed() {
  if (await S.getKey(SEEDED)) return;
  const now = Date.now();
  for (const [i, [category, q, a]] of DOC_FAQ.entries()) {
    await S.run('INSERT OR IGNORE INTO "OmniWaEduQuestion" (id, question, norm, answer, asked, askedAt, answeredByName, answeredAt, createdAt, category) VALUES (?,?,?,?,0,?,?,?,?,?)', // eslint-disable-line no-await-in-loop
      `weq_doc${String(i + 1).padStart(2, '0')}`, q, normOf(q), a, now, 'Founder (document FAQ)', now, now, category);
  }
  await S.putKey(SEEDED, 1, null);
}

let ready = null;
function ensure() {
  if (!ready) {
    ready = S.run(`CREATE TABLE IF NOT EXISTS "OmniWaEduQuestion" ("id" TEXT PRIMARY KEY, "question" TEXT NOT NULL, "norm" TEXT NOT NULL, "answer" TEXT, "asked" INTEGER NOT NULL DEFAULT 1,
      "askedAt" BIGINT NOT NULL, "answeredByName" TEXT, "answeredAt" BIGINT, "createdAt" BIGINT NOT NULL, "category" TEXT)`).then(seed).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/** The AI had no answer: keep the question (or count it again). Never throws. */
async function note(question) {
  try {
    const q = S.clip(String(question || '').replace(/\s+/g, ' ').trim(), 500);
    if (wordsOf(q).length < 2) return;
    await ensure();
    const now = Date.now();
    const norm = normOf(q);
    const rows = await S.q('SELECT id, question FROM "OmniWaEduQuestion" ORDER BY askedAt DESC LIMIT 300');
    const same = rows.find((r) => normOf(r.question) === norm || close(q, r.question) >= 0.85);
    if (same) await S.run('UPDATE "OmniWaEduQuestion" SET asked = asked + 1, askedAt = ? WHERE id = ?', now, same.id);
    else await S.run('INSERT INTO "OmniWaEduQuestion" (id, question, norm, asked, askedAt, createdAt) VALUES (?,?,?,1,?,?)', S.newId('weq'), q, norm, now, now);
    require('./live').changed(); // eslint-disable-line global-require
  } catch (e) { console.error('[omni-wa] unanswered question:', e && e.message); } // eslint-disable-line no-console
}

/** The team's answers closest to this question, as lines for the AI ('' when none fits). A question about documents gets every document answer. */
async function search(question, n = 3) {
  try {
    await ensure();
    const rows = await S.q('SELECT question, answer, category FROM "OmniWaEduQuestion" WHERE answer IS NOT NULL AND answer <> \'\'');
    const near = rows.map((r) => ({ ...r, s: close(question, r.question) })).filter((r) => r.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, n);
    const docs = DOC_WORDS.test(String(question || '')) ? rows.filter((r) => r.category && !near.some((x) => x.question === r.question)) : [];
    return [...near, ...docs].map((r) => `Q: ${r.question}\nA: ${r.answer}`).join('\n');
  } catch { return ''; }
}

const view = (r) => ({ id: r.id, category: r.category || null, question: r.question, answer: r.answer || '', asked: Number(r.asked) || 0, askedAt: Number(r.askedAt), answeredByName: r.answeredByName || null, answeredAt: r.answeredAt ? Number(r.answeredAt) : null });
/** Waiting ones first (most asked first), then the answered ones. */
async function list() {
  await ensure();
  const rows = (await S.q('SELECT * FROM "OmniWaEduQuestion" ORDER BY askedAt DESC LIMIT 500')).map(view);
  const open = rows.filter((r) => !r.answer).sort((a, b) => b.asked - a.asked || b.askedAt - a.askedAt);
  const answered = rows.filter((r) => r.answer).sort((a, b) => b.asked - a.asked || (b.answeredAt || 0) - (a.answeredAt || 0));
  return { open, answered, counts: { open: open.length, answered: answered.length } };
}
async function answer(user, id, text) {
  await ensure();
  const a = S.clip(String(text || '').trim(), 600);
  if (a.length < 2) return { error: 'Write the answer the AI should give.', status: 400 };
  const row = (await S.q('SELECT id FROM "OmniWaEduQuestion" WHERE id = ?', String(id)))[0];
  if (!row) return { error: 'This question is gone.', status: 404 };
  await S.run('UPDATE "OmniWaEduQuestion" SET answer = ?, answeredByName = ?, answeredAt = ? WHERE id = ?', a, user ? user.name : null, Date.now(), row.id);
  require('./live').changed(); // eslint-disable-line global-require
  return { ok: true };
}
async function remove(id) {
  await ensure();
  await S.run('DELETE FROM "OmniWaEduQuestion" WHERE id = ?', String(id));
  require('./live').changed(); // eslint-disable-line global-require
  return { ok: true };
}

module.exports = { note, search, list, answer, remove, close, wordsOf };

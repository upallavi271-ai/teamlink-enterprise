// ---------------------------------------------------------------------------
// THE TALK FOLLOWS THE CANDIDATE (founder 2026-12-11: "not only HR chat - understand the conversation; whatever industry or department the candidate talks
// about, talk about that"). Whichever field they speak of (IT, Medical, Manufacturing, Banking, Sales, Accounts ...) is remembered as the topic of the chat,
// and their questions after that are answered about it from the ATS - never with the teaching promotion, the college salary or the AICTE lines. Speaking of
// teaching again switches back. (The HR / recruiter post has its own answers in education.js.)
// ---------------------------------------------------------------------------
const Flow = require('./educationFlow');
const FIELDS = [
  // [dept used for the screening questions, how it is said, words]
  ['Medical', 'Healthcare / Medical', /\b(medical|pharma\w*|nurs\w*|doctor|hospital|mbbs|physio\w*|health ?care|clinic\w*)\b/i],
  ['IT', 'IT / Software', /\b(software|developer|java|python|testing|it (jobs?|field|side|sector|industry|company|openings?))\b/i],
  ['Manufacturing', 'Manufacturing', /\b(manufactur\w*|production|non[- ]?it|plant|crusher|cnc|machine operator|mechanical (jobs?|field|openings?))\b/i],
  ['Other', 'Banking', /\b(bank|banks|banking)\b/i],
  ['Other', 'Sales / Marketing', /\b(sales|marketing|business development|bde)\b/i],
  ['Other', 'Accounts / Finance', /\b(accounts?|accountant|finance)\b/i],
  ['Other', 'BPO / Customer Support', /\b(bpo|call cent(er|re)|customer (care|support|service))\b/i],
  ['Other', 'Logistics / Driver', /\b(logistics|driver|warehouse)\b/i],
];
const TEACHING = /\b(teaching|teacher|faculty|professor|lecturer|school jobs?|college jobs?)\b/i;
const WANTS = /\b(openings?|jobs?|vacanc\w*|looking|interested|intrested|want\w*|prefer\w*|kavali|position|unda|undha|unnaya|emaina)\b/i;
const NOT = /\b(no|not|don'?t|vaddu)\b[^.?!]{0,25}$/i;

// THEY ARE A TEACHING CANDIDATE (founder 2026-12-11: "I have 10 years of teaching experience ... looking for Assistant Professor" was still asked about machines,
// shifts and a nursing licence, and was offered a Nurse post). A complaint about teaching lists ("why only teaching vacancies?") is not this.
const IS_TEACHER = /\b(looking for|interested in|asking about|searching for|applying for|consider)\b[^.?!]{0,40}\b(assistant professor|professor|faculty|lecturer|teaching|education sector)\b|\bteaching (experience|application|sector|field|job|position)s?\b|\bexperience\b[^.?!]{0,25}\bin teaching\b|\byears of teaching\b|\beducation sector\b|\bworking (at|in) a college\b|\b(professor|faculty) (position|role|post|job)s?\b/i;
const NOT_TEACHER = /\bnot (interested in|looking for)?\s*(a |any )?teaching\b|\bnot interested in\b[^.?!]{0,20}\b(teaching|faculty|professor)\b|\b(do ?n[o']?t|stop) send\w*[^.?!]{0,30}\bteaching\b|\b(only|repeatedly)\b[^.?!]{0,30}\bteaching vacanc\w*|\bwhy\b[^.?!]{0,60}\bteaching vacanc\w*/i;
const saysTeaching = (input) => IS_TEACHER.test(String(input || '')) && !NOT_TEACHER.test(String(input || ''));
// "why are you asking about plant experience?" names a field only to refuse it
const QUESTIONED = /\bwhy\b[^.?!]{0,50}\b(asking|sharing|mentioning|talking|sending)\b|\b(irrelevant|unrelated)\b/i;

/** The field this message asks to talk about: { dept, role } | { teaching: true } | null. */
function fieldOf(input) {
  const text = String(input || '');
  if (saysTeaching(text)) return { teaching: true };
  if (!WANTS.test(text) || QUESTIONED.test(text)) return null;
  const hit = FIELDS.map(([dept, label, re]) => ({ dept, label, m: re.exec(text) })).find((x) => x.m && !NOT.test(text.slice(0, x.m.index)));
  if (hit) return { dept: hit.dept, role: hit.label };
  const t = TEACHING.exec(text);
  return t && !NOT.test(text.slice(0, t.index)) ? { teaching: true } : null;
}

/** Remember it in the chat's state. Returns the new state, or null when nothing changed. */
function follow(input, state) {
  if (!state) return null;
  const f = fieldOf(input);
  if (!f) return null;
  const answers = { ...(state.answers || {}) };
  if (f.teaching) {
    if (!answers.dept && !state.teachPref) return null;
    // what was asked for the other field goes with it, and the teaching questions carry on
    for (const k of ['dept', 'role', 'registration', 'dexp', 'stack', 'plant', 'shift']) delete answers[k];
    const { teachPref, shown, ...rest } = state;
    return { ...rest, answers, ...(state.key ? { key: Flow.nextKey(answers) } : {}) };
  }
  if (answers.dept === f.dept) return null; // the same field: a role already chosen stays
  return { ...state, answers: { ...answers, dept: f.dept, role: f.role } };
}

const SALARY = /\b(salary|package|ctc|stipend|jeetham|pay)\b/i;
const FACTS = /\b(location|where|place|experience|qualification|eligib\w*|openings?|vacanc\w*|jobs?|details|jd|role)\b/i;
const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const DEPTS = { Medical: ['Medical', 'Non IT Medical'], IT: ['IT'], Manufacturing: ['Manufacturing'] };

function rowsOf(rows, a) {
  const own = rows.filter((r) => norm(r.title) === norm(a.role));
  if (own.length) return own;
  if (DEPTS[a.dept]) return rows.filter((r) => DEPTS[a.dept].includes(r.department));
  const words = norm(a.role).split(' ').filter((w) => w.length > 3);
  return rows.filter((r) => words.some((w) => norm(r.title).includes(w.slice(0, 5))));
}
const line = (r, i) => `${i + 1}. ${r.title}${r.location ? ` - ${r.location}` : ''}${r.experience ? ` - ${r.experience}` : ''}`;

const RULES = (topic) => `You are TeamLink Consultants' WhatsApp assistant. The candidate is talking about: ${topic}. Talk ONLY about that.
- Reply in the candidate's language, in one to three short lines.
- Understand what they mean, even with spelling mistakes, and answer exactly that.
- Facts: only OPEN NOW below and the chat. If you do not know a detail, say "We will confirm that and tell you here."
- Never mention colleges, teaching, faculty, AICTE or UGC. Never name a client company. Never promise a job, selection, salary or date. We never charge candidates.
- Return JSON: {"reply": "...", "handoff": true or false}`;

/** The answer to a question asked while the chat is about another field, or null (a screening answer goes on as usual). */
async function answer(input, deps, isQuestion) {
  const a = (deps.state && deps.state.answers) || {};
  const text = String(input || '');
  if (!a.dept || a.role === 'HR Recruiter' || TEACHING.test(text)) return null;
  if (!(isQuestion || (SALARY.test(text) && text.length < 40))) return null;
  const rows = await deps.rows().catch(() => null);
  if (!rows) return null;
  const mine = rowsOf(rows, a);
  const te = !!deps.state.te;
  const base = { ctx: { links: [], handoff: null, notInterested: false, facts: [] }, calls: [], written: true };
  const say = (reply, handoff) => ({ ...base, ctx: { ...base.ctx, handoff: handoff ? (`A candidate asked about ${a.role}: ${text}`).slice(0, 200) : null }, reply });
  if (SALARY.test(text)) return say(te ? `${a.role} salary mee experience batti company interview tarvata decide chestundi. Exact range teesukoni ikkade cheptamu.` : `The salary for ${a.role} is decided by the company from your experience and interview. We will get the range and tell you here.`, true);
  if (FACTS.test(text)) {
    if (!mine.length) return say(Flow.itNone(a.role, te) || (te ? `Nijam cheppalante ippudu ${a.role} lo openings levu andi. Note chesamu; open avvagane ikkade cheptamu.` : `To be honest, we have no ${a.role} opening right now. We have noted it and will tell you here when one opens.`), true);
    return say(`${te ? `${a.role} lo ippudu unna openings:` : `Open now for ${a.role}:`}\n${mine.slice(0, 6).map(line).join('\n')}`);
  }
  if (!deps.model) return say(te ? 'Idi confirm chesi ikkade cheptamu.' : 'We will confirm that and tell you here.', true);
  const system = `${RULES(a.role)}\n\nOPEN NOW (from our system):\n${mine.length ? mine.slice(0, 8).map(line).join('\n') : 'Nothing open in this field right now.'}`;
  const out = await deps.model(system, (deps.history || []).concat([{ role: 'user', content: text.slice(0, 1500) }]).slice(-8), {}).catch(() => null);
  const reply = out && String(out.reply || '').trim();
  if (!reply || /college|faculty|professor|teaching|AICTE|UGC/i.test(reply)) return say(te ? 'Idi confirm chesi ikkade cheptamu.' : 'We will confirm that and tell you here.', true);
  return say(reply, !!(out && out.handoff));
}

module.exports = { fieldOf, follow, answer, saysTeaching };

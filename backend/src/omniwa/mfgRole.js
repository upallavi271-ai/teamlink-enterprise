'use strict';
/**
 * A promotion for ANOTHER Manufacturing job (Hardware Engineer ...), founder's "Template-Based AI Recruitment Chatbot Script" (2026-12-22): the reply to a campaign is
 * about that campaign's own requirement and nothing else (never the Sales Officer's salary, place or questions). One short sentence, one question, answer their
 * question first, "not specified" is said when the record holds nothing, no company name. A campaign that cannot be told apart is asked once which job, never guessed.
 */
const O = require('./otherJobs');

const log = (m) => console.log(`[omni-wa] mfg role: ${m}`); // eslint-disable-line no-console
// figures of the founder's requirement catalogue (appendix A) for what the ATS record leaves empty; an unclear one is left to the team
const CATALOGUE = { 'REQ-0917': { salary: 'up to ₹20 LPA' }, 'REQ-0899': { experience: null } };
const SKIP = /sales officer/i;

async function liveJobs(prisma) {
  const p = prisma || require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  return p.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, department: 'Manufacturing' }, select: { id: true, reqCode: true, title: true, department: true, location: true, experience: true, salary: true, jobDescription: true, description: true }, take: 200 });
}

const tokens = (s) => String(s || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
/** The requirement(s) a campaign is about: [] = not one of these, 2+ = ask which. */
function match(rows, { requirementId, words }) {
  const jobs = rows.filter((r) => !SKIP.test(r.title || ''));
  const own = requirementId && jobs.find((r) => r.id === requirementId);
  if (own) return [own];
  if (requirementId && rows.some((r) => r.id === requirementId)) return [];
  const w = new Set(tokens(words));
  const full = jobs.filter((r) => { const t = tokens(r.title); return t.length > 1 && t.every((x) => w.has(x)); });
  if (full.length) { const n = Math.max(...full.map((r) => tokens(r.title).length)); return full.filter((r) => tokens(r.title).length === n); }
  return w.has('hardware') ? jobs.filter((r) => /hardware/i.test(r.title || '')) : [];
}

async function jobsFor(conv, deps = {}) {
  try {
    if (!(await (deps.isNumber || require('./manufacturingChat').isMfgNumber)(conv.numberId))) return []; // eslint-disable-line global-require
    let mem = {};
    try { mem = JSON.parse(conv.collected || '{}'); } catch { /* empty */ }
    const rows = await (deps.rows ? deps.rows() : liveJobs());
    if (mem.role && mem.role.id && mem.role.campaignId === (conv.campaignId || null)) return rows.filter((r) => r.id === mem.role.id);
    let sent = [];
    if (conv.campaignId) sent = await (deps.sent || ((c) => require('./tools').sentBodies(c)))(conv); // eslint-disable-line global-require
    return match(rows, { requirementId: conv.requirementId, words: `${conv.campaignName || ''} ${sent[0] || ''}`.replace(/_/g, ' ') });
  } catch (e) { log(`job not read: ${e.message}`); return []; }
}

function card(r) {
  const f = O.read(r);
  const extra = CATALOGUE[r.reqCode] || {};
  const lines = String(r.jobDescription || r.description || '').split(/\r?\n/).map((x) => x.replace(/^[\s\-•*]+/, '').trim()).filter((x) => x.length > 25 && !/:\s*$|^(location|qualification|salary|experience|package)\b/i.test(x));
  return { ...f, experience: 'experience' in extra ? extra.experience : f.experience, salary: f.salary || extra.salary || null, role: lines.slice(0, 2).map((x) => x.replace(/[.;]+$/, '')).join('; ').slice(0, 220) || null };
}

const skillQ = (title) => (/hardware|electronic|embedded/i.test(title) ? 'Have you worked on schematic design and PCB layout or testing?'
  : /cnc/i.test(title) ? 'Which CNC machines and programming have you worked on?'
    : /electrical|maintenance/i.test(title) ? 'What electrical or mechanical maintenance work have you handled?'
      : /qa|qc|quality|microbio/i.test(title) ? 'Which quality systems and testing have you worked on?'
        : /sales/i.test(title) ? 'What kind of B2B sales and customers have you handled?'
          : /production|plant|operator|crusher/i.test(title) ? 'Which plant or production operations have you handled?'
            : 'Which work in your experience is closest to this role?');
const STEPS = [
  ['experience', () => 'How many years of experience do you have in this kind of work?'],
  ['skills', (c) => skillQ(c.title)],
  ['current', () => 'May I know your current designation and company?'],
  ['location', (c) => `What is your current location, and are you fine working in ${c.location || 'the job location'}?`],
  ['salary', () => 'What is your expected salary?'],
  ['notice', () => 'What is your notice period?'],
  ['resume', () => 'Could you share your updated resume here?'],
];
const NOT_INT = /not interested|no interest|interest (ledu|ledhu)|^\s*(no+|nope|vaddu)\s*[.!]*\s*$/i;
const ACK = /^\s*(ok+|okay|k|hmm+|hm+|fine|👍\S*|thanks?( you)?)\s*[.!]*\s*$/i;

/** -> the agent's reply shape. jobs = jobsFor(conv). */
async function reply(conv, input, { jobs, state = {}, save = async () => {}, allJobs = null } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const t = String(input || '').trim();
  const s = { id: null, step: null, answers: {}, ...state, answers: { ...(state.answers || {}) } };
  s.campaignId = conv.campaignId || null;
  const tell = (tag) => { ctx.handoff = [tag, s.title, ...Object.entries(s.answers).map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const done = async (text) => { await save(s); return text ? { ctx, calls: [], reply: text, written: true, trusted: [] } : { ctx, calls: [], reply: '', silent: true, written: true, trusted: [] }; };

  if (jobs.length > 1) {
    const hit = jobs.filter((r) => tokens(r.title).every((x) => tokens(t).includes(x)));
    const n = t.match(/^\s*([12])\s*[.)]?\s*$/);
    const one = n ? jobs[Number(n[1]) - 1] : hit.length ? hit.sort((a, b) => tokens(b.title).length - tokens(a.title).length)[0] : null;
    if (!one) return done(`We have ${jobs.slice(0, 2).map((r, i) => `${i + 1}) ${r.title}`).join(' and ')}, which one did you receive our message for?`);
    jobs = [one];
  }
  const c = card(jobs[0]);
  const fresh = !s.id;
  s.id = c.id; s.title = c.title;

  if (/\bstop\b|do not (message|contact)|don'?t (message|contact)|unsubscribe/i.test(t)) { s.step = 'closed'; tell('DNC - asked for no more messages'); return done('Sure, we will not send you further messages.'); }
  if (s.step === 'closed') return done('');
  // another job asked for: the ATS is searched (omniwa/otherJobs.js)
  {
    const r = await O.turn(t, s.other, { rows: allJobs, exclude: c.id });
    if (r) { s.other = r.memory; s.step = 'done'; if (r.tag) tell(r.tag); return done(r.say.en); }
  }
  const next = () => {
    const k = STEPS.find(([key]) => !s.answers[key]);
    if (!k) { s.step = 'done'; tell('INT - Interested Candidate (screening complete)'); return done('Thank you, I have noted your details for our recruitment team.'); }
    s.step = k[0]; return done(k[1](c));
  };
  const pending = () => { const k = STEPS.find(([key]) => key === s.step); return k ? k[1](c) : null; };

  // their question: answered first, from this job only
  const q = /\?\s*$|^\s*(what|which|where|when|how|is|are|can|do|does)\b|\b(salary|ctc|package|location|company|jd|job description|role|responsibilit\w*|qualification|timings?|details|entha|ekkada|enti)\b/i;
  if (q.test(t) && !(s.step === 'salary' && /\d/.test(t)) && !(s.step === 'location' && !/\?/.test(t))) {
    let a = null;
    if (/salary|ctc|package|\bpay\b|entha/i.test(t)) a = c.salary ? `The salary is ${c.salary}.` : 'The salary details are not specified in the information available to me; our recruitment team can clarify them.';
    else if (/company|client/i.test(t)) a = 'The job details I have do not include a company name; our recruitment team can clarify it.';
    else if (/location|where|ekkada/i.test(t)) a = c.location ? `The work location is ${c.location}.` : 'The work location is not specified; our team will confirm it.';
    else if (/experience/i.test(t)) a = c.experience ? `The experience required is ${c.experience}.` : 'Our recruitment team will confirm the exact experience required.';
    else if (/qualification/i.test(t)) a = c.qualification ? `The qualification asked is ${c.qualification}.` : 'The qualification is not specified; our team will confirm it.';
    else if (/jd\b|description|role|responsibilit|details|work\b|about/i.test(t)) a = c.role ? `The role involves: ${c.role}.` : 'Our recruitment team will share the role details.';
    if (!a) { a = 'Our recruitment team will confirm that for you.'; tell('QUESTION - not in the job record'); }
    await save(s);
    // one message: the answer, then the pending question
    const ask = pending() || (s.step === 'done' ? null : 'Are you interested in this opportunity?');
    if (!s.step) s.step = 'interest';
    return done(ask ? `${a}\n${ask}` : a);
  }
  if (/\bbusy\b|call (me )?later|not free/i.test(t)) { tell('CB - Callback Required'); return done('No problem, when would be a good time to message you?'); }
  if (NOT_INT.test(t) && (s.step === null || s.step === 'interest' || /interest/i.test(t))) { s.step = 'reason'; ctx.notInterested = true; tell('NI - Not Interested'); return done('No problem, may I know the reason, such as location, salary or job role?'); }
  if (s.step === 'reason') { s.answers.reason = t.slice(0, 160); s.step = 'done'; tell(`NI - Not Interested: ${t.slice(0, 80)}`); return done('Thank you for sharing, we have noted it.'); }
  if (!s.step) {
    s.step = 'interest';
    if (fresh && /\b(yes|interested)\b/i.test(t)) return next();
    return done(`We have an opening for ${c.title}${c.location ? ` in ${c.location}` : ''}, are you interested in this opportunity?`);
  }
  if (s.step === 'interest') { if (ACK.test(t) || /\b(yes|sure|interested|tell me|cheppandi|avunu)\b/i.test(t)) return next(); return done('Are you interested in this opportunity?'); }
  if (s.step === 'done') { if (ACK.test(t)) return done(''); tell('FU - wrote after screening'); return done('Thank you, I have noted this for our recruitment team.'); }
  if (/^\s*\[(document|file|pdf)[^\]]*\]|\.(pdf|docx?)\b/i.test(t)) { s.answers.resume = 'received'; return next(); }
  if (!/[\p{L}\p{N}]/u.test(t) || ACK.test(t)) return done(pending());
  s.answers[s.step] = t.slice(0, 160);
  return next();
}

module.exports = { match, card, jobsFor, reply, liveJobs };

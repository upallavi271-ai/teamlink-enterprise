'use strict';
/**
 * A promotion for ANOTHER Manufacturing job (Hardware Engineer ...), founder's "Template-Based AI Recruitment Chatbot Script" (2026-12-22): the reply to a campaign is
 * about that campaign's own requirement and nothing else (never the Sales Officer's salary, place or questions). One short sentence, one question, answer their
 * question first, "not specified" is said when the record holds nothing, no company name. A campaign that cannot be told apart is asked once which job, never guessed.
 */
const O = require('./otherJobs');
const RQ = require('./roleQuestions');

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

/** What the promotion message itself says (founder 2026-12-23: whatever is promoted, the chat follows it). Only its labelled lines and its title. */
function fromMessage(text) {
  const x = String(text || '').normalize('NFKC').replace(/\*/g, '');
  const lines = x.split(/\r?\n/).map((l) => l.replace(/^[^\p{L}\p{N}]+/u, '').trim()).filter(Boolean);
  const val = (re) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const v = (m[m.length - 1] || '').trim() || (/:\s*$/.test(lines[i]) ? lines[i + 1] || '' : '');
      return v && !/\{\{/.test(v) ? v.replace(/\s+/g, ' ').replace(/[.;, ]+$/, '').slice(0, 140) : null;
    }
    return null;
  };
  const said = x.match(/(?:for|of) (?:a |an |the )?([^.!\n]{3,80}?)\s+(?:opportunity|position|role|vacancy|opening|requirement)\b/i);
  let title = val(/^(?:position|job role|role|designation)\s*:\s*(.*)$/i) || (said && said[1]) || null;
  if (title) title = title.replace(/\(\s*regular\s*\)|[-–]?\s*\bregular\b/gi, ' ').replace(/\s+/g, ' ').replace(/^[-–\s]+|[-–\s]+$/g, '').trim();
  if (!title || /\{\{|^(your|this|the|our)\b/i.test(title)) title = null;
  return {
    title,
    positions: val(/^positions?(?: available)?\s*:\s*(.*)$/i),
    location: val(/^(?:job |work )?location(?:\(s\))?\s*:\s*(.*)$/i),
    qualification: val(/^qualification\s*:\s*(.*)$/i),
    experience: val(/^experience\s*:\s*(.*)$/i),
    salary: val(/^salary\s*:\s*(.*)$/i),
    mode: val(/^interview mode\s*:\s*(.*)$/i),
    jobType: val(/^job type\s*:\s*(.*)$/i),
    // the message asks them for a time for the interview
    asksSlot: /time slot|preferred (?:date|time)|availability (?:for|to attend)|convenient time/i.test(x) || null,
    link: (x.match(/https:\/\/(?:forms\.gle|docs\.google\.com\/forms)\/\S+/i) || [])[0] || null,
  };
}
const SALES_CHAT = /sales[ _-]*officer|jindal/i;

// words two different jobs share anyway: they say nothing about whether the linked requirement is the promoted one
const GENERIC = new Set(['manager', 'executive', 'engineer', 'senior', 'junior', 'assistant', 'associate', 'officer', 'head', 'lead', 'trainee', 'staff', 'team', 'vertical', 'department', 'and', 'for']);
/** The chat's linked requirement, unless the promotion names a job that shares nothing with it (a Medical Faculty promotion asked the MRO manager's
 * dealer questions because an older MRO requirement was still linked, 2026-12-28). */
function linkedId(rows, requirementId, title) {
  const row = requirementId && rows.find((r) => r.id === requirementId);
  if (!row || !title) return requirementId;
  const own = new Set(tokens(row.title));
  return tokens(title).some((w) => !GENERIC.has(w) && own.has(w)) ? requirementId : null;
}

async function jobsFor(conv, deps = {}) {
  try {
    if (!(await (deps.isNumber || require('./manufacturingChat').isMfgNumber)(conv.numberId))) return []; // eslint-disable-line global-require
    let mem = {};
    try { mem = JSON.parse(conv.collected || '{}'); } catch { /* empty */ }
    const rows = await (deps.rows ? deps.rows() : liveJobs());
    const kept = mem.role && mem.role.id && mem.role.campaignId === (conv.campaignId || null) ? rows.find((r) => r.id === mem.role.id) : null;
    let sent = [];
    if (conv.campaignId) sent = await (deps.sent || ((c) => require('./tools').sentBodies(c)))(conv); // eslint-disable-line global-require
    // the newest message only: an older campaign's job is never taken for this one (an Assistant Professor campaign was asked hardware questions, 2026-12-23)
    const text = sent[0] || '';
    const ad = { ...fromMessage(text), text };
    if (SALES_CHAT.test(`${conv.campaignName || ''} ${ad.title || ''}`) || SALES_CHAT.test(text)) return [];
    const found = match(rows, { requirementId: linkedId(rows, conv.requirementId, ad.title), words: `${conv.campaignName || ''} ${text}`.replace(/_/g, ' ') });
    if (kept && found.some((r) => r.id === kept.id)) return [{ ...kept, ad }];
    if (found.length) return found.map((r) => ({ ...r, ad }));
    if (!conv.campaignId) return [];
    return [{ id: `campaign:${conv.campaignId}`, title: ad.title || 'the position in our message', ad }];
  } catch (e) { log(`job not read: ${e.message}`); return []; }
}

/** The first real responsibility written in the JD: what the talk asks them about. null = the JD lists none. */
function duty(jd) {
  const lines = String(jd || '').split(/\r?\n/).map((x) => x.replace(/^[\s\-•*]*(?:\d+\s*[.)])?\s*/, '').trim());
  const at = lines.findIndex((x) => /^(?:key |job |main )?(?:responsibilities|duties)(?: (?:&|and) \w+)?\s*:?$/i.test(x));
  const line = at < 0 ? null : lines.slice(at + 1).find((x) => x);
  return line && line.length > 20 && line.length <= 160 && !/:\s*$/.test(line) ? line.replace(/[.;, ]+$/, '') : null;
}

function card(r) {
  const f = O.read(r);
  const extra = CATALOGUE[r.reqCode] || {};
  const lines = String(r.jobDescription || r.description || '').split(/\r?\n/).map((x) => x.replace(/^[\s\-•*]+/, '').trim()).filter((x) => x.length > 25 && !/:\s*$|^(location|qualification|salary|experience|package)\b/i.test(x));
  const ad = r.ad || {};
  const jd = String(r.jobDescription || r.description || '');
  const years = (jd.match(/\b\d{1,2}\s*(?:to|-|–)\s*\d{1,2}\s*(?:years|yrs)\b/i) || [])[0] || null;
  const main = duty(jd);
  const base = { ...f, brief: [`Job: ${r.title}`, ad.qualification && `Qualification: ${ad.qualification}`, jd, ad.text], duty: main, asksSlot: !!ad.asksSlot, experience: 'experience' in extra ? extra.experience : f.experience || years, salary: f.salary || extra.salary || null, role: main || lines.slice(0, 2).map((x) => x.replace(/[.;]+$/, '')).join('; ').slice(0, 220) || null };
  const said = Object.fromEntries(['title', 'positions', 'location', 'qualification', 'experience', 'salary', 'mode', 'jobType', 'link'].filter((k) => ad[k] && !(k === 'positions' && ad.positions.toLowerCase() === String(ad.title || '').toLowerCase())).map((k) => [k, ad[k]]));
  return { ...base, ...said, faculty: /professor|resident|faculty|consultant|medicine|anatomy|surg|gyn|chemistry/i.test(`${r.title} ${ad.positions || ''}`) };
}

const skillQ = (title, faculty) => (faculty ? 'What is your highest qualification and specialisation?' : /hardware|electronic|embedded/i.test(title) ? 'Have you worked on schematic design and PCB layout or testing?'
  : /cnc/i.test(title) ? 'Which CNC machines and programming have you worked on?'
    : /electrical|maintenance/i.test(title) ? 'What electrical or mechanical maintenance work have you handled?'
      : /qa|qc|quality|microbio/i.test(title) ? 'Which quality systems and testing have you worked on?'
        : /sales/i.test(title) ? 'What kind of B2B sales and customers have you handled?'
          : /production|plant|operator|crusher/i.test(title) ? 'Which plant or production operations have you handled?'
            : 'Which work in your experience is closest to this role?');
const STEPS = [
  ['experience', () => 'How many years of experience do you have in this kind of work?'],
  // the qualification and the main work are the campaign's and its JD's own (founder 2026-12-23: the chat follows the JD)
  ['qualification', (c) => (c.qualification && !c.faculty ? `This role asks for ${c.qualification}. What is your highest qualification and specialisation?` : null)],
  // the questions a recruiter asks for this very job (omniwa/roleQuestions.js); the template question when there are none
  ...[0, 1, 2].map((i) => [`q${i + 1}`, (c) => (c.qs && c.qs[i]) || null]),
  ['skills', (c) => (c.qs && !c.faculty ? null : c.duty && !c.faculty ? `This role involves: ${c.duty}. Have you handled this kind of work?` : skillQ(c.title, c.faculty))],
  ['current', () => 'May I know your current designation and company?'],
  ['location', (c) => (/multiple/i.test(c.location || '') ? 'What is your current location and preferred work location?' : `What is your current location, and are you fine working in ${c.location || 'the job location'}?`)],
  ['salary', () => 'What is your expected salary?'],
  ['notice', () => 'What is your notice period?'],
  ['slot', (c) => (c.asksSlot ? `${c.mode ? `The interview mode is ${c.mode}. ` : ''}Which date and time suits you for the interview?` : null)],
  ['resume', () => 'Could you share your updated resume here?'],
];
const NOT_INT = /not interested|no interest|interest (ledu|ledhu)|^\s*(no+|nope|vaddu)\s*[.!]*\s*$/i;
const ACK = /^\s*(ok+|okay|k|hmm+|hm+|fine|👍\S*|thanks?( you)?)\s*[.!]*\s*$/i;

/** -> the agent's reply shape. jobs = jobsFor(conv). */
async function reply(conv, input, { jobs, state = {}, save = async () => {}, allJobs = null, questions = RQ.get } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const t = String(input || '').trim();
  // another campaign, another talk: nothing of the last one (its questions, its "done") carries over
  const prev = state.campaignId !== undefined && state.campaignId !== (conv.campaignId || null) ? {} : state;
  const s = { id: null, step: null, answers: {}, ...prev, answers: { ...(prev.answers || {}) } };
  s.campaignId = conv.campaignId || null;
  const tell = (tag) => { ctx.handoff = [tag, s.title, ...Object.entries(s.answers).map(([k, v]) => `${(/^q\d$/.test(k) && s.qs && s.qs[k[1] - 1]) || k}: ${String(v).slice(0, 60)}`), `They wrote: "${t.slice(0, 100)}"`].filter(Boolean).join(' | ').slice(0, 900); };
  const done = async (text) => { await save(s); return text ? { ctx, calls: [], reply: text, written: true, trusted: [] } : { ctx, calls: [], reply: '', silent: true, written: true, trusted: [] }; };

  if (jobs.length > 1) {
    const hit = jobs.filter((r) => tokens(r.title).every((x) => tokens(t).includes(x)));
    const n = t.match(/^\s*([12])\s*[.)]?\s*$/);
    const one = n ? jobs[Number(n[1]) - 1] : hit.length ? hit.sort((a, b) => tokens(b.title).length - tokens(a.title).length)[0] : null;
    if (!one) return done(`We have ${jobs.slice(0, 2).map((r, i) => `${i + 1}) ${r.title}`).join(' and ')}, which one did you receive our message for?`);
    jobs = [one];
  }
  const c = card(jobs[0]);
  // the same campaign read as another job (the newer message of the thread was found): a new talk, nothing answered for the other job is kept
  if (s.id && (s.id !== c.id || (s.title && s.title !== c.title))) Object.assign(s, { id: null, step: null, answers: {}, other: null });
  const fresh = !s.id;
  s.id = c.id; s.title = c.title;
  // chosen once per talk, and never after the template question was already answered
  if (fresh) delete s.qs;
  if (!s.qs && !s.answers.skills) s.qs = questions(c.id, c.brief) || undefined;
  c.qs = s.qs;

  if (/\bstop\b|do not (message|contact)|don'?t (message|contact)|unsubscribe/i.test(t)) { s.step = 'closed'; tell('DNC - asked for no more messages'); return done('Sure, we will not send you further messages.'); }
  if (s.step === 'closed') return done('');
  // another job asked for: the ATS is searched (omniwa/otherJobs.js)
  {
    const r = await O.turn(t, s.other, { rows: allJobs, exclude: c.id });
    if (r) { s.other = r.memory; s.step = 'done'; if (r.tag) tell(r.tag); return done(r.say.en); }
  }
  const next = () => {
    const k = STEPS.find(([key, ask]) => !s.answers[key] && ask(c));
    if (!k) { s.step = 'done'; tell('INT - Interested Candidate (screening complete)'); return done('Thank you, I have noted your details for our recruitment team.'); }
    s.step = k[0]; return done(k[1](c));
  };
  const pending = () => { const k = STEPS.find(([key]) => key === s.step); return k ? k[1](c) : null; };

  // their question: answered first, from this job only
  const q = /\?\s*$|^\s*(what|which|where|when|how|is|are|can|do|does)\b|\b(salary|ctc|package|location|company|jd|job description|role|responsibilit\w*|qualification|timings?|details|positions?|post|link|form|apply|opp?ortunity|promotion|interview mode|on ?roll|job type|regular|permanent|contract|entha|ekkada|enti)\b/i;
  const opens = /^\s*(what|which|where|when|why|how|is|are|can|could|do|does|will|may|tell|send|share|pls|plz|please|entha|enti|ekkada|eppudu)\b/i.test(t);
  const answering = !!pending() && !opens && /^\s*(yes|yeah|yep|no|ya|avunu|i\b|i'?m|iam|my|working|currently)/i.test(t);
  const bare = t.split(/\s+/).length <= 3 && !/\d/.test(t);
  if (q.test(t) && (opens || /\?\s*$/.test(t) || bare) && !answering) {
    let a = null;
    if (/salary|ctc|package|\bpay\b|entha/i.test(t)) a = c.salary ? (/^as\b/i.test(c.salary) ? `The salary is ${c.salary.toLowerCase()}.` : `The salary is ${c.salary}.`) : 'The salary details are not specified in the information available to me; our recruitment team can clarify them.';
    else if (/company|client/i.test(t)) a = 'The job details I have do not include a company name; our recruitment team can clarify it.';
    else if (/location|where|ekkada/i.test(t)) a = c.location ? `The work location is ${c.location}.` : 'The work location is not specified; our team will confirm it.';
    else if (/link|form|apply/i.test(t) && c.link) a = `Please apply here: ${c.link}`;
    else if (/interview mode|online|offline/i.test(t) && c.mode) a = `The interview mode is ${c.mode}.`;
    else if (/on ?roll|job type|regular|permanent|contract|full ?time/i.test(t) && c.jobType) a = `The job type is ${c.jobType}.`;
    else if (/(which|what)\b[^?]*\b(job|role|opp?ortunity|position|opening|vacancy|promotion)/i.test(t)) a = `This is about the ${c.title} opening${c.location ? `, location: ${c.location}` : ''}.`;
    else if (/positions?|\bpost\b|designation/i.test(t) && c.positions) a = `The positions are: ${c.positions}.`;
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
    return done(`We have an opening for ${c.title}${c.positions ? ` (${c.positions})` : ''}${c.location ? `, location: ${c.location}` : ''}. Are you interested in this opportunity?`);
  }
  if (s.step === 'interest') { if (/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,2}\s*(am|pm))\b/i.test(t)) { s.answers.slot = t.slice(0, 120); return next(); }
    if (ACK.test(t) || /\b(yes|sure|interested|tell me|cheppandi|avunu)\b/i.test(t)) return next(); return done('Are you interested in this opportunity?'); }
  if (s.step === 'done') { if (ACK.test(t)) return done(''); tell('FU - wrote after screening'); return done('Thank you, I have noted this for our recruitment team.'); }
  if (/^\s*\[(document|file|pdf)[^\]]*\]|\.(pdf|docx?)\b/i.test(t)) { s.answers.resume = 'received'; return next(); }
  if (!/[\p{L}\p{N}]/u.test(t) || ACK.test(t)) return done(pending());
  if (s.step === 'resume' && /\b(later|tomorrow|tonight|evening|not now|after)\b|tarvata|repu/i.test(t)) { s.answers.resume = `will send later: ${t.slice(0, 80)}`; s.step = 'done'; tell('INT - Interested, resume pending'); return done('Sure, please share your resume here whenever it is ready.'); }
  s.answers[s.step] = t.slice(0, 160);
  return next();
}

module.exports = { fromMessage, match, card, jobsFor, reply, liveJobs };

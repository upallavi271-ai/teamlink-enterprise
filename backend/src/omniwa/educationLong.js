// ---------------------------------------------------------------------------
// A LONG MESSAGE IS ANSWERED AS A WHOLE (founder 2026-12-11). A candidate asking for a Crusher Incharge job in full sentences got the teaching list again and
// again, "Sorry for repeating", "Please see our website" and "You selected ..." - the short-message rules had caught single words of it. Here every thing asked in
// the message is answered once, from fixed true lines and the ATS; nothing is invented, no client or college name leaves, and no teaching is shown to somebody
// asking for another job. English only: a short or Tenglish message goes the usual way.
// ---------------------------------------------------------------------------
const MIN = 80;

const ASKS = {
  number: /\b(got|get|have|find)\b[^.?!]{0,20}\b(my )?(number|contact)\b|\bwhere\b[^.?!]{0,30}\bmy number\b/i,
  trust: /\b(trust|genuine|fake|fraud|scam|verify (your|the) (consultancy|company)|about your (consultancy|company)|your (company'?s? )?services|what (kind of )?support)\b/i,
  process: /\b(recruitment|selection|interview|hiring) process\b|\bhow (are|can|do) you\b[^.?!]{0,60}\b(proceed\w*|selected|select|application)\b|\bwithout (collecting|conducting|taking)\b/i,
  company: /\b(client|company)('?s)? (company )?name\b|\bname of the (client|company)\b|\bofficial website\b/i,
  details: /\b(jd|job description|detailed (jd|job)|responsibilit\w*)\b|\b(share|send|provide|know)\b[^.?!]{0,50}\b(salary|job location|experience required|details of (the|this) (job|role|position|vacancy))\b/i,
  vacancy: /\b(verify|confirm)\b[^.?!]{0,40}\b(vacancy|opening|position|role)\b|\b(looking|interested)\b[^.?!]{0,40}\b(position|role|vacancy|opening)s?\b|\b(looking for|interested (only )?in)\b/i,
  upset: /\b(repeatedly|again and again|confus\w+|unprofessional|not understanding|do you have any understanding|block (your|this)|not matching|unrelated)\b|\bwhy are you\b[^.?!]{0,40}\b(teaching|colleges?)\b|\b(do ?n[o']?t|stop) send\w*[^.?!]{0,30}\bteaching\b|\bnot interested in teaching\b|\birrelevant\b|\bavoid asking\b|\bwaste\b|\bwhy are you\b[^.?!]{0,40}\b(asking|talking)\b|\balready (informed|told)\b/i,
};

const NO_TEACH = /\bnot interested in teaching\b|\b(do ?n[o']?t|stop) send\w*[^.?!]{0,30}\bteaching\b|\bteaching\b[^.?!]{0,30}\b(not interested|do ?n[o']?t want)\b|\bonly in\b[^.?!]{0,40}\b(manufacturing|non[- ]?it|medical|doctor|it)\b/i;
// words of a job title that say too little on their own to name one job
const COMMON = new Set('experience experienced years year work working position positions role roles details detail required requirement opening openings vacancy vacancies location hyderabad salary company college education sector industry process manager engineer executive assistant associate professor teacher faculty lecturer sales senior junior officer incharge operator operators developer consultant coordinator head lead trainee staff business regional group product marketing shift'.split(' '));
const norm = (x) => String(x || '').toLowerCase().replace(/in[- ]charge/g, 'incharge').replace(/[^a-z0-9]+/g, ' ').trim();

/** The one open job their words name (two words of its title, or one telling word), else null. */
function pickRole(text, rows) {
  const said = new Set(norm(text).split(' '));
  let best = null;
  for (const r of rows || []) {
    const words = [...new Set(norm(r.title).split(' ').filter((w) => w.length > 2))];
    // a city in a title ("Nurse - Hospital management - Banglore") is not the job: "I want in Banglore location" picked that nurse job for a teaching candidate (founder 2026-12-16)
    const hit = words.filter((w) => said.has(w) && !require('./educationJobs').placeOf(w)); // eslint-disable-line global-require
    const rare = hit.filter((w) => !COMMON.has(w) && w.length > 5);
    if (!(hit.length >= 2 || rare.length)) continue;
    const score = rare.length * 3 + hit.length - (words.length - hit.length) * 0.1;
    if (!best || score > best.score) best = { r, score };
  }
  return best && best.r;
}

async function openRows() {
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES } }, include: { client: true }, orderBy: { createdAt: 'desc' }, take: 600 });
  // of our own internal hiring only the HR / recruiter posts are offered
  return rows.filter((r) => !r.internal || /\bhr\b|human resource|recruiter|talent acquisition/i.test(r.title));
}

// the job they ask for in words, when we have none open by that name
const WANTED = /\b(?:looking (?:specifically )?for|interested (?:only )?in|specifically looking for)\s+(?:a |an |the )?([A-Z][A-Za-z -]{3,40}?)\s+(?:position|role|job|vacancy|opening)/;

async function longReply(input, deps) {
  const text = String(input || '').trim();
  if (text.length < MIN || /\b(andi|cheppandi|kavali|unda|undha|meeru|naaku|enti|ela)\b/i.test(text)) return null;
  const is = Object.fromEntries(Object.entries(ASKS).map(([k, re]) => [k, re.test(text)]));
  if (!Object.values(is).some(Boolean)) return null;

  const state = deps.state || {};
  const rows = await (deps.rows || openRows)().catch(() => null);
  if (!rows) return null;
  // a teacher's message is never matched to another department's job
  const teacher = require('./educationLane').saysTeaching(text); // eslint-disable-line global-require
  rows.splice(0, rows.length, ...require('./educationJobs').narrow(rows, state.answers)); // eslint-disable-line global-require
  const named = pickRole(text, teacher ? rows.filter((r) => r.department === 'Education') : rows);
  const kept = !named && !teacher && state.answers && state.answers.role ? rows.find((r) => norm(r.title) === norm(state.answers.role)) : null;
  const job = named || kept;
  const wanted = !job && !teacher && (text.match(WANTED) || [])[1];
  const wantsOther = !teacher && (!!(job && job.department !== 'Education') || NO_TEACH.test(text) || !!(state.answers && state.answers.dept && state.answers.dept !== 'Education'));
  // a teaching candidate's long message about teaching stays with the usual answers, unless it asks about us
  if (!wantsOther && !wanted && !is.trust && !is.number && !is.upset) return null;

  const parts = [];
  if (is.upset) parts.push(wantsOther ? 'Sorry for the confusion. I will not send you teaching vacancies.' : teacher ? 'Sorry for the confusion. We will talk only about teaching positions.' : 'Sorry for the confusion.');
  if (is.number) parts.push('We have your number because you replied to our job message or your profile is on a job portal. Reply STOP and we will not message you again.');
  // a teacher who is being asked the wrong things gets the teaching openings
  if (is.upset && teacher && !job) {
    const list = rows.filter((r) => r.department === 'Education').slice(0, 4).map((r, i) => (i + 1) + '. ' + r.title + (r.location ? ' - ' + r.location : '')).join('\n');
    if (list) parts.push('These teaching openings are open now:\n' + list, 'Please send your resume here (PDF or Word) so we can check your profile.');
  }
  if (is.trust) parts.push('TeamLink Consultants OPC Pvt Ltd is a recruitment consultancy. Office: 606, 6th Floor, Manjeera Trinity Corporate, KPHB, Hyderabad - 500072; website https://tmlink.in. We match candidates to openings our clients give us, and we never charge candidates. You are welcome to visit us.');
  if (job && (is.vacancy || is.details || is.company || named)) {
    parts.push(`Yes, this opening is open with us now:\n${require('./educationRole').card(job)}`); // eslint-disable-line global-require
    if (is.company) parts.push('The client company name is shared once your profile is shortlisted.');
  } else if (wanted) {
    parts.push(require('./educationFlow').itNone(wanted, false) || `To be honest, we have no ${wanted.trim()} opening right now. We have noted it and will tell you here when one opens.`); // eslint-disable-line global-require
  } else if (is.company) parts.push('The client company name is shared once your profile is shortlisted.');
  if (is.process) parts.push('You are not selected yet. The steps are: we check your resume, share it with the company, the company interviews you and decides.');
  if (!parts.length) return null;
  if (job) parts.push('Please send your resume here (PDF or Word) so we can check your profile for this role.');

  const next = { ...state, answers: { ...(state.answers || {}) }, key: null, field: false, askedRole: false, wants: null };
  if (NO_TEACH.test(text) || (job && job.department !== 'Education')) next.teachPref = 'NOT_INTERESTED';
  if (job) Object.assign(next.answers, { role: job.title, ...(job.department !== 'Education' ? { dept: /medical/i.test(job.department) ? 'Medical' : /^it$/i.test(job.department) ? 'IT' : 'Manufacturing' } : {}) });
  if (deps.save) await deps.save(next);
  const who = job ? job.title : wanted || 'our openings';
  return {
    ctx: { links: [], handoff: `A candidate wrote at length about ${who}: please follow up`.slice(0, 200), notInterested: false, facts: [] }, calls: [], written: true,
    trusted: ['https://tmlink.in'], reply: parts.join('\n\n'),
  };
}

module.exports = { longReply, pickRole, openRows, ASKS, MIN };

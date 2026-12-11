// ---------------------------------------------------------------------------
// THE JOB BEING TALKED ABOUT IS ANSWERED FROM THE ATS (founder 2026-12-11: "when the talk is about HR Recruiter, tell about HR Recruiter - role, experience,
// salary, location from the ATS - whatever template we sent; do not tell the client name; finish one conversation before another"). Once a non-teaching job
// is named, it stays the subject until they name another job or ask for teaching: every question about the job is answered from that ATS row, a detail the
// ATS lacks is said to be confirmed later, and a screening question still owed is asked again so that talk is carried to its end.
// ---------------------------------------------------------------------------
const Flow = require('./educationFlow');
const Jobs = require('./educationJobs');

const norm = (x) => String(x || '').toLowerCase().replace(/in[- ]charge/g, 'incharge').replace(/[^a-z0-9]+/g, ' ').trim();
const HR_ASK = /\b(interest\w*|intrest\w*|looking|apply\w*)\b[^.?!]{0,25}\b(hr\b|human resource|recruiter|recruitment (job|role|position))/i;
const HR_TITLE = /\bhr\b|human resource|recruiter|talent acquisition/i;
const WANT = /\b(openings?|jobs?|vacanc\w*|looking|interest\w*|intrest\w*|want\w*|prefer\w*|apply\w*|position|role|kavali|unda|undha|asking)\b/i;

const Q = {
  salary: /\b(salary|package|ctc|stipend|jeetham|pay ?scale|how much)\b/i,
  location: /\b(location|where|address|place|ekkada)\b/i,
  experience: /\bexperience (required|needed|is required|do (you|they) need)\b|\b(required|minimum|how (much|many years)( of)?) experience\b|\bexperience entha\b|^\W*experience\W*$/i,
  qualification: /\b(qualification|eligib\w*|degree required)\b/i,
  skills: /\bskills?\b/i,
  work: /\b(timings?|shift|work from home|wfh|remote|work mode|office or)\b/i,
  all: /\b(details?|jd|job description|each and every\w*|everything|about (the|this) (job|role|position)|responsibilit\w*)\b/i,
};
const OTHER_Q = /\b(target|incentive|bond|training|pf|esi|probation|notice|interview|week ?off|leave|food|accommodation|cab|insurance)\b/i;
const CLIENT = /\b(client|company)('?s)? (company )?name\b|\bname of the (client|company)\b|\bwhich company\b|\bcompany peru\b/i;
const MIXED = /\bcombining\b|\birrelevant\b|\bunrelated\b|\b(response|reply|replying|answer\w*|giving|sharing|talking)\b[^.?!]{0,40}\b(teaching|college|nurs\w*)\b/i;

/** The salary as the ATS has it: the line typed in the job description first (the salary box is often filled in the wrong unit), else the salary box. */
function payOf(row) {
  const lines = String(row.jobDescription || row.description || '').split(/\r?\n/).map((l) => l.trim());
  const at = lines.findIndex((l) => /^\W{0,3}(salary|package|ctc)\b/i.test(l));
  if (at >= 0) {
    const found = [];
    for (const l of lines.slice(at, at + 5)) {
      const rest = l.replace(/^\W{0,3}(salary|package|ctc)(\s*\/\s*(salary|package))?\b\s*[:\-–]*\s*/i, '');
      if (/\d{2}|\d\s*(k\b|l\b|lpa|lakh)|negotiable/i.test(rest) && !/experience|hours|timing|\bage\b/i.test(rest)) found.push(rest);
      else if (found.length) break;
    }
    if (found.length) {
      const said = found.slice(0, 3).join('; ');
      return /\d\s*k\b/i.test(said) && !/month|annum|year|lpa/i.test(said) ? `${said} per month` : said;
    }
  }
  const box = String(row.salary || '').trim();
  if (!/\d/.test(box)) return '';
  const clean = box.replace(/(\d{4,})\s*L\b/g, '$1');
  return `${clean}${/month/i.test(row.salaryType || '') ? ' per month' : /annual|ctc/i.test(row.salaryType || '') ? ' per year' : ''}`;
}

const short = (x, n) => { const v = String(x || '').replace(/\s+/g, ' ').trim(); return v && v.length <= n ? v : ''; };

/** The facts of one job, as { name: line }. The client's name never leaves. */
function factsOf(row) {
  const client = String((row.client && (row.client.name || row.client.companyName)) || row.clientName || '').trim();
  const safe = (v) => (v && (row.internal || client.length < 4 || !String(v).toLowerCase().includes(client.toLowerCase())) ? v : '');
  const skills = safe(short(row.skills, 100));
  const pay = safe(payOf(row));
  const out = {
    location: safe(row.location) && `Location: ${row.location}`,
    experience: safe(row.experience) && `Experience: ${row.experience}`,
    qualification: safe(short(row.education || row.qualifications, 100)) && `Qualification: ${short(row.education || row.qualifications, 100)}`,
    skills: skills && !skills.includes(':') && `Skills: ${skills}`,
    work: [row.employmentType, row.workMode].filter(Boolean).length ? `Work: ${[row.employmentType, row.workMode].filter(Boolean).join(', ')}` : '',
    salary: pay && `Salary: ${pay}`,
    note: row.internal ? safe(short(row.description, 200)) : '',
  };
  return out;
}

function card(row) {
  const f = factsOf(row);
  return [row.title, f.location, f.experience, f.qualification, f.skills, f.work, f.salary || 'Salary: we will confirm and tell you here', f.note].filter(Boolean).join('\n');
}

const deptOf = (row) => (HR_TITLE.test(row.title) ? 'Other' : /medical/i.test(row.department || '') ? 'Medical' : /^it$/i.test(row.department || '') ? 'IT' : 'Manufacturing');

/** The job this message names, else the one already being talked about. */
function focusOf(text, state, rows) {
  const { pickRole } = require('./educationLong'); // eslint-disable-line global-require
  const jobs = rows.filter((r) => r.department !== 'Education' || HR_TITLE.test(r.title));
  if (Jobs.ASKS_HR.test(text) || HR_ASK.test(text)) return jobs.find((r) => HR_TITLE.test(r.title)) || null;
  const named = WANT.test(text) && !MIXED.test(text) ? pickRole(text, jobs) : null;
  if (named) return named;
  const role = norm(state.answers && state.answers.role);
  if (!role) return null;
  return jobs.find((r) => norm(r.title) === role) || (HR_TITLE.test(role) ? jobs.find((r) => HR_TITLE.test(r.title)) : null) || null;
}

async function roleReply(input, deps) {
  const text = String(input || '').trim();
  const state = deps.state || {};
  if (!text) return null;
  const Lane = require('./educationLane'); // eslint-disable-line global-require
  const Long = require('./educationLong'); // eslint-disable-line global-require
  if (Lane.saysTeaching(text)) return null;
  // about us, our process or their number as well: the long answer takes those together
  if (text.length >= Long.MIN && ['trust', 'process', 'number'].some((k) => Long.ASKS[k].test(text))) return null;
  const rows = await (deps.rows || Long.openRows)().catch(() => null);
  if (!rows) return null;
  const job = focusOf(text, state, rows);
  if (!job) return null;

  const fresh = norm(state.answers && state.answers.role) !== norm(job.title) || !state.roleShown;
  const asked = Object.keys(Q).filter((k) => Q[k].test(text));
  const client = CLIENT.test(text);
  const mixed = MIXED.test(text);
  const other = OTHER_Q.test(text) && Flow.isQuestion(text);
  const naming = (Jobs.ASKS_HR.test(text) || HR_ASK.test(text) || (WANT.test(text) && !!Long.pickRole(text, [job])));
  if (!asked.length && !client && !mixed && !other && !naming) return null;

  const te = !!state.te || /\b(andi|cheppandi|kavali|unda|undha|meeru|naaku|enti|ela|entha|ekkada)\b/i.test(text);
  const f = factsOf(job);
  const parts = [];
  let handoff = false;
  if (mixed) parts.push(te ? `Sorry andi. Ikkada ${job.title} gurinche matladadam.` : `Sorry for the confusion. We will talk only about the ${job.title} role.`);
  if (mixed || asked.includes('all') || (!asked.length && !client && !other)) {
    parts.push(card(job));
    if (!f.salary) handoff = true;
  } else {
    const lines = asked.filter((k) => k !== 'all').map((k) => f[k] || `${k[0].toUpperCase()}${k.slice(1)}: ${te ? 'confirm chesi ikkade cheptamu' : 'we will confirm and tell you here'}`);
    if (asked.some((k) => !f[k])) handoff = true;
    if (lines.length) parts.push(`${job.title}\n${lines.join('\n')}`);
    if (other) { parts.push(te ? `${job.title} gurinchi idi confirm chesi ikkade cheptamu.` : `About the ${job.title} role: we will confirm that and tell you here.`); handoff = true; }
  }
  if (client) parts.push(te ? 'Company peru mee profile shortlist ayyaka cheptamu.' : 'The company name is shared once your profile is shortlisted.');

  // this job is the subject from here on, and its screening carries on to the end
  const dept = deptOf(job);
  const answers = { ...(state.answers || {}), dept, role: job.title };
  const next = { ...state, answers, teachPref: 'NOT_INTERESTED', roleShown: true, hrShown: HR_TITLE.test(job.title) || state.hrShown };
  if (state.key) next.key = Flow.nextKey(answers);
  if (deps.save) await deps.save(next);
  const beforeResume = /\bbefore (sharing|sending|i (share|send))\b/i.test(text);
  // the question still owed brings the talk to its end, but not right after we have just asked it
  const last = String((((deps.history || []).filter((m) => m.role === 'assistant').slice(-1)[0]) || {}).content || '');
  const owed = next.key ? String(Flow.again(next)).trim() : '';
  if (owed && !beforeResume) { if (!last.includes(owed)) parts.push(owed); }
  else if (fresh && !beforeResume) parts.push(te ? 'Interest unte mee resume (PDF / Word) ikkada pampandi.' : 'If you are interested, please send your resume here (PDF or Word).');

  return {
    ctx: { links: [], handoff: handoff ? (`A candidate asked about ${job.title}: ${text}`).slice(0, 200) : null, notInterested: false, facts: [] }, calls: [], written: true,
    reply: parts.filter(Boolean).join('\n\n'),
  };
}

module.exports = { roleReply, card, factsOf, payOf };

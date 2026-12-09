// ---------------------------------------------------------------------------
// THE JOB DESCRIPTION FORMAT (founder 2026-12-09, "ilaa vundali jd format"): 20 sections in this order, plus the extra points of the
// requirement's industry (Healthcare, Education, Manufacturing, IT / Software, Sales / BDE, Accounts, Recruitment).
//
// Facts come only from the requirement's own fields (utils/jobText.js buildFacts: the same rules as the job posts - nothing invented,
// the team's tracker notes left out, inclusive wording). A fact that is not recorded is blank: the window shows "—" so the team sees what
// to fill; the saved / posted text leaves the line out. The standard parts (roles & duties, soft skills, KPIs, selection process,
// documents, equal opportunity) are the founder's own wording. Benefits: only the ones recorded for the job.
//   jdOf(r, { base, internalView })  ->  { industry, sections: [{ no, title, kind, items, text, note }], text }
//   internalView: the client's real name (the requirement page); otherwise "Confidential" (anything that can be posted)
// ---------------------------------------------------------------------------
const JT = require('./jobText');

const clean = (v) => String(v == null ? '' : v).replace(/\s+\n/g, '\n').trim();
const has = (v) => v !== null && v !== undefined && String(v).trim() !== '' && String(v).trim() !== '[ ]';
const day = (d) => { if (!d) return ''; const s = String(d); const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : new Date(d); return Number.isNaN(t.getTime()) ? s : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }); };

// "2-5", "2 to 5 years", "3+" -> { min, max }
function range(v) {
  const s = String(v || '').replace(/,/g, '');
  const nums = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!nums.length) return { min: '', max: '' };
  if (nums.length === 1) return /\+|above|min/i.test(s) ? { min: nums[0], max: '' } : { min: nums[0], max: nums[0] };
  return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]) };
}
// "₹3L - ₹5L", "300000-500000", "25k to 35k" -> the two sides as written
function salarySides(v) {
  const s = clean(v);
  if (!s || /best in industry|negotiable/i.test(s)) return { min: '', max: '' };
  const parts = s.split(/\s*(?:-|–|—|\bto\b)\s*/i).filter(Boolean);
  return parts.length >= 2 ? { min: parts[0], max: parts[1] } : { min: s, max: '' };
}

const INDUSTRIES = [
  ['Healthcare', /medic|health|hospital|nurs|clinic|pharma|doctor|paramed|radiolog|lab/i, ['Specialization', 'Clinical experience', 'Registration (council / number)', 'Certifications', 'Hospital exposure']],
  ['Education', /educat|school|college|universit|teach|professor|faculty|academ/i, ['Subject', 'Classes / grades', 'Board', 'Teaching experience', 'Student strength']],
  ['Manufacturing', /manufactur|production|plant|factory|mechanical|industrial/i, ['Production knowledge', 'Machinery', 'Safety standards', 'Plant experience']],
  ['IT / Software', /\bit\b|software|developer|tech|engineer.*(software|data)|data|cloud/i, ['Programming languages', 'Frameworks', 'Databases', 'Cloud technologies']],
  ['Sales / BDE', /sales|\bbde\b|business development|marketing/i, ['Sales targets', 'Territory', 'Lead generation', 'Client acquisition']],
  ['Accounts', /account|finance|tax|audit/i, ['GST', 'TDS', 'Tally', 'Accounting standards', 'Taxation']],
  ['Recruitment', /recruit|talent|\bhr\b|human resource/i, ['End-to-end recruitment', 'Sourcing tools', 'Job portals', 'Closures', 'Joining targets']],
];
function industryOf(r) {
  const probe = [r.department, r.client && r.client.industry, r.title, r.specialisation].filter(Boolean).join(' ');
  return INDUSTRIES.find(([, re]) => re.test(probe)) || null;
}

async function jdOf(r, { base = '', internalView = false } = {}) {
  const f = await JT.buildFacts(r, {}, base);
  const x = f.extra || {};
  const client = r.client || null;
  const companyName = r.internal ? 'TeamLink Consultants' : (internalView && client ? client.name : 'Confidential (hiring through TeamLink Consultants)');
  const exp = range(r.experience);
  const rel = clean(r.relevantExperience);
  const fresher = exp.min === '' ? '' : (Number(exp.min) === 0 ? 'Yes' : 'No');
  const sal = salarySides(f.salary || r.salary);
  const ind = industryOf(r);
  const closing = r.closingDate || r.targetDate || '';
  const resp = f.responsibilities.length ? f.responsibilities : [];
  const quals = f.qualifications || [];
  const apply = f.applyFor ? f.applyFor('naukri').replace(/\?src=Naukri/, '') : '';
  const fields = (rows) => ({ kind: 'fields', items: rows.map(([k, v]) => [k, has(v) ? String(v) : '']) });
  const bullets = (items) => ({ kind: 'bullets', items: items.filter(has).map(String) });
  const text = (t) => ({ kind: 'text', text: clean(t) });

  const sections = [
    { title: 'Job Information', ...fields([
      ['Job Title', f.title], ['Job ID / Reference Number', r.reqCode], ['Company Name', companyName],
      ['Industry', (client && client.industry) || (ind && ind[0]) || ''], ['Department', f.department], ['Job Category', f.specialisation || ''],
      ['Job Location', f.location], ['Employment Type', [f.employmentType, f.jobPreference].filter(Boolean).join(' · ')], ['Work Mode', f.workMode],
      ['Number of Vacancies', f.openings || ''], ['Experience Required', f.experience], ['Salary Range / CTC', f.salary],
      ['Joining Preference', f.joining], ['Job Posted Date', day(r.createdAt)], ['Application Closing Date', day(closing)],
    ]) },
    { title: 'About the Company', ...text(f.companyLine) },
    { title: 'Job Summary', ...text(f.role || ''), note: f.role ? '' : 'The purpose of the role, what the selected person will do and what they bring.' },
    { title: 'Key Responsibilities', ...bullets(resp) },
    { title: 'Roles & Duties', ...bullets(['Daily activities', 'Team coordination', 'Client / customer coordination (if applicable)', 'Documentation and reporting', 'Target achievement', 'Process compliance', 'Problem-solving and decision-making']) },
    { title: 'Required Qualifications', ...fields([
      ['Educational Qualification', f.education], ['Specialization', f.specialisation], ['Minimum Qualification', quals[0] || ''],
      ['Certifications', x.certifications || ''], ['Relevant Training', x.training || ''],
    ]) },
    { title: 'Experience Requirements', ...fields([
      ['Minimum Experience', exp.min === '' ? '' : `${exp.min} year${Number(exp.min) === 1 ? '' : 's'}`], ['Maximum Experience', exp.max === '' ? '' : `${exp.max} year${Number(exp.max) === 1 ? '' : 's'}`],
      ['Relevant Experience', rel], ['Industry Experience', (client && client.industry) || ''], ['Freshers Eligible', fresher],
      ['Preferred Previous Experience', x.previousExperience || ''],
    ]) },
    { title: 'Required Technical Skills', ...bullets(f.skills) },
    { title: 'Required Soft Skills', ...bullets(['Communication Skills', 'Interpersonal Skills', 'Time Management', 'Teamwork', 'Problem-Solving', 'Adaptability', 'Leadership (if applicable)']) },
    { title: 'Preferred / Additional Skills', ...bullets(f.good) },
    { title: 'Salary & Compensation', ...fields([
      ['Minimum Salary', sal.min], ['Maximum Salary', sal.max], ['Salary Type', r.salaryType || ''],
      ['Incentives / Performance Bonus', x.incentives || ''], ['Variable Pay', x.variablePay || ''], ['Other Compensation', x.otherCompensation || ''],
    ]) },
    { title: 'Work Schedule & Conditions', ...fields([
      ['Working Days', x.workingDays || ''], ['Working Hours', x.workingHours || ''], ['Shift Timing', x.shift || ''], ['Weekly Off', x.weeklyOff || ''],
      ['Overtime', x.overtime || ''], ['Travel Requirements', x.travel || ''], ['Work Location Details', [f.location, f.workMode].filter(Boolean).join(' · ')],
    ]) },
    { title: 'Benefits & Facilities', ...bullets(f.benefits || []), note: 'Only the benefits the employer actually gives.' },
    { title: 'Reporting Structure', ...fields([
      ['Reporting To', x.reportingTo || ''], ['Team / Department', f.department], ['Team Size', x.teamSize || ''], ['Supervisory Responsibilities', x.supervisory || ''],
    ]) },
    { title: 'Key Performance Indicators (KPIs)', ...bullets(['Productivity / Target Achievement', 'Quality of Work', 'Accuracy', 'Timely Completion', 'Customer / Client Satisfaction', 'Process Compliance']) },
    { title: 'Career Growth Opportunities', ...text(x.careerGrowth || 'Growth with the organisation: learning on the job, professional development and promotion on performance.') },
    { title: 'Selection & Interview Process', kind: 'steps', items: ['Resume Screening', 'HR Initial Screening', 'Technical / Functional Assessment', 'Technical / Managerial Interview', 'Final HR Discussion', 'Document Verification', 'Offer Letter & Joining'], note: 'The selection stages may vary depending on the position.' },
    { title: 'Documents Required', ...bullets(['Updated Resume', 'Educational Certificates', 'Previous Employment Documents (if applicable)', 'Experience Certificates (if applicable)', 'Relevant Professional Certifications']) },
    { title: 'Application Instructions', ...fields([
      ['Application Email', f.contactEmail], ['Contact Person', f.contactName], ['Contact Number', x.contactPhone || ''], ['Apply Link', apply], ['Application Deadline', day(closing)],
    ]) },
    { title: 'Equal Employment Opportunity', ...text('The organization provides equal employment opportunities to eligible candidates and evaluates applicants based on qualifications, skills, experience and job-related requirements.') },
  ];
  if (ind) {
    const known = { Specialization: f.specialisation, Subject: f.specialisation };
    sections.push({ title: `Additional Details — ${ind[0]}`, ...fields(ind[2].map((k) => [k, known[k] || (x.industry && x.industry[k]) || ''])) });
  }
  sections.forEach((s, i) => { s.no = i + 1; });

  // the plain text (saved / posted): a line with no fact is left out, a section left empty goes too
  const lines = ['JOB DESCRIPTION (JD)', ''];
  let n = 0; // numbered again, so a section left out leaves no gap
  sections.forEach((s) => {
    const body = [];
    if (s.kind === 'fields') s.items.forEach(([k, v]) => { if (v) body.push(`• ${k}: ${v}`); });
    if (s.kind === 'bullets') s.items.forEach((t) => body.push(`• ${t}`));
    if (s.kind === 'steps') s.items.forEach((t, j) => body.push(`${j + 1}. ${t}`));
    if (s.kind === 'text' && s.text) body.push(s.text);
    if (s.note && body.length && s.kind === 'steps') body.push(s.note);
    if (!body.length) return;
    n += 1;
    lines.push(`${n}. ${s.title}`, ...body, '');
  });
  lines.push('END OF JOB DESCRIPTION');
  return { industry: ind ? ind[0] : null, sections, text: lines.join('\n') };
}

module.exports = { jdOf, industryOf, range, salarySides };

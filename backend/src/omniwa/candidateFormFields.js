// The details form's choices and what is made of the answers (pure: no database).
const QUALIFICATIONS = ['B.Tech / B.E', 'M.Tech / M.E', 'Ph.D', 'B.Sc', 'M.Sc', 'MCA', 'MBA', 'M.A', 'M.Com', 'B.Ed', 'M.Ed', 'B.Pharm', 'M.Pharm', 'MBBS', 'MD / MS', 'Other'];
const BRANCHES = ['CSE', 'IT', 'AI & ML', 'Data Science', 'ECE', 'EEE', 'Mechanical', 'Civil', 'Chemical', 'Chemistry', 'Physics', 'Mathematics', 'English', 'Other'];
const STATES = ['Andhra Pradesh', 'Telangana', 'Tamil Nadu', 'Karnataka', 'Kerala', 'Maharashtra', 'West Bengal'];
const NOTICE = ['Immediate', '15 days', '30 days', '60 days', '90 days', 'End of the academic year'];

const clip = (v, n = 120) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const list = (v, n = 30) => (Array.isArray(v) ? v : []).map((x) => clip(x, 80)).filter(Boolean).slice(0, n);
const KEYS = ['name', 'contact', 'whatsapp', 'personal', 'email', 'qualificationOther', 'btechOther', 'mtechOther', 'teachingYears', 'industryYears', 'industryField', 'currentSalary', 'expectedSalary', 'salaryPer', 'currentLocation', 'preferredOther', 'notice', 'note'];

function clean(data) {
  const d = data && typeof data === 'object' ? data : {};
  const out = Object.fromEntries(KEYS.map((k) => [k, clip(d[k])]));
  Object.assign(out, { qualifications: list(d.qualifications), btechBranches: list(d.btechBranches), mtechBranches: list(d.mtechBranches), preferred: list(d.preferred), documents: list(d.documents) });
  out.references = (Array.isArray(d.references) ? d.references : []).slice(0, 3).map((r) => ({ name: clip(r && r.name, 80), phone: clip(r && r.phone, 20), role: clip(r && r.role, 80) })).filter((r) => r.name || r.phone);
  return out;
}

const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
/** The mandatory things still missing or wrong (founder: contact, mail ID, documents, resume, salary). */
function missing(d, hasResume) {
  const out = [];
  if (!d.name) out.push('full name');
  if (!/^[6-9]\d{9}$/.test(digits(d.contact))) out.push('contact number (10 digits)');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) out.push('email ID');
  if (!d.qualifications.length) out.push('qualification');
  if (!d.currentSalary) out.push('current salary (0 if none)');
  if (!d.expectedSalary) out.push('expected salary');
  if (!['month', 'year'].includes(d.salaryPer)) out.push('salary per month or per year');
  if (!d.documents.length) out.push('documents available');
  if (!hasResume) out.push('resume');
  return out;
}

const qualificationOf = (d) => d.qualifications.map((q) => {
  if (q === 'Other') return d.qualificationOther || 'Other';
  const b = q.startsWith('B.Tech') ? [d.btechBranches, d.btechOther] : q.startsWith('M.Tech') ? [d.mtechBranches, d.mtechOther] : null;
  if (!b) return q;
  const names = [...b[0].filter((x) => x !== 'Other'), b[1]].filter(Boolean);
  return names.length ? `${q.split(' ')[0]} (${names.join(', ')})` : q;
}).join(', ');
const salaryOf = (v, d) => (v ? `${v} per ${d.salaryPer}` : '');
const preferredOf = (d) => [...d.preferred, d.preferredOther].filter(Boolean).join(', ');

/** The ATS candidate fields. */
function toCandidate(d) {
  const out = {
    name: d.name, phone: digits(d.contact), email: d.email.toLowerCase(), location: d.currentLocation || null, preferredLocation: preferredOf(d) || null,
    education: qualificationOf(d), specialization: [...new Set([...d.mtechBranches, ...d.btechBranches])].filter((x) => x !== 'Other').join(', ') || null,
    experienceYears: (parseFloat(d.teachingYears) || 0) + (parseFloat(d.industryYears) || 0), currentSalary: salaryOf(d.currentSalary, d), expectedSalary: salaryOf(d.expectedSalary, d),
  };
  if (d.personal) out.alternatePhone = d.personal;
  if (d.notice) out.noticePeriod = d.notice;
  return out;
}
/** What the WhatsApp chat now knows, so it asks none of it again. */
function toAnswers(d) {
  return {
    name: d.name, email: d.email, location: d.currentLocation || 'not said', qualification: qualificationOf(d), teaching: parseFloat(d.teachingYears) ? `${d.teachingYears} years` : 'fresher',
    salary: `${salaryOf(d.currentSalary, d)}, expected ${salaryOf(d.expectedSalary, d)}`, preferred: preferredOf(d) || 'any', notice: d.notice || 'not said', confirm: 'checked', consent: 'yes',
  };
}
function summary(d) {
  const rows = [['Full name', d.name], ['Contact number', d.contact], ['WhatsApp number', d.whatsapp], ['Personal number', d.personal], ['Email ID', d.email], ['Qualification', qualificationOf(d)],
    ['Teaching experience (years)', d.teachingYears || '0'], ['Other experience', d.industryYears ? `${d.industryYears} years${d.industryField ? ` in ${d.industryField}` : ''}` : ''],
    ['Current salary', salaryOf(d.currentSalary, d)], ['Expected salary', salaryOf(d.expectedSalary, d)], ['Current location', d.currentLocation], ['Preferred locations', preferredOf(d)],
    ['Documents available', d.documents.join(', ')], ['Notice period', d.notice], ['References', d.references.map((r) => [r.name, r.phone, r.role].filter(Boolean).join(' / ')).join('; ')], ['Anything else', d.note]];
  return rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
}

module.exports = { QUALIFICATIONS, BRANCHES, STATES, NOTICE, clean, missing, toCandidate, toAnswers, summary };

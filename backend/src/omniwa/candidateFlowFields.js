// ---------------------------------------------------------------------------
// WHATSAPP FLOW "TeamLink Candidate Registration" (founder 2026-12-07): what is made of the answers. Pure: no database, no network.
// The Flow itself is docs/whatsapp-flow-candidate-registration.json; its last screen's "complete" payload carries exactly the keys read here,
// plus  form: "tl_candidate_reg_v1"  (Meta's webhook does not say WHICH Flow was answered, so this marker does).
// The sibling of omniwa/candidateFormFields.js (the web details form of 5 Dec); both save through omniwa/candidateForm.js saveForWhatsApp().
// ---------------------------------------------------------------------------
const MARKER = 'tl_candidate_reg_v1';
const MAX_JSON = 64 * 1024; // a Flow answer is a few KB; anything bigger is not ours

const clip = (v, n = 120) => String(v == null ? '' : v).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const list = (v, n = 20) => (Array.isArray(v) ? v : (v == null || v === '' ? [] : String(v).split(','))).map((x) => clip(x, 80)).filter(Boolean).slice(0, n);
const digits10 = (v) => String(v || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n >= 0 && n < 100 ? Math.round(n * 10) / 10 : null; };
const yes = (v) => v === true || /^(true|yes|1|on)$/i.test(String(v == null ? '' : v).trim());
const isoDay = (v) => { const s = String(v || '').trim().slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) ? s : ''; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** nfm_reply -> { ok, data } (data = the parsed response_json) | { ok: false, why } */
function parseReply(nfm) {
  if (!nfm || typeof nfm !== 'object') return { ok: false, why: 'no nfm_reply' };
  const raw = nfm.response_json;
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, why: 'empty response_json' };
  if (raw.length > MAX_JSON) return { ok: false, why: 'response_json too large' };
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? { ok: true, data } : { ok: false, why: 'response_json is not an object' };
  } catch { return { ok: false, why: 'response_json is not JSON' }; }
}
const isRegistration = (data) => !!data && data.form === MARKER;

// ---- THE FOUNDER'S OWN FLOW (8 Dec 2026: "TeamLink Candidate Registration", Meta Flow 1689283552788383, one screen CANDIDATE_REGISTRATION) ----
// The same questions as the web details form of 5 Dec (omniwa/candidateFormFields.js), so its answers are turned into THAT form's shape and the
// form's own toCandidate / summary are used. It has no consent tick and no "form" marker: it is known by its fields (or by its Flow id, which a
// Green Start send carries in its flow_token "gsft_<flowId>_<hex>"). Its choices arrive as codes (BTECH, MONTHLY, 30_DAYS): the labels below are
// the ones the Flow shows; a code not listed here is written in words (UNDER_SCORES -> "Under Scores").
const DETAILS_FLOW_IDS = ['1689283552788383'];
const LABELS = {
  qualification: { BTECH: 'B.Tech / B.E', MTECH: 'M.Tech / M.E', PHD: 'Ph.D', BSC: 'B.Sc', MSC: 'M.Sc', MCA: 'MCA', MBA: 'MBA', MA: 'M.A', MCOM: 'M.Com', BED: 'B.Ed', MED: 'M.Ed', BPHARM: 'B.Pharm', MPHARM: 'M.Pharm', MBBS: 'MBBS', MD_MS: 'MD / MS', OTHER: 'Other' },
  salary_period: { MONTHLY: 'month', YEARLY: 'year', MONTH: 'month', YEAR: 'year' },
  preferred_locations: { CHITTOOR: 'Chittoor', HYDERABAD: 'Hyderabad', KHAMMAM: 'Khammam' },
  state: { ANDHRA_PRADESH: 'Andhra Pradesh', TELANGANA: 'Telangana', KARNATAKA: 'Karnataka', TAMIL_NADU: 'Tamil Nadu', KERALA: 'Kerala', MAHARASHTRA: 'Maharashtra', OTHER: '' },
  available_documents: { '10TH': '10th Memo', INTERMEDIATE: 'Intermediate Memo', EXPERIENCE: 'Experience Letters', NONE: 'None available now' },
  notice_period: { IMMEDIATE: 'Immediate', '15_DAYS': '15 Days', '30_DAYS': '30 Days', '45_DAYS': '45 Days', '60_DAYS': '60 Days', '90_DAYS': '90 Days', OTHER: 'Other' },
};
const words = (code) => String(code).toLowerCase().split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const labelOf = (key, v) => { const c = clip(v, 80); if (!c) return ''; const m = LABELS[key] || {}; const k = c.toUpperCase(); return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : (/^[A-Z0-9_]+$/.test(c) ? words(c) : c); };
const labelsOf = (key, v) => list(v).map((x) => labelOf(key, x)).filter(Boolean);
/** "gsft_<flowId>_<hex>" (a Green Start template send) -> the Flow id, else null */
const flowIdOfToken = (token) => { const m = /^gsft_(\d{1,32})_[0-9a-f]{32}$/.exec(String(token || '')); return m ? m[1] : null; };
/** Is this the founder's details Flow? (its Flow id in the token or in the switch's flowIds, or its own fields) */
function isDetailsFlow(data, extraFlowIds = []) {
  if (!data || typeof data !== 'object' || isRegistration(data)) return false;
  const fid = flowIdOfToken(data.flow_token);
  if (fid && (DETAILS_FLOW_IDS.includes(fid) || extraFlowIds.includes(fid))) return true;
  return 'full_name' in data && 'contact_number' in data && ('available_documents' in data || 'friend1_name' in data || 'salary_period' in data);
}
/** The details Flow's answers in the web form's shape (omniwa/candidateFormFields.js clean() takes it from here). */
function fromDetailsFlow(data) {
  const d = data && typeof data === 'object' ? data : {};
  const state = labelOf('state', d.state);
  const other = clip(d.other_location, 120);
  return {
    name: d.full_name, contact: d.contact_number, whatsapp: d.whatsapp_number, personal: d.alternate_number, email: d.email,
    qualifications: labelsOf('qualification', d.qualification),
    teachingYears: d.teaching_experience, industryYears: d.industry_experience, industryField: d.experience_field,
    currentSalary: d.current_salary, expectedSalary: d.expected_salary, salaryPer: labelOf('salary_period', d.salary_period),
    currentLocation: d.current_location, preferred: labelsOf('preferred_locations', d.preferred_locations),
    preferredOther: [other, state].filter(Boolean).join(', '),
    documents: labelsOf('available_documents', d.available_documents), notice: labelOf('notice_period', d.notice_period),
    references: [1, 2].map((n) => ({ name: d[`friend${n}_name`], phone: d[`friend${n}_mobile`], role: d[`friend${n}_qualification`] })),
    note: d.additional_information,
  };
}

// Meta gives an uploaded document as [{ file_name, mime_type, sha256, id }] (media_upload reference). Only the first file is the resume.
function resumeOf(data) {
  const arr = Array.isArray(data && data.resume) ? data.resume : [];
  const f = arr.find((x) => x && typeof x === 'object' && (x.id || x.media_id));
  if (!f) return null;
  return { id: clip(f.id || f.media_id, 80), fileName: clip(f.file_name, 120) || 'resume', mime: clip(f.mime_type, 120).toLowerCase(), sha256: clip(f.sha256, 120) };
}

const TEXT_KEYS = {
  full_name: 120, gender: 20, marital_status: 20, languages: 160, native_place: 120, address: 400, mobile: 20, email: 160,
  qualification: 120, qualification_other: 120, specialization: 160, institute: 160, passing_year: 4, eligibility_tests: 160, council_registration: 160,
  current_company: 120, current_designation: 120, skills: 400, current_salary: 40, expected_salary: 40, salary_per: 10,
  current_location: 120, preferred_locations: 300, relocate: 10, notice_period: 40, employment_type: 40, work_mode: 40,
  referred_by_employee_id: 40, referred_by_name: 120, referrer_phone: 20, other_info: 1000,
};

/** The answers, tidied (unknown keys dropped). */
function clean(data) {
  const d = data && typeof data === 'object' ? data : {};
  const out = Object.fromEntries(Object.entries(TEXT_KEYS).map(([k, n]) => [k, clip(d[k], n)]));
  out.email = out.email.toLowerCase();
  out.dob = isoDay(d.dob);
  out.available_from = isoDay(d.available_from);
  out.total_experience = num(d.total_experience);
  out.relevant_experience = num(d.relevant_experience);
  out.documents = list(d.documents_available);
  out.consent = yes(d.consent);
  out.resume = resumeOf(d);
  if (!/^(19|20)\d{2}$/.test(out.passing_year)) out.passing_year = '';
  if (!EMAIL.test(out.email)) out.email = '';
  if (!/^[6-9]\d{9}$/.test(digits10(out.mobile))) out.mobile = '';
  if (!/^[6-9]\d{9}$/.test(digits10(out.referrer_phone))) out.referrer_phone = '';
  if (!['month', 'year'].includes(out.salary_per.toLowerCase())) out.salary_per = ''; else out.salary_per = out.salary_per.toLowerCase();
  return out;
}

/** What stops a save: nothing but a name (Meta's screen already insists on the required boxes) and the consent tick. */
function blockers(d, profileName) {
  const out = [];
  if (!d.full_name && !clip(profileName, 120)) out.push('full name');
  if (!d.consent) out.push('consent');
  return out;
}

const salaryOf = (v, d) => (v ? `${v}${d.salary_per ? ` per ${d.salary_per}` : ''}` : null);
const qualificationOf = (d) => (d.qualification === 'Other' ? (d.qualification_other || 'Other') : d.qualification) || null;
const MARITAL = { single: 'Single', married: 'Married', other: 'Other' };

/** The ATS Candidate columns (only those with an answer; `phone` is the WhatsApp number Meta names, never a typed one). */
function toCandidate(d, { e164, profileName } = {}) {
  const wa10 = digits10(e164);
  const out = {
    name: d.full_name || clip(profileName, 120),
    phone: /^\d{10}$/.test(wa10) ? wa10 : String(e164 || '').replace(/\D/g, '').slice(-15),
    email: d.email || null,
    dob: d.dob || null,
    gender: d.gender || null,
    maritalStatus: MARITAL[String(d.marital_status).toLowerCase()] || null,
    languagesKnown: d.languages || null,
    nativePlace: d.native_place || null,
    address: d.address || null,
    alternatePhone: d.mobile && digits10(d.mobile) !== wa10 ? digits10(d.mobile) : null,
    education: qualificationOf(d),
    specialization: d.specialization || null,
    institute: d.institute || null,
    passingYear: d.passing_year || null,
    eligibilityTests: d.eligibility_tests || null,
    currentCompany: d.current_company || null,
    currentDesignation: d.current_designation || null,
    skills: d.skills || null,
    experienceYears: d.total_experience,
    relevantExperienceYears: d.relevant_experience,
    currentSalary: salaryOf(d.current_salary, d),
    expectedSalary: salaryOf(d.expected_salary, d),
    location: d.current_location || null,
    preferredLocation: d.preferred_locations || null,
    noticePeriod: d.notice_period || null,
    availability: d.available_from ? `Available from ${d.available_from}` : null,
    preferredEmploymentType: d.employment_type || null,
    preferredWorkMode: d.work_mode || null,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null && v !== undefined && v !== ''));
}

/** The note of every answer (also the ones with no column of their own). */
function summary(d, extra = {}) {
  const rows = [
    ['Full name', d.full_name], ['Date of birth', d.dob], ['Gender', d.gender], ['Marital status', d.marital_status], ['Languages known', d.languages],
    ['Native place', d.native_place], ['Address', d.address], ['Mobile (typed)', d.mobile], ['Email', d.email],
    ['Qualification', qualificationOf(d)], ['Specialisation', d.specialization], ['College / institute', d.institute], ['Year of passing', d.passing_year],
    ['Eligibility tests', d.eligibility_tests], ['Council registration', d.council_registration],
    ['Total experience (years)', d.total_experience], ['Relevant experience (years)', d.relevant_experience], ['Current company', d.current_company],
    ['Current designation', d.current_designation], ['Skills', d.skills],
    ['Current salary', salaryOf(d.current_salary, d)], ['Expected salary', salaryOf(d.expected_salary, d)],
    ['Current location', d.current_location], ['Preferred locations', d.preferred_locations], ['Willing to relocate', d.relocate],
    ['Notice period', d.notice_period], ['Available from', d.available_from], ['Employment type', d.employment_type], ['Work mode', d.work_mode],
    ['Referred by (employee ID)', d.referred_by_employee_id], ['Referred by (name)', d.referred_by_name], ['Referrer phone', d.referrer_phone],
    ['Documents available', d.documents.join(', ')], ['Resume', d.resume ? d.resume.fileName : ''], ['Anything else', d.other_info],
    ['Consent', d.consent ? 'Given in the WhatsApp Flow' : ''], ...Object.entries(extra),
  ];
  return rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}: ${v}`).join('\n');
}

/** What the WhatsApp chat (Education bot) now knows, so it asks none of it again (same keys as candidateFormFields.toAnswers). */
function toAnswers(d) {
  return {
    name: d.full_name, email: d.email || 'not said', location: d.current_location || 'not said', qualification: qualificationOf(d) || 'not said',
    salary: `${salaryOf(d.current_salary, d) || 'not said'}, expected ${salaryOf(d.expected_salary, d) || 'not said'}`,
    preferred: d.preferred_locations || 'any', notice: d.notice_period || 'not said', confirm: 'checked', consent: 'yes',
  };
}

module.exports = { MARKER, DETAILS_FLOW_IDS, parseReply, isRegistration, isDetailsFlow, fromDetailsFlow, flowIdOfToken, resumeOf, clean, blockers, toCandidate, summary, toAnswers, digits10 };

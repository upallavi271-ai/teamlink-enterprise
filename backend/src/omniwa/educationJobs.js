// ---------------------------------------------------------------------------
// What is REALLY open in the ATS, for the Education chat (founder 2026-12-04: "ATS lo unna requirements chusi cheppali", not "recruiter will confirm").
// Read-only. A line carries title, place and experience: never the client's name, never a salary (the ATS salary text is not reliable enough to quote).
// ---------------------------------------------------------------------------
const NOISE = new Set('i am iam im is are the a an for in of to any job jobs opening openings vacancy vacancies requirement requirements position positions post posts interested not looking want need please sir madam andi naaku naku kavali unda undha emaina unnaya what which role field teaching faculty professor department work apply how this that your you my me with and or'.split(' '));
const wordsOf = (t) => [...new Set(String(t || '').toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !NOISE.has(w) && !['tech', 'mtech', 'btech'].includes(w)))].slice(0, 8);

/** The ATS department the words are about. IT is looked up too: whatever is open there is shown, nothing is assumed. */
function departmentOf(text) {
  const t = String(text || '').toLowerCase();
  if (/medical|pharma|nurs|doctor|hospital|mbbs|physio|health|clinic/.test(t)) return ['Medical', 'Non IT Medical'];
  if (/non[\s-]*it\b|nonit|manufactur|production|industry job/.test(t)) return ['Manufacturing'];
  if (/\bit\b|software|java|python|developer|testing/.test(t) && !/faculty|professor|teaching|lecturer/.test(t)) return ['IT'];
  return ['Education'];
}

// the states candidates name, with the cities an ATS location may carry instead of the state
const STATES = {
  'Andhra Pradesh': 'vijayawada guntur visakhapatnam vizag tirupati nellore kurnool kakinada rajahmundry anantapur kadapa ongole eluru chittoor',
  Telangana: 'hyderabad secunderabad warangal karimnagar nizamabad khammam',
  'Tamil Nadu': 'chennai coimbatore madurai trichy salem vellore',
  Karnataka: 'bangalore bengaluru banglore mysore mysuru mangalore hubli belgaum',
  Kerala: 'kochi cochin trivandrum thiruvananthapuram calicut kozhikode thrissur',
  Maharashtra: 'mumbai pune nagpur nashik aurangabad kolhapur solapur thane',
  'Uttar Pradesh': 'lucknow noida kanpur ghaziabad agra varanasi meerut prayagraj allahabad mathura bareilly gorakhpur',
  'Madhya Pradesh': 'bhopal indore gwalior jabalpur',
  Gujarat: 'ahmedabad surat vadodara rajkot gandhinagar',
  Rajasthan: 'jaipur jodhpur udaipur kota ajmer',
  Punjab: 'ludhiana amritsar jalandhar patiala mohali',
  Haryana: 'gurgaon gurugram faridabad sonipat rohtak',
  Delhi: 'new delhi',
  'West Bengal': 'kolkata durgapur siliguri',
  Odisha: 'bhubaneswar cuttack rourkela',
  Bihar: 'patna gaya',
  Jharkhand: 'ranchi jamshedpur dhanbad',
  Chhattisgarh: 'raipur bilaspur bhilai',
  Assam: 'guwahati',
  Uttarakhand: 'dehradun roorkee haridwar',
  'Himachal Pradesh': 'shimla solan',
  Goa: 'panaji',
};
const ALIASES = ['vizag visakhapatnam', 'bangalore bengaluru banglore', 'mysore mysuru', 'kochi cochin', 'trivandrum thiruvananthapuram', 'calicut kozhikode', 'gurgaon gurugram', 'prayagraj allahabad'].map((a) => a.split(' '));
const has1 = (t, w) => new RegExp('\\b' + w + '\\b', 'i').test(t);
/** The state or city named in the words: { name, words } (words = what an ATS location may say), or null. */
// the short names candidates type (founder 2026-12-17: "Ap lo kavali", "Near kkd" were not understood as places)
const SHORT = [[/\bap\b/gi, 'andhra pradesh'], [/\bts\b/gi, 'telangana'], [/\bkkd\b/gi, 'kakinada'], [/\b(hyd|hyb)\b/gi, 'hyderabad'], [/\bvja\b/gi, 'vijayawada'], [/\b(vzg|vsp)\b/gi, 'visakhapatnam'], [/\brjy\b/gi, 'rajahmundry']];
function placeOf(text) {
  const t = SHORT.reduce((v, [re, full]) => v.replace(re, full), String(text || ''));
  for (const [state, cities] of Object.entries(STATES)) {
    const list = cities.split(' ').filter((c) => c !== 'new');
    if (has1(t, state)) return { name: state, words: [state.toLowerCase(), ...list] };
    const city = list.find((c) => has1(t, c));
    if (city) return { name: city[0].toUpperCase() + city.slice(1), words: ALIASES.find((a) => a.includes(city)) || [city] };
  }
  return null;
}
const inPlace = (location, place) => place.words.some((w) => has1(String(location || ''), w));
/** Where a requirement is: its own location, or when the ATS left that empty (founder 2026-12-21: 44 of 57 college openings had none, so only Hyderabad / Khammam showed) the state and city of the college. The college's name is never part of it. */
const whereOf = (r) => {
  const own = String((r && r.location) || '').trim();
  if (own) return own;
  const c = (r && r.client) || {};
  return [...new Set([c.location, c.state].map((x) => String(x || '').trim()).filter(Boolean))].join(', ');
};

// each state's neighbours, nearest first
const NEAR = {
  'Andhra Pradesh': ['Telangana', 'Tamil Nadu', 'Karnataka', 'Odisha'],
  Telangana: ['Andhra Pradesh', 'Karnataka', 'Maharashtra'],
  'Tamil Nadu': ['Andhra Pradesh', 'Karnataka', 'Kerala'],
  Karnataka: ['Telangana', 'Andhra Pradesh', 'Tamil Nadu', 'Maharashtra', 'Goa'],
  Kerala: ['Tamil Nadu', 'Karnataka'],
  Maharashtra: ['Telangana', 'Karnataka', 'Goa', 'Gujarat', 'Madhya Pradesh'],
  'Uttar Pradesh': ['Delhi', 'Uttarakhand', 'Haryana', 'Madhya Pradesh', 'Bihar'],
  'Madhya Pradesh': ['Chhattisgarh', 'Maharashtra', 'Uttar Pradesh', 'Rajasthan', 'Gujarat'],
  Gujarat: ['Rajasthan', 'Maharashtra', 'Madhya Pradesh'],
  Rajasthan: ['Haryana', 'Delhi', 'Gujarat', 'Madhya Pradesh'],
  Punjab: ['Haryana', 'Himachal Pradesh', 'Delhi'],
  Haryana: ['Delhi', 'Punjab', 'Uttar Pradesh', 'Rajasthan'],
  Delhi: ['Haryana', 'Uttar Pradesh', 'Punjab', 'Rajasthan'],
  'West Bengal': ['Odisha', 'Jharkhand', 'Bihar', 'Assam'],
  Odisha: ['Andhra Pradesh', 'West Bengal', 'Chhattisgarh', 'Jharkhand'],
  Bihar: ['Jharkhand', 'West Bengal', 'Uttar Pradesh'],
  Jharkhand: ['Bihar', 'West Bengal', 'Odisha', 'Chhattisgarh'],
  Chhattisgarh: ['Odisha', 'Madhya Pradesh', 'Maharashtra', 'Telangana'],
  Assam: ['West Bengal'],
  Uttarakhand: ['Uttar Pradesh', 'Delhi', 'Himachal Pradesh'],
  'Himachal Pradesh': ['Punjab', 'Haryana', 'Uttarakhand'],
  Goa: ['Karnataka', 'Maharashtra'],
};
/** The places to look when the named one has nothing: a city's own state first, then the neighbouring states. */
function nearbyOf(place) {
  const own = STATES[place.name] ? place.name : Object.keys(STATES).find((s) => STATES[s].split(' ').includes(place.words[0]));
  if (!own) return [];
  return [...(own === place.name ? [] : [own]), ...(NEAR[own] || [])].map(placeOf).filter(Boolean);
}

// open to a fresher: the ATS says so or the experience starts at 0
const forFresher = (r) => /fresher|^\s*0(?!\d)/i.test(String(r.experience || ''));
/** Rows scored by the words (title and specialisation count most, then the place), then every other opening, fresher ones first: all that is available is told, not only the closest (founder 2026-12-05). */
function rank(rows, words, limit = 6) {
  const has = (v, w) => new RegExp(`(^|[^a-z0-9])${w.replace(/\+/g, '\\+')}`, 'i').test(String(v || ''));
  const scored = rows.map((r) => ({ r, n: words.reduce((n, w) => n + (has(r.title, w) ? 3 : 0) + (has(r.specialisation, w) ? 3 : 0) + (has(r.qualifications, w) ? 2 : 0) + (has(r.location, w) ? 2 : 0), 0) }));
  const hits = scored.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const seen = new Set();
  const out = [];
  const rest = scored.filter((s) => s.n === 0).sort((a, b) => Number(forFresher(b.r)) - Number(forFresher(a.r)));
  // two places are kept for fresher openings, however many others match (founder 2026-12-05: only experienced ones were shown)
  const fresh = scored.filter((s) => forFresher(s.r)).sort((a, b) => b.n - a.n);
  const keep = Math.min(2, fresh.filter((s) => !hits.slice(0, limit - 2).includes(s)).length);
  for (const { r } of [...hits.slice(0, limit - keep), ...fresh, ...hits.slice(limit - keep), ...rest]) {
    const key = `${r.title}|${r.location}`.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(r); }
    if (out.length >= limit) break;
  }
  // shown with the fresher openings first and the experienced ones below them, each kept in its order (founder 2026-12-08)
  const shown = [...out.filter(forFresher), ...out.filter((r) => !forFresher(r))];
  return { rows: shown, matched: hits.length > 0 };
}

const specOf = (r) => (r.specialisation && !String(r.title).toLowerCase().includes(String(r.specialisation).toLowerCase()) ? ` (${r.specialisation})` : '');
const line = (r, i) => `${i + 1}. ${r.title}${specOf(r)}${r.location ? ` - ${r.location}` : ''}${r.experience ? ` - ${r.experience}` : ''}${forFresher(r) ? ' (freshers can apply)' : ''}`;

// A COMPLETED Ph.D. (founder 2026-12-17): no fresher openings; with experience too, only these two colleges' openings (never named to the candidate)
const PHD_COLLEGES = /pull?aiah|geethanjali/i;
function phdDone(a) {
  const q = String((a && a.qualification) || '');
  const state = String((a && a.phd) || '');
  if (!/ph\.?\s?d|doctorate/i.test(q)) return false;
  return /complet|awarded|\bdone\b/i.test(state) || !/pursu|ongoing|on going|\bdoing\b|course ?work|submitted|registered/i.test(`${q} ${state}`);
}
const experienced = (a) => { const t = String((a && a.teaching) || ''); return /[1-9]/.test(t) && !/fresher/i.test(t); };
/** The requirement rows (with department, experience, client) this person may be shown; rows of other departments are left as they are. */
function narrow(rows, answers) {
  if (!rows || !phdDone(answers)) return rows;
  const two = experienced(answers);
  return rows.filter((r) => r.department !== 'Education' || (!forFresher(r) && (!two || PHD_COLLEGES.test((r.client && r.client.name) || ''))));
}

/** { list: '1. …', matched, department } or null when nothing of that department is open. */
async function openJobs(text, extra = '', place = null, answers = null) {
  const dept = departmentOf(text);
  if (!dept) return null;
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false, department: { in: dept } }, orderBy: { createdAt: 'desc' }, take: 300, include: { client: { select: { name: true, location: true, state: true } } } });
  // the two colleges' openings carry no city in the ATS, so a place does not filter them out
  const doctor = dept[0] === 'Education' && phdDone(answers) && experienced(answers);
  const picked = rank(narrow(rows, answers).filter((r) => !place || doctor || inPlace(whereOf(r), place)).map((r) => ({ title: r.title, specialisation: r.specialisation, qualifications: r.qualifications || r.education, location: whereOf(r), experience: r.experience || null })), wordsOf(`${text} ${extra}`));
  if (!picked.rows.length) return null;
  return { list: picked.rows.map(line).join('\n'), places: picked.rows.map((r) => r.location).filter(Boolean), matched: picked.matched, department: dept[0] };
}

// "I am looking for HR recruiter position" (founder 2026-12-05: the teaching list came back, twice). TeamLink's own HR hiring is marked internal in the ATS, so internal rows count here.
const ASKS_HR = /\b(hr|human resources?|talent acquisition)\b[^.?]{0,20}\b(recruit\w*|executive|position|post|job|role|openings?|vacanc\w*)|\brecruiter\s+(position|post|job|role|openings?|vacanc\w*)/i;
const HR_TITLE = /\bhr\b|human resource|recruit|talent acquisition/i;
async function hrJobs() {
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES } }, orderBy: { createdAt: 'desc' }, select: { title: true, location: true, experience: true, salary: true, salaryType: true } });
  const hr = rows.filter((r) => HR_TITLE.test(r.title)).slice(0, 6);
  // the salary only as the ATS has it (founder 2026-12-07: "salary for HR recruiter?" got the list again, three times)
  const pay = hr.filter((r) => r.salary).map((r) => `${r.title}${r.location ? ` - ${r.location}` : ''}: ${r.salary}${r.salaryType ? ` (${r.salaryType})` : ''}`).join('\n');
  return hr.length ? { list: hr.map(line).join('\n'), pay } : null;
}

// "I am MD/MS OBGY" (founder 2026-12-05: CSE faculty openings came back): a medical speciality is looked up by its own words
const SPECIALITIES = [
  ['OBG / Gynaecology', 'obg|obgy|obgyn|obs(tetrics)?\\s*(and|&)\\s*gyn\\w*|gyn(a)?ec\\w*'], ['General Medicine', 'general medicine|general physician'], ['General Surgery', 'general surg\\w*'],
  ['Paediatrics', 'pa?ediatric\\w*'], ['Orthopaedics', 'ortho(pa?edic\\w*)?'], ['Anaesthesia', 'ana?esth\\w*'], ['Radiology', 'radiolog\\w*|radio ?diagnosis'], ['Dermatology', 'dermatolog\\w*|dvl'],
  ['Psychiatry', 'psychiatr\\w*'], ['Ophthalmology', 'ophthalm\\w*'], ['ENT', 'ent|oto(rhino)?laryng\\w*'], ['Anatomy', 'anatomy'], ['Physiology', 'physiology'], ['Biochemistry', 'bio ?chemistry'],
  ['Pathology', 'pathology'], ['Microbiology', 'micro ?biology'], ['Pharmacology', 'pharmacology'], ['Community Medicine', 'community medicine|spm|psm'], ['Forensic Medicine', 'forensic'],
  ['Cardiology', 'cardiolog\\w*'], ['Neurology', 'neurolog\\w*'], ['Nephrology', 'nephrolog\\w*'], ['Urology', 'urolog\\w*'], ['Pulmonology', 'pulmonolog\\w*'], ['Gastroenterology', 'gastro\\w*'],
].map(([name, words]) => ({ name, re: new RegExp('\\b(' + words + ')\\b', 'i') }));
const specialityOf = (text) => SPECIALITIES.find((s) => s.re.test(String(text || ''))) || null;
async function specJobs(spec, text = '') {
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false, department: { in: ['Medical', 'Non IT Medical'] } }, orderBy: { createdAt: 'desc' }, select: { title: true, specialisation: true, location: true, experience: true } });
  const seen = new Set();
  const hits = rows.filter((r) => spec.re.test(r.title + ' ' + (r.specialisation || '')) && (/nurs/i.test(text) || !/nurs/i.test(r.title)) && !seen.has(line(r, 0).toLowerCase()) && seen.add(line(r, 0).toLowerCase())).slice(0, 6);
  return hits.length ? { list: hits.map(line).join('\n') } : null;
}

// the role they named ("looking for Data Analyst position", "vacancy for school"), so we can say honestly when it is not open
function roleAsked(text) {
  const t = String(text || '');
  const m = t.match(/\blooking for (?:an? |the )?([a-z][a-z .&/-]{2,30}?)\s+(?:position|post|role|job|opening|vacancy)\b/i)
    || t.match(/\b(?:vacanc\w*|openings?|posts?|positions?)\s+(?:for|in|as)\s+(?:an? |the )?([a-z][a-z .&/-]{2,30}?)\s*[?.!]*$/i);
  const role = m ? m[1].trim() : null;
  // "openings in Hyderabad" is a place, "job in detail" is no role
  return role && !/^(details?|you|me|this|that|it|now|today)$/i.test(role) && !placeOf(role) ? role : null;
}
const SAME = { school: 'teacher school', schools: 'teacher school', teaching: 'teacher professor faculty', software: 'software it' };
const covers = (list, role) => String(SAME[role.toLowerCase()] || role).toLowerCase().split(/[\s/&-]+/).some((w) => w.length > 2 && String(list).toLowerCase().includes(w));

const ASKS_OPENINGS = /\b(openings?|vacanc\w*|requirements?|recruitments?|hiring|any jobs?|jobs? in|which jobs?|jobs? (available|unnaya|emaina|open)|available (jobs?|positions?|posts?))\b/i;
// the ATS row behind a line we listed ("Assistant professor - Khammam - 0-2 yrs"): the same text, read again
async function jobOf(text) {
  const prisma = require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const rows = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false }, orderBy: { createdAt: 'desc' }, take: 600, include: { client: { select: { location: true, state: true } } } });
  const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const want = norm(text);
  return rows.find((r) => norm(line({ ...r, location: whereOf(r), experience: r.experience || null }, 0).replace(/^1\. /, '')) === want) || null;
}

module.exports = { narrow, phdDone, jobOf, STATE_CITIES: STATES, nearbyOf, placeOf, inPlace, departmentOf, wordsOf, rank, openJobs, ASKS_OPENINGS, ASKS_HR, hrJobs, specialityOf, specJobs, roleAsked, covers };

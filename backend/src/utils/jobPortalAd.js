// ---------------------------------------------------------------------------
// A REQUIREMENT AS A NEAT JOB DESCRIPTION ON THE JOB PORTAL (founder 2026-12-10: "ats lo vunna reqs anni, job portal lo neat ga, job description
// format lo, post ayyelaaga cheyyu").
//
// A requirement keeps everything the client said in one block of text ("Qualification: MD / Package: / Experience-0-15 Years ..."), often with the
// team's own notes under it. The portal used to print that block as it was: "Location not specified", "Responsibilities: Not specified", the sheet's
// row number, and on some jobs the client's phone number and the call history. This file reads that text and gives the portal:
//   desc               About the role / Job details / How to apply   (plain text: the portal keeps the line breaks)
//   responsibilities   the client's own; when there are none, the usual duties of that kind of job
//   requirements       qualification, experience, languages and the client's other conditions
//   skills, location, exp, pay, education
// PURE (no database). Nothing is saved on the requirement; the ATS pages are not changed.
//
// NEVER PUBLIC: the client's name, phone numbers, mail ids, contact people, remarks, agreement and call history, where the row came from; and (the
// house rule, utils/jobText.js) age limits and male / female.
// ---------------------------------------------------------------------------
const W = require('./jobPostWriter');

const clean = (v) => String(v == null ? '' : v).replace(/\r/g, '').replace(/[⁠​ ]/g, ' ').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const uniq = (a) => { const seen = new Set(); return a.filter((x) => { const k = x.toLowerCase().replace(/[^a-z0-9]/g, ''); if (!k || seen.has(k)) return false; seen.add(k); return true; }); };

// ---- what is never public ----------------------------------------------------
const PRIVATE_LABEL = /^(?:remarks?|status(?: history)?|follow[- ]?ups?(?: history)?|agreement|contact (?:person|number|no|details?)|phone|mobile|mail(?: id)?|e-?mail(?: id)?|client|college(?: name)?|hospital(?: name)?|company(?: name)?|bed capacity|interview pattern.*|note to team|recruiter|bde|tl|location link|requirement as recorded|speciali[sz]ation column note)\s*(?:[:\-–—]|$)/i;
const PRIVATE_LINE = /^(?:requirements: |trained graduate teacher$|\(or\)$)|\bfrom the .{0,60}\bsheet\b|\bcreated (?:from|for|by) the\b|\b(?:local|joinings) import\b|\binterview (?:tracker|sheets?)\b|^profiles are eligible|^starting salary for candidates|\b(?:first|1st) round\b|\b(?:vasu|sir|madam|mam|ma'am)\b|\bnew requirement\b|\bshare (?:only|to client)\b|\bi (?:will|have)\b|\bconvex\b|\bcvs?\b|\bthe requirement is open\b|^(?:stopped|running|hold|on hold)$|\bnot specified in the jd\b|college (?:interview|new)|\blords college\b|^leadership experience\s*:?\s*n\/?a$/i;
const PHONE = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/;
const MAIL = /[\w.+-]+@[\w-]+\.[\w.]+|mailto:/i;
const GENDER_ONLY = /^(?:preferably\s+|only\s+)?\(?(?:preferable\s+)?(?:fe)?males?\s*(?:\/|or|and|&)?\s*(?:fe)?(?:males?)?\s*(?:only|candidates?(?: only| preferred)?|prefer(?:able|red)?|perferable)?\)?\.?$/i;
const AGE = /\bage\b|\b(?:below|under)\s*:?\s*\d{2}\b(?!\s*(?:k|l))|\b\d{2}\s*years? below\b/i;
const GENDER = /\b(?:fe)?males?\b|\bladies\b|\bmarried\b|\bunmarried\b|\bfor single\b/i;

// ---- the labels clients write -------------------------------------------------
const LABELS = [
  ['skip', /^(?:age(?: ?limit)?|agelimit|(?:prefer+ed |prefered )?gender|below)$/],
  ['qual', /^(?:qualifications?|eligibility|education)$/],
  ['exp', /^(?:(?:work(?:ing)? |professional |senior |junior |leadership |industry )?(?:experience|expereince|expeexperience|exp)|no\.? ?of years experience|work experience requirements?)$/],
  ['pay', /^(?:salary|salry|salay|salary (?:range|budget|expected|\/ package)|salary for (?:a )?(?:freshers?|experienced?|masters.*)|freshers? salary|experience salary|experienced candidates|ctc|package|pay|starting salary.*)$/],
  ['hours', /^(?:work(?:ing)? ?(?:hours?|hrs?|timings?)|shift timings?|timings?|day shift|employment(?: type)?)$/],
  ['lang', /^(?:languages?|langauges?)(?: (?:required|known|prefer(?:red)?))?$/],
  ['loc', /^(?:work |job )?locations?$/],
  ['from', /^(?:local candidates?(?:\s*(?:\/|or)\s*all over india)?|location preference|candidates?)$/],
  ['stay', /^(?:accommodation|acommodation|accomodation)$/],
  ['join', /^(?:joining|notice period)$/],
  ['mode', /^interview mode$/],
  ['extra', /^(?:designation|speciali[sz]ation|department|service commitment|position(?: for)?)$/],
  ['count', /^(?:no\.? ?of (?:vacancies|positions)|number of positions|vacancies|openings|open positions|requirement)$/],
];
const labelOf = (t) => { const k = t.toLowerCase().replace(/\s+/g, ' ').trim(); const hit = LABELS.find(([, re]) => re.test(k)); return hit ? hit[0] : null; };
const RESP_HEAD = /^(?:essential )?(?:job )?(?:(?:key|main|essential|marketing strategy) )?(?:duties(?: and responsibilities)?|responsibilit(?:y|ies)|responsiblities|roles? (?:and|&) responsibilities)\s*:?\s*$/i;
const REQ_HEAD = /^(?:capabilities|skills|(?:key|required|must[- ]have) skills|physical requirements?|candidate requirements?|note)\s*[:;]?\s*$/i;
const BENEFIT_HEAD = /^(?:benefits?(?: of \w+)?|perks)\s*:?\s*$/i;
const PLAIN_HEAD = /^(?:package(?: and full details)?|requirements?(?: ?\/ ?positions?)?|positions?|post(?:ion)?|job description|job details|details)\s*:?-?\s*$/i;

const MONEY = /\b\d{5,6}\b|(?:₹|\brs\.?\s*)\s*\d|\d[\d,.]*\s*(?:k|l|lakhs?|lacs?|lpm|lpa|pm|\/-|per month|p\.?m\.?)\b|\d{2,3},?\d{3}\s*(?:\/-|-|to|–)|\bnmc\b|\bnegotiable\b/i;
const LANG_WORD = /\b(telugu|hindi|english|tamil|malayalam|malayam|kannada|kanada|marathi|bengali|odia)\b/i;
const DEGREE = /\b(?:mbbs|m\.?d|m\.?s|dnb|drnb|dm|mch|m\.?tech|b\.?tech|ph\.?d|m\.?sc|b\.?sc|mca|mba|m\.?e|b\.?e|gnm|anm|b\.?ed|m\.?a|iti|diploma|m\.?pharm\w*|b\.?pharm\w*|pharm\.?d|degree|graduat\w*|any pg|net\/set|mds|bams|bba)\b/i;

// ---- tidy the words -------------------------------------------------------------
const FIX = [
  [/\bacc?omm?odation\b|\baccommdoation\b/gi, 'accommodation'], [/\bexpereince\b/gi, 'experience'], [/\bmimimum\b/gi, 'minimum'], [/\bfrehser\b|\bfeshers?\b/gi, 'fresher'],
  [/\bjoinners?\b/gi, 'joiners'], [/\bkanada\b/gi, 'Kannada'], [/\bmalayam\b/gi, 'Malayalam'], [/\bmandotory\b/gi, 'mandatory'], [/\bsenor residen\w+/gi, 'Senior Resident'], [/\basst\.?\s*prof(?:essor)?\b/gi, 'Assistant Professor'],
  [/\bassistant\s+prof(?:essor)?\b/gi, 'Assistant Professor'], [/\bassociate\s+prof(?:essor)?\b/gi, 'Associate Professor'], [/\btrama\b/gi, 'trauma'], [/\bchennail\b/gi, 'Chennai'], [/\bbanglore\b/gi, 'Bangalore'], [/\ball\s*over\s*india(?:\s+india)?\b/gi, 'All over India'],
  [/(\d)\s*lpm\b/gi, '$1 lakh per month'], [/\blpm\b/gi, 'lakh per month'], [/(\d)\s*lpa\b/gi, '$1 LPA'], [/(\d)\s*(?:yrs?|years?)\b/gi, '$1 years'], [/\b1 years\b/g, '1 year'], [/((?:-|to|–)\s*)1 year\b/g, '$11 year'], [/\byrs?\b/gi, 'years'], [/(\d)-\s+(\d)/g, '$1-$2'], [/(\d)\s*p\.?m\b\.?/gi, (m, d, at, all) => (/^\d{1,2}(?::\d\d)?\s*pm/i.test(all.slice(Math.max(0, all.slice(0, at + 1).search(/\S*$/)))) ? m : `${d} per month`)], [/\+cuts\b/gi, ' + incentives'], [/plus procedure cuts/gi, 'plus incentives'], [/\bis mandatory\b/gi, 'is mandatory'], [/^food and accommodation is provided$/i, 'Food and accommodation provided'], [/^(furnished )?accommodation (?:is|will be|can be) provided$/i, (m, a) => `${a ? 'Furnished accommodation' : 'Accommodation'} provided`], [/^no accommodation provided$/i, 'Accommodation not provided'], [/^accommodation is not provided$/i, 'Accommodation not provided'], [/andhrapradesh|andhra pradesh/gi, 'Andhra Pradesh'], [/^mandatory (telugu|tamil|hindi|english)$/i, '$1 is a must'], [/^(\w+) (?:must|language is mandatory)$/i, '$1 is a must'], [/english - \d+$/i, 'English'], [/industry stand\b/gi, 'industry standards'], [/\bcse\b/gi, 'CSE'], [/\bece\b/gi, 'ECE'], [/\bphd\b/gi, 'PhD'], [/\bm\.?tech\b/gi, 'M.Tech'], [/\bb\.?tech\b/gi, 'B.Tech'], [/\bmsc\b/gi, 'M.Sc'], [/\bbsc\b/gi, 'B.Sc'], [/\bhrs\b/gi, 'hours'], [/\bexplaing\b/gi, 'explaining'], [/\baccadamics\b/gi, 'academics'], [/\batlest\b/gi, 'at least'], [/\bnoms\b/gi, 'norms'], [/\bacheive\b/gi, 'achieve'], [/\bco-?rdinat/gi, 'coordinat'],
  [/\bpharmcology\b/gi, 'Pharmacology'], [/\banesthia\b/gi, 'Anaesthesia'], [/\bcardilogy\b/gi, 'Cardiology'], [/\blaproscopic\b/gi, 'Laparoscopic'], [/\boperaters?\b/gi, (m) => (/s$/i.test(m) ? 'Operators' : 'Operator')], [/\bfurnished accommodation\b/gi, 'furnished accommodation'],
];
function tidy(s) {
  let t = clean(s).replace(/[*"“”_]+/g, ' ').replace(/->|•|·/g, ' ').replace(/\s+/g, ' ').trim();
  FIX.forEach(([re, to]) => { t = t.replace(re, to); });
  t = t.replace(/\(\s*\)/g, '').replace(/\s+([,.;:)])/g, '$1').replace(/^[\s\-–—:;,.)]+/, '').replace(/[\s\-–—:;,/]+$/, '').replace(/\s*[-–—:]\s*[-–—:]+\s*/g, ': ').trim();
  if ((t.match(/\(/g) || []).length !== (t.match(/\)/g) || []).length) t = t.replace(/\(/g, ' - ').replace(/\)/g, '').replace(/\s+/g, ' ').replace(/ - - /g, ' - ');
  return cap(t.trim());
}

// "NILE LIMITED" is written in the client's own location line; any client name goes out
function scrubber(client) {
  const base = client ? [client.name, client.legalName].map(clean).filter((n) => n.length >= 4) : [];
  const names = uniq([...base, ...base.map((n) => n.split(/[,(]/)[0].trim()).filter((n) => n.length >= 8)]).sort((a, b) => b.length - a.length);
  return (t) => names.reduce((out, n) => out.replace(new RegExp(`${escRe(n).replace(/\s+/g, '\\s+')}(?:\\s*\\([^)]*\\))?`, 'gi'), 'our client'), t);
}

// the lines that may be read, with the team's notes taken out
function publicLines(text, client) {
  const scrub = scrubber(client);
  const out = [];
  let hidden = false;
  clean(text).split(/\n?-{2,}\s*Earlier posting merged in/i)[0].split('\n').forEach((raw) => {
    const bare = raw.replace(/[*"“”_]/g, ' ').replace(/^[\s\-–—•·>]+/, '').replace(/⁠/g, '').trim();
    if (!bare) { if (hidden !== 'all') hidden = false; return; }
    if (/^status history/i.test(bare)) { hidden = 'all'; return; }
    if (hidden === 'all' && !/^from the /i.test(bare)) return;
    if (PRIVATE_LABEL.test(bare)) { hidden = /[:\-–—]\s*$/.test(bare) || !/[:\-–—]/.test(bare) ? true : 'next'; return; }
    const lab = /^([A-Za-z][A-Za-z ./]{1,40}?)\s*[:–—-]/.exec(bare);
    if (hidden === 'next' && /^\s+\S/.test(raw) && !lab && bare.length < 60 && !/^\d/.test(bare)) { hidden = false; return; }
    if (hidden === true && !(lab && labelOf(lab[1])) && !RESP_HEAD.test(bare)) return;
    hidden = false;
    if (PRIVATE_LINE.test(bare) || PHONE.test(bare) || MAIL.test(bare)) return;
    // a date, "negotiating on WhatsApp" ... (utils/jobPostWriter.js), but not the customer "follow-ups" of a sales job
    if (W.isInternalLine(bare) && !MONEY.test(bare) && !/customer|regulatory|prospect/i.test(bare)) return;
    out.push({ text: scrub(bare), bullet: /^\s*(?:[-•*·]|\d+[.)\s])/.test(raw), indent: /^\s{6,}/.test(raw) });
  });
  return out;
}

// ---- the parser -------------------------------------------------------------------
const STATE_HEAD = { tn: 'Tamil Nadu', ap: 'Andhra Pradesh', tg: 'Telangana', ts: 'Telangana', ka: 'Karnataka', kl: 'Kerala', kerala: 'Kerala', karnataka: 'Karnataka', 'tamil nadu': 'Tamil Nadu', telangana: 'Telangana' };
function parse(text, client) {
  const f = { qual: [], exp: [], pay: [], hours: [], lang: [], loc: [], from: [], stay: [], join: [], mode: [], extra: [], count: [], resp: [], req: [], benefits: [], places: [] };
  let section = '';
  let state = '';
  let last = '';
  const free = (t, bullet) => {
    if (!t || t.length < 2) return;
    if (GENDER_ONLY.test(t) || AGE.test(t)) { if (!/experience|salary/i.test(t)) return; }
    if (/\besi\b|\bpf\b/i.test(t)) { f.benefits.push(t.replace(/^note\s*:?\s*/i, '').replace(/^our client\s*provides\s*/i, '')); return; }
    if (/requirements?\s*[-–:]\s*\d+$/i.test(t)) return;
    if (/^depends upon experience|salary will be decided|salary is not a constraint|decided and interview/i.test(t)) { f.pay.push(/constraint/i.test(t) ? 'No limit for the right person' : 'Depends on experience and interview'); return; }
    if (section === 'resp') { f.resp.push(t); return; }
    if (section === 'benefits') { f.benefits.push(t); return; }
    if (section === 'req') { f.req.push(t.replace(/^note\s*:?\s*/i, '').replace(/^\d{1,2}[.)]?\s+(?=[A-Z])/, '')); return; }
    if (/^(?:immediate joiners?|require immediate|immediate)/i.test(t)) { f.join.push('Immediate joiners preferred'); return; }
    if (/^no local and no languages$/i.test(t)) { f.from.push('Candidates from any place can apply'); return; }
    if (/accommodation|food|\besi\b|\bpf\b|\brent\b/i.test(t)) { f.stay.push(t); return; }
    if (/\baround\b|all over india|local candidates?|outside candidates|candidates only|belongs to/i.test(t)) { f.from.push(t); return; }
    if (/rotational|shifts?\b|\bhours\b|full ?time|days a week|monday|night duty|\b\d{1,2}(?::\d\d)?\s*(?:am|pm)\b/i.test(t) && !/experience/i.test(t)) { f.hours.push(t.replace(/^working hours?\s*:?\s*/i, '')); return; }
    if (LANG_WORD.test(t) && t.length < 60) { f.lang.push(t); return; }
    if (MONEY.test(t) && !/experience in|years? experience/i.test(t)) { f.pay.push(t); return; }
    if (/\b\d+\s*(?:\+|to|-)?\s*\d*\s*years?\b/i.test(t) && t.length < 40) { f.exp.push(t); return; }
    f.req.push(t);
  };
  publicLines(text, client).forEach(({ text: raw, bullet, indent }) => {
    const st = STATE_HEAD[raw.toLowerCase().replace(/[^a-z ]/g, '').trim()];
    if (st) { section = 'places'; state = st; f.places.push({ state: st, towns: [] }); return; }
    if (section === 'places' && /^[A-Za-z .]{3,30}$/.test(raw) && raw.split(/\s+/).length <= 3) { f.places[f.places.length - 1].towns.push(cap(raw.trim())); return; }
    if (RESP_HEAD.test(raw)) { section = 'resp'; return; }
    if (BENEFIT_HEAD.test(raw)) { section = 'benefits'; return; }
    if (REQ_HEAD.test(raw)) { section = 'req'; return; }
    if (PLAIN_HEAD.test(raw)) { section = ''; last = ''; return; }
    const rh = /^(?:essential |key )?(?:duties(?: and responsibilities)?|responsibilities)\s*:\s*(\S.*)$/i.exec(raw);
    if (rh) { section = 'resp'; f.resp.push(tidy(rh[1])); return; }
    const strip = raw.replace(/^\(?\d{1,2}[.)]\s*/, '').replace(/^\d{1,2}\s{2,}/, '').replace(/^⁠/, '').trim();
    const m = /^([A-Za-z][A-Za-z ./&]{1,45}?)\s*[:–—-]+\s*(.*)$/.exec(strip) || /^(salary|experience|age|location)\s+(.*\d.*)$/i.exec(strip);
    const key = m ? labelOf(m[1]) : null;
    if (key) {
      last = key;
      if (section === 'places') section = '';
      if (key === 'skip') return;
      let v = tidy(m[2]);
      if (!v) return;
      const inner = /^(experience|salary|qualification)\s*[:–-]+\s*(.+)$/i.exec(v); // "Package: Experience: 1-3 Years"
      if (inner && labelOf(inner[1]) !== key) { f[labelOf(inner[1])].push(tidy(inner[2])); return; }
      if (key === 'exp' && /^freshers? ?\/ ?experienced?$/i.test(v)) { f.exp.push('Freshers and experienced'); return; }
      if (key === 'exp' && /^based (?:up)?on/i.test(v)) { f.pay.push(`Experienced: ${v}`); return; }
      if (key === 'qual' && /salary/i.test(v)) { const q = v.split(/\W*salary/i); f.qual.push(tidy(q[0])); f.pay.push(`${tidy(q[0])}: ${tidy(q.slice(1).join(' '))}`); return; }
      if (key === 'exp' && MONEY.test(v)) { f.pay.push(`Experienced: ${v}`); return; }
      section = '';
      // one line that says two things: "Salary Range: 2-3 L per month Working Hrs : 8 Hours"
      const two = /^(.*?\S)\s+((?:working\s+hours|working hrs|languages?|location)\s*[:–-].*)$/i.exec(v);
      if (two) { v = tidy(two[1]); const m2 = /^([A-Za-z ]+?)\s*[:–-]+\s*(.*)$/.exec(two[2]); const k2 = m2 && labelOf(m2[1]); if (k2 && f[k2]) f[k2].push(tidy(m2[2])); }
      if (key === 'from' && /candidates?/i.test(m[1]) && (GENDER.test(v) || AGE.test(v))) return;
      if (key === 'from' && /^not mandatory$/i.test(v)) { f.from.push('Candidates from any place can apply'); return; }
      if (key === 'from' && /^location preference$/i.test(m[1].trim())) { f.from.push(v); return; }
      if (key === 'lang' && /^(?:not specified|no specific)/i.test(v)) return;
      if (key === 'stay') { f.stay.push(/^(?:not |no)/i.test(v) ? 'Accommodation not provided' : /^provided/i.test(v) ? 'Accommodation provided' : `Accommodation: ${v}`); return; }
      if (key === 'count') { f.count.push(v); return; }
      if (key === 'extra') { f.extra.push(`${cap(m[1].trim().toLowerCase())}: ${v}`); return; }
      if (key === 'pay' && !MONEY.test(v) && !/\d|interview|experience|performance|industry|negotiable|constraint|norms|open/i.test(v)) return;
      if (key === 'pay' && /for|fresher|experienced/i.test(m[1])) { f.pay.push(`${cap(m[1].trim())}: ${v}`); return; }
      f[key].push(v);
      return;
    }
    const t = tidy(strip);
    // "                 Associate: 40-45k" under Salary; "(based on experience)" under it
    if (last === 'pay' && !section && (MONEY.test(t) || /^\(?based on|performance/i.test(t)) && t.length < 80 && !/accommodation/i.test(t)) { f.pay.push(t); return; }
    if (last === 'loc' && !section && indent === false && /^[A-Z][a-z]+\s*$/.test(t)) { f.loc.push(t); return; }
    if (last === 'loc' && !f.loc.length && t.length < 90) { f.loc.push(t); return; }
    if (last === 'hours' && !section && /\d\s*(?:am|pm)/i.test(t)) { f.hours.push(t); return; }
    if (bullet && section === '' && f.resp.length && !MONEY.test(t)) { f.resp.push(t); return; }
    last = last === 'pay' && !MONEY.test(t) ? '' : last;
    free(t, bullet);
  });
  Object.keys(f).forEach((k) => { if (k !== 'places') f[k] = uniq(f[k].map((x) => tidy(x)).filter(Boolean)); });
  return f;
}

// Several posts in one requirement, each with its own experience and salary ("English / Experience-3-8 Years / Salary-35000"): one line for each
function openPosts(lines) {
  const posts = [];
  let name = []; let exp = ''; let qual = '';
  lines.forEach(({ text }) => {
    const t = tidy(text);
    let m = /^(.*?)[\s-]*(?:experience|eligibility)\s*[-–:]\s*(.*\d.*years?.*)$/i.exec(t);
    if (m) { if (m[1] && !/experienced?$/i.test(m[1])) name.push(m[1]); exp = m[2]; return; }
    m = /^qualification\s*[-–:]+\s*(.+)$/i.exec(t);
    if (m) { qual = m[1]; name = []; exp = ''; return; }
    m = /^salary\s*[-–:]\s*(.*\d.*)$/i.exec(t);
    if (m) { if (exp && name.length) posts.push([tidy(name.join(' ')), qual, exp, `₹${m[1].replace(/\s*salary$/i, '').replace(/^\d{5,6}$/, (n) => Number(n).toLocaleString('en-IN'))}`].filter(Boolean).join(' – ')); name = []; exp = ''; qual = ''; return; }
    if (/^interview mode|^location/i.test(t)) return;
    if (/curriculum based/i.test(t)) { qual = t.replace(/\s*experience$/i, '').replace(/-cbse/i, ' (CBSE'); if (/\(/.test(qual)) qual += ')'; name = []; return; }
    if (t.length <= 30 && /^[A-Z]/.test(t)) name.push(t);
  });
  const u = uniq(posts);
  return u.length >= 3 ? u : [];
}

// ---- what kind of job -----------------------------------------------------------------
// the usual duties of each kind of job: used ONLY when the client gave none
const KINDS = [
  ['doctor-teacher', (t, d) => /medical/i.test(d) && /professor|tutor|demonstrator/i.test(t), {
    qual: 'MD / MS / DNB in the subject, as per NMC norms', who: 'a medical college', skills: ['Clinical teaching', 'Patient care', 'Academic work'],
    duties: ['Teach UG and PG students: theory, practical and bedside classes', 'Take part in OPD, ward and department work', 'Guide students in seminars, case discussions and research', 'Conduct examinations and keep academic records', 'Support the department in inspections and quality work'] }],
  ['resident', (t, d) => /medical/i.test(d) && /resident/i.test(t), {
    qual: 'MD / MS / DNB in the subject, as per NMC norms', who: 'a medical college hospital', skills: ['Patient care', 'Clinical teaching', 'Emergency care'],
    duties: ['Look after ward and OPD patients under the senior doctors', 'Attend emergency and on-call duty', 'Help in teaching UG students and interns', 'Keep case sheets and department records'] }],
  ['nurse', (t) => /nurs|\bicu\b|\bnicu\b|\bpicu\b/i.test(t) && !/anaesth|doctor|pharm|technician|marketing|management/i.test(t), {
    qual: 'GNM / B.Sc Nursing with valid registration', who: 'a hospital', skills: ['Patient care', 'Vital signs', 'Medication'],
    duties: ['Give day-to-day nursing care to patients', 'Check vital signs and give medicines as the doctor orders', 'Help doctors during rounds and procedures', 'Keep nursing notes and patient records', 'Follow infection control and patient safety rules'] }],
  ['pharmacist', (t) => /pharmacist|pharmacy- ?incharge|pharmacy incharge/i.test(t), {
    who: 'a hospital', skills: ['Dispensing', 'Stock handling', 'Billing'],
    duties: ['Dispense medicines against the prescription and explain them to patients', 'Keep stock, indents and expiry checks up to date', 'Do billing and daily records', 'Follow the drug licence and pharmacy rules'] }],
  ['technician', (t, d) => /medical/i.test(d) && /technician|radio imaging|2d echo/i.test(t), {
    who: 'a hospital', skills: ['Equipment handling', 'Patient care', 'Reporting'],
    duties: ['Do the tests and procedures the doctor asks for', 'Prepare patients and explain the test to them', 'Keep the equipment clean, safe and working', 'Keep test records and reports'] }],
  ['sales', (t) => /sales|marketing|business development|product manager|\bbde\b/i.test(t), {
    who: 'our client', skills: ['Sales', 'Customer handling', 'Communication'],
    duties: ['Meet customers, find new business and follow up on enquiries', 'Keep good relations with existing customers', 'Reach the monthly sales targets', 'Send daily visit and sales reports'] }],
  ['doctor', (t, d) => /medical/i.test(d) && !/management|manager|executive|\bhr\b|super?intendent/i.test(t), {
    qual: 'MBBS with PG in the speciality and valid registration', who: 'a hospital', skills: ['Diagnosis', 'Patient care'],
    duties: ['See OPD and ward patients, diagnose and treat', 'Do the procedures of the speciality', 'Attend emergency and on-call cases', 'Explain the treatment to patients and families', 'Keep medical records'] }],
  ['faculty', (t, d) => /education/i.test(d) || /professor|faculty|lecturer|teacher|principal/i.test(t), {
    qual: 'PG degree or PhD in the subject, as per the norms', who: 'a college', skills: ['Teaching', 'Subject knowledge', 'Communication'],
    duties: ['Take theory and practical classes for the subject', 'Prepare lesson plans, notes and question papers', 'Guide students in projects and mentor them', 'Conduct examinations and evaluate papers', 'Help in department, accreditation and admission work'] }],
  ['machine', (t) => /cnc|operator|machine|milling|turning/i.test(t), {
    who: 'a manufacturing company', skills: ['Machine operation', 'Quality check', 'Safety'],
    duties: ['Set and run the machine as per the drawing or job card', 'Check the quality of the parts made', 'Do the daily cleaning and basic maintenance of the machine', 'Keep production records and follow safety rules'] }],
  ['production', (t, d) => /manufact/i.test(d) || /production|chemical plant/i.test(t), {
    who: 'a manufacturing company', skills: ['Production', 'Quality', 'Safety'],
    duties: ['Run the day-to-day work of the section as per the standard procedures', 'Keep quality, safety and production records', 'Work with the maintenance, quality and stores teams', 'Report to the shift or section in-charge'] }],
];
const kindOf = (title, dep) => (KINDS.find(([, test]) => test(title || '', dep || '')) || [null, null, null])[2];

// ---- the pieces -------------------------------------------------------------------------
// "1-117, Pedda Shapur (V), Shamshabad, Rangareddy Dist.-509325" -> "Shamshabad, Rangareddy Dist"
function placeOf(v) {
  let t = tidy(String(v || '').replace(/our client/gi, '')).replace(/^location\s*:?\s*/i, '').replace(/[\s,-]*\d{6}\b/g, '').replace(/,\s*india$/i, '');
  t = t.replace(/\([^)]*\)/g, ' ').replace(/\bdist(?:rict)?\.?$/i, 'District').replace(/\s+/g, ' ').trim();
  const parts = t.split(',').map((x) => x.trim()).filter((x) => x && !/\d|unit|road|\brd\b|enclave|layout|campus|building|near\b|national highway|plot/i.test(x));
  const use = parts.length > 3 ? parts.slice(-3) : parts;
  return cap(uniq(use.length ? use : [t]).join(', ').replace(/[.\s]+$/, '')).slice(0, 110);
}
// the pay that belongs to the job's own title, when the text gives the pay of three ranks
const RANKS = [['Assistant Professor', /assistant|^for ap\b/i], ['Associate Professor', /associate/i], ['Senior Resident', /senior resident|^for sr\b/i], ['Professor', /^(?!.*(?:assistant|associate)).*\bprof/i]];
function payOf(list, title) {
  const rank = RANKS.find(([, re]) => re.test(title));
  const tagged = list.map((x) => ({ x, r: RANKS.find(([, re]) => re.test(x)) }));
  if (rank && tagged.some((p) => p.r)) {
    const own = tagged.filter((p) => !p.r || p.r[0] === rank[0]).map((p) => (p.r ? p.x.replace(/^.*?(?:professor|\bprof\b|resident|^for (?:ap|sr)\b)\s*(?:\([^)]*\))?\s*[-–:]*\s*/i, '').replace(/^sal(?:ary)?\b\s*[:-]?\s*/i, '') : p.x)).map((x) => cap(x.trim())).filter((x) => x && !/^upto$/i.test(x));
    if (own.length) return own;
  }
  return list;
}
function payChip(list) {
  const x = list.find((p) => /\d/.test(p));
  if (!x) return list.some((p) => /negotiable|open/i.test(p)) ? 'Negotiable' : list.some((p) => /nmc/i.test(p)) ? 'As per NMC norms' : list.some((p) => /experience|interview|discuss/i.test(p)) ? 'As per experience and interview' : '';
  const x2 = x.replace(/\s*\(?(?:based|depends?|depending) (?:up)?on\b.*$/i, '').replace(/\brs\.?\s*₹/gi, '₹').replace(/\brs\.?\s*(?=\d)/gi, '₹').replace(/\s*\+.*$/, (m, at, all) => (all.length > 48 && /incentive/i.test(m) ? ' + incentives' : m)).replace(/ and 25K for more.*/i, '+').trim();
  const c = x2.replace(/^sl?al?a?ry\s*:\s*/i, '').replace(/^\d{5,6}$/, (n) => `₹${Number(n).toLocaleString('en-IN')}`).replace(/^(?:salary )?(?:for )?freshers?(?: salary)?\s*[:-]\s*/i, 'Fresher: ');
  return c.length <= 48 ? c : '';
}
function expChip(list, text) {
  const x = list.map((p) => p.replace(/\s*\bexperience\b\s*/gi, ' ').trim()).find((p) => /\d|fresher/i.test(p) && p.length <= 30);
  if (x) return cap(x);
  const m = list.map((p) => p.match(/^0?(\d{1,2})\s*(?:-|–|to)\s*0?(\d{1,2})\s*years?\b/i)).find(Boolean);
  if (m) return `${m[1]}-${m[2]} years`;
  if (/as per nmc/i.test(text)) return 'As per NMC norms';
  if (/freshers?\s*(?:&|and|\/|to)\s*experience/i.test(text)) return 'Freshers and experienced';
  return '';
}
// the form's own salary: "₹30000L - ₹40000L" was typed in rupees a month
function formSalary(v) {
  const s = clean(v);
  if (!s || s === '—') return '';
  const big = /^₹?\s*(\d{4,6})L?\s*[-–]\s*₹?\s*(\d{4,6})L?$/.exec(s);
  if (big) return `₹${Number(big[1]).toLocaleString('en-IN')} - ₹${Number(big[2]).toLocaleString('en-IN')} per month`;
  return W.formatSalary(s);
}
// "Faculty requirement" -> "Faculty – CSE" when the text names the subjects
function adTitle(title, text) {
  const t = tidy(title).replace(/\s+[—–]\s+/g, ' – ');
  if (!/^faculty requirement$/i.test(t)) return t;
  const subj = [['CSE', /\bcse\b|computer science|cloud computing/i], ['ECE', /\bece\b/i], ['MBA', /\bmba\b/i], ['Mathematics', /\bmaths?\b|mathematics/i], ['English', /(?:^|\n)\s*\W*english\b/i], ['Pharmacy', /pharm/i], ['Fire & Safety', /fire (?:engineering|protection)/i], ['School Teachers', /\btgt\b|\bprt\b|b\.ed/i]].filter(([, re]) => re.test(text)).map(([n]) => n);
  const pick = subj.includes('School Teachers') ? ['School Teachers'] : subj.slice(0, 3);
  return pick.length ? `Faculty – ${pick.join(', ')}` : 'Faculty – Teaching Positions';
}

// r: the requirement, with r.client when known
// a sentence the paste broke in two lines is one sentence again
const unwrap = (v) => clean(v).replace(/([^\n.:;]{45,})\n[ \t]*(?=[a-z(])/g, '$1 ');
const letters = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// "1. Professor / Qualification: .. / Salary: .." written out once for each post of one requirement
function numberedPosts(v) {
  const out = [];
  let cur = null;
  for (const raw of clean(v).split('\n')) {
    const t = raw.replace(/[*]/g, '').trim();
    const head = t.match(/^\d{1,2}\s*[.)]\s*([A-Z][^:.]{2,60})$/);
    if (head) { cur = { name: tidy(head[1]), bits: [] }; out.push(cur); continue; }
    const m = t.match(/^(number of positions|no\.? of (?:positions|posts|vacancies)|department|qualifications?|experience|salary|preferred board)\s*[:–-]\s*(.+)$/i);
    if (cur && m) { if (!/^relevant subject/i.test(m[2])) cur.bits.push(/position|posts|vacanc/i.test(m[1]) ? `${m[2].trim()} posts` : tidy(m[2])); } else if (t) cur = null;
  }
  const good = out.filter((x) => x.bits.length >= 2);
  return good.length >= 2 ? good.map((x) => [x.name, ...x.bits].join(' – ')) : [];
}

// the Responsibilities box of the form, where the team often pastes the whole document: duties one side, what is asked for the other
const DUTY_HEAD = /^(?:core|key|essential|main|job)?\s*(?:duties(?: and responsibilities)?|responsibilities|duties & responsibilities)\s*:?$/i;
const ASK_HEAD = /^(?:required |key |technical )?(?:skills?(?: (?:&|and) (?:experience|knowledge|qualifications?))?|qualifications?|requirements?|work experience(?: requirements)?|eligibility|experience)\s*:?$/i;
function splitBox(v) {
  const rows = unwrap(v).split('\n').map((x) => x.trim()).filter(Boolean);
  const bulleted = rows.filter((x) => /^[-•*]\s/.test(x)).length >= 3;
  const duties = [];
  const asks = [];
  let into = duties;
  rows.forEach((x, i) => {
    const t = x.replace(/^[-•*\d.)\s]+/, '').trim();
    if (DUTY_HEAD.test(t)) { into = duties; if (i === 1) duties.length = 0; return; }
    if (ASK_HEAD.test(t)) { into = asks; return; }
    if (bulleted && !/^[-•*]\s/.test(x) && into.length && x.length < 60) { into[into.length - 1] += ` ${x}`; return; }
    t.split(/\s*;\s*/).filter(Boolean).forEach((y) => into.push(y));
  });
  return { duties: duties.map(tidy).filter(Boolean), asks: asks.map(tidy).filter(Boolean) };
}

function adOf(r) {
  const own = unwrap(r.jobDescription);
  const all = unwrap(r.description);
  const text = own.length >= all.length ? own : (own && all.includes(own) ? all : own || all);
  const client = r.client || null;
  const f = parse(require('./hideClient').hideText(text, client), client); // eslint-disable-line global-require
  const scrub = scrubber(client);
  const pubText = publicLines(text, client).map((l) => l.text).join('\n');
  const title = scrub(adTitle(r.title, pubText)).replace(/\s*[-–]\s*\d{1,2}$/, '').replace(/Nurses?\s*[–-]\s*(?=Nurses|Nursing|School Nurse|Staff Nurse|Pharmac|Emergency Tech)/i, '');
  const kind = kindOf(`${r.title} ${title}`, r.department);

  // the requirement's own fields come first, then what the text says
  const numbered = numberedPosts(text).length ? numberedPosts(text) : numberedPosts(r.responsibilities);
  const box = numberedPosts(r.responsibilities).length ? { duties: [], asks: [] } : splitBox(r.responsibilities);
  const lines = (v) => clean(v).split(/\n|;/).map(tidy).filter(Boolean);
  const okPerson = (x) => !GENDER.test(x) && !AGE.test(x) && !PHONE.test(x) && !MAIL.test(x) && !PRIVATE_LINE.test(x);
  const edu = clean(r.education);
  let posts = openPosts(publicLines(text, client));
  if (!posts.length && numbered.length) posts = numbered;
  const listed = f.pay.filter((x) => x.split(/\s+-\s+/).length >= 3);
  if (!posts.length && listed.length >= 3) posts = listed.map((x) => x.replace(/\s*-\s*female/i, '').replace(/\s+-\s+/g, ' – '));
  if (posts.length) { f.pay = []; f.exp = []; f.qual = []; f.lang = []; f.req = f.req.filter((x) => !posts.some((p) => p.toLowerCase().includes(x.toLowerCase().replace(/\s*experience$/, ''))) && !/curriculum based/i.test(x)); }
  // a qualification the team left as "Any Degree" on import says nothing about a professor or a doctor
  const eduReal = edu && !/^any degree$/i.test(edu) ? edu : '';
  const usualQual = posts.length ? '' : kind && kind.qual && !f.req.some((x) => DEGREE.test(x)) ? kind.qual : '';
  const qualification = posts.length ? '' : f.qual.filter(okPerson).join('; ') || eduReal || usualQual || (kind && kind.qual ? '' : edu);
  const expField = clean(r.experience) ? (/yr|year/i.test(r.experience) ? r.experience.replace(/\byrs?\b/i, 'years') : `${r.experience} years`) : '';
  const experience = posts.length ? '' : expField || f.exp.filter(okPerson).join('; ');
  const pays = payOf(f.pay.filter((x) => !PRIVATE_LINE.test(x)), title);
  const places = f.places.filter((p) => p.towns.length);
  const locs = clean(r.location) ? [clean(r.location)] : uniq(f.loc.map(placeOf)).filter(Boolean);
  const location = uniq(locs.join(', ').split(',').map((x) => x.trim())).join(', ').slice(0, 115) || (places.length ? places.map((p) => p.state).join(', ') : '');
  // what the text asks for, written under its own heading after the duties
  const cut = f.resp.findIndex((x) => ASK_HEAD.test(x));
  if (cut >= 0) { f.req.push(...f.resp.slice(cut + 1)); f.resp = f.resp.slice(0, cut); }
  const resp = uniq([...box.duties.map(scrub), ...f.resp].filter(okPerson)).slice(0, 14);
  const duties = resp.length >= 3 ? resp : uniq([...resp, ...(kind ? kind.duties : [])]);
  const said = letters(`${r.responsibilities || ''} ${text}`);
  const extraQual = [...box.asks, ...(said.includes(letters(r.qualifications)) && clean(r.qualifications).length > 120 ? [] : lines(r.qualifications))].map(scrub).filter((x) => okPerson(x) && x.length > 3 && !/our client/i.test(x));
  const requirements = uniq([
    ...(posts.length ? ['Qualification and experience as listed under Open positions'] : []),
    ...(qualification ? [`Qualification: ${qualification}`] : []),
    ...(experience ? [`Experience: ${experience}`] : []),
    ...(f.lang.filter(okPerson).length ? [`Languages: ${f.lang.filter(okPerson).join('; ')}`] : []),
    ...extraQual.filter((x) => !qualification.toLowerCase().includes(x.toLowerCase())),
    ...f.req.filter(okPerson).filter((x) => x.length > 2 && !/^(?:professor|associate professor|assistant professor|consultant|postion: |positions - |.*new faculty requirement|note: we have|note: not|core responsibilities)/i.test(x)),
  ].map((x) => x.replace(/^Remarks\s+/i, '').replace(/^Unior /, 'Junior ').replace(/^(?:Candidates) (?=Experienced)/, ''))
    .filter((x) => !duties.some((d) => letters(d) === letters(x)))).slice(0, 16);
  // the specialisation after the dash of the title is the first skill
  const spec = title.split(/\s[–—-]\s/)[1];
  const given = clean(r.skills).split(',').map(tidy).filter((x) => x && x.length <= 40 && okPerson(x));
  const skills = uniq([...given, ...(clean(r.specialisation) ? [tidy(r.specialisation)] : []), ...(spec && spec.length <= 40 && !/positions|teachers|nurse/i.test(spec) ? [spec] : []), ...(given.length ? [] : (kind ? kind.skills : []))]).slice(0, 10);

  const openings = Number(r.openings) || 1;
  const school = kind && kind.who === 'a college' && /\bb\.?ed\b|\bcbse\b|\btgt\b|\bpgt\b|school/i.test(pubText);
  const row = (k, v) => (v ? `• ${k}: ${v}` : null);
  const many = (k, list) => (list.length > 3 ? [`• ${k}:`, ...list.map((x) => `   - ${x}`)] : [row(k, list.join('; '))]);
  const rupees = (x) => x.replace(/(?<![\d,₹.])(\d{5,6})(?![\d,]|\s*(?:LPA|lakh))/g, (n) => `₹${Number(n).toLocaleString('en-IN')}`).replace(/\s*\/-/g, '').replace(/rs\.?\s*₹/gi, '₹');
  const payRows = formSalary(r.salary) ? [row('Salary', formSalary(r.salary))] : many('Salary', pays.map(rupees));
  const details = [
    row('Openings', openings > 1 ? String(openings) : null),
    row('Qualification', qualification),
    row('Experience', experience),
    ...payRows,
    row('Location', location),
    ...places.map((p) => row(`Towns in ${p.state}`, p.towns.join(', '))),
    row('Working hours', f.hours.filter(okPerson).filter((x) => !/^full[- ]?time$/i.test(x)).join('; ')),
    row('Job type', clean(r.employmentType).replace(/-/g, ' ').replace(/time/, 'Time')),
    row('Languages', f.lang.filter(okPerson).join('; ')),
    row('Who can apply', f.from.filter(okPerson).join('; ')),
    row('Joining', f.join.filter(okPerson).join('; ')),
    row('Stay and benefits', [...f.stay, ...f.benefits].filter(okPerson).join('; ')),
    ...f.extra.filter(okPerson).map((x) => `• ${x}`),
    row('Interview', f.mode.join('; ')),
  ].filter(Boolean);
  const who = school ? 'a school' : kind ? kind.who : 'our client';
  const about = `We are hiring for the post of ${title}${openings > 1 ? ` (${openings} openings)` : ''}${/^our client$/.test(who) ? ' for one of our clients' : ` for ${who}`}${location ? ` in ${location}` : ''}.`;
  const desc = ['ABOUT THE ROLE', about, '', 'JOB DETAILS', ...details, '', ...(posts.length ? ['OPEN POSITIONS', ...posts.map((x) => `• ${x}`), ''] : []), 'HOW TO APPLY', 'Press "Easy Apply" on this page and add your resume. Our team will contact you.'].join('\n');
  return {
    title, desc, responsibilities: duties.map((x) => x.slice(0, 198)), requirements: requirements.map((x) => x.slice(0, 198)), skills,
    location: location || null, exp: (expField || expChip(f.exp, pubText) || '').replace(/\s+of$/i, '').replace(/^(\d+)to /, '$1 to ').replace(/^.*?(\d+-\d+ years).*$/i, (m, a) => (m.length > 25 ? a : m)) || null, pay: formSalary(r.salary) || payChip(pays.map(rupees)) || (posts.length ? 'See the open positions' : null), education: (eduReal || (posts.length ? '' : f.qual.filter(okPerson).join('; '))).slice(0, 110) || null, // only what was really asked: the match score reads it
    // for the list shown to the founder before posting
    check: { onPaper: /\bon\s*paper\b/i.test(text), bare: !f.qual.length && !f.pay.length && !f.exp.length && !f.req.length && !f.resp.length && !extraQual.length, usualDuties: !resp.length && duties.length > 0, leftover: f },
  };
}

module.exports = { adOf, parse, publicLines, placeOf };

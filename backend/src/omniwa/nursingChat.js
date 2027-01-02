// STAFF NURSE chat: the founder's "Nursing Recruitment AI Chatbot Training Guide" (22 Dec 2026), for nurses who write to the MEDICAL or the
// MANUFACTURING department's numbers. One short reply, one question at a time, the guide's openings only.
// Since 2 Jan 2027 Claude writes the talk from the founder's 250 scenarios (nursingClaude.js); the flow below answers when Claude cannot. No salary figures are stated.
// Doctors stay with doctorChat.js, the Sales Officer screening with manufacturingChat.js; Education, HR and BDE numbers never come here.
'use strict';

const log = (m) => console.log(`[omni-wa] nursing: ${m}`); // eslint-disable-line no-console

// ---------- the guide's openings (section 2). One is offered only while its ATS requirement is live ----------
const JOBS = {
  icu: { req: 'jnmvq7qf3o00dl8343881e', role: 'ICU/HDU Staff Nurse', place: 'Kompally, Hyderabad', pay: '₹17,000–₹18,000 for freshers, with ₹1,000–₹2,000 increment per year of experience', tag: 'Interested – ICU/HDU' },
  gyn: { req: 'jnmvq7qf3o00dtb94fd648', role: 'Gynecology Nurse', place: 'Mancherial, Telangana', pay: '₹15,000 per month', tag: 'Interested – Gynecology' },
  paed: { req: 'jnmvq7qf3o00du48e87859', role: 'Paediatric Nurse', place: 'Mancherial, Telangana', pay: '₹15,000 per month', tag: 'Interested – Paediatric' },
  staff: { req: 'jnmvq7qf3o00dx3ccada79', role: 'Staff Nurse', place: 'Chennai', pay: '₹18,000–₹23,000 per month', tag: 'Interested – General Staff Nurse' },
  pondy: { req: 'jnmvq7qf3o00e88da2a094', role: 'ICU Staff Nurse', place: 'Puducherry', pay: 'negotiable', tag: 'Interested – ICU/HDU' },
  ot: { req: 'jnmvq7qf3o00eo7a284d00', role: 'OT Nurse', place: 'Tamil Nadu, Karnataka and Kerala', pay: '₹25,000 per month', tag: 'Interested – OT Nurse' },
  bmt: { req: null, title: 'BMT', role: 'BMT Nurse', place: 'Greater Noida, Uttar Pradesh', pay: 'a 15–20% hike on your current salary', tag: 'Interested – BMT Nurse' },
};

async function openKeys(deps = {}) {
  if (deps.open) return deps.open;
  try {
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
    const rows = await prisma.requirement.findMany({ where: { department: 'Medical', status: { in: REQUIREMENT_LIVE_STATUSES } }, select: { id: true, title: true } });
    return Object.keys(JOBS).filter((k) => rows.some((r) => (JOBS[k].req ? r.id === JOBS[k].req : String(r.title || '').includes(JOBS[k].title))));
  } catch (e) { log(`openings not read: ${e.message}`); return []; }
}

// ---------- which chats are ours ----------
const NURSE = /\bnurs(e|es|ing)\b|\bgnm\b|\bb\.?\s?sc\.?\s*\(?nursing|\bstaff nurse\b|నర్స్|నర్సింగ్|नर्स/i;
const NURSE_CAMPAIGN = /staff nurse|position\s*:\s*[^\n]{0,40}\bnurse/i;
const DOCTOR = /\b(doctor|mbbs|professor|senior resident|consultant)\b|\bI am (a )?dr\b/i;

async function departmentOf(numberId) {
  if (!numberId) return [];
  const rows = await require('../utils/waNumbers').accessOf(numberId); // eslint-disable-line global-require
  return (rows || []).filter((a) => a.kind === 'DEPARTMENT').map((a) => String(a.refId).trim().toLowerCase());
}

// WHAT WAS PROMOTED decides first (founder 22 Dec 2026): the job of the chat (title + JD), else the promotion's own words.
const NOT_NURSING = /pharma|technician|management|marketing/i; // the ATS files these under "Nurse — ..." too
// "staff_nurse_manufacturing" is a NURSE promotion sent from the Manufacturing number: only the post named in the message can turn a nursing text away
const OTHER_POST = /\bprofessor\b|\bmbbs\b|senior resident|sales officer|jindal/i;
const OTHER_JOB = /\bdoctors?\b|\bprofessor\b|\bmbbs\b|senior resident|sales officer|jindal|manufactur/i;

/** -> { nurse: true|false|null (nothing promoted), job: the guide's opening when the promoted requirement is one of them } */
async function promoted(conv, deps = {}) {
  let r = null;
  if (conv.requirementId) {
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    r = await prisma.requirement.findUnique({ where: { id: conv.requirementId }, select: { title: true, jobDescription: true } }).catch(() => null);
  }
  const job = Object.keys(JOBS).find((k) => JOBS[k].req && JOBS[k].req === conv.requirementId) || null;
  let sent = [];
  try { sent = await (deps.sent || ((c) => require('./tools').sentBodies(c)))(conv); } catch (e) { log(`promotion not read: ${e.message}`); } // eslint-disable-line global-require
  const words = `${conv.campaignName || ''} ${sent[0] || ''}`.replace(/_/g, ' ');
  const says = (NURSE_CAMPAIGN.test(words) || /nurs|\bgnm\b/i.test(words)) && !OTHER_POST.test(words);
  if (conv.campaignId) {
    // the promotion's own text is what they are answering; a chat's job can be an older one
    if (says) return { nurse: true, job };
    if (OTHER_JOB.test(words)) return { nurse: false, job: null };
  }
  if (r) {
    const title = String(r.title || '');
    const nursing = !NOT_NURSING.test(title) && (/^nurse\b|nursing|staff nurse/i.test(title) || /staff nurse|\bgnm\b|b\.?\s?sc\.? nursing/i.test(String(r.jobDescription || '')));
    return { nurse: nursing, job: nursing ? job : null };
  }
  return { nurse: says ? true : sent.length && OTHER_JOB.test(words) ? false : null, job: null };
}

/** A nurse on a Medical or Manufacturing number: a nursing promotion, their own words, or a talk already started here. */
async function handles(conv, input, deps = {}) {
  const depts = await (deps.departments || departmentOf)(conv.numberId).catch(() => []);
  if (!depts.some((d) => d === 'medical' || d === 'manufacturing') || depts.includes('education')) return false;
  let mem = {};
  try { mem = JSON.parse(conv.collected || '{}'); } catch { /* empty */ }
  const t = String(input || '');
  const says = NURSE.test(t) && !DOCTOR.test(t);
  // a talk already started stays on the number it was started on: the same phone writing to the Manufacturing number gets that number's own chat
  const mine = !!mem.nurse && (mem.nurse.numberId ? mem.nurse.numberId === conv.numberId : depts.includes('medical'));
  if (mine && (!conv.campaignId || conv.campaignId === mem.nurse.campaignId)) return true;
  if (says) return true;
  if (DOCTOR.test(t)) return false;
  const p = await promoted(conv, deps);
  if (mine) return p.nurse !== false; // a newer promotion of another job ends the nursing talk
  return p.nurse === true;
}

// ---------- reading what they wrote ----------
const TE = /[ఀ-౿]|\b(andi|naaku|naku|nenu|meeru|meeku|undi|unda|ledu|ledha|cheppandi|kavali|avunu|enti|entha|ekkada|chestunna|chesanu|unnanu|sare|parledu)\b/i;
const YES = /^\s*(yes|yeah|yep|yup|sure|ok(ay)?|fine|ha+n?|haan|avunu|sare|interested|i am|i'?m|cheppandi|tell me)\b|\b(interested|looking for|kavali|chustunna\w*|i want|i need|apply)\b|అవును|సరే/i;
const NO = /^\s*(no|nope|nahi+n?|ledu|leadu|vaddu|not now|never)\b|\bnot (interested|looking|willing)\b|లేదు|వద్దు/i;
const GREETING = /^\s*(hi+|hello+|hey+|hai|namaste|good (morning|afternoon|evening))\b[\s!.,]*(sir|madam|andi)?[\s!.]*$/i;
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const digits = (t) => String(t).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/gi, (w) => NUMW[w.toLowerCase()]);
const QUAL = /\b(post basic b\.?\s?sc(\.? nursing)?|p\.?b\.?b\.?sc(\.? nursing)?|m\.?\s?sc\.?( nursing)?|b\.?\s?sc\.?( nursing)?|gnm|anm)\b/i;
const YEARS = /(\d+(\.\d+)?|(?:\d+\s*(?:or|to|-)\s*\d+))\s*\+?\s*(years?|yrs?|months?|samvatsar\w*|సంవత్సర\w*)/i;
const UNITS = [['BMT', /\bbmt\b|bone marrow/i], ['Transplant', /\btransplant/i], ['PICU', /\bpicu\b/i], ['NICU', /\bnicu\b/i], ['ICU', /\bicu\b|critical care/i], ['HDU', /\bhdu\b/i],
  ['Gynecology', /gyn[ae]?c?olog\w*|\bgyn\w*|maternity|labou?r (room|ward)|obstetric|\bobg\b|\bo ?& ?g\b/i], ['Paediatric Ward', /pa?ediatric|\bpeadiatric/i], ['OT', /\bot\b(?! know)|operation theat(re|er)/i],
  ['Emergency', /emergency|casualty|\ber\b/i], ['General Ward', /general ward|general nursing|\bgeneral\b|\bward\b/i]];
const unitsIn = (t) => {
  const not = String(t).replace(/\b(but\s+)?(not|never( worked)?( in)?|no)\s+(in\s+)?(an?\s+)?(icu|hdu|bmt|ot|nicu|picu)\b( experience)?/gi, ' ');
  let found = UNITS.filter(([, re]) => re.test(not)).map(([n]) => n);
  if (found.some((u) => u !== 'General Ward') && !/general ward|general nursing/i.test(not)) found = found.filter((u) => u !== 'General Ward');
  return found;
};
const PLACES = [['Kompally, Hyderabad', /kompally|hyderabad|హైదరాబాద్/i, ['icu']], ['Mancherial', /mancherial|manchiryal|మంచిర్యాల/i, ['gyn', 'paed']], ['Chennai', /chennai|madras|చెన్నై/i, ['staff']],
  ['Puducherry', /pondicherry|puducherry|pondy/i, ['pondy']], ['Greater Noida', /noida/i, ['bmt']], ['Tamil Nadu', /tamil ?nadu|\btn\b/i, ['ot']], ['Karnataka', /karnataka/i, ['ot']], ['Kerala', /kerala/i, ['ot']], ['Telangana', /telangana/i, ['icu', 'gyn', 'paed']]];
const OTHER_PLACE = /bangalore|bengaluru|mumbai|pune|delhi|vijayawada|vizag|visakhapatnam|guntur|tirupati|nellore|kurnool|warangal|karimnagar|khammam|nizamabad|kolkata|ahmedabad|jaipur|lucknow|bhopal|indore|nagpur|gulf|dubai|abroad|[ఀ-౿]*విజయవాడ/i;
const placesIn = (t) => {
  const not = String(t).replace(/\b(but\s+)?not\s+(in\s+)?(tamil ?nadu|karnataka|kerala|noida|greater noida|chennai|hyderabad)\b/gi, ' ').replace(/\b(cannot|can'?t|won'?t)\s+(move|relocate|come)\s+to\s+(greater\s+)?\w+/gi, ' ');
  return PLACES.filter(([, re]) => re.test(not)).map(([n]) => n);
};
const SALARYNUM = /(₹|rs\.?|inr)?\s?\d{1,3}(,\d{2,3})+|\b\d{1,3}\s?k\b|\b\d{4,6}\b|\d+(\.\d+)?\s?(lpa|lakhs?)/i;
const REG_NO = /\b(no|not|don'?t|without|ledu|leadu)\b.{0,40}\b(registration|registered)|\b(registration|registered)\b.{0,25}\b(no\b|not\b|ledu|pending)|not registered/i;
const REG_YES = /\b(i have|yes).{0,30}registration|\bregistered (nurse|with)|registration (undi|available|done|unna)/i;

/** Everything the message states is kept, whatever was asked. */
function readAnswers(t, s) {
  const a = s.answers;
  const d = digits(t);
  const q = QUAL.exec(t); if (q) a.qualification = q[0].trim();
  if (/\bfresher\b|ఫ్రెషర్/i.test(t)) a.fresher = 'Yes';
  // part by part: "I have ICU experience, but I want Chennai" states ICU; "can I apply for Gynecology?" only asks about it
  for (const part of t.split(/(?<=[.?!])\s+|,\s*|\bbut\b/i)) {
    const units = unitsIn(part);
    if (!units.length) continue;
    if (/\b(do you have|is there|vacanc|opening|apply|want|looking|prefer|job)\b|\?/i.test(part)) s.wants = [...new Set([...units, ...(s.wants || [])])];
    else a.units = [...new Set([...(a.units || []), ...units])];
  }
  if (/internship/i.test(t)) a.internship = /\b(not|no)\b.{0,20}internship|internship.{0,20}\b(not|pending)\b/i.test(t) ? 'Not completed' : 'Completed';
  if (REG_NO.test(t)) a.registration = 'No – Nursing Council Registration not available';
  else if (REG_YES.test(t)) a.registration = 'Yes – Nursing Council Registration available';
  const notice = /notice( period)?\b/i.test(t) || s.step === 'notice';
  const y = YEARS.exec(d);
  if (y && !notice && !/\b(after|in) \d/i.test(d) && !/\byears? old\b/i.test(d)) {
    if (s.step === 'unitexp') a.unitExperience = y[0]; else a.experience = y[0];
  }
  if (/immediate|join (now|today)|వెంటనే/i.test(t)) a.joining = 'Immediately';
  if (notice && /\d+\s*(days?|months?|weeks?)/i.test(d)) a.notice = /\d+\s*(days?|months?|weeks?)/i.exec(d)[0];
  if (/\b(not|non)[- ]?negotiable|fixed notice|negotiable (kaadu|ledu)/i.test(t)) a.negotiable = 'Not negotiable';
  else if (/negotiable/i.test(t) && (notice || a.notice)) a.negotiable = 'Negotiable';
}

const noticeDays = (x) => { const m = /(\d+)\s*(day|week|month)/i.exec(x || ''); return m ? Number(m[1]) * ({ day: 1, week: 7, month: 30 })[m[2].toLowerCase()] : 0; };

/** The openings their experience supports (guide section 4: a general ward is never ICU, OT, Gynecology, Paediatric or BMT; ICU is never BMT). */
function matchesOf(s) {
  const u = s.answers.units || [];
  const has = (...x) => x.some((v) => u.includes(v));
  const m = [];
  if (has('ICU')) m.push('icu', 'pondy');
  if (has('HDU')) m.push('icu');
  if (has('Gynecology')) m.push('gyn');
  if (has('Paediatric Ward', 'PICU', 'NICU')) m.push('paed');
  if (has('OT')) m.push('ot');
  if (has('BMT')) m.push('bmt');
  if (!m.length && (has('General Ward', 'Emergency') || s.answers.fresher)) m.push('staff');
  return [...new Set(m)];
}

// ---------- the questions (guide section 3), one at a time ----------
const Q = {
  interest: ['Are you looking for a Staff Nurse job?', 'Meeru Staff Nurse job kosam chustunnara?'],
  permission: ['May I ask a few questions about your nursing experience?', 'Mee nursing experience gurinchi konni questions adagacha?'],
  chennaistaff: ['Would you be comfortable considering the Staff Nurse opening in Chennai?', 'Chennai lo Staff Nurse opening consider chestara?'],
  confirmunit: ['', ''],
  name: ['May I know your full name?', 'Mee full name cheppagalara?'],
  qualification: ['What is your nursing qualification?', 'Mee nursing qualification enti?'],
  internship: ['Have you completed your nursing internship?', 'Mee nursing internship complete ayyinda?'],
  experience: ['How many years of experience do you have in nursing?', 'Nursing lo meeku enni years experience undi?'],
  department: ['Which department are you currently working in (ICU/HDU, Gynecology, Paediatrics, OT, BMT, General Ward)?', 'Meeru ye department lo chestunnaru (ICU/HDU, Gynecology, Paediatrics, OT, BMT, General Ward)?'],
  unitexp: ['How many years were you specifically in that unit?', 'Aa unit lo specific ga enni years chesaru?'],
  icu: ['Which critical-care equipment and patient-care procedures have you handled?', 'Meeru ye critical-care equipment, patient-care procedures handle chesaru?'],
  gyn: ['Have you worked in the Labour Room, Maternity Ward or Obstetrics & Gynaecology unit?', 'Meeru Labour Room, Maternity Ward leda OBG unit lo chesara?'],
  paed: ['Was your experience in a Paediatric Ward, PICU or NICU?', 'Mee experience Paediatric Ward, PICU leda NICU lo na?'],
  ot: ['Have you handled pre-operative and post-operative care and assisted in surgeries?', 'Meeru pre-op, post-op care chusi surgeries lo assist chesara?'],
  bmt: ['Have you worked in a BMT unit and handled immunocompromised patients?', 'Meeru BMT unit lo immunocompromised patients ni chusara?'],
  current: ['May I know your current location?', 'Meeru prastutam ekkada untunnaru?'],
  preferred: ['Which location would you prefer for your next job?', 'Next job ki meeku ye location kavali?'],
  registration: ['Do you have a valid State Nursing Council Registration?', 'Meeku valid State Nursing Council Registration unda?'],
  salary: ['What is your current and expected monthly salary?', 'Mee current, expected monthly salary entha?'],
  expected: ['What monthly salary do you expect?', 'Meeru entha monthly salary expect chestunnaru?'],
  working: ['Are you currently working, and if yes, what is your notice period?', 'Ippudu work chestunnara, chestunte notice period entha?'],
  notice: ['What is your notice period?', 'Mee notice period entha?'],
  negotiable: ['Is your notice period negotiable?', 'Mee notice period negotiable aa?'],
  joining: ['If selected, how soon can you join?', 'Select ayithe enni rojullo join avvagalaru?'],
  resume: ['Could you please share your updated resume?', 'Mee updated resume share cheyagalara?'],
  callback: ['What time would be convenient for our recruitment team to contact you?', 'Maa recruitment team meeku ye time lo contact cheyyali?'],
  relocate: ['Would you be willing to relocate to any of these locations?', 'Ee locations lo dedaniki aina relocate avvagalara?'],
  which: ['Which of these locations would you be comfortable relocating to?', 'Vitilo ye location ki meeru relocate avvagalaru?'],
  reason: ['May I know the reason you are unable to relocate?', 'Relocate avvaleka povadaniki karanam cheppagalara?'],
  otstate: ['For OT, which state would you work in: Tamil Nadu, Karnataka or Kerala?', 'OT ki Tamil Nadu, Karnataka, Kerala lo ye state lo cheyagalaru?'],
  noida: ['Are you willing to relocate to Greater Noida?', 'Greater Noida ki relocate avvagalara?'],
};

function nextStep(s) {
  const a = s.answers;
  if (!a.name) return 'name';
  if (!a.qualification) return 'qualification';
  if (a.fresher) { if (!a.internship) return 'internship'; } else {
    if (!a.experience) return 'experience';
    if (!(a.units || []).length) return 'department';
    if ((a.units || []).length > 1 && !a.unitExperience && !s.asked.includes('unitexp')) return 'unitexp';
    const u = a.units || [];
    const special = [['icu', ['ICU', 'HDU']], ['gyn', ['Gynecology']], ['paed', ['Paediatric Ward', 'PICU', 'NICU']], ['ot', ['OT']], ['bmt', ['BMT', 'Transplant']]];
    for (const [k, units] of special) if (u.some((x) => units.includes(x)) && !s.asked.includes(k) && !(k === 'paed' && u.some((x) => x === 'PICU' || x === 'NICU'))) return k;
  }
  if (!a.current) return 'current';
  if (!a.preferred) return 'preferred';
  const m = matchesOf(s);
  if (m.includes('ot') && !/tamil|karnataka|kerala|chennai/i.test(a.preferred) && !s.asked.includes('otstate')) return 'otstate';
  if (m.includes('bmt') && !/noida/i.test(a.preferred) && !s.asked.includes('noida')) return 'noida';
  if (!a.registration) return 'registration';
  if (!a.salary) return a.fresher ? 'expected' : 'salary';
  if (!a.fresher) {
    if (!a.working) return a.notice ? 'joining' : 'working';
    if (/^yes/i.test(a.working) && !a.notice) return 'notice';
    if (noticeDays(a.notice) > 30 && !a.negotiable) return 'negotiable';
  }
  if (!a.joining) return 'joining';
  if (!a.resume) return 'resume';
  return null;
}

const CLOSING = ['Thank you for sharing your details with TeamLink Consultants; our recruitment team will contact you if your profile matches the hospital’s criteria.',
  'Details ichinanduku thank you andi; mee profile hospital criteria ki match ayithe maa recruitment team contact chestundi.'];
const RECRUITER = ['our recruitment team will confirm that', 'adi maa recruitment team confirm chestundi'];

function summary(s) {
  const a = s.answers;
  const m = matchesOf(s);
  const tags = [m.length > 1 ? 'Interested – Multiple Requirements' : m.length ? JOBS[m[0]].tag : null, a.fresher ? 'Fresher' : null, a.relocate === 'Yes' ? 'Relocation Required' : null,
    /^No/.test(a.registration || '') ? 'Registration Not Available' : null, a.resume === 'Pending' ? 'Resume Pending' : null].filter(Boolean);
  const rows = [['Name', a.name], ['Qualification', a.qualification], ['Registration', a.registration], ['Experience', a.experience], ['Units', (a.units || []).join(', ')], ['Unit experience', a.unitExperience], ['Internship', a.internship],
    ['Current location', a.current], ['Preferred', a.preferred], ['Match', m.map((k) => `${JOBS[k].role} (${JOBS[k].place})`).join('; ')], ['Relocation', a.relocate], ['Salary', a.salary], ['Working', a.working],
    ['Notice', [a.notice, a.negotiable].filter(Boolean).join(' - ')], ['Joining', a.joining], ['Resume', a.resume], ['Questions', (s.questions || []).join('; ')]];
  return [tags.join(', ') || 'Nursing enquiry', ...rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v).slice(0, 80)}`)].join(' | ');
}

/** Claude's turn, kept in the same state as the fixed flow so either can go on from it. -> the answer, or null. */
async function byClaude(input, s, { claude, history, promo, live, ctx }) {
  if (!claude) return null;
  const a = s.answers;
  const got = await require('./nursingClaude').write(input, { // eslint-disable-line global-require
    model: claude, history: history ? await history() : [], promo: promo ? await promo().catch(() => '') : '', data: { ...a, units: (a.units || []).join(', ') || undefined },
    openings: live.map((k) => `${JOBS[k].role}, ${JOBS[k].place}`).join('; '),
  });
  if (!got) return null;
  const { departments, ...rest } = got.details;
  Object.assign(a, rest);
  if (departments) a.units = [...new Set([...(a.units || []), ...(unitsIn(departments).length ? unitsIn(departments) : [departments])])];
  const note = (why) => { ctx.handoff = `${why} | ${summary(s)}`.slice(0, 900); };
  if (got.status === 'complete') { if (s.step !== 'done') note('Screening complete'); s.step = 'done'; }
  else if (got.status === 'callback') { s.step = 'callback'; note(`Call Back: ${String(input).slice(0, 80)}`); }
  else if (got.status === 'not_interested' || got.status === 'stop') { s.step = 'closed'; ctx.notInterested = true; note('Not Interested'); }
  else if (s.step !== 'done') s.step = nextStep(s) || 'resume';
  else note(`They wrote after screening: "${String(input).slice(0, 100)}"`);
  return got;
}

async function reply(conv, input, { state = {}, save = async () => {}, optOut, open, prisma, sent, claude, history, promo: promoText } = {}) {
  const ctx = { links: [], handoff: null, notInterested: false, facts: [] };
  const s = { lang: null, step: null, ...state, answers: { ...(state.answers || {}) }, asked: [...(state.asked || [])], questions: [...(state.questions || [])] };
  if (conv && conv.numberId) s.numberId = conv.numberId;
  // a new nursing promotion: the talk is about that job (and starts again when the earlier one was finished)
  if (conv && conv.campaignId && conv.campaignId !== s.campaignId) {
    s.campaignId = conv.campaignId;
    s.job = (await promoted(conv, { prisma, sent })).job;
    if (s.step === 'done' || s.step === 'closed') { s.step = null; s.thanked = false; }
  } else if (conv && !s.job && !s.step) s.job = Object.keys(JOBS).find((k) => JOBS[k].req && JOBS[k].req === conv.requirementId) || null;
  const a = s.answers;
  const t = String(input || '').trim();
  const d = digits(t);
  if (TE.test(t)) s.lang = 'te'; else if (/\benglish\b/i.test(t)) s.lang = 'en'; else if (!s.lang) s.lang = 'en';
  if (/\btelugu\b/i.test(t)) s.lang = 'te';
  const i = s.lang === 'te' ? 1 : 0;
  const L = (en, te) => (i ? te : en);
  const tell = (why) => { ctx.handoff = `${why} | ${summary(s)}`.slice(0, 900); };
  const done = async (text) => { s.last = text || s.last; await save(s); return text ? { ctx, calls: [], reply: text, written: true, trusted: [] } : { ctx, calls: [], reply: '', silent: true }; };
  const live = await openKeys({ open, prisma });
  const jobs = live.map((k) => JOBS[k]);
  const promo = s.job && live.includes(s.job) ? JOBS[s.job] : null; // the opening that was promoted to them
  const places = () => L('Kompally (Hyderabad), Mancherial, Chennai, Puducherry, Tamil Nadu, Karnataka, Kerala and Greater Noida', 'Kompally (Hyderabad), Mancherial, Chennai, Puducherry, Tamil Nadu, Karnataka, Kerala, Greater Noida');
  // ask (or repeat) a question, after a short acknowledgement
  const ask = (step, lead) => {
    s.step = step;
    if (step && !s.asked.includes(step)) s.asked.push(step);
    if (!step) {
      s.step = 'done'; tell('Screening complete');
      return done(`${lead ? `${lead} ` : ''}${CLOSING[i]}`);
    }
    const q = step === 'interest' && promo ? L(`Are you looking for the ${promo.role} job in ${promo.place}?`, `Meeru ${promo.place} lo ${promo.role} job kosam chustunnara?`) : Q[step][i];
    return done(`${lead ? `${lead} ` : ''}${q}`);
  };
  const pending = () => (s.step && Q[s.step] && s.step !== 'done' ? s.step : nextStep(s));
  const answer = (text) => (s.step === 'done' || s.step === 'closed' ? done(text) : ask(s.step === 'interest' ? 'interest' : pending(), text));

  if (s.step === 'closed') return done('');
  const STOP = /\b(stop|unsubscribe|don'?t (message|msg|call|contact|disturb))\b|wrong number|wrong person|message (cheyakandi|vaddu)/i;
  if (!STOP.test(t)) {
    const got = await byClaude(t, s, { claude, history, promo: promoText, live, ctx });
    if (got) {
      if (got.status === 'stop' && typeof optOut === 'function') await optOut(t).catch(() => {});
      return { ...(await done(got.reply)), byClaude: true };
    }
  }
  // "?" or "." alone: the question they owe is asked again, nothing is "confirmed" (founder's test, 2026-12-22)
  if (!/[\p{L}\p{N}]/u.test(t) && s.step && Q[s.step] && Q[s.step][i]) return done(Q[s.step][i]);
  if (!jobs.length) { tell(`No live nursing opening; they wrote: "${t.slice(0, 100)}"`); return done(s.step === 'told' ? '' : ((s.step = 'told'), L('Our recruitment team will check the current nursing openings and contact you.', 'Current nursing openings maa recruitment team check chesi contact chestundi.'))); }

  // ---- stop, wrong number, not looking ----
  if (STOP.test(t)) {
    s.step = 'closed';
    if (typeof optOut === 'function') await optOut(t).catch(() => {});
    tell('Not Interested - asked to stop / wrong number');
    return done(L('Understood, we will not message you again.', 'Sare andi, malli message cheyamu.'));
  }
  if (/\b(not (looking|interested)( for| in)?( a| any)?( job)?( right now| now)?\.?$)|job (vaddu|avasaram ledu)|interest ledu/i.test(t) || (s.step === 'interest' && NO.test(t))) {
    s.step = 'closed'; ctx.notInterested = true; tell('Not Interested');
    return done(L('No problem, thank you for your time; you can contact TeamLink Consultants if your preference changes.', 'Parledu andi, thank you; mee preference maarithe TeamLink Consultants ki message cheyandi.'));
  }

  const before = JSON.stringify(a);
  const wasStep = s.step;
  readAnswers(t, s);

  // ---- nursing only (guide version 6, instruction 24) ----
  if (/\b(doctors?|mbbs|teachers?|teaching|faculty|software|it|sales|marketing|driver|accountant|non[- ]?nursing|bpo|office)\b[^.?!]{0,25}\b(jobs?|vacanc\w*|openings?|roles?|positions?)\b|\b(jobs?|vacanc\w*|openings?)\b[^.?!]{0,20}\b(for|of|in)\s+(doctors?|teachers?|sales|software|it|marketing)\b/i.test(t)) {
    return answer(L('This chatbot handles only nursing job opportunities.', 'Ee chatbot nursing job opportunities matrame chusthundi andi.'));
  }
  // a place where we have no opening: the places we have, and would they relocate (scenario 44)
  if (OTHER_PLACE.test(t) && !placesIn(t).length && !['current', 'preferred', 'relocate', 'which', 'otstate', 'reason', 'closed', 'done'].includes(s.step) && /\b(jobs?|openings?|vacanc\w*|looking|location|i live|i stay|i am (in|from)|from)\b/i.test(t)) {
    if (/\b(i live|i stay|i am (in|from))\b/i.test(t)) a.current = t.slice(0, 60);
    a.asked = t.slice(0, 60); s.step = 'relocate';
    return done(`${L(`Currently our openings are in ${places()}.`, `Ippudu maa openings ${places()} lo unnayi.`)} ${Q.relocate[i]}`);
  }
  // ICU experience, but wants Chennai: the Chennai Staff Nurse opening is offered, not forced (scenario 15)
  if (live.includes('staff') && !s.asked.includes('chennaistaff') && /chennai/i.test(t) && /\b(want|prefer|looking)\b/i.test(t) && (a.units || []).some((u) => u === 'ICU' || u === 'HDU')) {
    a.preferred = 'Chennai';
    return ask('chennaistaff', L('Understood.', 'Sare andi.'));
  }

  // ---- their questions and objections (guide sections 5 and 6): answered, then the pending question ----
  const isQ = /\?\s*$|^\s*(what|which|where|when|why|how|is|are|can|could|will|do|does)\b|\b(entha|enti|unda|untunda|istara|ekkada|eppudu|ela)\b/i.test(t);
  if (/\b(speak|talk|connect)\b.{0,20}\b(hr|recruiter|human|someone)\b|\bhr (tho|number)\b|\bcall (me|cheyandi)\b/i.test(t)) { s.resumeStep = pending(); s.step = 'callback'; tell('Call Back - wants to speak with HR'); return done(`${L('Certainly, I will forward your request.', 'Sare andi, mee request pamputanu.')} ${Q.callback[i]}`); }
  if (/need (some )?time|let me think|aalochinchi|later cheptha/i.test(t)) { s.resumeStep = pending(); s.step = 'callback'; tell('Call Back - needs time'); return done(`${L('Certainly.', 'Sare andi.')} ${Q.callback[i]}`); }
  if (wasStep === 'callback') { a.callback = t.slice(0, 80); s.step = 'done'; tell(`Call Back at: ${t.slice(0, 80)}`); return done(L('Noted, I have shared your preferred time with our recruitment team.', 'Note chesanu, mee time recruitment team ki pamputanu.')); }
  if (/guarantee|will i (be|get) (selected|the job)|select (avutana|chestara)/i.test(t)) return answer(L('I cannot guarantee selection, as the hospital reviews each profile.', 'Selection guarantee ivvalenu andi, hospital profile review chestundi.'));
  if (/interview/i.test(t) && isQ) { s.questions.push('Interview date'); return answer(L('The interview is not scheduled yet; our team will contact you if you are shortlisted.', 'Interview inka schedule avvaledu; shortlist ayithe maa team contact chestundi.')); }
  if (/accommodation|hostel|\bfood\b|\bstay\b|vasathi|travel|relocation (support|allowance|reimbursement)/i.test(t)) { s.questions.push('Accommodation / support'); return answer(L(`That depends on the hospital’s policy; ${RECRUITER[0]}.`, `Adi hospital policy meeda untundi; ${RECRUITER[1]}.`)); }
  if (/\b(shift|duty|timings?|weekly off|hospital (name|peru)|which hospital|bond|contract|incentive|allowance|age limit|fees?|charges?)\b|ye hospital/i.test(t) && isQ) {
    s.questions.push(t.slice(0, 80)); tell(`Candidate question to confirm: "${t.slice(0, 100)}"`);
    return answer(L('Our recruitment team will confirm that detail for you.', 'Aa detail maa recruitment team confirm chestundi.'));
  }
  // "how much you offer", "after knowing the package I will tell you": the pay is told, and their expectation is not asked again (founder's test, 2026-12-26)
  const offerAsk = /how much.{0,25}(offer|pay|giv|salary|package)|(after|based on|depends? (up)?on|depending on|once i know|knowing).{0,25}(package|salary|offer)|what.{0,20}(you|hospital) (will |can )?(offer|pay|give)|(tell|say).{0,15}(your |the )?(package|offer)/i.test(t);
  if (offerAsk) {
    const pick = (promo ? [s.job] : matchesOf(s)).filter((k) => live.includes(k));
    const pay = L('Our team will discuss salary.', 'Salary gurinchi maa team matladutundi.');
    if (s.payTold && !isQ) return answer(L('Okay, noted.', 'Sare andi.')); // said once, not read out again
    s.payTold = true;
    if (wasStep === 'salary' || wasStep === 'expected') { a.salary = a.salary || 'Will say after knowing the package'; return ask(nextStep(s), pay); }
    return answer(pay);
  }
  if (/salary|package|\bpay\b|jeetham|జీతం/i.test(t) && (isQ || /\b(salary|package) (details|cheppandi)\b/i.test(t))) {
    return answer(L('Our team will discuss salary.', 'Salary gurinchi maa team matladutundi.'));
  }
  if (/why (do you )?(need|ask|want).{0,25}(details|information)|details enduku/i.test(t)) return answer(L('We use them only to check suitable nursing openings for you.', 'Meeku saripoye nursing openings check cheyadaniki matrame.'));
  if (/why.{0,20}(so many|many) questions|enni questions/i.test(t)) return answer(L('I understand, I will keep it brief.', 'Ardham ayyindi, short ga adugutanu.'));
  if (/are you (a )?(bot|human|real)|\bai\b.{0,10}\?/i.test(t)) return answer(L('I am TeamLink Consultants’ AI assistant.', 'Nenu TeamLink Consultants AI assistant ni.'));
  const corrected = /i (told|said)|not \d+|correction|kaadu.{0,10}\d/i.test(t) && YEARS.test(d);
  if (corrected) { a.experience = YEARS.exec(d)[0]; return answer(L(`Thank you for correcting that, I have noted ${a.experience}.`, `Correct chesinanduku thanks, ${a.experience} ani note chesanu.`)); }
  if (/emergency nurse|school nurse|dialysis|cath ?lab|(vacancy|opening).{0,20}(emergency|dialysis|school)/i.test(t) && isQ) { s.questions.push(t.slice(0, 80)); tell(`Asked about an opening not in the list: "${t.slice(0, 80)}"`); return answer(L('That position is not in the openings I can confirm right now; our team will check.', 'Aa position ippudu naa daggara unna openings lo ledu; maa team check chestundi.')); }
  if (/(where|which).{0,30}(location|jobs? located)|^\s*locations?\s*\??\s*$|ekkada.{0,20}(job|openings?)|job location/i.test(t) && !placesIn(t).length) return answer(L(`Openings are in ${places()}.`, `Openings ${places()} lo unnayi.`));
  if (/(what|which|any).{0,25}(jobs?|openings?|vacanc)|(openings?|vacanc\w*|jobs?) (enti|unnayi|details)/i.test(t)) {
    return done(L(`We have ${jobs.map((j) => j.role).join(', ')} openings; which department matches your experience?`, `${jobs.map((j) => j.role).join(', ')} openings unnayi; mee experience ye department lo undi?`));
  }
  // a track they ask for that their own experience does not show
  if ((s.wants || []).length) {
    const u = a.units || [];
    const at = (n) => Math.max(...[...t.matchAll(new RegExp((UNITS.find(([x]) => x === n) || [n, /$^/])[1].source, 'gi'))].map((m) => m.index), -1);
    const want = [...s.wants].filter((x) => x !== 'General Ward' && !u.includes(x)).sort((x, y) => at(y) - at(x))[0] || s.wants[0];
    s.wants = [];
    if (want === 'BMT' && !u.includes('BMT') && u.includes('ICU')) return done(L('ICU experience is not the same as BMT experience; would you like to be considered for an ICU role?', 'ICU experience, BMT experience okati kaadu; ICU role ki consider cheyyala?'));
    if (['Gynecology', 'OT', 'ICU', 'Paediatric Ward', 'PICU', 'NICU', 'HDU'].includes(want) && !u.includes(want) && /\b(want|apply|prefer|can i|looking for|interested in)\b/i.test(t)) {
      const label = want === 'OT' ? 'Operation Theatre' : want === 'Gynecology' ? 'Gynecology or maternity' : want === 'Paediatric Ward' ? 'Paediatric' : want;
      s.confirm = want; s.step = 'confirmunit';
      return done(L(`Do you have any ${label} experience?`, `Meeku ${label} experience unda?`));
    }
    if (!u.length && isQ && s.step) a.asked = want;
  }
  if (/\b(never|no|not).{0,25}\bbmt\b|bmt.{0,15}ledu/i.test(t) && (a.units || []).includes('ICU')) return done(L('ICU experience is not the same as BMT experience; would you like to be considered for an ICU role?', 'ICU experience, BMT experience okati kaadu; ICU role ki consider cheyyala?'));
  if ((a.units || []).includes('Transplant') && !(a.units || []).includes('BMT') && !s.asked.includes('transplant')) { s.asked.push('transplant'); s.step = 'bmt'; s.asked.push('bmt'); return done(L('Was it specifically a Bone Marrow Transplant unit, and did you care for immunocompromised patients?', 'Adi specific ga Bone Marrow Transplant unit aa, immunocompromised patients ni chusara?')); }

  // ---- relocation ----
  if (/(can'?t|cannot|won'?t|unable to|not willing to|do not want to|don'?t want to) (relocate|move|shift)|relocat\w* (cheyalenu|avvalenu|ledu)|not interested in relocation/i.test(t) && wasStep !== 'reason') {
    a.relocate = `No: ${t.slice(0, 60)}`;
    if (/noida/i.test(t)) { if (!a.preferred) return ask('preferred', L('Thank you for clarifying.', 'Clarify chesinanduku thanks.')); return ask(nextStep(s), L('Noted.', 'Note chesanu.')); }
    s.step = 'reason'; return done(`${L('Okay, understood.', 'Sare andi.')} ${Q.reason[i]}`);
  }

  // ---- the answer to what was asked ----
  const step = wasStep;
  if (!step) {
    // the first message: an opening greeting, unless they already told us something
    if (JSON.stringify(a) === before && !YES.test(t)) return ask('interest', L('Hello! Welcome to TeamLink Consultants.', 'Hello andi! TeamLink Consultants ki swagatham.'));
    if (JSON.stringify(a) === before && !s.asked.includes('permission')) return ask('permission', L('Thank you.', 'Thank you andi.'));
    return ask(nextStep(s), L('Thank you.', 'Thank you andi.'));
  }
  if (step === 'done') { if (/\.(pdf|docx?)\b|^\s*\[(document|image)/i.test(t)) { a.resume = 'Received'; tell('Resume received'); return done(L('Thank you, I have received your resume.', 'Thank you andi, mee resume andindi.')); } tell(`They wrote after screening: "${t.slice(0, 100)}"`); return done(s.thanked ? '' : ((s.thanked = true), L('Noted, I have shared this with our recruitment team.', 'Note chesanu, maa recruitment team ki pamputanu.'))); }
  if (step === 'interest') {
    if (!YES.test(t) && JSON.stringify(a) === before) return ask('interest');
    if (JSON.stringify(a) === before && !s.asked.includes('permission')) return ask('permission', L('Great.', 'Manchidi andi.'));
    return ask(nextStep(s), L('Great.', 'Manchidi andi.'));
  }
  if (step === 'permission') {
    if (NO.test(t)) { s.step = 'closed'; ctx.notInterested = true; tell('Not Interested'); return done(L('No problem, thank you for your time.', 'Parledu andi, thank you.')); }
    return ask(nextStep(s), L('Thank you.', 'Thank you andi.'));
  }
  if (step === 'chennaistaff') { a.chennaiStaff = NO.test(t) ? 'No' : 'Yes'; return ask(nextStep(s), L('Noted.', 'Note chesanu.')); }
  if (step === 'confirmunit') {
    if (!NO.test(t)) a.units = [...new Set([...(a.units || []), s.confirm])];
    return ask(nextStep(s), L('Okay, noted.', 'Sare andi.'));
  }
  if (/^\s*\[(document|image|photo|file|pdf)|\.(pdf|docx?)\b/i.test(t)) { a.resume = 'Received'; return ask(nextStep(s), L('Thank you, I have received your resume.', 'Thank you andi, mee resume andindi.')); }
  if (GREETING.test(t)) return ask(step);
  const took = JSON.stringify(a) !== before;
  const words = t.split(/\s+/).length;
  if (step === 'name' && !a.name) {
    const nm = t.replace(/^\s*(my name is|i am|i'?m|this is|name\s*[:-]|naa peru)\s*/i, '').replace(/[.!]+$/, '').trim();
    if (!took && !isQ && /^[\p{L}\p{M} .']{2,50}$/u.test(nm) && nm.split(/\s+/).length <= 5 && !YES.test(t) && !NO.test(t)) a.name = nm;
    else return ask('name', took ? L('Noted.', 'Note chesanu.') : '');
  }
  if (step === 'qualification' && !a.qualification && !isQ && !took) a.qualification = t.slice(0, 60);
  if (step === 'internship') a.internship = NO.test(t) ? 'Not completed' : 'Completed';
  if (step === 'experience' && !a.experience) {
    if (/^\s*\d+(\.\d+)?\s*\+?\s*$/.test(d)) a.experience = `${d.trim()} years`;
    else if (!took && !isQ) a.experience = t.slice(0, 40);
  }
  if (step === 'department' && !(a.units || []).length && !isQ) a.units = [t.slice(0, 40)];
  if (step === 'unitexp' && !a.unitExperience) a.unitExperience = t.slice(0, 80);
  if (['icu', 'gyn', 'paed', 'ot', 'bmt'].includes(step)) {
    a[`${step}Detail`] = t.slice(0, 120);
    if (step === 'bmt') { const u = (a.units || []).filter((x) => x !== 'BMT' && x !== 'Transplant'); if (!NO.test(t)) u.push('BMT'); a.units = u.length ? u : ['General Ward']; }
    if ((step === 'gyn' || step === 'ot') && NO.test(t) && words <= 3) a.units = (a.units || []).filter((x) => x !== (step === 'gyn' ? 'Gynecology' : 'OT'));
  }
  if (step === 'current' && !isQ) a.current = t.slice(0, 60);
  if (step === 'preferred' || step === 'which' || step === 'relocate' || step === 'otstate') {
    const got = placesIn(t);
    if (got.length) {
      a.preferred = got.join(', ');
      if (step === 'relocate' || step === 'which') a.relocate = 'Yes';
    } else if (step === 'relocate') {
      if (NO.test(t)) { a.relocate = 'No'; s.step = 'reason'; return done(`${L('Okay, understood.', 'Sare andi.')} ${Q.reason[i]}`); }
      if (YES.test(t)) { a.relocate = 'Yes'; s.step = 'which'; return done(`${L('Thank you.', 'Thank you andi.')} ${Q.which[i]} (${places()})`); }
      return ask('relocate');
    } else if (step === 'otstate') {
      a.otState = /any|anywhere|all|yes|avunu/i.test(t) ? 'Any of the three' : t.slice(0, 40);
    } else if (OTHER_PLACE.test(t) || (step === 'preferred' && !isQ && !/any ?where|any location|ekkadaina/i.test(t))) {
      s.step = 'relocate'; a.asked = t.slice(0, 60);
      return done(`${L(`Currently our openings are in ${places()}.`, `Ippudu maa openings ${places()} lo unnayi.`)} ${Q.relocate[i]}`);
    } else if (step === 'preferred') a.preferred = t.slice(0, 60);
    else return ask(step);
  }
  if (step === 'reason') { a.relocate = `No - ${t.slice(0, 80)}`; if (!a.preferred) a.preferred = 'Not willing to relocate'; tell('Not willing to relocate'); return ask(nextStep(s), L('Noted, thank you.', 'Note chesanu.')); }
  if (step === 'noida') a.relocate = NO.test(t) ? 'Not to Greater Noida' : 'Yes';
  if (step === 'registration' && !a.registration) {
    if (NO.test(t)) a.registration = 'No – Nursing Council Registration not available';
    else if (YES.test(t) || /undi|registered|have/i.test(t)) a.registration = 'Yes – Nursing Council Registration available';
    else if (!isQ) a.registration = t.slice(0, 60);
  }
  if ((step === 'salary' || step === 'expected') && !isQ && (SALARYNUM.test(t) || /negotiable|as per|company|standard|fresher|cheppalenu|not (say|share)/i.test(t) || words <= 6)) a.salary = t.slice(0, 80);
  if (step === 'working') {
    const days = /\d+\s*(days?|months?|weeks?)/i.exec(d);
    if (NO.test(t) || /not working|left|resigned|ippudu ledu/i.test(t)) a.working = 'No';
    else if (!isQ) { a.working = 'Yes'; if (days) a.notice = days[0]; }
  }
  if (step === 'notice' && !a.notice && !isQ) a.notice = /^\s*\d+\s*$/.test(d) ? `${d.trim()} days` : t.slice(0, 40);
  if (step === 'negotiable' && !a.negotiable) a.negotiable = NO.test(t) || /fixed|kaadu/i.test(t) ? 'Not negotiable' : YES.test(t) || /negotiable|avutundi/i.test(t) ? 'Negotiable' : t.slice(0, 40);
  if (step === 'joining' && !a.joining && !isQ) a.joining = t.slice(0, 80);
  if (step === 'resume' && !a.resume) a.resume = 'Pending';

  if (JSON.stringify(a) === before && isQ) { s.questions.push(t.slice(0, 80)); tell(`Candidate question to confirm: "${t.slice(0, 100)}"`); return ask(pending(), L('Our recruitment team will confirm that.', 'Adi maa recruitment team confirm chestundi.')); }
  const ack = step === 'registration' ? (/^No/.test(a.registration || '') ? L('Okay, thank you for informing me.', 'Sare andi, thank you.') : L('Okay, thank you.', 'Sare andi, thank you.'))
    : step === 'resume' && a.resume === 'Pending' ? L('That is okay, you can share it when ready.', 'Parledu andi, ready ayyaka share cheyandi.')
      : L('Okay, noted.', 'Sare andi, note chesanu.');
  return ask(nextStep(s), ack);
}

module.exports = { handles, promoted, reply, matchesOf, readAnswers, openKeys, JOBS };

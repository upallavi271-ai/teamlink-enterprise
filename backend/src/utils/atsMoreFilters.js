// ---------------------------------------------------------------------------
// MORE FILTERS ON EVERY ATS SCREEN (founder 2026-12-09: "locations filter kuda vundali, hyd etc.. ilaaga filter pedithey, ey
// candidates list, clients list etc... mottham related info natha raavali"; "employment type - full time / part time";
// "number of positions"; "freshers, experienced, immediate joiners").
//
// Query parameters (all optional, every one only NARROWS what the screen already allows):
//   city       csv of cities ("Hyderabad,Bengaluru")  - a candidate who LIVES there, OR a job / client that is THERE (founder: either)
//   positions  csv of bands: 1 | 2-5 | 6-10 | 11+      - the requirement's number of openings
//   exp        fresher | experienced                    - experienceYears 0 / more than 0 (not filled = neither)
//   immediate  1                                         - notice period "Immediate ..." / "0 days", or "Available immediately"
//   expYears   csv of bands: 0-1 | 1-3 | 3-5 | 5-10 | 10+ | none  - years of experience (founder 2026-12-09: "experience ithey enni
//              experience etc... filters"); the same bands as the Candidates page's Experience band (0-1 = under 1 year, 1-3 = 1 to
//              under 3 ...); none = not recorded
//   expFrom / expTo  years, both ends included        - your own From-To years (a profile with no experience recorded is left out)
//   locCur     csv of cities                             - the person's CURRENT location, read exactly as the Candidates page reads it
//   locPref    csv of cities                             - one of the person's PREFERRED locations (utils/candidateFilters.js cityOf /
//              citiesOf: the same city list and spellings); on the job screens = the requirements / clients / interviews of
//              such people (founder 2026-12-09: "current location lo hyd pettina, preferred location lo hyd, chennai ilaa yedhi
//              pettina, dhaani related reqs ey vasthunnai, same alaagey ... clients & reqs, reports, dashboard, interview calendar")
//              A BDE never filters on where a person lives (candidateFilters PRIVATE_KEYS): parse(q, user) drops both for them.
//   jobType    (employment type) is the screens' own existing parameter (utils/atsProfile.js hiringTypeOf): Full Time, Part Time ...
//
// cityOf(text) reads ONE city out of what people type: "KPHB", "Kukatpally", "hydrabad", "Plot 99, Jubilee Hills, Hyderabad,
// Telangana" are all Hyderabad; "Banglore" is Bengaluru. A job's city is its own location, else its client's (requirements rarely
// carry one). The index is read once and kept 3 minutes.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const CF = require('./candidateFilters');
const { hiringTypeOf } = require('./atsProfile');

const ALIASES = {
  Hyderabad: ['hyderabad', 'hydrabad', 'hyderbad', 'hyderabadh', 'hyd', 'secunderabad', 'secundrabad', 'kphb', 'kbhp', 'kphp', 'kphb colony', 'kukatpally', 'kukatpalli',
    'ameerpet', 'madhapur', 'uppal', 'lb nagar', 'l b nagar', 'gachibowli', 'miyapur', 'jntu', 'jntuh', 'sr nagar', 's r nagar', 'medchal', 'kompally', 'kondapur',
    'dilsukhnagar', 'dilsukh nagar', 'balanagar', 'bala nagar', 'alwal', 'begumpet', 'bachupally', 'bachupalli', 'nizampet', 'lingampally', 'lingampalli', 'ghatkesar',
    'tolichowki', 'toli chowki', 'mehdipatnam', 'mehadhipatnam', 'mehidipatnam', 'chintal', 'shamshabad', 'beeramguda', 'manikonda', 'hayathnagar', 'hayath nagar',
    'santhosh nagar', 'santosh nagar', 'patancheru', 'patancheruvu', 'moosapet', 'moinabad', 'maisammaguda', 'doolapally', 'dulapally', 'jubilee hills', 'banjara hills',
    'hitech city', 'hitec city', 'hi tech city', 'ecil', 'sainikpuri', 'boduppal', 'chandanagar', 'chanda nagar', 'jeedimetla', 'nagole', 'vanasthalipuram', 'kokapet',
    'narsingi', 'kothapet', 'malakpet', 'kachiguda', 'abids', 'himayatnagar', 'nampally', 'attapur', 'rajendranagar', 'rajendra nagar', 'bowenpally', 'tarnaka',
    'habsiguda', 'nacharam', 'kapra', 'peerzadiguda', 'bhel', 'ramachandrapuram', 'shaikpet', 'yousufguda', 'erragadda', 'borabanda', 'quthbullapur', 'suchitra',
    'bolarum', 'trimulgherry', 'saroornagar', 'champapet', 'charminar', 'gandipet', 'financial district', 'gajularamaram', 'pragathi nagar', 'nallagandla', 'kismatpur',
    'chaitanyapuri', 'kukatpally housing board', 'madinaguda', 'hafeezpet', 'serilingampally', 'mettuguda', 'malkajgiri', 'neredmet', 'lalaguda', 'mallapur'],
  Bengaluru: ['bengaluru', 'bangalore', 'bengulour', 'bangalour', 'banglore', 'bangaluru', 'bengaluru urban', 'bangalore urban', 'blr', 'yelahanka', 'whitefield',
    'electronic city', 'marathahalli', 'koramangala', 'hsr layout', 'btm layout', 'jayanagar', 'hebbal'],
  Mumbai: ['mumbai', 'mumbai city', 'bombay', 'navi mumbai', 'mumbai suburban', 'andheri'],
  Delhi: ['delhi', 'new delhi', 'delhi ncr', 'ncr'],
  Visakhapatnam: ['visakhapatnam', 'vishakhapatnam', 'vishakapatnam', 'visakapatnam', 'vizag', 'vishakhapatanam'],
  Gurugram: ['gurugram', 'gurgaon'],
  Noida: ['noida', 'greater noida'],
  Puducherry: ['puducherry', 'pondicherry', 'pondy'],
  Kochi: ['kochi', 'cochin', 'ernakulam'],
  Mysuru: ['mysuru', 'mysore'],
  Mangaluru: ['mangaluru', 'mangalore'],
  Hubballi: ['hubballi', 'hubli'],
  Belagavi: ['belagavi', 'belgaum'],
  Kalaburagi: ['kalaburagi', 'gulbarga'],
  Tiruchirappalli: ['tiruchirappalli', 'trichy', 'tiruchirapalli'],
  Rajahmundry: ['rajahmundry', 'rajamahendravaram', 'rajamundry'],
  Vijayawada: ['vijayawada', 'bezawada', 'vijayawda'],
  Chennai: ['chennai', 'madras'],
  Kolkata: ['kolkata', 'calcutta'],
  Pune: ['pune', 'poona', 'pimpri', 'chinchwad', 'pimpri chinchwad', 'hinjewadi'],
  Remote: ['wfh', 'remote', 'work from home', 'work from home wfh'],
};
// other cities and towns, by their own name (so a street address that names one is read too)
const TOWNS = ['Warangal', 'Karimnagar', 'Khammam', 'Nalgonda', 'Nizamabad', 'Mahabubnagar', 'Mancherial', 'Siddipet', 'Sangareddy', 'Suryapet', 'Adilabad',
  'Kurnool', 'Guntur', 'Nellore', 'Tirupati', 'Kakinada', 'Kadapa', 'Proddatur', 'Anantapur', 'Ongole', 'Eluru', 'Bhimavaram', 'Srikakulam', 'Vizianagaram',
  'Chittoor', 'Nandyal', 'Amalapuram', 'Machilipatnam', 'Tenali', 'Addanki', 'Ahmedabad', 'Jaipur', 'Lucknow', 'Indore', 'Bhopal', 'Nagpur', 'Coimbatore',
  'Madurai', 'Salem', 'Vellore', 'Erode', 'Tirunelveli', 'Thanjavur', 'Patna', 'Bhubaneswar', 'Chandigarh', 'Mohali', 'Ghaziabad', 'Faridabad', 'Kanpur',
  'Surat', 'Vadodara', 'Rajkot', 'Nashik', 'Thane', 'Aurangabad', 'Kolhapur', 'Solapur', 'Sangli', 'Nanded', 'Amravati', 'Dehradun', 'Roorkee', 'Agra',
  'Varanasi', 'Meerut', 'Bareilly', 'Gorakhpur', 'Guwahati', 'Raipur', 'Ranchi', 'Jamshedpur', 'Dumka', 'Neemuch', 'Ludhiana', 'Jabalpur', 'Gwalior',
  'Udaipur', 'Palakkad', 'Thrissur', 'Kozhikode', 'Thiruvananthapuram', 'Bidar', 'Davanagere', 'Shivamogga', 'Tumakuru', 'Srinagar', 'Jammu'];
ALIASES.Warangal = ['warangal', 'hanamkonda', 'hanumakonda', 'kazipet'];
ALIASES.Kadapa = ['kadapa', 'cuddapah', 'ysr kadapa'];
ALIASES.Thiruvananthapuram = ['thiruvananthapuram', 'trivandrum'];
TOWNS.forEach((t) => { if (!ALIASES[t]) ALIASES[t] = [t.toLowerCase()]; });
// state / region names: a value that is only one of these names no city
const STATES = new Set(['andhra pradesh', 'ap', 'telangana', 'ts', 'tg', 'karnataka', 'tamil nadu', 'tamilnadu', 'kerala', 'maharashtra', 'maharastra', 'gujarat',
  'rajasthan', 'west bengal', 'westbengal', 'wb', 'odisha', 'orissa', 'bihar', 'jharkhand', 'uttar pradesh', 'up', 'madhya pradesh', 'mp', 'punjab', 'haryana',
  'himachal pradesh', 'uttarakhand', 'assam', 'goa', 'chhattisgarh', 'jammu and kashmir', 'india', 'any', 'anywhere', 'pan india', 'hybrid', 'na', 'n a', 'nil', 'none',
  'not mentioned', 'other', 'others', 'abroad', 'overseas']);

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
const ALIAS = new Map();
Object.entries(ALIASES).forEach(([city, list]) => { ALIAS.set(norm(city), city); list.forEach((a) => ALIAS.set(norm(a), city)); });
const ALIAS_KEYS = [...ALIAS.keys()].filter((k) => k.length >= 3).sort((a, b) => b.length - a.length);
const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

const cityCache = new Map();
function cityOf(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (cityCache.has(raw)) return cityCache.get(raw);
  let out = null;
  const whole = norm(raw);
  if (ALIAS.has(whole)) out = ALIAS.get(whole);
  if (!out) {
    // "KPHB, Hyderabad" / "Hyderabad - KPHB": the first part that is a known place
    const parts = raw.split(/[,/|;()\-–]+/).map(norm).filter(Boolean);
    const hit = parts.find((p) => ALIAS.has(p));
    if (hit) out = ALIAS.get(hit);
    // an address: a known place anywhere in it, as a whole word (longest name first)
    if (!out) {
      const padded = ` ${whole} `;
      const k = ALIAS_KEYS.find((key) => padded.includes(` ${key} `));
      if (k) out = ALIAS.get(k);
    }
    // a short plain place name we do not list (Nagpur, Kurnool, Warangal ...): itself; never a state, never an address
    if (!out && parts.length === 1 && !/\d/.test(raw) && whole.length >= 3 && whole.length <= 24 && whole.split(' ').length <= 3 && !STATES.has(whole)) out = titleCase(whole);
  }
  if (cityCache.size > 20000) cityCache.clear();
  cityCache.set(raw, out);
  return out;
}

// ---- the other three ------------------------------------------------------------------------------------------------
const BANDS = ['1', '2-5', '6-10', '11+'];
function bandOf(openings) {
  const n = Number(openings);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n <= 1) return '1';
  if (n <= 5) return '2-5';
  if (n <= 10) return '6-10';
  return '11+';
}
const IMMEDIATE = /\b(imm?[ei]d[ia]+[dt]e?l?y?|imm?ediate|imidiate|immidiate|immediadte|immediatly|immediately|join(ing)? now|available now)\b|^\s*0+\s*(days?|d)?\s*$|^\s*(nil|none|no notice|not applicable)\s*$/i;
const isImmediate = (notice, availability) => IMMEDIATE.test(String(notice || '')) || /immediate/i.test(String(availability || ''));
// one rule for "Immediate joiners" and the Notice period's Immediate band, so the two counts always agree (2026-12-09)
const immOf = (c) => isImmediate(c.noticePeriod, c.availability) || CF.noticeBandOf(c.noticePeriod) === 'imm';
// years of experience: the same bands as routes/candidates.js expBandOf
const YEAR_BANDS = [['0-1', 0, 1], ['1-3', 1, 3], ['3-5', 3, 5], ['5-10', 5, 10], ['10+', 10, Infinity]];
const YEAR_KEYS = [...YEAR_BANDS.map((b) => b[0]), 'none'];
const NOTICE_KEYS = ['imm', 'd15', 'd30', 'd60', 'd90', 'gt90', 'serving', 'none'];
const yearsOf = (y) => {
  if (y === null || y === undefined || y === '') return null;
  const n = Number(y);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const yearBandOf = (n) => {
  if (n === null || n === undefined) return 'none';
  const b = YEAR_BANDS.find(([, lo, hi]) => n >= lo && n < hi);
  return b ? b[0] : 'none';
};
const expOf = (years) => {
  if (years === null || years === undefined || years === '') return null;
  const n = Number(years);
  if (!Number.isFinite(n)) return null;
  return n <= 0 ? 'fresher' : 'experienced';
};

// ---- the parameters --------------------------------------------------------------------------------------------------
const csv = (v) => String(Array.isArray(v) ? v.join(',') : (v === undefined || v === null ? '' : v)).split(',').map((x) => x.trim()).filter(Boolean);
function parse(q = {}, user = null) {
  const f = {};
  // where a person lives / wants to work: the Candidates page's own rule and right (a BDE never filters on it)
  const priv = !user || (() => { try { return CF.rightsOf(user).priv; } catch { return false; } })();
  if (priv) {
    const cur = csv(q.locCur).slice(0, 50).map((x) => x.toLowerCase());
    if (cur.length) f.locCur = new Set(cur);
    const pref = csv(q.locPref).slice(0, 50).map((x) => x.toLowerCase());
    if (pref.length) f.locPref = new Set(pref);
  }
  const loc = csv(q.city).slice(0, 50).map((x) => cityOf(x) || x);
  if (loc.length) f.location = new Set(loc.map((x) => x.toLowerCase()));
  const pos = csv(q.positions).filter((b) => BANDS.includes(b));
  if (pos.length && pos.length < BANDS.length) f.positions = new Set(pos);
  const exp = csv(q.exp).map((x) => x.toLowerCase()).filter((x) => ['fresher', 'experienced'].includes(x));
  if (exp.length === 1) f.exp = exp[0];
  if (['1', 'yes', 'true'].includes(String(q.immediate || '').toLowerCase())) f.immediate = true;
  // NOTICE PERIOD (founder 2026-12-09): the Candidates page's bands (utils/candidateFilters.js noticeBandOf)
  const nb = csv(q.noticeIn).filter((b) => NOTICE_KEYS.includes(b));
  if (nb.length && nb.length < NOTICE_KEYS.length) f.noticeIn = new Set(nb);
  const yb = csv(q.expYears).filter((b) => YEAR_KEYS.includes(b));
  if (yb.length && yb.length < YEAR_KEYS.length) f.expYears = new Set(yb);
  const num = (v) => (v === undefined || v === null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
  const from = num(q.expFrom); const to = num(q.expTo);
  if (from !== null) f.expFrom = from;
  if (to !== null) f.expTo = to;
  const jt = csv(q.jobType).map(hiringTypeOf).filter(Boolean);
  if (jt.length) f.jobType = new Set(jt);
  return f;
}
const yearsSet = (f) => !!(f && (f.expYears || f.expFrom !== undefined || f.expTo !== undefined));
const any = (f) => !!(f && (f.location || f.positions || f.exp || f.immediate || f.noticeIn || f.jobType || f.locCur || f.locPref || yearsSet(f)));
const candidateOnly = (f) => !!(f && (f.exp || f.immediate || f.noticeIn || f.locCur || f.locPref || yearsSet(f)));
// the person's own facts: freshers / experienced, immediate joiner, years of experience (band and From-To)
function personOk(f, c) {
  if (f.exp && c.exp !== f.exp) return false;
  if (f.immediate && !c.imm) return false;
  if (f.noticeIn && !f.noticeIn.has(c.nb || 'none')) return false;
  if (f.locCur && !(c.cur && f.locCur.has(c.cur.toLowerCase()))) return false;
  if (f.locPref && !(c.pref || []).some((x) => f.locPref.has(x.toLowerCase()))) return false;
  if (f.expYears && !f.expYears.has(yearBandOf(c.yrs))) return false;
  if ((f.expFrom !== undefined || f.expTo !== undefined) && (c.yrs === null || c.yrs === undefined
    || (f.expFrom !== undefined && c.yrs < f.expFrom) || (f.expTo !== undefined && c.yrs > f.expTo))) return false;
  return true;
}

// ---- the index -------------------------------------------------------------------------------------------------------
const MAX_AGE = 3 * 60 * 1000;
let IDX = null; let IDX_AT = 0; let IDX_P = null;
const ROLL_TYPE = { 'full time': 'Full Time', 'part time': 'Part Time', 'on roll': 'On Roll' };
const rollTypeOf = (v) => ROLL_TYPE[String(v || '').trim().toLowerCase()] || null;
// the type of one person on one requirement: what was marked when they joined (On Roll also keeps the requirement's own type), else the requirement's
function appTypeOk(ix, f, candidateId, requirementId) {
  const t = ix.typesOfApp.get(`${candidateId}|${requirementId}`);
  if (t && f.jobType.has(t)) return true;
  if (t && t !== 'On Roll') return false;
  return f.jobType.has((ix.req.get(requirementId) || {}).type);
}
// a requirement's types: its own, and those somebody joined it as
const reqTypeOk = (ix, f, requirementId) => f.jobType.has((ix.req.get(requirementId) || {}).type) || [...(ix.joinTypesOfReq.get(requirementId) || [])].some((t) => f.jobType.has(t));
// marked on a joining now: the next answer reads it at once
function touch() { IDX = null; IDX_AT = 0; }
async function build() {
  const [cands, reqs, clients, apps, recs] = await Promise.all([
    prisma.candidate.findMany({ select: { id: true, location: true, preferredLocation: true, experienceYears: true, noticePeriod: true, availability: true, preferredEmploymentType: true } }),
    prisma.requirement.findMany({ select: { id: true, location: true, clientId: true, openings: true, employmentType: true } }),
    prisma.client.findMany({ select: { id: true, location: true, billingAddress: true } }),
    prisma.application.findMany({ select: { id: true, candidateId: true, requirementId: true, rollStatus: true } }),
    // the Joining record's own Employment type (it starts as the requirement's, so only a different one says something)
    prisma.$queryRawUnsafe('SELECT "applicationId", "employmentType" FROM "JoiningRecord" WHERE "employmentType" IS NOT NULL').catch(() => []),
  ]);
  const client = new Map(clients.map((c) => [c.id, { city: cityOf(c.location) || cityOf(c.billingAddress) }]));
  const req = new Map(reqs.map((r) => [r.id, { city: cityOf(r.location) || ((client.get(r.clientId) || {}).city) || null, clientId: r.clientId, band: bandOf(r.openings), type: hiringTypeOf(r.employmentType) || null }]));
  const cand = new Map(cands.map((c) => [c.id, { city: cityOf(c.location), exp: expOf(c.experienceYears), imm: immOf(c), nb: immOf(c) ? 'imm' : CF.noticeBandOf(c.noticePeriod), yrs: yearsOf(c.experienceYears), cur: CF.cityOf(c.location), pref: CF.citiesOf(c.preferredLocation), type: hiringTypeOf(c.preferredEmploymentType) || null }]));
  const reqsOfCand = new Map(); const candsOfReq = new Map();
  // JOINED AS FULL TIME / PART TIME / ON ROLL (founder 2026-12-10: "candidate full time ga join ayithe, dashboard dropdown automatic ga update
  // avvaali"): what was marked on the joining counts as that application's type, beside the requirement's own
  const typesOfApp = new Map(); const joinTypesOfReq = new Map();
  const recType = new Map(recs.map((r) => [r.applicationId, hiringTypeOf(r.employmentType)]).filter(([, t]) => t && t !== 'Full Time'));
  const key2 = (candidateId, requirementId) => `${candidateId}|${requirementId}`;
  apps.forEach((a) => {
    if (!reqsOfCand.has(a.candidateId)) reqsOfCand.set(a.candidateId, []);
    reqsOfCand.get(a.candidateId).push(a.requirementId);
    const t = rollTypeOf(a.rollStatus) || recType.get(a.id) || null;
    if (t) {
      typesOfApp.set(key2(a.candidateId, a.requirementId), t);
      if (!joinTypesOfReq.has(a.requirementId)) joinTypesOfReq.set(a.requirementId, new Set());
      joinTypesOfReq.get(a.requirementId).add(t);
    }
    if (!candsOfReq.has(a.requirementId)) candsOfReq.set(a.requirementId, []);
    candsOfReq.get(a.requirementId).push(a.candidateId);
  });
  const reqsOfClient = new Map();
  reqs.forEach((r) => { if (!reqsOfClient.has(r.clientId)) reqsOfClient.set(r.clientId, []); reqsOfClient.get(r.clientId).push(r.id); });
  return { cand, req, client, reqsOfCand, candsOfReq, reqsOfClient, apps, typesOfApp, joinTypesOfReq };
}
async function index({ fresh = false } = {}) {
  if (!fresh && IDX && Date.now() - IDX_AT < MAX_AGE) return IDX;
  if (!IDX_P) {
    IDX_P = build().then((x) => { IDX = x; IDX_AT = Date.now(); return x; }).finally(() => { IDX_P = null; });
  }
  // a stale copy answers at once while the new one is read (the first read waits)
  if (IDX && !fresh) return IDX;
  return IDX_P;
}
const inLoc = (f, city) => !!city && f.location.has(city.toLowerCase());

// ---- the predicates (sync once the index is read) --------------------------------------------------------------------
// A person on a requirement (an application row): the person's own facts, the job's facts; location = either.
function appOk(ix, f, candidateId, requirementId) {
  if (!any(f)) return true;
  const c = ix.cand.get(candidateId) || {};
  const r = ix.req.get(requirementId) || {};
  if (!personOk(f, c)) return false;
  if (f.positions && !f.positions.has(r.band)) return false;
  if (f.jobType && !appTypeOk(ix, f, candidateId, requirementId)) return false;
  if (f.location && !inLoc(f, c.city) && !inLoc(f, r.city)) return false;
  return true;
}
// A candidate (the Candidates list): lives there, or is on a job there; positions / employment type = on a job of that kind.
// The job filters are met by ONE of their jobs together (Hyderabad + 2-5 positions = a 2-5 job, and they live in Hyderabad or that job is there).
function candOk(ix, f, candidateId) {
  if (!any(f)) return true;
  const c = ix.cand.get(candidateId) || {};
  if (!personOk(f, c)) return false;
  const reqs = ix.reqsOfCand.get(candidateId) || [];
  if (!f.positions && !f.jobType) return !f.location || inLoc(f, c.city) || reqs.some((id) => inLoc(f, (ix.req.get(id) || {}).city));
  if (reqs.some((id) => appOk(ix, f, candidateId, id))) return true;
  // the type the person asked for on their own record (Full Time is what every record starts with, so it says nothing by itself)
  return !!(f.jobType && !f.positions && c.type && c.type !== 'Full Time' && f.jobType.has(c.type)
    && (!f.location || inLoc(f, c.city)));
}
// A requirement: its own city (else its client's) and size; fresher / immediate / years = it has at least one such person on it.
function reqOk(ix, f, requirementId) {
  if (!any(f)) return true;
  const r = ix.req.get(requirementId) || {};
  if (f.positions && !f.positions.has(r.band)) return false;
  if (f.jobType && !reqTypeOk(ix, f, requirementId)) return false;
  if (f.location && !inLoc(f, r.city)) return false;
  if (candidateOnly(f)) {
    const people = ix.candsOfReq.get(requirementId) || [];
    if (!people.some((cid) => personOk(f, ix.cand.get(cid) || {}))) return false;
  }
  return true;
}
// A client: its own city, or one of its requirements is there; positions = it has a requirement of that size.
function clientOk(ix, f, clientId) {
  if (!any(f)) return true;
  const reqs = ix.reqsOfClient.get(clientId) || [];
  const ownCity = f.location && inLoc(f, (ix.client.get(clientId) || {}).city);
  const rest = { positions: f.positions, jobType: f.jobType, exp: f.exp, immediate: f.immediate, expYears: f.expYears, expFrom: f.expFrom, expTo: f.expTo, locCur: f.locCur, locPref: f.locPref };
  Object.keys(rest).forEach((k) => { if (rest[k] === undefined) delete rest[k]; });
  if (!any(rest)) return !f.location || ownCity || reqs.some((id) => inLoc(f, (ix.req.get(id) || {}).city));
  // ONE of its requirements meets the other filters together (Freshers + 2-5 positions = a 2-5 job with a fresher on it),
  // and for Location: the client is in that city, or that same job is
  return reqs.some((id) => reqOk(ix, rest, id) && (!f.location || ownCity || inLoc(f, (ix.req.get(id) || {}).city)));
}
// the ids for a Prisma "where" (the lists that filter in the database)
async function idsWhere(f, kind) {
  const ix = await index();
  if (kind === 'candidate') return [...ix.cand.keys()].filter((id) => candOk(ix, f, id));
  if (kind === 'requirement') return [...ix.req.keys()].filter((id) => reqOk(ix, f, id));
  if (kind === 'client') return [...ix.client.keys()].filter((id) => clientOk(ix, f, id));
  if (kind === 'application') return ix.apps.filter((a) => appOk(ix, f, a.candidateId, a.requirementId)).map((a) => a.id);
  return [];
}

// ---- the choices -----------------------------------------------------------------------------------------------------
// the parameters of each dropdown: its own choices are counted with every OTHER filter on
const OWN = { location: ['city'], cur: ['locCur'], pref: ['locPref'], positions: ['positions'], exp: ['exp'], immediate: ['immediate', 'noticeIn'], notice: ['immediate', 'noticeIn'], years: ['expYears', 'expFrom', 'expTo'], type: ['jobType'] };
// the ATS Dashboard's filters (founder 2026-12-10: every dropdown only what relates to the picked filters): which people / requirements each
// dropdown counts. null = nothing is picked.
async function dashViews(user, dash, ix0) {
  const nar = await require('./atsHome').narrowTo(user, dash); // eslint-disable-line global-require
  if (!nar) return null;
  const rows = nar.rows(['more', 'jobType']);
  const reqs = nar.reqs(['more', 'jobType']);
  const memo = new Map();
  return (which) => {
    const own = (OWN[which] || []).filter((k) => dash[k]);
    const mk = own.join('|');
    if (memo.has(mk)) return memo.get(mk);
    const q = { ...dash };
    own.forEach((k) => { delete q[k]; });
    const mf = parse(q, user);
    const cand = new Map();
    rows.forEach((a) => { if (ix0.cand.has(a.candidateId) && appOk(ix0, mf, a.candidateId, a.requirementId)) cand.set(a.candidateId, ix0.cand.get(a.candidateId)); });
    const req = new Map(reqs.filter((r) => ix0.req.has(r.id) && reqOk(ix0, mf, r.id)).map((r) => [r.id, ix0.req.get(r.id)]));
    const client = new Map([...req.values()].map((r) => r.clientId).filter((id) => id && ix0.client.has(id)).map((id) => [id, ix0.client.get(id)]));
    const out = { cand, req, client };
    memo.set(mk, out);
    return out;
  };
}
async function options(user = null, { candidateIds = null, dash = null } = {}) {
  const ix0 = await index();
  // ONE OR MORE CANDIDATES PICKED (founder 2026-12-09: "ee candidate ni select chesa, remaining filters anni ee candidate ki sambandhinchinavey
  // raavali"): only those people, the requirements they are on and those requirements' clients
  let ix = ix0;
  if (candidateIds && candidateIds.length) {
    const cand = new Map(candidateIds.filter((id) => ix0.cand.has(id)).map((id) => [id, ix0.cand.get(id)]));
    const reqIds = new Set(candidateIds.flatMap((id) => ix0.reqsOfCand.get(id) || []));
    const req = new Map([...reqIds].filter((id) => ix0.req.has(id)).map((id) => [id, ix0.req.get(id)]));
    const clientIds = new Set([...req.values()].map((r) => r.clientId).filter(Boolean));
    const client = new Map([...clientIds].filter((id) => ix0.client.has(id)).map((id) => [id, ix0.client.get(id)]));
    ix = { ...ix0, cand, req, client };
  }
  const narrowed = dash && Object.keys(dash).length ? await dashViews(user, dash, ix0) : null;
  const of = narrowed || (() => ix);
  const few = !!narrowed || ix !== ix0;
  const priv = !user || (() => { try { return CF.rightsOf(user).priv; } catch { return false; } })();
  // Current / Preferred location: the Candidates page's cities, with how many people each (top 200, as there)
  const curN = new Map(); const prefN = new Map();
  if (priv) {
    of('cur').cand.forEach((c) => { if (c.cur) curN.set(c.cur, (curN.get(c.cur) || 0) + 1); });
    of('pref').cand.forEach((c) => { (c.pref || []).forEach((x) => prefN.set(x, (prefN.get(x) || 0) + 1)); });
  }
  const listOf = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 200).map(([value, count]) => ({ value, label: value, count }));
  const n = new Map();
  const add = (city) => { if (city) n.set(city, (n.get(city) || 0) + 1); };
  const here = of('location');
  here.cand.forEach((c) => add(c.city));
  here.req.forEach((r) => add(r.city));
  here.client.forEach((c) => add(c.city));
  const locations = [...n.entries()].filter(([, c]) => c >= (few ? 1 : 2)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 300).map(([value, count]) => ({ value, label: value, count }));
  const bandN = new Map(); of('positions').req.forEach((r) => { if (r.band) bandN.set(r.band, (bandN.get(r.band) || 0) + 1); });
  let fresher = 0; let experienced = 0; let immediate = 0; const yearN = new Map(); const noticeN = new Map();
  of('exp').cand.forEach((c) => { if (c.exp === 'fresher') fresher += 1; else if (c.exp === 'experienced') experienced += 1; });
  of('notice').cand.forEach((c) => {
    if (c.imm) immediate += 1;
    noticeN.set(c.nb || 'none', (noticeN.get(c.nb || 'none') || 0) + 1);
  });
  of('years').cand.forEach((c) => { const yb = yearBandOf(c.yrs); yearN.set(yb, (yearN.get(yb) || 0) + 1); });
  const typeReqs = [...of('type').req.keys()];
  return {
    narrowed: few, // the screen then leaves out the choices with nothing behind them
    locations,
    positions: BANDS.map((b) => ({ value: b, label: b === '1' ? '1 position' : `${b} positions`, count: bandN.get(b) || 0 })),
    exp: [{ value: 'fresher', label: 'Freshers', count: fresher }, { value: 'experienced', label: 'Experienced', count: experienced }],
    immediate,
    notice: NOTICE_KEYS.map((k) => ({ value: k, label: CF.NOTICE_LABELS[k] || k, count: noticeN.get(k) || 0 })),
    ...(priv ? { curLocations: listOf(curN), prefLocations: listOf(prefN) } : {}),
    expYears: YEAR_KEYS.map((b) => ({ value: b, label: b === 'none' ? 'Not recorded' : `${b} years`, count: yearN.get(b) || 0 })),
    // with how many requirements carry each, or had somebody join as it (Part Time reads a small number today - honest, not broken)
    employmentTypes: (require('./atsVocab').EMPLOYMENT_TYPES || ['Full Time', 'Part Time', 'Contract', 'Temporary', 'Internship']) // eslint-disable-line global-require
      .map((t) => ({ value: t, label: t, count: typeReqs.filter((id) => reqTypeOk(ix0, { jobType: new Set([hiringTypeOf(t)]) }, id)).length })),
  };
}

module.exports = { touch, cityOf, bandOf, isImmediate, expOf, yearBandOf, parse, any, candidateOnly, index, appOk, candOk, reqOk, clientOk, idsWhere, options, BANDS };

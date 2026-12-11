// ---------------------------------------------------------------------------
// ONE NAME FOR ONE CITY (moved out of utils/atsMoreFilters.js on 2026-12-11, so that the Current / Preferred location filters of
// utils/candidateFilters.js read places the same way: KPHB, Kukatpally and "Hydrabad" are Hyderabad; Banglore is Bengaluru).
//   cityOf(text)  the city a text names, or null (a state only, a street, nothing)
//   placeOf(text) the city, else a state by its proper name, else the first part of what was typed
// ---------------------------------------------------------------------------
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
    'chaitanyapuri', 'kukatpally housing board', 'madinaguda', 'hafeezpet', 'serilingampally', 'mettuguda', 'malkajgiri', 'neredmet', 'lalaguda', 'mallapur', 'ranga reddy', 'rangareddy', 'ranga reddy dist', 'medchal malkajgiri', 'hydrebad', 'banjarahills', 'banjara hills', 'jubileehills', 'gachibowly', 'mythrivanam', 'maitrivanam', 'mytrivanam', 'hyderbd', 'telangana hyderabad'],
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

const STATE_SAME = { uttarpradesh: 'Uttar Pradesh', andhrapradesh: 'Andhra Pradesh', madhyapradesh: 'Madhya Pradesh', maharastra: 'Maharashtra', tamilnadu: 'Tamil Nadu', westbengal: 'West Bengal', orissa: 'Odisha', ap: 'Andhra Pradesh', ts: 'Telangana', tg: 'Telangana', up: 'Uttar Pradesh', mp: 'Madhya Pradesh', wb: 'West Bengal' };
const placeOf = (text) => STATE_SAME[norm(text)] || cityOf(text) || null;

module.exports = { cityOf, placeOf };

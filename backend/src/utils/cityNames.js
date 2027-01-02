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
// Spellings and Hyderabad areas found on the live list (2027-01-02): each was showing as a place of its own.
const MORE_SPELLINGS = {
  Hyderabad: [
  'hyedrabadh', 'hydarabad', 'hydera ad', 'hyderaabad', 'hyerabad', 'secuendrabad', 'secunderbad', 'securendrabad', 'secuenderabad', 'securenbad', 'ammerpet', 'ameerapeta',
  'ameerepet', 'amirpeta', 'amreepet', 'amberpet', 'amberept', 'adibatla', 'adipatla', 'adikmet', 'ameenpur', 'bandlaguda', 'bandlaguda jagir', 'bahadurapally', 'bahadhurpally',
  'bhadhurpally', 'budvel', 'chandrayan gutta', 'chandrayanagutta', 'chandhanagar', 'chengicherla', 'cherlapally', 'cherelapally', 'chevella', 'chikadpally', 'chikadpalli',
  'chikkadapally', 'chikkadpally', 'chakadpally', 'chinthal', 'dammaiguda', 'dilshuknagar', 'dilsuknagar', 'dilushuknagar', 'dilusthnagar', 'doolaplly', 'dullapally', 'dundigal',
  'durgam cheruvu', 'film nagar', 'filmnagar', 'gandi maisamma', 'gandimaisama', 'gandimaisamma', 'gacchibowli', 'gachhibowli', 'hafispet', 'hasthinapuram', 'himayat nagar',
  'himayathnagar', 'hubsiguda', 'hitechcity', 'idpl', 'idpl colony', 'isnapur', 'jagathgiri gutta', 'jagathgirigutta', 'jagadgirigutta', 'jagadheergutta', 'jagatgiri gutta',
  'jagatgirigutta', 'jagathgirri gutta', 'jagthgirigutta', 'karmanghat', 'kbhb', 'kphd', 'kpbh', 'khpb', 'hphb', 'kukatapally', 'kukkatpally', 'kukutpalli', 'kukutaplly', 'kutakpally',
  'lbnagar', 'mallakpet', 'mallampet', 'masab tank', 'mastab tank', 'musab tank', 'mustab tank', 'medchel', 'medhipatnam', 'mehadipatnam', 'mehandipatanam', 'mehedhipatnam',
  'mehedipatam', 'mehidhipatnam', 'medipally', 'meerpet', 'meerpt', 'musheerabad', 'nanakramguda', 'nanakram guda', 'narayanaguda', 'panjagutta', 'punjagutta', 'raidurg',
  'ramanthapur', 'ramathhapur', 'rtc cross roads', 'rtc crossroads', 'rtc x road', 'sainik puri', 'sanathnagar', 'sanath nagar', 'santhoshnagar', 'shapur nagar', 'suraram',
  'tellapur', 'tharnaka', 'thukkuguda', 'tukkuguda', 'yusafguda', 'yusefguda', 'yousafguda', 'yousfguda', 'moula ali', 'mouali', 'shamshiguda', 'langar houz', 'laungerhouse',
  'nallakunta', 'khairatabad', 'khairthabad', 'khajaguda', 'khajagudha', 'kacheguda', 'kavadiguda', 'golconda', 'golkonda', 'golnaka', 'falaknuma', 'falknama', 'borbanda',
  'bownpally', 'bengumpet', 'beeramgudha', 'beerumguda', 'berramguda', 'berumguda', 'bhanjara hills', 'gagillapur', 'gatkesar', 'ghatesakar', 'ghateskar', 'erradaga', 'ferozguda',
  'bachpally', 'balanager', 'domadugu', 'jublee hills', 'jubliee hills', 'jublieehills', 'nijampet', 'narapally', 'narapalli', 'pashamylaram', 'pasa mylaram', 'pantancheruvu',
  'patanchervu', 'saidabad', 'sayeedabad', 'shameerpet', 'shamirpet', 'shamirpur', 'serilinganpally', 'serlingampally', 'ligampalliy', 'madhinaguda', 'madhinguda', 'madinagunda',
  'maniconda', 'marredpally', 'mosapeta', 'mossapet', 'moospet', 'nagol', 'vanasthalipur', 'sr nagra', 'sr negar', 'uppuguda', 'yapral', 'hydernagar', 'rc puram', 'aramghar',
  'asrao nagar', 'kandlakoya', 'kandalkoya',
  ],
  Bengaluru: ['bangulore', 'bengalore', 'bengalur', 'benglore', 'bengalaru'],
  Visakhapatnam: ['visakapatanam', 'visakhapatam', 'vishakapatanam', 'viskapatam', 'viskhapatnam'],
  Vijayawada: ['vijaywada', 'vijawada', 'viyawada', 'vja'],
  Gurugram: ['gurgon', 'gurrugram'],
  Kolkata: ['kolkatha', 'kokalta'],
  Chennai: ['cheenai'],
  Mangaluru: ['mangalour', 'manglore'],
  Puducherry: ['pandicherry', 'panducherry', 'pondicheery', 'pudicherry'],
  Rajahmundry: ['rajamendry', 'rajhamundry', 'rajmundry', 'rajumandry'],
  Warangal: ['warangel', 'wrangal', 'hanmakonda'],
  Adilabad: ['adhilabad'],
  Ahmedabad: ['ahemdabad', 'ahmadhabad'],
  Anantapur: ['ananthapur', 'anantpur', 'ananthapuram', 'ananthpur', 'anatapur', 'anathpur', 'anthapur'],
  Chittoor: ['chittor'],
  Tirupati: ['thirupathi', 'tirupathi', 'thirupati', 'trupati', 'tirpupati'],
  Madurai: ['madhurai'],
  Nandyal: ['nandhyala', 'nandyala', 'nandhayla'],
  Nizamabad: ['nizambad', 'nizzamabad'],
  Tumakuru: ['tumkur'],
  Bhubaneswar: ['bhuvaneshwar', 'buvaneshwar'],
  Dehradun: ['dehradhun'],
  Lucknow: ['luknow'],
  Mahabubnagar: ['mahaboobnagar', 'mahaboobnager', 'mahabub nagar'],
  Mancherial: ['mancheiryala'],
  Shivamogga: ['shimoga', 'shivamoga'],
  Karimnagar: ['karim nagar', 'karimangar', 'karminagar'],
  Sangareddy: ['sanga reddy'],
  Siddipet: ['siddipeta', 'sidhipet', 'sidhipeta'],
  Suryapet: ['surya pet'],
  Eluru: ['elluru'],
  Salem: ['selem'],
  Tirunelveli: ['thirunelveli'],
  Nashik: ['nasik'],
  Thrissur: ['thrisur'],
  Kozhikode: ['calicut'],
  Vadodara: ['vadodra'],
  Vizianagaram: ['vijayanagaram'],
  Anakapalle: ['anakapalle', 'anakapalli', 'anakapally'],
  Tiruppur: ['tiruppur', 'tirupur'],
  Kanyakumari: ['kanyakumari', 'kanniyakumari'],
  Jalandhar: ['jalandhar', 'jalandha'],
  Ahmednagar: ['ahmednagar', 'ahmadnagar'],
  // there is one in Telangana and one in Andhra Pradesh: kept under its own name, under neither Hyderabad nor Vijayawada
  Ibrahimpatnam: ['ibrahimpatnam', 'ibrahim patnam', 'ibbrahim patnam', 'ibbrahaimpatnam'],
  Kodad: ['kodad', 'kodada', 'kodhad', 'kodhada'],
  Jagtial: ['jagtial', 'jagitial'],
  Villupuram: ['villupuram', 'viluppuram', 'vilupuram'],
  Madanapalle: ['madanapalle', 'madhanapalli', 'madhanapally', 'madhanpally'],
};
Object.entries(MORE_SPELLINGS).forEach(([city, list]) => { ALIASES[city] = [...new Set([...(ALIASES[city] || [city.toLowerCase()]), ...list])]; });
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

const STATE_SAME = { andrapradhesh: 'Andhra Pradesh', andrapradesh: 'Andhra Pradesh', 'andra pradesh': 'Andhra Pradesh', 'anfhra pradesh': 'Andhra Pradesh', 'utter pradesh': 'Uttar Pradesh', jarkhand: 'Jharkhand', jarkand: 'Jharkhand', jharkand: 'Jharkhand', odisa: 'Odisha', odissa: 'Odisha', karntaka: 'Karnataka', chattisgarh: 'Chhattisgarh', uttrakhand: 'Uttarakhand', 'uttar khand': 'Uttarakhand', 'west bangal': 'West Bengal', mahasthra: 'Maharashtra', mahasthara: 'Maharashtra', gujarath: 'Gujarat', gijarat: 'Gujarat', hariyana: 'Haryana', tamilinadu: 'Tamil Nadu', madyapradesh: 'Madhya Pradesh', uttarpradesh: 'Uttar Pradesh', andhrapradesh: 'Andhra Pradesh', madhyapradesh: 'Madhya Pradesh', maharastra: 'Maharashtra', tamilnadu: 'Tamil Nadu', westbengal: 'West Bengal', orissa: 'Odisha', ap: 'Andhra Pradesh', ts: 'Telangana', tg: 'Telangana', up: 'Uttar Pradesh', mp: 'Madhya Pradesh', wb: 'West Bengal' };
const placeOf = (text) => STATE_SAME[norm(text)] || cityOf(text) || null;

module.exports = { cityOf, placeOf };

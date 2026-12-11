// ---------------------------------------------------------------------------
// WHICH STATE / DISTRICT / TOWN A CLIENT IS IN (founder 2026-12-11: "agreements lo anni address, locations unnai kadha, malli not given enti?"):
// the town its address (written from the signed agreement) names -> its district. The first line that fits wins, so the exact place stands
// before the big city ("Moinabad, Hyderabad" = Ranga Reddy). NAMED: clients with no address in the record, by their own name.
// Read-only: used only for the State / District / City filters (utils/clientPlaces.js); no client and no invoice is changed by it.
// ---------------------------------------------------------------------------
const T = 'Telangana'; const AP = 'Andhra Pradesh'; const KA = 'Karnataka'; const TN = 'Tamil Nadu'; const MH = 'Maharashtra';
const TOWNS = [
  // Telangana
  [T, 'Mahabubnagar', 'jadcherla|mahabubnagar|mahbubnagar'], [T, 'Suryapet', 'kodad'], [T, 'Yadadri Bhuvanagiri', 'bhongir|yadadri|deshmukhi'],
  [T, 'Hanumakonda', 'hanamkonda|hanumakonda|hanmakonda|kazipet'], [T, 'Warangal', 'warangal'], [T, 'Jogulamba Gadwal', 'gadwal|gadawalli'],
  [T, 'Khammam', 'khammam|sathupal+y'], [T, 'Karimnagar', 'karimnagar|huzurabad'], [T, 'Mancherial', 'mancherial'], [T, 'Siddipet', 'siddipet|gajwel'],
  [T, 'Nizamabad', 'nizamabad'], [T, 'Sangareddy', 'patancheru|pasha ?mylaram|gummadidala|sangareddy|inole|502319'],
  [T, 'Ranga Reddy', 'ranga ?reddy|moinabad|shamshabad|ibb?rah+impatnam|muchintal|meerpet|adibatla|batasingaram|jafferguda|yenkapally'],
  [T, 'Medchal-Malkajgiri', 'medchal|kandlakoya|keesara|dul+apal+y|dhulapally|kompally|maisammaguda|ghatkesar|bachupally|nizampet|gajularamaram|shamirpet|bhadurpalle|peerzadiguda|dundigal'],
  [T, 'Hyderabad', 'hyderabad|secunderabad|banjara hills|jubilee hills|kukatpally|begumpet|manikonda|malakpet|balanagar|kachiguda|chikk?adapally|film nagar|uppal|mehadipanam'],
  // Andhra Pradesh
  [AP, 'Sri Sathya Sai', 'hindupur'], [AP, 'Eluru', 'eluru|vatluru'], [AP, 'Krishna', 'krishna dist|krisha dist|gudlavalleru'],
  [AP, 'NTR', 'paritala|vijayawada|nandigama|tiruvuru|kethanakonda'], [AP, 'Tirupati', 'tirupati|srikalahasthi|sullurupeta|gudur'],
  [AP, 'Chittoor', 'chittoor|kuppam|muru?a?kampattu|murakambattu|murukambattu'], [AP, 'Kurnool', 'kurnool'], [AP, 'YSR Kadapa', 'proddatur|y\\.?s\\.?r dist|kadapa'],
  [AP, 'Guntur', 'guntur'], [AP, 'Prakasam', 'ongole'], [AP, 'Bapatla', 'bapatla|addanki'], [AP, 'Palnadu', 'narasaraopeta'],
  [AP, 'West Godavari', 'west godavari|bhimavaram|tadepalli ?gudem'], [AP, 'Kakinada', 'kakinada|surampalem'], [AP, 'Annamayya', 'rajampet|rayachoty'],
  [AP, 'East Godavari', 'rajamahendravaram|rajahmundry'], [AP, 'Dr. B.R. Ambedkar Konaseema', 'odalarevu|allavaram|amalapuram'],
  [AP, 'Anantapur', 'anantapur'], [AP, 'Vizianagaram', 'vizai?i?a?nagaram|s kota mandal'], [AP, 'Visakhapatnam', 'visakhapatnam|vizag'],
  // Karnataka
  [KA, 'Kodagu', 'coorg|kodagu|athur'], [KA, 'Belagavi', 'belagavi|belgaum'], [KA, 'Bidar', 'basava ?kalya'], [KA, 'Dakshina Kannada', 'mangaluru|mangalore'],
  [KA, 'Koppal', 'koppal|kidadhal|gingera'], [KA, 'Bengaluru', 'bengaluru|bangalore|banglore'],
  // Tamil Nadu
  [TN, 'Tirunelveli', 'tirunelveli'], [TN, 'Kancheepuram', 'kancheepuram|kanchipuram|sriperumbudur'], [TN, 'Chengalpattu', 'madhuran[dt]?h?a?gam|madhurandagam|madhuranadagam'],
  [TN, 'Perambalur', 'perambalur|siruvachur'], [TN, 'Salem', 'salem|deviyakurichi'], [TN, 'Vellore', 'vellore'], [TN, 'Krishnagiri', 'hosur'], [TN, 'Erode', 'erode'],
  [TN, 'Karur', 'karur'], [TN, 'Coimbatore', 'coimbatore'], [TN, 'Thoothukudi', 'tuticorin|thoothukudi|kovilpatti'], [TN, 'Chennai', 'chennai|ambattur'],
  // Maharashtra
  [MH, 'Thane', 'navi mumbai|shahapur|thane'], [MH, 'Buldhana', 'buldh?ana'], [MH, 'Solapur', 'solapur'], [MH, 'Nashik', 'nashik'], [MH, 'Ahilyanagar', 'kopargaon|ahmednagar'],
  [MH, 'Kolhapur', 'kolhapur|ichalkaranji'], [MH, 'Palghar', 'tarapur'], [MH, 'Yavatmal', 'yavatmal'], [MH, 'Nagpur', 'nagpur'], [MH, 'Mumbai', 'mumbai|kandivali'],
  // the rest
  ['Kerala', 'Idukki', 'idukki'], ['Kerala', 'Wayanad', 'wayanad'], ['Kerala', 'Kottayam', 'karikkat+oor|manimala'], ['Kerala', 'Thrissur', 'thrissur'],
  ['Gujarat', 'Ahmedabad', 'ahmedabad'], ['Gujarat', 'Bhavnagar', 'bhavnagar'], ['Gujarat', 'Vadodara', 'vadodara'],
  ['West Bengal', 'Murshidabad', 'murshidabad'], ['West Bengal', 'Paschim Bardhaman', 'asansol'], ['West Bengal', 'Howrah', 'howrah'], ['West Bengal', 'North 24 Parganas', 'barasat'],
  ['Madhya Pradesh', 'Neemuch', 'neemuch'], ['Madhya Pradesh', 'Jabalpur', 'jabalpur'], ['Madhya Pradesh', 'Chhindwara', 'chhindwara'], ['Madhya Pradesh', 'Sagar', 'sagar, madhya'],
  ['Uttar Pradesh', 'Meerut', 'meerut'], ['Uttar Pradesh', 'Gautam Buddha Nagar', 'noida'], ['Haryana', 'Gurugram', 'gurugram|gurgaon'],
  ['Rajasthan', 'Kota', 'kota ?- ?rajasthan'], ['Rajasthan', 'Jaipur', 'jaipur'], ['Jharkhand', 'Dumka', 'dumka'], ['Jharkhand', 'Ranchi', 'ranchi'], ['Odisha', 'Bargarh', 'barahagoda|bargarh'],
  ['Chhattisgarh', 'Bastar', 'jagdalpur'], ['Uttarakhand', 'Udham Singh Nagar', 'udham singh nagar|kashipur'], ['Bihar', 'Patna', 'patna'], ['Assam', 'Goalpara', 'goalpara'],
  ['Punjab', 'Mohali', 'mohali'], ['Puducherry', 'Puducherry', 'pondicherry|puducherry'],
].map(([state, district, re]) => ({ state, district, re: new RegExp(`(?<![a-z])(?:${re})`, 'i') }));

// the client's name starts with -> where it is (only clients whose record has no address)
const NAMED = [
  ['ACE Engineering', T, 'Medchal-Malkajgiri', 'Ghatkesar'], ['Aditya University', AP, 'Kakinada', 'Surampalem'], ['Arjun college', T, 'Ranga Reddy', 'Batasingaram'],
  ['Aurora College', T, 'Hyderabad', 'Hyderabad'], ['AVN', T, 'Ranga Reddy', 'Ibrahimpatnam'], ['Avanthi Institute', T, 'Ranga Reddy', 'Hyderabad'], ['Bapatla', AP, 'Bapatla', 'Bapatla'],
  ['Bhaskar Engineering', T, 'Ranga Reddy', 'Moinabad'], ['Brainware', 'West Bengal', 'North 24 Parganas', 'Barasat'], ['BVC Engineering', AP, 'Dr. B.R. Ambedkar Konaseema', 'Odalarevu'],
  ['BVRITW', T, 'Medchal-Malkajgiri', 'Bachupally'], ['CMR ', T, 'Medchal-Malkajgiri', 'Medchal'], ['Daripally', T, 'Khammam', 'Khammam'], ['DRK', T, 'Medchal-Malkajgiri', 'Bowrampet'],
  ['Ellanki', T, 'Sangareddy', 'Patancheru'], ['Geethanjali College', T, 'Medchal-Malkajgiri', 'Hyderabad'], ['Godavari Institute', AP, 'East Godavari', 'Rajahmundry'],
  ['Guru Nanak', T, 'Ranga Reddy', 'Ibrahimpatnam'], ['Institute of Aeronautical', T, 'Medchal-Malkajgiri', 'Dundigal'], ['J.B. Institute', T, 'Ranga Reddy', 'Moinabad'],
  ['KMIT', T, 'Hyderabad', 'Hyderabad'], ['Mahaveer', T, 'Hyderabad', 'Hyderabad'], ['Malla Reddy Institute', T, 'Medchal-Malkajgiri', 'Maisammaguda'], ['MLRIT', T, 'Medchal-Malkajgiri', 'Dundigal'],
  ['Mother Theresa', AP, 'Chittoor', 'Palamaner'], ['MRCET', T, 'Medchal-Malkajgiri', 'Maisammaguda'], ['Narsimha Reddy', T, 'Medchal-Malkajgiri', 'Maisammaguda'],
  ['Nova Institute', T, 'Ranga Reddy', 'Jafferguda'], ['P.V.K.K', AP, 'Anantapur', 'Anantapur'], ['Prathima Hospitals', T, 'Hyderabad', 'Kachiguda'], ['Rishi MS', T, 'Medchal-Malkajgiri', 'Hyderabad'],
  ['Shri Vishnu', AP, 'West Godavari', 'Bhimavaram'], ['Sreya', T, 'Hyderabad', 'Hyderabad'], ['SVS GROUP', T, 'Hanumakonda', 'Warangal'], ['TeamLink Consultants', T, 'Hyderabad', 'Hyderabad'],
  ['Vageswari', T, 'Karimnagar', 'Karimnagar'], ['VBIT', T, 'Medchal-Malkajgiri', 'Ghatkesar'], ['Vignan', T, 'Medchal-Malkajgiri', 'Ghatkesar'],
];

// c: { name, state, street, location, billingAddress, pincode } ; own = the state its record gives ('' = none) -> { state, district, city } ('' = not known)
function placeFromTable(c, own) {
  const text = [c.street, c.location].filter(Boolean).join(', ').replace(/\s+/g, ' ');
  const fit = (t) => TOWNS.find((x) => (!own || x.state === own) && x.re.test(t));
  const hit = fit(text) || fit(`${c.billingAddress || ''}`) || fit(`${c.name || ''}`);
  if (hit) return { state: own || hit.state, district: hit.district, city: '' };
  const n = NAMED.find(([name, st]) => String(c.name || '').toLowerCase().startsWith(name.toLowerCase()) && (!own || own === st));
  return n ? { state: own || n[1], district: n[2], city: n[3] } : { state: own || '', district: '', city: '' };
}

module.exports = { placeFromTable };

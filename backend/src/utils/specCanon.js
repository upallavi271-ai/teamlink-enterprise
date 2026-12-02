// ---------------------------------------------------------------------------
// SPECIALIZATION IN ONE CORRECT FORMAT (founder 2026-12-02: "vallu yela enter chesina, correct format lo theeskuney laaga arrange cheyyu" -
// however a recruiter, a sheet or the job portal writes it, it is saved the same way):
//   * the usual spellings of one branch share one name: cse / Cse / Computer Science and Engineering -> CSE, Electronics and
//     Communication -> ECE, AIML / Ai&Ml -> AI & ML, Bed -> B.Ed (Education), Staff Nurse / GNM -> Nursing ...
//   * anything else is tidied: spaces collapsed, a short all-letters word is an abbreviation (mpc -> MPC), other words start with a capital.
// canon(text) -> the saved form ('' / null stay empty). Used by the database hook (db.js: every Candidate save, from every door) and by the
// Specialization filter (routes/candidates.js), so the list and the record always read the same.
// ---------------------------------------------------------------------------
const SPEC_SAME = [
  [/^(cse|cs|c\.s\.e|computer science( and | & | )?(engineering|engg)?|computer science engineering|b\.?tech ?\(?cse\)?)$/i, 'CSE'],
  [/^(ece|e\.c\.e|electronics( and | & | )communications?( engineering| engg)?|electronics & communication engineering)$/i, 'ECE'],
  [/^(eee|electrical( and | & | )electronics( engineering| engg)?)$/i, 'EEE'],
  [/^(it|information technology)$/i, 'IT'],
  [/^(ai ?& ?ml|ai ?- ?ml|aiml|ai and ml|artificial intelligence( and | & )machine learning|cse ?\(?ai ?& ?ml\)?)$/i, 'AI & ML'],
  [/^(ai ?& ?ds|aids|ai and ds|artificial intelligence( and | & )data science)$/i, 'AI & DS'],
  [/^(mech|mechanical|mechanical engineering)$/i, 'Mechanical'],
  [/^(civil|civil engineering)$/i, 'Civil'],
  [/^(nursing|staff nurs(e|ing)|gnm|b\.?sc nursing)$/i, 'Nursing'],
  [/^(hr|human resources?|human resource management)$/i, 'HR'],
  [/^(maths|mathematics)$/i, 'Mathematics'],
  [/^b\.? ?ed\.?$/i, 'B.Ed (Education)'], // "Bed" is the teaching degree (founder 2026-12-02: "bed enti?")
  [/^m\.? ?ed\.?$/i, 'M.Ed (Education)'],
  [/^(obg|obgy|obgyn|ob ?& ?gy|obstetrics( and | & )gyn(a)?ecology)$/i, 'OBGY'],
];
const SMALL = /^(and|the|of|in|for|to|on|at|by|or)$/i;
// short forms written in capitals whatever the case they were typed in
const SHORT_FORMS = new Set(['cse', 'ece', 'eee', 'it', 'cs', 'ai', 'ml', 'ds', 'hr', 'mba', 'mca', 'bca', 'bba', 'bcom', 'mcom', 'msc', 'bsc', 'mpc', 'bpc', 'cec', 'mec', 'hec', 'mlt', 'dmlt', 'ent', 'dvl', 'obg', 'obgy', 'rmo', 'ot', 'icu', 'nicu', 'picu', 'ccu', 'er', 'mbbs', 'md', 'ms', 'dm', 'mch', 'dnb', 'bds', 'mds', 'bhms', 'bams', 'gnm', 'anm', 'iti', 'phd', 'ug', 'pg', 'qa', 'qc', 'rnd', 'sap', 'erp', 'ui', 'ux', 'iot', 'vlsi', 'cad', 'cam', 'hvac', 'ece', 'eie', 'ice', 'csm', 'csd', 'aiml', 'aids', 'bfsi', 'kyc', 'gst', 'tds', 'mis', 'crm', 'bpo', 'kpo', 'nlp', 'sql', 'aws', 'gcp']);

function canon(value) {
  if (value === null || value === undefined) return value;
  const t = String(value).replace(/\s+/g, ' ').trim().replace(/^[-–,.:;\s]+|[-–,:;\s]+$/g, '');
  if (!t) return '';
  const same = SPEC_SAME.find(([re]) => re.test(t));
  if (same) return same[1];
  return tidy(t);
}

// the casing / spacing tidy alone, without the branch names (the Qualification and Designation filters use it too)
function tidy(value) {
  const t = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  let n = 0;
  // each run of letters on its own, so words after a hyphen or inside brackets read the same: IT-Software, Science (MPC)
  return t.replace(/[A-Za-z]+/g, (w) => {
    const first = n === 0; n += 1;
    if (SHORT_FORMS.has(w.toLowerCase())) return w.toUpperCase(); // cse / Cse -> CSE (only known short forms: "Any", "Lab", "Bio" stay words)
    if (!first && SMALL.test(w)) return w.toLowerCase();
    if (w.length >= 2 && w.length <= 6 && w === w.toUpperCase()) return w; // MBBS, OBGY, DVL written in capitals stay so
    if (/[a-z][A-Z]/.test(w)) return w.charAt(0).toUpperCase() + w.slice(1); // GeneralSurgeon, BioChemistry keep their inner capital
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).replace(/(\S)\(/g, '$1 (').slice(0, 120);
}

// db.js: put the saved form on any Candidate write that carries a specialization (create, update, upsert, createMany, updateMany)
// A PLACE in one format (review 2026-12-02: "Hyderabad 186" and "hyderabad 27" listed apart): spaces tidied, and a place typed all in
// small or all in capital letters gets capitals on each word ("hyderabad" / "HYDERABAD" -> "Hyderabad"). Mixed case is kept as typed.
function placeTidy(v) {
  if (typeof v !== 'string') return v;
  const t = v.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  if (!/[a-z]/i.test(t)) return t;
  if (/^hyd\.?$/i.test(t)) return 'Hyderabad';
  if (t !== t.toLowerCase() && t !== t.toUpperCase()) return t;
  // short codes keep their capitals (KPHB, WFH, AP, HSR); other words get a capital first letter
  const CODES = new Set(['kphb', 'wfh', 'ap', 'up', 'mp', 'hp', 'hsr', 'ecil', 'lb', 'ts', 'tn', 'uk', 'usa', 'uae', 'ncr', 'ghmc', 'jntu', 'mg', 'btm', 'nri', 'ksa']);
  const allCaps = t === t.toUpperCase();
  return t.toLowerCase().replace(/[a-z][a-z.]*/g, (w) => (CODES.has(w.replace(/\./g, '')) || (allCaps && w.length <= 3 && t.length <= 4) ? w.toUpperCase() : w === 'hyd' ? 'Hyderabad' : w.charAt(0).toUpperCase() + w.slice(1)));
}
function hookArgs(params) {
  if (params.model !== 'Candidate') return;
  const fix = (d) => {
    if (!d || typeof d !== 'object') return;
    if (typeof d.specialization === 'string') d.specialization = canon(d.specialization);
    if (typeof d.location === 'string') d.location = placeTidy(d.location);
    if (typeof d.preferredLocation === 'string') d.preferredLocation = placeTidy(d.preferredLocation);
  };
  const a = params.args || {};
  if (['create', 'update', 'updateMany'].includes(params.action)) { if (Array.isArray(a.data)) a.data.forEach(fix); else fix(a.data); }
  if (params.action === 'createMany') { if (Array.isArray(a.data)) a.data.forEach(fix); else fix(a.data); }
  if (params.action === 'upsert') { fix(a.create); fix(a.update); }
}

module.exports = { canon, tidy, hookArgs, SPEC_SAME, placeTidy };

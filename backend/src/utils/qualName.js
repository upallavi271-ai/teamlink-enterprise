// ---------------------------------------------------------------------------
// ONE NAME FOR ONE QUALIFICATION (founder 2026-12-11: M.Tech was in the Qualification filter as M.Tech, M.TECH, Mtech, M. Tech ...): the degree
// a profile names, however it was typed. Only for the filters, their counts and the charts: the profile's own words are never changed.
//   canon("mtech") = canon("M.TECH") = canon("M.Tech, Computers, JNTU") = "M.Tech"      canon("") = null
// A Job Portal line is "Degree, Specialization, College": the first part is the degree.
// ---------------------------------------------------------------------------
const SAME = [
  ['M.Tech', 'mtech', 'mtechme', 'me', 'memtech', 'masteroftechnology', 'masterofengineering', 'mastersoftechnology', 'mtechnology'],
  ['B.Tech', 'btech', 'btechbe', 'bebtech', 'be', 'bacheloroftechnology', 'bachelorofengineering', 'bachelorsoftechnology', 'btechnology'],
  ['Ph.D', 'phd', 'phdcompleted', 'doctorate', 'doctorofphilosophy'], ['M.Tech - Ph.D', 'mtechphd', 'mtechphdpursuing', 'mtechpursuingphd', 'mtechwithphd'],
  ['MCA', 'mca', 'masterofcomputerapplications', 'masterofcomputerapplication'], ['BCA', 'bca', 'bachelorofcomputerapplications'],
  ['MBA', 'mba', 'mbapgdm', 'pgdmmba', 'pgdm', 'masterofbusinessadministration'], ['MBA - HR', 'mbahr'], ['MBA - Finance', 'mbafinance'], ['MBA - Marketing', 'mbamarketing'],
  ['BBA', 'bba', 'bbm', 'bbabbm', 'bachelorofbusinessadministration'], ['B.Com', 'bcom', 'bachelorofcommerce'], ['M.Com', 'mcom', 'masterofcommerce'],
  ['B.Sc', 'bsc', 'bachelorofscience'], ['M.Sc', 'msc', 'masterofscience'], ['B.A', 'ba', 'bachelorofarts'], ['M.A', 'ma', 'masterofarts'],
  ['B.Ed', 'bed', 'bachelorofeducation'], ['M.Ed', 'med', 'masterofeducation'], ['B.Pharmacy', 'bpharm', 'bpharmacy'], ['M.Pharmacy', 'mpharm', 'mpharmacy'],
  ['D.Pharmacy', 'dpharm', 'dpharmacy'], ['Pharm.D', 'pharmd'], ['MBBS', 'mbbs'], ['BDS', 'bds'], ['MDS', 'mds'], ['MD', 'md'], ['MS', 'ms'], ['DNB', 'dnb'],
  ['BAMS', 'bams'], ['BHMS', 'bhms'], ['BPT', 'bpt'], ['MPT', 'mpt'], ['GNM', 'gnm'], ['ANM', 'anm'], ['B.Sc Nursing', 'bscnursing', 'nursingbsc'], ['M.Sc Nursing', 'mscnursing'],
  ['LLB', 'llb'], ['Diploma', 'diploma', 'polytechnic', 'diplomapolytechnic'], ['ITI', 'iti'], ['Intermediate', 'intermediate', 'inter', '12th', '12thpass', 'plus2', 'hsc'],
  ['SSC', 'ssc', '10th', '10thpass', 'tenth'], ['Any Degree', 'degree', 'graduate', 'graduation', 'anydegree', 'anygraduate', 'ug', 'undergraduate'], ['Post Graduate', 'pg', 'postgraduate', 'postgraduation'],
];
const BY = new Map();
SAME.forEach(([label, ...keys]) => keys.forEach((k) => BY.set(k, label)));
const JUNK = /^(none|null|nil|na|n\/a|0|-|—|\.|nan|undefined|not given|not specified)$/i;
const keyOf = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const seen = new Map(); // a spelling with no line above: the first way it was written stands for all of them
function canon(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || JUNK.test(t)) return null;
  const first = t.split(/\s*,\s*/)[0].trim() || t;
  if (/^others?$/i.test(first)) return 'Other degree';
  const key = keyOf(first);
  if (!key) return null;
  if (BY.has(key)) return BY.get(key);
  if (!seen.has(key)) { if (seen.size > 20000) seen.clear(); seen.set(key, require('./specCanon').tidy(first).slice(0, 60)); } // eslint-disable-line global-require
  return seen.get(key);
}
module.exports = { canon };

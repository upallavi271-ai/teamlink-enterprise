// THE REQUIREMENTS PAGE'S FILTERS ON THE ATS DASHBOARD (founder 2026-12-09, screenshot of the Requirements filter card: "indhulo yela ithey
// filters vunnayo same alaagey, dashboard lo vundali"): Search, Specialization, Qualification, Designation, Status, State, District,
// Work status and Agreement. (Department, Date range, Client, Recruiter / BDE, Team lead, Client / Internal and Priority were already the
// dashboard's own filters; Location comes with utils/atsMoreFilters.js.)
//
// ONE RULE, TWO SCREENS: a requirement matches exactly when the Requirements page would list it for the same choices - the ids come from
// that page's own query builder (routes/requirements.js listWhere), so a typed specialization ("t:Radiology"), "Not given", Open = every
// status but Closed, the client's State / District / Work status and Agreement waiting all mean the same here. The login's own scope (the
// first part of that query) is left out: the dashboard already shows only its own rows, and these ids can only take rows away, never add.

const prisma = require('../db');

// dashboard URL key -> the Requirements page's own key
const KEY_MAP = {
  reqSearch: 'search',
  specialisationId: 'specialisationId',
  qualificationId: 'qualificationId',
  title: 'title', // Designation = the requirement's role title
  reqStatus: 'status', // OPEN | CLOSED
  clientState: 'clientState',
  clientDistrict: 'clientDistrict',
  workStatus: 'workStatus',
  agreement: 'agreement', // pending
};
const KEYS = Object.keys(KEY_MAP);

const clean = (v) => String(v === undefined || v === null ? '' : v).trim().slice(0, 1500);

// the picked values, in the Requirements page's own words ({} when none)
function parse(q) {
  const out = {};
  KEYS.forEach((k) => { const v = clean(q && q[k]); if (v) out[KEY_MAP[k]] = v; });
  if (out.agreement && out.agreement !== 'pending') delete out.agreement;
  return out;
}
const any = (rq) => Object.keys(rq || {}).length > 0;

// a minute's memory per login + choices: the list and the drills reuse the same answer
const CACHE = new Map();
const TTL_MS = 60 * 1000;

// the ids of the requirements that match (a Set)
async function idSet(user, rq) {
  const key = `${user && user.id}|${JSON.stringify(Object.keys(rq).sort().map((k) => [k, rq[k]]))}`;
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ids;
  const { listWhere } = require('../routes/requirements'); // eslint-disable-line global-require
  const where = await listWhere({ user, query: { ...rq } });
  // listWhere's first part is requirementWhere(user) - the login's scope; the dashboard's rows are already scoped
  const terms = Array.isArray(where.AND) ? where.AND.slice(1) : [];
  const rows = await prisma.requirement.findMany({ where: terms.length ? { AND: terms } : {}, select: { id: true } });
  const ids = new Set(rows.map((r) => r.id));
  CACHE.set(key, { at: Date.now(), ids });
  if (CACHE.size > 200) CACHE.delete(CACHE.keys().next().value);
  return ids;
}

module.exports = { KEYS, KEY_MAP, parse, any, idSet };

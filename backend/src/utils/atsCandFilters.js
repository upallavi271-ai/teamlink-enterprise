// THE CANDIDATES PAGE'S FILTERS ON THE ATS DASHBOARD (founder 2026-12-09: "inka raavalsina filters vunnai ... candidate filters, anni"):
// Stage, Status, Specialization, Education, Current / Expected CTC, Experience, Notice period, Native place, Job title, Skills, Work mode,
// Employment type, Requirement, Source, Owner, Tags, Added / Updated / Contacted / Shared dates, Resume, Profile complete, Duplicate,
// Designation, Follow-up, Last contact, Salary fit, Fit %, Rejected before / by / reason, Not followed up N days.
//
// ONE RULE, TWO SCREENS: an application matches exactly when Candidates & Pipeline would list it for the same choices - the rows and the
// matching are that page's own (routes/candidates.js pipelineRowsFor + pipelineRowMatches), over the same login. On the dashboard the keys
// carry a "c_" in front (c_stage, c_spec ...) so they never mix with the dashboard's own Department / Client / Location filters.

const PREFIX = 'c_';
const KEYS = [
  // the Candidates filter bar (components/ats/CandidateFilterBar.jsx XF_KEYS + the page keys it edits)
  'ctcCurMin', 'ctcCurMax', 'ctcCurBucket', 'ctcExpMin', 'ctcExpMax', 'ctcExpBucket', 'expMin', 'expMax',
  'locNative', 'jobTitle', 'skillSet', 'skillMode', 'noticeBand', 'workMode', 'empType',
  'addedFrom', 'addedTo', 'updatedFrom', 'updatedTo', 'contactedFrom', 'contactedTo', 'sharedFrom', 'sharedTo',
  'resume', 'scoreMin', 'scoreMax', 'scoreBucket', 'dup',
  'spec', 'qual', 'stage', 'status', 'owner', 'requirementId', 'source', 'tag',
  // the page's "More filters"
  'desig', 'followUp', 'contact', 'salaryFit', 'minMatch', 'rejectedBefore', 'rejSide', 'rejReason', 'contactAge', 'screening',
];
const clean = (v) => String(v === undefined || v === null ? '' : v).trim().slice(0, 1500);

// the picked values without the prefix ({} when none). skillMode alone is no filter.
function parse(q) {
  const out = {};
  KEYS.forEach((k) => { const v = clean(q && q[PREFIX + k]); if (v) out[k] = v; });
  if (Object.keys(out).length === 1 && out.skillMode) return {};
  return out;
}
const any = (cq) => Object.keys(cq || {}).length > 0;

const CACHE = new Map();
const TTL_MS = 60 * 1000;

// { ids: application ids, reqIds: requirements with a matching application, candIds: people }
async function sets(user, cq0) {
  // only the filters this login may use (a role that may not see pay / private fields: those are dropped, as on the Candidates page)
  const cq = require('./candidateFilters').guard(user, cq0); // eslint-disable-line global-require
  const key = `${user && user.id}|${JSON.stringify(Object.keys(cq).sort().map((k) => [k, cq[k]]))}`;
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.out;
  const C = require('../routes/candidates'); // eslint-disable-line global-require
  const built = await C.pipelineRowsFor(user);
  const ctx = await C.searchCtxOf(user, '', null);
  const scr = cq.screening ? await require('./autoScreen').matcher(cq.screening).catch(() => null) : null; // eslint-disable-line global-require
  const ids = new Set();
  const reqIds = new Set();
  const candIds = new Set();
  built.rows.forEach((r) => {
    if (r.archived) return;
    if (scr && !scr(r.id)) return;
    if (!C.pipelineRowMatches(r, cq, ctx)) return;
    ids.add(r.id);
    if (r.requirementId) reqIds.add(r.requirementId);
    if (r.candidateId) candIds.add(r.candidateId);
  });
  const out = { ids, reqIds, candIds };
  CACHE.set(key, { at: Date.now(), out });
  if (CACHE.size > 200) CACHE.delete(CACHE.keys().next().value);
  return out;
}

module.exports = { PREFIX, KEYS, parse, any, sets };

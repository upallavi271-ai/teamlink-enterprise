import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import CandidateFilterBar from '../ats/CandidateFilterBar.jsx';
import { FBox } from '../ats/FilterBar.jsx';
import { FacetSelect, useFacets } from '../ui/ListPageHeader.jsx';

// THE CANDIDATES PAGE'S FILTERS ON THE ATS DASHBOARD (founder 2026-12-09: "inka raavalsina filters vunnai ... candidate filters, anni"):
// the Candidates & Pipeline filter bar itself (Stage, Specialization, Education, CTC, Experience, Notice, Skills, Source, Owner, Tags, the
// dates ...) plus its More filters (Designation, Follow-up, Last contact, Salary fit, Fit %, Rejected before / by / reason). Same options and
// counts (GET /ats-io/facets/candidates) and the same matching (backend utils/atsCandFilters.js). In the URL each key has "c_" in front, so
// it never mixes with the dashboard's own Department / Client / Location filters; every number, list and the Export follow them.
export const CAND_PREFIX = 'c_';
export const CAND_KEYS = [
  'ctcCurMin', 'ctcCurMax', 'ctcCurBucket', 'ctcExpMin', 'ctcExpMax', 'ctcExpBucket', 'expMin', 'expMax',
  'locNative', 'jobTitle', 'skillSet', 'skillMode', 'noticeBand', 'workMode', 'empType',
  'addedFrom', 'addedTo', 'updatedFrom', 'updatedTo', 'contactedFrom', 'contactedTo', 'sharedFrom', 'sharedTo',
  'resume', 'scoreMin', 'scoreMax', 'scoreBucket', 'dup',
  'spec', 'qual', 'stage', 'status', 'owner', 'requirementId', 'source', 'tag',
  'desig', 'followUp', 'contact', 'salaryFit', 'minMatch', 'rejectedBefore', 'rejSide', 'rejReason', 'contactAge',
];
const FOLLOWUPS = [['Overdue', 'Late'], ['Due Today', 'Due today'], ['Upcoming', 'Upcoming'], ['Not set', 'Not set']];
// Current / Preferred location and Client are the dashboard's OWN filters (no "c_"; the page already sends them), so this box writes them
// there. They were in neither list, and picking them did nothing (2027-01-02: "filter apply cheysthe ekkada chudali").
const DASH_KEYS = ['locCur', 'locPref', 'clientId'];
const urlKey = (k) => (DASH_KEYS.includes(k) ? k : CAND_KEYS.includes(k) ? CAND_PREFIX + k : '');

export default function CandFilterRow({ sp, setSp, department, clientId, candidateId = '', dash = '' }) {
  const values = useMemo(() => {
    const v = {};
    [...CAND_KEYS, ...DASH_KEYS].forEach((k) => { const x = sp.get(urlKey(k)); if (x) v[k] = x; });
    return v;
  }, [sp]);
  const write = (patch) => setSp((prev) => {
    const p = new URLSearchParams(prev);
    Object.entries(patch).forEach(([k, v]) => { const key = urlKey(k); if (!key) return; if (v) p.set(key, String(v)); else p.delete(key); });
    return p;
  }, { replace: true });
  // Clear leaves the client: it is also the Client filter at the top of the page
  const clear = () => setSp((prev) => { const p = new URLSearchParams(prev); [...CAND_KEYS, 'locCur', 'locPref'].forEach((k) => p.delete(urlKey(k))); return p; }, { replace: true });
  // the counts: the Candidates page's own, for the same choices (and the dashboard's department / client)
  const facetParams = useMemo(() => ({
    view: 'pipeline', sub: 'all', ...values, ...(department ? { department } : {}), ...(clientId ? { clientId } : {}), ...(candidateId ? { candidateId } : {}),
    countPeople: '1', ...(dash ? { dash } : {}), // dash: everything else picked on the dashboard (2026-12-10: every dropdown only what relates to it)
  }), [values, department, clientId, candidateId, dash]);
  const { facets, loading, total } = useFacets('candidates', facetParams);
  const xf = {
    values, set: write, clear, replace: (all) => { clear(); write(all || {}); }, params: values, key: JSON.stringify(values),
  };
  const fo = (k) => facets[k] || [];
  const n = Object.keys(values).filter((k) => k !== 'skillMode' && k !== 'clientId').length;
  // the people behind the numbers: the Candidates page with the same picks
  const list = new URLSearchParams({ view: 'pipeline', sub: 'all', ...values, ...(department ? { department } : {}), ...(clientId ? { clientId } : {}) });
  const sel = (key, label, allLabel, options) => (
    <FacetSelect multi label={label} allLabel={allLabel} value={values[key] || ''} onChange={(v) => write({ [key]: v })} options={options} loading={loading} />
  );
  const more = {
    person: sel('desig', 'Designation', 'All designations', fo('desig')),
    hiring: (
      <>
        {sel('followUp', 'Follow-up', 'All follow-ups', FOLLOWUPS.map(([value, label]) => ({ value, label })))}
        {sel('contact', 'Last contact', 'Any time', fo('contact'))}
        {sel('salaryFit', 'Salary fit', 'Any', fo('salaryFit'))}
        {sel('rejectedBefore', 'Rejected before', 'Either', fo('rejectedBefore'))}
        {sel('rejSide', 'Rejected by', 'Anyone', fo('rejSide'))}
        {sel('rejReason', 'Reject reason', 'Any reason', fo('rejReason'))}
        <FBox label="Fit at least (%)" title="The match score between the person and the requirement">
          <input type="number" min="0" max="100" step="5" placeholder="e.g. 70" value={values.minMatch || ''} onChange={(e) => write({ minMatch: e.target.value })} />
        </FBox>
        <FBox label="Not followed up (days)" title="Nobody has contacted the person for at least this many days">
          <input type="number" min="1" step="1" placeholder="e.g. 7" value={values.contactAge || ''} onChange={(e) => write({ contactAge: e.target.value })} />
        </FBox>
      </>
    ),
  };
  const moreCount = ['desig', 'followUp', 'contact', 'salaryFit', 'rejectedBefore', 'rejSide', 'rejReason', 'minMatch', 'contactAge'].filter((k) => values[k]).length;
  return (
    <div className="ah-candf" role="search" aria-label="Candidate filters">
      <div className="ah-candf-t">Candidate filters</div>
      <CandidateFilterBar
        xf={xf}
        filters={values}
        setFilter={write}
        facets={facets}
        loading={loading}
        total={total}
        stageOptions={fo('stage')}
        onClear={clear}
        canClear={n > 0}
        moreExtra={more}
        moreExtraCount={moreCount}
      />
      {n > 0 && <div style={{ marginTop: 8 }}><Link className="btn btn-sm btn-primary" to={`/ats/candidates?${list}`}>See these candidates →</Link></div>}
    </div>
  );
}

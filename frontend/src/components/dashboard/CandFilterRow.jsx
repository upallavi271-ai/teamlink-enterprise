import { useMemo } from 'react';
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

export default function CandFilterRow({ sp, setSp, department, clientId, candidateId = '', dash = '' }) {
  const values = useMemo(() => {
    const v = {};
    CAND_KEYS.forEach((k) => { const x = sp.get(CAND_PREFIX + k); if (x) v[k] = x; });
    return v;
  }, [sp]);
  const write = (patch) => setSp((prev) => {
    const p = new URLSearchParams(prev);
    Object.entries(patch).forEach(([k, v]) => { if (!CAND_KEYS.includes(k)) return; if (v) p.set(CAND_PREFIX + k, String(v)); else p.delete(CAND_PREFIX + k); });
    return p;
  }, { replace: true });
  const clear = () => setSp((prev) => { const p = new URLSearchParams(prev); CAND_KEYS.forEach((k) => p.delete(CAND_PREFIX + k)); return p; }, { replace: true });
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
  const n = Object.keys(values).filter((k) => k !== 'skillMode').length;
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
    </div>
  );
}

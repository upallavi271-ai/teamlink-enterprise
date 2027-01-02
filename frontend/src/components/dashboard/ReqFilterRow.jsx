import { useEffect, useMemo, useState } from 'react';
import { clientAndInternal, FacetSelect, PanelField, useFacets } from '../ui/ListPageHeader.jsx';
import Combo from '../Combo.jsx';
import { priorityLabel } from '../jobs/reqFormat.jsx';

// THE REQUIREMENTS PAGE'S FILTERS ON THE ATS DASHBOARD (founder 2026-12-09: "indhulo yela ithey filters vunnayo same alaagey, dashboard lo
// vundali"): Search, Specialization, Qualification, Designation, Client / Internal, Status, Priority, State, District, Work status and
// Agreement - the same dropdowns, the same counts (GET /ats-io/facets/requirements) and the same matching (backend utils/atsReqFilters.js).
// They live in the URL like the dashboard's other filters, so every number, list, the Complete ATS picture and the Export follow them.

// dashboard URL key -> the Requirements page's own key (for the counts)
export const REQ_FILTER_KEYS = [
  ['reqSearch', 'Search'], ['specialisationId', 'Specialization'], ['qualificationId', 'Qualification'], ['title', 'Designation'],
  ['reqStatus', 'Status'], ['clientState', 'State'], ['clientDistrict', 'District'], ['workStatus', 'Work status'], ['agreement', 'Agreement'],
];
export const REQ_ROW_KEYS = ['reqSearch', 'specialisationId', 'qualificationId', 'title', 'reqStatus', 'clientState', 'clientDistrict', 'workStatus', 'agreement', 'hiring', 'priority', 'department', 'clientId'];
const TO_REQ = {
  reqSearch: 'search', specialisationId: 'specialisationId', qualificationId: 'qualificationId', title: 'title', reqStatus: 'status',
  clientState: 'clientState', clientDistrict: 'clientDistrict', workStatus: 'workStatus', agreement: 'agreement', hiring: 'type', priority: 'priority',
};

export default function ReqFilterRow({
  sp, setSp, department, clientId, candidateId = '', dash = '', showHiring = true, showAgreement = false,
}) {
  const val = (k) => sp.get(k) || '';
  const set = (k, v) => setSp((prev) => { const p = new URLSearchParams(prev); if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  // the counts: the Requirements page's own, for the same choices (each list counted with the others applied)
  const facetParams = useMemo(() => {
    const out = {};
    if (department) out.department = department;
    if (clientId) out.clientId = clientId;
    if (candidateId) out.candidateId = candidateId; // the picked candidates: only their requirements' options (2026-12-09)
    if (dash) out.dash = dash; // everything else picked on the dashboard (2026-12-10: every dropdown only what relates to it)
    Object.entries(TO_REQ).forEach(([k, rk]) => { const v = sp.get(k); if (v) out[rk] = v; });
    return out;
  }, [department, clientId, candidateId, dash, sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const { facets, loading } = useFacets('requirements', facetParams);
  const fo = (k) => facets[k] || [];
  // Search: sent half a second after the last key (or on Enter), not on every key
  const [q, setQ] = useState(val('reqSearch'));
  useEffect(() => { setQ(val('reqSearch')); }, [sp.get('reqSearch')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (q.trim() === val('reqSearch')) return undefined;
    const t = setTimeout(() => set('reqSearch', q.trim()), 500);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const priorityOptions = fo('priority').map((o) => ({ ...o, label: priorityLabel(o.value) || o.label }));
  return (
    <div className="ah-reqf" role="search" aria-label="Requirement filters">
      <div className="ah-candf-t">Requirement filters</div>
      <PanelField label="Search">
        <input
          type="search"
          className="input"
          value={q}
          placeholder="Search by requirement title, client, req ID…"
          aria-label="Search by requirement title"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') set('reqSearch', q.trim()); }}
        />
      </PanelField>
      <FacetSelect multi stacked label="Specialization" allLabel="All specializations" value={val('specialisationId')} options={fo('specialisationId')} loading={loading} onChange={(v) => set('specialisationId', v)} />
      <FacetSelect multi stacked label="Qualification" allLabel="All qualifications" value={val('qualificationId')} options={fo('qualificationId')} loading={loading} onChange={(v) => set('qualificationId', v)} />
      <FacetSelect multi stacked label="Designation" allLabel="All designations" value={val('title')} options={fo('title')} loading={loading} onChange={(v) => set('title', v)} />
      {showHiring && <FacetSelect multi stacked label="Client / Internal" allLabel="Client and internal" value={val('hiring')} options={clientAndInternal(facets.type)} hideZero={false} onChange={(v) => set('hiring', v)} />}
      <FacetSelect multi stacked label="Status" allLabel="All status" value={val('reqStatus')} options={fo('status')} onChange={(v) => set('reqStatus', v)} />
      <FacetSelect multi stacked label="Priority" allLabel="All priority" value={val('priority')} options={priorityOptions} onChange={(v) => set('priority', v)} />
      <FacetSelect multi stacked label="State" allLabel="All states" value={val('clientState')} options={fo('clientState')} onChange={(v) => set('clientState', v)} />
      <FacetSelect multi stacked label="District" allLabel="All districts" value={val('clientDistrict')} options={fo('clientDistrict')} onChange={(v) => set('clientDistrict', v)} />
      <FacetSelect multi stacked label="Work status" allLabel="Any work status" value={val('workStatus')} options={fo('workStatus')} onChange={(v) => set('workStatus', v)} />
      {showAgreement && (
        <PanelField label="Agreement">
          <Combo value={val('agreement')} onChange={(e) => set('agreement', e.target.value)}>
            <option value="">All agreements</option>
            <option value="pending">Waiting for agreement</option>
          </Combo>
        </PanelField>
      )}
    </div>
  );
}

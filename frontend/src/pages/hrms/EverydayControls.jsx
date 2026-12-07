// Everyday HR controls (HR gap area 16): claim rules, old-date limits and who-approves-what, promotion records, shift change
// requests. Each sits inside a tab that already exists, as a closed line (components/Fold.jsx). Nothing is on until a rule is saved.
import { useEffect, useState } from 'react';
import api from '../../api';
import Fold from '../../components/Fold.jsx';
import { useData, useAct, Wait, Tabs, getFile } from './Complaints.jsx';
import { FieldsForm, Table, Heading, fmt, rs } from './RegisterKit.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const BASE = '/hr-controls';
const isHrDesk = (u) => [u?.role, u?.hrmsRole].some((r) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(r));
const isSuper = (u) => [u?.role, u?.hrmsRole].includes('SUPER_ADMIN');

// ---- expense claims -----------------------------------------------------------
export function useClaimRules() {
  const [data, setData] = useState(null);
  const load = () => api.get(`${BASE}/claim-rules`).then((r) => setData(r.data)).catch(() => setData(null));
  useEffect(() => { load(); }, []);
  return { data, load };
}
// one line the claimant reads above the claims; nothing when there is no rule
export function ClaimRulesLine({ data }) {
  if (!data || (!data.rules.length && !data.stopRepeats)) return null;
  const parts = data.rules.map((r) => `${r.category}: ${[r.max !== null ? `up to ${rs(r.max)}` : '', r.billRequired ? 'bill needed' : ''].filter(Boolean).join(', ')}`);
  if (data.stopRepeats) parts.push('the same amount on the same date is not taken twice');
  return <div className="small-muted" style={{ margin: '0 0 10px' }}>Claim rules — {parts.join(' · ')}.</div>;
}
function ClaimRulesForm({ data, onSaved }) {
  const [extra, setExtra] = useState((data.extra || []).join(', '));
  const [stopRepeats, setStop] = useState(data.stopRepeats);
  const [rows, setRows] = useState(() => Object.fromEntries(data.rules.map((r) => [r.category, { max: r.max ?? '', billRequired: r.billRequired }])));
  const { busy, act, notes } = useAct();
  const categories = [...new Set([...data.categories, ...extra.split(',').map((x) => x.trim()).filter(Boolean)])];
  const set = (c, k, v) => setRows((x) => ({ ...x, [c]: { max: '', billRequired: false, ...x[c], [k]: v } }));
  async function save(e) {
    e.preventDefault();
    const rules = categories.map((category) => ({ category, ...rows[category] }));
    if (await act(() => api.put(`${BASE}/claim-rules`, { extra, stopRepeats, rules }), 'Saved.')) onSaved();
  }
  return (
    <form className="drg-form" onSubmit={save}>
      <label className="drg-wide">More categories (comma between them, like Mobile, Internet, Fuel, Medical)<input value={extra} onChange={(e) => setExtra(e.target.value)} /></label>
      <div className="drg-wide">
        <Table head={['Category', 'Most per claim (Rs, empty = no limit)', 'Bill needed to approve']} rows={categories.map((c) => (
          <tr key={c}><td>{c}</td>
            <td><input type="number" min="1" aria-label={`Limit for ${c}`} value={rows[c]?.max ?? ''} onChange={(e) => set(c, 'max', e.target.value)} style={{ width: 140 }} /></td>
            <td><input type="checkbox" aria-label={`Bill needed for ${c}`} checked={!!rows[c]?.billRequired} onChange={(e) => set(c, 'billRequired', e.target.checked)} /></td></tr>))} />
      </div>
      <label className="drg-check drg-wide"><input type="checkbox" checked={stopRepeats} onChange={(e) => setStop(e.target.checked)} /> Stop a second claim with the same amount on the same date</label>
      <div className="drg-wide">{notes}</div>
      <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save the rules</button></div>
    </form>
  );
}
export function ClaimRulesFold({ data, onSaved }) {
  const { user } = useAuth();
  if (!isSuper(user) || !data) return null;
  return <Fold id="claimrules" title="Claim rules" hint="Limits, bill needed, repeat claims"><ClaimRulesForm data={data} onSaved={onSaved} /></Fold>;
}

// ---- old dates and who approves what -------------------------------------------
function OldDates() {
  const { data, error, load } = useData(`${BASE}/old-date-rules`);
  const pattern = useData(`${BASE}/approval-pattern`);
  if (!data) return <Wait error={error} />;
  return (
    <>
      {data.canSet
        ? <FieldsForm title="How far back can be asked (empty = no limit; the Super Admin is not limited)" initial={{ leaveDaysBack: data.leaveDaysBack ?? '', correctionDaysBack: data.correctionDaysBack ?? '', reasonAfterDays: data.reasonAfterDays ?? '' }} onSubmit={(v) => api.put(`${BASE}/old-date-rules`, v)} onDone={load}
          fields={[{ key: 'leaveDaysBack', label: 'Leave: days back allowed', type: 'number' }, { key: 'correctionDaysBack', label: 'Attendance correction: days back allowed', type: 'number' }, { key: 'reasonAfterDays', label: 'A reason is needed for dates older than (days)', type: 'number' }]} />
        : <div className="small-muted">Leave: {data.leaveDaysBack ?? 'no limit'} days back · corrections: {data.correctionDaysBack ?? 'no limit'} · reason needed after {data.reasonAfterDays ?? '—'} days.</div>}
      <Heading>Who approved what (last 90 days)</Heading>
      <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/approval-pattern/export`, { format: 'xlsx' }, 'Approval pattern.xlsx')}>Download</button></div>
      {!pattern.data ? <Wait error={pattern.error} /> : <Table empty="Nothing decided in this time." head={['Approver', 'Decided', 'Approved', 'Rejected', 'For dates over 7 days old', 'Corrections with no reason']} rows={pattern.data.rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.total}</td><td>{r.approved} ({r.approvedPct}%)</td><td>{r.rejected}</td><td>{r.oldDates}</td><td>{r.noReason}</td></tr>)} />}
    </>
  );
}
export function OldDatesFold() {
  const { user } = useAuth();
  if (!isHrDesk(user)) return null;
  return <Fold id="olddates" title="Old dates and approvals" hint="Limits on past dates, who approved what"><OldDates /></Fold>;
}

// ---- promotions -------------------------------------------------------------------
function Promotions() {
  const { data, error, load } = useData(`${BASE}/promotions`);
  const [view, setView] = useState('list');
  const [adding, setAdding] = useState(false);
  const { act, notes } = useAct();
  if (!data) return <Wait error={error} />;
  const go = async (fn, ok) => { if (await act(fn, ok)) load(); };
  const decide = (row, decision) => {
    const note = decision === 'reject' ? window.prompt('Why is it not approved?') : null;
    if (decision === 'reject' && !note) return;
    if (decision === 'approve' && !window.confirm(`Approve ${row.name}: ${row.toDesignation} from ${fmt(row.effectiveDate)}? The designation is still changed in Employee Management.`)) return;
    go(() => api.post(`${BASE}/promotions/${row.id}/decide`, { decision, note }), decision === 'approve' ? 'Approved.' : 'Not approved.');
  };
  const split = (m) => Object.entries(m).map(([k, n]) => `${k} ${n}`).join(', ') || 'nobody';
  const meets = data.people.filter((p) => p.meets);
  return (
    <>
      <Tabs label="Promotion views" value={view} onChange={setView} tabs={[['list', 'Proposals'], ['shortlist', 'Who meets the rule', meets.length], ...(data.canDecide ? [['rule', 'Rule']] : [])]} />
      {notes}
      {view === 'list' && (
        <>
          <div className="drg-filters"><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/promotions/export`, { format: 'xlsx' }, 'Promotions.xlsx')}>Download</button><span className="drg-grow" />{!adding && <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Propose a promotion</button>}</div>
          {adding && <FieldsForm title="Propose a promotion" fields={[{ key: 'employeeId', label: 'Employee', type: 'select', options: data.people.map((p) => [p.employeeId, `${p.name} (${p.designation || 'no designation'})`]) }, { key: 'toDesignation', label: 'New designation' }, { key: 'effectiveDate', label: 'Starts on', type: 'date' }, { key: 'reason', label: 'Why', type: 'long' }]} onSubmit={(v) => api.post(`${BASE}/promotions`, v)} onDone={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} />}
          <Table empty="No promotion recorded yet." head={['Employee', 'From', 'To', 'Starts', 'Why', 'State', '']} rows={data.promotions.map((r) => (
            <tr key={r.id}><td>{r.name}</td><td>{r.fromDesignation || '—'}</td><td>{r.toDesignation}</td><td>{fmt(r.effectiveDate)}</td><td>{r.reason}</td><td>{r.state}{r.decidedByName ? ` · ${r.decidedByName}` : ''}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</td>
              <td className="drg-row-actions">{r.status === 'Proposed' && data.canDecide && <><button type="button" className="btn btn-sm btn-primary" onClick={() => decide(r, 'approve')}>Approve</button><button type="button" className="btn btn-sm" onClick={() => decide(r, 'reject')}>Reject</button></>}{r.status === 'Proposed' && <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm('Remove this proposal?')) go(() => api.delete(`${BASE}/promotions/${r.id}`), 'Removed.'); }}>Remove</button>}</td></tr>))} />
        </>
      )}
      {view === 'shortlist' && (
        <>
          <div className="small-muted drg-note">Rule: at least {data.rule.minMonths} months in the same designation{data.rule.minScore !== null ? ` and a last review score of ${data.rule.minScore} or more` : ''}. Meets it: {split(data.shortlistByGender)}. All staff: {split(data.staffByGender)}.</div>
          <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/promotions/export`, { what: 'shortlist', format: 'xlsx' }, 'Promotion shortlist.xlsx')}>Download everyone with their figures</button></div>
          <Table empty="Nobody meets the rule yet." head={['Employee', 'Department', 'Designation', 'Months', 'Last score', 'Promoted before']} rows={meets.map((p) => <tr key={p.employeeId}><td>{p.name}</td><td>{p.department || '—'}</td><td>{p.designation || '—'}</td><td>{p.months}</td><td>{p.score ?? '—'}{p.period ? ` (${p.period})` : ''}</td><td>{p.promotedBefore ? 'Yes' : 'No'}</td></tr>)} />
        </>
      )}
      {view === 'rule' && <FieldsForm title="Who shows on the list" initial={{ minMonths: data.rule.minMonths, minScore: data.rule.minScore ?? '' }} onSubmit={(v) => api.put(`${BASE}/promotions/rule`, v)} onDone={load} fields={[{ key: 'minMonths', label: 'Months in the same designation, at least', type: 'number' }, { key: 'minScore', label: 'Last review score, at least (empty = not needed)', type: 'number' }]} />}
    </>
  );
}
export function PromotionsFold() {
  const { user } = useAuth();
  if (!isHrDesk(user)) return null;
  return <Fold id="promotions" title="Promotions" hint="Proposals, approval and who is due"><Promotions /></Fold>;
}

// ---- shift change requests ----------------------------------------------------------
function ShiftRequests({ ctx, onSettings }) {
  const { data, error, load } = useData(`${BASE}/shift/requests`);
  const { act, notes } = useAct();
  const [who, setWho] = useState('');
  const history = useData(who ? `${BASE}/shift/history/${who}` : null);
  if (!data) return <Wait error={error} />;
  const go = async (fn, ok) => { if (await act(fn, ok)) load(); };
  const decide = (row, decision) => {
    const note = decision === 'reject' ? window.prompt('Why is it rejected?') : null;
    if (decision === 'reject' && !note) return;
    go(() => api.post(`${BASE}/shift/requests/${row.id}/decide`, { decision, note }), decision === 'approve' ? 'Approved.' : 'Rejected.');
  };
  const peopleSeen = [...new Map(data.rows.map((r) => [r.employeeId, r.name])).entries()];
  return (
    <>
      {ctx.canSwitch && <FieldsForm title="Who may ask" initial={{ enabled: ctx.enabled }} fields={[{ key: 'enabled', label: 'Employees can ask for a shift change here', type: 'checkbox' }]} onSubmit={(v) => api.put(`${BASE}/shift/settings`, v)} onDone={onSettings} />}
      {ctx.enabled && ctx.mine && <FieldsForm title={`Ask for another shift (now: ${ctx.mine.shift || 'not set'})`} submit="Send request" fields={[{ key: 'toShift', label: 'Shift wanted', type: 'select', options: ctx.shifts }, { key: 'fromDate', label: 'From', type: 'date' }, { key: 'reason', label: 'Why', type: 'long' }]} onSubmit={(v) => api.post(`${BASE}/shift/requests`, v)} onDone={load} />}
      {notes}
      {ctx.approver && <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/shift/export`, { format: 'xlsx' }, 'Shift change requests.xlsx')}>Download</button></div>}
      <Table empty="No request yet." head={['Employee', 'From', 'To', 'Starts', 'Why', 'Status', '']} rows={data.rows.map((r) => (
        <tr key={r.id}><td>{r.name}</td><td>{r.fromShift || '—'}</td><td>{r.toShift}</td><td>{fmt(r.fromDate)}</td><td>{r.reason}</td><td>{r.status}{r.status === 'Approved' && !r.appliedAt ? ' (changes on the day)' : ''}{r.decidedByName ? ` · ${r.decidedByName}` : ''}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</td>
          <td className="drg-row-actions">{r.mayDecide && <><button type="button" className="btn btn-sm btn-primary" onClick={() => decide(r, 'approve')}>Approve</button><button type="button" className="btn btn-sm" onClick={() => decide(r, 'reject')}>Reject</button></>}{r.own && r.status === 'Waiting' && <button type="button" className="btn btn-sm" onClick={() => go(() => api.post(`${BASE}/shift/requests/${r.id}/cancel`), 'Cancelled.')}>Cancel</button>}</td></tr>))} />
      {peopleSeen.length > 0 && (
        <div className="drg-filters">
          <label htmlFor="sh-who">Shift history of</label>
          <select id="sh-who" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose</option>{peopleSeen.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </div>
      )}
      {who && history.data && (
        <Table empty="No change recorded." head={['When', 'From', 'To', 'By']} rows={history.data.changes.map((c, i) => <tr key={i}><td>{fmt(c.createdAt)}</td><td>{c.fromValue || '—'}</td><td>{c.toValue || '—'}</td><td>{c.actorName || '—'}</td></tr>)} />
      )}
    </>
  );
}
export function ShiftRequestsFold() {
  const [ctx, setCtx] = useState(null);
  const load = () => api.get(`${BASE}/shift/context`).then((r) => setCtx(r.data)).catch(() => setCtx(null));
  useEffect(() => { load(); }, []);
  if (!ctx || (!ctx.approver && !(ctx.enabled && ctx.mine))) return null;
  return <Fold id="shiftrequests" title="Shift change requests" hint={ctx.enabled ? 'Ask, approve and history' : 'Switched off'}><ShiftRequests ctx={ctx} onSettings={load} /></Fold>;
}

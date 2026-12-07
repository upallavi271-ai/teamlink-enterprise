// Exit follow-up (HR gap area 13): a section beside the Resignation screen, for HR and Admin. Records and reports only.
import { useState } from 'react';
import api from '../../api';
import { useData, Wait, Tabs, getFile } from './Complaints.jsx';
import { Besides, FieldsForm, Table, Kpis, Heading, rs, fmt } from './RegisterKit.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const BASE = '/exit-follow-up';

function Section() {
  const [months, setMonths] = useState(12);
  const [view, setView] = useState('people');
  const [editing, setEditing] = useState(null);
  const { data, error, load } = useData(`${BASE}/overview?months=${months}`);
  if (!data) return <Wait error={error} />;
  const s = data.summary;
  const download = (what) => getFile(`${BASE}/export`, { months, what, format: 'xlsx' }, what ? 'Settlement turnaround.xlsx' : 'Exit follow-up.xlsx');
  const fields = [
    { key: 'exitKind', label: 'Kind of exit', type: 'select', options: data.kinds }, { key: 'regrettable', label: 'A loss we mind', type: 'select', options: data.regret },
    { key: 'dutiesRemindedOn', label: 'Confidentiality duties reminded on', type: 'date' }, { key: 'dutiesNote', label: 'How they were reminded' },
    { key: 'recoveryStatus', label: 'Recovery', type: 'select', options: data.recovery }, { key: 'recoveryFor', label: 'What is to be recovered' },
    { key: 'recoveryAmount', label: 'Amount to recover (Rs)', type: 'number' }, { key: 'recoveredAmount', label: 'Amount recovered (Rs)', type: 'number' }, { key: 'note', label: 'Note', type: 'long' },
    { key: 'rehire', label: 'May be taken back', type: 'select', options: data.rehire }, { key: 'rehireReason', label: 'Why (needed unless Yes)' },
  ];
  const initial = editing ? Object.fromEntries(fields.map((f) => [f.key, editing.follow?.[f.key] ?? ''])) : null;
  const follow = (x) => x.follow || {};
  return (
    <>
      <div className="drg-filters">
        <label htmlFor="xf-months">Left in the last</label>
        <select id="xf-months" value={months} onChange={(e) => { setMonths(Number(e.target.value)); setEditing(null); }}>{[3, 6, 12, 24, 36].map((m) => <option key={m} value={m}>{m} months</option>)}</select>
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => download('')}>Everything</button>
        <button type="button" className="btn btn-sm" onClick={() => download('turnaround')}>Settlement turnaround</button>
      </div>
      <Kpis items={[[s.left, 'Left'], [s.leaving, 'Still serving notice'], [s.averageSettleDays === null ? '—' : s.averageSettleDays, 'Average days to settle'], [s.waitingLate, `Over ${data.settleLimit} days, no settlement recorded`, s.waitingLate > 0], [s.holdingAssets, 'Left with company assets', s.holdingAssets > 0], [s.paidAfter, 'Paid after leaving (to check)', s.paidAfter > 0], [rs(s.toRecover), 'Still to recover'], [s.early90 + s.early180, 'Left within 180 days']]} />
      {s.undated > 0 && <div className="drg-off">{s.undated} people are marked as left with no last working day, so they are not listed here.</div>}
      <Tabs label="Exit follow-up views" value={view} onChange={(v) => { setView(v); setEditing(null); }} tabs={[['people', 'People'], ['settle', 'Settlements'], ['money', 'Assets and money'], ['patterns', 'Early leavers and kinds']]} />
      {editing && <FieldsForm key={editing.employeeId} title={`${editing.name}${editing.lwd ? `, last day ${fmt(editing.lwd)}` : ''}`} fields={fields} initial={initial} onSubmit={(v) => api.put(`${BASE}/${editing.employeeId}`, v)} onDone={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} />}
      {view === 'people' && <Table empty="Nobody has left or resigned in this time." head={['Employee', 'Last day', 'Kind of exit', 'A loss we mind', 'Notice', 'Duties reminded', 'Take back', '']} rows={data.rows.map((x) => (
        <tr key={x.employeeId}><td><b>{x.name}</b><div className="small-muted">{x.department}{x.reason ? ` · ${x.reason}` : ''}</div></td><td>{fmt(x.lwd)}{!x.left && <div className="small-muted">serving notice</div>}</td><td>{follow(x).exitKind || '—'}</td><td>{follow(x).regrettable || '—'}</td>
          <td>{x.hrStarted ? 'Entered by HR' : x.noticeDays === null || x.servedDays === null ? '—' : x.shortfallDays ? <span className="drg-late">{x.shortfallDays} days short</span> : 'Served'}</td><td>{fmt(follow(x).dutiesRemindedOn)}</td><td title={follow(x).rehireReason || ''}>{follow(x).rehire || '—'}</td>
          <td className="drg-row-actions"><button type="button" className="btn btn-sm" onClick={() => setEditing(x)}>Record</button></td></tr>))} />}
      {view === 'settle' && <Table empty="Nobody left in this time." head={['Employee', 'Last day', 'Settlement', 'Settled on', 'Days taken', 'Days waiting']} rows={data.rows.filter((x) => x.left).map((x) => (
        <tr key={x.employeeId} className={(x.settleDays ?? x.waitingDays) > data.settleLimit ? 'drg-row-warn' : ''}><td>{x.name}</td><td>{fmt(x.lwd)}</td><td>{x.settlement}</td><td>{fmt(x.settledOn)}</td><td>{x.settleDays ?? '—'}</td><td>{x.waitingDays ?? '—'}</td></tr>))} />}
      {view === 'money' && <Table empty="Nothing to follow up." head={['Employee', 'Assets still held', 'Notice short by', 'Paid after leaving', 'Recovery', 'To recover', 'Recovered', '']} rows={data.rows.filter((x) => x.assets.length || x.shortfallDays || x.paidAfter.length || follow(x).recoveryStatus).map((x) => (
        <tr key={x.employeeId}><td>{x.name}</td><td>{x.assets.join(', ') || '—'}</td><td>{x.shortfallDays ? `${x.shortfallDays} days` : '—'}</td><td>{x.paidAfter.length ? x.paidAfter.map((p) => `${p.what} ${p.month}: ${rs(p.amount)}`).join('; ') : '—'}</td>
          <td>{follow(x).recoveryStatus || '—'}{follow(x).recoveryFor ? ` · ${follow(x).recoveryFor}` : ''}</td><td>{rs(follow(x).recoveryAmount)}</td><td>{rs(follow(x).recoveredAmount)}</td>
          <td className="drg-row-actions"><button type="button" className="btn btn-sm" onClick={() => setEditing(x)}>Record</button></td></tr>))} />}
      {view === 'patterns' && (
        <>
          <Kpis items={[[s.early90, 'Left within 90 days'], [s.early180, 'Left in 91 to 180 days'], [s.regretted, 'Losses we mind'], [s.settledLate, `Settled after ${data.settleLimit} days`], [s.shortNotice, 'Short notice'], [s.notReminded, 'Duties not reminded']]} />
          <Heading>Early leavers by department</Heading>
          <Table empty="No early leaver in this time." head={['Department', 'People']} rows={s.earlyByDepartment.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.count}</td></tr>)} />
          <Heading>Kinds of exit</Heading>
          <Table empty="Nobody left in this time." head={['Kind', 'People']} rows={s.byKind.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.count}</td></tr>)} />
        </>
      )}
    </>
  );
}

export default function ResignationSections({ children }) {
  const { user } = useAuth();
  const show = [user.role, user.hrmsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'HR'].includes(r));
  return <Besides label="Resignation sections" first="Resignation" tab="resignation" sections={show ? [{ key: 'followup', label: 'Exit follow-up', element: <Section /> }] : []}>{children}</Besides>;
}

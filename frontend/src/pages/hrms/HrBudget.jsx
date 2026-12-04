// HR budget and cost: a section inside Payroll & Compensation (HR gap area 8). Reads /api/hr-budget; changes only budget lines and typed spend.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, Tabs, getFile } from './Complaints.jsx';
import { Beside, FieldsForm, Table, Kpis, Heading, Register, rs } from './RegisterKit.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

function Section() {
  const [year, setYear] = useState('');
  const [view, setView] = useState('against');
  const { data, error, load } = useData(`/hr-budget/overview?year=${year}`);
  const { act, notes } = useAct();
  if (!data) return <Wait error={error} />;
  const y = data.year;
  const heads = data.heads;
  const depts = data.departments.map((d) => d.name).filter((d) => d !== 'Company');
  const lineFields = [
    { key: 'year', label: 'Financial year (like 2026-27)' }, { key: 'head', label: 'Head of expense', type: 'select', options: heads },
    { key: 'department', label: 'Department (empty = whole company)', type: 'select', options: depts }, { key: 'amount', label: 'Budget for the year (Rs)', type: 'number' }, { key: 'note', label: 'Note', type: 'long' },
  ];
  const spendFields = [
    { key: 'month', label: 'Month', type: 'month' }, { key: 'head', label: 'Head of expense', type: 'select', options: heads }, { key: 'department', label: 'Department (empty = company)', type: 'select', options: depts },
    { key: 'amount', label: 'Amount (Rs)', type: 'number' }, { key: 'note', label: 'What it was for', wide: true },
  ];
  const download = (what) => getFile('/hr-budget/export', { year: y, what, format: 'xlsx' }, `HR cost ${y} ${what}.xlsx`);
  return (
    <>
      <div className="drg-filters">
        <label htmlFor="hb-year">Financial year</label>
        <select id="hb-year" value={y} onChange={(e) => setYear(e.target.value)}>{data.years.map((v) => <option key={v}>{v}</option>)}</select>
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => download('heads')}>Budget against actual</button>
        <button type="button" className="btn btn-sm" onClick={() => download('departments')}>By department</button>
        <button type="button" className="btn btn-sm" onClick={() => download('months')}>By month</button>
      </div>
      <Kpis items={[[rs(data.totals.budget), 'Budget'], [rs(data.totals.spent), 'Spent so far', data.totals.budget && data.totals.spent > data.totals.budget], [rs(data.totals.costPerPersonMonth), 'Cost per person a month'], [data.totals.people, 'People working']]} />
      <div className="drg-off">{data.notes}</div>
      <Tabs label="HR budget views" value={view} onChange={setView} tabs={[['against', 'Budget against actual'], ['departments', 'Departments'], ['months', 'Month by month'], ['lines', 'Budget lines'], ['spend', 'Outside spend'], ['leavers', 'Cost of leavers'], ['claims', 'Large claims'], ['settings', 'Settings']]} />
      {notes}
      {view === 'against' && <Table empty="Add budget lines to compare against." head={['Head', 'Budget', 'Spent', 'Left', 'Used', '']} rows={data.byHead.map((h) => (
        <tr key={h.head} className={h.alert === 'Over budget' ? 'drg-row-bad' : h.alert === 'Near the limit' ? 'drg-row-warn' : ''}><td>{h.head}</td><td>{rs(h.budget || null)}</td><td>{rs(h.spent)}</td><td>{rs(h.left)}</td><td>{h.usedPct === null ? '—' : `${h.usedPct}%`}</td><td>{h.alert}</td></tr>))} />}
      {view === 'departments' && <Table head={['Department', 'People', 'Salary', 'Employer share', 'All HR spend', 'Budget', 'Cost per person a month']} rows={data.departments.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.people}</td><td>{rs(d.salary)}</td><td>{rs(d.employer)}</td><td>{rs(d.spent)}</td><td>{rs(d.budget || null)}</td><td>{rs(d.costPerPerson)}</td></tr>)} />}
      {view === 'months' && <Table head={['Month', 'Salaries', 'All HR spend']} rows={data.monthly.map((m) => <tr key={m.month}><td>{m.month}</td><td>{rs(m.salary)}</td><td>{rs(m.spent)}</td></tr>)} />}
      {view === 'lines' && (
        <>
          {data.canApprove && data.lines.some((l) => l.status === 'Draft') && <div className="drg-filters"><button type="button" className="btn btn-sm btn-primary" onClick={async () => { if (window.confirm(`Approve the draft budget lines for ${y}?`) && await act(() => api.post('/hr-budget/approve', { year: y }), 'Approved.')) load(); }}>Approve the draft lines</button></div>}
          <Register url="/hr-budget/lines" fields={lineFields.map((f) => (f.key === 'year' ? { ...f } : f))} rows={data.lines} canWrite onChanged={load} addWords="Add a budget line" empty="No budget line yet. Write the year as shown above." head={['Head', 'Department', 'Budget', 'Status']} cells={(l) => [l.head, l.department || 'Company', rs(l.amount), l.status === 'Approved' ? `Approved by ${l.approvedBy}` : 'Draft']} />
        </>
      )}
      {view === 'spend' && <Register url="/hr-budget/spend" fields={spendFields} rows={data.spend} canWrite onChanged={load} addWords="Add spend made outside TeamLink" head={['Month', 'Head', 'Department', 'Amount', 'What for']} cells={(s) => [s.month, s.head, s.department || 'Company', rs(s.amount), s.note]} />}
      {view === 'leavers' && <Leavers />}
      {view === 'claims' && <Claims />}
      {view === 'settings' && (data.canApprove ? <FieldsForm title="Numbers used" initial={data.settings} onSubmit={(v) => api.put('/hr-budget/settings', v)} onDone={load} fields={[
        { key: 'warnAtPct', label: 'Warn when this % of a budget is used', type: 'number' }, { key: 'replacementPct', label: 'Replacing a leaver costs this % of yearly pay', type: 'number' },
        { key: 'lostDays', label: 'Days of work lost per leaver', type: 'number' }, { key: 'largeClaim', label: 'Review claims of this amount or more (Rs)', type: 'number' }]} /> : <div className="small-muted">Only the Super Admin changes these numbers.</div>)}
    </>
  );
}
function Leavers() {
  const { data, error } = useData('/hr-budget/attrition-cost');
  if (!data) return <Wait error={error} />;
  return (<><Heading>Estimated cost of the {data.rows.length} people who left in the last 12 months: {rs(data.total)}</Heading><div className="small-muted drg-note">{data.note}{data.noSalary ? ` ${data.noSalary} have no salary on record and count as zero.` : ''}</div>
    <Table head={['Name', 'Department', 'Left', 'Monthly pay', 'To replace', 'Work lost', 'Total']} rows={data.rows.map((r) => <tr key={r.employeeId}><td>{r.name}</td><td>{r.department}</td><td>{r.lwd}</td><td>{rs(r.monthly)}</td><td>{rs(r.replace)}</td><td>{rs(r.lost)}</td><td>{rs(r.total)}</td></tr>)} /></>);
}
function Claims() {
  const { data, error } = useData('/hr-budget/large-claims');
  if (!data) return <Wait error={error} />;
  return (<><div className="small-muted drg-note">Claims of {rs(data.limit)} or more in the last year, to review.</div><Table head={['Name', 'Department', 'Claim', 'Amount', 'Date', 'Status']} rows={data.rows.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.department}</td><td>{r.title}</td><td>{rs(r.amount)}</td><td>{r.date}</td><td>{r.status}</td></tr>)} /></>);
}

export default function PayrollWithBudget({ children }) {
  const { user } = useAuth();
  const show = [user.role, user.hrmsRole, user.accountsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'HR', 'ACCOUNTANT'].includes(r));
  return <Beside show={show} label="Payroll sections" first="Payroll" secondLabel="HR budget & cost" sectionKey="budget" second={<Section />}>{children}</Beside>;
}

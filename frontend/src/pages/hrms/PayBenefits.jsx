// Pay and benefits (HR gap area 12): a section inside Payroll & Compensation. Records and comparisons only - nothing here changes a
// salary or a payroll record. Employees see their own benefits and nominees once the Super Admin switches that on.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, Tabs, getFile } from './Complaints.jsx';
import { FieldsForm, Table, Kpis, Heading, Register, rs, fmt } from './RegisterKit.jsx';
import Fold from '../../components/Fold.jsx';
import { BudgetSection, seesBudget } from './HrBudget.jsx';
import { CutoffSection } from './CutoffChecks.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const BASE = '/pay-benefits';
const people = (list) => list.map((p) => [p.id, `${p.name}${p.code ? ` (${p.code})` : ''}`]);
const Download = ({ what, name, roundId }) => (
  <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/export`, { what, format: 'xlsx', roundId }, `${name}.xlsx`)}>Download</button></div>
);

// ---- nominees ------------------------------------------------------------------
const emptyNominee = () => ({ name: '', relationship: '', sharePct: '', dateOfBirth: '', guardian: '' });
function NomineeForm({ schemes, url, choose, onSaved }) {
  const [who, setWho] = useState('');
  const [scheme, setScheme] = useState(schemes[0]);
  const [rows, setRows] = useState([emptyNominee()]);
  const { busy, act, notes } = useAct();
  const total = rows.reduce((a, r) => a + (Number(r.sharePct) || 0), 0);
  const set = (i, k) => (e) => setRows((x) => x.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  async function save(e) {
    e.preventDefault();
    if (await act(() => api.post(choose ? `${url}/${who}` : url, { scheme, nominees: rows }), 'Saved.')) { setRows([emptyNominee()]); onSaved(); }
  }
  return (
    <form className="drg-form" onSubmit={save}>
      <h3>{choose ? 'Enter nominees for an employee' : 'Save my nominees'}</h3>
      {choose && <label>Employee<select required value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose</option>{people(choose).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>}
      <label>For<select value={scheme} onChange={(e) => setScheme(e.target.value)}>{schemes.map((s) => <option key={s}>{s}</option>)}</select></label>
      <div className="drg-wide small-muted">Saving replaces the nominees for {scheme}. The earlier ones are kept in the history.</div>
      {rows.map((r, i) => (
        <div key={i} className="drg-wide drg-filters">
          <input style={{ width: 200 }} placeholder="Nominee name" aria-label="Nominee name" required value={r.name} onChange={set(i, 'name')} />
          <input style={{ width: 150 }} placeholder="Relationship" aria-label="Relationship" required value={r.relationship} onChange={set(i, 'relationship')} />
          <input type="number" min="1" max="100" placeholder="Share %" aria-label="Share percent" required value={r.sharePct} onChange={set(i, 'sharePct')} style={{ width: 100 }} />
          <label>Born<input type="date" value={r.dateOfBirth} onChange={set(i, 'dateOfBirth')} /></label>
          <input style={{ width: 200 }} placeholder="Guardian (if under 18)" aria-label="Guardian" value={r.guardian} onChange={set(i, 'guardian')} />
          {rows.length > 1 && <button type="button" className="btn btn-sm" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      <div className="drg-wide">{notes}</div>
      <div className="drg-wide drg-actions">
        <button type="button" className="btn btn-sm" onClick={() => setRows((x) => [...x, emptyNominee()])}>Add another nominee</button>
        <span className={total === 100 ? 'small-muted' : 'drg-late'}>Total {total}% (must be 100%)</span>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || total !== 100}>Save nominees</button>
      </div>
    </form>
  );
}
const NomineeTable = ({ rows, withEmployee }) => (
  <Table empty="No nominee saved yet." head={[...(withEmployee ? ['Employee'] : []), 'For', 'Nominee', 'Relationship', 'Share', 'Born', 'Guardian']} rows={rows.map((n) => (
    <tr key={n.id}>{withEmployee && <td>{n.name}</td>}<td>{n.scheme}</td><td>{withEmployee ? n.nominee : n.name}</td><td>{n.relationship}</td><td>{n.sharePct}%</td><td>{fmt(n.dateOfBirth)}</td><td>{n.guardian || '—'}</td></tr>))} />
);

// ---- the employee's own view ----------------------------------------------------
function Mine() {
  const { data, error, load } = useData(`${BASE}/mine`);
  const { act, notes } = useAct();
  const [family, setFamily] = useState({});
  if (!data) return <Wait error={error} />;
  return (
    <>
      {notes}
      <Heading>Company benefits</Heading>
      <Table empty="No benefit has been listed yet." head={['Benefit', 'What it gives', 'Who can have it', 'How to claim', 'Mine']} rows={data.benefits.map((b) => (
        <tr key={b.id}>
          <td><b>{b.name}</b><div className="small-muted">{b.kind}{b.provider ? ` · ${b.provider}` : ''}{b.renewalDate ? ` · renews ${fmt(b.renewalDate)}` : ''}</div></td>
          <td style={{ whiteSpace: 'pre-wrap' }}>{b.details || '—'}</td><td>{b.whoCanJoin || '—'}</td><td style={{ whiteSpace: 'pre-wrap' }}>{b.howToClaim || '—'}</td>
          <td>
            {b.mine ? <span>{b.mine.status}{b.mine.fromDate ? ` from ${fmt(b.mine.fromDate)}` : ''}</span> : null}
            {b.canAsk && (!b.mine || ['Declined', 'Ended'].includes(b.mine.status)) && (
              <div className="drg-filters">
                <input placeholder="Family members to cover (optional)" aria-label={`Family members for ${b.name}`} value={family[b.id] || ''} onChange={(e) => setFamily((x) => ({ ...x, [b.id]: e.target.value }))} />
                <button type="button" className="btn btn-sm btn-primary" onClick={async () => { if (await act(() => api.post(`${BASE}/mine/benefits/${b.id}/ask`, { dependants: family[b.id] || '' }), 'Sent to HR.')) load(); }}>Ask to join</button>
              </div>
            )}
            {!b.mine && !b.canAsk && '—'}
          </td>
        </tr>))} />
      <Heading>My nominees</Heading>
      <NomineeTable rows={data.nominees} />
      <NomineeForm schemes={data.schemes} url={`${BASE}/mine/nominees`} onSaved={load} />
    </>
  );
}

// ---- benefits -------------------------------------------------------------------
function Benefits() {
  const { data, error, load } = useData(`${BASE}/benefits`);
  const [view, setView] = useState('list');
  if (!data) return <Wait error={error} />;
  const benefitOptions = data.benefits.map((b) => [b.id, b.name]);
  const who = people(data.people);
  return (
    <>
      <Tabs label="Benefit views" value={view} onChange={setView} tabs={[['list', 'Benefit list'], ['members', 'Who is on them', data.members.filter((m) => m.status === 'Asked').length || null], ['use', 'Use'], ['summary', 'Utilisation']]} />
      {view === 'list' && <Register url={`${BASE}/benefits`} rows={data.benefits} canWrite onChanged={load} addWords="Add a benefit" defaults={{ active: true }} empty="No benefit listed yet."
        fields={[{ key: 'name', label: 'Benefit' }, { key: 'kind', label: 'Kind', type: 'select', options: data.kinds }, { key: 'provider', label: 'Provider' }, { key: 'renewalDate', label: 'Renews on', type: 'date' }, { key: 'yearlyCost', label: 'Company cost per person a year (Rs)', type: 'number' }, { key: 'whoCanJoin', label: 'Who can have it' }, { key: 'details', label: 'What it gives', type: 'long' }, { key: 'howToClaim', label: 'How to claim', type: 'long' }, { key: 'canAsk', label: 'Employees can ask to join', type: 'checkbox' }, { key: 'active', label: 'In use', type: 'checkbox' }]}
        head={['Benefit', 'Kind', 'Provider', 'Renews', 'Cost a person', 'In use']} cells={(b) => [b.name, b.kind, b.provider || '—', fmt(b.renewalDate), rs(b.yearlyCost), b.active ? 'Yes' : 'No']} />}
      {view === 'members' && (
        <>
          <Download what="enrolments" name="Benefit enrolments" />
          <Register url={`${BASE}/members`} rows={data.members} canWrite onChanged={load} addWords="Add a person" empty="Nobody recorded yet."
            fields={[{ key: 'benefitId', label: 'Benefit', type: 'select', options: benefitOptions }, { key: 'employeeId', label: 'Employee', type: 'select', options: who }, { key: 'status', label: 'Status', type: 'select', options: data.statuses }, { key: 'fromDate', label: 'Covered from', type: 'date' }, { key: 'endDate', label: 'Covered until', type: 'date' }, { key: 'dependants', label: 'Family members covered', type: 'long' }, { key: 'note', label: 'Note' }]}
            head={['Benefit', 'Employee', 'Status', 'From', 'Until', 'Family covered']} cells={(m) => [m.benefit, m.name, m.status, fmt(m.fromDate), fmt(m.endDate), m.dependants || '—']} />
        </>
      )}
      {view === 'use' && <Register url={`${BASE}/uses`} rows={data.uses} canWrite onChanged={load} addWords="Record a use or claim" empty="Nothing recorded yet."
        fields={[{ key: 'benefitId', label: 'Benefit', type: 'select', options: benefitOptions }, { key: 'employeeId', label: 'Employee', type: 'select', options: who }, { key: 'usedOn', label: 'Date used', type: 'date' }, { key: 'amount', label: 'Amount (Rs)', type: 'number' }, { key: 'note', label: 'What for' }]}
        head={['Date', 'Benefit', 'Employee', 'Amount', 'What for']} cells={(u) => [fmt(u.usedOn), u.benefit, u.name, rs(u.amount), u.note || '—']} />}
      {view === 'summary' && (
        <>
          <Download what="utilisation" name="Benefit use" />
          <Table empty="No benefit listed yet." head={['Benefit', 'Enrolled', 'Waiting', 'Used by (12 months)', 'Claims', 'Amount', 'Company cost a year']} rows={data.summary.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.enrolled}</td><td>{s.asked}</td><td>{s.usedBy}</td><td>{s.claims}</td><td>{rs(s.amount)}</td><td>{rs(s.yearlyCost)}</td></tr>)} />
        </>
      )}
    </>
  );
}
function Nominees() {
  const { data, error, load } = useData(`${BASE}/nominations`);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <Download what="nominations" name="Nominees" />
      <Heading>{data.missing.length} employees have a nominee missing</Heading>
      <Table empty="Everybody has all three." head={['Employee', 'Department', 'Missing']} rows={data.missing.map((m) => <tr key={m.employeeId}><td>{m.name}</td><td>{m.department || '—'}</td><td>{m.missing.join(', ')}</td></tr>)} />
      <Heading>Saved nominees</Heading>
      <NomineeTable rows={data.rows} withEmployee />
      <NomineeForm schemes={data.schemes} url={`${BASE}/nominations`} choose={data.people} onSaved={load} />
    </>
  );
}

// ---- pay matrix -------------------------------------------------------------------
function Matrix() {
  const { data, error, load } = useData(`${BASE}/matrix`);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="drg-off">Monthly gross from each salary structure, by designation. Pay ranges and market figures are the ones typed here.</div>
      <Download what="matrix" name="Pay matrix" />
      <Table head={['Designation', 'People', 'Lowest', 'Middle', 'Highest', 'Range', 'Market', 'Below', 'Above']} rows={data.matrix.map((r) => (
        <tr key={r.designation} className={r.below || r.above ? 'drg-row-warn' : ''}><td>{r.designation}</td><td>{r.people}{r.noSalary ? ` (${r.noSalary} without salary)` : ''}</td><td>{rs(r.lowest)}</td><td>{rs(r.median)}</td><td>{rs(r.highest)}</td><td>{r.min === null ? 'Not set' : `${rs(r.min)} to ${rs(r.max)}`}</td><td>{rs(r.market)}</td><td>{r.below ?? '—'}</td><td>{r.above ?? '—'}</td></tr>))} />
      <Heading>{data.outside.length} people are outside their range</Heading>
      <Table empty="Nobody is outside a range that has been set." head={['Employee', 'Designation', 'Monthly', 'Range', 'Where']} rows={data.outside.map((o) => <tr key={o.employeeId}><td>{o.name}</td><td>{o.designation}</td><td>{rs(o.monthly)}</td><td>{rs(o.min)} to {rs(o.max)}</td><td>{o.where}</td></tr>)} />
      <Heading>Pay ranges</Heading>
      <Register url={`${BASE}/bands`} rows={data.bands} canWrite onChanged={load} addWords="Add a pay range" empty="No pay range set yet."
        fields={[{ key: 'designation', label: 'Designation', type: 'select', options: data.designations }, { key: 'minMonthly', label: 'Lowest monthly pay (Rs)', type: 'number' }, { key: 'maxMonthly', label: 'Highest monthly pay (Rs)', type: 'number' }, { key: 'marketMonthly', label: 'Market monthly pay (Rs)', type: 'number' }, { key: 'source', label: 'Where the market figure is from' }, { key: 'asOn', label: 'Figure as on', type: 'date' }]}
        head={['Designation', 'From', 'To', 'Market', 'Source']} cells={(b) => [b.designation, rs(b.minMonthly), rs(b.maxMonthly), rs(b.marketMonthly), b.source ? `${b.source}${b.asOn ? `, ${fmt(b.asOn)}` : ''}` : '—']} />
    </>
  );
}

// ---- salary revision rounds -----------------------------------------------------
function Rounds({ canApprove }) {
  const { data, error, load } = useData(`${BASE}/rounds`);
  const [openId, setOpenId] = useState('');
  const [adding, setAdding] = useState(false);
  if (!data) return <Wait error={error} />;
  if (openId) return <Round id={openId} canApprove={canApprove} onBack={() => { setOpenId(''); load(); }} />;
  return (
    <>
      <div className="drg-off">A round proposes new pay and gets it approved. It does not change any salary: enter approved pay in Salary Structure, and the round shows which lines are done.</div>
      <div className="drg-filters"><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/export`, { what: 'revisions', format: 'xlsx' }, 'Salary revisions.xlsx')}>Salary revision report</button><span className="drg-grow" />{!adding && <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Start a round</button>}</div>
      {adding && <FieldsForm title="Start a round" fields={[{ key: 'name', label: 'Name (like Yearly review 2027)' }, { key: 'effectiveMonth', label: 'New pay from', type: 'month' }, { key: 'note', label: 'Note', type: 'long' }]} onSubmit={(v) => api.post(`${BASE}/rounds`, v)} onDone={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} />}
      <Table empty="No round yet." head={['Round', 'From', 'Status', 'People', 'More a month', 'More a year', '']} rows={data.rounds.map((r) => (
        <tr key={r.id}><td>{r.name}</td><td>{r.effectiveMonth}</td><td>{r.status}</td><td>{r.people}</td><td>{rs(r.monthly)}{r.pct !== null ? ` (${r.pct}%)` : ''}</td><td>{rs(r.yearly)}</td><td className="drg-row-actions"><button type="button" className="btn btn-sm" onClick={() => setOpenId(r.id)}>Open</button></td></tr>))} />
    </>
  );
}
function Round({ id, canApprove, onBack }) {
  const { data, error, load } = useData(`${BASE}/rounds/${id}`);
  const { act, notes } = useAct();
  const [many, setMany] = useState({ percent: '', department: '' });
  const [why, setWhy] = useState('');
  if (!data) return <Wait error={error} />;
  const r = data.round;
  const draft = ['Draft', 'Returned'].includes(r.status);
  const go = async (fn, ok) => { if (await act(fn, ok)) load(); };
  return (
    <>
      <div className="drg-filters"><button type="button" className="btn btn-sm" onClick={onBack}>Back to the rounds</button><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/export`, { what: 'revisions', roundId: r.id, format: 'xlsx' }, `${r.name}.xlsx`)}>Download</button></div>
      <Heading>{r.name}: new pay from {r.effectiveMonth} ({r.status})</Heading>
      {r.decisionNote && <div className="drg-off">{r.status === 'Returned' ? 'Returned: ' : 'Note: '}{r.decisionNote}</div>}
      <Kpis items={[[data.totals.people, 'People'], [rs(data.totals.current), 'Now a month'], [rs(data.totals.proposed), 'Proposed a month'], [rs(data.totals.yearly), 'More a year'], ...(data.notEntered === null ? [] : [[data.notEntered, 'Not yet in salary structure', data.notEntered > 0]])]} />
      {notes}
      {draft && (
        <>
          <form className="drg-filters" onSubmit={(e) => { e.preventDefault(); go(() => api.post(`${BASE}/rounds/${r.id}/add-many`, many), (x) => `Added ${x.data.added}.`); }}>
            <label>Add everyone at<input type="number" min="0.1" max="100" step="any" required value={many.percent} onChange={(e) => setMany((m) => ({ ...m, percent: e.target.value }))} style={{ width: 90 }} />%</label>
            <select aria-label="Department" value={many.department} onChange={(e) => setMany((m) => ({ ...m, department: e.target.value }))}><option value="">All departments</option>{data.departments.map((d) => <option key={d}>{d}</option>)}</select>
            <button type="submit" className="btn btn-sm">Add</button>
          </form>
          <FieldsForm title="Add or change one person" fields={[{ key: 'employeeId', label: 'Employee', type: 'select', options: data.people.map((p) => [p.id, `${p.name} (now ${rs(p.monthly)})`]) }, { key: 'proposedMonthly', label: 'New monthly pay (Rs)', type: 'number' }, { key: 'reason', label: 'Reason' }]} onSubmit={(v) => api.put(`${BASE}/rounds/${r.id}/lines`, v)} onDone={load} />
        </>
      )}
      <Table empty="Nobody added yet." head={['Employee', 'Department', 'Was', 'Proposed', 'Increase', 'Reason', r.status === 'Approved' ? 'In salary structure' : '']} rows={data.lines.map((l) => (
        <tr key={l.id}><td>{l.name}</td><td>{l.department || '—'}</td><td>{rs(l.currentMonthly)}</td><td>{rs(l.proposedMonthly)}</td><td>{rs(l.increase)}{l.pct !== null ? ` (${l.pct}%)` : ''}</td><td>{l.reason || '—'}</td>
          <td className="drg-row-actions">{draft ? <button type="button" className="btn btn-sm" onClick={() => go(() => api.delete(`${BASE}/rounds/${r.id}/lines/${l.id}`), 'Removed.')}>Remove</button> : r.status === 'Approved' ? (l.entered ? 'Yes' : <span className="drg-late">Not yet</span>) : ''}</td></tr>))} />
      {draft && (
        <div className="drg-filters">
          <button type="button" className="btn btn-sm btn-primary" disabled={!data.lines.length} onClick={() => go(() => api.post(`${BASE}/rounds/${r.id}/send`), 'Sent for approval.')}>Send for approval</button>
          <button type="button" className="btn btn-sm" onClick={async () => { if (window.confirm('Remove this round and its lines?') && await act(() => api.delete(`${BASE}/rounds/${r.id}`), 'Removed.')) onBack(); }}>Remove the round</button>
        </div>
      )}
      {r.status === 'Waiting approval' && (canApprove ? (
        <div className="drg-filters">
          <button type="button" className="btn btn-sm btn-primary" onClick={() => { if (window.confirm(`Approve ${data.totals.people} lines, ${rs(data.totals.yearly)} more a year?`)) go(() => api.post(`${BASE}/rounds/${r.id}/decide`, { decision: 'approve' }), 'Approved.'); }}>Approve</button>
          <input style={{ width: 320 }} placeholder="Why it is returned" aria-label="Why it is returned" value={why} onChange={(e) => setWhy(e.target.value)} />
          <button type="button" className="btn btn-sm" onClick={() => go(() => api.post(`${BASE}/rounds/${r.id}/decide`, { decision: 'return', note: why }), 'Returned.')}>Return it</button>
        </div>
      ) : <div className="small-muted">Waiting for the Super Admin.</div>)}
    </>
  );
}

// ---- special payments and the second check ---------------------------------------
function Special({ canApprove }) {
  const { data, error, load } = useData(`${BASE}/special`);
  const checks = useData(`${BASE}/checks`);
  const { act, notes } = useAct();
  const [adding, setAdding] = useState(false);
  if (!data) return <Wait error={error} />;
  const again = () => { load(); checks.load(); };
  const go = async (fn, ok) => { if (await act(fn, ok)) again(); };
  const decide = (row, decision) => {
    const note = decision === 'reject' ? window.prompt('Why is it rejected?') : null;
    if (decision === 'reject' && !note) return;
    if (decision === 'approve' && !window.confirm(`Approve ${rs(row.amount)} ${row.kind} for ${row.name}?`)) return;
    go(() => api.post(`${BASE}/special/${row.id}/decide`, { decision, note }), decision === 'approve' ? 'Approved.' : 'Rejected.');
  };
  return (
    <>
      <div className="drg-off">A request and its approval. Nothing is paid from here: add an approved payment in payroll as today, then mark it entered.</div>
      <div className="drg-filters"><button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/export`, { what: 'special', format: 'xlsx' }, 'Special payments.xlsx')}>Download</button><span className="drg-grow" />{!adding && <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Ask for a payment</button>}</div>
      {adding && <FieldsForm title="Ask for a special payment" fields={[{ key: 'employeeId', label: 'Employee', type: 'select', options: people(data.people) }, { key: 'kind', label: 'Kind', type: 'select', options: data.kinds }, { key: 'amount', label: 'Amount (Rs)', type: 'number' }, { key: 'payMonth', label: 'Pay month', type: 'month' }, { key: 'reason', label: 'Reason', type: 'long' }]} onSubmit={(v) => api.post(`${BASE}/special`, v)} onDone={() => { setAdding(false); again(); }} onCancel={() => setAdding(false)} />}
      {notes}
      <Table empty="No request yet." head={['Employee', 'Kind', 'Amount', 'Month', 'Reason', 'Status', '']} rows={data.rows.map((r) => (
        <tr key={r.id}><td>{r.name}</td><td>{r.kind}</td><td>{rs(r.amount)}</td><td>{r.payMonth}</td><td>{r.reason}</td><td>{r.status}{r.decidedByName ? ` · ${r.decidedByName}` : ''}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</td>
          <td className="drg-row-actions">
            {r.status === 'Waiting' && canApprove && <><button type="button" className="btn btn-sm btn-primary" onClick={() => decide(r, 'approve')}>Approve</button><button type="button" className="btn btn-sm" onClick={() => decide(r, 'reject')}>Reject</button></>}
            {r.status === 'Waiting' && <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm('Remove this request?')) go(() => api.delete(`${BASE}/special/${r.id}`), 'Removed.'); }}>Remove</button>}
            {r.status === 'Approved' && <button type="button" className="btn btn-sm" onClick={() => go(() => api.post(`${BASE}/special/${r.id}/entered`), 'Marked as entered.')}>Entered in payroll</button>}
          </td></tr>))} />
      <Heading>Second person’s check (incentives and special payments, last 6 months){checks.data ? `: ${checks.data.waiting} not checked` : ''}</Heading>
      {!checks.data ? <Wait error={checks.error} /> : <Table empty="Nothing to check." head={['Employee', 'Payment', 'Month', 'Amount', 'Approved by', 'Checked', '']} rows={checks.data.rows.map((c) => (
        <tr key={`${c.source}-${c.sourceId}`}><td>{c.name}</td><td>{c.what}</td><td>{c.month || '—'}</td><td>{rs(c.amount)}</td><td>{c.approvedBy || '—'}</td><td>{c.checkedBy ? `${c.checkedBy}${c.changed ? ' (amount changed since)' : ''}` : 'Not yet'}</td>
          <td className="drg-row-actions">{c.mayCheck && <button type="button" className="btn btn-sm" onClick={() => go(() => api.post(`${BASE}/checks`, { source: c.source, sourceId: c.sourceId }), 'Checked.')}>I checked it</button>}</td></tr>))} />}
    </>
  );
}

function Maternity() {
  const { data, error, load } = useData(`${BASE}/maternity`);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="drg-off">Days worked are counted from attendance in the 12 months before the expected date. The Act asks for 80 days. This is a record, not legal advice.</div>
      <Register url={`${BASE}/maternity`} rows={data.rows} canWrite onChanged={load} addWords="Add a case" empty="No case recorded."
        fields={[{ key: 'employeeId', label: 'Employee', type: 'select', options: people(data.people) }, { key: 'expectedOn', label: 'Expected date', type: 'date' }, { key: 'noticeOn', label: 'Told the company on', type: 'date' }, { key: 'leaveFrom', label: 'Leave from', type: 'date' }, { key: 'leaveTo', label: 'Leave to', type: 'date' }, { key: 'medicalBonusOn', label: 'Medical bonus paid on', type: 'date' }, { key: 'medicalBonusAmount', label: 'Medical bonus (Rs)', type: 'number' }, { key: 'nursingBreaksFrom', label: 'Nursing breaks from', type: 'date' }, { key: 'crecheNote', label: 'Creche arrangement' }, { key: 'note', label: 'Note', type: 'long' }]}
        head={['Employee', 'Expected', 'Days worked', '80 days met', 'Leave', 'Medical bonus', 'Nursing breaks from']}
        cells={(c) => [c.name, fmt(c.expectedOn), c.daysWorked, c.eligible ? 'Yes' : 'No', c.leaveFrom ? `${fmt(c.leaveFrom)} to ${fmt(c.leaveTo)}` : '—', c.medicalBonusOn ? `${rs(c.medicalBonusAmount)} on ${fmt(c.medicalBonusOn)}` : '—', fmt(c.nursingBreaksFrom)]} />
    </>
  );
}

function Section({ ctx, reload }) {
  const [view, setView] = useState(ctx.manage ? 'benefits' : 'mine');
  if (!ctx.manage) return <Mine />;
  const tabs = [['benefits', 'Benefits'], ['nominees', 'Nominees'], ['matrix', 'Pay matrix'], ['rounds', 'Salary revision'], ['special', 'Special payments'], ...(ctx.hr ? [['maternity', 'Maternity']] : []), ...(ctx.mine ? [['mine', 'My own']] : []), ...(ctx.canApprove ? [['settings', 'Settings']] : [])];
  return (
    <>
      <Tabs label="Pay and benefits views" value={view} onChange={setView} tabs={tabs} />
      {view === 'benefits' && <Benefits />}
      {view === 'nominees' && <Nominees />}
      {view === 'matrix' && <Matrix />}
      {view === 'rounds' && <Rounds canApprove={ctx.canApprove} />}
      {view === 'special' && <Special canApprove={ctx.canApprove} />}
      {view === 'maternity' && <Maternity />}
      {view === 'mine' && <Mine />}
      {view === 'settings' && <FieldsForm title="What employees see" initial={{ employeesOn: ctx.employeesOn }} fields={[{ key: 'employeesOn', label: 'Employees see company benefits and enter their nominees (Payroll > Benefits & nominees)', type: 'checkbox' }]} onSubmit={(v) => api.put(`${BASE}/settings`, v)} onDone={reload} />}
    </>
  );
}

// INSIDE THE EXISTING PAYROLL TABS (founder 2026-12-05: "not separate tabs"): Cut-off checks sits under Process Payroll, HR budget & cost
// under the Dashboard's Report, Pay & benefits under Salary Structure (an employee sees their benefits under their own salary screen).
export function CutoffFold() {
  const { data: ctx } = useData(`${BASE}/context`);
  return ctx && ctx.manage ? <Fold id="cutoff" title="Cut-off checks" hint="Before running the month's payroll"><CutoffSection /></Fold> : null;
}
export function BudgetFold() {
  const { user } = useAuth();
  return seesBudget(user) ? <Fold id="budget" title="HR budget & cost"><BudgetSection /></Fold> : null;
}
function BenefitsBody({ ctx, reload }) { return <Section ctx={ctx} reload={reload} />; }
export function BenefitsFold() {
  const { data: ctx, load } = useData(`${BASE}/context`);
  if (!ctx || !(ctx.manage || ctx.mine)) return null;
  return <Fold id="benefits" title={ctx.manage ? 'Pay & benefits' : 'Benefits & nominees'}><BenefitsBody ctx={ctx} reload={load} /></Fold>;
}

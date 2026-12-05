// The monthly HR summary (HR gap area 15): a section beside the HRMS Dashboard for HR, Admin and the Super Admin.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, getFile } from './Complaints.jsx';
import { Besides, FieldsForm, Table, Heading, fmt } from './RegisterKit.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const BASE = '/hr-summary';
const num = (v, unit = '') => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-IN')}${unit}`);
const change = (m) => (m.change === null ? '—' : m.change === 0 ? 'same' : `${m.change > 0 ? '+' : ''}${Number(m.change).toLocaleString('en-IN')}`);
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Note({ month, note, onSaved }) {
  const [text, setText] = useState(note?.text || '');
  const { busy, act, notes } = useAct();
  return (
    <>
      <textarea rows="3" style={{ width: '100%' }} aria-label="Note for the month" placeholder="What happened this month and what is being done about it" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="drg-filters">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={async () => { if (await act(() => api.put(`${BASE}/note`, { month, text }), 'Saved.')) onSaved(); }}>Save the note</button>
        {note && <span className="small-muted">Last saved by {note.by}, {fmt(note.on)}</span>}
      </div>
      {notes}
    </>
  );
}

function Section() {
  const [month, setMonth] = useState('');
  const [limits, setLimits] = useState(false);
  const { data, error, load } = useData(`${BASE}?month=${month}`);
  if (!data) return <Wait error={error || ''} />;
  const download = (what, name) => getFile(`${BASE}/export`, { month: data.month, what, format: 'xlsx' }, `${name} ${data.month}.xlsx`);
  return (
    <>
      <div className="drg-filters">
        <label htmlFor="hs-month">Month</label>
        <select id="hs-month" value={data.month} onChange={(e) => setMonth(e.target.value)}>{data.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
        {data.partMonth && <span className="small-muted">The month is not over yet.</span>}
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => download('', 'HR summary')}>Download summary</button>
        <button type="button" className="btn btn-sm" onClick={() => download('departments', 'HR departments')}>Departments</button>
        <button type="button" className="btn btn-sm" onClick={() => download('weekly', 'HR week')}>Last 7 days</button>
        {data.canSetTargets && <button type="button" className="btn btn-sm" onClick={() => setLimits(!limits)}>Limits</button>}
      </div>
      {limits && <FieldsForm title="Flag a number when it goes past (leave empty for no limit)" initial={Object.fromEntries(Object.entries(data.targets).map(([k, v]) => [k, v ?? '']))} onSubmit={(v) => api.put(`${BASE}/targets`, v)} onDone={() => { setLimits(false); load(); }} onCancel={() => setLimits(false)} fields={[
        { key: 'attritionPct', label: 'Attrition % in a month', type: 'number' }, { key: 'absencePct', label: 'Absence without leave %', type: 'number' }, { key: 'latePerPerson', label: 'Late arrivals per person', type: 'number' }, { key: 'ticketsOpen', label: 'Tickets open', type: 'number' }, { key: 'waitingApprovals', label: 'Requests waiting over 3 days', type: 'number' }]} />}
      {data.alerts.length > 0 && <div className="drg-off">{data.alerts.map((a) => <div key={a}>{a}</div>)}</div>}
      <Table head={['Measure', monthName(data.month), 'Month before', 'Change', 'Limit']} rows={data.metrics.map((m) => (
        <tr key={m.key} className={m.off ? 'drg-row-bad' : ''}><td>{m.label}</td><td>{num(m.now, m.unit)}</td><td>{num(m.before, m.unit)}</td><td>{change(m)}</td><td>{num(m.target, m.unit)}</td></tr>))} />
      <div className="small-muted drg-note">{data.footnotes}</div>
      <Heading>Departments that need attention first</Heading>
      <Table head={['Department', 'People', 'Joined', 'Left', 'Absence', 'Late per person', 'Leave days', 'Tickets open', 'Why look']} rows={data.departments.map((d) => (
        <tr key={d.name} className={d.reasons.length > 1 ? 'drg-row-warn' : ''}><td>{d.name}</td><td>{d.people}</td><td>{d.joined}</td><td>{d.left}</td><td>{num(d.absencePct, '%')}</td><td>{num(d.latePerPerson)}</td><td>{num(d.leaveDays)}</td><td>{d.openTickets}</td><td>{d.reasons.join('; ') || '—'}</td></tr>))} />
      <Heading>{data.waiting.total === 1 ? '1 request' : `${data.waiting.total} requests`} waiting more than 3 days</Heading>
      <Table empty="Nothing has been waiting that long." head={['Waiting with', 'Requests', 'What', 'Oldest']} rows={data.waiting.people.map((w) => <tr key={w.name}><td>{w.name}</td><td>{w.count}</td><td>{w.what}</td><td>{w.oldestDays} days</td></tr>)} />
      <Heading>Last six months</Heading>
      <Table head={['Month', 'People', 'Joined', 'Left', 'Attrition']} rows={data.trend.map((t) => <tr key={t.month}><td>{t.label}</td><td>{num(t.headcount)}</td><td>{num(t.joined)}</td><td>{num(t.left)}</td><td>{num(t.attritionPct, '%')}</td></tr>)} />
      <Heading>Last 7 days ({fmt(data.weekly.from)} to {fmt(data.weekly.to)})</Heading>
      <Table head={['Measure', 'Count']} rows={data.weekly.rows.map(([k, v]) => <tr key={k}><td>{k}</td><td>{num(v)}</td></tr>)} />
      <Heading>Note for {monthName(data.month)}</Heading>
      <Note key={data.month} month={data.month} note={data.note} onSaved={load} />
    </>
  );
}

export default function HrSummarySections({ children }) {
  const { user } = useAuth();
  const show = [user.role, user.hrmsRole].some((r) => ['SUPER_ADMIN', 'ADMIN', 'HR'].includes(r));
  return <Besides label="HRMS Dashboard sections" first="Dashboard" sections={show ? [{ key: 'summary', label: 'Monthly summary', element: <Section /> }] : []}>{children}</Besides>;
}

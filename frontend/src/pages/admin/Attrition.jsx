// ---------------------------------------------------------------------------
// ATTRITION AND RETENTION: a section of Administration > HR audit checks (HR gap area 5, founder 2026-12-03). Not a module of its own.
// Numbers come from GET /api/hr-audit/attrition (utils/attrition.js). The only things saved from here are exit interviews and retention
// actions, which are HR's own notes.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { NoteForm, openNoteFile, pretty } from './AuditNotes.jsx';
import './Compliance.css';

const VIEWS = [['trend', 'Month by month'], ['departments', 'Departments'], ['groups', 'Joining groups'], ['leavers', 'Reasons and leavers'], ['absence', 'Absenteeism'], ['watch', 'Early signs'], ['actions', 'Retention actions']];
const num = (v, unit = '') => (v === null || v === undefined ? '—' : `${v}${unit}`);

function useData(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api.get(url).then((r) => { setData(r.data); setError(''); }).catch((e) => setError(e.response?.data?.error || 'Could not load.'));
  }, [url]);
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, load };
}
const Wait = ({ error }) => <div className={error ? 'error-text cp-empty' : 'cp-empty'}>{error || 'Working it out…'}</div>;

function Downloads({ what, query }) {
  const [err, setErr] = useState('');
  async function go(format) {
    setErr('');
    try {
      const res = await api.get('/hr-audit/attrition/export', { params: { what, format, ...query }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = `HR attrition - ${what}.${format}`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { setErr('The file could not be made.'); }
  }
  return <span className="cp-dl"><button type="button" className="btn btn-sm" onClick={() => go('xlsx')}>Excel</button><button type="button" className="btn btn-sm" onClick={() => go('csv')}>CSV</button>{err && <span className="error-text">{err}</span>}</span>;
}

function Table({ head, rows, empty = 'Nothing to show for this period.' }) {
  if (!rows.length) return <div className="cp-empty">{empty}</div>;
  return (
    <div className="tbl-wrap tbl-fit">
      <table>
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

const Bar = ({ value, max }) => <span aria-hidden="true" style={{ display: 'inline-block', height: 8, borderRadius: 4, background: 'var(--brand, #4a6f64)', width: `${max ? Math.round((value / max) * 120) : 0}px`, marginRight: 8, verticalAlign: 'middle' }} />;

function Leavers({ data, query, canWrite, reload }) {
  const [form, setForm] = useState(null);
  const page = usePaged(data.leavers);
  const max = Math.max(0, ...data.reasons.map((r) => r.count));
  const s = data.interviewSummary;
  return (
    <>
      <div className="cp-bar"><h3 className="cp-label">Reasons for leaving</h3><span className="cp-grow" /><Downloads what="reasons" query={query} /></div>
      <Table head={['Reason', 'People', 'Share']} rows={data.reasons.map((r) => <tr key={r.reason}><td>{r.reason}</td><td><Bar value={r.count} max={max} />{r.count}</td><td>{num(r.pct, '%')}</td></tr>)} />
      {s && <div className="cp-hint">
        Exit interviews recorded for {s.done} of {s.of} leavers.
        {!!s.wouldReturn.length && ` Would work here again: ${s.wouldReturn.map((x) => `${x.answer} ${x.count}`).join(', ')}.`}
        {!!s.mainReason.length && ` Main reasons told in interviews: ${s.mainReason.map((x) => `${x.answer} ${x.count}`).join(', ')}.`}
      </div>}
      <div className="cp-bar"><h3 className="cp-label">People who left</h3><span className="cp-grow" /><Downloads what="leavers" query={query} /></div>
      <Table
        head={['Name', 'Department', 'Joined', 'Last working day', 'Months here', 'Reason', ...(canWrite ? ['Exit interview'] : [])]}
        rows={page.slice.map((p) => (
          <tr key={p.employeeId}>
            <td><Link to={`/employees/${p.employeeId}`}>{p.name}</Link><span className="cp-sub">{p.code}</span></td>
            <td>{p.department}</td><td>{pretty(p.joined) || '—'}</td><td>{pretty(p.lwd)}</td><td>{num(p.months)}</td><td>{p.reason}</td>
            {canWrite && <td>
              {p.interview ? <>{pretty(p.interview.onDate)}{p.interview.data.wouldReturn ? <span className="cp-sub">Would return: {p.interview.data.wouldReturn}</span> : null}</> : <span className="cp-sub">Not recorded</span>}
              <button type="button" className="cp-link" style={{ marginLeft: 8 }} onClick={() => setForm(p)}>{p.interview ? 'Open' : 'Record'}</button>
              {p.interview?.hasFile && <button type="button" className="cp-link" style={{ marginLeft: 8 }} onClick={() => openNoteFile(p.interview)}>Paper</button>}
            </td>}
          </tr>
        ))}
      />
      {page.total > 0 && <Pager page={page} noun="people" />}
      {form && <NoteForm kind="exitInterview" subjectId={form.employeeId} employeeId={form.employeeId} who={`${form.name}, left on ${pretty(form.lwd)}`} note={form.interview} onClose={() => setForm(null)} onSaved={reload} />}
    </>
  );
}

function Absence() {
  const [months, setMonths] = useState(3);
  const { data, error } = useData(`/hr-audit/attrition/absence?months=${months}`);
  return (
    <>
      <div className="cp-bar">
        <label htmlFor="ab-months">Period</label>
        <select id="ab-months" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[1, 3, 6, 12].map((m) => <option key={m} value={m}>{m === 1 ? 'This month' : `Last ${m} months`}</option>)}</select>
        <span className="cp-grow" /><Downloads what="absence" query={{ months }} />
      </div>
      {!data ? <Wait error={error} /> : (
        <>
          <div className="cp-hint">{data.notes}</div>
          <Table head={['Month', 'Absent days', 'Working days', 'Absenteeism']} rows={data.monthly.map((m) => <tr key={m.key}><td>{m.label}</td><td>{m.absentDays}</td><td>{m.workingDays}</td><td>{num(m.pct, '%')}</td></tr>)} />
          <h3 className="cp-label" style={{ marginTop: 14 }}>By department, highest first</h3>
          <Table head={['Department', 'Absent days', 'Working days', 'Absenteeism']} rows={data.departments.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.absentDays}</td><td>{d.workingDays}</td><td>{num(d.pct, '%')}</td></tr>)} />
        </>
      )}
    </>
  );
}

function Watch() {
  const { data, error } = useData('/hr-audit/attrition/watch');
  const page = usePaged(data ? data.people : []);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="cp-note">{data.notes}</div>
      <div className="cp-bar"><span>{data.people.length} of {data.looked} people show {data.signsNeeded} or more signs.</span><span className="cp-grow" /><Downloads what="watch" query={{}} /></div>
      <Table
        empty="Nobody shows that many signs just now."
        head={['Name', 'Department', 'Months here', 'What was seen']}
        rows={page.slice.map((p) => (
          <tr key={p.employeeId}>
            <td><Link to={`/employees/${p.employeeId}`}>{p.name}</Link><span className="cp-sub">{p.code}</span></td>
            <td>{p.department}</td><td>{num(p.months)}</td><td className="cp-wide">{p.signs.map((x) => <span key={x} className="cp-sub">• {x}</span>)}</td>
          </tr>
        ))}
      />
      {page.total > 0 && <Pager page={page} noun="people" />}
    </>
  );
}

function Actions({ canWrite }) {
  const { data, error, load } = useData('/hr-audit/notes?kind=retentionAction');
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');
  if (!data) return <Wait error={error} />;
  const today = new Date().toISOString().slice(0, 10);
  const rows = [...data.notes].sort((a, b) => (a.status === 'Open' ? 0 : 1) - (b.status === 'Open' ? 0 : 1) || a.dueOn.localeCompare(b.dueOn));
  async function remove(n) {
    if (!window.confirm(`Remove "${n.title}"?`)) return;
    try { await api.delete(`/hr-audit/notes/${n.id}`); load(); } catch (e) { setErr(e.response?.data?.error || 'It could not be removed.'); }
  }
  return (
    <>
      <div className="cp-bar">
        <span>What is being done to keep people: each action with who, by when, and what came of it.</span><span className="cp-grow" />
        {canWrite && <button type="button" className="btn btn-sm btn-primary" onClick={() => setForm({})}>Add an action</button>}
        <Downloads what="actions" query={{}} />
      </div>
      {err && <div className="error-text">{err}</div>}
      <Table
        empty="No retention action has been written down yet."
        head={['Action', 'Department', 'Who', 'Due', 'Status', ...(canWrite ? [''] : [])]}
        rows={rows.map((n) => (
          <tr key={n.id} className={n.status === 'Open' && n.dueOn < today ? 'cp-row-bad' : ''}>
            <td className="cp-wide">{n.title}{n.note && <span className="cp-sub">{n.note}</span>}</td>
            <td>{n.data.department || 'Whole company'}</td><td>{n.data.owner || '—'}</td><td>{pretty(n.dueOn)}{n.status === 'Open' && n.dueOn < today && <span className="cp-sub cp-late">Overdue</span>}</td><td>{n.status}</td>
            {canWrite && <td><span className="cp-actions"><button type="button" className="btn btn-sm" onClick={() => setForm(n)}>Change</button><button type="button" className="btn btn-sm" onClick={() => remove(n)}>Remove</button></span></td>}
          </tr>
        ))}
      />
      {form && <NoteForm kind="retentionAction" subjectId="company" note={form.id ? form : null} onClose={() => setForm(null)} onSaved={load} />}
    </>
  );
}

export default function Attrition({ canWrite }) {
  const [view, setView] = useState('trend');
  const [months, setMonths] = useState(12);
  const [department, setDepartment] = useState('');
  const query = { months, department };
  const { data, error, load } = useData(`/hr-audit/attrition?months=${months}&department=${encodeURIComponent(department)}`);
  const usesPeriod = ['trend', 'departments', 'groups', 'leavers'].includes(view);
  const t = data && data.totals;
  const maxLeft = data ? Math.max(0, ...data.monthly.map((m) => m.left)) : 0;
  return (
    <div className="cp">
      <div className="cp-bar cp-tabs" role="tablist" aria-label="Attrition views">
        {VIEWS.filter(([k]) => canWrite || k !== 'watch').map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={view === k} className={`cp-tab${view === k ? ' on' : ''}`} onClick={() => setView(k)}>{label}</button>)}
      </div>
      {usesPeriod && (
        <>
          <div className="cp-bar">
            <label htmlFor="at-months">Period</label>
            <select id="at-months" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24, 36].map((m) => <option key={m} value={m}>Last {m} months</option>)}</select>
            <label htmlFor="at-dept">Department</label>
            <select id="at-dept" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {(data ? data.departmentNames : department ? [department] : []).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            {data && <span className="small-muted">{data.period.label}</span>}
          </div>
          {!data && <Wait error={error} />}
          {data && (
            <div className="cp-kpis">
              <div className="cp-kpi"><b>{num(t.attritionPct, '%')}</b><span>Attrition in the period</span></div>
              <div className="cp-kpi"><b>{num(t.yearlyAttritionPct, '%')}</b><span>Attrition, as a yearly rate</span></div>
              <div className="cp-kpi"><b>{num(t.retentionPct, '%')}</b><span>Retention</span></div>
              <div className="cp-kpi"><b>{t.left}</b><span>Left ({t.joined} joined)</span></div>
              <div className="cp-kpi"><b>{t.earlyLeavers}</b><span>Left within 90 days of joining</span></div>
              <div className="cp-kpi"><b>{num(t.avgMonthsBeforeLeaving)}</b><span>Average months before leaving</span></div>
              <div className="cp-kpi"><b>{t.headcountNow}</b><span>Working now</span></div>
            </div>
          )}
          {data && <div className="cp-hint">{data.notes}{t.leftWithoutDate ? ` ${t.leftWithoutDate} people marked as left have no last working day recorded.` : ''}</div>}
        </>
      )}
      {data && view === 'trend' && (
        <>
          <div className="cp-bar"><span className="cp-grow" /><Downloads what="monthly" query={query} /></div>
          <Table head={['Month', 'Headcount at end', 'Joined', 'Left', 'Attrition']} rows={data.monthly.map((m) => <tr key={m.month}><td>{m.label}</td><td>{m.headcount}</td><td>{m.joined}</td><td><Bar value={m.left} max={maxLeft} />{m.left}</td><td>{num(m.attritionPct, '%')}</td></tr>)} />
        </>
      )}
      {data && view === 'departments' && (
        <>
          <div className="cp-bar"><span>Highest attrition first.</span><span className="cp-grow" /><Downloads what="departments" query={query} /></div>
          <Table head={['Department', 'Working now', 'Joined', 'Left', 'Attrition', 'Retention']} rows={data.departments.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.headcount}</td><td>{d.joined}</td><td>{d.left}</td><td>{num(d.attritionPct, '%')}</td><td>{num(d.retentionPct, '%')}</td></tr>)} />
        </>
      )}
      {data && view === 'groups' && (
        <>
          <div className="cp-bar"><span>Of the people who joined in each month, how many are still here.</span><span className="cp-grow" /><Downloads what="cohorts" query={query} /></div>
          <Table empty="Nobody joined in this period." head={['Joined in', 'Joined', 'Still here', 'Left within 90 days', 'Retained']} rows={data.cohorts.map((c) => <tr key={c.month}><td>{c.label}</td><td>{c.joined}</td><td>{c.stillHere}</td><td>{c.leftWithin90}</td><td>{num(c.retainedPct, '%')}</td></tr>)} />
        </>
      )}
      {data && view === 'leavers' && <Leavers data={data} query={query} canWrite={canWrite} reload={load} />}
      {view === 'absence' && <Absence />}
      {view === 'watch' && canWrite && <Watch />}
      {view === 'actions' && <Actions canWrite={canWrite} />}
    </div>
  );
}

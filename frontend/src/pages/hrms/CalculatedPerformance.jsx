import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { isHR as hasHrmsAdmin } from '../../permissions';
import Combo from '../../components/Combo.jsx';
import ExportMenu from '../../components/ExportMenu.jsx';
import PeopleFilterBar, { OPENING_PEOPLE_FILTERS, peopleMatches, peopleOptions } from '../../components/PeopleFilterBar.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ListEmpty } from '../../components/ui/ListFilters.jsx';
import { Panel, PanelHead } from '../../components/proto.jsx';

// CALCULATED PERFORMANCE (founder 2026-12-15): inside Reports, above the reviews people type in. Each person's attendance and
// monthly target for the month so far, and the score worked out from them (backend utils/performanceScore.js). Read only.
const thisMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const bandClass = (b) => (b === 'High' ? 'priority-low' : b === 'Low' ? 'priority-high' : '');
const SORTS = {
  high: (a, b) => (b.score ?? -1) - (a.score ?? -1),
  low: (a, b) => (a.score ?? 1000) - (b.score ?? 1000),
  name: (a, b) => String(a.employee.name).localeCompare(String(b.employee.name)),
};

export default function CalculatedPerformance() {
  const { user } = useAuth();
  const hrView = hasHrmsAdmin(user);
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pf, setPf] = useState({ q: '', ...OPENING_PEOPLE_FILTERS, band: '' });
  const [sort, setSort] = useState('high');

  useEffect(() => {
    let live = true;
    setData(null); setError('');
    api.get('/performance/calculated', { params: { month } })
      .then((res) => { if (live) setData(res.data); })
      .catch((e) => { if (live) setError(e?.response?.data?.error || 'Could not load the calculated scores.'); });
    return () => { live = false; };
  }, [month]);

  const rows = data ? data.rows : [];
  const shown = useMemo(() => rows.filter((r) => peopleMatches(r, hrView ? pf : { ...pf, empStatus: '' })
    && (!pf.q || `${r.employee.name} ${r.employee.employeeCode}`.toLowerCase().includes(pf.q.toLowerCase()))
    && (!pf.band || r.band === pf.band)).sort(SORTS[sort] || SORTS.high), [rows, pf, sort, hrView]);
  const page = usePaged(shown);
  const opts = peopleOptions(rows);
  const scored = shown.filter((r) => r.score != null);
  const avg = scored.length ? Math.round(scored.reduce((n, r) => n + r.score, 0) / scored.length) : null;
  const count = (b) => scored.filter((r) => r.band === b).length;
  const w = data && data.weights ? data.weights : { attendance: 50, target: 50 };

  return (
    <Panel style={{ marginBottom: 16 }}>
      <PanelHead title={`Calculated performance: attendance and monthly targets${month === thisMonth() ? ' (so far this month)' : ''}`}>
        <label className="lb-f" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', margin: 0 }}>
          <span>Month</span>
          <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </label>
        <ExportMenu url="/performance/calculated" params={{ month }} disabled={!rows.length} />
      </PanelHead>
      <div style={{ padding: '0 16px 12px' }}>
        <div className="small-muted" style={{ marginBottom: 8 }}>
          {monthName(month)}. Score = {w.attendance}% attendance + {w.target}% monthly target. Attendance is paid days out of working days so far; the
          target is joinings out of the monthly target. People with no monthly target (and Medical, which is measured by team category
          targets) are scored on attendance alone. 75 and above is High, 50 and above Medium, below 50 Low.
        </div>
        {error && <div className="notice red">{error}</div>}
        {!error && !data && <div className="small-muted">Working out the scores…</div>}
        {data && (
          <>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '4px 0 10px' }}>
              <span><b>{shown.length}</b> people</span>
              <span>Average score <b>{avg == null ? '—' : `${avg}%`}</b></span>
              <span>High <b>{count('High')}</b></span>
              <span>Medium <b>{count('Medium')}</b></span>
              <span>Low <b>{count('Low')}</b></span>
            </div>
            <PeopleFilterBar
              filters={pf} setFilters={setPf} people={hrView} activeFirst
              departments={hrView ? opts.departments : undefined} roles={hrView ? opts.roles : undefined}
              shown={shown.length} total={rows.length} search={hrView ? undefined : 'Name or ID'}
              labels={{ band: 'Band' }}
            >
              <Combo value={pf.band} title="Band" onChange={(e) => setPf((f) => ({ ...f, band: e.target.value }))}>
                <option value="">All bands</option>
                {['High', 'Medium', 'Low'].map((b) => <option key={b}>{b}</option>)}
              </Combo>
              <label className="lf-sort">
                Sort
                <Combo value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="high">Score (high to low)</option>
                  <option value="low">Score (low to high)</option>
                  <option value="name">Name</option>
                </Combo>
              </label>
            </PeopleFilterBar>
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr><th>Employee</th><th>Department</th><th>Attendance</th><th>Monthly target</th><th>Score</th><th>Band</th></tr>
                </thead>
                <tbody>
                  {page.slice.map((r) => (
                    <tr key={r.employee.id} title={r.basis}>
                      <td><b>{r.employee.name}</b><EmployeeStatusTag employee={r.employee} /><div className="small-muted">{r.employee.employeeCode}</div></td>
                      <td className="cell-muted">{r.employee.department || '—'}</td>
                      <td>
                        {r.attendance.pct == null ? '—' : <><b>{r.attendance.pct}%</b><div className="small-muted">{r.attendance.paidDays} of {r.attendance.workingDays} days</div></>}
                      </td>
                      <td>
                        {r.target
                          ? <><b>{r.target.pct}%</b><div className="small-muted">{r.target.joinings} of {r.target.target} joinings</div></>
                          : <span className="small-muted">{r.targetNote || 'No monthly target'}</span>}
                      </td>
                      <td>{r.score == null ? '—' : <b>{r.score}%</b>}</td>
                      <td>{r.band ? <span className={`status ${bandClass(r.band)}`}>{r.band}</span> : '—'}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={6}><ListEmpty lf={{ activeCount: Object.values(pf).some(Boolean) ? 1 : 0, clear: () => setPf({ q: '', ...OPENING_PEOPLE_FILTERS, band: '' }) }} noun="people" /></td></tr>}
                </tbody>
              </table>
            </div>
            {page.total > 0 && <Pager page={page} noun="people" />}
          </>
        )}
      </div>
    </Panel>
  );
}

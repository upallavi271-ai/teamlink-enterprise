// ---------------------------------------------------------------------------
// WHO CAME LATE, AND HOW MANY TIMES - top of Attendance & Time -> Late coming (founder 2026-12-01: "more than 2 late comings - we
// cannot tell who; filters for late comings and by how many: 2, 3, 4, 5"). One row per person for a pay month (or dates), with
// buttons "2 or more / 3 or more / 4 or more / 5 or more" (each says how many people), an "exactly" tick, department and name.
// The count is the one payroll uses (GET /attendance/late-counts, utils/lateCounts.js); the note under the buttons says whether an
// approved late coming is counted.
// Shown only to the people who approve or export attendance; the server keeps each of them to their own people.
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { Panel, PanelHead } from '../../components/proto.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import ScrollTable from '../../components/ScrollTable.jsx';
import Combo from '../../components/Combo.jsx';
import { downloadFrom } from './MyAttendance.jsx';

const STEPS = [1, 2, 3, 4, 5];
const DEFAULT_MIN = 3; // "more than 2"
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const t12 = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
const fits = (late, min, exact) => (min <= 1 && !exact ? late >= 1 : exact ? late === min : late >= min);

export default function LateCounts() {
  const [pick, setPick] = useState({ month: '', from: '', to: '' }); // month '' = the running pay month; month 'dates' = from / to
  const [min, setMin] = useState(DEFAULT_MIN);
  const [exact, setExact] = useState(false);
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const custom = pick.month === 'dates';
  const params = useMemo(() => (custom ? (pick.from && pick.to ? { from: pick.from, to: pick.to } : null) : (pick.month ? { month: pick.month } : {})), [custom, pick]);

  useEffect(() => {
    if (!params) return undefined;
    let on = true;
    setBusy(true); setError('');
    api.get('/attendance/late-counts', { params })
      .then((r) => { if (on) setData(r.data); })
      .catch((e) => { if (on) { setData(null); setError(e.response?.data?.error || 'Could not load the late coming counts.'); } })
      .finally(() => { if (on) setBusy(false); });
    return () => { on = false; };
  }, [params]);

  const all = data?.rows || [];
  const depts = useMemo(() => {
    const m = new Map();
    all.forEach((r) => { if (r.department && fits(r.late, min, exact)) m.set(r.department, (m.get(r.department) || 0) + 1); });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all, min, exact]);
  const needle = q.trim().toLowerCase();
  // department and name first, so the number on every button is what pressing it shows
  const narrowed = all.filter((r) => (!dept || r.department === dept) && (!needle || `${r.employeeCode} ${r.name}`.toLowerCase().includes(needle)));
  const shown = narrowed.filter((r) => fits(r.late, min, exact));
  const page = usePaged(shown, 25);
  const countFor = (n) => narrowed.filter((r) => fits(r.late, n, exact)).length;
  const showLop = !!data && data.month != null;
  const ruleText = !data || !data.month ? '' : data.rule
    ? `Pay rule this month: every ${data.rule.every} late comings = ${data.rule.days} day loss of pay.`
    : `Pay rule this month: ${data.freeLateArrivals} late comings free, then half a day each.`;
  const word = exact ? `exactly ${min}` : min <= 1 ? 'at least 1' : `${min} or more`;
  const file = (format) => downloadFrom('/attendance/late-counts', { ...params, format, min, ...(exact ? { exact: 1 } : {}), ...(dept ? { department: dept } : {}), ...(needle ? { q: needle } : {}) }, `late-coming-${data?.month || `${data?.from}_${data?.to}`}.${format}`);

  return (
    <Panel>
      <PanelHead title={`Who came late — ${data ? data.label : '…'}`}>
        {data && data.mayExport && (
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-sm" disabled={!shown.length} onClick={() => file('csv')}>Export CSV</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!shown.length} onClick={() => file('xlsx')}>Export Excel</button>
          </span>
        )}
      </PanelHead>
      <div className="lc-top">
        <div className="lc-steps" role="group" aria-label="How many late comings">
          <span className="small-muted">Late comings:</span>
          {STEPS.map((n) => (
            <button key={n} type="button" className={`btn btn-sm${min === n ? ' btn-primary' : ''}`} aria-pressed={min === n} onClick={() => setMin(n)}>
              {n === 1 && !exact ? 'All' : exact ? `Exactly ${n}` : `${n} or more`} <b className="lc-n">{data ? countFor(n) : '…'}</b>
            </button>
          ))}
          <label className="lc-num small-muted">Other number <input type="number" min="1" max="99" value={min} onChange={(e) => setMin(Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1))))} aria-label="Number of late comings" /></label>
          <label className="lc-exact small-muted"><input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Exactly this number</label>
        </div>
        <div className="lp-filters">
          <Combo value={pick.month} onChange={(e) => setPick((p) => ({ ...p, month: e.target.value, from: p.from || data?.from || '', to: p.to || data?.to || '' }))} aria-label="Pay month">
            {(data?.months || []).map((m) => <option key={m.key} value={m.current ? '' : m.key}>{m.label} ({m.rangeText}){m.current ? ' — this month' : ''}</option>)}
            {!data && <option value="">This pay month</option>}
            <option value="dates">Pick dates</option>
          </Combo>
          {custom && (
            <>
              <label className="small-muted">From <input type="date" value={pick.from} onChange={(e) => setPick((p) => ({ ...p, from: e.target.value }))} /></label>
              <label className="small-muted">To <input type="date" value={pick.to} onChange={(e) => setPick((p) => ({ ...p, to: e.target.value }))} /></label>
            </>
          )}
          <Combo value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {depts.map(([d, n]) => <option key={d} value={d}>{d} ({n})</option>)}
          </Combo>
          <input type="search" placeholder="Name or employee ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Name or employee ID" />
        </div>
        <div className="small-muted lc-note">Counted the way payroll counts. {data && (data.approvedStillCounted ? 'An approved late coming is still counted today, because the Attendance policy date "New attendance rules from" is not set for these days.' : 'Approved late comings are not counted.')} {ruleText}</div>
      </div>
      {error && <div className="notice red" style={{ margin: '0 18px 10px' }}>{error}</div>}
      <ScrollTable>
        <table>
          <thead><tr><th>Employee</th><th>Department</th><th>Team Lead</th><th>Late comings</th><th>Late days (check-in time)</th>{showLop && <th title="Loss of pay days that late coming alone gives this pay month, so far">Loss of pay days</th>}</tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.employeeId}>
                <td><b>{r.name}</b><div className="small-muted">{r.employeeCode}{r.left ? ' · left' : ''}</div></td>
                <td className="cell-muted">{r.department || '—'}{r.team ? <div className="small-muted">{r.team}</div> : null}</td>
                <td className="cell-muted">{r.teamLead || '—'}</td>
                <td className="lc-count"><span className={`lc-big${r.late >= DEFAULT_MIN ? ' over' : ''}`}>{r.late}</span>{r.approved ? <div className="small-muted">+{r.approved} approved, not counted</div> : null}{r.approvedCounted ? <div className="small-muted">includes {r.approvedCounted} approved</div> : null}{r.waiting ? <div className="small-muted">{r.waiting} waiting approval</div> : null}</td>
                <td>
                  <div className="lc-days">
                    {r.days.map((d) => (
                      <span key={d.date} className={`lc-day${d.counted ? '' : ' ok'}`} title={d.counted ? (d.state === 'pending' ? 'Waiting for approval (counted)' : d.state === 'rejected' ? 'Rejected (counted)' : d.state === 'approved' ? 'Approved, still counted' : 'Counted') : 'Approved: not counted'}>
                        {shortDay(d.date)}{d.checkIn ? <> · {t12(d.checkIn)}</> : null}{d.counted ? '' : ' ✓'}
                      </span>
                    ))}
                  </div>
                </td>
                {showLop && <td className="lc-count">{r.lop ? <b>{r.lop}</b> : '—'}</td>}
              </tr>
            ))}
            {data && shown.length === 0 && <tr><td colSpan={showLop ? 6 : 5} className="small-muted" style={{ padding: 16 }}>Nobody has {word} late coming{min === 1 ? '' : 's'} here.</td></tr>}
            {!data && !error && <tr><td colSpan={6} className="small-muted" style={{ padding: 16 }}>Loading…</td></tr>}
          </tbody>
        </table>
      </ScrollTable>
      {page.total > 0 && <Pager page={page} noun="employees" />}
      <div className="small-muted" style={{ padding: '8px 18px' }}>{busy ? 'Loading…' : data ? `${shown.length} employee(s) with ${word} late coming${min === 1 ? '' : 's'} · ${data.from} to ${data.to}` : ''}</div>
    </Panel>
  );
}

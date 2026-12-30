import { interviewModeLabel } from '../../atsVocab';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../permissions';
import { Modal } from '../../components/proto.jsx';
import ScheduleInterview from '../../components/ScheduleInterview.jsx';
import CandidateDrawer from '../../components/CandidateDrawer.jsx';
import { bucketOf, lastDays, summarize, tableRows } from './interviewDashboardData.js';
import './InterviewDashboard.css';

// INTERVIEW DASHBOARD (premium redesign, founder 2026-12-09): royal blue / navy, four number cards, charts, upcoming table, key insights.
// Every number is computed in the browser from GET /ats/calendar - the same rows, and the same permission scope, as the Interview Calendar -
// so nothing is typed in. Actions reuse the existing endpoints: Schedule Interview (the same booking window), Reschedule (POST
// /ats/interviews/:id/reschedule), View (the candidate window). Everything else (edit details, cancel, feedback, panel) stays on the Calendar.

const RANGES = [['7D', 7], ['30D', 30], ['90D', 90]];
const TABS = [['upcoming', 'All upcoming'], ['pending', 'Pending'], ['rescheduled', 'Rescheduled'], ['completed', 'Completed']];
const STATUS = {
  completed: { label: 'Completed', cls: 'idb-completed' },
  pending: { label: 'Pending', cls: 'idb-pending' },
  rescheduled: { label: 'Rescheduled', cls: 'idb-rescheduled' },
  other: { label: 'Cancelled / no show', cls: 'idb-other' },
};
const nf = (n) => Number(n || 0).toLocaleString('en-IN');
const when = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
};
const initials = (name) => String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const HUES = ['#2563EB', '#0E9AA7', '#8B5CF6', '#EC4899', '#F59E0B', '#1D4ED8'];
const hueOf = (name) => HUES[[...String(name || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];

const Icon = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICON = {
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
  check: <><path d="M22 11.1V12a10 10 0 1 1-5.9-9.1" /><path d="M22 4L12 14l-3-3" /></>,
  clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
  rep: <><path d="M17 1l4 4-4 4" /><path d="M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>,
  eye: <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  open: <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6M10 14L21 3" /></>,
  brief: <><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>,
  spark: <path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z" />,
};

function Spark({ points, color }) {
  const max = Math.max(...points, 1);
  const w = 80; const h = 30;
  const step = points.length > 1 ? w / (points.length - 1) : w;
  const d = points.map((p, i) => `${(i * step).toFixed(0)},${(h - 2 - (p / max) * (h - 6)).toFixed(0)}`).join(' ');
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><polyline points={d} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Delta({ value }) {
  if (value === null || value === undefined) return <span className="idb-delta idb-flat">no earlier data to compare</span>;
  const up = value >= 0;
  return <span className={`idb-delta ${up ? 'idb-up' : 'idb-down'}`}>{up ? '▲' : '▼'} {Math.abs(value)}%<span> vs previous period</span></span>;
}

function Kpi({ label, value, change, icon, color, soft, points }) {
  return (
    <div className="idb-card idb-kpi" style={{ background: `linear-gradient(180deg, ${soft} 0, #fff 70%)` }}>
      <div className="idb-kpi-top"><span>{label}</span><i style={{ background: color }}><Icon d={ICON[icon]} size={19} /></i></div>
      <div className="idb-kpi-bottom">
        <div><b>{nf(value)}</b><Delta value={change} /></div>
        <Spark points={points} color={color} />
      </div>
    </div>
  );
}

function Donut({ totals }) {
  const total = totals.total || 0;
  const parts = [['completed', '#2563EB'], ['pending', '#F59E0B'], ['rescheduled', '#8B5CF6'], ['other', '#94A3B8']];
  let at = 0;
  const stops = parts.map(([k, c]) => { const from = at; at += total ? (totals[k] / total) * 100 : 0; return `${c} ${from}% ${at}%`; });
  const pct = (n) => (total ? `${Math.round((n / total) * 100)}%` : '–');
  return (
    <div className="idb-donut-wrap">
      <div className="idb-donut" style={{ background: total ? `conic-gradient(${stops.join(',')})` : '#EDF1F8' }} role="img" aria-label="Interview status split">
        <div><b>{total ? pct(totals.completed) : '–'}</b><span>completed</span></div>
      </div>
      <ul className="idb-legend">
        {parts.map(([k, c]) => <li key={k}><i style={{ background: c }} />{STATUS[k].label}<b>{nf(totals[k])}</b><span>{pct(totals[k])}</span></li>)}
      </ul>
    </div>
  );
}

function Trend({ series }) {
  const lines = [['total', 'Scheduled', '#2563EB'], ['completed', 'Completed', '#0E9AA7'], ['rescheduled', 'Rescheduled', '#8B5CF6']];
  const max = Math.max(1, ...lines.flatMap(([k]) => series[k]));
  const n = series.labels.length;
  const x = (i) => 40 + (n > 1 ? (i * 540) / (n - 1) : 270);
  const y = (v) => 190 - (v / max) * 170;
  return (
    <>
      <div className="idb-legend-row">{lines.map(([, t, c]) => <span key={t}><i style={{ background: c }} />{t}</span>)}</div>
      <svg viewBox="0 0 600 224" width="100%" role="img" aria-label="Interviews over time">
        {[20, 76, 133, 190].map((gy) => <line key={gy} x1="40" x2="580" y1={gy} y2={gy} stroke="#E4E9F2" />)}
        {[0, 1, 2, 3].map((t) => <text key={t} x="32" y={190 - t * 56.7 + 4} fontSize="10" fill="#5B6B86" textAnchor="end">{Math.round((max * t) / 3)}</text>)}
        {series.labels.map((l, i) => (n <= 7 || i % 1 === 0) && <text key={l + i} x={x(i)} y="212" fontSize="10.5" fill="#5B6B86" textAnchor="middle">{l}</text>)}
        {lines.map(([k, , c]) => <polyline key={k} points={series[k].map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={c} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />)}
        {lines.map(([k, , c]) => series[k].map((v, i) => <circle key={k + i} cx={x(i)} cy={y(v)} r="3.2" fill="#fff" stroke={c} strokeWidth="2" />))}
      </svg>
    </>
  );
}

function Roles({ roles }) {
  const top = Math.max(1, ...roles.map((r) => r.n));
  const colors = ['#2563EB', '#0E9AA7', '#8B5CF6', '#F59E0B', '#EC4899'];
  return (
    <div className="idb-roles">
      {roles.map((r, i) => (
        <div key={r.name}>
          <div className="idb-role-top"><span title={r.name}>{r.name}</span><b>{nf(r.n)}</b></div>
          <div className="idb-bar"><div style={{ width: `${Math.max((r.n / top) * 100, 3)}%`, background: colors[i % colors.length] }} /></div>
        </div>
      ))}
    </div>
  );
}

function Insight({ icon, color, soft, title, text }) {
  return (
    <div className="idb-card idb-insight">
      <span style={{ background: soft, color }}><Icon d={ICON[icon]} size={19} /></span>
      <div><b>{title}</b><p>{text}</p></div>
    </div>
  );
}

function Insights({ s }) {
  const i = s.insights;
  const items = [];
  items.push(s.completionRate === null
    ? { icon: 'check', color: '#1D4ED8', soft: '#E8EEFF', title: 'Completion rate', text: 'No interviews in this period yet.' }
    : { icon: 'check', color: '#1D4ED8', soft: '#E8EEFF', title: `Completion rate ${s.completionRate}%`, text: `${nf(s.totals.completed)} of ${nf(s.totals.total)} interviews are done${s.change.completed !== null ? `, ${s.change.completed >= 0 ? 'up' : 'down'} ${Math.abs(s.change.completed)}% on the previous period` : ''}.` });
  const alerts = [];
  if (i.soon) alerts.push(`${nf(i.soon)} start in the next 48 hours`);
  if (i.overdue) alerts.push(`${nf(i.overdue)} are past their time and not marked done`);
  if (i.feedbackDue) alerts.push(`${nf(i.feedbackDue)} are waiting for feedback`);
  items.push({ icon: 'clock', color: '#B45309', soft: '#FFF4DC', title: alerts.length ? 'Needs attention' : 'Nothing pending', text: alerts.length ? `${alerts.join('; ')}.` : 'No interview is overdue or waiting for feedback.' });
  items.push(i.topRole
    ? { icon: 'brief', color: '#0E7C86', soft: '#E0F5F6', title: `${i.topRole.name} is in demand`, text: `${nf(i.topRole.n)} interviews, the most of any role in this period.` }
    : { icon: 'brief', color: '#0E7C86', soft: '#E0F5F6', title: 'Roles in demand', text: 'Shows once interviews are booked.' });
  items.push(i.busiest.length
    ? { icon: 'spark', color: '#6D28D9', soft: '#F1EBFF', title: `${i.busiest.map((b) => b.name).join(' and ')} are busiest`, text: `${i.busiestShare}% of interviews fall on ${i.busiest.length > 1 ? 'those two days' : 'that day'}.${i.selectionRate !== null ? ` Of ${nf(i.decided)} decided, ${i.selectionRate}% were selected.` : ''}` }
    : { icon: 'spark', color: '#6D28D9', soft: '#F1EBFF', title: 'Scheduling trend', text: 'Shows once interviews are booked.' });
  return <div className="idb-insights">{items.map((it) => <Insight key={it.title} {...it} />)}</div>;
}

function Skeleton() {
  return (
    <div className="idb-skel" aria-busy="true" aria-label="Loading interviews">
      <div className="idb-grid4">{[0, 1, 2, 3].map((k) => <div key={k} className="idb-card idb-skel-card"><i /><i /><i /></div>)}</div>
      <div className="idb-grid2">{[0, 1].map((k) => <div key={k} className="idb-card idb-skel-card tall"><i /><i /><i /></div>)}</div>
    </div>
  );
}

function RescheduleModal({ row, onClose, onDone }) {
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try {
      await api.post(`/ats/interviews/${row.id}/reschedule`, { interviewAt: `${at}:00+05:30`, reason, viaPopup: true });
      onDone(`Saved. ${row.candidate.name} moved to ${when(`${at}:00+05:30`)}.`);
    } catch (ex) {
      setErr(ex.response?.data?.error || 'That could not be saved. Please try again.');
    } finally { setBusy(false); }
  };
  return (
    <Modal title={`Reschedule — ${row.candidate.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="idb-muted">Now {when(row.interviewAt)} · {row.requirement?.title}</p>
        <label className="field"><span>New date &amp; time</span><input required type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
        <label className="field"><span>Reason</span><input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it moving?" /></label>
        {err && <div className="error-text">{err}</div>}
        <div className="idb-modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save new time'}</button></div>
      </form>
    </Modal>
  );
}

export default function InterviewDashboard() {
  const { user } = useAuth();
  const canSchedule = can(user, 'ats', 'interviews', 'Schedule Interview', 'edit');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [range, setRange] = useState(30);
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [tab, setTab] = useState('upcoming');
  const [scheduling, setScheduling] = useState(false);
  const [resched, setResched] = useState(null);
  const [openCand, setOpenCand] = useState(null);
  const [notice, setNotice] = useState('');

  const load = () => {
    api.get('/ats/calendar')
      .then((r) => { setRows(Array.isArray(r.data?.recruitment) ? r.data.recruitment : []); setError(''); })
      .catch(() => setError('Could not load interviews. Please try again.'));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const customOk = custom.from && custom.to && custom.from <= custom.to;
  const win = useMemo(() => (range === 'custom' && customOk ? { from: custom.from, to: custom.to } : lastDays(range === 'custom' ? 30 : range)), [range, custom, customOk]);
  const s = useMemo(() => (rows ? summarize(rows, win) : null), [rows, win]);
  const table = useMemo(() => (rows ? tableRows(rows, tab) : { rows: [], total: 0 }), [rows, tab]);
  const label = range === 'custom' && customOk ? `${custom.from} to ${custom.to}` : `Last ${range === 'custom' ? 30 : range} days`;

  return (
    <div className="idb">
      <div className="idb-head">
        <div>
          <h1>Interview Dashboard</h1>
          <p>Every interview from booking to outcome. {label}, plus everything still to come.</p>
        </div>
        <div className="idb-tools">
          <div className="idb-chips" role="group" aria-label="Date range">
            {RANGES.map(([t, n]) => <button key={t} type="button" aria-pressed={range === n} className={range === n ? 'on' : ''} onClick={() => setRange(n)}>{t}</button>)}
            <button type="button" aria-pressed={range === 'custom'} className={range === 'custom' ? 'on' : ''} onClick={() => setRange('custom')}>Custom</button>
          </div>
          {range === 'custom' && (
            <div className="idb-custom">
              <input type="date" aria-label="From" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              <span>to</span>
              <input type="date" aria-label="To" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
          )}
          <Link to="/ats/calendar" className="idb-ghost">Interview Calendar</Link>
          {canSchedule && <button type="button" className="idb-primary" onClick={() => setScheduling(true)}><Icon d={ICON.plus} size={17} /> Schedule Interview</button>}
        </div>
      </div>

      {notice && <div className="idb-notice" role="status">{notice}</div>}
      {error && <div className="error-text" role="alert">{error} <button type="button" className="btn btn-sm" onClick={load}>Try again</button></div>}
      {!rows && !error && <Skeleton />}

      {s && (
        <>
          <div className="idb-grid4">
            <Kpi label="Total Interviews" value={s.totals.total} change={s.change.total} icon="cal" color="#2563EB" soft="#EAF1FF" points={s.series.total} />
            <Kpi label="Completed" value={s.totals.completed} change={s.change.completed} icon="check" color="#1D4ED8" soft="#E8EEFF" points={s.series.completed} />
            <Kpi label="Pending" value={s.totals.pending} change={s.change.pending} icon="clock" color="#F59E0B" soft="#FFF4DC" points={s.series.pending} />
            <Kpi label="Rescheduled" value={s.totals.rescheduled} change={s.change.rescheduled} icon="rep" color="#8B5CF6" soft="#F1EBFF" points={s.series.rescheduled} />
          </div>

          {s.totals.total === 0 ? (
            <div className="idb-card idb-empty">
              <span><Icon d={ICON.cal} size={26} /></span>
              <b>No interviews in this period</b>
              <p>Pick another date range{canSchedule ? ', or schedule the first interview' : ''}.</p>
              {canSchedule && <button type="button" className="idb-primary" onClick={() => setScheduling(true)}>Schedule Interview</button>}
            </div>
          ) : (
            <>
              <div className="idb-grid2">
                <section className="idb-card idb-panel"><h3>Interview Performance</h3><Donut totals={s.totals} /></section>
                <section className="idb-card idb-panel"><h3>Interview Trends</h3><Trend series={s.series} /></section>
              </div>
              <div className="idb-grid2">
                <section className="idb-card idb-panel"><h3>Top Job Roles</h3><Roles roles={s.roles} /></section>
                <section className="idb-panel idb-flat-panel"><h3>Key Insights</h3><Insights s={s} /></section>
              </div>
            </>
          )}

          <section className="idb-card idb-tablecard">
            <div className="idb-table-head">
              <div><h3>{tab === 'completed' ? 'Recently Completed Interviews' : 'Upcoming Interviews'}</h3><span>{nf(table.total)} {table.total === 1 ? 'interview' : 'interviews'}{table.total > table.rows.length ? `, showing ${table.rows.length}` : ''}</span></div>
              <div className="idb-chips" role="group" aria-label="Show">
                {TABS.map(([k, t]) => <button key={k} type="button" aria-pressed={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}
              </div>
            </div>
            {table.rows.length === 0 ? (
              <div className="idb-empty small"><b>{tab === 'completed' ? 'No completed interviews yet' : 'No upcoming interviews'}</b><p>{tab === 'completed' ? 'They appear here once an interview is done.' : 'Booked interviews appear here, soonest first.'}</p></div>
            ) : (
              <div className="idb-scroll">
                <table>
                  <thead><tr><th>Date &amp; Time</th><th>Candidate</th><th>Job Role</th><th>Interview Type</th><th>Interviewer</th><th>Status</th><th className="r">Actions</th></tr></thead>
                  <tbody>
                    {table.rows.map((r) => {
                      const b = bucketOf(r.status);
                      const canMove = canSchedule && ['pending', 'rescheduled'].includes(b);
                      return (
                        <tr key={r.id}>
                          <td className="nw">{when(r.interviewAt)}</td>
                          <td><div className="idb-person"><i style={{ background: hueOf(r.candidate?.name) }}>{initials(r.candidate?.name)}</i><b>{r.candidate?.name}</b></div></td>
                          <td>{r.requirement?.title || '—'}</td>
                          <td className="idb-muted">{[r.type, interviewModeLabel(r.mode)].filter(Boolean).join(' · ') || '—'}</td>
                          <td>{r.interviewer || '—'}</td>
                          <td><span className={`idb-badge ${STATUS[b].cls}`}><i />{b === 'other' ? r.statusLabel : STATUS[b].label}</span></td>
                          <td>
                            <div className="idb-actions">
                              <button type="button" aria-label={`View ${r.candidate?.name}`} title="View candidate" onClick={() => setOpenCand({ candidateId: r.candidate.id, applicationId: r.id })}><Icon d={ICON.eye} size={15} /></button>
                              {canMove && <button type="button" aria-label={`Reschedule ${r.candidate?.name}`} title="Reschedule" onClick={() => setResched(r)}><Icon d={ICON.rep} size={15} /></button>}
                              <Link to="/ats/calendar" aria-label="Open in Interview Calendar (edit details, cancel, feedback)" title="Open in Interview Calendar"><Icon d={ICON.open} size={15} /></Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {scheduling && (
        <ScheduleInterview
          preset={null}
          onClose={() => setScheduling(false)}
          onBooked={load}
          onScheduled={(msg) => { setScheduling(false); setNotice(msg || 'Interview booked.'); load(); }}
        />
      )}
      {resched && <RescheduleModal row={resched} onClose={() => setResched(null)} onDone={(msg) => { setResched(null); setNotice(`${msg} Use the Interview Calendar to message the candidate.`); load(); }} />}
      {openCand && <CandidateDrawer candidateId={openCand.candidateId} applicationId={openCand.applicationId} user={user} onClose={() => setOpenCand(null)} onChanged={load} />}
    </div>
  );
}

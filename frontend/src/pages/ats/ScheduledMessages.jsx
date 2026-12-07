import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api';
import ListPageHeader, { StatusTabs, ListToolbar } from '../../components/ui/ListPageHeader.jsx';
import MultiSelect, { csvToList } from '../../components/ats/MultiSelect.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { PRESETS, presetDates, istToday, dateProblem } from '../../utils/dateRanges.js';
import { when } from '../../components/reminders/remUtil.js';
import {
  OccurrenceTable, SCHED_WORD, SCHED_TONE, progressOf, scheduleAction,
} from '../../components/reminders/ScheduleList.jsx';
import ScheduleBulkModal from '../../components/reminders/ScheduleBulkModal.jsx';
import '../../components/reminders/reminders.css';

// ---------------------------------------------------------------------------
// COMMUNICATION -> SCHEDULED MESSAGES (founder 2026-11-20): every message schedule to candidates in one place.
//   cards     Total, Completed, Upcoming, Failed (and Active, Paused)
//   tabs      All / Upcoming / Active / Completed / Paused / Failed / Cancelled
//   filters   recruiter, candidate (search), requirement, date range, channel, status, kind (checkboxes: several at a time)
//   table     candidate (name, mobile, email), requirement, recruiter, channel, frequency, progress, status, first, next, total, sent,
//             delivered, failed, last sent, created by, Pause / Resume / Edit / Cancel; a row opens every message of the schedule
//   Excel     the same rows, with the filters
// Who: recruiter own candidates, TL / STL the team, Manager / Admin everyone, the BDE side the numbers only (backend: routes/messageSchedules.js).
// ---------------------------------------------------------------------------
const TABS = [['all', 'All'], ['upcoming', 'Upcoming'], ['active', 'Active'], ['completed', 'Completed'], ['paused', 'Paused'], ['failed', 'Failed'], ['cancelled', 'Cancelled']];
const SCHED_TAB_HINT = {
  all: 'Every message schedule you may see.',
  upcoming: 'Schedules whose first message has not gone yet.',
  active: 'Recurring schedules that are sending now.',
  completed: 'Schedules that sent every message they were meant to.',
  paused: 'Schedules someone paused; they can be resumed.',
  failed: 'Schedules whose last message could not be sent.',
  cancelled: 'Schedules that were stopped for good.',
};
const RANGES = [['', 'Any date'], ['next_7', 'Next 7 days'], ['next_30', 'Next 30 days'], ...PRESETS.filter(([k]) => k && k !== 'custom'), ['custom', 'Custom']];
const addDay = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
function rangeDates(range, from, to) {
  if (range === 'next_7') return { from: istToday(), to: addDay(istToday(), 6) };
  if (range === 'next_30') return { from: istToday(), to: addDay(istToday(), 29) };
  return presetDates(range, from, to);
}

function Card({ label, value, tone, onClick, active }) {
  return (
    <button type="button" className={`smp-card${active ? ' on' : ''}`} onClick={onClick} data-testid={`smp-card-${label.toLowerCase()}`}>
      <span className="small-muted">{label}</span>
      <b className={tone ? `smp-${tone}` : ''}>{Number(value || 0).toLocaleString('en-IN')}</b>
    </button>
  );
}

// ONE ROW PER MESSAGE (founder 2026-12-07, the Scheduled Messages design): the schedules made together (one create = one batch, one
// schedule per recipient) are one row - title, type, channel, first time, recipients, status, next action - and open to the recipients
function groupRows(rows) {
  const m = new Map();
  rows.forEach((s) => {
    const k = s.batchId || s.id;
    const g = m.get(k) || { key: k, title: s.title, messageType: s.messageType, channel: s.channel, automatic: s.automatic, firstAt: s.firstAt, nextAt: s.nextAt, createdBy: s.createdBy, body: s.body, subject: s.subject, note: s.note, rows: [], counts: { sent: 0, delivered: 0, failed: 0, skipped: 0, planned: 0 } };
    g.rows.push(s);
    if (s.firstAt && (!g.firstAt || s.firstAt < g.firstAt)) g.firstAt = s.firstAt;
    if (s.nextAt && (!g.nextAt || s.nextAt < g.nextAt)) g.nextAt = s.nextAt;
    ['sent', 'delivered', 'failed', 'skipped'].forEach((x) => { g.counts[x] += Number((s.counts || {})[x] || 0); });
    m.set(k, g);
  });
  return [...m.values()].map((g) => {
    const st = g.rows.map((r) => r.status);
    const live = st.filter((x) => ['upcoming', 'active', 'paused'].includes(x)).length;
    const status = g.counts.failed ? 'failed' : live ? (st.includes('active') ? 'active' : st.includes('paused') && !st.includes('upcoming') ? 'paused' : 'upcoming') : (st.every((x) => x === 'cancelled') ? 'cancelled' : 'completed');
    return { ...g, live, status };
  }).sort((p, r) => String(r.firstAt || '').localeCompare(String(p.firstAt || '')));
}

export default function ScheduledMessages() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('all');
  const [view, setView] = useState(() => { try { return localStorage.getItem('smp.view') === 'candidate' ? 'candidate' : 'message'; } catch { return 'message'; } });
  const pickView = (v) => { setView(v); try { localStorage.setItem('smp.view', v); } catch { /* this visit only */ } };
  const [drafts, setDrafts] = useState([]);
  useEffect(() => { api.get('/ats/scheduled-messages/drafts').then((r) => setDrafts(r.data.drafts || [])).catch(() => setDrafts([])); }, []);
  const [f, setF] = useState({ recruiter: '', requirement: '', channel: '', status: '', kind: '', messageType: '', createdBy: '', candidate: '', range: '', from: '', to: '' });
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const dates = rangeDates(f.range, f.from, f.to);
  const dateErr = f.range === 'custom' ? dateProblem(f.from, f.to) : '';
  const params = useMemo(() => ({
    tab, recruiter: f.recruiter || undefined, requirement: f.requirement || undefined, channel: f.channel || undefined, status: f.status || undefined, kind: f.kind || undefined,
    messageType: f.messageType || undefined, createdBy: f.createdBy || undefined,
    candidate: f.candidate.trim() || undefined, from: dates.from || undefined, to: dates.to || undefined, limit: view === 'message' ? 500 : undefined,
  }), [tab, f, dates.from, dates.to, view]);
  useEffect(() => {
    if (dateErr) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api.get('/ats/scheduled-messages', { params }).then((r) => { if (live) { setD(r.data); setErr(''); } }).catch((e) => { if (live) setErr(e.response?.data?.error || 'Could not load the scheduled messages.'); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [JSON.stringify(params), tick, dateErr]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const act = async (s, kind) => {
    setBusy(s.id); setNote('');
    try { const r = await scheduleAction(s, kind); if (r) { setNote(`${s.candidate.name}: ${kind === 'pause' ? 'paused' : kind === 'resume' ? 'resumed' : 'cancelled'}.`); reload(); } } catch (e) { setNote(e.response?.data?.error || 'Could not do that.'); } finally { setBusy(''); }
  };
  async function download() {
    try {
      const r = await api.get('/ats/scheduled-messages/export', { params: { ...params, format: 'xlsx' }, responseType: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.data); a.download = `scheduled-messages-${tab}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    } catch { setNote('The Excel file could not be made. Try again.'); }
  }
  const c = (d && d.counts) || {};
  const mc = c.msg || {};
  const groups = useMemo(() => (d && d.rows ? groupRows(d.rows) : []), [d]);
  const [openG, setOpenG] = useState(null);
  const cancelGroup = async (g) => {
    const live = g.rows.filter((r) => ['upcoming', 'active', 'paused'].includes(r.status));
    if (!live.length || !window.confirm(`Cancel "${g.title}" for ${live.length} recipient(s)? Messages already sent stay sent.`)) return;
    setBusy(g.key); setNote('');
    let n = 0;
    for (const r of live) { try { await api.post(`/ats/scheduled-messages/${r.id}/cancel`, { reason: 'Cancelled for every recipient from Scheduled Messages' }); n += 1; } catch { /* the rest still go */ } } // eslint-disable-line no-await-in-loop, no-restricted-syntax
    setBusy(''); setNote(`"${g.title}": cancelled for ${n} recipient(s).`); reload();
  };
  const facets = (d && d.facets) || {};
  const FKEYS = ['recruiter', 'requirement', 'channel', 'status', 'kind', 'messageType', 'createdBy'];
  const filterCount = FKEYS.filter((k) => f[k]).length + (f.range ? 1 : 0);
  const chips = [
    ...FKEYS.filter((k) => f[k]).map((k) => ({
      key: k, label: { recruiter: 'Recruiter', requirement: 'Requirement', channel: 'Channel', status: 'Status', kind: 'Kind', messageType: 'Message type', createdBy: 'Created by' }[k],
      value: csvToList(f[k]).map((v) => ((facets[k] || []).find((o) => o.value === v) || { label: v }).label).join(', '), onRemove: () => set({ [k]: '' }),
    })),
    ...(f.range ? [{ key: 'range', label: 'Date', value: (RANGES.find((r) => r[0] === f.range) || ['', f.range])[1], onRemove: () => set({ range: '', from: '', to: '' }) }] : []),
  ];
  const countOnly = d && d.countOnly;
  return (
    <div className="page smp-page">
      <ListPageHeader
        title="Scheduled Messages"
        question="Communication: which message goes to which candidate, when, and did it arrive?"
        data={!countOnly && (
          <span style={{ display: 'inline-flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={download}>Download Excel</button>
            {d && d.canCreate && <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/ats/scheduled-messages/new')}>+ Schedule message</button>}
          </span>
        )}
      />
      {drafts.length > 0 && (
        <div className="smp-drafts">
          <span className="small-muted">Drafts:</span>
          {drafts.map((x) => <button key={x.id} type="button" className="btn btn-sm btn-ghost sm-chip" onClick={() => navigate(`/ats/scheduled-messages/new?draft=${x.id}`)}>{x.name}</button>)}
        </div>
      )}
      {/* THE SIX CARDS (founder 2026-12-07): schedules in all, and the messages themselves - next 7 days, sent today, failed, pending, skipped */}
      <div className="smp-cards" aria-label="Counts">
        <Card label="Total scheduled" value={c.total} onClick={() => setTab('all')} active={tab === 'all'} />
        <Card label="Upcoming (next 7 days)" value={mc.upcoming7} tone="blue" onClick={() => { setTab('all'); set({ range: 'next_7' }); }} active={f.range === 'next_7'} />
        <Card label="Sent today" value={mc.sentToday} tone="green" onClick={() => { setTab('all'); set({ range: 'today' }); }} active={f.range === 'today'} />
        <Card label="Failed" value={mc.failed} tone="red" onClick={() => setTab('failed')} active={tab === 'failed'} />
        <Card label="Pending" value={mc.pending} tone="amber" onClick={() => setTab('upcoming')} active={tab === 'upcoming'} />
        <Card label="Skipped" value={mc.skipped} tone="amber" onClick={() => setTab('failed')} />
      </div>
      {/* at most five on screen (the founder's tab rule, 2026-11-20): Paused, Failed and Cancelled under More; a tooltip and a line under the strip */}
      <StatusTabs label="Schedule status" tabs={TABS.map(([key, label]) => ({ key, label, count: key === 'all' ? c.total : c[key], hint: SCHED_TAB_HINT[key], more: ['paused', 'failed', 'cancelled'].includes(key) }))} value={tab} onChange={setTab} note="Message schedules by status: waiting, sending, finished or stopped." />
      {countOnly ? (
        <div className="notice" style={{ marginTop: 8 }}>{d.note}</div>
      ) : (
        <>
          <ListToolbar
            search={f.candidate}
            onSearch={(v) => set({ candidate: v })}
            placeholder="Candidate, message or template"
            filterCount={filterCount}
            chips={chips}
            onClearAll={() => setF({ recruiter: '', requirement: '', channel: '', status: '', kind: '', messageType: '', createdBy: '', candidate: f.candidate, range: '', from: '', to: '' })}
            panel={(
              <>
                <MultiSelect label="Recruiter" value={f.recruiter} onChange={(v) => set({ recruiter: v })} options={facets.recruiter || []} />
                <MultiSelect label="Requirement" value={f.requirement} onChange={(v) => set({ requirement: v })} options={facets.requirement || []} />
                <MultiSelect label="Channel" value={f.channel} onChange={(v) => set({ channel: v })} options={facets.channel || []} />
                <MultiSelect label="Status" value={f.status} onChange={(v) => set({ status: v })} options={facets.status || []} />
                <MultiSelect label="Kind" value={f.kind} onChange={(v) => set({ kind: v })} options={facets.kind || []} />
                <MultiSelect label="Message type" value={f.messageType} onChange={(v) => set({ messageType: v })} options={facets.messageType || []} />
                <MultiSelect label="Created by" value={f.createdBy} onChange={(v) => set({ createdBy: v })} options={facets.createdBy || []} />
                <label className="smp-range">
                  <span className="small-muted">Date (any message of the schedule)</span>
                  <select aria-label="Date range" value={f.range} onChange={(e) => set({ range: e.target.value })}>{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  {f.range === 'custom' && (
                    <span className="rem-actions">
                      <input type="date" aria-label="From" value={f.from} onChange={(e) => set({ from: e.target.value })} />
                      <input type="date" aria-label="To" value={f.to} onChange={(e) => set({ to: e.target.value })} />
                    </span>
                  )}
                  {dateErr && <span className="rem-bad">{dateErr}</span>}
                </label>
              </>
            )}
          />
          {note && <div className="notice" role="status" style={{ margin: '6px 0' }}>{note}</div>}
          {err && <div className="error-text">{err}</div>}
          <div className="smp-viewbar" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={view === 'message'} className={`btn btn-sm${view === 'message' ? ' btn-primary' : ''}`} onClick={() => pickView('message')}>By message</button>
            <button type="button" role="tab" aria-selected={view === 'candidate'} className={`btn btn-sm${view === 'candidate' ? ' btn-primary' : ''}`} onClick={() => pickView('candidate')}>By candidate</button>
          </div>
          {view === 'message' && (
            <div className="tbl-wrap smp-table-wrap">
              <table className="smp-table" data-testid="smp-groups">
                <thead><tr><th>Message title</th><th>Message type</th><th>Channel</th><th>Scheduled date &amp; time</th><th>Recipients</th><th>Status</th><th>Next action</th><th>Actions</th></tr></thead>
                <tbody>
                  {groups.map((g) => (
                    <Fragment key={g.key}>
                      <tr className={`smp-row${openG === g.key ? ' open' : ''}`} onClick={() => setOpenG(openG === g.key ? null : g.key)}>
                        <td><b>{g.title}</b>{g.automatic && <div className="small-muted" style={{ fontSize: 11 }}>Automatic (ATS step)</div>}{g.note && <div className="small-muted" style={{ fontSize: 11 }} title={g.note}>{`Note: ${g.note.slice(0, 60)}`}</div>}</td>
                        <td><span className={`smp-type t-${String(g.messageType).toLowerCase().replace(/[^a-z]/g, '')}`}>{g.messageType}</span></td>
                        <td>{g.channel}</td>
                        <td className="cell-muted smp-time">{when(g.nextAt || g.firstAt)}{g.nextAt && g.nextAt !== g.firstAt && <div className="small-muted" style={{ fontSize: 11 }}>{`first ${when(g.firstAt)}`}</div>}</td>
                        <td><b>{g.rows.length}</b></td>
                        <td><StatusChip tone={SCHED_TONE[g.status] || 'grey'}>{SCHED_WORD[g.status] || g.status}</StatusChip><div className="small-muted" style={{ fontSize: 11 }}>{`${g.counts.sent} sent · ${g.counts.delivered} delivered${g.counts.failed ? ` · ${g.counts.failed} failed` : ''}${g.counts.skipped ? ` · ${g.counts.skipped} skipped` : ''}`}</div></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {g.counts.failed + g.counts.skipped > 0 ? <button type="button" className="btn btn-sm" onClick={() => setOpenG(g.key)} title="Open it: each failed message shows why, with Retry">{`Retry (${g.counts.failed + g.counts.skipped})`}</button>
                            : g.live && !g.automatic && g.rows.length === 1 ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(g.rows[0])}>Edit</button> : <span className="cell-muted">—</span>}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="rem-actions">
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpenG(openG === g.key ? null : g.key)}>{openG === g.key ? 'Hide' : 'View'}</button>
                            {!g.automatic && <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(`/ats/scheduled-messages/new?copy=${g.rows[0].id}`)}>Duplicate</button>}
                            {g.live > 0 && <button type="button" className="btn btn-sm btn-ghost" disabled={busy === g.key} onClick={() => cancelGroup(g)}>Cancel</button>}
                          </div>
                        </td>
                      </tr>
                      {openG === g.key && (
                        <tr className="smp-detail"><td colSpan={8}>
                          {g.body && <div className="sm-words" style={{ marginBottom: 8 }}>{g.channel === 'Email' && g.subject ? `Subject: ${g.subject}\n` : ''}{g.body}</div>}
                          <table className="rem-table">
                            <thead><tr><th>Recipient</th><th>Mobile / email</th><th>Requirement</th><th>Status</th><th>Sent</th><th>Delivered</th><th>Failed</th><th>Next</th><th /></tr></thead>
                            <tbody>
                              {g.rows.map((r) => (
                                <Fragment key={r.id}>
                                  <tr>
                                    <td><Link to={`/candidates/${r.candidateId}?tab=scheduled`}><b>{r.candidate.name}</b></Link></td>
                                    <td className="small-muted">{r.channel === 'Email' ? (r.candidate.email || '—') : (r.candidate.phone || '—')}</td>
                                    <td className="small-muted">{r.requirement || '—'}</td>
                                    <td><StatusChip tone={SCHED_TONE[r.status] || 'grey'}>{SCHED_WORD[r.status] || r.status}</StatusChip></td>
                                    <td>{r.counts.sent}</td><td>{r.counts.delivered}</td><td className={r.counts.failed ? 'rem-bad' : ''}>{r.counts.failed}</td>
                                    <td className="cell-muted smp-time">{r.nextAt ? when(r.nextAt) : '—'}</td>
                                    <td><button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide log' : 'Delivery log'}</button></td>
                                  </tr>
                                  {open === r.id && <tr><td colSpan={9}><OccurrenceTable id={r.id} refreshKey={tick} /></td></tr>}
                                </Fragment>
                              ))}
                            </tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  ))}
                  {d && !groups.length && <tr><td colSpan={8} className="small-muted">No scheduled messages here. Press + Schedule message to make one.</td></tr>}
                  {!d && !err && <tr><td colSpan={8} className="small-muted">Loading…</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {view === 'candidate' && (
          <div className="tbl-wrap smp-table-wrap">
            <table className="smp-table" data-testid="smp-table">
              <thead>
                <tr>
                  <th>Candidate</th><th>Requirement</th><th>Recruiter</th><th>Channel</th><th>Frequency</th><th>Progress</th><th>Status</th>
                  <th>First scheduled</th><th>Next</th><th>Total</th><th>Sent</th><th>Delivered</th><th>Failed</th><th>Last sent</th><th>Created by</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {d && d.rows.map((s) => (
                  <Fragment key={s.id}>
                    <tr className={`smp-row${open === s.id ? ' open' : ''}`} onClick={() => setOpen(open === s.id ? null : s.id)} data-testid="smp-row">
                      <td>
                        <Link to={`/candidates/${s.candidateId}?tab=scheduled`} onClick={(e) => e.stopPropagation()}><b>{s.candidate.name}</b></Link>
                        <div className="small-muted" style={{ fontSize: 11 }}>{[s.candidate.phone, s.candidate.email].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td>{s.requirement || '—'}</td>
                      <td>{s.recruiter || '—'}</td>
                      <td>{s.channel}</td>
                      <td>{s.automatic ? <><span>{s.triggerLabel}</span><div className="small-muted" style={{ fontSize: 11 }}>{`Automatic · ${s.frequencyLabel}`}</div></> : s.frequencyLabel}</td>
                      <td><b>{progressOf(s)}</b></td>
                      <td><StatusChip tone={SCHED_TONE[s.status] || 'grey'}>{SCHED_WORD[s.status] || s.status}</StatusChip>{s.stopReason && <div className="small-muted" style={{ fontSize: 11 }}>{s.stopReason}</div>}</td>
                      <td className="cell-muted smp-time">{when(s.firstAt)}</td>
                      <td className="cell-muted smp-time">{s.nextAt ? when(s.nextAt) : '—'}</td>
                      <td>{s.totalPlanned == null ? 'Until stopped' : s.totalPlanned}</td>
                      <td>{s.counts.sent}</td>
                      <td>{s.counts.delivered}</td>
                      <td className={s.counts.failed ? 'rem-bad' : ''}>{s.counts.failed}</td>
                      <td className="cell-muted smp-time">{s.lastSentAt ? when(s.lastSentAt) : '—'}</td>
                      <td className="cell-muted">{s.createdBy || '—'}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="rem-actions">
                          {['upcoming', 'active'].includes(s.status) && <button type="button" className="btn btn-sm" disabled={busy === s.id} onClick={() => act(s, 'pause')}>Pause</button>}
                          {s.status === 'paused' && <button type="button" className="btn btn-sm btn-primary" disabled={busy === s.id} onClick={() => act(s, 'resume')}>Resume</button>}
                          {!s.automatic && ['upcoming', 'active', 'paused'].includes(s.status) && <button type="button" className="btn btn-sm" disabled={busy === s.id} onClick={() => setEditing(s)}>Edit</button>}
                          {['upcoming', 'active', 'paused'].includes(s.status) && <button type="button" className="btn btn-sm btn-ghost" disabled={busy === s.id} onClick={() => act(s, 'cancel')}>Cancel</button>}
                        </div>
                      </td>
                    </tr>
                    {open === s.id && (
                      <tr className="smp-detail"><td colSpan={16}>
                        {s.body && <div className="sm-words" style={{ marginBottom: 6 }}>{s.channel === 'Email' && s.subject ? `Subject: ${s.subject}\n` : ''}{s.body}</div>}
                        <OccurrenceTable id={s.id} refreshKey={tick} />
                      </td></tr>
                    )}
                  </Fragment>
                ))}
                {d && !d.rows.length && <tr><td colSpan={16} className="small-muted">No scheduled messages here. Schedule one from a candidate&apos;s profile (Schedule a message) or tick candidates on Candidates &amp; Pipeline.</td></tr>}
                {!d && !err && <tr><td colSpan={16} className="small-muted">Loading…</td></tr>}
              </tbody>
            </table>
          </div>
          )}
          {d && d.total > d.rows.length && <div className="small-muted" style={{ marginTop: 4 }}>{`Showing ${d.rows.length} of ${d.total}. Narrow the filters, or download Excel for all.`}</div>}
        </>
      )}
      {editing && <ScheduleBulkModal schedule={editing} onClose={() => setEditing(null)} onDone={() => { setNote(`${editing.candidate.name}: the schedule is changed.`); reload(); }} />}
    </div>
  );
}

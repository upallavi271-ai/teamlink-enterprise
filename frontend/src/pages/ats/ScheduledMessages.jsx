import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import StageHistory from '../../components/reminders/StageHistory.jsx';
import api from '../../api';
import MultiSelect, { csvToList } from '../../components/ats/MultiSelect.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { PRESETS, presetDates, istToday, dateProblem } from '../../utils/dateRanges.js';
import { when } from '../../components/reminders/remUtil.js';
import {
  OccurrenceTable, SCHED_WORD, SCHED_TONE, scheduleAction,
} from '../../components/reminders/ScheduleList.jsx';
import ScheduleBulkModal from '../../components/reminders/ScheduleBulkModal.jsx';
import { GroupTabs, DesignTable, SchedDrawer } from '../../components/reminders/ScheduleCentral.jsx'; // the 2026-12-08 design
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
// the old tabs (Upcoming / Active / Completed / Paused) still work as ?tab=; the page shows the design's six (components/reminders/ScheduleCentral.jsx)
const RANGES = [['', 'Any date'], ['next_7', 'Next 7 days'], ['next_30', 'Next 30 days'], ...PRESETS.filter(([k]) => k && k !== 'custom'), ['custom', 'Custom']];
const addDay = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
function rangeDates(range, from, to) {
  if (range === 'next_7') return { from: istToday(), to: addDay(istToday(), 6) };
  if (range === 'next_30') return { from: istToday(), to: addDay(istToday(), 29) };
  return presetDates(range, from, to);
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

const TYPED_TAB = { planned: 'scheduled', sending: 'scheduled', sent: 'sent', failed: 'failed', cancelled: 'cancelled' };
const TYPED_WORD = { planned: 'Scheduled', sending: 'Sending', sent: 'Sent', failed: 'Failed', cancelled: 'Cancelled' };
const TYPED_TONE = { planned: 'blue', sending: 'blue', sent: 'green', failed: 'red', cancelled: 'grey' };
const istDayOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export default function ScheduledMessages() {
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams(); // ?view=history: the Selected / Rejected messages (components/reminders/StageHistory.jsx)
  const history = sp.get('view') === 'history';
  const [tab, setTab] = useState('all');
  // THE DESIGN (founder 2026-12-08): one row per candidate first; "By message" keeps the batches together (2026-12-07)
  const [view, setView] = useState(() => { try { return localStorage.getItem('smp.view2') === 'message' ? 'message' : 'candidate'; } catch { return 'candidate'; } });
  const pickView = (v) => { setView(v); try { localStorage.setItem('smp.view2', v); } catch { /* this visit only */ } };
  const [drawer, setDrawer] = useState(null); // { s, tab } - Message preview / Delivery history of one row
  const [moreF, setMoreF] = useState(false);
  const [drafts, setDrafts] = useState([]);
  useEffect(() => { api.get('/ats/scheduled-messages/drafts').then((r) => setDrafts(r.data.drafts || [])).catch(() => setDrafts([])); }, []);
  const [f, setF] = useState({ department: '', recruiter: '', requirement: '', channel: '', status: '', kind: '', messageType: '', createdBy: '', candidate: '', range: '', from: '', to: '' });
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
    tab, department: f.department || undefined, recruiter: f.recruiter || undefined, requirement: f.requirement || undefined, channel: f.channel || undefined, status: f.status || undefined, kind: f.kind || undefined,
    messageType: f.messageType || undefined, createdBy: f.createdBy || undefined,
    candidate: f.candidate.trim() || undefined, from: dates.from || undefined, to: dates.to || undefined, limit: 500,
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
  // the ticked rows of the table: Pause or Cancel together (each one checked by the server as if pressed alone)
  const bulkAct = async (kind, list) => {
    if (!list.length) return;
    if (kind === 'cancel' && !window.confirm(`Cancel ${list.length} schedule(s)? Messages already sent stay sent.`)) return;
    setNote('');
    let n = 0;
    for (const r of list) { try { await scheduleAction(r, kind, { quiet: true }); n += 1; } catch { /* the rest still go */ } } // eslint-disable-line no-await-in-loop, no-restricted-syntax
    setNote(`${n} of ${list.length} ${kind === 'pause' ? 'paused' : 'cancelled'}.`); reload();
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
  // "Type a number" messages (utils/typedSchedules.js) are not candidate schedules, so the list from the server does not hold them:
  // the person's own ones are read beside it, counted in the tabs and shown above the table (2 Jan 2027).
  const [typedRows, setTypedRows] = useState([]);
  useEffect(() => {
    let live = true;
    const load = () => api.get('/ats/scheduled-messages/typed').then((r) => { if (live) setTypedRows(r.data.rows || []); }).catch(() => {});
    load();
    const t = setInterval(load, 15000);
    return () => { live = false; clearInterval(t); };
  }, [tick]);
  const tabCounts = { ...(c.groups || {}) };
  typedRows.forEach((r) => { ['all', TYPED_TAB[r.status]].forEach((k) => { if (k) tabCounts[k] = Number(tabCounts[k] || 0) + 1; }); });
  const q = f.candidate.trim().toLowerCase();
  const typedHidden = f.department || f.recruiter || f.requirement || f.status || f.kind || f.messageType || f.createdBy || (f.channel && f.channel !== 'WhatsApp');
  const typedShown = typedHidden ? [] : typedRows.filter((r) => (tab === 'all' || TYPED_TAB[r.status] === tab)
    && (!q || `${r.name} ${r.phone} ${r.template}`.toLowerCase().includes(q))
    && (!dates.from || istDayOf(r.sendAt) >= dates.from) && (!dates.to || istDayOf(r.sendAt) <= dates.to));
  const cancelTyped = async (r) => {
    if (!window.confirm(`Cancel the message to ${r.name}?`)) return;
    try { await api.post(`/ats/scheduled-messages/typed/${r.id}/cancel`); setNote(`${r.name}: cancelled.`); } catch (e) { setNote(e.response?.data?.error || 'Could not cancel.'); }
    reload();
  };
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
      {/* THE DESIGN (founder 2026-12-08): breadcrumb, icon, title and the six status tabs on the right */}
      <div className="smd-crumb small-muted"><Link to="/ats">ATS</Link>{' › '}<Link to="/reports/ats">Reports &amp; Team</Link>{' › '}<b>Schedule Messages</b></div>
      <div className="smd-head">
        <div className="smd-title">
          <span className="smd-ico" aria-hidden="true">✉️</span>
          <div>
            <h1>Schedule Messages</h1>
            <div className="small-muted">Manage all scheduled, sent and delivery reports of your messages.</div>
          </div>
        </div>
        {!history && <GroupTabs value={tab} onChange={setTab} counts={tabCounts} />}
      </div>
      <div className="smp-viewbar" role="tablist" aria-label="Page">
        <button type="button" role="tab" aria-selected={!history} className={`btn btn-sm${!history ? ' btn-primary' : ''}`} onClick={() => setSp({}, { replace: true })}>Scheduled messages</button>
        <button type="button" role="tab" aria-selected={history} className={`btn btn-sm${history ? ' btn-primary' : ''}`} onClick={() => setSp({ view: 'history' }, { replace: true })}>Selected / Rejected history</button>
      </div>
      {history ? <StageHistory /> : (<>
      {drafts.length > 0 && (
        <div className="smp-drafts">
          <span className="small-muted">Drafts:</span>
          {drafts.map((x) => <button key={x.id} type="button" className="btn btn-sm btn-ghost sm-chip" onClick={() => navigate(`/ats/scheduled-messages/new?draft=${x.id}`)}>{x.name}</button>)}
        </div>
      )}
      {countOnly ? (
        <div className="notice" style={{ marginTop: 8 }}>{d.note}</div>
      ) : (
        <>
          <div className="smd-filters">
            <label className="smd-search">
              <span aria-hidden="true">🔍</span>
              <input type="search" aria-label="Search" placeholder="Search by candidate, message, or recruiter..." value={f.candidate} onChange={(e) => set({ candidate: e.target.value })} />
            </label>
            <select aria-label="Department" value={f.department} onChange={(e) => set({ department: e.target.value })}>
              <option value="">All Departments</option>
              {(facets.department || []).map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
            </select>
            <select aria-label="Recruiter" value={f.recruiter} onChange={(e) => set({ recruiter: e.target.value })}>
              <option value="">All Recruiters</option>
              {(facets.recruiter || []).map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
            </select>
            <select aria-label="Channel" value={f.channel} onChange={(e) => set({ channel: e.target.value })}>
              <option value="">All Channels</option>
              {(facets.channel || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <select aria-label="Date range" value={f.range} onChange={(e) => set({ range: e.target.value })}>
              {RANGES.map(([k, l]) => <option key={k} value={k}>{`Date range: ${l}`}</option>)}
            </select>
            {f.range === 'custom' && (
              <span className="rem-actions">
                <input type="date" aria-label="From" value={f.from} onChange={(e) => set({ from: e.target.value })} />
                <input type="date" aria-label="To" value={f.to} onChange={(e) => set({ to: e.target.value })} />
              </span>
            )}
            <button type="button" className={`btn btn-sm${moreF || filterCount > 0 ? ' btn-primary' : ''}`} aria-expanded={moreF} onClick={() => setMoreF(!moreF)}>{`More filters${filterCount ? ` (${filterCount})` : ''}`}</button>
            <button type="button" className="btn btn-sm btn-primary smd-export" onClick={download}>⬇ Export</button>
            {d && d.canCreate && <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/ats/scheduled-messages/new')}>+ Schedule message</button>}
          </div>
          {dateErr && <div className="rem-bad">{dateErr}</div>}
          {moreF && (
            <div className="smd-more">
              <MultiSelect label="Requirement" value={f.requirement} onChange={(v) => set({ requirement: v })} options={facets.requirement || []} />
              <MultiSelect label="Status" value={f.status} onChange={(v) => set({ status: v })} options={facets.status || []} />
              <MultiSelect label="Kind" value={f.kind} onChange={(v) => set({ kind: v })} options={facets.kind || []} />
              <MultiSelect label="Message type" value={f.messageType} onChange={(v) => set({ messageType: v })} options={facets.messageType || []} />
              <MultiSelect label="Created by" value={f.createdBy} onChange={(v) => set({ createdBy: v })} options={facets.createdBy || []} />
              {chips.length > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setF({ department: '', recruiter: '', requirement: '', channel: '', status: '', kind: '', messageType: '', createdBy: '', candidate: f.candidate, range: '', from: '', to: '' })}>Clear all filters</button>}
            </div>
          )}
          {note && <div className="notice" role="status" style={{ margin: '6px 0' }}>{note}</div>}
          {err && <div className="error-text">{err}</div>}
          {typedShown.length > 0 && (
            <section aria-label="Typed numbers" style={{ margin: '8px 0 12px', overflowX: 'auto' }}>
              <b>Typed numbers</b>
              <table className="rem-table">
                <thead><tr><th>Name</th><th>Mobile</th><th>Message</th><th>Scheduled date &amp; time</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {typedShown.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b></td><td className="small-muted">{r.phone}</td><td>{r.template}</td><td>{when(r.sendAt)}</td>
                      <td><StatusChip tone={TYPED_TONE[r.status] || 'grey'}>{TYPED_WORD[r.status] || r.status}</StatusChip>{r.status === 'failed' && r.detail ? <div className="rem-bad" style={{ fontSize: 12 }}>{r.detail}</div> : null}</td>
                      <td>{r.status === 'planned' && <button type="button" className="btn btn-sm" onClick={() => cancelTyped(r)}>Cancel</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <div className="smp-viewbar" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={view === 'candidate'} className={`btn btn-sm${view === 'candidate' ? ' btn-primary' : ''}`} onClick={() => pickView('candidate')}>By candidate</button>
            <button type="button" role="tab" aria-selected={view === 'message'} className={`btn btn-sm${view === 'message' ? ' btn-primary' : ''}`} onClick={() => pickView('message')}>By message (sent together)</button>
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
                          {d.canCreate && g.counts.failed + g.counts.skipped > 0 ? <button type="button" className="btn btn-sm" onClick={() => setOpenG(g.key)} title="Open it: each failed message shows why, with Retry">{`Retry (${g.counts.failed + g.counts.skipped})`}</button>
                            : d.canCreate && g.live && !g.automatic && g.rows.length === 1 ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(g.rows[0])}>Edit</button> : <span className="cell-muted">—</span>}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="rem-actions">
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpenG(openG === g.key ? null : g.key)}>{openG === g.key ? 'Hide' : 'View'}</button>
                            {d.canCreate && !g.automatic && <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(`/ats/scheduled-messages/new?copy=${g.rows[0].id}`)}>Duplicate</button>}
                            {d.canCreate && g.live > 0 && <button type="button" className="btn btn-sm btn-ghost" disabled={busy === g.key} onClick={() => cancelGroup(g)}>Cancel</button>}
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
            <DesignTable
              rows={(d && d.rows) || []}
              loading={!d && !err}
              busy={busy}
              onView={(row, t) => setDrawer({ s: row, tab: t })}
              onAct={(row, k) => {
                if (k === 'edit') setEditing(row);
                else if (k === 'duplicate') navigate(`/ats/scheduled-messages/new?copy=${row.id}`);
                else if (k === 'profile') navigate(`/candidates/${row.candidateId}?tab=scheduled`);
                else act(row, k);
              }}
              onBulk={bulkAct}
              readOnly={!d || !d.canCreate}
            />
          )}
          {d && d.total > d.rows.length && <div className="small-muted" style={{ marginTop: 4 }}>{`Showing ${d.rows.length} of ${d.total}. Narrow the filters, or download Excel for all.`}</div>}
        </>
      )}
      </>)}
      {drawer && <SchedDrawer s={drawer.s} tab={drawer.tab} onClose={() => setDrawer(null)} onChanged={reload} readOnly={!d || !d.canCreate} />}
      {editing && <ScheduleBulkModal schedule={editing} onClose={() => setEditing(null)} onDone={() => { setNote(`${editing.candidate.name}: the schedule is changed.`); reload(); }} />}
    </div>
  );
}

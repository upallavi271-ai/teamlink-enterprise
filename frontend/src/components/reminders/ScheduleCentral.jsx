import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { when } from './remUtil.js';
import { OccActions } from './ScheduleList.jsx';
import { ChannelPreview } from './MessageSide.jsx';

// ---------------------------------------------------------------------------
// ATS -> REPORTS & TEAM -> SCHEDULE MESSAGES, the list in the founder's design (2026-12-08):
//   GroupTabs   All · Scheduled · Sent · Failed · Partially sent · Cancelled, with counts (utils/messageSchedules.js groupOfSchedule)
//   DesignTable ☐ · # · Candidate (name, mobile) · Channel · Message type · Template · Scheduled on · Status · Delivery · View / Retry / ⋮
//               25 a page; ticked rows can be paused or cancelled together
//   SchedDrawer the side panel of one row: Message preview (WhatsApp / SMS / Email look) and Delivery history (total, delivered, failed,
//               the timeline of every message with the failure reason and Retry, and the delivery report as a CSV file)
// Every row is the same record the candidate's Messages tab shows: one record per message, never a copy.
// ---------------------------------------------------------------------------
export const GROUP_TABS = [['all', 'All'], ['scheduled', 'Scheduled'], ['sent', 'Sent'], ['failed', 'Failed'], ['partial', 'Partially sent'], ['cancelled', 'Cancelled']];
const GROUP_WORD = { scheduled: 'Scheduled', sent: 'Sent', failed: 'Failed', partial: 'Partially sent', cancelled: 'Cancelled' };
const ICON = { WhatsApp: '🟢', SMS: '💬', Email: '✉️' };
const PAGE = 25;
const LIVE = ['upcoming', 'active', 'paused'];

export function GroupTabs({ value, onChange, counts = {} }) {
  return (
    <div className="smd-gtabs" role="tablist" aria-label="Message status">
      {GROUP_TABS.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={`smd-gtab${value === k ? ' on' : ''}`} onClick={() => onChange(k)} data-testid={`smd-tab-${k}`}>
          {label} <span className="smd-gn">{`(${Number(counts[k] || 0).toLocaleString('en-IN')})`}</span>
        </button>
      ))}
    </div>
  );
}

// the Delivery column: the last message's outcome, or the share delivered when a schedule has several
function deliveryOf(s) {
  const c = s.counts || {};
  const went = Number(c.sent || 0); // a delivered message is already counted in `sent`: adding it again showed one delivered message as "50% delivered"
  const bad = Number(c.failed || 0) + Number(c.skipped || 0);
  const done = went + bad;
  if (!done) return { main: '—' };
  if (done > 1) return { main: `${Math.round((Number(c.delivered || 0) / done) * 100)}% delivered`, sub: `${went} of ${done} went${bad ? ` · ${bad} failed` : ''}` };
  if (bad) return { main: 'Failed', sub: s.lastSentAt ? when(s.lastSentAt) : null, bad: true };
  return { main: Number(c.delivered || 0) ? 'Delivered' : 'Sent', sub: s.lastSentAt ? when(s.lastSentAt) : null };
}

function RowMenu({ s, onPick, busy, readOnly = false }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]);
  // a read-only login (the BDE side, 2026-12-08) sees the history and the candidate, never a write
  const items = [
    !readOnly && !s.automatic && LIVE.includes(s.status) && ['edit', 'Edit'],
    !readOnly && ['upcoming', 'active'].includes(s.status) && ['pause', 'Pause'],
    !readOnly && s.status === 'paused' && ['resume', 'Resume'],
    !readOnly && LIVE.includes(s.status) && ['cancel', 'Cancel'],
    !readOnly && !s.automatic && ['duplicate', 'Duplicate'],
    ['history', 'Delivery history'],
    ['profile', 'Open the candidate'],
  ].filter(Boolean);
  return (
    <span className="smd-menu" ref={ref}>
      <button type="button" className="smd-dots" aria-label="More actions" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>⋮</button>
      {open && (
        <span className="smd-pop" role="menu">
          {items.map(([k, label]) => <button key={k} type="button" role="menuitem" onClick={() => { setOpen(false); onPick(k); }}>{label}</button>)}
        </span>
      )}
    </span>
  );
}

export function DesignTable({ rows, loading, onView, onAct, busy, onBulk, readOnly = false }) {
  const [page, setPage] = useState(0);
  const [ticked, setTicked] = useState([]);
  useEffect(() => { setPage(0); setTicked([]); }, [rows]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const allOn = shown.length > 0 && shown.every((s) => ticked.includes(s.id));
  const tick = (id) => setTicked(ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id]);
  const liveTicked = rows.filter((s) => ticked.includes(s.id) && LIVE.includes(s.status));
  const nums = useMemo(() => {
    const out = [];
    for (let i = 0; i < pages; i += 1) if (i < 2 || i > pages - 3 || Math.abs(i - page) <= 1) out.push(i);
    return out.reduce((a, i) => (a.length && i - a[a.length - 1] > 1 ? [...a, '…', i] : [...a, i]), []);
  }, [pages, page]);
  return (
    <div className="smd-card">
      {!readOnly && ticked.length > 0 && (
        <div className="smd-bulk" role="region" aria-label="Ticked rows">
          <b>{`${ticked.length} ticked`}</b>
          <button type="button" className="btn btn-sm" disabled={!liveTicked.some((s) => ['upcoming', 'active'].includes(s.status))} onClick={() => onBulk('pause', liveTicked.filter((s) => ['upcoming', 'active'].includes(s.status)))}>Pause</button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!liveTicked.length} onClick={() => onBulk('cancel', liveTicked)}>{`Cancel (${liveTicked.length})`}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTicked([])}>Clear</button>
        </div>
      )}
      <div className="tbl-wrap">
        <table className="smd-table" data-testid="smd-table">
          <thead>
            <tr>
              <th className="smd-ck">{!readOnly && <input type="checkbox" aria-label="Tick every row on this page" checked={allOn} onChange={() => setTicked(allOn ? ticked.filter((id) => !shown.some((s) => s.id === id)) : [...new Set([...ticked, ...shown.map((s) => s.id)])])} />}</th>
              <th>#</th><th>Candidate</th><th>Channel</th><th>Message type</th><th>Template</th><th>Scheduled on</th><th>Status</th><th>Delivery</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s, i) => {
              const dl = deliveryOf(s);
              const g = s.group || 'scheduled';
              const canRetry = g === 'failed' || g === 'partial';
              return (
                <tr key={s.id} className={ticked.includes(s.id) ? 'on' : ''}>
                  <td className="smd-ck">{!readOnly && <input type="checkbox" aria-label={`Tick ${s.candidate.name}`} checked={ticked.includes(s.id)} onChange={() => tick(s.id)} />}</td>
                  <td className="cell-muted">{page * PAGE + i + 1}</td>
                  <td>
                    <Link to={`/candidates/${s.candidateId}?tab=scheduled`}><b>{s.candidate.name}</b></Link>
                    <div className="small-muted smd-sub">{s.candidate.phone || s.candidate.email || ''}</div>
                  </td>
                  <td><span className={`smd-ch ch-${String(s.channel).toLowerCase()}`}>{`${ICON[s.channel] || ''} ${s.channel}${s.viaPhone ? ' · phone' : ''}`}</span></td>
                  <td>{s.automatic ? (s.triggerLabel || 'Automatic') : (s.messageType || 'Custom')}</td>
                  <td>{s.title || '—'}<div className="small-muted smd-sub">{s.frequencyLabel}</div></td>
                  <td className="smd-time">{when(s.nextAt || s.firstAt)}{s.nextAt && s.firstAt && s.nextAt !== s.firstAt && <div className="small-muted smd-sub">{`first ${when(s.firstAt)}`}</div>}</td>
                  <td><span className={`smd-st st-${g}`}>{GROUP_WORD[g] || g}</span>{s.status === 'paused' && <div className="small-muted smd-sub">Paused</div>}</td>
                  <td className={dl.bad ? 'smd-bad' : ''}>{dl.main}{dl.sub && <div className="small-muted smd-sub">{dl.sub}</div>}</td>
                  <td>
                    <span className="smd-acts">
                      {canRetry && !readOnly
                        ? (s.late
                          ? <Link className="smd-link" title={s.late} to={`/candidates/${s.candidateId}`}>📞 Call</Link>
                          : <button type="button" className="smd-link" onClick={() => onView(s, 'history')}>↻ Retry</button>)
                        : <button type="button" className="smd-link" onClick={() => onView(s, 'preview')}>👁 View</button>}
                      <RowMenu s={s} readOnly={readOnly} busy={busy === s.id} onPick={(k) => (k === 'history' ? onView(s, 'history') : onAct(s, k))} />
                    </span>
                  </td>
                </tr>
              );
            })}
            {!loading && !rows.length && <tr><td colSpan={10} className="small-muted">No messages here. Change the tab or the filters, or press + Schedule message.</td></tr>}
            {loading && !rows.length && <tr><td colSpan={10} className="small-muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="smd-foot">
        <span className="small-muted">{rows.length ? `Showing ${page * PAGE + 1} - ${Math.min(rows.length, page * PAGE + PAGE)} of ${rows.length} messages` : ''}</span>
        {pages > 1 && (
          <span className="smd-pager">
            <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button>
            {nums.map((n, k) => (n === '…' ? <span key={`d${k}`}>…</span> : <button key={n} type="button" className={n === page ? 'on' : ''} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n + 1}</button>))}
            <button type="button" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</button>
          </span>
        )}
      </div>
    </div>
  );
}

const csvCell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
function downloadReport(s, occ) {
  const head = ['#', 'Candidate', 'Channel', 'Scheduled', 'Sent', 'Delivered', 'Status', 'Provider response', 'Failure reason', 'Tries'];
  const lines = occ.map((o) => [o.seq || '', s.candidate.name, o.channel || s.channel, when(o.scheduledAt), o.sentAt ? when(o.sentAt) : '', o.deliveredAt ? when(o.deliveredAt) : '', o.status, o.deliveryStatus || '', o.failureReason || '', o.attempts || 0]);
  const blob = new Blob([`﻿${[head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `delivery-report-${String(s.candidate.name).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

const occTone = (o) => (['sent', 'delivered'].includes(o.status) ? 'ok' : ['failed', 'skipped'].includes(o.status) ? 'bad' : ['planned', 'sending'].includes(o.status) ? 'wait' : 'off');
const occWord = (o) => ({ planned: 'Scheduled', sending: 'Sending', sent: o.deliveredAt ? 'Delivered' : 'Sent', delivered: 'Delivered', failed: 'Failed', skipped: 'Not sent', cancelled: 'Cancelled' }[o.status] || o.status);

export function SchedDrawer({ s, tab: tab0 = 'preview', onClose, onChanged, readOnly = false }) {
  const [tab, setTab] = useState(tab0);
  const [sub, setSub] = useState('timeline');
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [mine, setMine] = useState(0);
  const [said, setSaid] = useState('');
  useEffect(() => { setTab(tab0); }, [tab0, s && s.id]);
  useEffect(() => {
    if (!s) return undefined;
    let live = true;
    setD(null); setErr('');
    api.get(`/ats/scheduled-messages/${s.id}`).then((r) => { if (live) setD(r.data); }).catch((e) => { if (live) setErr(e.response?.data?.error || 'Could not load the messages.'); });
    return () => { live = false; };
  }, [s && s.id, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  if (!s) return null;
  const occ = (d && d.occurrences) || [];
  const lastText = [...occ].reverse().find((o) => o.text);
  const words = (lastText && lastText.text) || s.body || '';
  const n = { total: occ.length, delivered: occ.filter((o) => o.status === 'delivered' || o.deliveredAt).length, failed: occ.filter((o) => ['failed', 'skipped'].includes(o.status)).length };
  const timeline = [...occ].sort((a, b) => String(b.sentAt || b.scheduledAt).localeCompare(String(a.sentAt || a.scheduledAt)));
  return (
    <div className="smd-shade" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="smd-drawer" role="dialog" aria-label={`${s.candidate.name}: message`} data-testid="smd-drawer">
        <div className="smd-dhead">
          <div className="smd-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'preview'} className={`smx-tab${tab === 'preview' ? ' on' : ''}`} onClick={() => setTab('preview')}>👁 Message preview</button>
            <button type="button" role="tab" aria-selected={tab === 'history'} className={`smx-tab${tab === 'history' ? ' on' : ''}`} onClick={() => setTab('history')}>🕘 Delivery history</button>
          </div>
          <button type="button" className="smd-x" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="smd-who">
          <span className="smd-av">{String(s.candidate.name || '?').trim().charAt(0).toUpperCase()}</span>
          <div><Link to={`/candidates/${s.candidateId}?tab=scheduled`}><b>{s.candidate.name}</b></Link><div className="small-muted">{s.candidate.phone || s.candidate.email || ''}</div></div>
        </div>
        {err && <div className="rem-bad">{err}</div>}
        {tab === 'preview' && (
          <div>
            <div className="small-muted" style={{ fontSize: 12, marginBottom: 6 }}>{`${s.title || 'Message'} · ${s.frequencyLabel || ''} · goes by ${s.channel}${lastText ? ' · the words as last sent' : ''}`}</div>
            <ChannelPreview words={words} subject={s.subject} goes={s.channel} empty="This message has no words to show." />
          </div>
        )}
        {tab === 'history' && (
          <div>
            <div className="smd-tiles">
              <div className="smx-tile"><span>✉️ Total messages</span><b>{n.total}</b></div>
              <div className="smx-tile ok"><span>✔ Delivered</span><b>{n.delivered}</b></div>
              <div className="smx-tile bad"><span>! Failed</span><b>{n.failed}</b></div>
            </div>
            <div className="smx-tabs" role="tablist" style={{ marginTop: 10 }}>
              <button type="button" role="tab" aria-selected={sub === 'timeline'} className={`smx-tab${sub === 'timeline' ? ' on' : ''}`} onClick={() => setSub('timeline')}>Timeline</button>
              <button type="button" role="tab" aria-selected={sub === 'details'} className={`smx-tab${sub === 'details' ? ' on' : ''}`} onClick={() => setSub('details')}>Details</button>
            </div>
            {said && <div className="notice green" style={{ margin: '4px 0' }}>{said}</div>}
            {!d && !err && <div className="small-muted">Loading…</div>}
            {d && sub === 'timeline' && (
              timeline.length ? (
                <ol className="smx-tl">
                  {timeline.map((o) => (
                    <li key={o.id} className={`smx-tl-i ${occTone(o)}`}>
                      <div className="smx-tl-h"><b>{when(o.sentAt || o.scheduledAt)}</b>{` – ${o.channel || s.channel} ${occWord(o)}`}</div>
                      <div className="small-muted smx-tl-w">{o.failureReason || (o.deliveryStatus && o.deliveryStatus !== 'Sent' ? o.deliveryStatus : (s.title || ''))}</div>
                      {d.access === 'full' && !readOnly && ['failed', 'skipped', 'planned'].includes(o.status) && <OccActions o={o} onDone={(m) => { setSaid(m || 'Done.'); setMine((x) => x + 1); if (onChanged) onChanged(); }} />}
                    </li>
                  ))}
                </ol>
              ) : <div className="small-muted smx-empty">No message has been planned or sent yet.</div>
            )}
            {d && sub === 'details' && (
              <dl className="smd-dl">
                <dt>Template</dt><dd>{s.title || '—'}</dd>
                <dt>Message type</dt><dd>{s.messageType || '—'}</dd>
                <dt>Channel</dt><dd>{s.channel}</dd>
                <dt>How often</dt><dd>{s.frequencyLabel || '—'}</dd>
                <dt>Requirement</dt><dd>{s.requirement || '—'}</dd>
                <dt>Recruiter</dt><dd>{s.recruiter || '—'}</dd>
                <dt>Created by</dt><dd>{s.createdBy || '—'}</dd>
                {d.schedule && d.schedule.stopReason && <><dt>Stopped</dt><dd>{d.schedule.stopReason}</dd></>}
              </dl>
            )}
            {d && occ.length > 0 && <button type="button" className="btn smd-dl-btn" onClick={() => downloadReport(s, occ)}>⬇ Download report</button>}
          </div>
        )}
      </aside>
    </div>
  );
}

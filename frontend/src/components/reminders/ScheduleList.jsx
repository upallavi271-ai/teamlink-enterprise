import { useEffect, useState } from 'react';
import api from '../../api';
import StatusChip from '../ui/StatusChip.jsx';
import { when, STATUS_WORD, STATUS_TONE, istDate, istTime, fromIst } from './remUtil.js';

// ---------------------------------------------------------------------------
// The schedules of the advanced scheduler (utils/messageSchedules.js), shared by the candidate tab and the Scheduled Messages page:
//   ScheduleList     one line per schedule: frequency (Daily x 5 / One-time ...), progress 3/5, status, next, Pause / Resume / Edit / Cancel
//   OccurrenceTable  every message of one schedule: scheduled, sent, delivered (only from the provider's report), provider id, status, reason, tries
// ---------------------------------------------------------------------------
export const SCHED_WORD = { upcoming: 'Upcoming', active: 'Active', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed' };
export const SCHED_TONE = { upcoming: 'blue', active: 'green', paused: 'yellow', completed: 'green', cancelled: 'grey', failed: 'red' };
const OCC_WORD = { ...STATUS_WORD, planned: 'Scheduled', sending: 'Sending' };
export const progressOf = (s) => `${s.progress.done}/${s.totalPlanned == null ? '∞' : s.totalPlanned}`;

export async function scheduleAction(s, kind, { quiet = false } = {}) {
  if (kind === 'cancel') {
    // quiet: many ticked rows cancelled together (the list asked once already)
    const reason = quiet ? 'Cancelled with other ticked rows on Schedule Messages' : window.prompt('Cancel this schedule? No more messages will go. Why (optional):', '');
    if (reason === null) return null;
    return api.post(`/ats/scheduled-messages/${s.id}/cancel`, { reason });
  }
  if (kind === 'pause') return api.post(`/ats/scheduled-messages/${s.id}/pause`, {});
  return api.post(`/ats/scheduled-messages/${s.id}/resume`, {});
}

// ONE message of a schedule (2026-12-05): change its time, cancel it, or try a failed one again - the others are not touched
export function OccActions({ o, onDone }) {
  const [moving, setMoving] = useState(false);
  const [day, setDay] = useState(istDate(o.scheduledAt));
  const [hm, setHm] = useState(istTime(o.scheduledAt));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (action, body = {}) => {
    setBusy(true); setErr('');
    try { const r = await api.post(`/ats/scheduled-messages/occurrence/${o.id}/${action}`, body); setMoving(false); onDone(r.data.message); } catch (e) { setErr(e.response?.data?.error || 'Could not do that.'); } finally { setBusy(false); }
  };
  if (o.status === 'planned') {
    return (
      <div>
        {!moving && (
          <span style={{ display: 'inline-flex', gap: 4 }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setMoving(true)}>Change time</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { if (window.confirm('Cancel only this message? The others stay.')) go('cancel'); }}>Cancel</button>
          </span>
        )}
        {moving && (
          <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
            <input type="date" aria-label="New date" value={day} onChange={(e) => setDay(e.target.value)} />
            <input type="time" aria-label="New time" value={hm} onChange={(e) => setHm(e.target.value)} />
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !day || !hm} onClick={() => go('reschedule', { sendAt: fromIst(day, hm) })}>Save</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMoving(false)}>Back</button>
          </span>
        )}
        {err && <div className="rem-bad" style={{ fontSize: 11.5 }}>{err}</div>}
      </div>
    );
  }
  if (['failed', 'skipped'].includes(o.status)) {
    // too late to send again (the server refuses it too): say what to do instead
    if (o.late) return <div className="small-muted" style={{ fontSize: 11.5 }}>{o.late}</div>;
    return (
      <div>
        {/* THE REASON FIRST (founder 2026-12-07): Retry shows why it failed or was skipped before it is sent again */}
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { if (window.confirm(`${o.status === 'skipped' ? 'Skipped' : 'Failed'}: ${o.failureReason || 'no reason was given'}.

Send it again now? Fix the reason first (a missing number, a channel not connected) or it will fail again.`)) go('retry'); }}>Retry</button>
        {err && <div className="rem-bad" style={{ fontSize: 11.5 }}>{err}</div>}
      </div>
    );
  }
  return null;
}

export function OccurrenceTable({ id, refreshKey = 0 }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [mine, setMine] = useState(0);
  const [said, setSaid] = useState('');
  useEffect(() => {
    let live = true;
    api.get(`/ats/scheduled-messages/${id}`).then((r) => { if (live) setD(r.data); }).catch((e) => { if (live) setErr(e.response?.data?.error || 'Could not load the messages.'); });
    return () => { live = false; };
  }, [id, refreshKey, mine]);
  if (err) return <div className="rem-bad">{err}</div>;
  if (!d) return <div className="small-muted">Loading…</div>;
  const full = d.access === 'full' && !d.hideContact; // the provider id carries the number: not for the BDE side (2026-12-08)
  const canAct = full && d.canCreate !== false;
  return (
    <div style={{ overflowX: 'auto' }} data-testid="sm-occurrences">
      {d.schedule.stopReason && <div className="rem-hist" style={{ marginBottom: 4 }}>{`Stopped: ${d.schedule.stopReason}`}</div>}
      {said && <div className="notice green" style={{ margin: '4px 0' }}>{said}</div>}
      <table className="rem-table">
        <thead><tr><th>#</th><th>Scheduled</th><th>Sent</th><th>Delivered</th><th>Status</th>{full && <th>Message id</th>}<th>Provider response</th><th>Failure reason</th><th>Tries</th>{full && <th aria-label="Actions" />}</tr></thead>
        <tbody>
          {d.occurrences.map((o) => (
            <tr key={o.id}>
              <td>{o.seq || ''}</td>
              <td><b>{when(o.scheduledAt)}</b></td>
              <td>{o.sentAt ? when(o.sentAt) : '—'}</td>
              <td>{o.deliveredAt ? when(o.deliveredAt) : '—'}</td>
              <td><StatusChip tone={STATUS_TONE[o.status] || 'blue'}>{OCC_WORD[o.status] || o.status}</StatusChip></td>
              {full && <td className="small-muted" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>{o.providerMessageId || '—'}</td>}
              <td className="small-muted" style={{ fontSize: 11.5 }}>{o.deliveryStatus || (o.sentAt ? 'Accepted' : '—')}</td>
              <td className="small-muted" style={{ fontSize: 11.5 }}>{o.failureReason || ''}</td>
              <td>{o.attempts || 0}</td>
              {full && <td>{canAct && <OccActions o={o} onDone={(m) => { setSaid(m || 'Done.'); setMine((n) => n + 1); }} />}</td>}
            </tr>
          ))}
          {!d.occurrences.length && <tr><td colSpan={10} className="small-muted">No messages planned right now.</td></tr>}
        </tbody>
      </table>
      {d.schedule.kind === 'recurring' && d.schedule.endMode !== 'manual' && d.schedule.totalPlanned > d.occurrences.length && (
        <div className="small-muted" style={{ fontSize: 11.5, marginTop: 4 }}>{`The next ${d.schedule.totalPlanned - d.occurrences.length} are planned as these go (20 waiting at a time).`}</div>
      )}
    </div>
  );
}

export default function ScheduleList({ rows, onChanged, onEdit, compact = false, readOnly = false }) {
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const act = async (s, kind) => {
    setBusy(s.id); setErr('');
    try { const r = await scheduleAction(s, kind); if (r) { onChanged && onChanged(); setTick((n) => n + 1); } } catch (e) { setErr(e.response?.data?.error || 'Could not do that.'); } finally { setBusy(''); }
  };
  return (
    <div>
      {err && <div className="rem-bad" role="alert">{err}</div>}
      {rows.map((s) => (
        <div key={s.id} className="sm-row" data-testid="sm-schedule">
          <div className="sm-row-top">
            <b>{s.automatic ? `Automatic: ${s.triggerLabel}` : s.frequencyLabel}</b>
            <span className="small-muted">{s.channel}</span>
            <StatusChip tone={SCHED_TONE[s.status] || 'grey'}>{SCHED_WORD[s.status] || s.status}</StatusChip>
            <span className="small-muted">{`${progressOf(s)} sent${s.counts.delivered ? ` · ${s.counts.delivered} delivered` : ''}${s.counts.failed ? ` · ${s.counts.failed} failed` : ''}`}</span>
            <span className="small-muted sm-by">{s.nextAt ? `next ${when(s.nextAt)}` : ''}</span>
          </div>
          {!compact && s.requirement && <div className="small-muted" style={{ fontSize: 12 }}>{s.requirement}</div>}
          {s.body && <div className="sm-words">{s.body}</div>}
          {s.stopReason && <div className="rem-hist">{s.stopReason}</div>}
          <div className="rem-actions" style={{ marginTop: 4 }}>
            {!readOnly && ['upcoming', 'active'].includes(s.status) && <button type="button" className="btn btn-sm" disabled={busy === s.id} onClick={() => act(s, 'pause')}>Pause</button>}
            {!readOnly && s.status === 'paused' && <button type="button" className="btn btn-sm btn-primary" disabled={busy === s.id} onClick={() => act(s, 'resume')}>Resume</button>}
            {!readOnly && onEdit && !s.automatic && ['upcoming', 'active', 'paused'].includes(s.status) && <button type="button" className="btn btn-sm" disabled={busy === s.id} onClick={() => onEdit(s)}>Edit</button>}
            {!readOnly && ['upcoming', 'active', 'paused'].includes(s.status) && <button type="button" className="btn btn-sm btn-ghost" disabled={busy === s.id} onClick={() => act(s, 'cancel')}>Cancel</button>}
            <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Hide messages' : 'Messages'}</button>
          </div>
          {open === s.id && <OccurrenceTable id={s.id} refreshKey={tick} />}
        </div>
      ))}
    </div>
  );
}

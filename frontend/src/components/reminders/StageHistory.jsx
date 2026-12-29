import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import StatusChip from '../ui/StatusChip.jsx';
import { istToday } from '../../utils/dateRanges.js';
import { when } from './remUtil.js';

// SELECTED / REJECTED HISTORY (owner 2026-12-29): what went to candidates because they were Selected or Rejected, and whether it reached.
const WORD = { SENT: 'Sent', DELIVERED: 'Delivered', READ: 'Read', FAILED: 'Failed', QUEUED: 'Waiting', RETRY: 'Trying again' };
const TONE = { sent: 'green', failed: 'red', waiting: 'blue', notsent: 'grey' };
const RESULTS = [['', 'All results'], ['sent', 'Sent'], ['failed', 'Failed'], ['notsent', 'Not sent'], ['waiting', 'Waiting']];
const daysAgo = (n) => new Date(Date.parse(`${istToday()}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

export default function StageHistory() {
  const [f, setF] = useState({ step: '', channel: '', result: '', q: '', from: daysAgo(29), to: istToday() });
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api.get('/ats/scheduled-messages/stage-history', { params: f })
        .then((r) => { if (live) { setD(r.data); setErr(''); } })
        .catch((e) => { if (live) setErr(e.response?.data?.error || 'Could not load the history.'); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [f]);
  const c = (d && d.counts) || {};
  const rows = (d && d.rows) || [];
  return (
    <div>
      <div className="smp-viewbar" role="tablist" aria-label="Step">
        {[['', 'All', c.all], ['Selected', 'Selected', c.Selected], ['Rejected', 'Rejected', c.Rejected]].map(([k, l, n]) => (
          <button key={l} type="button" role="tab" aria-selected={f.step === k} className={`btn btn-sm${f.step === k ? ' btn-primary' : ''}`} onClick={() => set({ step: k })}>{n == null ? l : `${l} (${n})`}</button>
        ))}
      </div>
      <div className="smd-filters">
        <label className="smd-search">
          <span aria-hidden="true">🔍</span>
          <input type="search" aria-label="Search" placeholder="Candidate or job" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <select aria-label="Channel" value={f.channel} onChange={(e) => set({ channel: e.target.value })}>
          <option value="">All Channels</option>
          {['WhatsApp', 'SMS', 'Email'].map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <select aria-label="Result" value={f.result} onChange={(e) => set({ result: e.target.value })}>
          {RESULTS.map(([k, l]) => <option key={k} value={k}>{k && c[k] != null ? `${l} (${c[k]})` : l}</option>)}
        </select>
        <span className="rem-actions">
          <input type="date" aria-label="From" value={f.from} max={f.to} onChange={(e) => set({ from: e.target.value })} />
          <input type="date" aria-label="To" value={f.to} min={f.from} onChange={(e) => set({ to: e.target.value })} />
        </span>
      </div>
      {err && <div className="error-text">{err}</div>}
      <div className="tbl-wrap smp-table-wrap">
        <table className="smp-table" data-testid="stage-history">
          <thead><tr><th>When</th><th>Candidate</th><th>Job</th><th>Step</th><th>Channel</th><th>Result</th><th>How it went</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr>
                  <td className="cell-muted smp-time">{when(r.at)}</td>
                  <td><Link to={`/candidates/${r.candidateId}`}><b>{r.candidate}</b></Link></td>
                  <td className="small-muted">{r.job || '—'}</td>
                  <td>{r.step}</td>
                  <td>{r.channel}{r.fromNumber && <div className="small-muted" style={{ fontSize: 11 }}>{r.fromNumber}</div>}</td>
                  <td><StatusChip tone={TONE[r.result]}>{WORD[r.status] || 'Not sent'}</StatusChip>{r.reason && <div className="small-muted" style={{ fontSize: 11, maxWidth: 320 }}>{r.reason}</div>}</td>
                  <td className="small-muted">{r.how}{r.by && <div style={{ fontSize: 11 }}>{r.by}</div>}</td>
                  <td><button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide' : 'Message'}</button></td>
                </tr>
                {open === r.id && <tr className="smp-detail"><td colSpan={8}><div className="sm-words">{r.template ? `WhatsApp template: ${r.template}\n\n` : ''}{r.subject ? `Subject: ${r.subject}\n` : ''}{r.body || '—'}</div></td></tr>}
              </Fragment>
            ))}
            {d && !rows.length && <tr><td colSpan={8} className="small-muted">No messages for these filters.</td></tr>}
            {!d && !err && <tr><td colSpan={8} className="small-muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      {d && d.total > rows.length && <div className="small-muted" style={{ marginTop: 4 }}>{`Showing ${rows.length} of ${d.total}. Choose fewer days to see the rest.`}</div>}
    </div>
  );
}

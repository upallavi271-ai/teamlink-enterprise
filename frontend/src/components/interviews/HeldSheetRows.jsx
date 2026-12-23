// Sheet rows the import could not match to one person (owner 2026-12-23): listed, highlighted, for the recruiter / BDE whose row
// it is (Admins see all). Each is put right here: the right person, a new person, or closed. Nothing shows when there are none.
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';

const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');

export default function HeldSheetRows({ onChanged }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const load = useCallback(() => api.get('/ats-io/held-rows').then((r) => setRows(r.data.rows || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const settle = async (row, action, applicationId, ask) => {
    if (ask && !window.confirm(ask)) return; // eslint-disable-line no-alert
    setBusy(row.id);
    setMsg(null);
    try {
      const r = await api.post(`/ats-io/held-rows/${row.id}/resolve`, { action, applicationId });
      setMsg({ ok: true, text: `${row.name}: ${r.data.message}.` });
      await load();
      if (onChanged) onChanged();
    } catch (e) {
      setMsg({ ok: false, text: `${row.name}: ${e.response?.data?.error || 'could not be saved. Try again.'}` });
    } finally {
      setBusy('');
    }
  };

  if (!rows.length && !msg) return null;
  return (
    <div style={{ border: '2px solid var(--amber, #d97706)', borderRadius: 10, background: 'rgba(217, 119, 6, 0.08)', padding: 12, marginBottom: 14 }}>
      <b>{`Sheet rows to correct (${rows.length})`}</b>
      <div className="small-muted" style={{ marginBottom: 6 }}>These rows of an interview sheet are not saved yet. Choose who each one is.</div>
      {msg && <div className={`notice ${msg.ok ? '' : 'red'}`} style={{ marginBottom: 8 }}><span>{msg.text}</span></div>}
      {rows.map((row) => (
        <div key={row.id} style={{ borderTop: '1px solid var(--border, #e5e7eb)', padding: '8px 0' }}>
          <div>
            <b>{row.name}</b>{` · ${row.college} · ${day(row.date)}`}{row.result ? ` · ${row.result}` : ''}{row.comments ? ` · ${row.comments}` : ''}
          </div>
          <div className="small-muted" style={{ fontSize: 12 }}>{`${row.reason} · row ${row.fileRow} of ${row.file}${row.owners.length ? ` · for ${row.owners.join(', ')}` : ''}`}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {row.near.map((n) => (
              <button key={n.applicationId} type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => settle(row, 'match', n.applicationId)}>
                {`It is ${n.name} (${n.reqCode || n.title || 'no code'}${n.interviewAt ? `, ${day(n.interviewAt)}` : ''})`}
              </button>
            ))}
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => settle(row, 'add', null, `Add "${row.name}" as a NEW person? Do this only if they are not in the ATS already.`)}>New person — add</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => settle(row, 'done', null, `Remove "${row.name}" from this list without saving the row?`)}>Not needed / done by hand</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// "NOT FOR THIS CLIENT AGAIN" on the candidate profile (founder 2026-12-09, backend utils/clientNo.js).
// Lists the clients our recruiter closed this profile for; a team lead / manager / Super Admin can lift one.
// Renders nothing when there are none.
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import { shortDate } from './rejectionUi.jsx';
import './Rejections.css';

export default function NotForClient({ candidateId }) {
  const [data, setData] = useState(null);
  const [lifting, setLifting] = useState(null); // { id, note }
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    if (!candidateId) return;
    api.get(`/rejections/not-for-client/candidate/${candidateId}`).then((r) => setData(r.data)).catch(() => setData(null));
  }, [candidateId]);
  useEffect(() => { load(); }, [load]);
  const rows = (data && data.rows) || [];
  if (!rows.length) return null;
  async function lift() {
    setBusy(true); setMsg('');
    try {
      const r = await api.post(`/rejections/not-for-client/${lifting.id}/lift`, { note: lifting.note });
      setMsg(r.data.message || 'Lifted.'); setLifting(null); load();
    } catch (err) { setMsg(err.response?.data?.error || 'Could not lift it. Please try again.'); } finally { setBusy(false); }
  }
  return (
    <div className="rjx-nfc">
      <div className="rjx-nfc-title">Not for these clients (our recruiter said so)</div>
      {rows.map((r) => (
        <div key={r.id} className={`rjx-nfc-row${r.active ? '' : ' is-lifted'}`}>
          <b>{r.clientName || 'Client'}</b>
          <span>
            {[r.byName, shortDate(r.at), r.reqCode].filter(Boolean).join(' · ')}
            {r.reason ? ` — ${r.reason}` : ''}
            {!r.active && ` · lifted by ${r.liftedByName || 'someone'} ${shortDate(r.liftedAt)}${r.liftNote ? ` (${r.liftNote})` : ''}`}
          </span>
          {r.active && data.canLift && (!lifting || lifting.id !== r.id) && (
            <button type="button" className="btn btn-sm" onClick={() => { setLifting({ id: r.id, note: '' }); setMsg(''); }}>Lift</button>
          )}
          {lifting && lifting.id === r.id && (
            <span className="rjx-nfc-lift">
              <input placeholder="Why lift it? (optional)" value={lifting.note} onChange={(e) => setLifting({ ...lifting, note: e.target.value })} />
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={lift}>{busy ? 'Lifting…' : `Show to ${r.clientName || 'client'} again`}</button>
              <button type="button" className="btn btn-sm" onClick={() => setLifting(null)}>Cancel</button>
            </span>
          )}
        </div>
      ))}
      {msg && <div className="rjx-nfc-msg">{msg}</div>}
    </div>
  );
}

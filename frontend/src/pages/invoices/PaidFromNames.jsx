import { useCallback, useEffect, useState } from 'react';
import api from '../../api';

// The names this client's money arrives under on the bank statement. Statements imported after a name is saved are
// matched to this client by it (backend: /bank/payer-names).
export default function PaidFromNames({ clientId, client, canEdit }) {
  const [names, setNames] = useState([]);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api.get('/bank/payer-names', { params: { clientId } }).then((r) => setNames(r.data.names || [])).catch(() => setNames([]));
  }, [clientId]);
  useEffect(() => { setNames([]); setText(''); setMsg(''); load(); }, [load]);
  const fail = (e) => setMsg(e.response?.data?.error || 'Could not save. Try again.');
  const add = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      await api.post('/bank/payer-names', { clientId, name: text });
      setText(''); setMsg('Saved. New bank statements with this name will be matched to this client.'); load();
    } catch (err) { fail(err); }
    setBusy(false);
  };
  const remove = async (n) => {
    if (!window.confirm(`Remove the paid-from name "${n.name}"?`)) return;
    setMsg('');
    try { await api.delete(`/bank/rules/${n.id}`); load(); } catch (err) { fail(err); }
  };
  return (
    <section className="inv-panel" aria-label="Paid from names" data-testid="paid-from-names">
      <h3 style={{ margin: '0 0 4px' }}>Paid from — {client}</h3>
      <div className="small-muted">Type the name as the bank statement shows it when this client pays.</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
        {names.map((n) => (
          <span key={n.id} style={{ border: '1px solid #cbd5e1', borderRadius: 16, padding: '4px 10px' }}>
            <b>{n.name}</b>
            {canEdit && <button type="button" aria-label={`Remove ${n.name}`} onClick={() => remove(n)} style={{ marginLeft: 6, border: 0, background: 'none', cursor: 'pointer' }}>✕</button>}
          </span>
        ))}
        {canEdit && (
          <form onSubmit={add} style={{ display: 'flex', gap: 8 }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. CHAKALI YELLESH" aria-label="Paid from name" />
            <button type="submit" className="btn" disabled={busy || !text.trim()}>Save name</button>
          </form>
        )}
      </div>
      {msg && <div className="small-muted" role="status" style={{ marginTop: 6 }}>{msg}</div>}
    </section>
  );
}

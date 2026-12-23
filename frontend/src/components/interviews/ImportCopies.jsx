// Copies made by the 22 Dec interview sheet (owner 2026-12-23). Admin only; the line goes away once they are gone.
import { useEffect, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';

const day = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '');

export default function ImportCopies({ onDone }) {
  const [present, setPresent] = useState(0);
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const count = () => api.get('/import-copies').then((r) => setPresent(r.data.present)).catch(() => setPresent(0));
  const list = () => api.get('/import-copies/list').then((r) => setData(r.data)).catch(() => setMessage('Could not load the list. Close and try again.'));
  useEffect(() => { count(); }, []);

  if (!present && !open) return null;
  const n = data ? data.ready.length : 0;
  const review = () => { setData(null); setMessage(''); setTyped(''); setOpen(true); list(); };

  async function remove() {
    setBusy(true);
    try {
      const { data: out } = await api.post('/import-copies/remove', { confirm: typed });
      setMessage(`Removed ${out.removed}. Left ${out.held.length}. Restore: Audit Logs → Recycle bin (90 days).`);
      setTyped('');
      await Promise.all([count(), list()]);
      if (onDone) onDone();
    } catch (e) {
      setMessage(e.response?.data?.error || 'Could not remove. Open again to see what is left.');
    } finally {
      setBusy(false);
    }
  }

  const rows = data ? [...data.ready, ...data.held] : [];
  return (
    <>
      <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}>
        <b>{`${present} duplicate record${present === 1 ? '' : 's'} from the 22 Dec sheet`}</b>
        <button type="button" className="btn btn-sm" onClick={review}>Review</button>
      </div>
      {open && (
        <Modal
          title="Duplicate records"
          wide
          onClose={() => setOpen(false)}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setOpen(false)}>Close</button>
              {n > 0 && (
                <>
                  <input aria-label="Type REMOVE to confirm" placeholder="Type REMOVE" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ width: 130 }} />
                  <button type="button" className="btn btn-primary" disabled={busy || typed.trim().toUpperCase() !== 'REMOVE'} onClick={remove}>
                    {busy ? 'Removing…' : `Remove ${n}`}
                  </button>
                </>
              )}
            </>
          )}
        >
          {message && <div style={{ marginBottom: 8 }}><b>{message}</b></div>}
          {data?.error && <div style={{ marginBottom: 8 }}>{data.error}</div>}
          {!data && !message && <div className="small-muted">Loading…</div>}
          <div style={{ maxHeight: '55vh', overflow: 'auto' }}>
            <table className="ak-table">
              <thead><tr><th>Remove</th><th>Keep</th><th>College</th><th>Date</th><th>Result</th><th>Note</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.why ? <span className="small-muted">{r.copy}</span> : r.copy}</td>
                    <td>{r.original}</td>
                    <td>{r.college}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{day(r.date)}</td>
                    <td>{r.result}</td>
                    <td>{r.why ? `Left: ${r.why}` : r.carries ? 'Result note moves' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </>
  );
}

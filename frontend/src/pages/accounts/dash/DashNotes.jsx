// NOTES on the Accounts Dashboard (founder 2026-12-18: a text form to type anything - date, note, paid, pending - and keep it).
// A notebook only: nothing typed here is added to any dashboard figure. Kept on the server (GET/POST/PUT/DELETE /dashboard-notes).
import { useEffect, useState } from 'react';
import api from '../../../api';
import { money2, todayIso } from '../../invoices/invFormat';

const EMPTY = () => ({ date: todayIso(), text: '', paid: '', pending: '' });
const dayName = (d) => {
  const k = String(d).slice(0, 10);
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return /^\d{4}-\d{2}-\d{2}$/.test(k) ? `${k.slice(8, 10)} ${M[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k;
};

export default function DashNotes() {
  const [notes, setNotes] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(true);

  const load = () => api.get('/dashboard-notes').then((r) => setNotes(r.data.notes || [])).catch((e) => { setNotes([]); setMsg(e.response?.status === 403 ? '' : 'The notes could not be loaded - reload the page.'); });
  useEffect(() => { load(); }, []);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      if (editId) await api.put(`/dashboard-notes/${editId}`, form); else await api.post('/dashboard-notes', form);
      setForm(EMPTY()); setEditId('');
      await load();
    } catch (err) { setMsg(err.response?.data?.error || 'Could not save - try again.'); }
    setBusy(false);
  }
  async function remove(n) {
    if (!window.confirm(`Delete this entry (${dayName(n.date)}${n.text ? `: ${n.text.slice(0, 40)}` : ''})? This cannot be undone.`)) return;
    try { await api.delete(`/dashboard-notes/${n.id}`); if (editId === n.id) { setEditId(''); setForm(EMPTY()); } await load(); } catch (err) { setMsg(err.response?.data?.error || 'Could not delete.'); }
  }
  const edit = (n) => { setEditId(n.id); setOpen(true); setForm({ date: n.date, text: n.text || '', paid: n.paid ?? '', pending: n.pending ?? '' }); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const list = notes || [];
  const paid = list.reduce((s, n) => s + (Number(n.paid) || 0), 0);
  const pending = list.reduce((s, n) => s + (Number(n.pending) || 0), 0);

  return (
    <section className="acd-sec" id="dash-notes" data-testid="acd-notes">
      <h2>Notes</h2>
      <p className="acd-q">Type anything with its date, what is paid and what is pending to pay. It is only a notebook: it is not added to the dashboard figures.</p>
      <form onSubmit={save} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '0 0 10px' }} data-testid="acd-notes-form">
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Date
          <input type="date" value={form.date} onChange={set('date')} aria-label="Date" required />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3, flex: '1 1 260px' }}>Note
          <input type="text" value={form.text} onChange={set('text')} maxLength={500} placeholder="Type anything…" aria-label="Note" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Paid ₹
          <input type="number" min="0" step="0.01" value={form.paid} onChange={set('paid')} style={{ width: 130 }} aria-label="Paid amount" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Pending to pay ₹
          <input type="number" min="0" step="0.01" value={form.pending} onChange={set('pending')} style={{ width: 130 }} aria-label="Pending to pay amount" />
        </label>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{editId ? 'Save changes' : 'Add'}</button>
        {editId && <button type="button" className="btn btn-sm" onClick={() => { setEditId(''); setForm(EMPTY()); }}>Cancel</button>}
      </form>
      {msg && <div className="error-text" style={{ margin: '0 0 8px' }}>{msg}</div>}
      {notes && list.length > 0 && (
        <button type="button" className="btn btn-sm" aria-expanded={open} style={{ marginBottom: 8 }} onClick={() => setOpen((o) => !o)}>{open ? 'Hide entries' : `Show entries (${list.length})`}</button>
      )}
      {notes && list.length === 0 && <div className="small-muted">No entries yet.</div>}
      {open && list.length > 0 && (
        <div className="tbl-wrap" style={{ maxHeight: 380, overflow: 'auto' }}>
          <table data-testid="acd-notes-table">
            <thead><tr><th>Date</th><th>Note</th><th style={{ textAlign: 'right' }}>Paid</th><th style={{ textAlign: 'right' }}>Pending to pay</th><th>Added by</th><th /></tr></thead>
            <tbody>
              {list.map((n) => (
                <tr key={n.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{dayName(n.date)}</td>
                  <td>{n.text || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{n.paid != null ? money2(n.paid) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{n.pending != null ? money2(n.pending) : '—'}</td>
                  <td className="small-muted">{n.by || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => edit(n)}>Edit</button>{' '}
                    <button type="button" className="btn btn-sm" onClick={() => remove(n)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}><b>Total of these notes</b></td><td style={{ textAlign: 'right' }}><b>{money2(paid)}</b></td><td style={{ textAlign: 'right' }}><b>{money2(pending)}</b></td><td colSpan={2} /></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

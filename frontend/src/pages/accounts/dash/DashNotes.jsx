// NOTES on the Accounts Dashboard (founder 2026-12-18: a text form to type anything - date, note, pending to pay - and keep it).
// Only what is STILL TO PAY is listed; "Paid" takes an entry off the list (it stays under "Paid entries", with Undo).
// A notebook only: nothing typed here is added to any dashboard figure. Kept on the server (/dashboard-notes).
import { useEffect, useState } from 'react';
import api from '../../../api';
import { money2, todayIso } from '../../invoices/invFormat';

const EMPTY = () => ({ date: todayIso(), text: '', pending: '' });
const monthName = (k) => { const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return /^\d{4}-\d{2}$/.test(k) ? `${M[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k; };
const dayName = (d) => {
  const k = String(d || '').slice(0, 10);
  if (!k) return '—';
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return /^\d{4}-\d{2}-\d{2}$/.test(k) ? `${k.slice(8, 10)} ${M[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k;
};

export default function DashNotes() {
  const [notes, setNotes] = useState(null);
  const [months, setMonths] = useState([]); // what was paid on Office & Expenses, month by month
  const [showMonths, setShowMonths] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [showPaid, setShowPaid] = useState(false);
  const [payFor, setPayFor] = useState(''); // the entry whose paid date is being asked
  const [payDate, setPayDate] = useState(todayIso());

  const load = () => api.get('/dashboard-notes').then((r) => { setNotes(r.data.notes || []); setMonths(r.data.paidByMonth || []); }).catch(
(e) => { setNotes([]); setMsg(e.response?.status === 403 ? '' : 'The notes could not be loaded - reload the page.'); });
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
  async function paid(n, undo) {
    setMsg('');
    try { await api.post(`/dashboard-notes/${n.id}/paid`, { undo, paidOn: undo ? undefined : payDate }); setPayFor(''); await load(); } catch (err) { setMsg(err.response?.data?.error || 'Could not save - try again.'); }
  }
  async function remove(n) {
    if (!window.confirm(`Delete this entry (${dayName(n.date)}${n.text ? `: ${n.text.slice(0, 40)}` : ''})? This cannot be undone.`)) return;
    try { await api.delete(`/dashboard-notes/${n.id}`); if (editId === n.id) { setEditId(''); setForm(EMPTY()); } await load(); } catch (err) { setMsg(err.response?.data?.error || 'Could not delete.'); }
  }
  const edit = (n) => { setEditId(n.id); setForm({ date: n.date || '', text: n.text || '', pending: n.pending ?? '' }); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const pendingList = (notes || []).filter((n) => !n.paidOn);
  const paidList = (notes || []).filter((n) => n.paidOn);
  const total = pendingList.reduce((s, n) => s + (Number(n.pending) || 0), 0);

  return (
    <section className="acd-sec" id="dash-notes" data-testid="acd-notes">
      <h2>Pending to pay</h2>
      <p className="acd-q">Type anything with its date and the amount still to pay. When it is paid, click Paid and it leaves this list. It is not added to the dashboard figures.</p>
      <form onSubmit={save} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '0 0 10px' }} data-testid="acd-notes-form">
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Date (optional)
          <input type="date" value={form.date} onChange={set('date')} aria-label="Date" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3, flex: '1 1 260px' }}>Details
          <input type="text" value={form.text} onChange={set('text')} maxLength={500} placeholder="Type anything…" aria-label="Details" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Pending to pay ₹
          <input type="number" min="0" step="0.01" value={form.pending} onChange={set('pending')} style={{ width: 150 }} aria-label="Pending to pay amount" />
        </label>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{editId ? 'Save changes' : 'Add'}</button>
        {editId && <button type="button" className="btn btn-sm" onClick={() => { setEditId(''); setForm(EMPTY()); }}>Cancel</button>}
      </form>
      {msg && <div className="error-text" style={{ margin: '0 0 8px' }}>{msg}</div>}
      {notes && pendingList.length === 0 && <div className="small-muted">Nothing pending.</div>}
      {pendingList.length > 0 && (
        <div className="tbl-wrap" style={{ maxHeight: 380, overflow: 'auto' }}>
          <table data-testid="acd-notes-table">
            <thead><tr><th>Date</th><th>Details</th><th style={{ textAlign: 'right' }}>Pending to pay</th><th>Added by</th><th /></tr></thead>
            <tbody>
              {pendingList.map((n) => (
                <tr key={n.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{dayName(n.date)}</td>
                  <td>{n.text || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{n.pending != null ? money2(n.pending) : '—'}</td>
                  <td className="small-muted">{n.by || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {payFor === n.id ? (
                      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        <input type="date" value={payDate} max={todayIso()} onChange={(e) => setPayDate(e.target.value)} aria-label="Date paid" />
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => paid(n, false)}>Save</button>
                        <button type="button" className="btn btn-sm" onClick={() => setPayFor('')}>Cancel</button>
                      </span>
                    ) : (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" title="Paid - pick the day it was paid" onClick={() => { setPayFor(n.id); setPayDate(todayIso()); }}>Paid</button>{' '}
                    <button type="button" className="btn btn-sm" onClick={() => edit(n)}>Edit</button>{' '}
                    <button type="button" className="btn btn-sm" onClick={() => remove(n)}>Delete</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}><b>Total pending to pay</b></td><td style={{ textAlign: 'right' }}><b>{money2(total)}</b></td><td colSpan={2} /></tr></tfoot>
          </table>
        </div>
      )}
      {months.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-sm" aria-expanded={showMonths} data-testid="acd-paid-months-btn" onClick={() => setShowMonths((o) => !o)}>{showMonths ? 'Hide what we paid, month by month' : 'What we paid, month by month'}</button>
          {showMonths && (
            <div className="tbl-wrap" style={{ marginTop: 8, maxHeight: 300, overflow: 'auto' }}>
              <table data-testid="acd-paid-months">
                <thead><tr><th>Month</th><th style={{ textAlign: 'right' }}>Bills paid</th><th style={{ textAlign: 'right' }}>Amount paid</th></tr></thead>
                <tbody>
                  {months.map((m) => <tr key={m.month}><td>{monthName(m.month)}</td><td style={{ textAlign: 'right' }}>{m.bills}</td><td style={{ textAlign: 'right' }}>{money2(m.amount)}</td></tr>)}
                </tbody>
                <tfoot><tr><td><b>Total</b></td><td style={{ textAlign: 'right' }}><b>{months.reduce((a, m) => a + m.bills, 0)}</b></td><td style={{ textAlign: 'right' }}><b>{money2(months.reduce((a, m) => a + m.amount, 0))}</b></td></tr></tfoot>
              </table>
            </div>
          )}
          <div className="small-muted" style={{ marginTop: 4 }}>The bills marked paid on Office &amp; Expenses, by the day they were paid (amount after GST and TDS).</div>
        </div>
      )}
      {paidList.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-sm" aria-expanded={showPaid} onClick={() => setShowPaid((o) => !o)}>{showPaid ? 'Hide paid entries' : `Paid entries (${paidList.length})`}</button>
          {showPaid && (
            <div className="tbl-wrap" style={{ marginTop: 8, maxHeight: 300, overflow: 'auto' }}>
              <table data-testid="acd-notes-paid">
                <thead><tr><th>Date</th><th>Details</th><th style={{ textAlign: 'right' }}>Amount</th><th>Paid on</th><th>How</th><th /></tr></thead>
                <tbody>
                  {paidList.map((n) => (
                    <tr key={n.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{dayName(n.date)}</td>
                      <td>{n.text || '—'}</td>
                      <td style={{ textAlign: 'right' }}>{n.pending != null ? money2(n.pending) : '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{dayName(n.paidOn)}</td>
                      <td className="small-muted">{n.paidVia ? `Paid on Office & Expenses${n.paidVia.code ? ` (${n.paidVia.code})` : ''}${n.paidVia.proof ? ' · proof attached' : ' · no proof yet'}` : `Marked paid here${n.paidBy ? ` by ${n.paidBy}` : ''}`}</td>
                      <td><button type="button" className="btn btn-sm" onClick={() => paid(n, true)}>Back to pending</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

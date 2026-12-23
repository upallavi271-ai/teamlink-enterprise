// NOTES on the Accounts Dashboard (founder 2026-12-18: a text form to type anything - date, note, pending to pay - and keep it).
// Only what is STILL TO PAY is listed; "Paid" takes an entry off the list (it stays under "Paid entries", with Undo).
// A notebook only: nothing typed here is added to any dashboard figure. Kept on the server (/dashboard-notes).
import { useEffect, useState } from 'react';
import api from '../../../api';
import { money2, todayIso } from '../../invoices/invFormat';
import { NEW_MODES } from '../../office/QuickExpenseModal.jsx';
import ScanPayQuick from '../smartpay/ScanPayQuick.jsx';
import { NEW_BILL, createBill } from '../smartpay/newBill';

const STOP = new Set(['payment', 'pay', 'the', 'and', 'for', 'bill', 'details', 'of', 'to']);
const words = (t) => String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
const NONE = 'none';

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
  const [payMode, setPayMode] = useState('Bank Transfer');
  const [payFile, setPayFile] = useState(null);
  const [bills, setBills] = useState(null); // unpaid Office & Expenses bills the entry may be
  const [billId, setBillId] = useState(NONE);
  const [payBusy, setPayBusy] = useState(false);
  const [scan, setScan] = useState(null); // the entry being paid by Scan & Pay, with the unpaid bills it may be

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
  async function openPay(n) {
    setPayFor(n.id); setPayDate(todayIso()); setPayFile(null); setBills(null); setBillId(Number(n.pending) > 0 ? NEW_BILL : NONE); setMsg('');
    try {
      const r = await api.get('/office-expenses', { params: { status: 'PENDING|APPROVED', pageSize: 100, sort: 'date', dir: 'desc' } });
      const rows = (r.data.rows || []).filter((b) => b.entryKind !== 'hand');
      setBills(rows);
      const w = words(n.text);
      const hit = rows.find((b) => Math.abs(Number(b.net) - Number(n.pending)) <= 0.51 && words(`${b.vendor} ${b.description} ${b.category}`).some((x) => w.includes(x)));
      if (hit) setBillId(hit.id);
    } catch (err) { setBills([]); }
  }
  async function openScan(n) {
    setMsg(''); setPayFor('');
    let rows = [];
    try {
      const r = await api.get('/office-expenses', { params: { status: 'PENDING|APPROVED', pageSize: 100, sort: 'date', dir: 'desc' } });
      rows = (r.data.rows || []).filter((b) => b.entryKind !== 'hand');
    } catch { /* no expense access: the proof stays on the entry */ }
    const w = words(n.text);
    const hit = rows.find((b) => Math.abs(Number(b.net) - Number(n.pending)) <= 0.51 && words(`${b.vendor} ${b.description} ${b.category}`).some((x) => w.includes(x)));
    setScan({ n, rows, hit: hit ? hit.id : '' });
  }
  async function viewProof(n) {
    try {
      const r = await api.get(`/dashboard-notes/${n.id}/proof/file`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a'); a.href = url; a.download = n.proof.name || 'proof'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch { setMsg('The proof could not be opened.'); }
  }
  async function paid(n, undo) {
    setMsg('');
    if (undo) {
      try { await api.post(`/dashboard-notes/${n.id}/paid`, { undo: true }); await load(); } catch (err) { setMsg(err.response?.data?.error || 'Could not save - try again.'); }
      return;
    }
    if (payBusy) return;
    setPayBusy(true);
    let done = '';
    try {
      let bill = billId;
      if (bill === NEW_BILL) { // not an expense yet: it is added now, and a retry uses the same one
        bill = await createBill({ text: n.text, amount: n.pending, date: payDate, dueDate: n.date, mode: payMode });
        setBills((l) => [...(l || []), { id: bill, expenseCode: 'New bill', vendor: n.text, net: n.pending }]); setBillId(bill);
      }
      if (bill !== NONE) { // Office & Expenses first (proof, then Paid): if it fails the entry stays pending
        if (payFile) { const fd = new FormData(); fd.append('file', payFile); await api.post(`/office-expenses/${bill}/proof?keepStatus=1`, fd); }
        await api.patch(`/office-expenses/${bill}/status`, { action: 'mark_paid', paymentDate: payDate, paymentMode: payMode });
        done = ' Marked paid on Office & Expenses too.';
      } else if (payFile) { const fd = new FormData(); fd.append('file', payFile); await api.post(`/dashboard-notes/${n.id}/proof`, fd); }
      await api.post(`/dashboard-notes/${n.id}/paid`, { paidOn: payDate });
      setPayFor(''); await load();
      if (done) setMsg(done.trim());
    } catch (err) { setMsg(err.response?.data?.error || 'Could not save - try again.'); }
    setPayBusy(false);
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
      {scan && (
        <ScanPayQuick heading={scan.n.text || 'Pending to pay'} amount={scan.n.pending} note={scan.n} bills={scan.rows} pickBill={scan.hit}
          onClose={() => setScan(null)} onDone={async (m) => { setScan(null); await load(); setMsg(m); }} />
      )}
      <p className="acd-q">Type anything with its date and the amount still to pay. When it is paid, click Paid and it leaves this list. A paid entry is also saved in Office & Expenses, with its proof.</p>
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
      {msg && <div className={msg.startsWith('Marked paid') ? 'small-muted' : 'error-text'} style={{ margin: '0 0 8px' }}>{msg}</div>}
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
                      <div style={{ display: 'grid', gap: 6, minWidth: 260, whiteSpace: 'normal' }} data-testid="acd-pay-form">
                        <label className="small-muted">Date paid <input type="date" value={payDate} max={todayIso()} onChange={(e) => setPayDate(e.target.value)} aria-label="Date paid" /></label>
                        <label className="small-muted">Paid by <select value={payMode} onChange={(e) => setPayMode(e.target.value)}>{NEW_MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
                        <label className="small-muted">Office & Expenses bill
                          <select value={billId} onChange={(e) => setBillId(e.target.value)} aria-label="Office & Expenses bill" disabled={bills === null}>
                            {Number(n.pending) > 0 && <option value={NEW_BILL}>{bills === null ? 'Loading…' : 'Add it to Office & Expenses (new bill)'}</option>}
                            <option value={NONE}>Do not add to Office & Expenses</option>
                            {(bills || []).map((b) => <option key={b.id} value={b.id}>{b.expenseCode} · {b.vendor || b.category} · {money2(b.net)}</option>)}
                          </select>
                        </label>
                        <label className="small-muted">Proof (PDF / JPG / PNG, up to 5 MB)
                          <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" 
                            onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f && f.size > 5 * 1024 * 1024) { setMsg(`${f.name} is larger than 5 MB.`); e.target.value = ''; setPayFile(null); } else setPayFile(f || null); }} />
                        </label>
                        {billId !== NONE && !payFile && <span className="small-muted">No proof chosen - the bill will show "proof missing" until one is added.</span>}
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-primary" disabled={payBusy} onClick={() => paid(n, false)}>{payBusy ? 'Saving…' : 'Save'}</button>
                          <button type="button" className="btn btn-sm" disabled={payBusy} onClick={() => setPayFor('')}>Cancel</button>
                        </span>
                      </div>
                    ) : (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" title="Paid - pick the day it was paid" onClick={() => openPay(n)}>Paid</button>{' '}
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => openScan(n)}>📲 Scan &amp; Pay</button>{' '}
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
                      <td className="small-muted">{n.paidVia ? `Paid on Office & Expenses${n.paidVia.code ? ` (${n.paidVia.code})` : ''}${n.paidVia.proof ? ' · proof attached' : ' · no proof yet'}` : `Marked paid here${n.proof ? ' with proof' : ''}${n.paidBy ? ` by ${n.paidBy}` : ''}`}</td>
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

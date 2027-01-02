// EXPENSE PAYMENTS by date (founder 2026-12-22): Upcoming, Pending & Overdue, Completed - the Office & Expenses bills themselves.
// Mark as Paid records today's date by itself; a smaller amount is a part payment and the balance stays in the list.
import { useEffect, useState } from 'react';
import api from '../../../api';
import { money2 } from '../../invoices/invFormat';
import { NEW_MODES } from '../../office/QuickExpenseModal.jsx';

const fmt = (d) => {
  if (!d) return '—';
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.slice(8, 10)} ${M[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
};
const TABS = [['upcoming', 'Upcoming'], ['due', 'Pending & Overdue'], ['completed', 'Completed']];
const SHOW = [['', 'All'], ['Pending', 'Pending'], ['overdue', 'Overdue'], ['part', 'Partially Paid'], ['Paid', 'Paid on time'], ['Paid Late', 'Paid Late']];
const tone = (s) => (s === 'Overdue' || s === 'Paid Late' ? 'priority-high' : s === 'Paid' ? 'priority-low' : 'priority-medium');
const NO = { show: '', pFrom: '', pTo: '', aFrom: '', aTo: '' };

export default function ExpenseDue() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('due');
  const [f, setF] = useState(NO);
  const [limit, setLimit] = useState(15);
  const [pay, setPay] = useState(null); // { id, amount, mode, reference, file }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = () => api.get('/expense-payments').then((r) => setData(r.data)).catch((e) => { setData({ rows: [] }); setMsg(e.response?.status === 403 ? '' : 'The payments could not be loaded - reload the page.'); });
  useEffect(() => { load(); }, []);
  if (!data) return null;

  const set = (k) => (e) => { const v = e.target.value; setF((x) => ({ ...x, [k]: v })); setLimit(15); if (k === 'show' && v) setTab(['Paid', 'Paid Late'].includes(v) ? 'completed' : 'due'); };
  const match = (x) => (!f.show || (f.show === 'overdue' ? x.overdue : f.show === 'part' ? x.partPaid > 0 : x.status === f.show))
    && (!f.pFrom || (x.planned && x.planned >= f.pFrom)) && (!f.pTo || (x.planned && x.planned <= f.pTo))
    && (!f.aFrom || (x.actual && x.actual >= f.aFrom)) && (!f.aTo || (x.actual && x.actual <= f.aTo));
  const found = data.rows.filter(match);
  const of = (k) => found.filter((x) => x.section === k);
  const list = of(tab).sort((a, b) => (tab === 'completed' ? String(b.actual || '').localeCompare(String(a.actual || '')) : String(a.planned || '').localeCompare(String(b.planned || ''))));
  const sum = list.reduce((s, x) => s + (tab === 'completed' ? x.paidAmount : x.balance), 0);
  const soon = data.rows.filter((x) => x.section !== 'completed' && x.days != null && x.days >= 0 && x.days <= 3);
  const late = data.rows.filter((x) => x.overdue);
  const total = (l) => money2(l.reduce((s, x) => s + x.balance, 0));

  async function markPaid(x) {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      if (pay.file) { const fd = new FormData(); fd.append('file', pay.file); await api.post(`/office-expenses/${x.id}/proof?keepStatus=1`, fd); }
      const r = await api.post(`/expense-payments/${x.id}/pay`, { amount: pay.amount, mode: pay.mode, reference: pay.reference });
      setPay(null); await load();
      setMsg(r.data.full ? 'Saved: marked Paid today.' : `Saved: part payment, ${money2(r.data.balance)} still to pay.`);
    } catch (e) { setMsg(e.response?.data?.error || 'Could not save - try again.'); }
    setBusy(false);
  }
  async function changeDate(x, date) {
    if (!date) return;
    try { await api.post(`/expense-payments/${x.id}/planned-date`, { date }); await load(); } catch (e) { setMsg(e.response?.data?.error || 'The date could not be changed.'); }
  }

  return (
    <section className="acd-sec" id="dash-expense-due" data-testid="acd-expense-due">
      <h2>Expense payments</h2>
      <p className="small-muted">The Office &amp; Expenses bills by their payment date. A reminder goes out 3 days before, 2 days before, 1 day before, on the day, and daily after it until paid.</p>
      {(soon.length > 0 || late.length > 0) && (
        <div className="notice amber" style={{ marginBottom: 8 }}><span>
          {soon.length > 0 && <><b>{soon.length}</b> due today or in the next 3 days ({total(soon)}). </>}
          {late.length > 0 && <><b>{late.length}</b> overdue ({total(late)}).</>}
        </span></div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {TABS.map(([k, label]) => <button key={k} type="button" className={`btn btn-sm${tab === k ? ' btn-primary' : ''}`} onClick={() => { setTab(k); setLimit(15); setPay(null); }}>{label} ({of(k).length})</button>)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', marginBottom: 8 }}>
        <label className="small-muted">Show<br /><select value={f.show} onChange={set('show')}>{SHOW.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="small-muted">Payment date from<br /><input type="date" value={f.pFrom} onChange={set('pFrom')} /></label>
        <label className="small-muted">to<br /><input type="date" value={f.pTo} onChange={set('pTo')} /></label>
        <label className="small-muted">Actual date from<br /><input type="date" value={f.aFrom} onChange={set('aFrom')} /></label>
        <label className="small-muted">to<br /><input type="date" value={f.aTo} onChange={set('aTo')} /></label>
        {Object.values(f).some(Boolean) && <button type="button" className="btn btn-sm" onClick={() => setF(NO)}>Clear</button>}
      </div>
      {msg && <div className={msg.startsWith('Saved') ? 'small-muted' : 'error-text'} style={{ margin: '0 0 8px' }}>{msg}</div>}
      {!list.length ? <div className="small-muted">Nothing here.</div> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Payment date</th><th>Expense</th><th style={{ textAlign: 'right' }}>Amount</th>{tab === 'completed' ? <><th>Actual payment date</th><th>Method / reference</th></> : <th style={{ textAlign: 'right' }}>Balance</th>}<th>Status</th><th /></tr></thead>
            <tbody>
              {list.slice(0, limit).map((x) => (
                <tr key={x.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{tab === 'completed' ? fmt(x.planned) : <input type="date" defaultValue={x.planned || ''} aria-label="Payment date" onBlur={(e) => { if (e.target.value !== (x.planned || '')) changeDate(x, e.target.value); }} />}</td>
                  <td>{x.name}<div className="small-muted">{x.code}{x.detail && x.detail !== x.name ? ` · ${x.detail.slice(0, 60)}` : ''}</div></td>
                  <td style={{ textAlign: 'right' }}>{money2(x.amount)}{x.partPaid > 0 && <div className="small-muted">paid {money2(x.partPaid)}</div>}</td>
                  {tab === 'completed'
                    ? <><td style={{ whiteSpace: 'nowrap' }}>{x.actual ? fmt(x.actual) : 'not recorded'}</td><td>{x.mode || '—'}{x.reference && <div className="small-muted">{x.reference}</div>}</td></>
                    : <td style={{ textAlign: 'right' }}><b>{money2(x.balance)}</b></td>}
                  <td><span className={`status ${tone(x.status)}`}>{x.status}</span>{x.overdue && x.status !== 'Overdue' && <div className="small-muted">overdue</div>}</td>
                  <td>
                    {tab !== 'completed' && (pay && pay.id === x.id ? (
                      <div style={{ display: 'grid', gap: 6, minWidth: 230 }}>
                        <label className="small-muted">Amount paid <input type="number" min="1" step="0.01" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
                        <label className="small-muted">Method <select value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>{NEW_MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
                        <label className="small-muted">Reference / Transaction ID <input value={pay.reference} maxLength={80} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></label>
                        <label className="small-muted">Proof (optional) <input type="file" accept=".doc,.docx,.pdf,.png,.jpg,.jpeg" onChange={(e) => setPay({ ...pay, file: (e.target.files && e.target.files[0]) || null })} /></label>
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !(Number(pay.amount) > 0)} onClick={() => markPaid(x)}>{busy ? 'Saving…' : 'Save'}</button>
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setPay(null)}>Cancel</button>
                        </span>
                      </div>
                    ) : <button type="button" className="btn btn-sm btn-primary" onClick={() => { setMsg(''); setPay({ id: x.id, amount: String(x.balance), mode: 'Bank Transfer', reference: '', file: null }); }}>Mark as Paid</button>)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}><b>Total ({list.length})</b></td><td style={{ textAlign: 'right' }} colSpan={tab === 'completed' ? 1 : 2}><b>{money2(sum)}</b></td><td colSpan={tab === 'completed' ? 4 : 2} /></tr></tfoot>
          </table>
        </div>
      )}
      {list.length > limit && <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setLimit((n) => n + 50)}>Show more ({list.length - limit})</button>}
    </section>
  );
}

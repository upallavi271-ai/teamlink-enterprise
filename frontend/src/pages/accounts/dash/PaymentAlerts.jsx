// PAYMENTS TO MAKE, above the filters and as a popup (founder 2027-01-02: "what I give a payment date, show from 3 days before").
// From the Pending-to-pay entries and the Office & Expenses bills that have a payment date. They stay until paid.
import { useEffect, useState } from 'react';
import api from '../../../api';
import Modal from '../../../components/Modal.jsx';
import { money2, todayIso } from '../../invoices/invFormat';
import MonthlyList from './MonthlyList.jsx';

const DAYS_BEFORE = 3;
const SEEN = 'payAlerts.closed'; // the popup is closed for the rest of the day in this window
const gap = (date) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${todayIso()}T00:00:00Z`)) / 86400000);
const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const when = (n) => (n < 0 ? `${-n} day${n < -1 ? 's' : ''} late` : n === 0 ? 'Pay today' : `in ${n} day${n > 1 ? 's' : ''}`);
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && w !== 'payment');

export function dueList(notes, bills) {
  const fromNotes = notes.filter((n) => !n.paidOn && n.date && Number(n.pending) > 0)
    .map((n) => ({ key: `n${n.id}`, date: String(n.date).slice(0, 10), name: n.text || 'Pending to pay', amount: Number(n.pending) }));
  // the same payment written both as a note and as a bill is shown once
  const twice = (b) => fromNotes.some((n) => Math.abs(n.amount - b.balance) < 0.51 && words(b.name + ' ' + b.detail).some((w) => words(n.name).includes(w)));
  const fromBills = bills.filter((b) => b.dated && b.section !== 'completed' && b.balance > 0 && !twice(b))
    .map((b) => ({ key: `b${b.id}`, date: b.planned, name: b.name, amount: b.balance }));
  return [...fromNotes, ...fromBills].map((x) => ({ ...x, days: gap(x.date) })).filter((x) => x.days <= DAYS_BEFORE).sort((a, b) => a.date.localeCompare(b.date));
}

const readSeen = () => { try { return sessionStorage.getItem(SEEN) === todayIso(); } catch { return false; } };

export default function PaymentAlerts() {
  const [list, setList] = useState([]);
  const [closed, setClosed] = useState(readSeen);
  const [monthly, setMonthly] = useState(null); // rent, salaries, PF...: routes/monthlyPayments.js
  const [typed, setTyped] = useState({}); // amounts being typed, by "id:month"
  const [manage, setManage] = useState(false);
  const [err, setErr] = useState('');
  const send = async (call) => {
    setErr('');
    try { setMonthly((await call()).data); return true; } catch (e) { setErr(e.response?.data?.error || 'Could not save - try again.'); return false; }
  };
  const saveAmount = async (x) => {
    const k = `${x.id}:${x.month}`;
    if (typed[k] === undefined || Number(typed[k] || 0) === x.amount) return;
    if (await send(() => api.put(`/monthly-payments/${x.id}/${x.month}`, { amount: typed[k] }))) setTyped((t) => { const n = { ...t }; delete n[k]; return n; });
  };
  const amountBox = (x) => (
    <input type="number" min="0" step="0.01" placeholder="Amount" aria-label={`Amount for ${x.name}`} style={{ width: 120, textAlign: 'right' }}
      value={typed[`${x.id}:${x.month}`] ?? (x.amount || '')} onChange={(e) => setTyped({ ...typed, [`${x.id}:${x.month}`]: e.target.value })}
      onBlur={() => saveAmount(x)} onKeyDown={(e) => { if (e.key === 'Enter') saveAmount(x); }} />
  );
  const paid = (x) => {
    const k = `${x.id}:${x.month}`;
    send(() => api.put(`/monthly-payments/${x.id}/${x.month}`, { paid: true, ...(typed[k] !== undefined ? { amount: typed[k] } : {}) }));
  };

  useEffect(() => {
    let live = true;
    const loadMonthly = () => api.get('/monthly-payments').then((r) => { if (live) setMonthly(r.data); }).catch(() => {});
    const load = () => { loadMonthly(); return Promise.all([
      api.get('/dashboard-notes').then((r) => r.data.notes || []).catch(() => null),
      api.get('/expense-payments').then((r) => r.data.rows || []).catch(() => null),
    ]).then(([notes, bills]) => { if (live && (notes || bills)) setList(dueList(notes || [], bills || [])); }); };
    load();
    const timer = setInterval(load, 60000); // a payment marked Paid leaves the box
    return () => { live = false; clearInterval(timer); };
  }, []);

  const all = [...list, ...(monthly?.due || []).map((x) => ({ ...x, key: `m${x.id}:${x.month}`, days: gap(x.date), every: true }))].sort((a, b) => a.date.localeCompare(b.date));
  if (!all.length && !monthly) return null;
  const total = all.reduce((s, x) => s + x.amount, 0);
  const close = () => { try { sessionStorage.setItem(SEEN, todayIso()); } catch { /* private window */ } setClosed(true); };
  const rows = (
    <div style={{ maxHeight: 260, overflow: 'auto' }}>
      {all.map((x) => (
        <div key={x.key} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '5px 0', borderTop: '1px solid var(--line, #e5e7eb)' }}>
          <span style={{ width: 90 }}>{dmy(x.date)}</span>
          <span style={{ flex: '1 1 160px' }}>{x.name}</span>
          <span className={x.days <= 0 ? 'priority-high' : 'priority-medium'}>{when(x.days)}</span>
          {x.every
            ? <>{amountBox(x)}<button type="button" className="btn btn-sm" onClick={() => paid(x)}>Paid</button></>
            : <b style={{ width: 120, textAlign: 'right' }}>{money2(x.amount)}</b>}
        </div>
      ))}
    </div>
  );
  return (
    <>
      <div className="notice amber" style={{ display: 'block', marginBottom: 12 }} data-testid="payment-alerts">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700, marginBottom: 4 }}><span>Payments to make ({all.length})</span><span>{money2(total)}</span></div>
        {all.length ? rows : <div>Nothing is due in the next 3 days.</div>}
        {err && <div className="error-text">{err}</div>}
        {monthly && <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} aria-expanded={manage} onClick={() => setManage(!manage)}>{manage ? 'Hide' : 'Show'} monthly payments ({monthly.items.length})</button>}
        {manage && monthly && <MonthlyList items={monthly.items} amountBox={amountBox} send={send} />}
      </div>
      {!closed && all.length > 0 && (
        <Modal title={`Payments to make (${all.length}) · ${money2(total)}`} onClose={close} footer={<button type="button" className="btn btn-primary" onClick={close}>OK</button>}>
          {rows}
        </Modal>
      )}
    </>
  );
}

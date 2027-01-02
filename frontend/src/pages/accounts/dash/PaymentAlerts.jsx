// PAYMENTS TO MAKE, above the filters and as a popup (founder 2027-01-02: "what I give a payment date, show from 3 days before").
// From the Pending-to-pay entries and the Office & Expenses bills that have a payment date. They stay until paid.
import { useEffect, useState } from 'react';
import api from '../../../api';
import Modal from '../../../components/Modal.jsx';
import { money2, todayIso } from '../../invoices/invFormat';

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

  useEffect(() => {
    let live = true;
    const load = () => Promise.all([
      api.get('/dashboard-notes').then((r) => r.data.notes || []).catch(() => null),
      api.get('/expense-payments').then((r) => r.data.rows || []).catch(() => null),
    ]).then(([notes, bills]) => { if (live && (notes || bills)) setList(dueList(notes || [], bills || [])); });
    load();
    const timer = setInterval(load, 60000); // a payment marked Paid leaves the box
    return () => { live = false; clearInterval(timer); };
  }, []);

  if (!list.length) return null;
  const total = list.reduce((s, x) => s + x.amount, 0);
  const close = () => { try { sessionStorage.setItem(SEEN, todayIso()); } catch { /* private window */ } setClosed(true); };
  const rows = (
    <div style={{ maxHeight: 260, overflow: 'auto' }}>
      {list.map((x) => (
        <div key={x.key} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '5px 0', borderTop: '1px solid var(--line, #e5e7eb)' }}>
          <span style={{ width: 90 }}>{dmy(x.date)}</span>
          <span style={{ flex: '1 1 160px' }}>{x.name}</span>
          <span className={x.days <= 0 ? 'priority-high' : 'priority-medium'}>{when(x.days)}</span>
          <b style={{ width: 120, textAlign: 'right' }}>{money2(x.amount)}</b>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <div className="notice amber" style={{ display: 'block', marginBottom: 12 }} data-testid="payment-alerts">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700, marginBottom: 4 }}><span>Payments to make ({list.length})</span><span>{money2(total)}</span></div>
        {rows}
      </div>
      {!closed && (
        <Modal title={`Payments to make (${list.length}) · ${money2(total)}`} onClose={close} footer={<button type="button" className="btn btn-primary" onClick={close}>OK</button>}>
          {rows}
        </Modal>
      )}
    </>
  );
}

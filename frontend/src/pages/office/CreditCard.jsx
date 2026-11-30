// THE CREDIT CARD WINDOW (founder 2026-11-30). Two lists for the page period: what was spent ON the card (expenses,
// payment mode Credit Card - these count) and what was paid TO the card (bill payments - listed here only, never counted
// as an expense). Figures from GET /office-expenses/credit-card.
import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { money2, fmtD } from './officeUtil';
import MetaSpend from './MetaSpend.jsx';

function Rows({ rows, empty, canManage, onEdit }) {
  if (!rows.length) return <p className="small-muted">{empty}</p>;
  return (
    <div className="tbl-wrap" style={{ maxHeight: 300 }}>
      <table>
        <thead><tr><th>Date</th><th>Expense</th><th>Category</th><th>Details</th><th className="num">Amount</th>{canManage && <th />}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtD(r.expenseDate)}</td>
              <td>{r.expenseCode || '—'}</td>
              <td>{r.category}</td>
              <td style={{ whiteSpace: 'normal' }}>{[r.vendor, r.description].filter(Boolean).join(' · ').slice(0, 120) || '—'}</td>
              <td className="num">{money2(r.amount)}</td>
              {canManage && <td><button type="button" className="btn btn-sm" onClick={() => onEdit(r)}>Edit</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CreditCard({ period, reloadKey, canManage, onAdd, onEdit, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [own, setOwn] = useState(0); // reload after Meta charges are added
  useEffect(() => {
    let live = true;
    api.get('/office-expenses/credit-card', { params: { period } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(e.response?.data?.error || 'The credit card figures could not be loaded.'); });
    return () => { live = false; };
  }, [period, reloadKey, own]);
  return (
    <Modal title="Credit Card" note={data ? data.period : null} size="xwide" onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {canManage && <button type="button" className="btn btn-primary" onClick={onAdd}>+ Add card expense</button>}
        </>
      )}>
      {error && <div className="notice red"><span>{error}</span></div>}
      {!data && !error && <p className="small-muted">Loading…</p>}
      {data && (
        <>
          <div className="statbar">
            <div className="stat"><div className="small-muted">Spent on the card (counted as expense)</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money2(data.spendTotal)}</div><div className="small-muted">{data.spends.length} expense(s)</div></div>
            <div className="stat"><div className="small-muted">Paid to the card (not counted)</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money2(data.paymentTotal)}</div><div className="small-muted">{data.payments.length} payment(s)</div></div>
          </div>
          <MetaSpend onAdded={() => { setOwn((n) => n + 1); onChanged?.(); }} />
          <h4 style={{ margin: '14px 0 6px' }}>Expenses made on the card</h4>
          <Rows rows={data.spends} empty="No card expense in this period yet. Press “+ Add card expense” and enter what was bought on the card." canManage={canManage} onEdit={onEdit} />
          <h4 style={{ margin: '16px 0 6px' }}>Card bill payments</h4>
          <Rows rows={data.payments} empty="No card bill payment in this period." canManage={canManage} onEdit={onEdit} />
        </>
      )}
    </Modal>
  );
}

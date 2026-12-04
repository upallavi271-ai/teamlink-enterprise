// WHAT IS BEHIND A CARD (founder 2026-11-30: "click a card -> candidate name, client, date of joining, everything").
// The Invoices page's cards open this window over the SAME rows the card added up (the filters apply). "Input credit"
// lists our own bills that carry GST, from Office. Read only.
import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { money2, fmtD } from './invFormat';
import { isDroppedRow } from './clientInvoice';

const n = (v) => Number(v) || 0;
const sum = (l, f) => l.reduce((s, r) => s + n(f(r)), 0);
const gstGot = (r) => (n(r.receivable) > 0 ? n(r.gst) * Math.min(1, n(r.received) / n(r.receivable)) : 0);

export const CARDS = {
  candidates: { title: 'Candidates', pick: (l) => l.filter((r) => !isDroppedRow(r)) },
  clients: { title: 'Clients', pick: (l) => l, byClient: true },
  total: { title: 'Total amount (after GST)', pick: (l) => l },
  received: { title: 'Amount received', pick: (l) => l.filter((r) => n(r.received) !== 0) },
  pending: { title: 'Pending amount', pick: (l) => l.filter((r) => Math.abs(n(r.pending)) > 0.5) },
  overdue: { title: 'Overdue invoices', pick: (l) => l.filter((r) => n(r.pending) > 0.5 && n(r.daysOverdue) > 0) },
  taxable: { title: 'Taxable value (before GST)', pick: (l) => l },
  gst: { title: 'GST charged', pick: (l) => l.filter((r) => n(r.gst) > 0) },
  gstPaid: { title: 'GST clients paid us', pick: (l) => l.filter((r) => gstGot(r) > 0.005), gstCol: true },
  payable: { title: 'We pay Government: GST on these invoices', pick: (l) => l.filter((r) => n(r.gst) > 0) },
  credit: { title: 'Input credit: our bills that carry GST', bills: true },
};

export default function CardList({ card, rows, period, onClose }) {
  const c = CARDS[card];
  const [q, setQ] = useState('');
  const [bills, setBills] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!c.bills) return;
    const dated = period && period.from && period.to;
    api.get('/office-expenses/ledger', { params: { gst: 'with', pageSize: 500, ...(dated ? { from: period.from, to: period.to } : {}) } })
      .then((r) => setBills(r.data.rows || []))
      .catch((e) => setError(e.response?.data?.error || 'The bills could not be loaded.'));
  }, [card]); // eslint-disable-line react-hooks/exhaustive-deps

  const term = q.trim().toLowerCase();
  const has = (...x) => !term || x.join(' ').toLowerCase().includes(term);
  const live = rows.filter((r) => r.status !== 'Cancelled');
  const list = c.bills ? [] : c.pick(live).filter((r) => has(r.candidateName, r.client, r.invoiceNumber, r.role, r.recruiter))
    .sort((a, b) => String(a.client).localeCompare(String(b.client)) || String(a.joiningDate || '').localeCompare(String(b.joiningDate || '')));
  const clients = c.byClient ? [...list.reduce((m, r) => {
    const x = m.get(r.clientId || r.client) || { name: r.client, rows: [] };
    x.rows.push(r); m.set(r.clientId || r.client, x); return m;
  }, new Map()).values()] : [];
  const shownBills = (bills || []).filter((b) => has(b.expenseCode, b.vendor, b.category, b.description));

  return (
    <Modal title={c.title} note={c.bills ? `${shownBills.length} bill(s)` : `${list.length} candidate line(s)`} size="xwide" onClose={onClose}
      footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={c.bills ? 'Search bill, vendor, category…' : 'Search candidate, client, invoice no…'} aria-label="Search this list" style={{ width: '100%', maxWidth: 360, marginBottom: 10, padding: '7px 10px' }} />
      {error && <div className="notice red"><span>{error}</span></div>}
      {c.bills ? (
        <div className="tbl-wrap" style={{ maxHeight: 520 }}>
          <table>
            <thead><tr><th>Date</th><th>Bill</th><th>Vendor</th><th>Category</th><th className="num">Before GST</th><th className="num">GST</th><th>Claimable?</th></tr></thead>
            <tbody>
              {!bills && !error && <tr><td colSpan="7">Loading…</td></tr>}
              {shownBills.map((b) => <tr key={b.id}><td>{fmtD(b.expenseDate)}</td><td>{b.expenseCode || '—'}</td><td>{b.vendor || '—'}</td><td>{b.category}</td><td className="num">{money2(b.base)}</td><td className="num">{money2(b.gst)}</td><td>{b.gstinOnFile ? 'Yes' : 'No: vendor GSTIN missing'}</td></tr>)}
            </tbody>
            {shownBills.length > 0 && <tfoot><tr><td colSpan="4">TOTAL</td><td className="num">{money2(sum(shownBills, (b) => b.base))}</td><td className="num">{money2(sum(shownBills, (b) => b.gst))}</td><td className="small-muted">claimable {money2(sum(shownBills.filter((b) => b.gstinOnFile), (b) => b.gst))}</td></tr></tfoot>}
          </table>
        </div>
      ) : c.byClient ? (
        <div className="tbl-wrap" style={{ maxHeight: 520 }}>
          <table>
            <thead><tr><th>Client</th><th>Candidates (date of joining)</th><th className="num">Total</th><th className="num">Received</th><th className="num">Pending</th></tr></thead>
            <tbody>{clients.map((x) => (
              <tr key={x.name}>
                <td><b>{x.name}</b><div className="small-muted">{x.rows.length} line(s)</div></td>
                <td style={{ whiteSpace: 'normal' }}>{x.rows.map((r) => <div key={r.id}>{r.candidateName || '—'} <span className="small-muted">({r.joiningDate ? fmtD(r.joiningDate) : 'no date'})</span></div>)}</td>
                <td className="num">{money2(sum(x.rows, (r) => r.invoiceValue))}</td><td className="num">{money2(sum(x.rows, (r) => r.received))}</td><td className="num">{money2(sum(x.rows, (r) => r.pending))}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="tbl-wrap" style={{ maxHeight: 520 }}>
          <table>
            <thead><tr><th>Candidate</th><th>Client</th><th>Date of joining</th><th>Invoice</th><th className="num">Before GST</th><th className="num">GST</th><th className="num">TDS</th><th className="num">Total</th><th className="num">Received</th>{c.gstCol && <th className="num">GST received</th>}<th className="num">Pending</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.candidateName || '—'}</b>{r.role && <div className="small-muted">{r.role}</div>}</td>
                  <td style={{ whiteSpace: 'normal' }}>{r.client}</td>
                  <td>{r.joiningDate ? fmtD(r.joiningDate) : '—'}</td>
                  <td><a href={`/invoices/${r.id}`} target="_blank" rel="noreferrer">{r.invoiceNumber || 'Open'}</a><div className="small-muted">{r.invoiceDate ? fmtD(r.invoiceDate) : ''}</div></td>
                  <td className="num">{money2(r.billing)}</td><td className="num">{money2(r.gst)}</td><td className="num">{money2(r.tds)}</td><td className="num">{money2(r.invoiceValue)}</td><td className="num">{money2(r.received)}</td>
                  {c.gstCol && <td className="num">{money2(gstGot(r))}</td>}
                  <td className="num">{money2(r.pending)}</td><td>{r.status}{n(r.daysOverdue) > 0 && n(r.pending) > 0.5 ? ` · ${r.daysOverdue} days late` : ''}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan="12" className="empty-mini">Nothing to show.</td></tr>}
            </tbody>
            {list.length > 0 && (
              <tfoot><tr><td colSpan="4">TOTAL · {new Set(list.filter((r) => !isDroppedRow(r)).map((r) => r.candidateId).filter(Boolean)).size} candidate(s)</td><td className="num">{money2(sum(list, (r) => r.billing))}</td><td className="num">{money2(sum(list, (r) => r.gst))}</td><td className="num">{money2(sum(list, (r) => r.tds))}</td><td className="num">{money2(sum(list, (r) => r.invoiceValue))}</td><td className="num">{money2(sum(list, (r) => r.received))}</td>{c.gstCol && <td className="num">{money2(sum(list, gstGot))}</td>}<td className="num">{money2(sum(list, (r) => r.pending))}</td><td /></tr></tfoot>
            )}
          </table>
        </div>
      )}
    </Modal>
  );
}

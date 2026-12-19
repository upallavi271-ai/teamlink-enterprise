// Smart Scan & Pay -> a list of payments with filters, paging and Excel / CSV / PDF export. Used by every section except "Scan & Pay".
import { useCallback, useEffect, useState } from 'react';
import api from '../../../api';
import { Panel, PanelHead, EmptyMini } from '../../../components/proto.jsx';
import { downloadFile } from '../../../components/payroll/payrollUi';
import { inr, errMsg, STATUS_TONE } from './smartPayUi';
import { openReceipt } from './PaymentModal.jsx';

const PAGE = 25;

// fixed: filters this section always applies (method / status bucket / receipt). show: which filter boxes it offers.
export default function PaymentList({ title, fixed = {}, show = ['q', 'dates', 'method', 'status', 'category'], meta, refreshKey, onOpen, note, headExtra, emptyText = 'No payments yet.' }) {
  const [flt, setFlt] = useState({ q: '', from: '', to: '', method: '', status: '', category: '' });
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const params = useCallback(() => {
    const p = { ...fixed };
    Object.entries(flt).forEach(([k, v]) => { if (v && !(k in fixed)) p[k] = v; });
    return p;
  }, [flt, fixed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setData(null); setErr('');
    const t = setTimeout(() => {
      api.get('/smart-pay', { params: { ...params(), limit: PAGE, offset: page * PAGE } })
        .then((r) => { if (live) setData(r.data); })
        .catch((e) => { if (live) setErr(errMsg(e, 'Could not load the payments.')); });
    }, flt.q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [flt, page, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => { setPage(0); setFlt((x) => ({ ...x, [k]: v })); };
  const qs = () => new URLSearchParams(params()).toString();
  async function exp(fmt) {
    setBusy(true); setErr('');
    try { await downloadFile(`/smart-pay/export.${fmt}?${qs()}`, `smart-pay-payments.${fmt}`); } catch (e) { setErr(errMsg(e, 'The export failed.')); } finally { setBusy(false); }
  }
  const rows = data?.rows || [];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <Panel>
      <PanelHead title={title}>
        {headExtra}
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => exp('xlsx')}>Excel</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => exp('pdf')}>PDF</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => exp('csv')}>CSV</button>
      </PanelHead>
      {note}
      <div className="sp-filters">
        {show.includes('q') && <label className="field" style={{ flex: 1, minWidth: 180 }}><span>Receiver / UPI ID / reference</span><input value={flt.q} onChange={(e) => set('q', e.target.value)} placeholder="Search…" /></label>}
        {show.includes('dates') && <>
          <label className="field"><span>From</span><input type="date" value={flt.from} onChange={(e) => set('from', e.target.value)} /></label>
          <label className="field"><span>To</span><input type="date" value={flt.to} onChange={(e) => set('to', e.target.value)} /></label>
        </>}
        {show.includes('method') && (
          <label className="field"><span>Method</span>
            <select value={flt.method} onChange={(e) => set('method', e.target.value)}><option value="">All</option><option value="COMPANY_BANK">Company bank</option><option value="PERSONAL_UPI">Personal UPI</option></select>
          </label>
        )}
        {show.includes('status') && (
          <label className="field"><span>Status</span>
            <select value={flt.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">All</option>
              {Object.entries(meta?.statuses || {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        )}
        {show.includes('category') && (
          <label className="field"><span>Category</span>
            <select value={flt.category} onChange={(e) => set('category', e.target.value)}><option value="">All</option>{(meta?.categories || []).map((c) => <option key={c}>{c}</option>)}</select>
          </label>
        )}
      </div>
      {err && <div className="notice red" style={{ margin: '0 14px 10px' }}><span>{err}</span></div>}
      {!data && !err && <div className="small-muted" style={{ padding: 16 }}>Loading…</div>}
      {data && rows.length === 0 && <EmptyMini>{emptyText}</EmptyMini>}
      {rows.length > 0 && (
        <>
          <div className="sp-table-wrap sp-hide-mobile">
            <table className="data-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Transaction ID</th><th>Receiver</th><th style={{ textAlign: 'right' }}>Amount</th><th>Method</th><th>Category</th><th>Date</th><th>Status</th><th>Receipt</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => onOpen(r.id)} style={{ cursor: 'pointer' }}>
                    <td><b>{r.txnRef || '—'}</b><div className="small-muted">{r.code}</div></td>
                    <td>{r.receiverName}<div className="small-muted">{r.upiId}</div></td>
                    <td style={{ textAlign: 'right' }}>{inr(r.amount)}</td>
                    <td><span className={`sp-tag${r.method === 'PERSONAL_UPI' ? ' emp' : ''}`}>{r.method === 'PERSONAL_UPI' ? 'Personal UPI' : 'Company bank'}</span>{r.reimbursement && <div className="small-muted">{r.reimbursement}</div>}</td>
                    <td>{r.category}</td>
                    <td>{r.paymentDate}</td>
                    <td><span className={`status ${STATUS_TONE[r.status] || ''}`}>{r.statusLabel}</span></td>
                    <td onClick={(e) => e.stopPropagation()}>{r.hasReceipt ? <button type="button" className="btn btn-sm" onClick={() => openReceipt(r.id, false).catch((e2) => setErr(errMsg(e2, 'Could not open the receipt.')))}>View</button> : <span className="small-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sp-cards">
            {rows.map((r) => (
              <div key={r.id} className="sp-card" onClick={() => onOpen(r.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(r.id); }}>
                <div className="top"><span>{r.receiverName}</span><span>{inr(r.amount)}</span></div>
                <div className="sub">{r.upiId} · {r.paymentDate} · {r.category}</div>
                <div className="sub"><span className={`status ${STATUS_TONE[r.status] || ''}`}>{r.statusLabel}</span> <span className={`sp-tag${r.method === 'PERSONAL_UPI' ? ' emp' : ''}`}>{r.method === 'PERSONAL_UPI' ? 'Personal UPI' : 'Company bank'}</span>{r.hasReceipt ? ' · 🧾 receipt' : ''}</div>
                {r.txnRef && <div className="sub">Ref {r.txnRef}</div>}
              </div>
            ))}
          </div>
          <div className="sp-actions" style={{ padding: '10px 14px', justifyContent: 'space-between' }}>
            <span className="small-muted">{data.total} payment{data.total === 1 ? '' : 's'} · total {inr(data.sum)}</span>
            <span className="sp-actions">
              <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button>
              <span className="small-muted">{page + 1} / {pages}</span>
              <button type="button" className="btn btn-sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
            </span>
          </div>
        </>
      )}
    </Panel>
  );
}

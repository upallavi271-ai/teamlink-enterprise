// GST POSITION (Accounts spec S1.7) — what the period puts under our GSTIN:
// OUTWARD (what we billed clients), INWARD (what we bought) and THE POSITION,
// the GST that cannot be claimed yet with the bills behind it, and Add GSTIN.
// Every figure is live from GET /office-expenses/overview (routes/office.js
// officeFacts()), following the page period and the page filters (the
// invoice side follows the period only). This replaces the old "GST
// Reconciliation" with its invoice-level and purchase-level reconciliation
// lists (removed by S1.5).
import { Fragment, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import ScrollSync from '../../components/accounts/ScrollSync.jsx';
import AddGstin from './AddGstin.jsx';
import { GstParties, GstGap } from './GstInOut.jsx';
import { money, fmtD } from './officeUtil';
import './gstposition.css';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function Card({
  label, value, sub, tone = 'blue', mono = false, onClick,
}) {
  return (
    <div className={`gp-card gp-${tone}`}>
      <div className="gp-card-l">{label}</div>
      <div className={`gp-card-v${mono ? ' gp-mono-s' : ''}`}>{value}</div>
      {onClick ? <button type="button" className="gp-card-link" onClick={onClick}>{sub}</button> : <div className="gp-card-s">{sub}</div>}
    </div>
  );
}

// One invoice under a client: the candidate, when they joined, the amounts - with Edit (joining date) / Open / Cancel.
function InvoiceRow({ it, canManage, onChanged }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(it.joined || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn) => {
    setBusy(true); setErr('');
    try { await fn(); setEdit(false); onChanged(); } catch (e) { setErr(e.response?.data?.error || 'That did not save.'); }
    setBusy(false);
  };
  const cancelled = it.status === 'Cancelled';
  return (
    <tr className="gp-inv">
      <td>{it.candidate || <span className="small-muted">no candidate</span>}<div className="small-muted">{it.number || '—'}</div></td>
      <td colSpan={2}>
        {edit ? (
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="date" value={val} onChange={(e) => setVal(e.target.value)} aria-label="Joining date" />
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !val} onClick={() => run(() => api.patch(`/invoices/${it.id}/joining-date`, { joiningDate: val }))}>Save</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setEdit(false)}>Back</button>
          </span>
        ) : (
          <>Joined {it.joined ? fmtD(it.joined) : <b>date not recorded</b>}<div className="small-muted">Invoice {it.invoiceDate ? fmtD(it.invoiceDate) : '—'} · {it.status}</div></>
        )}
        {err && <div className="field-error" role="alert">{err}</div>}
      </td>
      <td className="num">{money(it.gst)}</td>
      <td className="num" style={{ whiteSpace: 'normal' }}>
        {money(it.taxable + it.gst)}
        {canManage && !edit && (
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => { setVal(it.joined || ''); setEdit(true); }}>Edit date</button>
            <a className="btn btn-sm" href={`/invoices/${it.id}`} target="_blank" rel="noreferrer">Open</a>
            {!cancelled && (
              <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => { if (window.confirm(`Delete (cancel) invoice ${it.number || ''} for ${it.candidate || 'this candidate'}? It will no longer count in GST. This only works while no money is received against it.`)) run(() => api.patch(`/invoices/${it.id}/cancel`)); }}>Delete</button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

function ClientsModal({ clients, canManage, onChanged, onClose }) {
  const [open, setOpen] = useState(null);
  const t = clients.reduce((a, c) => ({ n: a.n + c.n, taxable: a.taxable + c.taxable, gst: a.gst + c.gst, value: a.value + c.value }), {
    n: 0, taxable: 0, gst: 0, value: 0,
  });
  return (
    <Modal title="Who the invoices went to" note={`${plural(clients.length, 'client')} · click a client to see its candidates`} onClose={onClose} size="wide"
      footer={<button type="button" className="btn btn-primary" onClick={onClose} autoFocus>Close</button>}>
      <ScrollSync className="gp-tbl" stickyHead={false} stickyFoot={false}>
        <table>
          <thead>
            <tr><th>Client</th><th className="num">Invoices</th><th className="num">Before GST</th><th className="num">GST amount</th><th className="num">After GST</th></tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <Fragment key={c.name}>
                <tr onClick={() => setOpen(open === c.name ? null : c.name)} style={{ cursor: 'pointer' }} aria-expanded={open === c.name}>
                  <td><b>{open === c.name ? '▾' : '▸'} {c.name}</b></td><td className="num">{c.n}</td><td className="num">{money(c.taxable)}</td><td className="num">{money(c.gst)}</td><td className="num">{money(c.value)}</td>
                </tr>
                {open === c.name && (c.items || []).map((it) => <InvoiceRow key={it.id} it={it} canManage={canManage} onChanged={onChanged} />)}
              </Fragment>
            ))}
            {clients.length === 0 && <tr><td colSpan={5} className="empty-mini">No invoices in this period.</td></tr>}
          </tbody>
          {clients.length > 0 && (
            <tfoot>
              <tr><td>Total</td><td className="num">{t.n}</td><td className="num">{money(t.taxable)}</td><td className="num">{money(t.gst)}</td><td className="num">{money(t.value)}</td></tr>
            </tfoot>
          )}
        </table>
      </ScrollSync>
    </Modal>
  );
}

export default function GstPosition({
  facts, canManage, onChanged, onShowAtRisk, onCompany,
}) {
  const [adding, setAdding] = useState(null);
  const [clientsOpen, setClientsOpen] = useState(false);
  if (!facts) return <div className="small-muted"><span className="oe-spin oe-spin-sm" aria-hidden="true" /> Loading…</div>;
  const d = facts.recon;
  const o = d.outward; const i = d.inward; const p = d.position;
  const top = d.riskVendors.slice(0, 3);
  const more = Math.max(0, d.riskVendors.length - top.length);
  const shown = d.riskBills.slice(0, 12);
  const rest = d.riskBills.length - shown.length;
  // Payable counts only GST on money received by bank transfer / other non-cash modes (founder 2026-11-28), the same
  // figure as the "GST payable to government" card at the top. Cash receipts and money not yet received are left out.
  const payNow = p.payableBank != null ? p.payableBank : p.payable;
  const bankGst = o.bankGst != null ? o.bankGst : o.charged;
  const filledNow = bankGst - i.gstPaid;
  const credit = payNow < 0;

  return (
    <div className="gp">
      <div className="gp-main">
        <div className="gp-hd">
          <div className="gp-hd-t">
            <b>Under our GSTIN · <span className="gp-mono">{d.ourGstin || 'not set'}</span></b>
            <div className="gp-hd-s">
              {[d.ourCompany, d.ourState].filter(Boolean).join(' · ') || 'Company details not filled in'} — what this period puts under that number
            </div>
          </div>
          {onCompany && <button type="button" className="btn btn-sm gp-out" onClick={onCompany}>Company details →</button>}
        </div>

        <div className="gp-band">Outward — what we billed clients</div>
        <div className="gp-cards">
          <Card label="Taxable value" value={money(o.taxable)} sub="Fee before GST" />
          <Card label="GST charged" value={money(o.charged)} sub="Collected for Government" tone="gold" />
          <Card label="Invoice value" value={money(o.value)} sub="Before GST + GST" />
          <Card label="Invoices raised" value={o.invoices} sub="Under this GSTIN · who they went to →" onClick={() => setClientsOpen(true)} />
        </div>
        <GstParties kind="clients" data={d.inOut?.clients} />

        <div className="gp-band">Inward — what we bought</div>
        <div className="gp-cards">
          <Card label="Purchases with GST" value={money(i.purchases)} sub={plural(i.bills, 'bill')} />
          <Card label="GST paid on them" value={money(i.gstPaid)} sub="On vendor and office bills" tone="gold" />
          <Card label="Input credit you can claim" value={money(i.claimable)} sub={`Vendor GSTIN on file (${i.claimableBills})`} tone="green" />
          <Card label="At risk" value={money(i.atRisk)} sub={`No vendor GSTIN on ${plural(i.atRiskBills, 'bill')}`} tone="red" />
        </div>
        <GstParties kind="vendors" data={d.inOut?.vendors} filtered={facts.filtered} />

        <div className="gp-band">The position</div>
        <div className="gp-cards">
          <Card label="Total under this GSTIN" value={money(p.total)} sub={`billed ${money(p.billed)} + bought ${money(p.bought)}`} />
          <Card label="To pay to Government" value={money(Math.max(0, payNow))}
            sub={`From clients (bank) ${money(bankGst)} − paid to vendors (claimable) ${money(i.claimable)}${credit ? ` · nothing to pay, ${money(-payNow)} credit left over` : ''} · cash and unreceived not counted`} tone={credit ? 'green' : 'red'} />
          <Card label="If the GSTINs are filled in" value={money(Math.abs(filledNow))} sub={`${filledNow < 0 ? 'credit · ' : ''}${money(p.saving)} better than now`} tone="green" />
          <Card label="Our GSTIN" value={d.ourGstin || 'Not set'} sub={d.ourState || 'Add it in Company details'} mono />
        </div>
        <GstGap inOut={d.inOut} />
      </div>

      {i.atRisk > 0.5 && (
        <>
          <div className="gp-warn" role="note">
            <span className="gp-bell" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 2.5a5 5 0 0 0-5 5v3.2L3.6 13.4a.8.8 0 0 0 .7 1.2h11.4a.8.8 0 0 0 .7-1.2L15 10.7V7.5a5 5 0 0 0-5-5Zm-2 13.3a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
            </span>
            <span>
              <b>{money(i.atRisk)}</b> of GST cannot be claimed until the vendor&apos;s GSTIN is on the bill —{' '}
              {top.map((v, ix) => (
                <span key={v.name}>
                  {ix > 0 && (ix === top.length - 1 && more === 0 ? ' and ' : ', ')}
                  <b>{v.name}</b> <b>{money(v.gst)}</b>{v.bills.length ? ` (${v.bills.slice(0, 2).join(', ')}${v.bills.length > 2 ? '…' : ''})` : ''}
                </span>
              ))}
              {more > 0 && ` and ${more} more`}.
            </span>
          </div>
          <div className="gp-warn-act">
            {onShowAtRisk && (
              <button type="button" className="gp-goldbtn" onClick={onShowAtRisk}>
                Show me those {plural(i.atRiskBills, 'bill')} in the table →
              </button>
            )}
          </div>

          <div className="gp-list" role="list">
            {shown.map((b) => (
              <div key={b.id} className="gp-row" role="listitem">
                <div className="gp-row-l">
                  <b>{b.vendor || 'No vendor named'}</b>
                  <div className="gp-row-s">{[b.category, b.billNo ? `Bill ${b.billNo}` : 'No bill no', fmtD(b.date)].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="gp-row-r">
                  <span className="gp-row-b">before GST <span className="gp-mono">{money(b.base)}</span></span>
                  <b className="gp-row-g">GST <span className="gp-mono">{money(b.gst)}</span></b>
                  {canManage && adding !== b.id && <button type="button" className="btn btn-sm gp-out" onClick={() => setAdding(b.id)}>Add GSTIN</button>}
                </div>
                {adding === b.id && (
                  <div className="gp-row-add">
                    <AddGstin bill={b} onCancel={() => setAdding(null)} onSaved={() => { setAdding(null); onChanged(); }} />
                  </div>
                )}
              </div>
            ))}
            {rest > 0 && <div className="gp-more">...and {rest} more — press the button above to see them all.</div>}
          </div>
        </>
      )}
      {i.atRisk <= 0.5 && i.bills > 0 && (
        <div className="gp-ok">Every bill with GST in this period has a valid vendor GSTIN — all {money(i.gstPaid)} can be claimed.</div>
      )}
      {clientsOpen && <ClientsModal clients={o.clients} canManage={canManage} onChanged={onChanged} onClose={() => setClientsOpen(false)} />}
    </div>
  );
}

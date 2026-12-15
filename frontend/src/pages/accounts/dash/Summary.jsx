import { useEffect, useState } from 'react';
import api from '../../../api';
import { OfficeCards } from '../../office/OfficeFilters.jsx';
import { Link } from 'react-router-dom';
import DataTable from './DataTable.jsx';
import { SeeList, DrillPanel } from './Drill.jsx';
import { money, fmtD } from '../../invoices/invFormat';

// 3. MAIN FINANCIAL SUMMARY (Accounts spec S8.4) — six cards. The figures
// are the Invoices page's and the Office page's own (utils/accountsControl.js
// reconciles them); GST collected is never profit.
const days = (n) => (n == null ? '—' : `${n} day${n === 1 ? '' : 's'}`);

// invoices / bills = the rows these figures add up (Drill.jsx): every number opens its list.
export default function Summary({ s, peopleFilter, invoices = [], bills = [], from = '', to = '' }) {
  // founder 2026-12-17: "ekkadaa unna numbers aa ravali, aa text and format kuda adhey" - the money cards are the Office page's own cards, fed by the same
  // overview call, so the figures, words and layout are the same on both screens.
  const [facts, setFacts] = useState(null);
  useEffect(() => {
    let live = true;
    const one = from && to && String(from).slice(0, 7) === String(to).slice(0, 7);
    const params = from ? { period: `C:${from}:${to}`, from, to, dateBy: one ? 'paid' : undefined } : { period: 'all' };
    setFacts(null);
    api.get('/office-expenses/overview', { params }).then((r) => { if (live) setFacts(r.data); }).catch(() => { if (live) setFacts({ failed: true }); });
    return () => { live = false; };
  }, [from, to]);
  const [overdueOpen, setOverdueOpen] = useState(false);
  const [drill, setDrill] = useState(null);
  const show = (key, title, kind, rows, note) => setDrill((d) => (d && d.key === key ? null : { key, title, kind, rows, note }));
  const isOpen = (key) => !!drill && drill.key === key;
  const overpaid = invoices.filter((r) => r.pending < -0.5);
  const pendingRows = invoices.filter((r) => r.pending > 0.5 || r.pending < -0.5);
  const billsBy = (test) => bills.filter(test);
  const { total, received, pending, overdue, expenses, profit } = s;
  const overdueCols = [
    { key: 'client', label: 'Client', render: (r) => <b>{r.client}</b> },
    { key: 'invoiceNumber', label: 'Invoice no', render: (r) => <Link to={`/invoices/${r.id}`}>{r.invoiceNumber}</Link> },
    { key: 'invoiceDate', label: 'Date', render: (r) => fmtD(r.invoiceDate) },
    { key: 'dueDate', label: 'Due', render: (r) => fmtD(r.dueDate) },
    { key: 'amount', label: 'Amount', num: true, render: (r) => money(r.amount), foot: (l) => money(l.reduce((a, r) => a + r.amount, 0)) },
    { key: 'received', label: 'Received', num: true, render: (r) => money(r.received), foot: (l) => money(l.reduce((a, r) => a + r.received, 0)) },
    { key: 'pending', label: 'Pending', num: true, render: (r) => <b style={{ color: 'var(--red)' }}>{money(r.pending)}</b>, foot: (l) => money(l.reduce((a, r) => a + r.pending, 0)) },
    { key: 'daysOverdue', label: 'Days late', num: true, render: (r) => <span className="acd-pill red">{days(r.daysOverdue)}</span> },
    { key: 'assigned', label: 'Assigned employee', render: (r) => r.assigned || '—' },
    { key: 'lastPayment', label: 'Last payment', render: (r) => (r.lastPayment ? fmtD(r.lastPayment) : 'never') },
  ];

  return (
    <section className="acd-sec" id="summary">
      <h2><span className="acd-n">3</span> Money summary</h2>
      <p className="acd-q">How much did we bill, how much came in, who still owes, and what is left after costs?</p>
      <div className="acd-strip" style={{ margin: '10px 0' }}>
        <SeeList open={isOpen('total')} onClick={() => show('total', `All ${invoices.length} invoices`, 'inv', invoices, 'Before GST + GST = After GST. Less TDS = To receive.')}>See the {invoices.length} invoice{invoices.length === 1 ? '' : 's'}</SeeList>
        <SeeList open={isOpen('received')} onClick={() => show('received', 'Invoices with money received', 'inv', invoices.filter((r) => r.received > 0.005))}>Invoices with money received</SeeList>
        <SeeList open={isOpen('exp-all')} onClick={() => show('exp-all', `All ${bills.length} office bills`, 'bill', bills)}>All bills</SeeList>
        <SeeList open={isOpen('exp-paid')} onClick={() => show('exp-paid', 'Office bills paid', 'bill', billsBy((e) => e.paid > 0))}>Paid bills</SeeList>
        <SeeList open={isOpen('exp-pend')} onClick={() => show('exp-pend', 'Office bills still to be paid', 'bill', billsBy((e) => e.pending > 0))}>Bills to be paid</SeeList>
        <SeeList open={isOpen('exp-late')} onClick={() => show('exp-late', 'Office bills that are late', 'bill', billsBy((e) => e.overdue))}>Late bills</SeeList>
        <SeeList open={isOpen('exp-proof')} onClick={() => show('exp-proof', 'Bills paid with the proof missing', 'bill', billsBy((e) => e.proofMissing))}>Proof missing</SeeList>
      </div>
      {/* founder 2026-12-16: "tabs paina click chesthe aa list ravali, ravatledu" - the list opens right under the links, not far below the cards */}
      {drill && <div style={{ margin: '0 0 12px' }}><DrillPanel drill={drill} onClose={() => setDrill(null)} /></div>}
      {facts && facts.recon && facts.kpi && <OfficeCards plain kpi={facts.kpi} recon={facts.recon} f={{}} setF={() => {}} from={from || ''} to={to || ''} />}
      {!facts && <div className="small-muted">Loading…</div>}
      {facts && facts.failed && <div className="small-muted">The money cards could not be loaded - reload the page.</div>}
      <div className="acd-cards">
        <div className="acd-card amber">
          <div className="acd-cl">Pending · {pending.count} invoice{pending.count === 1 ? '' : 's'}</div>
          <div className="acd-cv">{money(pending.amount)}</div>
          <div className="acd-cs">{pending.clients} client{pending.clients === 1 ? '' : 's'} owe us · next due {pending.nextDue ? fmtD(pending.nextDue) : 'not set'} · oldest {days(pending.oldestDays)}</div>
          {pending.whoOwes.map((w) => <div className="acd-kv" key={w.client}><span className="k">{w.client}</span><b>{money(w.amount)}</b></div>)}
          <SeeList
            open={isOpen('pending')}
            onClick={() => show('pending', 'Invoices that still have money to come', 'inv', pendingRows, overpaid.length ? `${overpaid.length} invoice${overpaid.length === 1 ? ' was' : 's were'} received for more than billed (shown below zero) — the Pending total sets that off.` : null)}
          >
            See the invoices
          </SeeList>
        </div>
        <div className={`acd-card ${overdue.count ? 'red' : 'green'}`}>
          <div className="acd-cl">Late invoices</div>
          <div className="acd-cv">{overdue.count ? money(overdue.amount) : 'None late'}</div>
          <div className="acd-cs">{overdue.count ? `${overdue.count} invoice${overdue.count === 1 ? '' : 's'} past the due date` : 'No invoice is past its due date with money still owed.'}</div>
          {overdue.count > 0 && (
            <>
              <div className="acd-strip">
                {overdue.buckets.map((b) => <span key={b.bucket} className={`acd-pill ${b.count ? 'red' : 'grey'}`}>{b.bucket} · {b.count} · {money(b.amount)}</span>)}
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setOverdueOpen((x) => !x)}>{overdueOpen ? 'Hide the list' : 'Who has to pay TeamLink?'}</button>
            </>
          )}
        </div>
      </div>
      {overdueOpen && overdue.count > 0 && (
        <div style={{ marginTop: 12 }}>
          <h3 style={{ fontSize: 13.5, margin: '0 0 4px' }}>Who has to pay TeamLink?</h3>
          <DataTable
            columns={overdueCols}
            rows={overdue.rows}
            search={(r) => `${r.client} ${r.invoiceNumber} ${r.assigned || ''}`}
            placeholder="Search client or invoice no…"
            noun="late invoices"
            foot
            initialSort={{ key: 'daysOverdue', dir: 'desc' }}
          />
        </div>
      )}
    </section>
  );
}

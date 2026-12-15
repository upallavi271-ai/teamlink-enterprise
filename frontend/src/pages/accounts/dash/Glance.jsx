// THE FIRST THING ON THE ACCOUNTS DASHBOARD (founder 2026-12-16): for the period picked - the money that really came in (and which month it
// came), the invoices raised, the office expenses, the GST to pay and the TDS clients cut. Month and year are plain dropdowns.
import { useEffect, useState } from 'react';
import api from '../../../api';
import { ALL_TIME, isAllTime } from '../../../components/accounts/PeriodPicker.jsx';
import { money, fmtD } from '../../invoices/invFormat';
import GlanceDetail from './GlanceDetail.jsx';
import { flatInvoices } from './Drill.jsx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const monthLabel = (k) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
// 5074041 -> "₹50.74 L" (lakhs) / "₹1.2 Cr" so the size is clear at a glance; the exact rupees go small beside it.
const short = (n) => {
  const v = Number(n) || 0; const a = Math.abs(v);
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return money(v);
};
const nowYear = new Date(Date.now() + 330 * 60000).getFullYear();

// What the dropdowns show for the period the page has now.
function selOf(period) {
  if (isAllTime(period)) return { year: 'all', month: 'all' };
  const { from, to } = period;
  const y = Number(String(from).slice(0, 4));
  if (from === `${y}-01-01` && to === `${y}-12-31`) return { year: String(y), month: 'all' };
  if (String(from).slice(0, 7) === String(to).slice(0, 7) && from === `${String(from).slice(0, 7)}-01`) return { year: String(y), month: String(Number(String(from).slice(5, 7))) };
  return { year: 'custom', month: 'all' };
}

export default function Glance({ s, g, period, onPeriod, client = '', clients = [], office = null }) {
  const [rec, setRec] = useState(null);
  const [err, setErr] = useState('');
  const from = isAllTime(period) ? '' : period.from;
  const to = isAllTime(period) ? '' : period.to;
  useEffect(() => {
    let live = true;
    setErr('');
    api.get('/dashboard/accounts/received-by-month', { params: { from: from || undefined, to: to || undefined, client: client || undefined } })
      .then((r) => { if (live) setRec(r.data); })
      .catch((e) => { if (live) { setRec(null); setErr(e.response?.data?.error || 'The received money could not be loaded.'); } });
    return () => { live = false; };
  }, [from, to, client]);

  const sel = selOf(period);
  const years = []; for (let y = nowYear + 1; y >= nowYear - 6; y -= 1) years.push(y);
  const setSel = (year, month) => {
    if (year === 'all') { onPeriod(ALL_TIME); return; }
    const y = Number(year);
    if (month === 'all') { onPeriod({ from: `${y}-01-01`, to: `${y}-12-31`, preset: 'custom' }); return; }
    const m = Number(month);
    onPeriod({ from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}`, preset: 'custom' });
  };
  const label = isAllTime(period) ? 'All time' : `${fmtD(period.from)} to ${fmtD(period.to)}`;
  const rows = rec ? rec.rows : [];
  const top = Math.max(1, ...rows.map((r) => r.received));
  const t = s.total; const ex = s.expenses;

  return (
    <section className="acd-sec" id="glance" data-testid="acd-glance">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>At a glance</h2>
        <span className="small-muted">{label}</span>
        <span style={{ flex: 1 }} />
        <label className="small-muted">Year{' '}
          <select value={sel.year === 'custom' ? '' : sel.year} onChange={(e) => setSel(e.target.value || 'all', sel.month)} style={{ padding: '4px 8px' }}>
            <option value="all">All time</option>
            {sel.year === 'custom' && <option value="">Custom dates</option>}
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label className="small-muted">Month{' '}
          <select value={sel.month} disabled={sel.year === 'all' || sel.year === 'custom'} onChange={(e) => setSel(sel.year, e.target.value)} style={{ padding: '4px 8px' }}>
            <option value="all">Whole year</option>
            {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
          </select>
        </label>
      </div>
      <div className="acd-card green" style={{ marginTop: 10 }} data-testid="acd-glance-received">
        <div className="acd-cl">Received from clients · {label}</div>
        <div className="acd-cv" style={{ fontSize: 34 }}>{rec ? short(rec.total) : (err ? '—' : '…')}{rec && <span className="small-muted" style={{ fontSize: 14, fontWeight: 400, marginLeft: 10 }}>{money(rec.total)}</span>}</div>
        {err && <div className="acd-cs" style={{ color: 'var(--red)' }}>{err}</div>}
        {rec && <div className="acd-cs">{client ? 'For the client picked in Filters. ' : ''}Money that really came in, by the day it came (older invoices too). All banks&apos; Money in for the period: {money(rec.moneyIn)}{rec.moneyIn - rec.total > 0.5 ? ` · ${money(rec.moneyIn - rec.total)} of it is not client money (loans, transfers, same money counted once)` : ''}</div>}
      </div>
      <div className="acd-cards four" style={{ marginTop: 10 }}>
        <div className="acd-card">
          <div className="acd-cl">Invoices generated · {t.invoices}</div>
          <div className="acd-cv">{short(t.invoiceValue)}</div>
          <div className="acd-cs">Total with GST ({money(t.invoiceValue)}) = before GST {money(t.billing)} + GST {money(t.gst)}</div>
        </div>
        <div className="acd-card amber">
          <div className="acd-cl">Office expenses · {ex.count} bill{ex.count === 1 ? '' : 's'}</div>
          <div className="acd-cv">{short(ex.total)}</div>
          <div className="acd-cs">Total {money(ex.total)} · paid {money(ex.paid)} · still to pay {money(ex.pending)}</div>
        </div>
        <div className={`acd-card ${g.payable > 0.5 ? 'red' : 'green'}`}>
          <div className="acd-cl">GST to pay to Government</div>
          <div className="acd-cv">{short(Math.max(0, g.payable))}</div>
          <div className="acd-cs">{money(g.payable)} = GST charged to clients {money(g.charged)} − GST paid to vendors {money(g.paidToVendors)}</div>
        </div>
        <div className="acd-card">
          <div className="acd-cl">TDS clients cut</div>
          <div className="acd-cv">{short(t.tds)}</div>
          <div className="acd-cs">{money(t.tds)} cut by clients · after TDS we have to receive {money(t.receivable)}</div>
        </div>
      </div>
      <div className="acd-cards" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))', marginTop: 10 }} data-testid="acd-glance-taxes">
        <div className="acd-card">
          <div className="acd-cl">GST, all of it</div>
          <div className="acd-kv"><span className="k">GST charged to clients (on invoices)</span><b>{money(g.charged)}</b></div>
          <div className="acd-kv"><span className="k">· already collected</span><b style={{ color: 'var(--green)' }}>{money(g.collected)}</b></div>
          <div className="acd-kv"><span className="k">· still pending from clients</span><b style={{ color: g.pendingFromClients > 0.5 ? 'var(--amber)' : undefined }}>{money(g.pendingFromClients)}</b></div>
          <div className="acd-kv"><span className="k">GST paid to vendors (office bills)</span><b>{money(g.paidToVendors)}</b></div>
          <div className="acd-kv"><span className="k">· eligible as input credit</span><b>{money(g.itc.eligible)}</b></div>
          <div className="acd-kv"><span className="k">· not counted (proof missing / no GSTIN)</span><b>{money((g.itc.missingProof || 0) + (g.itc.notClaimable || 0))}</b></div>
          <div className="acd-kv"><span className="k"><b>GST to pay to Government</b></span><b style={{ color: g.payable > 0.5 ? 'var(--red)' : 'var(--green)' }}>{money(Math.max(0, g.payable))}</b></div>
        </div>
        <div className="acd-card">
          <div className="acd-cl">TDS, all of it</div>
          <div className="acd-kv"><span className="k">Invoices (before GST + GST)</span><b>{money(t.invoiceValue)}</b></div>
          <div className="acd-kv"><span className="k">TDS clients cut</span><b>{money(t.tds)}</b></div>
          <div className="acd-kv"><span className="k">After TDS we have to receive</span><b>{money(t.receivable)}</b></div>
          <div className="acd-kv"><span className="k">Received so far (on these invoices)</span><b style={{ color: 'var(--green)' }}>{money(s.received.amount)}</b></div>
          <div className="acd-kv"><span className="k">Pending from clients</span><b style={{ color: s.pending.amount > 0.5 ? 'var(--amber)' : undefined }}>{money(s.pending.amount)}</b></div>
          <div className="acd-cs">TDS is not money we get: the client pays it to the Government in our name. Claim it with the TDS certificate.</div>
        </div>
      </div>
      <GlanceDetail invoices={flatInvoices(clients)} office={office} g={g} rec={rec} />
      {rec && rec.clients && rec.clients.length > 0 && (
        <div style={{ marginTop: 12 }} data-testid="acd-glance-clients">
          <h3 style={{ fontSize: 13.5, margin: '0 0 6px' }}>Received, client by client</h3>
          <div className="tbl-wrap" style={{ maxHeight: 420 }}>
            <table>
              <thead><tr><th>#</th><th>Client</th><th className="num">Received</th><th className="num">Share</th></tr></thead>
              <tbody>
                {rec.clients.map((c, i) => (
                  <tr key={c.id || 'unknown'}>
                    <td>{i + 1}</td>
                    <td>{c.id ? <b>{c.name}</b> : <span className="inv-paidwarn">{c.name}</span>}</td>
                    <td className="num"><b>{money(c.received)}</b></td>
                    <td className="num">{rec.total > 0 ? `${((c.received / rec.total) * 100).toFixed(1)}%` : '—'}</td>
                  </tr>
                ))}
                <tr><td /><td><b>Total from {rec.clients.filter((c) => c.id).length} client{rec.clients.filter((c) => c.id).length === 1 ? '' : 's'}</b></td><td className="num"><b>{money(rec.total)}</b></td><td className="num">100%</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h3 style={{ fontSize: 13.5, margin: '0 0 6px' }}>Received, month by month</h3>
          <div className="tbl-wrap" style={{ maxHeight: 340 }}>
            <table>
              <thead><tr><th>Month</th><th className="num">Payment entries on invoices</th><th className="num">Bank money, no invoice yet</th><th className="num">Received</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.month}>
                    <td>{monthLabel(r.month)}</td>
                    <td className="num">{money(r.entries)}</td>
                    <td className="num">{r.bankOnly > 0.5 ? money(r.bankOnly) : '—'}</td>
                    <td className="num"><b>{money(r.received)}</b></td>
                    <td style={{ width: '30%' }}><div style={{ height: 10, borderRadius: 5, background: 'var(--green)', width: `${Math.max(2, (r.received / top) * 100)}%` }} /></td>
                  </tr>
                ))}
                <tr><td><b>Total</b></td><td className="num"><b>{money(rows.reduce((x, r) => x + r.entries, 0))}</b></td><td className="num"><b>{money(rows.reduce((x, r) => x + r.bankOnly, 0))}</b></td><td className="num"><b>{money(rec.total)}</b></td><td /></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

// A TO Z OF THE MONEY, under "At a glance" (founder 2026-12-16): invoices before / after GST, GST by type (IGST / CGST / SGST), TDS, what
// is to come after TDS and GST, client by client (what they were billed and what they really paid), and the office expenses by category.
// Every figure is the dashboard's own (the invoices and bills of the filters picked), nothing is worked out twice in two ways.
import { money } from '../../invoices/invFormat';

const sum = (l, f) => l.reduce((a, r) => a + (Number(f(r)) || 0), 0);
const Row = ({ k, v, bold, tone, note }) => (
  <div className="acd-kv"><span className="k">{bold ? <b>{k}</b> : k}{note && <span className="small-muted"> · {note}</span>}</span><b style={tone ? { color: `var(--${tone})` } : undefined}>{v}</b></div>
);

export default function GlanceDetail({ invoices, office, g, rec }) {
  const inv = invoices.filter((r) => r.status !== 'Cancelled');
  const before = sum(inv, (r) => r.billing);
  const gst = sum(inv, (r) => r.gst);
  const after = sum(inv, (r) => r.invoiceValue);
  const tds = sum(inv, (r) => r.tds);
  const receivable = sum(inv, (r) => r.receivable);
  const igst = sum(inv, (r) => r.igst); const cgst = sum(inv, (r) => r.cgst); const sgst = sum(inv, (r) => r.sgst);

  // client by client: what was billed on the invoices of the period, and the money that really came (from the received-by-client list)
  const byId = new Map();
  inv.forEach((r) => {
    const k = r.clientId || r.client;
    const c = byId.get(k) || { id: k, name: r.client, before: 0, gst: 0, igst: 0, cgst: 0, sgst: 0, after: 0, tds: 0, receivable: 0, pending: 0 };
    c.before += Number(r.billing) || 0; c.gst += Number(r.gst) || 0; c.igst += Number(r.igst) || 0; c.cgst += Number(r.cgst) || 0; c.sgst += Number(r.sgst) || 0;
    c.after += Number(r.invoiceValue) || 0; c.tds += Number(r.tds) || 0; c.receivable += Number(r.receivable) || 0; c.pending += Number(r.pending) || 0;
    byId.set(k, c);
  });
  const paid = new Map(((rec && rec.clients) || []).filter((c) => c.id).map((c) => [c.id, c.received]));
  paid.forEach((amt, id) => { if (!byId.has(id)) { const c = ((rec.clients || []).find((x) => x.id === id) || {}); byId.set(id, { id, name: c.name, before: 0, gst: 0, igst: 0, cgst: 0, sgst: 0, after: 0, tds: 0, receivable: 0, pending: 0 }); } });
  const clients = [...byId.values()].map((c) => ({ ...c, paid: paid.get(c.id) || 0 })).sort((a, b) => b.paid - a.paid || b.after - a.after);
  const unknown = ((rec && rec.clients) || []).filter((c) => !c.id).reduce((a, c) => a + c.received, 0);
  const gstKind = (c) => [c.igst > 0.5 && `IGST ${money(c.igst)}`, c.cgst > 0.5 && `CGST ${money(c.cgst)}`, c.sgst > 0.5 && `SGST ${money(c.sgst)}`].filter(Boolean).join(' · ') || (c.gst > 0.5 ? 'GST' : '—');

  // office expenses by category
  const rows = (office && office.rows) || [];
  const cats = new Map();
  rows.forEach((e) => {
    const k = e.category || 'Other';
    const c = cats.get(k) || { name: k, n: 0, before: 0, gst: 0, tds: 0, total: 0, paid: 0, pending: 0 };
    c.n += 1; c.before += Number(e.base) || 0; c.gst += Number(e.gst) || 0; c.tds += Number(e.tds) || 0;
    c.total += Number(e.net) || 0; c.paid += Number(e.paid) || 0; c.pending += Number(e.pending) || 0;
    cats.set(k, c);
  });
  const catList = [...cats.values()].sort((a, b) => b.total - a.total);
  const govPaid = rows.filter((e) => /gst/i.test(e.category || '') && /(payment|paid|challan|gstr|govt|government|tax)/i.test(`${e.category} ${e.description || ''}`)).reduce((a, e) => a + (Number(e.paid) || 0), 0);

  return (
    <div data-testid="acd-glance-detail">
      <div className="acd-cards" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))', marginTop: 10 }}>
        <div className="acd-card">
          <div className="acd-cl">Invoices: how the money flows</div>
          <Row k="Before GST (our fee)" v={money(before)} />
          <Row k="+ GST" v={money(gst)} />
          <Row k="After GST (invoice total)" v={money(after)} bold />
          <Row k="− TDS clients cut" v={money(tds)} />
          <Row k="Clients have to pay us (after TDS)" v={money(receivable)} bold tone="green" note="GST inside it" />
          <Row k="Same, without the GST" v={money(receivable - gst)} note="before GST − TDS" />
          <Row k="Both TDS and GST taken off" v={money(after - tds - gst)} note="our real income" />
          <Row k="Received so far" v={money(sum(inv, (r) => r.received))} tone="green" />
          <Row k="Still pending" v={money(sum(inv, (r) => r.pending))} tone="amber" />
        </div>
        <div className="acd-card">
          <div className="acd-cl">GST: from whom, and which kind</div>
          <Row k="IGST (other state)" v={money(igst)} />
          <Row k="CGST (our state)" v={money(cgst)} />
          <Row k="SGST (our state)" v={money(sgst)} />
          <Row k="GST charged to clients (total)" v={money(gst)} bold />
          <Row k="GST clients have paid us" v={money(g.collected)} tone="green" />
          <Row k="GST paid to vendors" v={money(g.paidToVendors)} />
          <Row k="GST to pay to Government" v={money(Math.max(0, g.payable))} bold tone={g.payable > 0.5 ? 'red' : 'green'} note="charged − paid to vendors" />
          <Row k="GST already paid to Government" v={money(govPaid)} note={govPaid ? 'office bills filed under a GST payment category' : 'none recorded: add it as an office bill, category GST payment'} />
          <Row k="GST still to pay after that" v={money(Math.max(0, g.payable - govPaid))} />
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <h3 style={{ fontSize: 13.5, margin: '0 0 6px' }}>Office expenses: what went on what</h3>
        <div className="tbl-wrap" style={{ maxHeight: 420 }}>
          <table>
            <thead>
              <tr><th>Expense</th><th className="num">Bills</th><th className="num">Before GST</th><th className="num">GST</th><th className="num">TDS</th><th className="num">Total</th><th className="num">Paid</th><th className="num">Balance to pay</th></tr>
            </thead>
            <tbody>
              {catList.map((c) => (
                <tr key={c.name}>
                  <td><b>{c.name}</b></td><td className="num">{c.n}</td><td className="num">{money(c.before)}</td><td className="num">{money(c.gst)}</td><td className="num">{money(c.tds)}</td>
                  <td className="num"><b>{money(c.total)}</b></td><td className="num">{money(c.paid)}</td><td className="num">{c.pending > 0.5 ? <b style={{ color: 'var(--amber)' }}>{money(c.pending)}</b> : '—'}</td>
                </tr>
              ))}
              <tr>
                <td><b>All expenses</b></td><td className="num"><b>{sum(catList, (c) => c.n)}</b></td><td className="num"><b>{money(sum(catList, (c) => c.before))}</b></td><td className="num"><b>{money(sum(catList, (c) => c.gst))}</b></td><td className="num"><b>{money(sum(catList, (c) => c.tds))}</b></td>
                <td className="num"><b>{money(sum(catList, (c) => c.total))}</b></td><td className="num"><b>{money(sum(catList, (c) => c.paid))}</b></td><td className="num"><b>{money(sum(catList, (c) => c.pending))}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <h3 style={{ fontSize: 13.5, margin: '0 0 6px' }}>Client by client: billed and really paid</h3>
        <div className="tbl-wrap" style={{ maxHeight: 460 }}>
          <table>
            <thead>
              <tr><th>Client</th><th className="num">Before GST</th><th className="num">GST</th><th>GST kind</th><th className="num">After GST</th><th className="num">TDS cut</th><th className="num">To pay us (after TDS)</th><th className="num">Really paid us (this period)</th><th className="num">Pending</th></tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td className="num">{money(c.before)}</td>
                  <td className="num">{money(c.gst)}</td>
                  <td className="small-muted">{gstKind(c)}</td>
                  <td className="num">{money(c.after)}</td>
                  <td className="num">{money(c.tds)}</td>
                  <td className="num">{money(c.receivable)}</td>
                  <td className="num"><b>{money(c.paid)}</b></td>
                  <td className="num">{money(c.pending)}</td>
                </tr>
              ))}
              {unknown > 0.5 && (
                <tr><td><span className="inv-paidwarn">Bank money, client not known yet (on no invoice)</span></td><td colSpan={6} /><td className="num"><b>{money(unknown)}</b></td><td /></tr>
              )}
              <tr>
                <td><b>Total · {clients.length} clients</b></td>
                <td className="num"><b>{money(before)}</b></td><td className="num"><b>{money(gst)}</b></td><td />
                <td className="num"><b>{money(after)}</b></td><td className="num"><b>{money(tds)}</b></td><td className="num"><b>{money(receivable)}</b></td>
                <td className="num"><b>{money(sum(clients, (c) => c.paid) + unknown)}</b></td><td className="num"><b>{money(sum(clients, (c) => c.pending))}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="small-muted" style={{ marginTop: 4 }}>&quot;Really paid us&quot; counts the money by the day it came (older invoices too); the other columns are the invoices of the period.</div>
      </div>

    </div>
  );
}

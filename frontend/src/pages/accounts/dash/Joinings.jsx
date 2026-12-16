import { useState } from 'react';
import { money, fmtD } from '../../invoices/invFormat';

// JOINED CANDIDATES, CLIENT BY CLIENT (founder 2026-12-16: "how many candidates joined, and from which clients - GST or not, TDS or not"): everyone whose
// date of joining is in the Calendar, invoiced or not yet. Press a client to see the names.
export default function Joinings({ j }) {
  const [open, setOpen] = useState('');
  const yn = (amount, on, n) => (!on ? 'No' : (on < n ? `On some · ${money(amount)}` : money(amount)));
  return (
    <section className="acd-sec" id="joinings">
      <h2>Joined candidates — client by client</h2>
      <p className="acd-q">
        <b data-testid="joined-total">{j.total}</b> candidate{j.total === 1 ? '' : 's'} joined from <b>{j.clients.length}</b> client{j.clients.length === 1 ? '' : 's'} · invoice raised for {j.billed} · no invoice yet for {j.total - j.billed}.
        {j.partial ? ' Of the filters, only Calendar, Client and Search apply to the ones with no invoice.' : ''}
      </p>
      <div className="s6-tbl" style={{ maxHeight: 480, overflow: 'auto' }}>
        <table style={{ minWidth: 620 }}>
          <thead><tr><th>Client</th><th className="num">Joined</th><th className="num">Invoiced</th><th className="num">GST</th><th className="num">TDS</th></tr></thead>
          <tbody>
            {j.clients.map((c) => [
              <tr key={c.clientId || c.client}>
                <td><button type="button" className="link-btn" aria-expanded={open === c.client} onClick={() => setOpen((o) => (o === c.client ? '' : c.client))}>{c.client} {open === c.client ? '▴' : '▾'}</button></td>
                <td className="num">{c.joined}</td>
                <td className="num">{c.billed}</td>
                <td className="num s6-mono">{yn(c.gst, c.gstOn, c.joined)}</td>
                <td className="num s6-mono">{yn(c.tds, c.tdsOn, c.joined)}</td>
              </tr>,
              ...(open === c.client ? c.rows.map((r, i) => (
                <tr key={`${c.client}-${i}`} className="small-muted">
                  <td style={{ paddingLeft: 24 }}>{r.name}{r.role ? ` · ${r.role}` : ''} · joined {fmtD(r.joiningDate)}</td>
                  <td colSpan="2" className="num">{r.invoiceNumber ? `Invoice ${r.invoiceNumber}` : 'No invoice yet'}</td>
                  <td className="num s6-mono">{r.gst > 0.5 ? money(r.gst) : 'No'}</td>
                  <td className="num s6-mono">{r.tds > 0.5 ? money(r.tds) : 'No'}</td>
                </tr>
              )) : []),
            ])}
            {!j.clients.length && <tr><td colSpan="5" className="bks-empty">No candidate joined in these dates.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

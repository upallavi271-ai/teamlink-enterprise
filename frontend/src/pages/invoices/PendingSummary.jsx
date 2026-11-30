// WHAT CLIENTS STILL HAVE TO PAY (founder 2026-11-30): choose a client, a month, or both. It shows what was already
// pending from BEFORE that period, what is pending for the period, and the total to receive - client by client when no
// single client is chosen. Worked out from the same invoice rows and filters as the register (nothing new is fetched).
import { useState } from 'react';
import { passes, periodOn } from './invFilters';
import { money2 } from './invFormat';

const dayOf = (r, applyTo) => String((applyTo === 'invoice' ? r.invoiceDate : applyTo === 'due' ? r.dueDate : r.joiningDate) || r.invoiceDate || '').slice(0, 10);

export default function PendingSummary({ rows, filters, period, stance, onClient }) {
  const [all, setAll] = useState(false);
  const dated = periodOn(period);
  const oneClient = (filters.clients || []).length > 0;
  if (!dated && !oneClient) return null;
  // every filter except the period (and the status, which would hide what is still owed)
  const f = { ...filters, status: 'All' };
  const owed = rows.filter((r) => r.status !== 'Cancelled' && Number(r.pending) > 0.5 && passes(r, f, period, stance, 'period'));
  const before = dated ? owed.filter((r) => { const d = dayOf(r, period.applyTo); return d && d < period.from; }) : [];
  const now = dated ? owed.filter((r) => { const d = dayOf(r, period.applyTo); return d >= period.from && d <= period.to; }) : owed;
  const sum = (l) => l.reduce((s, r) => s + Number(r.pending || 0), 0);
  const by = new Map();
  const add = (list, key) => list.forEach((r) => {
    const c = by.get(r.clientId) || { id: r.clientId, name: r.client, before: 0, now: 0, n: 0 };
    c[key] += Number(r.pending || 0); c.n += 1; by.set(r.clientId, c);
  });
  add(before, 'before'); add(now, 'now');
  const clients = [...by.values()].sort((a, b) => (b.before + b.now) - (a.before + a.now));
  const shown = all ? clients : clients.slice(0, 10);
  const stat = (label, v, sub, color) => <div className="stat"><div className="small-muted">{label}</div><div style={{ fontSize: 20, fontWeight: 700, color }}>{money2(v)}</div>{sub && <div className="small-muted">{sub}</div>}</div>;
  return (
    <section className="card section" data-testid="inv-pending-summary">
      <h3 style={{ margin: '0 0 8px' }}>{oneClient && clients.length === 1 ? `To receive from ${clients[0].name}` : 'To receive from clients'}</h3>
      <div className="statbar">
        {dated && stat('Pending from before this period', sum(before), `${before.length} invoice(s)`, sum(before) > 0.5 ? 'var(--red)' : undefined)}
        {stat(dated ? 'Pending for this period' : 'Pending (all months)', sum(now), `${now.length} invoice(s)`)}
        {dated && stat('Total to receive', sum(before) + sum(now), 'earlier + this period', 'var(--red)')}
      </div>
      {clients.length > 1 && (
        <>
          <div className="tbl-wrap" style={{ maxHeight: 340, marginTop: 10 }}>
            <table>
              <thead><tr><th>Client</th><th className="num">Invoices</th>{dated && <th className="num">Before this period</th>}<th className="num">{dated ? 'This period' : 'Pending'}</th>{dated && <th className="num">Total to receive</th>}</tr></thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    <td><button type="button" className="link-btn" onClick={() => onClient(c.id)}>{c.name}</button></td>
                    <td className="num">{c.n}</td>
                    {dated && <td className="num">{c.before ? money2(c.before) : '—'}</td>}
                    <td className="num">{c.now ? money2(c.now) : '—'}</td>
                    {dated && <td className="num"><b>{money2(c.before + c.now)}</b></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {clients.length > 10 && <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setAll((v) => !v)}>{all ? 'Show the top 10' : `Show all ${clients.length} clients`}</button>}
        </>
      )}
      {!owed.length && <p className="small-muted" style={{ marginBottom: 0 }}>Nothing is pending for this selection.</p>}
    </section>
  );
}

// HAND LOANS: IN AND OUT BY PERSON, at the top of the Hand loans window (founder 2026-11-30: choose who gave the loan
// and see how much we are paying them). Choose a person and a month and see how much money they put in
// to TeamLink and how much went out of the TeamLink account to them. Rows come from GET /bank/hand-loans (`ledger`):
// statement lines linked to or filed as a hand loan, lines that look like one but are not filed yet, and typed hand
// entries that have no statement line.
import { Fragment, useMemo, useState } from 'react';
import { money2 } from '../invoices/invFormat';
import { oneNamePerPerson, notHandLoan } from './samePerson.js';

const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (k) => (/^\d{4}-\d{2}$/.test(k) ? `${MON3[Number(k.slice(5, 7)) - 1]}-${k.slice(0, 4)}` : k);

const dayName = (d) => { const k = String(d).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(k) ? `${k.slice(8, 10)} ${MON3[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k; };
const totals = (rows) => rows.reduce((t, r) => ({ ...t, [r.dir]: t[r.dir] + r.amount }), { in: 0, out: 0 });
const group = (rows, keyOf) => {
  const m = new Map();
  rows.forEach((r) => { const k = keyOf(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return [...m.entries()].map(([key, list]) => ({ key, n: list.length, ...totals(list) }));
};

export default function PersonInOut({ ledger: all = [], onRemove = null }) {
  const raw = useMemo(() => all.filter((r) => !notHandLoan(r.person)), [all]);
  // one person, one name (the banks spell them many ways)
  const named = useMemo(() => { const one = oneNamePerPerson(raw.map((r) => r.person)); return raw.map((r) => ({ ...r, spelled: r.person, person: one.get(r.person) || r.person })); }, [raw]);
  // founder 2026-12-16 ("remove these from hand loan" - Zepto, Usha Foods ...): someone who never gave us money is not a hand loan. Judged on all
  // dates, so a lender's repayments still show in a month where nothing was received. Nothing is changed in the books.
  const ledger = useMemo(() => { const lenders = new Set(named.filter((r) => r.dir === 'in' && r.amount > 0).map((r) => r.person)); return named.filter((r) => lenders.has(r.person)); }, [named]);
  const paidOnly = useMemo(() => new Set(named.map((r) => r.person)).size - new Set(ledger.map((r) => r.person)).size, [named, ledger]);
  const [person, setPerson] = useState('');
  const [month, setMonth] = useState('');
  const [account, setAccount] = useState('');
  const [guesses, setGuesses] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // founder 2026-12-17: a click on a person shows every entry behind their figures (click again to close)
  const [openPerson, setOpenPerson] = useState('');
  const people = useMemo(() => [...new Set(ledger.map((r) => r.person))].sort((a, b) => a.localeCompare(b)), [ledger]);
  const months = useMemo(() => [...new Set(ledger.map((r) => String(r.date).slice(0, 7)))].sort().reverse(), [ledger]);
  const accounts = useMemo(() => [...new Set(ledger.map((r) => r.account).filter(Boolean))].sort(), [ledger]);

  const rows = ledger.filter((r) => (!person || r.person === person) && (!account || r.account === account) && (guesses || r.how !== 'guess')
    && (!month || String(r.date).slice(0, 7) === month) && (!from || String(r.date).slice(0, 10) >= from) && (!to || String(r.date).slice(0, 10) <= to));
  // one row per person: what they gave us, what we have paid back, what is still to give (never below zero: more paid than received is said apart)
  const byPerson = group(rows, (r) => r.person)
    .map((g) => ({ ...g, pending: Math.max(0, g.in - g.out), extra: Math.max(0, g.out - g.in) }))
    .sort((a, b) => b.pending - a.pending || (b.in + b.out) - (a.in + a.out));
  const t = byPerson.reduce((x, g) => ({ in: x.in + g.in, out: x.out + g.out, pending: x.pending + g.pending }), { in: 0, out: 0, pending: 0 });
  const pick = { padding: '6px 8px', minWidth: 170, width: 'auto', flex: '0 1 260px' };

  return (
    <section className="s6-vars" data-testid="hand-in-out" style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 8px' }}>
        <select value={person} onChange={(e) => setPerson(e.target.value)} style={pick} aria-label="Person">
          <option value="">All persons</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select value={month} onChange={(e) => setMonth(e.target.value)} style={pick} aria-label="Month">
          <option value="">All months</option>
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        <label className="s6-sub" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>From <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
        <label className="s6-sub" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>To <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
        <select value={account} onChange={(e) => setAccount(e.target.value)} style={pick} aria-label="Bank account">
          <option value="">All accounts</option>
          {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <label className="s6-sub" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={guesses} onChange={(e) => setGuesses(e.target.checked)} /> Count lines not filed yet
        </label>
        {(person || month || from || to || account || !guesses) && (
          <button type="button" className="s6-btn sm" onClick={() => { setPerson(''); setMonth(''); setAccount(''); setGuesses(true); setFrom(''); setTo(''); }}>Clear filters</button>
        )}
      </div>
      <div className="s6-stats">
        <div className="s6-stat green"><div className="s6-label">Amount received</div><div className="v s6-green">{money2(t.in)}</div></div>
        <div className="s6-stat"><div className="s6-label">Cleared so far</div><div className="v">{money2(t.out)}</div></div>
        <div className="s6-stat red"><div className="s6-label">Pending to give</div><div className="v s6-red">{money2(t.pending)}</div></div>
      </div>

      {paidOnly > 0 && <div className="s6-sub" style={{ margin: '0 0 8px' }}>{paidOnly} name{paidOnly === 1 ? '' : 's'} we only paid (never received money from) {paidOnly === 1 ? 'is' : 'are'} not listed.</div>}

      <div className="s6-tbl fixed" style={{ maxHeight: 420, overflow: 'auto' }}>
        <table style={{ minWidth: 640 }}>
          <thead><tr><th className="sort">Person</th><th className="num">Amount received</th><th className="num">Cleared so far</th><th className="num">Pending to give</th>{onRemove && <th />}</tr></thead>
          <tbody>
            {byPerson.map((g) => (
              <Fragment key={g.key}>
              <tr onClick={() => setOpenPerson(openPerson === g.key ? '' : g.key)} style={{ cursor: 'pointer' }} title="Click to see the entries">
                <td>
                  <button type="button" aria-expanded={openPerson === g.key} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
                    {openPerson === g.key ? '▾' : '▸'} {g.key}
                  </button>
                </td>
                <td className="num s6-mono s6-green">{g.in ? money2(g.in) : '—'}</td>
                <td className="num s6-mono">{g.out ? money2(g.out) : '—'}</td>
                <td className="num s6-mono s6-red">
                  {g.pending > 0.5 ? money2(g.pending) : '—'}
                  {g.extra > 0.5 && <div className="s6-sub">{money2(g.extra)} paid more than received</div>}
                </td>
                {onRemove && (
                  <td><button type="button" className="s6-btn sm s6-danger" onClick={(e) => { e.stopPropagation(); onRemove([...new Set(ledger.filter((r) => r.person === g.key).map((r) => r.spelled))], g.key); }}>Remove</button></td>
                )}
              </tr>
              {openPerson === g.key && (
                <tr>
                  <td colSpan={onRemove ? 5 : 4} style={{ paddingLeft: 28 }}>
                    <table style={{ width: '100%' }} data-testid="hand-person-lines">
                      <thead><tr><th>Date</th><th>Received / paid</th><th className="num">Amount</th><th>Account</th><th>Bank line</th></tr></thead>
                      <tbody>
                        {rows.filter((r) => r.person === g.key).sort((a, b) => String(b.date).localeCompare(String(a.date))).map((r, i) => (
                          <tr key={`${r.id}-${i}`}>
                            <td style={{ whiteSpace: 'nowrap' }}>{dayName(r.date)}</td>
                            <td>{r.dir === 'in' ? 'Received' : 'Paid back'}{r.how === 'guess' && <span className="s6-sub"> (not filed yet)</span>}</td>
                            <td className={`num s6-mono ${r.dir === 'in' ? 's6-green' : ''}`}>{money2(r.amount)}</td>
                            <td>{r.account || '—'}</td>
                            <td className="s6-sub" style={{ wordBreak: 'break-all' }}>{r.description || r.narration || r.note || 'Typed entry'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
            {!byPerson.length && <tr><td colSpan={onRemove ? 5 : 4} className="bks-empty">Nothing for these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

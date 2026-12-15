// WHOSE MONEY PAID IT (founder 2026-12-01: "Purna, Chitturi Vasu and TeamLink accounts - separate, like the credit card").
// One window with a button per account for the page period: how much went out of it, whom it was paid to and how much,
// and every line with its description and amount. Figures from GET /office-expenses/paid-from. An expense belongs to the
// person in its "Paid by"; with nobody there it was paid from the TeamLink accounts (card spends stay in Credit Card).
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { money2, fmtD, isSender } from './officeUtil';
import { OWN_NAME, OWN_SIDE } from '../bank/ownLine.js';

const OFFICE = 'TeamLink accounts';
const R = (n) => Math.round(n * 100) / 100;
const sum = (l) => R(l.reduce((s, r) => s + Number(r.amount || 0), 0));
export const accountOf = (r) => {
  const p = String(r.paidByPerson || '').trim();
  if (!p) return OFFICE;
  if (/^(chitturi\s+)?vasu/i.test(p)) return 'Chitturi Vasu';
  if (/^purna/i.test(p)) return 'Purna';
  return p;
};
const payee = (r) => r.vendor || r.category || 'Not named';
const MAIN = ['Purna', 'Chitturi Vasu', OFFICE];
// Founder 2026-12-15: when and how much TeamLink paid each of them, from the bank statement. The bank prints the person's
// name its own way ("Koti Purna Chandra S", "Chitturi Vasudeva Ra").
const BANK_NAME = { Purna: /\bpurna/i, 'Chitturi Vasu': /vasudev|\bvasu\b/i };

function Figure({ label, value, sub }) {
  return (
    <div className="stat"><div className="small-muted">{label}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money2(value)}</div><div className="small-muted">{sub}</div></div>
  );
}

export default function PaidFrom({ period, reloadKey, canManage, onAdd, onEdit, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('Purna');
  const [who, setWho] = useState('');
  const [bank, setBank] = useState(null); // { person: hand-loan ledger rows, own: our own account lines }
  useEffect(() => {
    let live = true;
    const own = async () => {
      let all = [];
      for (let page = 1; page <= 10; page += 1) {
        // eslint-disable-next-line no-await-in-loop
        const r = (await api.get('/bank/auto/queue', { params: { search: 'TEAMLINK', pageSize: 200, page } })).data;
        all = all.concat(r.rows || []);
        if (!r.rows?.length || all.length >= r.total) break;
      }
      return all.filter((t) => (OWN_SIDE.test(String(t.description || '')) || t.party === OWN_NAME) && t.matchedType !== 'Invoice')
        .map((t) => ({ id: t.id, date: t.date, dir: t.type === 'Credit' ? 'in' : 'out', amount: Number(t.amount || 0), account: '', description: t.description }));
    };
    Promise.all([api.get('/bank/hand-loans').then((r) => r.data.ledger || []), own()])
      .then(([person, mineOwn]) => { if (live) setBank({ person, own: mineOwn }); })
      .catch(() => { if (live) setBank({ failed: true, person: [], own: [] }); });
    return () => { live = false; };
  }, [reloadKey]);
  useEffect(() => {
    let live = true;
    api.get('/office-expenses/paid-from', { params: { period } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(e.response?.data?.error || 'These figures could not be loaded.'); });
    return () => { live = false; };
  }, [period, reloadKey]);

  const rows = data ? data.rows : [];
  const names = [...new Set([...MAIN, ...rows.map(accountOf)])];
  const mine = useMemo(() => rows.filter((r) => accountOf(r) === tab), [rows, tab]);
  const paid = mine.filter((r) => r.paid);
  const pending = mine.filter((r) => !r.paid);
  const isPerson = tab !== OFFICE;
  const toSend = isPerson && !isSender(tab.replace(/^Chitturi\s+/i, '')) ? paid.filter((r) => !r.settledOn) : null;
  const payees = useMemo(() => {
    const m = new Map();
    mine.forEach((r) => { const k = payee(r); const g = m.get(k) || { name: k, n: 0, paid: 0, pending: 0 }; g.n += 1; g[r.paid ? 'paid' : 'pending'] += Number(r.amount || 0); m.set(k, g); });
    return [...m.values()].sort((a, b) => (b.paid + b.pending) - (a.paid + a.pending));
  }, [mine]);
  const moves = (!bank ? [] : (isPerson ? bank.person.filter((m) => BANK_NAME[tab]?.test(String(m.person || ''))) : bank.own))
    .filter((m) => (!data?.from || m.date >= data.from) && (!data?.to || m.date <= data.to))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const went = moves.filter((m) => m.dir === 'out');
  const came = moves.filter((m) => m.dir === 'in');
  const lines = who ? mine.filter((r) => payee(r) === who) : mine;

  return (
    <Modal title="Paid from: Purna · Chitturi Vasu · TeamLink accounts" note={data ? data.period : null} size="xwide" onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {canManage && <button type="button" className="btn btn-primary" onClick={() => onAdd(tab === OFFICE ? '' : (tab === 'Chitturi Vasu' ? 'Vasu' : tab))}>+ Add expense paid by {tab}</button>}
        </>
      )}>
      {error && <div className="notice red"><span>{error}</span></div>}
      {!data && !error && <p className="small-muted">Loading…</p>}
      {data && (
        <>
          <div role="tablist" aria-label="Account" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {names.map((n) => {
              const l = rows.filter((r) => accountOf(r) === n);
              return (
                <button key={n} type="button" role="tab" aria-selected={tab === n} className={`btn${tab === n ? ' btn-primary' : ''}`} onClick={() => { setTab(n); setWho(''); }}>
                  {n} · {money2(sum(l.filter((r) => r.paid)))}
                </button>
              );
            })}
          </div>
          <div className="statbar">
            <Figure label={`Went out from ${tab} (paid)`} value={sum(paid)} sub={`${paid.length} payment(s)`} />
            <Figure label="Still to be paid" value={sum(pending)} sub={`${pending.length} pending`} />
            <Figure label="Total of these expenses" value={sum(mine)} sub={`${mine.length} expense(s)`} />
            {toSend && <Figure label={`To be sent back to ${tab}`} value={sum(toSend)} sub={`${toSend.length} not yet marked sent`} />}
          </div>
          {(isPerson ? !!BANK_NAME[tab] : true) && (
            <div data-testid="paid-from-bank">
              <h4 style={{ margin: '14px 0 6px' }}>{isPerson ? `When and how much TeamLink paid ${tab}` : `${OWN_NAME}: money in and out of our own accounts`} <span className="small-muted">bank statement</span></h4>
              <div className="statbar">
                <Figure label={isPerson ? `Paid to ${tab}` : 'Went out'} value={sum(went)} sub={`${went.length} time(s)`} />
                <Figure label={isPerson ? `Came in from ${tab}` : 'Came in'} value={sum(came)} sub={`${came.length} time(s)`} />
              </div>
              {!bank && <p className="small-muted">Reading the bank statement…</p>}
              {bank?.failed && <p className="small-muted">The bank statement could not be read with this login.</p>}
              {bank && !bank.failed && !moves.length && <p className="small-muted">No bank line in this period.</p>}
              {moves.length > 0 && (
                <div className="tbl-wrap" style={{ maxHeight: 260 }}>
                  <table>
                    <thead><tr><th>Date</th><th>Paid / received</th><th className="num">Amount</th><th>Bank line</th></tr></thead>
                    <tbody>
                      {moves.map((m) => (
                        <tr key={m.id}>
                          <td style={{ whiteSpace: 'nowrap' }}>{fmtD(m.date)}</td>
                          <td>{m.dir === 'out' ? 'Paid' : 'Came in'}</td>
                          <td className="num" style={{ color: m.dir === 'out' ? 'var(--red)' : 'var(--teal)' }}>{money2(m.amount)}</td>
                          <td style={{ whiteSpace: 'normal' }}>{String(m.description || '—').slice(0, 110)}{m.account ? <div className="small-muted">{m.account}</div> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <h4 style={{ margin: '14px 0 6px' }}>Whom it was paid to, and how much</h4>
          {!payees.length && <p className="small-muted">Nothing for {tab} in this period.</p>}
          {payees.length > 0 && (
            <div className="tbl-wrap" style={{ maxHeight: 230 }}>
              <table>
                <thead><tr><th>Paid to</th><th className="num">Expenses</th><th className="num">Paid</th><th className="num">Pending</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {payees.map((g) => (
                    <tr key={g.name} style={{ cursor: 'pointer', fontWeight: who === g.name ? 700 : 400 }} onClick={() => setWho(who === g.name ? '' : g.name)}>
                      <td style={{ whiteSpace: 'normal' }}>{g.name}</td><td className="num">{g.n}</td><td className="num">{money2(g.paid)}</td><td className="num">{g.pending ? money2(g.pending) : '—'}</td><td className="num">{money2(g.paid + g.pending)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h4 style={{ margin: '16px 0 6px' }}>
            What it was for{who ? ` · ${who}` : ''} <span className="small-muted">{money2(sum(lines))}</span>
            {who && <>{' '}<button type="button" className="link-btn" onClick={() => setWho('')}>Show everyone</button></>}
          </h4>
          <div className="tbl-wrap" style={{ maxHeight: 340 }}>
            <table>
              <thead><tr><th>Date</th><th>Expense</th><th>Paid to</th><th>Description</th><th>Mode</th><th>Status</th><th className="num">Amount</th>{canManage && <th />}</tr></thead>
              <tbody>
                {lines.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtD(r.expenseDate)}</td>
                    <td>{r.expenseCode || '—'}<div className="small-muted">{r.category}</div></td>
                    <td style={{ whiteSpace: 'normal' }}>{r.vendor || '—'}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 220 }}>{r.description || '—'}</td>
                    <td>{r.paymentMode || '—'}</td>
                    <td>{r.paid ? 'Paid' : 'Pending'}{r.settledOn ? <div className="small-muted">sent back {fmtD(r.settledOn)}</div> : null}</td>
                    <td className="num">{money2(r.amount)}</td>
                    {canManage && <td><button type="button" className="btn btn-sm" onClick={() => onEdit(r)}>Edit</button></td>}
                  </tr>
                ))}
                {!lines.length && <tr><td colSpan={canManage ? 8 : 7} className="empty-mini">No expense here in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          {tab === OFFICE && <p className="small-muted" style={{ marginTop: 8 }}>Expenses with no person in “Paid by”. What was bought on the credit card is in the Credit Card window ({money2(data.cardTotal)} in this period).</p>}
        </>
      )}
    </Modal>
  );
}

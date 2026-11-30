// META CHARGES (founder 2026-11-30): WhatsApp messages, WhatsApp calls and Facebook ads, read from Meta and added as
// card expenses. "Check" only reads; "Add" books them; "every day" does it by itself. Super Admin adds / switches on.
// Server: /office-expenses/meta-spend (utils/metaSpend.js).
import { useEffect, useState } from 'react';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { money2, fmtD, todayIso } from './officeUtil';

export default function MetaSpend({ onAdded }) {
  const { user } = useAuth();
  const boss = user?.role === 'SUPER_ADMIN';
  const yesterday = new Date(Date.now() - 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const [state, setState] = useState(null);
  const [from, setFrom] = useState(`${yesterday.slice(0, 7)}-01`);
  const [to, setTo] = useState(yesterday);
  const [seen, setSeen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  useEffect(() => { api.get('/office-expenses/meta-spend').then((r) => setState(r.data)).catch((e) => setError(e.response?.data?.error || 'The Meta connection could not be read.')); }, []);

  const run = async (apply) => {
    setBusy(true); setError(''); setSaid('');
    try {
      const r = await api.post(`/office-expenses/meta-spend/${apply ? 'apply' : 'preview'}`, { from, to });
      setSeen(r.data);
      if (apply) { setSaid(`${r.data.added} expense(s) added, ${r.data.updated} corrected.${r.data.folded ? ` ${r.data.folded} day-by-day entries are now inside the monthly total.` : ''}`); onAdded?.(); }
    } catch (e) { setError(e.response?.data?.error || 'Meta could not be read.'); }
    setBusy(false);
  };
  const daily = async (on) => {
    setBusy(true); setError('');
    try { const r = await api.put('/office-expenses/meta-spend/settings', { auto: on, since: from }); setState(r.data); } catch (e) { setError(e.response?.data?.error || 'That did not save.'); }
    setBusy(false);
  };
  const toAdd = seen ? seen.rows.filter((r) => r.action === 'add' || r.action === 'update').length : 0;

  return (
    <section data-testid="meta-spend" style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <h4 style={{ margin: '0 0 6px' }}>Meta charges: WhatsApp messages, calls and Facebook ads</h4>
      {state && (
        <p className="small-muted" style={{ margin: '0 0 8px' }}>
          WhatsApp: {state.whatsapp ? `${state.whatsapp} business account(s) saved` : <b>not connected (needs the Business Account ID and token)</b>} · Facebook ads: {state.ads ? 'connected' : <b>not connected (Meta ad account)</b>}
          {state.lastRun ? ` · last daily read ${fmtD(state.lastRun)}: ${state.lastResult || ''}` : ''}
        </p>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="small-muted">From <input type="date" value={from} max={yesterday} onChange={(e) => { setFrom(e.target.value); setSeen(null); }} /></label>
        <label className="small-muted">To <input type="date" value={to} max={todayIso()} onChange={(e) => { setTo(e.target.value); setSeen(null); }} /></label>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(false)}>{busy ? 'Reading…' : 'Check what Meta charged'}</button>
        {boss && toAdd > 0 && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => run(true)}>Add / correct {toAdd} expense(s)</button>}
        {boss && state && (
          <label className="small-muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={state.auto} disabled={busy} onChange={(e) => daily(e.target.checked)} /> Add by itself every day{state.auto && state.since ? ` (from ${fmtD(state.since)})` : ' (from the From date)'}
          </label>
        )}
      </div>
      {error && <div className="notice red" style={{ marginTop: 8 }}><span>{error}</span></div>}
      {said && <div className="notice" style={{ marginTop: 8 }}><span>{said}</span></div>}
      {seen && (
        <>
          {seen.problems.map((p) => <div key={p} className="notice red" style={{ marginTop: 8 }}><span>{p}</span></div>)}
          {seen.typed.length > 0 && (
            <div className="notice" style={{ marginTop: 8 }}>
              <span>Already typed by hand for these dates (check so the same money is not counted twice): {seen.typed.map((x) => `${x.expenseCode || ''} ${fmtD(x.date)} ${money2(x.amount)}`).join('; ')}</span>
            </div>
          )}
          <p style={{ margin: '8px 0' }}>Meta reports <b>{money2(seen.total)}</b> (before tax) from {fmtD(seen.from)} to {fmtD(seen.to)}.</p>
          {seen.rows.length > 0 && (
            <div className="tbl-wrap" style={{ maxHeight: 260 }}>
              <table>
                <thead><tr><th>Month</th><th>What</th><th className="num">Amount</th><th>Currency</th><th>Expense</th></tr></thead>
                <tbody>{seen.rows.map((r) => <tr key={r.key}><td>{fmtD(r.from)} – {fmtD(r.date)}</td><td>{r.source}</td><td className="num">{r.amount.toFixed(2)}</td><td>{r.currency}</td><td>{[r.action, r.expenseCode, r.replaces ? `replaces ${r.replaces} day entries` : null].filter(Boolean).join(' · ')}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

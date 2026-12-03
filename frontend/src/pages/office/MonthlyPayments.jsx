// MONTHLY PAYMENTS (founder 2026-11-30): what has to be paid in a month - base, GST, TDS, amount - before any statement
// is imported, and Paid / Pending as the payments arrive. The list can be read from the Office Expenditure Tracker
// workbook and changed here. Server: /office-expenses/monthly-plan (utils/monthlyPlan.js).
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { money2, fmtD } from './officeUtil';

const nowMonth = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
const tone = { Paid: 'priority-low', 'Part paid': 'priority-medium', Pending: 'priority-high' };

function Editor({ items, onSave, onCancel, busy }) {
  const [list, setList] = useState(items);
  const set = (i, patch) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  // a changed amount or rate works the GST / TDS out again
  const money = (i, patch) => set(i, { ...patch, gst: '', tds: '' });
  const net = (x) => { const b = Number(x.base) || 0; const g = x.gst !== '' && x.gst != null ? Number(x.gst) : (b * (Number(x.gstRate) || 0)) / 100; const t = x.tds !== '' && x.tds != null ? Number(x.tds) : (b * (Number(x.tdsRate) || 0)) / 100; return b + g - t; };
  const n = { width: 100 };
  return (
    <>
      <div className="tbl-wrap" style={{ maxHeight: 420 }}>
        <table>
          <thead><tr><th>Use</th><th>Category</th><th>Paid to</th><th>Amount before GST</th><th>GST %</th><th>TDS %</th><th>Day</th><th>Every</th><th>From month</th><th className="num">To pay</th><th /></tr></thead>
          <tbody>
            {list.map((x, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <tr key={x.id || i} style={x.active ? undefined : { opacity: 0.55 }}>
                <td><input type="checkbox" aria-label={`Use ${x.category}`} checked={x.active !== false} onChange={(e) => set(i, { active: e.target.checked })} /></td>
                <td><input aria-label="Category" style={{ width: 130 }} value={x.category} onChange={(e) => set(i, { category: e.target.value })} />{x.lastSeen && <div className="small-muted">last in sheet {x.lastSeen}</div>}</td>
                <td><input aria-label="Paid to" style={{ width: 150 }} value={x.vendor} onChange={(e) => set(i, { vendor: e.target.value })} /></td>
                <td><input aria-label="Amount before GST" type="number" min="0" step="0.01" style={n} value={x.base} onChange={(e) => money(i, { base: e.target.value })} /></td>
                <td><input aria-label="GST percent" type="number" min="0" step="0.01" style={{ width: 62 }} value={x.gstRate} onChange={(e) => money(i, { gstRate: e.target.value })} /></td>
                <td><input aria-label="TDS percent" type="number" min="0" step="0.01" style={{ width: 62 }} value={x.tdsRate} onChange={(e) => money(i, { tdsRate: e.target.value })} /></td>
                <td><input aria-label="Day of month" type="number" min="1" max="31" style={{ width: 56 }} value={x.day} onChange={(e) => set(i, { day: e.target.value })} /></td>
                <td>
                  <select aria-label="How often" value={x.every} onChange={(e) => set(i, { every: Number(e.target.value) })}>
                    <option value={1}>Month</option><option value={2}>2 months</option><option value={3}>3 months</option><option value={6}>6 months</option><option value={12}>Year</option>
                  </select>
                </td>
                <td><input aria-label="From month" type="month" value={x.from} onChange={(e) => set(i, { from: e.target.value })} /></td>
                <td className="num">{money2(net(x))}</td>
                <td><button type="button" className="btn btn-sm" onClick={() => setList((l) => l.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan="11" className="empty-mini">No monthly payment yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" className="btn btn-sm" onClick={() => setList((l) => [...l, { category: '', vendor: '', base: '', gstRate: 0, gst: '', tdsRate: 0, tds: '', day: 1, every: 1, from: nowMonth(), active: true }])}>+ Add a payment</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-sm" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onSave(list)}>Save the list</button>
      </div>
    </>
  );
}

export default function MonthlyPayments({ canManage, onClose }) {
  const [month, setMonth] = useState(nowMonth());
  const [show, setShow] = useState('all'); // all | monthly | yearly (founder 2026-12-03)
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null); // the list being changed
  const [said, setSaid] = useState('');
  const [fromSheet, setFromSheet] = useState(null); // multi-month payments read from the sheet, saved with the list
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setError('');
    api.get('/office-expenses/monthly-plan', { params: { month } }).then((r) => setData(r.data)).catch((e) => setError(e.response?.data?.error || 'The monthly payments could not be loaded.'));
  }, [month]);
  useEffect(load, [load]);

  const readFile = (file) => {
    if (!file) return;
    setError(''); setSaid(''); setBusy(true);
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        const r = await api.post('/office-expenses/monthly-plan/read', { file: String(fr.result).split(',').pop() });
        setEdit(r.data.items);
        setFromSheet(r.data.spread || []);
        setSaid(`${r.data.items.length} monthly payment(s) and ${(r.data.spread || []).length} payment(s) covering several months read from the sheet (${r.data.oneTime} single-month one-time rows left out). Check them and press Save the list.`);
      } catch (e) { setError(e.response?.data?.error || 'The sheet could not be read.'); }
      setBusy(false);
    };
    fr.readAsDataURL(file);
  };
  const save = async (list) => {
    setBusy(true); setError('');
    try { await api.put('/office-expenses/monthly-plan', { items: list, ...(fromSheet ? { spread: fromSheet } : {}) }); setEdit(null); setFromSheet(null); setSaid('Saved.'); load(); } catch (e) { setError(e.response?.data?.error || 'That did not save.'); }
    setBusy(false);
  };
  const t = data?.totals;
  const everyOf = new Map((data?.items || []).map((x) => [x.id, Number(x.every) || 1]));
  const shownRows = (data?.rows || []).filter((r) => show === 'all' || (show === 'yearly' ? everyOf.get(r.id) === 12 : (everyOf.get(r.id) || 1) === 1));
  const shownShares = show === 'monthly' ? [] : (data?.shares || []).filter((x) => show === 'all' || Number(x.months) === 12);
  const stat = (label, v, sub, color) => <div className="stat"><div className="small-muted">{label}</div><div style={{ fontSize: 20, fontWeight: 700, color }}>{money2(v)}</div>{sub && <div className="small-muted">{sub}</div>}</div>;

  return (
    <Modal title="Monthly payments" note="What has to be paid in a month, and what is already paid" size="xwide" onClose={onClose}
      footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <label className="small-muted">Month <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        <label className="small-muted">Show{' '}
          <select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="all">All payments</option>
            <option value="monthly">Monthly payments only</option>
            <option value="yearly">Yearly payments only</option>
          </select>
        </label>
        <span style={{ flex: 1 }} />
        {canManage && !edit && <button type="button" className="btn btn-sm" disabled={!data} onClick={() => { setSaid(''); setEdit(data.items); }}>Change the list</button>}
        {canManage && (
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
            Read from the tracker Excel
            <input type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={(e) => { readFile(e.target.files[0]); e.target.value = ''; }} />
          </label>
        )}
      </div>
      {error && <div className="notice red"><span>{error}</span></div>}
      {said && <div className="notice"><span>{said}</span></div>}
      {!data && !error && <p className="small-muted">Loading…</p>}
      {edit && <Editor key={said} items={edit} busy={busy} onSave={save} onCancel={() => { setEdit(null); setFromSheet(null); setSaid(''); }} />}
      {data && !edit && (
        <>
          <div className="statbar">
            {stat('To pay this month', t.expected, `before GST ${money2(t.base)} + GST ${money2(t.gst)} − TDS ${money2(t.tds)}`)}
            {stat('Paid', t.paid, null, 'var(--teal)')}
            {stat('Pending', t.pending, null, t.pending > 0.5 ? 'var(--red)' : undefined)}
            {stat('This month’s expense (spread)', t.monthCost, `monthly payments + ${money2(t.share)} share of multi-month ones`)}
            {stat('All expenses in the books', t.booked, `${t.bookedCount} entr${t.bookedCount === 1 ? 'y' : 'ies'} dated this month`)}
          </div>
          <div className="tbl-wrap" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>Due</th><th>Payment</th><th className="num">Before GST</th><th className="num">GST</th><th className="num">TDS</th><th className="num">To pay</th><th className="num">Paid</th><th>Status</th><th>Paid by which entry</th></tr></thead>
              <tbody>
                {shownRows.map((r) => (
                  <tr key={r.id}>
                    <td className="small-muted">{r.day}</td>
                    <td><b>{r.category}</b>{r.vendor && <div className="small-muted">{r.vendor}</div>}</td>
                    <td className="num">{money2(r.base)}</td><td className="num">{r.gst ? money2(r.gst) : '—'}</td><td className="num">{r.tds ? money2(r.tds) : '—'}</td>
                    <td className="num"><b>{money2(r.net)}</b></td><td className="num">{r.paid ? money2(r.paid) : '—'}</td>
                    <td><span className={`status ${tone[r.status]}`}>{r.status}</span></td>
                    <td className="small-muted">{r.matches.map((m) => `${m.code || 'bank line (not filed)'} · ${fmtD(m.date)} · ${money2(m.amount)}`).join('; ') || '—'}</td>
                  </tr>
                ))}
                {!shownRows.length && <tr><td colSpan="9" className="empty-mini">{data.items.length ? (show === 'yearly' ? 'No yearly payment is due in this month.' : 'Nothing is due in this month.') : 'The list is empty. Press “Read from the tracker Excel”, or “Change the list” to add payments.'}</td></tr>}
              </tbody>
            </table>
          </div>
          {shownShares.length > 0 && (
            <>
              <h4 style={{ margin: '14px 0 6px' }}>Payments covering several months · this month’s share {money2(t.share)}</h4>
              <div className="tbl-wrap" style={{ maxHeight: 300 }}>
                <table>
                  <thead><tr><th>Payment</th><th>Paid on</th><th className="num">Paid</th><th>Covers</th><th>This is month</th><th className="num">This month’s share</th></tr></thead>
                  <tbody>{shownShares.map((x) => (
                    <tr key={x.id}><td><b>{x.category}</b>{x.vendor && <div className="small-muted">{x.vendor}</div>}</td><td>{fmtD(x.paidOn)}</td><td className="num">{money2(x.net)}</td><td>{x.months} months ({x.from} to {x.until})</td><td>{x.month} of {x.months}</td><td className="num">{money2(x.monthly)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          {show !== 'yearly' && data.others.length > 0 && (
            <>
              <h4 style={{ margin: '14px 0 6px' }}>Other expenses of this month, not on the list · {money2(t.others)}</h4>
              <div className="tbl-wrap" style={{ maxHeight: 260 }}>
                <table>
                  <thead><tr><th>Date</th><th>Expense</th><th>Category</th><th>Paid to</th><th className="num">Amount</th></tr></thead>
                  <tbody>{data.others.map((x) => <tr key={x.code || `${x.date}${x.amount}`}><td>{fmtD(x.date)}</td><td>{x.code || '—'}</td><td>{x.category}</td><td>{x.vendor || '—'}</td><td className="num">{money2(x.amount)}</td></tr>)}</tbody>
                </table>
              </div>
            </>
          )}
          <p className="small-muted" style={{ marginBottom: 0 }}>A payment counts for its own month first; when that month is done, for an earlier month still open; for the next month only when nothing earlier is open.</p>
        </>
      )}
    </Modal>
  );
}

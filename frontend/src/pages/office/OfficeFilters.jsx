// THE FILTERS BAR + SUMMARY CARDS of Office & Accounts (Accounts spec S1.3;
// Office spec P1, 2026-10-05: the bar holds filters only, every figure is a card).
//
// One set of filters for the whole page — Period (the shared Accounts period
// picker), Search, Category, Vendor, GST on the bill, Status and Payment mode.
// They drive the Expenses & Bills table, these chips and the GST position; the
// API applies the very same tests to all three (routes/office.js
// ledgerFilter()), so the chips always equal the table's TOTAL row.
// Options are counted on the server against the other filters (the cascading
// filter rule) and options with no rows are hidden.
import { useEffect, useRef, useState } from 'react';
import PeriodPicker, { ALL_TIME, isAllTime, periodText } from '../../components/accounts/PeriodPicker.jsx';
import { FacetSelect } from '../../components/ui/ListPageHeader.jsx';
import FilterChips from '../../components/FilterChips.jsx';
import MultiPick from '../../components/MultiPick.jsx';
import Modal from '../../components/Modal.jsx';
import { money, currentMonthSel } from './officeUtil';
import usePnl from './usePnl.js';
import { monthsReceived } from '../invoices/receivedMonths.js';
import api from '../../api';
import './officefilters.css';

const VIEW_KEY = 'oe-month-view';

export const OFFICE_BLANK = {
  q: '', category: '', vendor: '', gst: '', status: '', mode: '', source: '', repeats: '', hsn: '', state: '', client: '',
};
export const officeFiltersOn = (f, pv) => !isAllTime(pv) || Object.keys(OFFICE_BLANK).some((k) => String(f[k] || '').trim());

// The API params for the page filters (ledger + overview read the same names).
export function officeParams(f, pv) {
  const v = (x) => (String(x || '').trim() ? String(x).trim() : undefined);
  return {
    q: v(f.q),
    category: v(f.category),
    vendor: v(f.vendor),
    gst: v(f.gst),
    status: v(f.status),
    mode: v(f.mode),
    source: v(f.source),
    repeats: v(f.repeats),
    hsn: v(f.hsn),
    state: v(f.state),
    client: v(f.client),
    // founder 2026-12-08: one month with no split = "This month": counted by the day it was paid
    dateBy: !isAllTime(pv) && !v(f.repeats) && String(pv.from).slice(0, 7) === String(pv.to).slice(0, 7) ? 'paid' : undefined,
    from: isAllTime(pv) ? undefined : pv.from,
    to: isAllTime(pv) ? undefined : pv.to,
  };
}

const opts = (list, labelOf) => (list || []).map((o) => ({ value: o.value, label: labelOf ? labelOf(o) : (o.label || o.value), count: o.n }));

// Category / Vendor / Payment mode take SEVERAL at once (founder 2026-12-03). The value stays one string, "A|B",
// which the API already reads as a list.
const many = (v) => String(v || '').split('|').filter(Boolean);
function ManySelect({
  label, allLabel, value, onChange, options, loading,
}) {
  return (
    <div className="lph-facet">
      <span className="lph-facet-lbl">{label}</span>
      <MultiPick bulk value={many(value)} onChange={(v) => onChange(v.join('|'))} placeholder={allLabel} loading={loading}
        options={(options || []).map((o) => ({ value: o.value, label: `${o.label} (${o.count})` }))}
        labelOf={(v) => v} />
    </div>
  );
}

export function OfficeFilterBar({
  f, setF, pv, setPv, facets,
}) {
  const set = (patch) => setF({ ...f, ...patch });
  const fc = facets || {};
  const labelOf = (key, val) => ((fc[key] || []).find((o) => o.value === val) || {}).label || val;
  const chips = [
    !isAllTime(pv) && { key: 'period', label: 'Period', value: periodText(pv), onRemove: () => setPv(ALL_TIME) },
    f.q.trim() && { key: 'q', label: 'Search', value: f.q.trim(), onRemove: () => set({ q: '' }) },
    f.category && { key: 'category', label: 'Category', value: many(f.category).join(', '), onRemove: () => set({ category: '' }) },
    f.client && { key: 'client', label: 'Client', value: many(f.client).map((id) => labelOf('client', id)).join(', '), onRemove: () => set({ client: '' }) },
    f.vendor && { key: 'vendor', label: 'Vendor', value: many(f.vendor).join(', '), onRemove: () => set({ vendor: '' }) },
    f.gst && { key: 'gst', label: 'GST on the bill', value: labelOf('gst', f.gst), onRemove: () => set({ gst: '' }) },
    f.status && { key: 'status', label: 'Status', value: labelOf('status', f.status), onRemove: () => set({ status: '' }) },
    f.mode && { key: 'mode', label: 'Payment mode', value: many(f.mode).join(', '), onRemove: () => set({ mode: '' }) },
    f.hsn && { key: 'hsn', label: 'HSN / SAC', value: many(f.hsn).join(', '), onRemove: () => set({ hsn: '' }) },
    f.state && { key: 'state', label: 'State', value: many(f.state).join(', '), onRemove: () => set({ state: '' }) },
    f.source && { key: 'source', label: 'Source', value: labelOf('source', f.source), onRemove: () => set({ source: '' }) },
    f.repeats && { key: 'repeats', label: 'Monthly / One-time', value: f.repeats === 'NotYearly' ? 'Average monthly (yearly split)' : labelOf('repeats', f.repeats), onRemove: () => set({ repeats: '' }) },
  ].filter(Boolean);
  const on = chips.length > 0;
  // ONE filter with two readings of a month (founder 2026-12-03):
  //   This month      - what was actually paid in it, a yearly payment in full;
  //   Average monthly - a yearly payment split by 12, so each month shows its share (NotYearly + the shares, server side).
  const [, mFrom, mTo] = currentMonthSel().split(':');
  const oneMonth = !isAllTime(pv) && String(pv.from).slice(0, 7) === String(pv.to).slice(0, 7);
  const view = f.repeats === 'NotYearly' ? 'average' : (oneMonth && !f.repeats ? 'actual' : '');
  const pickView = (v) => {
    if (v && !oneMonth) setPv({ from: mFrom, to: mTo, preset: 'custom' });
    if (!v) setPv(ALL_TIME);
    set({ repeats: v === 'average' ? 'NotYearly' : '' });
    // founder 2026-12-07: the reading picked here is kept when another month is picked
    try { localStorage.setItem(VIEW_KEY, v || ''); } catch { /* private mode */ }
  };
  // Picking ONE month shows each yearly bill's share of that month at once (founder 2026-12-05); "This month" above still
  // shows what was actually paid. All time cannot be split, so the split view is dropped there.
  const pickPeriod = (v) => {
    setPv(v);
    if (isAllTime(v)) { if (f.repeats === 'NotYearly') set({ repeats: '' }); return; }
    let kept = '';
    try { kept = localStorage.getItem(VIEW_KEY) || ''; } catch { kept = ''; }
    if (!f.repeats && kept !== 'actual' && String(v.from).slice(0, 7) === String(v.to).slice(0, 7)) set({ repeats: 'NotYearly' });
  };
  const clearAll = () => { setF(OFFICE_BLANK); setPv(ALL_TIME); };
  return (
    <div className="ofb" role="search" aria-label="Filters for the whole page">
      <label className="lph-facet" style={{ maxWidth: 420, marginBottom: 10 }}>
        <span className="lph-facet-lbl">This month / Average monthly</span>
        <select value={view} onChange={(e) => pickView(e.target.value)}>
          <option value="">All payments (as paid)</option>
          <option value="actual">This month &mdash; payments made in the month (yearly in full)</option>
          <option value="average">Average monthly &mdash; yearly payments split by 12</option>
        </select>
      </label>
      <div className="ofb-grid">
        <div className="ofb-period"><PeriodPicker value={pv} onChange={pickPeriod} /></div>
        <ManySelect label="Category" allLabel="All categories" value={f.category} onChange={(v) => set({ category: v })} options={opts(fc.category)} loading={!facets} />
        <ManySelect label="Client" allLabel="All clients" value={f.client} onChange={(v) => set({ client: v })} options={opts(fc.client)} loading={!facets} />
        <ManySelect label="Vendor" allLabel="All vendors" value={f.vendor} onChange={(v) => set({ vendor: v })} options={opts(fc.vendor)} loading={!facets} />
        <label className="lph-facet ofb-q">
          <span className="lph-facet-lbl">Search</span>
          <input type="search" value={f.q} placeholder="Expense ID, bill no, vendor, category…" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FacetSelect label="GST on the bill" allLabel="All bills" value={f.gst} onChange={(v) => set({ gst: v })} options={opts(fc.gst)} loading={!facets}
          title="With GST · Without GST · Vendor GSTIN missing (GST on the bill, no valid vendor GSTIN) · Vendor GSTIN available" />
        <FacetSelect label="Status" allLabel="All" value={f.status} onChange={(v) => set({ status: v })} options={opts(fc.status)} loading={!facets} />
        <ManySelect label="Payment mode" allLabel="All payment modes" value={f.mode} onChange={(v) => set({ mode: v })} options={opts(fc.mode)} loading={!facets} />
        <ManySelect label="State (vendor)" allLabel="All states" value={f.state} onChange={(v) => set({ state: v })} options={opts(fc.state)} loading={!facets} />
        <FacetSelect label="Source" allLabel="All sources" value={f.source} onChange={(v) => set({ source: v })} options={opts(fc.source)} loading={!facets} />
        {/* Repeats every month / year, or paid once (founder 2026-11-26) */}
        <label className="lph-facet">
          {/* a plain list: "Yearly payment" is offered even when nothing is yearly yet (founder 2026-12-03) */}
          <span className="lph-facet-lbl">Monthly / One-time</span>
          <select value={f.repeats === 'NotYearly' ? '' : (f.repeats || '')} onChange={(e) => set({ repeats: e.target.value })}>
            <option value="">All (monthly, yearly and one-time)</option>
            {[['Monthly', 'Monthly payment'], ['Yearly', 'Yearly payment'], ['One-time', 'One-time (paid once)'],
              ...(fc.repeats || []).filter((o) => !['Monthly', 'One-time', 'Yearly'].includes(o.value)).map((o) => [o.value, o.label || o.value])].map(([v, l]) => {
              const n = (fc.repeats || []).find((o) => o.value === v)?.n;
              return <option key={v} value={v}>{!facets ? l : `${l} (${n || 0})`}</option>;
            })}
          </select>
        </label>
      </div>
      <FilterChips filters={chips} onClearAll={on ? clearAll : undefined} />
    </div>
  );
}

// THE SUMMARY CARDS (Office spec P1.2, 2026-10-05) — every figure of the top
// area, once, in one grid of equal cards. The numbers are the server's, as
// they were on the old chips: `kpi` is ledgerTotals() of the bills matching
// the page filters (= the table's TOTAL row), `recon` is officeFacts() of the
// same bills (its invoice side follows the period), and `balances` are the two
// portal balances typed in by hand for the period (GET /portals).
// A card that stands for a set of bills opens it in the table.
function BalanceCard({
  label, value, portalName, canEdit, onSave,
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const empty = value == null;
  const tip = `Typed in by you from the ${portalName}, for this period. Nothing is fetched: this app has no connection to the ${portalName}.`;
  const save = async (val) => {
    setBusy(true); setErr('');
    try { await onSave(val); setOpen(false); } catch (e) { setErr(e.response?.data?.error || 'Could not save. Try again.'); }
    setBusy(false);
  };
  return (
    <div className="ofk-wrap" ref={box} role="listitem">
      <button
        type="button"
        className={`ofk-i ofk-go${empty ? ' ofk-empty' : ''}`}
        title={tip}
        onClick={() => { if (!canEdit) return; setV(empty ? '' : String(value)); setOpen(!open); }}
        disabled={!canEdit && empty}
        aria-expanded={canEdit ? open : undefined}
      >
        <span className="ofk-l">{label}</span>
        <span className="ofk-v">{empty ? 'Not entered' : money(value)}</span>
        <span className="ofk-s">{empty ? (canEdit ? 'Tap to add' : 'Not entered yet') : (canEdit ? 'Tap to change' : 'Typed in by hand')}</span>
      </button>
      {open && (
        <div className="ofk-pop" role="dialog" aria-label={label}>
          <div className="ofk-pop-t">{label}</div>
          <input type="number" step="0.01" autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="₹ as the portal shows it"
            onKeyDown={(e) => { if (e.key === 'Enter' && v !== '') save(v); }} aria-label={`${label} in rupees`} />
          {err && <div className="error-text" style={{ fontSize: 12, marginTop: 4 }}>{err}</div>}
          <div className="ofk-pop-a">
            {!empty && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => save('')}>Clear</button>}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || v === ''} onClick={() => save(v)}>Save</button>
          </div>
        </div>
      )}
    </div>
  );
}

// A typed list of GST amounts (date, details, GST): "Other incomes GST" and "GST paid to government" (founder 2026-12-18 / 2026-12-19).
// entries = the whole list; inPeriod = those inside the chosen period (they are the ones the card adds up).
function TypedGstModal({ title, intro, path, entries, inPeriod, reload, onClose, noun }) {
  const [form, setForm] = useState({ date: '', text: '', amount: '' });
  const [msg, setMsg] = useState('');
  const [file, setFile] = useState(null); // the proof chosen with a new entry
  const [fileKey, setFileKey] = useState(0);
  const [editing, setEditing] = useState(null); // the id of the entry being changed in the form above
  function edit(x) {
    setMsg(''); setEditing(x.id);
    setForm({ date: String(x.date).slice(0, 10), text: x.text || '', amount: String(x.amount) });
  }
  function cancelEdit() { setEditing(null); setForm({ date: '', text: '', amount: '' }); setFile(null); setFileKey((k) => k + 1); setMsg(''); }
  const proofUrl = (x) => (x.billId ? `/office-expenses/${x.billId}/proof` : `${path}/${x.id}/proof`);
  async function attach(x, f) {
    if (!f) return;
    setMsg('');
    const fd = new FormData(); fd.append('file', f);
    try { await api.post(x.billId ? `${proofUrl(x)}?keepStatus=1` : proofUrl(x), fd); await reload(); } catch (err) { setMsg(err.response?.data?.error || 'The proof could not be attached.'); }
  }
  async function view(x) {
    setMsg('');
    try {
      const r = await api.get(`${proofUrl(x)}/file`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a'); a.href = url; a.download = x.proof.name || 'proof'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch { setMsg('The proof could not be opened.'); }
  }
  async function add(e) {
    e.preventDefault(); setMsg('');
    let entry;
    try { entry = (await (editing ? api.patch(`${path}/${editing}`, form) : api.post(path, form))).data.entry; setForm({ date: '', text: '', amount: '' }); setEditing(null); } catch (err) { setMsg(err.response?.data?.error || 'Could not save - try again.'); return; }
    if (file) { await attach(entry, file); setFile(null); setFileKey((k) => k + 1); } else await reload();
  }
  async function remove(x) {
    const ask = x.auto ? `Remove ₹${x.amount} from this list? The bill stays in Office & Expenses.` : null;
    if (!window.confirm(ask || `Delete this ${noun} (${String(x.date).slice(0, 10)}${x.text ? `: ${x.text.slice(0, 40)}` : ''}, ₹${x.amount})? This cannot be undone.`)) return;
    setMsg('');
    try { await api.delete(`${path}/${x.id}`); if (editing === x.id) cancelEdit(); await reload(); } catch (err) { setMsg(err.response?.data?.error || 'Could not delete.'); }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <p className="small-muted" style={{ marginTop: 0 }}>{intro}</p>
      <form onSubmit={add} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '0 0 10px' }} data-testid="typedgst-form">
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Date
          <input type="date" value={form.date} onChange={(e) => setForm((v) => ({ ...v, date: e.target.value }))} required aria-label="Date" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3, flex: '1 1 200px' }}>Details
          <input type="text" value={form.text} maxLength={300} onChange={(e) => setForm((v) => ({ ...v, text: e.target.value }))} placeholder="Type anything" aria-label="Details" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>GST ₹
          <input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm((v) => ({ ...v, amount: e.target.value }))} required style={{ width: 130 }} aria-label="GST amount" />
        </label>
        <label className="small-muted" style={{ display: 'grid', gap: 3 }}>Proof (PDF / Word / JPG / PNG)
          <input key={fileKey} type="file" accept=".doc,.docx,.pdf,.png,.jpg,.jpeg" onChange={(e) => setFile((e.target.files && e.target.files[0]) || null)} aria-label="Proof" />
        </label>
        <button type="submit" className="btn btn-primary btn-sm">{editing ? 'Save changes' : 'Add'}</button>
        {editing && <button type="button" className="btn btn-sm" onClick={cancelEdit}>Cancel</button>}
      </form>
      {msg && <div className="error-text" style={{ margin: '0 0 8px' }}>{msg}</div>}
      {!entries.length ? <p className="small-muted">Nothing typed yet.</p> : (
        <div className="ofk-tbl">
          <table className="table">
            <thead><tr><th>Date</th><th>Details</th><th>GST</th><th>In this period</th><th>Proof</th><th /></tr></thead>
            <tbody>
              {entries.map((x) => (
                <tr key={x.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{String(x.date).slice(0, 10)}</td><td>{x.text || '—'}</td><td>{money(x.amount)}</td>
                  <td>{inPeriod.includes(x) ? 'Yes' : 'No'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {x.proof && <button type="button" className="btn btn-sm" onClick={() => view(x)}>View</button>}{' '}
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>{x.proof ? 'Replace' : 'Attach proof'}
                      <input type="file" hidden accept=".doc,.docx,.pdf,.png,.jpg,.jpeg" onChange={(e) => { attach(x, e.target.files && e.target.files[0]); e.target.value = ''; }} />
                    </label>
                  </td>
                  <td>{x.auto ? <span style={{ whiteSpace: 'nowrap' }}><span className="small-muted">automatic</span>{' '}<button type="button" className="btn btn-sm" onClick={() => remove(x)}>Delete</button></span> : <span style={{ whiteSpace: 'nowrap' }}><button type="button" className="btn btn-sm" onClick={() => edit(x)}>Edit</button>{' '}<button type="button" className="btn btn-sm" onClick={() => remove(x)}>Delete</button></span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function OfficeCards({
  kpi, recon, balances, canManage, onSaveBalance, f, setF, onJump, from, to, plain, bills,
}) {
  const pnl = usePnl(from || '', to || '');
  // Received from clients (founder 2026-12-16: "received from clients amounts kuda ravali"): ALL the money that came from clients in the period, by the
  // day it came (older invoices too) - the Accounts Dashboard's figure. Hidden when this login may not read it.
  const [recv, setRecv] = useState(null);
  const [joins, setJoins] = useState(null); // founder 2026-12-17: "candidates joined clients" - who joined, client by client
  useEffect(() => {
    let live = true;
    setRecv(null);
    setJoins(null);
    // founder 2026-12-16: "56.69 dashboard lo petu": the SAME figure as the Invoices page - each month's own total (payments recorded + bank money on a client's invoice
    // + advances, each bank line once), added up over the period (April of this financial year to today when no dates are set).
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const fy = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`;
    Promise.all([api.get('/invoices/register', { params: { period: 'all' } }), api.get('/bank/client-payment/advances').catch(() => ({ data: { lines: [] } }))])
      .then(([reg, adv]) => {
        if (!live) return;
        const rows = (reg.data.rows || []).filter((r) => r.status !== 'Cancelled');
        setRecv(monthsReceived(rows, adv.data.lines || [], from || fy, to || today));
        // joined in the period (joining date): invoiced ones and those the ATS shows joined with no invoice yet; dropped ones left out; each person once
        const a = from || fy; const b = to || today;
        const seen = new Set(); const by = new Map();
        [...rows.map((r) => ({ ...r, name: r.candidateName, billed: true })), ...((reg.data.noInvoice && reg.data.noInvoice.rows) || [])].forEach((r) => {
          const day = String(r.joiningDate || '').slice(0, 10);
          if (!day || day < a || day > b || r.leftAfterJoining || /drop|left/i.test(String(r.joiningStatus || ''))) return;
          const key = r.candidateId || `${r.name}|${r.client}`;
          if (!r.name || seen.has(key)) return;
          seen.add(key);
          const c = by.get(r.client) || { client: r.client, people: [] };
          c.people.push({ name: r.name, day, billed: !!r.billed });
          by.set(r.client, c);
        });
        setJoins({ total: seen.size, clients: [...by.values()].sort((x, y) => y.people.length - x.people.length || String(x.client).localeCompare(String(y.client))) });
      }).catch(() => { if (live) setRecv(null); });
    return () => { live = false; };
  }, [from, to]);
  const [gstList, setGstList] = useState(null); // 'IGST' | 'CGST' | 'SGST'
  const [cashList, setCashList] = useState(false);
  // founder 2026-12-18: the 4 GST boxes - "other incomes GST" is TYPED by hand (date, details, GST); the entries inside the period are added to the GST to pay.
  const [otherGst, setOtherGst] = useState([]);
  const [otherOpen, setOtherOpen] = useState(false);
  const loadOther = () => api.get('/other-income-gst').then((r) => setOtherGst(r.data.entries || [])).catch(() => setOtherGst([]));
  useEffect(() => { loadOther(); }, []);
  // founder 2026-12-19: the GST already paid to the government is typed in too; it is taken off the GST to pay
  const [govPaid, setGovPaid] = useState([]);
  const [govOpen, setGovOpen] = useState(false);
  const loadGov = () => api.get('/gst-paid-govt').then((r) => setGovPaid(r.data.entries || [])).catch(() => setGovPaid([]));
  useEffect(() => { loadGov(); }, []);
  // founder 2026-12-17: "star power separate ga oka box lo" - every time money came from Star Powerz, from the bank statement
  const [star, setStar] = useState(null);
  useEffect(() => {
    let live = true;
    setStar(null);
    api.get('/bank/auto/queue', { params: { search: 'STAR POWERZ', pageSize: 100 } }).then((r) => {
      if (!live) return;
      const list = (r.data.rows || []).filter((t) => t.type === 'Credit' && (!from || (String(t.date).slice(0, 10) >= from && String(t.date).slice(0, 10) <= to)))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      setStar(list);
    }).catch(() => { if (live) setStar(null); });
    return () => { live = false; };
  }, [from, to]);
  const [openLists, setOpenLists] = useState({}); // founder 2026-12-17: every long list has its own "See the list / Hide list"
  if (!kpi || !recon) return <div className="small-muted"><span className="oe-spin oe-spin-sm" aria-hidden="true" /> Loading…</div>;
  const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
  // each bill under the GST / TDS card: what was paid to it, and when
  const billLines = (list, key, label) => (list || []).map((b) => [`· ${b.date} ${b.who} (${b.code})`, `${label} ${money(b[key])} · ${b.paid ? `paid ${money(b.net)}${b.paidOn ? ` on ${String(b.paidOn).slice(0, 10)}` : ''}` : `NOT paid (${money(b.net)})`}`]);
  const show = (patch) => { setF({ ...f, ...patch }); if (onJump) onJump(); };
  const o = recon.outward; const p = recon.position;
  // Founder 2026-11-30: GST to pay is on the INVOICES RAISED (due even before the client pays), less ALL the GST on vendor
  // bills as soon as it is entered ("automatic ga"). The part with no vendor GSTIN is said on the card.
  // Founder 2026-12-09: the card takes off the SAME vendor GST the "GST paid to vendors" card shows (kpi.gst), so 1,58,085 - 1,13,189 = 44,895
  // and not a smaller figure that left out the yearly bills paid in the month.
  // the other incomes' GST typed by hand, inside this period (all of it when no dates are set)
  const inPeriodOf = (arr) => arr.filter((x) => (!from || String(x.date).slice(0, 10) >= from) && (!to || String(x.date).slice(0, 10) <= to));
  const otherIn = inPeriodOf(otherGst);
  const other = otherIn.reduce((a, x) => a + (Number(x.amount) || 0), 0);
  // founder 2026-12-18: GST to pay = GST received from clients + other incomes' GST - GST paid to vendors
  const govIn = inPeriodOf(govPaid);
  const gov = govIn.reduce((a, x) => a + (Number(x.amount) || 0), 0);
  const dueBefore = o.charged + other - kpi.gst; // what is to pay before the payments already made to the government
  // founder 2026-12-19: final = GST to pay - GST already paid to the government
  const payNow = dueBefore - gov;
  const noGstin = Math.max(0, recon.inward.gstPaid - recon.inward.claimable);
  const credit = payNow < 0;
  // Profit / Loss: the founder's fixed rule (usePnl.js) - the filters of this screen do not change it.
  const net = pnl.p ? pnl.p.result : 0;
  const items0 = [
    {
      k: 'net', l: !pnl.p ? 'Profit / Loss' : `${net < 0 ? 'Loss' : 'Profit'} (net receivable − spent)`, v: pnl.p ? money(Math.abs(net)) : '…', tone: net < 0 ? 'red' : 'green',
      s: pnl.p ? `Net receivable ${money(pnl.p.got)} − spent ${money(pnl.p.costs)}` : (pnl.failed ? 'The server did not answer — reload the page' : 'Working it out…'),
      t: 'Net receivable of the invoices of this period (after GST, less the TDS clients cut) less everything spent in the period. The other filters do not change it.',
    },
    {
      // Founder 2026-12-15: generated, TDS, net receivable and received in ONE box (not separate cards).
      k: 'invamt', l: 'Invoices of this period', v: money(o.value || 0), tone: 'navy', big: true,
      s: `generated on ${n(o.invoices, 'invoice')} · before GST ${money(o.taxable || 0)} + GST ${money(o.charged || 0)}`,
      lines: [
        ['TDS clients cut from us', money(o.clientTds || 0)],
        ['Net receivable (after TDS)', money((o.value || 0) - (o.clientTds || 0)), true],
        ['Final amount (without GST and TDS)', money((o.value || 0) - (o.charged || 0) - (o.clientTds || 0)), true],
        ['Received on this period\'s invoices only', money((o.cashReceived || 0) + (o.bankReceived || 0))],
        ['Still to receive', money(Math.max(0, (o.value || 0) - (o.clientTds || 0) - (o.cashReceived || 0) - (o.bankReceived || 0)))],
      ],
      t: 'All invoices raised in this period, with GST (from Invoices; only the period filter applies). Received = cash + bank on those invoices.',
    },
    ...(recv ? [{
      k: 'recv', l: 'Received from clients', v: money(recv.total), tone: 'green', big: true,
      s: 'every month\'s own total added up (the amount shown at the top of Invoices for each month): payments recorded + bank money on a client\'s invoice + advances',
      // founder 2026-12-17: "aa client entha icharu ani kuda undali" - under each month, the clients who paid and how much
      lines: recv.rows.filter((r) => r.received > 0.005).flatMap((r) => [[r.month, money(r.received), true], ...(r.clients || []).map((c) => [`· ${c.name}`, money(c.amount)])]),
      t: 'Money received from clients in this period: the payment entries on invoices plus bank credits not on an invoice yet (loans and transfers are not counted).',
    }] : []),
    ...(joins ? [{
      k: 'joins', l: 'Candidates joined', v: String(joins.total), tone: 'navy', big: true,
      s: `joined in this period, at ${n(joins.clients.length, 'client')} (by joining date; dropped ones left out)`,
      lines: joins.clients.flatMap((c) => [[c.client, String(c.people.length), true], ...c.people.map((p) => [`· ${p.name}`, `${p.day}${p.billed ? '' : ' · no invoice yet'}`])]),
      t: 'Candidates who joined in this period, client by client',
    }] : []),
    ...(star ? [{
      k: 'star', l: 'Star Power', v: money(star.filter((t) => t.state !== 'Reversed').reduce((a, t) => a + (Number(t.amount) || 0), 0)), tone: 'green', big: true,
      s: `${n(star.filter((t) => t.state !== 'Reversed').length, 'payment')} received from Star Powerz Digital Technologies${star.some((t) => t.state === 'Reversed') ? ` · ${money(star.filter((t) => t.state === 'Reversed').reduce((a, t) => a + (Number(t.amount) || 0), 0))} more came and was sent back (not counted)` : ''}`,
      lines: star.map((t) => [`${String(t.date).slice(0, 10)}${t.state === 'Reversed' ? ' · sent back, not counted' : ''}`, money(Number(t.amount) || 0)]),
      t: 'Money received from Star Powerz Digital Technologies Pvt Ltd on the bank statement, in this period',
    }] : []),
    { k: 'count', l: 'Entries', v: kpi.count.toLocaleString('en-IN'), s: kpi.count ? `${kpi.withGstCount} with GST` : 'No bills in this view' },
    {
      k: 'total', l: 'Total amount', v: money(kpi.total), tone: 'navy',
      s: `before GST ${money(kpi.before)} · GST ${money(kpi.gst)} · after GST ${money(kpi.after)}`,
      t: 'Total = after GST − TDS: what the vendors are paid',
    },
    { k: 'paid', l: 'Paid', v: money(kpi.paid), s: n(kpi.paidCount, 'bill'), tone: 'green', go: kpi.paidCount ? () => show({ status: 'PAID' }) : null },
    {
      k: 'pending', l: 'Pending to pay', v: money(kpi.pending), s: kpi.pendingCount ? n(kpi.pendingCount, 'bill') : 'Nothing to pay',
      tone: kpi.pending > 0.5 ? 'orange' : 'green', go: kpi.pendingCount ? () => show({ status: 'PENDING' }) : null,
    },
    {
      k: 'cash', l: 'Received in cash', v: money(o.cashReceived || 0), tone: 'gold',
      s: `GST inside it ${money(o.cashGst || 0)}`,
      x: `By bank transfer / other: ${money(o.bankReceived || 0)}${o.unitemised > 0.5 ? ` (${money(o.unitemised)} has no receipt detail, counted as bank)` : ''}`,
      t: 'Money clients paid in cash on these invoices, and the GST inside it. Receipts with payment mode Cash, or linked to a cash deposit line of the statement, are read as cash; every other receipt is read as bank.',
      go: (o.cashReceived || 0) > 0.5 ? () => setCashList(true) : null,
    },
    { k: 'tds', l: 'TDS we cut from vendors', v: money(kpi.tds), s: kpi.tdsCount ? `on ${n(kpi.tdsCount, 'bill')} · from vendors, not clients` : 'No TDS cut from vendors', t: 'TDS we held back from vendors and pay to the government for them', big: true, lines: billLines(bills && bills.tds, 'tds', 'TDS') },
  ];
  // The four GST boxes, in one line (founder 2026-12-18).
  const gstItems = [
    {
      k: 'gstin', l: 'GST received from clients', v: money(o.charged), s: `charged on ${n(o.invoices, 'invoice')}, paid or not yet`, tone: 'gold',
      t: 'GST we charged clients on the invoices of this period (from Invoices; only the period filter applies)',
      split: true,
    },
    { k: 'gstout', l: 'GST paid to vendors', v: money(kpi.gst), s: `on ${n(kpi.withGstCount, 'bill')}`, tone: 'gold', lines: billLines(bills && bills.gst, 'gst', 'GST'), go: kpi.withGstCount ? () => show({ gst: 'with' }) : null },
    {
      k: 'othergst', l: 'Other incomes GST', v: money(other), s: otherIn.length ? n(otherIn.length, 'entry').replace('entrys', 'entries') : 'None typed in this period', tone: 'gold',
      t: 'GST on other incomes (not client invoices), typed in by hand. The entries inside this period are added to the GST to pay.',
      extra: <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 2 }} data-testid="ofk-othergst-open" onClick={() => setOtherOpen(true)}>Add / see</button>,
    },
    {
      // Founder 2026-12-19: GST received from clients + other incomes' GST - GST paid to vendors - GST already paid to the government = what is still payable.
      k: 'payable', l: 'GST payable to government', v: money(Math.abs(payNow)), tone: credit ? 'green' : 'red',
      s: credit ? 'Credit left over' : (noGstin > 0.5 ? `${money(noGstin)} of the vendors' GST has no vendor GSTIN: without it you would pay ${money(Math.max(0, payNow + noGstin))}` : 'Final amount still to pay'),
      lines: [
        ['GST received from clients', money(o.charged)],
        ['+ Other incomes GST', money(other)],
        ['− GST paid to vendors', money(kpi.gst)],
        ['= GST to pay', money(dueBefore)],
        ['− Already paid to government', money(gov)],
        [credit ? 'Balance (credit left over)' : 'Final payable', money(Math.abs(payNow)), true],
      ],
      extra: <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 2 }} data-testid="ofk-govpaid-open" onClick={() => setGovOpen(true)}>Add / see paid to government</button>,
      t: 'GST on every invoice raised in this period (paid or not yet) plus the GST on other incomes, less the GST on vendor bills, less the GST already paid to the government (typed in). Check the final figure on the GST portal.',
      x: recon.ourGstin ? `Our GSTIN ${recon.ourGstin}${recon.ourState ? ` · ${recon.ourState}` : ''}` : 'Our GSTIN: not set — add it in Business details',
      xBad: !recon.ourGstin,
    },
  ];
  // plain = shown on another screen (Accounts dashboard): the very same cards, but nothing here jumps to the Office table
  const fixGo = (arr) => (plain ? arr.map((x) => (x.k === 'cash' || x.split ? x : { ...x, go: null })) : arr);
  const items = fixGo(items0);
  const gstRow = fixGo(gstItems);
  // CGST + SGST invoices give half to each; IGST invoices give all of it to IGST (founder 2026-12-10).
  const side = (k) => (o.byType || {})[k === 'IGST' ? 'IGST' : 'CGST_SGST'] || { gst: 0, clients: [] };
  const half = (v) => Math.round((v / 2) * 100) / 100;
  const amountOf = (k, v) => (k === 'IGST' ? v : half(v));
  const picked = gstList ? side(gstList) : null;
  const renderItem = (x) => {
        const isList = ['recv', 'joins', 'gstout', 'tds', 'star'].includes(x.k) && x.lines && x.lines.length > 0;
        const body = (
          <>
            <span className="ofk-l">{x.l}</span>
            <span className="ofk-v">{x.v}</span>
            <span className="ofk-s">{x.s}</span>
            {x.x && <span className={`ofk-x${x.xBad ? ' bad' : ''}`}>{x.x}</span>}
            {isList && (
              <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 2 }} aria-expanded={!!openLists[x.k]} data-testid={`ofk-list-${x.k}`} onClick={() => setOpenLists((o) => ({ ...o, [x.k]: !o[x.k] }))}>{openLists[x.k] ? 'Hide list' : 'See the list'}</button>
            )}
            {x.extra}
            {x.lines && (!isList || openLists[x.k]) && x.lines.map(([a, b, bold]) => <span key={a} className="ofk-x" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: bold ? 700 : undefined }}><span>{a}</span><span>{b}</span></span>)}
          </>
        );
        if (x.split) {
          return (
            <div key={x.k} role="listitem" className={`ofk-i ${x.tone}`} title={x.t}>
              {body}
              <span className="ofk-split">
                {['IGST', 'CGST', 'SGST'].map((k) => (
                  <button type="button" key={k} onClick={() => setGstList(k)} title={`Show the clients charged ${k}`}>
                    <b>{k}</b> {money(amountOf(k, side(k).gst))} <small>{n(side(k).clients.length, 'client')}</small>
                  </button>
                ))}
              </span>
            </div>
          );
        }
        return x.go && !isList ? (
          <button type="button" key={x.k} role="listitem" className={`ofk-i ofk-go${x.tone ? ` ${x.tone}` : ''}`} onClick={x.go} title={x.t || 'Show these bills in the table'}>{body}</button>
        ) : (
          <div key={x.k} role="listitem" className={`ofk-i${x.tone ? ` ${x.tone}` : ''}${x.big ? ' ofk-big' : ''}`} title={x.t}>{body}</div>
        );
  };
  return (
    <>
    <div className="ofk ofk-gst4" role="list" data-testid="gst-four">
      {gstRow.map(renderItem)}
    </div>
    <div className="ofk ofk-cards" role="list">
      {items.map(renderItem)}
      {!plain && <BalanceCard label="In the GST portal" value={balances?.gst ?? null} portalName="GST portal" canEdit={canManage} onSave={(v) => onSaveBalance({ gst: v })} />}
      {!plain && <BalanceCard label="In TRACES" value={balances?.traces ?? null} portalName="TRACES portal" canEdit={canManage} onSave={(v) => onSaveBalance({ traces: v })} />}
      {cashList && (() => {
        // Founder 2026-12-15: click the card to see who paid cash, when, and on which invoice.
        const rows = (o.cashInvoices || []).flatMap((i) => (i.payments?.length ? i.payments : [{ date: null, amount: i.cash }]).map((p, k) => ({ ...p, key: `${i.id}-${k}`, i })))
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
        return (
          <Modal title={`Received in cash: ${money(o.cashReceived || 0)}, ${n(rows.length, 'payment')}`} onClose={() => setCashList(false)}>
            <div className="ofk-tbl">
              <table className="table">
                <thead><tr><th>Date paid</th><th>Client</th><th>Candidate</th><th>Invoice</th><th>Amount</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td style={{ whiteSpace: 'nowrap' }}>{day(r.date)}{r.deposited ? <div className="small-muted">cash put into the bank</div> : null}</td>
                      <td>{r.i.client || '—'}</td><td>{r.i.candidate || '—'}</td><td>{r.i.number || '—'}</td><td>{money(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Modal>
        );
      })()}
      {picked && (
        // Founder 2026-12-12: "only CGST" - the popup shows just the tax that was clicked (half of the 18% for CGST / SGST).
        <Modal title={`${gstList} ${gstList === 'IGST' ? '18%' : '9%'}: ${n(picked.clients.length, 'client')}, ${money(amountOf(gstList, picked.gst))}`} onClose={() => setGstList(null)}>
          {!picked.clients.length ? <p className="small-muted">No client was charged {gstList} in this period.</p> : (
            <div className="ofk-tbl">
              <table className="table">
                <thead><tr><th>Client</th><th>State</th><th>Invoices</th><th>Before GST</th><th>{gstList} {gstList === 'IGST' ? '18%' : '9%'}</th></tr></thead>
                <tbody>
                  {picked.clients.map((c) => (
                    <tr key={c.name}><td>{c.name}</td><td>{c.state}</td><td>{c.n}</td><td>{money(c.taxable)}</td><td>{money(amountOf(gstList, c.gst))}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
      {otherOpen && (
        <TypedGstModal title="Other incomes GST" noun="other income GST" path="/other-income-gst" entries={otherGst} inPeriod={otherIn} reload={loadOther} onClose={() => setOtherOpen(false)}
          intro="GST on incomes that are not client invoices. Type it here: the entries inside the chosen period are added to the GST to pay." />
      )}
      {govOpen && (
        <TypedGstModal title="GST paid to government" noun="GST payment" path="/gst-paid-govt" entries={govPaid} inPeriod={govIn} reload={loadGov} onClose={() => setGovOpen(false)}
          intro="GST we have already paid to the government. Type each payment here: the ones inside the chosen period are taken off the GST to pay, and the rest is the final amount payable." />
      )}
    </div>
    </>
  );
}

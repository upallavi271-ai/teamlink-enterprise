// ---------------------------------------------------------------------------
// CLIENT CRM ADD-ONS (founder 2026-12-01: "Build all six", after the comparison with the staffing CRMs on the market). Inside the five
// Client CRM tabs (never a sixth module):
//   Overview    Money & BDEs (the month's joinings, money, collections, one row per BDE with the targets); renewals and satisfaction
//               calls show in Today's work
//   Prospects   the prospect board: Not contacted -> Contacted -> Meeting -> Proposal sent -> Won / Lost, with the lost reason
//   Follow-ups  WhatsApp / email a client from the row (the follow-up log gets the line), satisfaction calls due 30 days after a joining
//   Clients     views: Contacts (people with their role, add / change them) and Fee terms & renewals
// The server side is backend/src/crm/staffingMore.js. Every name opens in the drawer over the page (no switch to the ATS).
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { KpiRow, KpiTile, Panel, BarList } from '../../components/atskit/AtsKit.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import Modal from '../../components/Modal.jsx';
import { HLink, useHistoryOpener } from '../../components/search/historyOpen.jsx';
import { deptLabel } from '../../atsVocab';
import { useClient360 } from './Client360.jsx'; // a prospect card opens the client's 360 profile
// THE CRM LOOK (founder 2026-12-08: "ikkada ee page chudataniki entha neat ga vundho same alaagey complete both crms ilaagey neat ga vundali"):
// the summary cards and charts on top of the prospect board, the contacts and the fee terms
import { CrmSummary, Tiles, ChartRow, PieCard, BarsCard, countBy, byMonth, thisMonth } from './crmViz.jsx';

const clientHx = (id) => `/clients/${id}?tab=history`;
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errOf = (e, fb) => (e && e.response && e.response.data && e.response.data.error) || fb;
const right = { textAlign: 'right' };
const istMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const digits = (p) => { const d = String(p || '').replace(/\D/g, ''); if (d.length === 10) return `91${d}`; if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`; return d.length >= 11 ? d : ''; };

function useGet(url, deps = []) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    if (!url) return () => { live = false; }; // no address: the caller already has the data (the prospect board gets it from the page)
    setErr('');
    api.get(url).then((r) => { if (live) setData(r.data); }).catch((e) => { if (live) { setErr(errOf(e, 'Could not load this.')); setData(null); } });
    return () => { live = false; };
  }, [url, tick, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, err, reload: () => setTick((t) => t + 1) };
}
// FILTERS IN EVERY WINDOW (founder 2026-12-01: "prathi dhaanlo, prathi card lo, filters vundali"): search + a drop-down per facet, each
// option counting what the other drop-downs leave. facets: [key, label, (row) => value]
function useFacets(rows, facets, searchOf) {
  const [q, setQ] = useState('');
  const [ff, setFf] = useState({});
  const needle = q.trim().toLowerCase();
  const passes = (r, skip) => facets.every(([k, , get]) => k === skip || !ff[k] || get(r) === ff[k]) && (!needle || searchOf(r).toLowerCase().includes(needle));
  const shown = rows.filter((r) => passes(r));
  const bar = rows.length > 1 ? (
    <div className="ccrm-popbar">
      <input className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search these rows" aria-label="Search" />
      {facets.map(([k, label, get]) => {
        const m = new Map();
        rows.filter((r) => passes(r, k)).forEach((r) => { const v = get(r); m.set(v, (m.get(v) || 0) + 1); });
        const opts = [...m.entries()].sort((a, b) => b[1] - a[1]);
        if (opts.length < 2 && !ff[k]) return null;
        return (
          <select key={k} className="input" style={{ width: 'auto', minWidth: 130 }} aria-label={label} value={ff[k] || ''} onChange={(e) => setFf((x) => ({ ...x, [k]: e.target.value }))}>
            <option value="">{`${label}: all (${opts.reduce((n, [, c]) => n + c, 0)})`}</option>
            {opts.map(([v, c]) => <option key={v} value={v}>{`${v} (${c})`}</option>)}
          </select>
        );
      })}
      {(q || Object.values(ff).some(Boolean)) && <button type="button" className="btn btn-sm" onClick={() => { setQ(''); setFf({}); }}>Clear</button>}
      <span className="small-muted">{`${shown.length} of ${rows.length}`}</span>
    </div>
  ) : null;
  return { shown, bar };
}
function Flash({ msg }) { return msg ? <div className={`notice ${msg.bad ? 'red' : 'green'}`} role={msg.bad ? 'alert' : 'status'} style={{ marginBottom: 10 }}>{msg.text}</div> : null; }

// ---- Overview: money & BDEs (one panel: the month's numbers, then one row per BDE with their clients, targets and money) --------------
// The page's filters apply: only the clients in view are counted, each under the BDE the client list shows (bdeName).
export function MoneyTargets({ clients = [], onList, onRows }) {
  const [month, setMonth] = useState(istMonth());
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [pop, setPop] = useState(null); // { k: 'joined' | 'toJoin' | 'invoiced' | 'paid', bde } | { k: 'targets' }
  const open = (k, bde = null) => (e) => { if (e) e.stopPropagation(); setPop({ k, bde }); };
  const bdeName = (c) => c.bdeName || 'No BDE yet';
  const idsKey = clients.map((c) => c.id).join(',');
  useEffect(() => {
    let live = true;
    setErr('');
    api.post('/crm/staffing/forecast', { month, clientIds: clients.map((c) => c.id), bdeOf: Object.fromEntries(clients.map((c) => [c.id, bdeName(c)])) })
      .then((r) => { if (live) setF(r.data); }).catch((e) => { if (live) setErr(errOf(e, 'The money numbers could not be loaded.')); });
    return () => { live = false; };
  }, [month, idsKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i + 1); return new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 7); }), []);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '');
  // one row per BDE: their clients (from the list in view) joined with the month's numbers
  const rows = useMemo(() => {
    const m = new Map();
    const row = (k) => { if (!m.has(k)) m.set(k, { bde: k, label: k, list: [], open: 0, joined: 0, toJoin: 0, expected: 0, collected: 0, target: null }); return m.get(k); };
    clients.forEach((c) => { const r = row(bdeName(c)); r.list.push(c); r.open += Number(c.openRequirements) || 0; if (c.bdeLabel) r.label = c.bdeLabel; });
    ((f && f.rows) || []).forEach((x) => { const r = row(x.bde); Object.assign(r, { joined: x.joined, toJoin: x.toJoin, expected: x.expected, collected: x.collected, target: x.target }); });
    return [...m.values()].sort((a, b) => (b.expected || 0) - (a.expected || 0) || b.joined - a.joined || b.list.length - a.list.length);
  }, [clients, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = f && f.totals;
  const bar = (a, b) => (b ? <div className="ccrm-meter" title={`${pct(a, b)} of the target`}><span style={{ width: `${Math.min(100, Math.round((a / b) * 100))}%` }} /></div> : null);
  return (
    <Panel title="Money & BDEs" sub={`${monthName(month)} · joinings of the month, the money they bring and each BDE's target · press a BDE to list their clients`} flush
      extra={<>
        <select className="input" style={{ width: 'auto' }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
        {f && f.canSetTargets && <button type="button" className="btn btn-sm" onClick={() => setPop({ k: 'targets' })}>Set targets</button>}
      </>}>
      {err && <div className="notice red" role="alert" style={{ margin: 12 }}>{err}</div>}
      {!f && !err && <div className="small-muted" style={{ padding: 12 }}>Loading…</div>}
      {f && (
        <>
          <div className="ccrm-sums">
            <button type="button" onClick={open('joined')}><span>Joined</span><b>{t.joined}</b><small>{t.targetJoinings ? `of ${t.targetJoinings} target · ${pct(t.joined, t.targetJoinings)}` : 'no target set'}</small></button>
            <button type="button" onClick={open('toJoin')}><span>Still to join</span><b>{t.toJoin}</b><small>joining day ahead this month</small></button>
            {f.money && <button type="button" onClick={open('joined')}><span>Money from joinings</span><b>{inr(t.expected)}</b><small>{t.targetRevenue ? `of ${inr(t.targetRevenue)} · ${pct(t.expected, t.targetRevenue)}` : 'invoice, else client average'}</small></button>}
            {f.money && <button type="button" onClick={open('invoiced')}><span>Invoiced</span><b>{inr(t.invoiced)}</b><small>{`${f.invoicedList.length} invoice(s) dated this month`}</small></button>}
            {f.money && <button type="button" onClick={open('paid')}><span>Collected</span><b>{inr(t.collected)}</b><small>{`${f.paidList.length} payment(s) this month`}</small></button>}
            {f.money && <div><span>Next month (estimate)</span><b>{inr(t.nextMonth)}</b><small>average of the last 3 months</small></div>}
          </div>
          <div className="tbl-wrap">
            <table className="table">
              <thead><tr><th>BDE</th><th style={right}>Clients</th><th style={right}>Open requirements</th><th style={right}>Joined</th>{f.money && <th style={right}>Money</th>}{f.money && <th style={right}>Collected</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.bde} style={{ cursor: 'pointer' }} onClick={() => onList && onList(`bde:${r.bde}`, `${r.label}: clients (${r.list.length})`, r.list)}>
                    <td><b>{r.label}</b></td>
                    <td style={right}>{r.list.length ? <button type="button" className="link-btn" title="List these clients" onClick={(e) => { e.stopPropagation(); if (onList) onList(`bde:${r.bde}`, `${r.label}: clients (${r.list.length})`, r.list); }}>{r.list.length}</button> : '—'}</td>
                    <td style={right}>{r.open ? <button type="button" className="link-btn" title="Open these requirements" onClick={(e) => { e.stopPropagation(); if (onRows) onRows(`bdereq:${r.bde}`, `${r.label}: open requirements (${r.open})`, 'requirements', r.list.filter((c) => Number(c.openRequirements) > 0), true); }}>{r.open}</button> : '—'}</td>
                    <td style={right}>{r.joined ? <button type="button" className="link-btn" title="The people who joined" onClick={open('joined', r.bde)}>{r.joined}</button> : '—'}{r.target && r.target.joinings ? <><span className="small-muted">{` / ${r.target.joinings}`}</span>{bar(r.joined, r.target.joinings)}</> : null}</td>
                    {f.money && <td style={right}>{r.expected ? <button type="button" className="link-btn" title="The joinings and their money" onClick={open('joined', r.bde)}>{inr(r.expected)}</button> : '—'}{r.target && r.target.revenue ? <><div className="small-muted" style={{ fontSize: 11 }}>{`of ${inr(r.target.revenue)}`}</div>{bar(r.expected, r.target.revenue)}</> : null}</td>}
                    {f.money && <td style={right}>{r.collected ? <button type="button" className="link-btn" title="The payments" onClick={open('paid', r.bde)}>{inr(r.collected)}</button> : '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {pop && f && ['joined', 'toJoin'].includes(pop.k) && (() => {
        const list = (pop.k === 'joined' ? f.joinedList : f.toJoinList).filter((x) => !pop.bde || x.bde === pop.bde);
        return <PeopleModal title={`${pop.k === 'joined' ? 'Joined' : 'Still to join'} in ${monthName(month)}${pop.bde ? ` - ${pop.bde}` : ''} (${list.length})`} rows={list} money={f.money} onClose={() => setPop(null)} />;
      })()}
      {pop && f && ['invoiced', 'paid'].includes(pop.k) && (() => {
        const list = (pop.k === 'invoiced' ? f.invoicedList : f.paidList).filter((x) => !pop.bde || x.bde === pop.bde);
        return <InvoiceModal title={`${pop.k === 'invoiced' ? 'Invoiced' : 'Collected'} in ${monthName(month)}${pop.bde ? ` - ${pop.bde}` : ''} (${list.length})`} rows={list} paid={pop.k === 'paid'} onClose={() => setPop(null)} />;
      })()}
      {pop && pop.k === 'targets' && f && <TargetsModal month={month} rows={rows.filter((r) => r.bde !== 'No BDE yet').map((r) => ({ bde: r.bde, target: r.target }))} onClose={() => setPop(null)} onSaved={() => { setPop(null); setTick((x) => x + 1); }} />}
    </Panel>
  );
}
function InvoiceModal({ title, rows: all, paid, onClose }) {
  const { shown: rows, bar } = useFacets(all, [['client', 'Client', (r) => r.client], ['bde', 'BDE', (r) => r.bde || 'No BDE yet']], (r) => `${r.number || ''} ${r.client} ${r.candidate || ''}`);
  return (
    <Modal title={title} size="ccrm-pop" onClose={onClose} bodyStyle={{ padding: 0 }}>
      {bar}
      {rows.length ? (
        <div className="tbl-wrap">
          <table className="table">
            <thead><tr><th>Invoice</th><th>Client</th><th>Candidate</th><th>{paid ? 'Paid on' : 'Invoice date'}</th><th>BDE</th><th style={right}>{paid ? 'Received' : 'Amount'}</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><td><HLink to={`/clients/${r.clientId}?tab=history&focus=invoice-${r.id}`}><b>{r.number || '—'}</b></HLink></td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td>{r.candidateId ? <HLink to={`/ats/history/candidate/${r.candidateId}`}>{r.candidate}</HLink> : (r.candidate || '—')}</td><td className="cell-muted">{day(r.on)}</td><td className="cell-muted">{r.bde}</td><td style={right}>{inr(r.amount)}</td></tr>)}</tbody>
            <tfoot><tr className="ccrm-total"><td colSpan={5}>{`Total - ${rows.length} ${paid ? 'payment(s)' : 'invoice(s)'}`}</td><td style={right}>{inr(rows.reduce((n, r) => n + (Number(r.amount) || 0), 0))}</td></tr></tfoot>
          </table>
        </div>
      ) : <div className="empty"><h3>Nothing</h3>Nothing in this list for the month.</div>}
    </Modal>
  );
}

function PeopleModal({ title, rows: all, money, onClose }) {
  const { shown: rows, bar } = useFacets(all, [['client', 'Client', (r) => r.client], ['bde', 'BDE', (r) => r.bde || 'No BDE yet'], ['bill', 'Invoice', (r) => (r.invoiced ? 'Invoice raised' : 'Not invoiced yet')]], (r) => `${r.candidate} ${r.client} ${r.bde}`);
  return (
    <Modal title={title} size="ccrm-pop" onClose={onClose} bodyStyle={{ padding: 0 }}>
      {bar}
      {rows.length ? (
        <div className="tbl-wrap">
          <table className="table">
            <thead><tr><th>Person</th><th>Joining day</th><th>Client</th><th>BDE</th>{money && <th style={right}>Money</th>}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><td><HLink to={`/ats/history/candidate/${r.candidateId}`}><b>{r.candidate}</b></HLink></td><td className="cell-muted">{day(r.on)}</td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{r.bde}</td>{money && <td style={right}>{inr(r.estimate)}<div className="small-muted" style={{ fontSize: 11 }}>{r.invoiced ? 'invoice raised' : 'estimate'}</div></td>}</tr>)}</tbody>
            <tfoot><tr className="ccrm-total"><td colSpan={4}>{`Total - ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`}</td>{money && <td style={right}>{inr(rows.reduce((n, r) => n + (Number(r.estimate) || 0), 0))}</td>}</tr></tfoot>
          </table>
        </div>
      ) : <div className="empty"><h3>Nobody</h3>No one in this list for the month.</div>}
    </Modal>
  );
}
function TargetsModal({ month, rows, onClose, onSaved }) {
  const [v, setV] = useState(() => Object.fromEntries(rows.filter((r) => r.bde !== 'No BDE yet').map((r) => [r.bde, { joinings: (r.target && r.target.joinings) || '', revenue: (r.target && r.target.revenue) || '' }])));
  const [extra, setExtra] = useState('');
  const [msg, setMsg] = useState(null);
  const save = () => api.put('/crm/staffing/targets', { month, targets: v }).then(onSaved).catch((e) => setMsg({ bad: true, text: errOf(e, 'The targets did not save.') }));
  const set = (k, f, val) => setV((x) => ({ ...x, [k]: { ...x[k], [f]: val } }));
  return (
    <Modal title={`BDE targets - ${monthName(month)}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={save}>Save targets</button></>}>
      <Flash msg={msg} />
      <table className="table">
        <thead><tr><th>BDE</th><th>Joinings</th><th>Money (₹)</th></tr></thead>
        <tbody>{Object.keys(v).map((k) => (
          <tr key={k}><td><b>{k}</b></td>
            <td><input className="input" type="number" min="0" style={{ width: 110 }} value={v[k].joinings} onChange={(e) => set(k, 'joinings', e.target.value)} aria-label={`${k} joining target`} /></td>
            <td><input className="input" type="number" min="0" step="1000" style={{ width: 150 }} value={v[k].revenue} onChange={(e) => set(k, 'revenue', e.target.value)} aria-label={`${k} money target`} /></td></tr>
        ))}</tbody>
      </table>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input className="input" placeholder="Another BDE's name, exactly as on their clients" value={extra} onChange={(e) => setExtra(e.target.value)} />
        <button type="button" className="btn" disabled={!extra.trim()} onClick={() => { setV((x) => ({ ...x, [extra.trim()]: x[extra.trim()] || { joinings: '', revenue: '' } })); setExtra(''); }}>Add</button>
      </div>
      <div className="small-muted" style={{ marginTop: 6 }}>A blank line has no target. Targets count the people who joined in the month and the money their joinings bring.</div>
    </Modal>
  );
}

// ---- Overview: renewals + satisfaction ------------------------------------------------------------------------------------------------
const RENEW_TONE = { Expired: 'red', 'Renews in 30 days': 'red', 'Renews in 60 days': 'amber', Running: 'green', 'Not signed': 'slate', 'No dates': 'slate' };
const RENEW_ORDER = ['Expired', 'Renews in 30 days', 'Renews in 60 days', 'Running', 'No dates', 'Not signed'];
const RENEW_CHART_TONE = { Expired: 'red', 'Renews in 30 days': 'yellow', 'Renews in 60 days': 'blue', Running: 'green', 'Not signed': 'grey' }; // the pie's colours
export function RenewalsPanel() {
  const { data, err } = useGet('/crm/staffing/terms');
  const [pick, setPick] = useState(null);
  const rows = (data && data.rows.filter((r) => !r.inactive)) || [];
  const groups = RENEW_ORDER.map((s) => ({ key: s, label: s, value: rows.filter((r) => r.renewal.state === s).length, tone: RENEW_TONE[s], onClick: () => setPick(s) }));
  return (
    <Panel title="Agreement renewals" sub="12 months from the start, renewing by itself (clause 2.1) - 30 days' notice to change the fee · press one to list them">
      {err && <div className="notice" role="alert">{err}</div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && <BarList rows={groups} />}
      {pick && <Modal title={`Agreements: ${pick} (${rows.filter((r) => r.renewal.state === pick).length})`} size="ccrm-pop" onClose={() => setPick(null)} bodyStyle={{ padding: 0 }}><TermsTable rows={rows.filter((r) => r.renewal.state === pick)} /></Modal>}
    </Panel>
  );
}
function TermsTable({ rows }) {
  const openHx = useHistoryOpener();
  if (!rows.length) return <div className="empty"><h3>Nothing here</h3>No client in this list.</div>;
  return (
    <div className="tbl-wrap">
      <table className="table">
        <thead><tr><th>Client</th><th>BDE</th><th>Fee</th><th>Payment</th><th>Guarantee</th><th>Started</th><th>Term ends / renews</th><th>Renewal</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.clientId} style={{ cursor: 'pointer' }} onClick={(e) => { if (!e.target.closest('a,button')) openHx(clientHx(r.clientId)); }}>
            <td><HLink to={clientHx(r.clientId)}><b>{r.client}</b></HLink><div className="small-muted" style={{ fontSize: 11.5 }}>{deptLabel(r.department) || r.department || ''}</div></td>
            <td className="cell-muted">{r.bde || '—'}</td>
            <td>{r.fee}{!r.feeSet && <div className="small-muted" style={{ fontSize: 11 }}>standard - not written on the client</div>}</td>
            <td className="cell-muted">{r.paymentDue || '—'}</td>
            <td className="cell-muted">{r.guarantee || '—'}</td>
            <td className="cell-muted">{day(r.renewal.start)}</td>
            <td className="cell-muted">{r.renewal.end ? `${day(r.renewal.end)}${r.renewal.days != null && r.renewal.days >= 0 ? ` · in ${r.renewal.days} days` : ''}` : '—'}{r.renewal.assumed && r.renewal.end ? <div className="small-muted" style={{ fontSize: 11 }}>no end written: yearly from the start</div> : null}</td>
            <td><StatusChip status={r.renewal.state} tone={RENEW_TONE[r.renewal.state]} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
export function TermsView({ q }) {
  const { data, err } = useGet('/crm/staffing/terms');
  const [state, setState] = useState('');
  const needle = String(q || '').trim().toLowerCase();
  const all = (data && data.rows.filter((r) => !r.inactive)) || [];
  const rows = all.filter((r) => (!state || r.renewal.state === state) && (!needle || `${r.client} ${r.bde || ''} ${r.department || ''}`.toLowerCase().includes(needle)))
    .sort((a, b) => RENEW_ORDER.indexOf(a.renewal.state) - RENEW_ORDER.indexOf(b.renewal.state) || (a.renewal.days ?? 99999) - (b.renewal.days ?? 99999));
  // THE SUMMARY ON TOP (founder 2026-12-08, "not only dashboard, entire crm"): every working client's renewal, the same states as the
  // drop-down below; a card or a slice picks that state in the drop-down
  const nOf = (s) => all.filter((r) => r.renewal.state === s).length;
  const pick = (s) => () => setState((x) => (x === s ? '' : s));
  return (
    <>
    {data && (
      <CrmSummary label="Fee terms summary">
        <Tiles items={[
          { label: 'Expired', value: nOf('Expired'), sub: 'The term is over - renew it', tone: nOf('Expired') ? 'bad' : '', onClick: pick('Expired'), title: 'Show only these' },
          { label: 'Renews in 30 days', value: nOf('Renews in 30 days'), sub: 'Last chance to change the fee', tone: nOf('Renews in 30 days') ? 'warn' : '', onClick: pick('Renews in 30 days'), title: 'Show only these' },
          { label: 'Renews in 31-60 days', value: nOf('Renews in 60 days'), sub: 'Plan the fee talk', onClick: pick('Renews in 60 days'), title: 'Show only these' },
          { label: 'Running', value: nOf('Running'), sub: `of ${all.length} working clients`, tone: 'good', onClick: pick('Running'), title: 'Show only these' },
        ]} />
        <ChartRow>
          <PieCard title="Agreements by renewal" sub="press a slice to show only those" data={countBy(all, (r) => r.renewal.state, { order: RENEW_ORDER, tones: RENEW_CHART_TONE, onPick: (s) => setState((x) => (x === s ? '' : s)) })} />
          <BarsCard title="Terms ending each month" sub="the next 6 months, by the end day" data={byMonth(all, (r) => r.renewal.end, { forward: true })} />
        </ChartRow>
      </CrmSummary>
    )}
    <Panel title={`Fee terms & renewals (${rows.length})`} sub="Each client's fee, payment days, guarantee and when the agreement term ends - soonest first" flush
      extra={<select className="input" style={{ width: 'auto' }} aria-label="Renewal" value={state} onChange={(e) => setState(e.target.value)}><option value="">{`Any renewal (${all.length})`}</option>{RENEW_ORDER.map((s) => <option key={s} value={s}>{`${s} (${all.filter((r) => r.renewal.state === s).length})`}</option>)}</select>}>
      {err && <div className="notice" role="alert">{err}</div>}
      {!data && !err && <div className="small-muted" style={{ padding: 12 }}>Loading…</div>}
      {data && <TermsTable rows={rows} />}
    </Panel>
    </>
  );
}

export function SatisfactionPanel() {
  const { data, err, reload } = useGet('/crm/staffing/csat');
  const [pop, setPop] = useState(null);
  const stars = (n) => (n == null ? '—' : `${n} / 5`);
  return (
    <Panel title="Client satisfaction" sub="30 days after a person joins, the client is asked how it is going (1-5)">
      {err && <div className="notice" role="alert">{err}</div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && (
        <BarList showShare={false} format={(v) => v} rows={[
          { key: 'due', label: 'Calls due (joined 30+ days ago, not asked)', value: data.due.length, tone: 'amber', onClick: () => setPop('due') },
          { key: 'done', label: `Answers recorded · average ${stars(data.average)}`, value: data.answered.length, tone: 'green', onClick: () => setPop('done') },
          { key: 'low', label: 'Clients rating 2 or less', value: data.clients.filter((c) => c.avg <= 2).length, tone: 'red', onClick: () => setPop('done') },
        ]} />
      )}
      {pop === 'due' && data && <Modal title={`Satisfaction calls due (${data.due.length})`} size="ccrm-pop" onClose={() => setPop(null)} bodyStyle={{ padding: 0 }}><CsatDueTable rows={data.due} canEdit={data.canEdit} onSaved={reload} /></Modal>}
      {pop === 'done' && data && <Modal title={`Satisfaction answers (${data.answered.length})`} size="ccrm-pop" onClose={() => setPop(null)} bodyStyle={{ padding: 0 }}><CsatDoneTable rows={data.answered} /></Modal>}
    </Panel>
  );
}
function CsatDoneTable({ rows }) {
  if (!rows.length) return <div className="empty"><h3>No answers yet</h3>Record a client's answer from Satisfaction calls due.</div>;
  return (
    <div className="tbl-wrap"><table className="table">
      <thead><tr><th>Client</th><th>Person</th><th>Joined</th><th>Rating</th><th>Still working</th><th>What the client said</th><th>Asked by</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.applicationId}><td><HLink to={clientHx(r.clientId)}><b>{r.client}</b></HLink></td><td><HLink to={`/ats/history/candidate/${r.candidateId}`}>{r.candidate}</HLink></td><td className="cell-muted">{day(r.joinedOn)}</td><td><StatusChip status={`${r.rating} / 5`} tone={r.rating <= 2 ? 'red' : r.rating === 3 ? 'amber' : 'green'} /></td><td className="cell-muted">{r.stillWorking}</td><td>{r.comment || '—'}</td><td className="cell-muted">{r.byName || '—'} · {day(r.at)}</td></tr>)}</tbody>
    </table></div>
  );
}
export function CsatDueTable({ rows, canEdit, onSaved }) {
  const [rec, setRec] = useState(null);
  const [msg, setMsg] = useState(null);
  const [done, setDone] = useState(() => new Set());
  const left = rows.filter((r) => !done.has(r.applicationId));
  const { shown: list, bar } = useFacets(left, [['client', 'Client', (r) => r.client], ['bde', 'BDE', (r) => r.bde || 'No BDE yet'], ['month', 'Joined in', (r) => String(r.joinedOn || '').slice(0, 7) || 'No date'], ['contact', 'Contact', (r) => (r.phone ? 'Has a phone' : 'No phone saved')]], (r) => `${r.candidate} ${r.client} ${r.job || ''}`);
  if (!list.length) return <>{bar}<Flash msg={msg} /><div className="empty"><h3>No call due</h3>{left.length ? 'No row matches these filters.' : 'Every joining of the last 4 months older than 30 days has an answer.'}</div></>;
  return (
    <>
      {bar}
      <div style={{ padding: '8px 12px 0' }}><Flash msg={msg} /></div>
      <div className="tbl-wrap"><table className="table">
        <thead><tr><th>Client</th><th>Person</th><th>Joined</th><th>Whom to call</th><th>BDE</th><th /></tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.applicationId}>
            <td><HLink to={clientHx(r.clientId)}><b>{r.client}</b></HLink></td>
            <td><HLink to={`/ats/history/candidate/${r.candidateId}`}>{r.candidate}</HLink><div className="small-muted" style={{ fontSize: 11.5 }}>{r.job}</div></td>
            <td className="cell-muted">{day(r.joinedOn)} · {r.daysSince} days</td>
            <td>{r.contact || r.phone ? <>{r.contact || ''}{r.phone ? <div><a href={`tel:${r.phone}`}>{r.phone}</a></div> : null}</> : <span className="cell-muted">No contact saved - add one in Clients › Contacts</span>}</td>
            <td className="cell-muted">{r.bde || '—'}</td>
            <td>{canEdit ? <button type="button" className="btn btn-sm btn-primary" onClick={() => setRec(r)}>Record answer</button> : null}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {rec && <CsatModal r={rec} onClose={() => setRec(null)} onSaved={(text) => { setDone((s) => new Set([...s, rec.applicationId])); setMsg({ text }); setRec(null); if (onSaved) onSaved(); }} />}
    </>
  );
}
function CsatModal({ r, onClose, onSaved }) {
  const [rating, setRating] = useState(0);
  const [still, setStill] = useState('Yes');
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState(null);
  const save = () => api.post('/crm/staffing/csat', { applicationId: r.applicationId, rating, stillWorking: still, comment }).then((x) => onSaved(x.data.message)).catch((e) => setMsg({ bad: true, text: errOf(e, 'It did not save.') }));
  const WORDS = ['', 'Very unhappy', 'Unhappy', 'Okay', 'Happy', 'Very happy'];
  return (
    <Modal title={`How is ${r.candidate} doing at ${r.client}?`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!rating} onClick={save}>Save the answer</button></>}>
      <Flash msg={msg} />
      <div className="small-muted" style={{ marginBottom: 8 }}>Ask the client how happy they are with this joining. The answer also goes on the client's follow-up log.</div>
      <div role="radiogroup" aria-label="Rating" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} className={`btn${rating === n ? ' btn-primary' : ''}`} onClick={() => setRating(n)}>{`${n} · ${WORDS[n]}`}</button>)}
      </div>
      <label className="small-muted" htmlFor="csat-still">Still working there?</label>
      <select id="csat-still" className="input" style={{ width: 'auto', display: 'block', marginBottom: 10 }} value={still} onChange={(e) => setStill(e.target.value)}><option>Yes</option><option>No</option></select>
      <textarea className="input" rows={3} placeholder="What the client said (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
    </Modal>
  );
}

// ---- Prospects: the stage board ---------------------------------------------------------------------------------------------------
const STAGE_TONE = { 'Not contacted': 'slate', Contacted: 'blue', Meeting: 'violet', 'Proposal sent': 'amber', Won: 'green', Lost: 'red' };
// the stages, loaded once by the Prospects page and shared by the summary on top and the board (a move on the board reloads both)
export function useStages() { return useGet('/crm/staffing/stages'); }
// ONE RULE FOR THE BOARD AND ITS SUMMARY (founder 2026-11-28, "one fact, every screen"): who is on the board and in which column
export function prospectView(clients, lifeOf, data) {
  const stageOf = (c) => { const s = data.rows[c.id]; if (s && s.stage === 'Lost') return 'Lost'; if (lifeOf(c) !== 'New') return 'Won'; return (s && s.stage) || 'Not contacted'; };
  // the board: every new client (no requirement yet), and anyone who was moved on the board (a Won one stays visible 60 days)
  const list = clients.filter((c) => lifeOf(c) === 'New' || (data.rows[c.id] && (data.rows[c.id].stage === 'Lost' || (Date.now() - new Date(data.rows[c.id].at).getTime()) < 60 * 86400000)));
  return { stageOf, list };
}
const STAGE_CHART_TONE = { 'Not contacted': 'grey', Contacted: 'blue', 'Proposal sent': 'yellow', Won: 'green', Lost: 'red' }; // the pie's colours
// THE SUMMARY ON TOP OF THE PROSPECTS (founder 2026-12-08: "pie charts & bar graphs th ilaagey ... not only dashboard, entire crm"): the
// cards count the board's own columns (before any search), the pie is those columns, a BDE bar searches the board for that BDE
export function ProspectSummary({ clients, lifeOf, stages, onBde }) {
  const data = stages && stages.data;
  if (!data) return null;
  const { stageOf, list } = prospectView(clients, lifeOf, data);
  const n = (st) => list.filter((c) => stageOf(c) === st).length;
  const fresh = clients.filter((c) => lifeOf(c) === 'New');
  const added = thisMonth(fresh, (c) => c.createdAt).length;
  const lost = list.filter((c) => stageOf(c) === 'Lost');
  const why = countBy(lost, (c) => data.rows[c.id] && data.rows[c.id].lostReason).filter((r) => r.key !== '—');
  const bdeOf = (c) => c.bdeLabel || c.bdeName || 'No BDE yet';
  return (
    <CrmSummary label="Prospects summary">
      <Tiles items={[
        { label: 'New clients (no requirement yet)', value: fresh.length, sub: `${n('Not contacted')} not contacted yet · ${added} added this month` },
        { label: 'Contacted', value: n('Contacted'), sub: 'Spoken to, no meeting yet' },
        { label: 'Meeting / proposal sent', value: n('Meeting') + n('Proposal sent'), sub: `${n('Meeting')} meeting · ${n('Proposal sent')} proposal sent` },
        { label: 'Won', value: n('Won'), sub: 'First requirement came (on the board 60 days)', tone: n('Won') ? 'good' : '' },
        { label: 'Lost', value: lost.length, sub: why.length ? `Most often: ${why[0].label}` : 'No prospect lost', tone: lost.length ? 'bad' : '' },
      ]} />
      <ChartRow>
        <PieCard title="Prospects by stage" sub="the board's columns" data={countBy(list, stageOf, { order: data.stages, tones: STAGE_CHART_TONE })} />
        <BarsCard title="New clients added each month" sub="every client, by the day it was added" data={byMonth(clients, (c) => c.createdAt)} />
        <BarsCard horizontal title="Prospects by BDE" sub={onBde ? 'on the board · press one to show only theirs' : 'on the board'} data={countBy(list, bdeOf, { top: 8, onPick: onBde ? (k) => { if (k !== 'No BDE yet') onBde(k); } : undefined })} />
      </ChartRow>
    </CrmSummary>
  );
}
export function ProspectBoard({ clients, lifeOf, q, stages }) {
  const open360 = useClient360();
  const own = useGet(stages ? null : '/crm/staffing/stages'); // the page passes its stages; alone, the board loads them itself
  const { data, err, reload } = stages || own;
  const [lose, setLose] = useState(null);
  const [msg, setMsg] = useState(null);
  const needle = String(q || '').trim().toLowerCase();
  if (err) return <div className="notice" role="alert">{err}</div>;
  if (!data) return <div className="small-muted">Loading the prospect stages…</div>;
  const { stageOf, list: onBoard } = prospectView(clients, lifeOf, data);
  const list = onBoard.filter((c) => !needle || `${c.name} ${c.bdeLabel || c.bdeName || ''} ${c.ownerDepartment || ''}`.toLowerCase().includes(needle));
  const move = (c, stage, extra = {}) => api.put('/crm/staffing/stage', { clientId: c.id, stage, ...extra })
    .then((r) => { setMsg({ text: r.data.message }); reload(); }).catch((e) => setMsg({ bad: true, text: errOf(e, 'It did not move.') }));
  const lost = list.filter((c) => stageOf(c) === 'Lost');
  const reasons = data.lostReasons.map((k) => ({ key: k, label: k, value: lost.filter((c) => data.rows[c.id] && data.rows[c.id].lostReason === k).length }));
  return (
    <>
      <Flash msg={msg} />
      <div className="crm-client-board">
        {data.stages.map((st) => {
          const col = list.filter((c) => stageOf(c) === st);
          return (
            <div key={st} className="crm-client-col">
              <div className="crm-client-col-head"><b><StatusChip status={st} tone={STAGE_TONE[st]} /></b> <span className="small-muted">{col.length}</span></div>
              {col.slice(0, 60).map((c) => {
                const s = data.rows[c.id];
                return (
                  <div key={c.id} className="crm-client-card">
                    <button type="button" className="link-btn" style={{ textAlign: 'left' }} onClick={() => open360(c)}><b>{c.name}</b></button>
                    <span className="small-muted">{[deptLabel(c.ownerDepartment) || c.ownerDepartment, c.bdeLabel || c.bdeName].filter(Boolean).join(' · ')}</span>
                    {s && s.lostReason && st === 'Lost' ? <span className="small-muted">{`Lost: ${s.lostReason}`}</span> : null}
                    {s && s.at ? <span className="small-muted" style={{ fontSize: 11 }}>{`${s.byName || ''} · ${day(s.at)}`}</span> : <span className="small-muted" style={{ fontSize: 11 }}>{`Added ${day(c.createdAt)}`}</span>}
                    {data.canEdit && st !== 'Won' && (
                      <select className="input" style={{ width: '100%', marginTop: 4, padding: '2px 6px', fontSize: 12.5 }} aria-label={`Move ${c.name}`} value="" onChange={(e) => { const v = e.target.value; if (!v) return; if (v === 'Lost') setLose(c); else move(c, v); }}>
                        <option value="">Move to…</option>
                        {data.stages.filter((x) => x !== st && x !== 'Won').map((x) => <option key={x} value={x}>{x}</option>)}
                      </select>
                    )}
                  </div>
                );
              })}
              {col.length > 60 && <div className="small-muted">{`${col.length - 60} more - search to find one`}</div>}
              {!col.length && <div className="small-muted">None</div>}
            </div>
          );
        })}
      </div>
      <div className="small-muted" style={{ margin: '6px 0 12px', fontSize: 12 }}>Won comes by itself when the client's first requirement arrives. Lost asks why.</div>
      {lost.length > 0 && <Panel title={`Why prospects were lost (${lost.length})`}><BarList rows={reasons} /></Panel>}
      {lose && <LostModal c={lose} reasons={data.lostReasons} onClose={() => setLose(null)} onSave={(reason, note) => { move(lose, 'Lost', { lostReason: reason, note }); setLose(null); }} />}
    </>
  );
}
function LostModal({ c, reasons, onClose, onSave }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  return (
    <Modal title={`Lost: ${c.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!reason} onClick={() => onSave(reason, note)}>Mark as lost</button></>}>
      <label className="small-muted" htmlFor="lost-why">Why was it lost?</label>
      <select id="lost-why" className="input" style={{ marginBottom: 10 }} value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Pick a reason</option>{reasons.map((r) => <option key={r}>{r}</option>)}</select>
      <textarea className="input" rows={3} placeholder="A note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

// ---- Clients: contacts with roles -------------------------------------------------------------------------------------------------
export function ContactsView({ q }) {
  const { data, err, reload } = useGet('/crm/staffing/contacts');
  const [show, setShow] = useState('');
  const [edit, setEdit] = useState(null);
  const [allOf, setAllOf] = useState(null); // founder 2026-12-07: "plus more ani click chesthey, em raavateldhu" - every contact of one client
  const [msg, setMsg] = useState(null);
  const needle = String(q || '').trim().toLowerCase();
  if (err) return <div className="notice" role="alert">{err}</div>;
  if (!data) return <div className="small-muted">Loading the contacts…</div>;
  const hasPhone = (r) => r.people.some((p) => p.phone || p.whatsapp);
  const rows = data.rows.filter((r) => (!needle || `${r.client} ${r.bde || ''} ${r.people.map((p) => p.name).join(' ')}`.toLowerCase().includes(needle))
    && (!show || (show === 'none' ? !r.people.length : show === 'nophone' ? !hasPhone(r) : r.people.length > 0)))
    .sort((a, b) => b.people.length - a.people.length || a.client.localeCompare(b.client));
  const cell = (r, slot) => {
    const p = r.people.find((x) => x.slot === slot);
    if (!p) return <span className="cell-muted">—</span>;
    return <>{p.name ? <b>{p.name}</b> : null}{p.designation ? <span className="small-muted">{` · ${p.designation}`}</span> : null}
      {p.phone ? <div><a href={`tel:${p.phone}`}>{p.phone}</a></div> : null}{p.email ? <div><a href={`mailto:${p.email}`}>{p.email}</a></div> : null}</>;
  };
  // THE CARDS ON TOP (founder 2026-12-08, "entire crm" neat): the same four counts as the drop-down, a card picks it
  const nNone = data.rows.filter((r) => !r.people.length).length;
  const nNoPhone = data.rows.filter((r) => !hasPhone(r)).length;
  const pickShow = (v) => () => setShow((x) => (x === v ? '' : v));
  return (
    <>
    <CrmSummary label="Contacts summary">
      <Tiles items={[
        { label: 'Clients', value: data.rows.length, sub: 'All clients on this list', onClick: pickShow(''), title: 'Show every client' },
        { label: 'With contacts', value: data.rows.length - nNone, sub: 'At least one person saved', tone: 'good', onClick: pickShow('some'), title: 'Show only these' },
        { label: 'No contact saved', value: nNone, sub: 'Add the client\'s people', tone: nNone ? 'bad' : '', onClick: pickShow('none'), title: 'Show only these' },
        { label: 'No phone number', value: nNoPhone, sub: 'Nobody to call or WhatsApp', tone: nNoPhone ? 'warn' : '', onClick: pickShow('nophone'), title: 'Show only these' },
      ]} />
    </CrmSummary>
    <Panel title={`Contacts (${rows.length})`} sub="The people at each client and their role - press Add / change to fill them in" flush
      extra={<select className="input" style={{ width: 'auto' }} aria-label="Which clients" value={show} onChange={(e) => setShow(e.target.value)}>
        <option value="">{`All clients (${data.rows.length})`}</option>
        <option value="none">{`No contact saved (${data.rows.filter((r) => !r.people.length).length})`}</option>
        <option value="nophone">{`No phone number (${data.rows.filter((r) => !hasPhone(r)).length})`}</option>
        <option value="some">{`With contacts (${data.rows.filter((r) => r.people.length).length})`}</option>
      </select>}>
      <div style={{ padding: '8px 12px 0' }}><Flash msg={msg} /></div>
      <div className="tbl-wrap">
        <table className="table">
          <thead><tr><th>Client</th>{data.slots.map((s) => <th key={s.slot}>{s.role}</th>)}<th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.clientId}>
              <td><HLink to={clientHx(r.clientId)}><b>{r.client}</b></HLink><div className="small-muted" style={{ fontSize: 11.5 }}>{[deptLabel(r.department) || r.department, r.bde].filter(Boolean).join(' · ')}</div>{r.people.some((p) => p.extra) && <button type="button" className="link-btn" style={{ fontSize: 11.5, padding: 0 }} onClick={() => setAllOf(r)}>{`+${r.people.filter((p) => p.extra).length} more contact(s)`}</button>}</td>
              {data.slots.map((s) => <td key={s.slot}>{cell(r, s.slot)}</td>)}
              <td><button type="button" className="btn btn-sm" onClick={() => setEdit(r)}>Add / change</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {allOf && (
        <Modal title={`Contacts — ${allOf.client}`} size="wide" onClose={() => setAllOf(null)}
          footer={<button type="button" className="btn" onClick={() => { const r = allOf; setAllOf(null); setEdit(r); }}>Add / change</button>}>
          <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
            <table className="table" style={{ width: '100%' }}>
              <thead><tr><th>Role</th><th>Name</th><th>Phone</th><th>E-mail</th></tr></thead>
              <tbody>{allOf.people.filter((p) => p.name || p.phone || p.email).map((p) => (
                <tr key={p.slot}>
                  <td className="cell-muted">{p.role || 'Contact'}</td>
                  <td><b>{p.name || '—'}</b>{p.designation ? <div className="small-muted" style={{ fontSize: 11.5 }}>{p.designation}</div> : null}</td>
                  <td>{p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : <span className="cell-muted">—</span>}</td>
                  <td style={{ wordBreak: 'break-all' }}>{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : <span className="cell-muted">—</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Modal>
      )}
      {edit && <ContactModal r={edit} slots={data.slots} onClose={() => setEdit(null)} onSaved={(text) => { setMsg({ text }); setEdit(null); reload(); }} />}
    </Panel>
    </>
  );
}
function ContactModal({ r, slots, onClose, onSaved }) {
  const start = {};
  slots.forEach((s) => { const p = r.people.find((x) => x.slot === s.slot) || {}; Object.entries(s.fields).forEach(([k, col]) => { start[col] = p[k] || ''; }); });
  const [v, setV] = useState(start);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  // ONE CONTACT LIST (2026-12-07): a client on the Contacts list saves there (the ATS client page and the Client 360 show the same people);
  // a client still on the old four fields saves those fields, as before
  const ROLE_FOR = { primary: 'Principal', secondary: 'Other', recruitment: 'HR', billing: 'Finance' };
  const save = async () => {
    const body = {};
    Object.keys(v).forEach((k) => { if (String(v[k] || '').trim() !== String(start[k] || '').trim()) body[k] = String(v[k] || '').trim() || null; });
    if (!Object.keys(body).length) { onClose(); return; }
    setBusy(true);
    try {
      if (r.store === 'contacts') {
        for (const s of slots) { // eslint-disable-line no-restricted-syntax
          const cols = Object.entries(s.fields);
          if (!cols.some(([, col]) => col in body)) continue; // eslint-disable-line no-continue
          const val = Object.fromEntries(cols.map(([k, col]) => [k, String(v[col] || '').trim()]));
          const p = r.people.find((x) => x.slot === s.slot);
          // eslint-disable-next-line no-await-in-loop
          if (p && p.contactId) await api.put(`/ats-clients/contacts/${p.contactId}`, val);
          // eslint-disable-next-line no-await-in-loop
          else if (val.name || val.phone || val.email) await api.post(`/ats-clients/clients/${r.clientId}/contacts`, { role: ROLE_FOR[s.slot] || 'Other', ...val });
        }
      } else {
        await api.put(`/clients/${r.clientId}`, body);
      }
      onSaved(`${r.client}: contacts saved.`);
    } catch (e) { setBusy(false); setMsg({ bad: true, text: errOf(e, 'The contacts did not save.') }); }
  };
  const LABEL = { name: 'Name', designation: 'Designation', phone: 'Phone', email: 'Email', whatsapp: 'WhatsApp' };
  return (
    <Modal title={`Contacts - ${r.client}`} size="wide" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save contacts'}</button></>}>
      <Flash msg={msg} />
      {slots.map((s) => (
        <fieldset key={s.slot} style={{ border: '1px solid var(--border, #e2e8f0)', borderRadius: 10, padding: '8px 10px', marginBottom: 10 }}>
          <legend style={{ padding: '0 6px', fontWeight: 600 }}>{s.role}</legend>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
            {Object.entries(s.fields).map(([k, col]) => <input key={col} className="input" aria-label={`${s.role} ${LABEL[k]}`} placeholder={LABEL[k]} type={k === 'email' ? 'email' : k === 'phone' || k === 'whatsapp' ? 'tel' : 'text'} value={v[col]} onChange={(e) => setV((x) => ({ ...x, [col]: e.target.value }))} />)}
          </div>
        </fieldset>
      ))}
      <div className="small-muted">Saved on the client's Contacts: the same people the ATS client page and the client's profile show.</div>
    </Modal>
  );
}

// ---- Follow-ups: WhatsApp / email the client from the row -------------------------------------------------------------------------
export function useClientContacts() {
  const { data } = useGet('/crm/staffing/contacts');
  return useMemo(() => new Map(((data && data.rows) || []).map((r) => [r.clientId, r])), [data]);
}
export function SendFollowUp({ c, contacts }) {
  const [open, setOpen] = useState(false);
  const row = contacts.get(c.id);
  const people = (row && row.people) || [];
  const phoneOne = people.find((p) => digits(p.whatsapp || p.phone));
  const mailOne = people.find((p) => p.email);
  if (!phoneOne && !mailOne) return <span className="cell-muted" title="Add a contact in Clients › Contacts">No contact</span>;
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>Send follow-up</button>
      {open && <SendModal c={c} people={people} onClose={() => setOpen(false)} />}
    </>
  );
}
function SendModal({ c, people, onClose }) {
  const reachable = people.filter((p) => digits(p.whatsapp || p.phone) || p.email);
  const [who, setWho] = useState(0);
  const p = reachable[who] || {};
  const open = Number(c.openRequirements) || 0;
  const [text, setText] = useState(`Hello ${p.name || ''},\n\n${open ? `Following up on the ${open} open position(s) at ${c.name}. Could you share your feedback on the profiles we sent and the interview slots?` : `Checking in from TeamLink - do you have any new openings at ${c.name} we can help you fill?`}${c.nextAction ? `\n\n(${c.nextAction})` : ''}\n\nThank you,\nTeamLink`);
  const [msg, setMsg] = useState(null);
  const log = (how) => api.post('/client-followlog', { clientId: c.id, note: `${how} follow-up sent to ${p.name || 'the client'}: ${text.replace(/\s+/g, ' ').slice(0, 400)}` })
    .then(() => setMsg({ text: `Opened ${how}. The follow-up is written on ${c.name}'s log.` })).catch((e) => setMsg({ bad: true, text: errOf(e, 'Opened, but the log line did not save.') }));
  const wa = () => { window.open(`https://wa.me/${digits(p.whatsapp || p.phone)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); log('WhatsApp'); };
  const mail = () => { window.location.href = `mailto:${p.email}?subject=${encodeURIComponent(`Follow-up - ${c.name}`)}&body=${encodeURIComponent(text)}`; log('Email'); };
  return (
    <Modal title={`Follow-up - ${c.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Close</button>
      {p.email && <button type="button" className="btn" onClick={mail}>Email</button>}
      {digits(p.whatsapp || p.phone) && <button type="button" className="btn btn-primary" onClick={wa}>WhatsApp</button>}</>}>
      <Flash msg={msg} />
      {reachable.length > 1 && <select className="input" style={{ marginBottom: 8 }} aria-label="To" value={who} onChange={(e) => setWho(Number(e.target.value))}>{reachable.map((x, i) => <option key={x.slot} value={i}>{`${x.name || x.role} (${x.role})`}</option>)}</select>}
      <div className="small-muted" style={{ marginBottom: 6 }}>{`To ${p.name || p.role}: ${[p.whatsapp || p.phone, p.email].filter(Boolean).join(' · ')}`}</div>
      <textarea className="input" rows={8} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
      <div className="small-muted" style={{ marginTop: 6 }}>WhatsApp / your mail opens with this text; you press send there. The line goes on the client's follow-up log.</div>
    </Modal>
  );
}
export function CsatDuePanel() {
  const { data, err, reload } = useGet('/crm/staffing/csat');
  return (
    <Panel title={`Satisfaction calls due${data ? ` (${data.due.length})` : ''}`} sub="People who joined 30+ days ago (last 4 months) - ask the client how it is going" flush>
      {err && <div className="notice" role="alert">{err}</div>}
      {!data && !err && <div className="small-muted" style={{ padding: 12 }}>Loading…</div>}
      {data && <CsatDueTable rows={data.due} canEdit={data.canEdit} onSaved={reload} />}
    </Panel>
  );
}

// WRITE A FOLLOW-UP FROM THE ROW (the CRM research, 2026-12-02: "Complete / Reschedule" on Next steps due): what happened, and the day
// to call back - the client's follow-up log gets the line and the reminder pops up on that day (utils/followUpReminders.js).
export function WriteFollowUp({ c }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [remindOn, setRemindOn] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const save = () => {
    setBusy(true);
    api.post('/client-followlog', { clientId: c.id, note, remindOn: remindOn || undefined })
      .then((r) => { setMsg({ text: (r.data && r.data.message) || 'Saved.' }); setNote(''); setRemindOn(''); })
      .catch((e) => setMsg({ bad: true, text: errOf(e, 'It did not save.') }))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => { setOpen(true); setMsg(null); }}>Write follow-up</button>
      {open && (
        <Modal title={`Follow-up - ${c.name}`} onClose={() => setOpen(false)} footer={<><button type="button" className="btn" onClick={() => setOpen(false)}>Close</button><button type="button" className="btn btn-primary" disabled={busy || note.trim().length < 3} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
          <Flash msg={msg} />
          {c.nextAction && <div className="small-muted" style={{ marginBottom: 8 }}>{`Next step: ${c.nextAction}`}</div>}
          <textarea className="input" rows={4} placeholder="What happened - call, WhatsApp, meeting, email - and what is next" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What happened" />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
            <label className="small-muted" htmlFor={`wf-${c.id}`}>Call back on (reschedule)</label>
            <input id={`wf-${c.id}`} className="input" type="date" style={{ width: 'auto' }} min={today} value={remindOn} onChange={(e) => setRemindOn(e.target.value)} />
          </div>
        </Modal>
      )}
    </>
  );
}

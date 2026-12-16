import { useEffect, useState } from 'react';
import Combo from '../../../components/Combo.jsx';
import MultiPick from '../../../components/MultiPick.jsx';
import api from '../../../api';
import PeriodPicker, { ALL_TIME, isAllTime, periodText } from '../../../components/accounts/PeriodPicker.jsx';

// 1. GLOBAL FILTERS (Accounts spec S8.2) — the same set drives every section
// below. Options and counts come from the server (utils/accountsControl.js
// facets): each list is counted over the invoices matching every OTHER
// filter, so picking a Department narrows Section, Role and Employee (and
// Client) to it. A choice the list no longer offers is cleared.
export const PRESETS = ['all', 'today', 'thisWeek', 'thisMonth', 'lastMonth', 'thisQuarter', 'cfy', 'custom'];
export const BLANK = {
  period: ALL_TIME, client: '', dept: '', section: '', role: '', emp: '', q: '', status: '', gstType: '', tds: '', tdsStatus: '', pay: '',
  xCategory: '', xVendor: '', xGst: '', xStatus: '', xMode: '', xState: '', xSource: '', xRepeats: '',
};
// A change to one level clears the levels under it (Department → Section →
// Role → Employee).
const BELOW = { dept: ['section', 'role', 'emp'], section: ['role', 'emp'], role: ['emp'] };

export default function Filters({
  value, onChange, facets, counts, loading,
}) {
  const [q, setQ] = useState(value.q);
  useEffect(() => { setQ(value.q); }, [value.q]);
  // The search box goes to the server a moment after typing stops.
  useEffect(() => {
    if (q === value.q) return undefined;
    const t = setTimeout(() => onChange({ ...value, q }), 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => {
    const next = { ...value, [k]: v || '' };
    (BELOW[k] || []).forEach((x) => { next[x] = ''; });
    onChange(next);
  };
  const f = facets || {};
  const opts = (k) => f[k] || [];
  const labelOf = (k, v) => (opts(k).find((o) => o.value === v) || {}).label || v;
  // Several at once, with Select all / Clear all (founder 2026-12-16): the value stays one string "a|b|c", which the server reads as a list.
  const many = (v) => String(v || '').split('|').filter(Boolean);
  const pick = (k, label, allLabel) => {
    const list = opts(k);
    const picked = many(value[k]);
    const shown = [...picked.filter((c) => !list.some((o) => o.value === c)).map((c) => ({ value: c, label: labelOf(k, c), count: 0 })), ...list];
    return (
      <div className="acd-f">
        <span>{label} · {list.length}</span>
        <MultiPick bulk value={picked} onChange={(v) => set(k, v.join('|'))} placeholder={allLabel} loading={loading && !list.length}
          options={shown.map((o) => ({ value: o.value, label: `${o.label} · ${o.count}`, sub: o.sub }))} labelOf={(v) => labelOf(k, v)} />
      </div>
    );
  };

  // the Invoices page's own filters, picked here too (founder 2026-12-16)
  const fixed = (k, label, allLabel, list) => (
    <label className="acd-f">
      <span>{label}</span>
      <Combo value={value[k]} onChange={(e) => set(k, e.target.value)}>
        <option value="">{allLabel}</option>
        {list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Combo>
    </label>
  );
  const PAY = [['Paid', 'Fully received'], ['Owing', 'Money still to come'], ['Late', 'Late (past due date)']];
  const TDSY = [['Cut', 'TDS cut by the client'], ['None', 'No TDS']];
  // The expense filters: the Office page's own (founder 2026-12-16: "expenses ki related filters ledu, add cheyyu"), lists from its ledger.
  const [xf, setXf] = useState(null);
  useEffect(() => {
    let live = true;
    api.get('/office-expenses/ledger', { params: { page: 1, pageSize: 1 } }).then((r) => { if (live) setXf((r.data.options || {}).facets || {}); }).catch(() => { if (live) setXf({}); });
    return () => { live = false; };
  }, []);
  const xo = (k) => ((xf || {})[k] || []).map((o) => ({ value: o.value, label: o.label || o.value, count: o.n }));
  const xMany = (k, label, allLabel, key) => {
    const picked = many(value[key]);
    const list = xo(k);
    const shown = [...picked.filter((c) => !list.some((o) => o.value === c)).map((c) => ({ value: c, label: c, count: 0 })), ...list];
    return (
      <div className="acd-f">
        <span>{label} · {list.length}</span>
        <MultiPick bulk value={picked} onChange={(v) => set(key, v.join('|'))} placeholder={allLabel} loading={xf === null}
          options={shown.map((o) => ({ value: o.value, label: `${o.label} (${o.count})` }))} labelOf={(v) => v} />
      </div>
    );
  };
  const xOne = (k, label, allLabel, key) => (
    <label className="acd-f">
      <span>{label}</span>
      <Combo value={value[key]} onChange={(e) => set(key, e.target.value)}>
        <option value="">{allLabel}</option>
        {xo(k).map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
      </Combo>
    </label>
  );
  const chips = [
    !isAllTime(value.period) && { k: 'period', l: 'Period', v: periodText(value.period), clear: () => onChange({ ...value, period: ALL_TIME }) },
    value.client && { k: 'client', l: 'Client', v: many(value.client).map((c) => labelOf('client', c)).join(', '), clear: () => set('client', '') },
    value.dept && { k: 'dept', l: 'Department', v: many(value.dept).map((c) => labelOf('dept', c)).join(', '), clear: () => set('dept', '') },
    value.section && { k: 'section', l: 'Section', v: many(value.section).map((c) => labelOf('section', c)).join(', '), clear: () => set('section', '') },
    value.role && { k: 'role', l: 'Role', v: many(value.role).join(', '), clear: () => set('role', '') },
    value.emp && { k: 'emp', l: 'Employee', v: many(value.emp).map((c) => labelOf('emp', c)).join(', '), clear: () => set('emp', '') },
    value.status && { k: 'status', l: 'Invoice status', v: many(value.status).join(', '), clear: () => set('status', '') },
    value.pay && { k: 'pay', l: 'Payment', v: (PAY.find((x) => x[0] === value.pay) || [])[1] || value.pay, clear: () => set('pay', '') },
    value.gstType && { k: 'gstType', l: 'GST kind', v: many(value.gstType).map((c) => labelOf('gstType', c)).join(', '), clear: () => set('gstType', '') },
    value.tds && { k: 'tds', l: 'TDS', v: (TDSY.find((x) => x[0] === value.tds) || [])[1] || value.tds, clear: () => set('tds', '') },
    value.tdsStatus && { k: 'tdsStatus', l: 'TDS status', v: many(value.tdsStatus).join(', '), clear: () => set('tdsStatus', '') },
    value.xCategory && { k: 'xCategory', l: 'Expense category', v: many(value.xCategory).join(', '), clear: () => set('xCategory', '') },
    value.xVendor && { k: 'xVendor', l: 'Vendor', v: many(value.xVendor).join(', '), clear: () => set('xVendor', '') },
    value.xGst && { k: 'xGst', l: 'GST on the bill', v: ((xo('gst').find((o) => o.value === value.xGst) || {}).label) || value.xGst, clear: () => set('xGst', '') },
    value.xStatus && { k: 'xStatus', l: 'Bill status', v: ((xo('status').find((o) => o.value === value.xStatus) || {}).label) || value.xStatus, clear: () => set('xStatus', '') },
    value.xMode && { k: 'xMode', l: 'Payment mode', v: many(value.xMode).join(', '), clear: () => set('xMode', '') },
    value.xState && { k: 'xState', l: 'Vendor state', v: many(value.xState).join(', '), clear: () => set('xState', '') },
    value.xSource && { k: 'xSource', l: 'Bill source', v: value.xSource, clear: () => set('xSource', '') },
    value.xRepeats && { k: 'xRepeats', l: 'Repeats', v: value.xRepeats, clear: () => set('xRepeats', '') },
    value.q && { k: 'q', l: 'Search', v: value.q, clear: () => { setQ(''); onChange({ ...value, q: '' }); } },
  ].filter(Boolean);

  return (
    <section className="acd-sec" id="filters" aria-label="Filters">
      <h2><span className="acd-n">1</span> Filters</h2>
      <p className="acd-q">Every number on this page follows these filters.</p>
      <div className="acd-filters">
        <PeriodPicker className="acd-cal" value={value.period} onChange={(v) => onChange({ ...value, period: v || ALL_TIME })} presets={PRESETS} label="Calendar" />
        {pick('client', 'Client', 'All clients', true)}
        {pick('dept', 'Department', 'All departments')}
        {pick('section', 'Section', 'All sections')}
        {pick('role', 'Role', 'All roles', true)}
        {pick('emp', 'Employee', 'All employees', true)}
        {pick('status', 'Invoice status', 'All statuses')}
        {fixed('pay', 'Payment', 'Any', PAY)}
        {pick('gstType', 'GST kind', 'All kinds')}
        {fixed('tds', 'TDS', 'Any', TDSY)}
        {pick('tdsStatus', 'TDS status', 'All')}
        <div className="acd-f wide" style={{ gridColumn: '1 / -1', borderTop: '1px solid var(--acd-line, #e5e7eb)', paddingTop: 8, marginTop: 4 }}><b style={{ fontSize: 12 }}>Expenses (office bills)</b></div>
        {xMany('category', 'Category', 'All categories', 'xCategory')}
        {xMany('vendor', 'Vendor', 'All vendors', 'xVendor')}
        {xOne('gst', 'GST on the bill', 'All bills', 'xGst')}
        {xOne('status', 'Bill status', 'All', 'xStatus')}
        {xMany('mode', 'Payment mode', 'All payment modes', 'xMode')}
        {xMany('state', 'State (vendor)', 'All states', 'xState')}
        {xOne('source', 'Source', 'All sources', 'xSource')}
        {xOne('repeats', 'Repeats', 'All', 'xRepeats')}
        <label className="acd-f wide">
          <span>Search anything</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search candidate, client, phone, invoice no, position, employee, vendor..." />
        </label>
      </div>
      <div className="acd-chips">
        {chips.map((c) => (
          <span key={c.k} className="acd-chip">{c.l}: <b>{c.v}</b><button type="button" onClick={c.clear} aria-label={`Remove ${c.l}`}>×</button></span>
        ))}
        {chips.length > 0 && <button type="button" className="btn btn-sm" onClick={() => { setQ(''); onChange(BLANK); }}>Clear filters</button>}
        <span className="acd-note" style={{ marginLeft: 'auto', marginTop: 0 }}>
          {loading ? 'Updating…' : counts ? `${counts.invoicesShown} of ${counts.invoicesEver} invoices · ${counts.expensesShown} office bills` : ''}
        </span>
      </div>
    </section>
  );
}

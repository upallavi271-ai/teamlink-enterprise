import { useEffect, useMemo, useRef, useState } from 'react';
import { t as tr } from '../../i18n.jsx'; // Telugu / Hindi when chosen (market wave 13.06)
import api from '../../api';
import FilterChips from '../FilterChips.jsx';
import './ListPageHeader.css';
import Combo from '../Combo.jsx';
import MultiSelect, { csvToList } from '../ats/MultiSelect.jsx';
import TabStrip from './TabStrip.jsx';

// a row value matches a filter value: the same text, or one of a ticked comma list (a checkbox dropdown's value)
export const valueIn = (v, x) => String(x ?? '') === String(v ?? '') || csvToList(v).includes(String(x ?? ''));

// ---------------------------------------------------------------------------
// THE SAME LAYOUT IN EVERY MODULE (user's spec 2026-10-03 §B):
//
//   Candidates & Pipeline     [ Import ] [ Export ] [ History ]  [ + Add Candidate ]
//   Where is each candidate right now?
//    To do 12 | Active | Interview | Selected | Joined
//    [ Search...                      ] [ Filters (3) ]  [ Sort: newest ]
//    Medical ✕   Orbit Software ✕   Ravi K. ✕          Clear all
//    ──────────────────────────────────────────────────────────
//    table
//    Showing 1 to 25 of 7,794
//
//   <ListPageHeader title="Candidates & Pipeline" question="Where is each candidate right now?"
//     data={<AtsDataTools … />} primary={<button className="btn btn-primary">+ Add Candidate</button>} />
//   <StatusTabs tabs={[{ key, label, count, hint }]} value={tab} onChange={setTab} hideZero={!admin} />
//   <ListToolbar search={q} onSearch={setQ} filterCount={n} panel={<>…FacetSelect…</>}
//     sort={sort} sortOptions={[['new','Newest']]} onSort={setSort} chips={chips} onClearAll={clear} />
//   …table…
//   <ListFooter from={1} to={25} total={7794} />
//
// ONE primary button; import / export are SEPARATE plain buttons (user change
// 2026-10-03: no dropdown) — Import · Export · History
// (components/AtsDataTools.jsx). Filters are ONE button opening a panel;
// what is set shows as removable chips + "Clear all". Filter options carry
// counts and an option with nothing behind it is not offered (FacetSelect).
// ---------------------------------------------------------------------------

export default function ListPageHeader({
  title, question, sub, data, primary, extra, className = '',
}) {
  return (
    <div className={`page-head lph-head ${className}`}>
      <div className="lph-titles">
        <h1>{typeof title === 'string' ? tr(title) : title}</h1>
        {question && <div className="lph-question">{typeof question === 'string' ? tr(question) : question}</div>}
        {sub && <div className="page-sub lph-sub">{sub}</div>}
      </div>
      <div className="lph-actions">
        {extra}
        {data}
        {primary}
      </div>
    </div>
  );
}

// Status tabs with counts. hideZero: a tab with 0 is not drawn (non-admins —
// "don't show empty things"), except the one that is selected.
// 2026-11-20 (founder: "give clear tabs"): drawn by the one TabStrip — at most five tabs on screen (the rest, and any
// tab marked `more`, under "More"), a tooltip on every tab and one caption line: the open tab's hint, else `note`.
export function StatusTabs({
  tabs = [], value, onChange, hideZero = false, label = 'Status', extra, className = '', note = '', maxMain = 5,
}) {
  const shown = tabs.filter((t) => !hideZero || t.key === value || t.count === undefined || t.count === null || Number(t.count) > 0);
  if (!shown.length) return null;
  return (
    <div className={`lph-tabs ${className}`}>
      <TabStrip label={label} tabs={shown} value={value} onChange={onChange} note={note} maxMain={maxMain} />
      {extra}
    </div>
  );
}

// [ Search ] [ Filters (n) ] [ Sort ] (+ saved views, extra on the right),
// the Filters panel, then the chips + Clear all.
export function ListToolbar({
  search, onSearch, onSearchSubmit, placeholder = 'Search…', searchWidth = 280,
  filterCount = 0, panel, panelFooter, defaultOpen = false,
  sort, sortOptions, onSort, sortExtra,
  savedViews, right, chips = [], onClearAll, className = '', searchHint = null, afterSearch = null,
}) {
  const [open, setOpen] = useState(defaultOpen);
  const wrap = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  const hasPanel = !!panel;
  return (
    <div className={`lph-bar ${className}`} ref={wrap}>
      <div className="lph-row">
        {onSearch && (
          <input
            type="search"
            className="lph-search"
            placeholder={tr(placeholder)}
            value={search || ''}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && onSearchSubmit) { e.preventDefault(); onSearchSubmit(); } }}
            style={{ minWidth: searchWidth }}
            aria-label="Search"
          />
        )}
        {afterSearch}
        {hasPanel && (
          <button
            type="button"
            className={`btn btn-sm lph-filters-btn${open ? ' on' : ''}${filterCount ? ' set' : ''}`}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {`${tr('Filters')}${filterCount ? ` (${filterCount})` : ''}`} <span aria-hidden="true">{open ? '▴' : '▾'}</span>
          </button>
        )}
        {sortOptions && sortOptions.length > 1 && (
          <label className="lph-sort">
            <span>{tr('Sort')}</span>
            <Combo value={sort} onChange={(e) => onSort(e.target.value)}>
              {sortOptions.map(([k, l]) => <option key={k} value={k}>{typeof l === 'string' ? tr(l) : l}</option>)}
            </Combo>
            {sortExtra}
          </label>
        )}
        {savedViews}
        {right && <span className="lph-right">{right}</span>}
      </div>
      {searchHint && <div className="small-muted lph-search-hint" style={{ fontSize: 11.5, margin: '4px 0 0 2px' }}>{searchHint}</div>}
      {hasPanel && open && (
        <div className="lph-panel" role="region" aria-label="Filters">
          <div className="lph-panel-grid">{panel}</div>
          <div className="lph-panel-foot">
            {panelFooter}
            {onClearAll && filterCount > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={onClearAll}>{tr('Clear all')}</button>}
            <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>{tr('Done')}</button>
          </div>
        </div>
      )}
      <FilterChips filters={chips} onClearAll={onClearAll} label="" className="lph-chips" />
    </div>
  );
}

// "Showing 1 to 25 of 7,794"
export function ListFooter({
  from, to, total, noun = '', children,
}) {
  if (!total) return children ? <div className="lph-foot">{children}</div> : null;
  const f = (n) => Number(n || 0).toLocaleString('en-IN');
  return (
    <div className="lph-foot">
      <span>{tr('Showing {from} to {to} of {total}', { from: f(from), to: f(to), total: f(total) })}{noun ? ` ${tr(noun)}` : ''}</span>
      {children}
    </div>
  );
}

// "Client / Internal" always offers BOTH, the empty one with 0 (owner 2027-01-02: "Internal 0 ani pettu"). Used with hideZero={false};
// [] until the counts have arrived, so nothing false is shown while loading.
export const clientAndInternal = (list) => (list ? [['client', 'Client'], ['internal', 'Internal']]
  .map(([value, label]) => list.find((o) => String(o.value) === value) || { value, label, count: 0 }) : []);

// A select whose options carry counts — "Orbit Software (12)". Options with
// 0 are never offered (except the chosen one, so it can be seen and removed);
// with nothing to choose the control is not drawn at all.
// "All specializations (1,234)" (2026-11-18): the first option carries the OVERALL count - the counts of every option added up (or `total`
// when the page passes the server's own total) - so every department / specialization / designation / qualification list shows it.
export function FacetSelect({
  label, value, onChange, options, allLabel, loading = false, style, title, total, multi = false, stacked = false, totalLine = '', parts = null, hideZero = true,
}) {
  // several values at once (founder 2026-11-20): a list whose server takes a comma list of values passes `multi`
  if (multi) return <MultiSelect label={label} value={value} onChange={onChange} options={options} allLabel={allLabel} loading={loading} title={title} stacked={stacked} totalLine={totalLine} parts={parts} hideZero={hideZero} />;
  const list = (options || []).filter((o) => Number(o.count) > 0 || String(o.value) === String(value || ''));
  if (!list.length && !value) return loading ? <span className="lph-facet lph-facet-loading">{label}…</span> : null;
  const counted = list.some((o) => o.count !== undefined && o.count !== null);
  const overall = total !== undefined && total !== null ? Number(total) : (counted ? list.reduce((s, o) => s + (Number(o.count) || 0), 0) : null);
  return (
    <label className="lph-facet" title={title || label}>
      <span className="lph-facet-lbl">{label}</span>
      <Combo value={value || ''} onChange={(e) => onChange(e.target.value)} style={style}>
        <option value="">{`${tr(allLabel || 'Any')}${overall !== null && Number.isFinite(overall) ? ` (${overall.toLocaleString('en-IN')})` : ''}`}</option>
        {list.map((o) => (
          <option key={o.value} value={o.value}>{`${o.label}${o.count !== undefined && o.count !== null ? ` (${Number(o.count).toLocaleString('en-IN')})` : ''}`}</option>
        ))}
      </Combo>
    </label>
  );
}

// A plain labelled control for the panel (date range, number, text).
export function PanelField({ label, children, wide = false }) {
  return (
    <label className={`lph-facet${wide ? ' wide' : ''}`}>
      <span className="lph-facet-lbl">{label}</span>
      {children}
    </label>
  );
}

// Server-counted options: GET /api/ats-io/facets/:module with the screen's
// own filter params (utils/atsFacets.js). Debounced; the last answer wins.
export function useFacets(module, params, { enabled = true } = {}) {
  const key = JSON.stringify(params || {});
  const [state, setState] = useState({ facets: {}, total: null, loading: false });
  useEffect(() => {
    if (!enabled || !module) return undefined;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    const t = setTimeout(() => {
      api.get(`/ats-io/facets/${module}`, { params: params || {} })
        .then((res) => { if (live) setState({ facets: res.data.facets || {}, total: res.data.total, loading: false }); })
        .catch(() => { if (live) setState((s) => ({ ...s, loading: false })); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [module, key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// Browser-counted options for a list the page already holds whole (Clients,
// Recruiter & BDE, Interview Calendar). fields: [{ key, get(row) -> value |
// [values], label?(value,row) }]; values: the current filter values. Each
// field is counted over the rows matching every OTHER set field (cascading).
// match(row, key, value) decides a match (default: get(row) equals / includes).
export function useLocalFacets(rows, fields, values, match) {
  return useMemo(() => {
    const list = Array.isArray(rows) ? rows : [];
    const has = (f, r, v) => {
      if (match) { const m = match(r, f.key, v); if (m !== undefined) return m; }
      const got = f.get(r);
      return (Array.isArray(got) ? got : [got]).some((x) => valueIn(v, x)); // one value or several ticked ones
    };
    const active = fields.filter((f) => values[f.key] !== '' && values[f.key] !== undefined && values[f.key] !== null);
    const out = {};
    fields.forEach((f) => {
      const others = active.filter((a) => a.key !== f.key);
      const counts = new Map();
      const labels = new Map();
      list.forEach((r) => {
        if (!others.every((a) => has(a, r, values[a.key]))) return;
        const got = f.get(r);
        (Array.isArray(got) ? got : [got]).forEach((v) => {
          if (v === null || v === undefined || v === '' || v === '—') return;
          counts.set(String(v), (counts.get(String(v)) || 0) + 1);
          if (f.label && !labels.has(String(v))) labels.set(String(v), f.label(v, r));
        });
      });
      csvToList(values[f.key]).forEach((v) => { if (!counts.has(v)) counts.set(v, 0); }); // a ticked value stays offered, even at 0
      out[f.key] = [...counts.entries()]
        .map(([value, count]) => ({ value, label: labels.get(value) || value, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    });
    return out;
  }, [rows, fields, values, match]);
}

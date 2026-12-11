import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { atsRoleOf } from '../../nav';
import { FacetSelect, useFacets } from './ListPageHeader.jsx';
import './ListPageHeader.css';
import './PageFilterBar.css';
import Combo from '../Combo.jsx';
import MultiSelect, { csvToList, listToCsv } from '../ats/MultiSelect.jsx';
import { PRESETS, presetDates, dateProblem } from '../../utils/dateRanges.js';
import BRAND, { HIRING_TYPES } from '../../brand.js';
import api from '../../api';

// ---------------------------------------------------------------------------
// THE SAME FILTERS ON EVERY PAGE (ATS layout v3, 2026-10-03):
//
//   [ Department ] [ Date range ] [ Client ] [ Recruiter / BDE ]   Clear
//
//   const [filters, setFilters] = usePageFilters();          // state in the URL
//   <PageFilterBar value={filters} onChange={setFilters} />
//   api.get('/x', { params: filterParams(filters) })          // -> API params
//
// value: { department, range, from, to, clientId, recruiterId, bdeId }
//   range: '' (any time) | 'today' | 'week' | 'month' | '30d' | 'custom'
//   from / to: 'YYYY-MM-DD' — filled for every preset by filterParams(); only
//   stored in the URL for 'custom'.
//
// CASCADING with counts: the options come from the SERVER
// (GET /api/ats-io/facets/<facetModule>, backend/src/utils/atsFacets.js),
// counted over the rows matching every OTHER chosen filter and the login's
// own scope — so picking Manufacturing narrows Client and Recruiter / BDE to
// Manufacturing ones. An option with nothing behind it is not offered.
// facetModule defaults to 'requirements' (every requirement carries a
// department, client, recruiter and BDE). Pass `options` to supply your own
// lists instead: { department, clientId, people: [{ value: 'rec:<id>' |
// 'bde:<id>', label, count }] } (e.g. from useLocalFacets).
//
// show: { department, dateRange, client, people } — all true by default.
// A RECRUITER never gets the people filter, and client options are names only.
// URL keys: department, range, from, to, clientId, recruiterId, bdeId (+ jobType).
//
// NISH (IT staffing, VITE_ATS_PROFILE=it-staffing, founder 2026-11-25): no Department picker (every job there is IT); a page whose server
// takes ?jobType= passes show.jobType and gets "Hiring type" (Contract / Full Time / Contract to Hire) in its place. TeamLink: unchanged.
// ---------------------------------------------------------------------------

// The presets are the shared list (utils/dateRanges.js): the same words, in the same order, on every screen.
export const DATE_RANGES = PRESETS;
// MORE FILTERS (founder 2026-12-09): Location (where the person lives OR where the job / client is), Employment type (jobType),
// Number of positions, Freshers / Experienced, Immediate joiners, Years of experience (bands 0-1 ... 10+ / Not recorded, and your own
// From-To years: expYears, expFrom, expTo) - the server rules are in backend utils/atsMoreFilters.js
const KEYS = ['department', 'range', 'from', 'to', 'clientId', 'recruiterId', 'bdeId', 'jobType', 'city', 'positions', 'exp', 'immediate', 'expYears', 'expFrom', 'expTo', 'locCur', 'locPref', 'noticeIn'];
export const EMPTY_FILTERS = Object.freeze({
  department: '', range: '', from: '', to: '', clientId: '', recruiterId: '', bdeId: '', jobType: '', city: '', positions: '', exp: '', immediate: '',
  expYears: '', expFrom: '', expTo: '',
  // Current / Preferred location of the person (the Candidates page's own two filters, founder 2026-12-09)
  locCur: '', locPref: '',
  noticeIn: '', // notice period bands (the ATS Dashboard, founder 2026-12-09)
});

// The dates a range stands for, in IST days. {} for "any time".
export function rangeDates(range, from, to, now = new Date()) {
  return presetDates(range, from, to, now);
}

// Only the filters that are set, ready for an API call's params. The date
// range becomes from / to (and `range` stays, so a server may name it).
export function filterParams(value) {
  const v = value || {};
  const out = {};
  ['department', 'clientId', 'recruiterId', 'bdeId', 'jobType', 'city', 'positions', 'exp', 'immediate', 'expYears', 'expFrom', 'expTo', 'locCur', 'locPref', 'noticeIn'].forEach((k) => { if (v[k] !== undefined && v[k] !== null && v[k] !== '') out[k] = v[k]; });
  if (v.range) {
    // an unfinished or backwards custom range is not sent (the bar says why); the list stays as it was
    if (v.range === 'custom' && dateProblem(v.from, v.to)) return out;
    out.range = v.range;
    Object.assign(out, rangeDates(v.range, v.from, v.to));
  }
  return out;
}

export function rangeLabel(value) {
  const v = value || {};
  if (v.range === 'custom') {
    if (v.from && v.to) return `${v.from} to ${v.to}`;
    if (v.from) return `From ${v.from}`;
    if (v.to) return `Until ${v.to}`;
  }
  return (DATE_RANGES.find(([k]) => k === (v.range || '')) || DATE_RANGES[0])[1];
}

// THE FILTERS ARE REMEMBERED PER PAGE (2026-11-18): going to another module and coming back used to drop them (a Custom
// date range had to be picked again). Each page's filters are kept for this login in sessionStorage (this browser tab,
// until it is closed) and put back in the URL when the page is opened again with no filters in its address. A link
// that carries its own filters wins; "Clear filters" is remembered as cleared.
const MEMORY_PREFIX = 'tl.pageFilters:';
function readRemembered(key) {
  try { const v = JSON.parse(window.sessionStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
function writeRemembered(key, value) {
  try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage off: the URL still works */ }
}

// Filters kept in the URL (so a link, Back and a refresh keep them).
// defaults: e.g. { range: 'month' } when the URL says nothing.
// opts.extraKeys: more URL keys of this page to remember with the filters (the ATS dashboard's Team lead, Dashboard of).
// opts.remember: false = do not remember (PageFilterBar's own copy when the page passes value / onChange itself).
export function usePageFilters(defaults, opts) {
  const [sp, setSp] = useSearchParams();
  const { pathname } = useLocation();
  const { user } = useAuth() || {};
  const remember = !opts || opts.remember !== false;
  const memKeys = [...KEYS, ...((opts && opts.extraKeys) || [])];
  const memKeysKey = memKeys.join(',');
  const storeKey = remember && user && user.id ? `${MEMORY_PREFIX}${user.id}:${pathname}` : '';
  const restored = useRef('');
  useEffect(() => {
    if (!storeKey || restored.current === storeKey) return;
    restored.current = storeKey;
    if (memKeys.some((k) => sp.has(k))) return; // the address already says which filters
    const saved = readRemembered(storeKey);
    if (!saved || !Object.keys(saved).length) return;
    setSp((prev) => {
      const p = new URLSearchParams(prev);
      memKeys.forEach((k) => { if (Object.prototype.hasOwnProperty.call(saved, k) && !p.has(k)) p.set(k, String(saved[k])); });
      return p;
    }, { replace: true });
  }, [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!storeKey || restored.current !== storeKey) return;
    const out = {};
    memKeys.forEach((k) => { const v = sp.get(k); if (v !== null) out[k] = v; });
    writeRemembered(storeKey, out);
  }, [sp, storeKey, memKeysKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const defKey = JSON.stringify(defaults || {});
  const value = useMemo(() => {
    const d = defaults || {};
    const out = { ...EMPTY_FILTERS };
    KEYS.forEach((k) => {
      const got = sp.get(k);
      out[k] = got !== null ? got : (d[k] || '');
    });
    return out;
  }, [sp, defKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const setValue = useCallback((next) => {
    setSp((prev) => {
      const p = new URLSearchParams(prev);
      const cur = {};
      KEYS.forEach((k) => { cur[k] = p.get(k) || ''; });
      const n = typeof next === 'function' ? next(cur) : next;
      const d = defaults || {};
      KEYS.forEach((k) => {
        const val = n && n[k] ? String(n[k]) : '';
        if (k === 'from' || k === 'to') {
          if (n && n.range === 'custom' && val) p.set(k, val); else p.delete(k);
          return;
        }
        // A value equal to the default is still written when the default is
        // set, so "Any time" can override a default of "This month".
        if (val) p.set(k, val);
        else if (d[k]) p.set(k, '');
        else p.delete(k);
      });
      return p;
    }, { replace: true });
  }, [setSp, defKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, setValue];
}

// The choices of the more filters: read once per page load (GET /api/ats-io/more-filters), shared by every bar.
// one answer per candidate choice ('' = everyone): the ATS Dashboard's Candidate list narrows these options to the picked people (2026-12-09)
const moreCaches = new Map();
// dash (2026-12-10): every filter picked on the ATS Dashboard, as JSON - each list then holds only what relates to them
export function useMoreFilterOptions(enabled = true, candidateId = '', dash = '') {
  const key = dash || String(candidateId || '');
  const [opts, setOpts] = useState(() => ((moreCaches.get(key) || {}).value) || null);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    if (!moreCaches.has(key)) {
      const entry = {};
      entry.promise = api.get('/ats-io/more-filters', { params: dash ? { dash } : (key ? { candidateId: key } : {}) }).then((r) => { entry.value = r.data; return r.data; });
      entry.promise.catch(() => { moreCaches.delete(key); });
      moreCaches.set(key, entry);
      if (moreCaches.size > 30) moreCaches.delete(moreCaches.keys().next().value);
    }
    moreCaches.get(key).promise.then((v) => { if (live) setOpts(v); }).catch(() => {});
    return () => { live = false; };
  }, [enabled, key]);
  return opts;
}
export const EXP_CHOICES = [['', 'Freshers and experienced'], ['fresher', 'Freshers'], ['experienced', 'Experienced']];
export const IMMEDIATE_CHOICES = [['', 'Any notice period'], ['1', 'Immediate joiners']];
// the ready ranges of Years of experience (the server sends them with counts; this is the list while it loads)
export const YEAR_CHOICES = [['0-1', '0-1 years'], ['1-3', '1-3 years'], ['3-5', '3-5 years'], ['5-10', '5-10 years'], ['10+', '10+ years'], ['none', 'Not recorded']];
// "3–5 yrs", "≥ 3 yrs", "≤ 5 yrs" for a chip
export const yearsRangeText = (from, to) => {
  const a = from === undefined || from === null ? '' : String(from).trim();
  const b = to === undefined || to === null ? '' : String(to).trim();
  if (a && b) return `${a}–${b} yrs`;
  if (a) return `${a}+ yrs`;
  if (b) return `up to ${b} yrs`;
  return '';
};
// Your own From-To years: typed numbers are sent half a second after the last key (not on every key)
function YearsRange({ from, to, onChange, stacked }) {
  const [a, setA] = useState(from || '');
  const [b, setB] = useState(to || '');
  useEffect(() => { setA(from || ''); }, [from]);
  useEffect(() => { setB(to || ''); }, [to]);
  useEffect(() => {
    if (String(a) === String(from || '') && String(b) === String(to || '')) return undefined;
    const t = setTimeout(() => onChange({ expFrom: String(a).trim(), expTo: String(b).trim() }), 500);
    return () => clearTimeout(t);
  }, [a, b]); // eslint-disable-line react-hooks/exhaustive-deps
  const wrong = a !== '' && b !== '' && Number(a) > Number(b);
  return (
    <span className={`lph-facet pfb-custom pfb-years${stacked ? ' is-stacked' : ''}`}>
      <span className="lph-facet-lbl">Experience from – to (years)</span>
      <span className="lph-pair">
        <input type="number" min="0" max="60" step="0.5" inputMode="decimal" placeholder="From" aria-label="Experience from (years)" value={a} onChange={(e) => setA(e.target.value)} style={{ width: 72 }} />
        <input type="number" min="0" max="60" step="0.5" inputMode="decimal" placeholder="To" aria-label="Experience to (years)" value={b} onChange={(e) => setB(e.target.value)} style={{ width: 72 }} />
      </span>
      {wrong && <span className="small-muted" role="alert" style={{ color: 'var(--danger, #b42318)' }}>From is more than To</span>}
    </span>
  );
}

// Optional extras (the ATS dashboard, 2026-10-09): ranges = a different Date
// range list ([[value, label], …]); children = more filters drawn inside the bar
// (e.g. Team lead) before "Clear filters"; extraSet = true when one of those is
// set (so Clear shows); onClear = what Clear does when it must also reset them.
export default function PageFilterBar({
  value: valueProp, onChange: onChangeProp, show, options, facetModule = 'requirements', facetParams, className = '',
  ranges, children, extraSet = false, onClear, multiClient = false, multiDept = false, multiPeople = false, moreCandidateId = '', moreDash = '', noticeBands = false,
  afterClient = null, // what stands beside the Client box (the dashboard: the picked client's location), 2026-12-11
  stacked = false, // the name above each box (the Clients page look), 2026-12-03
}) {
  const { user } = useAuth() || {};
  const [urlValue, setUrlValue] = usePageFilters(undefined, { remember: !valueProp });
  const value = valueProp || urlValue;
  const onChange = onChangeProp || setUrlValue;
  const isRecruiter = atsRoleOf(user) === 'RECRUITER';
  const want = {
    department: true, dateRange: true, client: true, people: true,
    location: true, employment: true, positions: true, exp: true, immediate: true, ...(show || {}),
  };
  // Years of experience sits with Freshers / Experienced unless a page says otherwise
  if (!(show && Object.prototype.hasOwnProperty.call(show, 'years'))) want.years = want.exp;
  // Current / Preferred location sit with Location unless a page says otherwise (the server sends them only to a login that may use them)
  if (!(show && Object.prototype.hasOwnProperty.call(show, 'personLoc'))) want.personLoc = want.location;
  if (isRecruiter) want.people = false;
  // NISH: Hiring type in place of Department (only where the page's server takes it)
  const wantHiring = BRAND.itStaffing && !!(show && show.jobType);
  if (BRAND.itStaffing) want.department = false;
  // TeamLink: Employment type (Full Time / Part Time ...) is the same jobType the NISH Hiring type uses
  const wantEmployment = !wantHiring && !BRAND.itStaffing && want.employment;
  const wantMore = want.location || want.personLoc || wantEmployment || want.positions || want.exp || want.immediate || want.years;
  const more = useMoreFilterOptions(wantMore, moreCandidateId, moreDash);
  // filters are picked: only the choices that have something behind them (a ticked one stays)
  const related = (list, v) => (more && more.narrowed ? (list || []).filter((o) => o.count === undefined || Number(o.count) > 0 || csvToList(v).includes(String(o.value))) : (list || []));

  const params = useMemo(() => {
    const p = { ...(facetParams || {}) };
    if (value.department) p.department = value.department;
    if (value.clientId) p.clientId = value.clientId;
    if (value.recruiterId) p.recruiterId = value.recruiterId;
    if (value.bdeId) p.bdeId = value.bdeId;
    return p;
  }, [value.department, value.clientId, value.recruiterId, value.bdeId, facetParams]);
  const needServer = !options && (want.department || want.client || want.people);
  const { facets, loading } = useFacets(facetModule, params, { enabled: needServer });

  const deptOpts = (options && options.department) || facets.department || [];
  // Client options carry the NAME only (a recruiter sees no more than that).
  const clientOpts = ((options && options.clientId) || facets.clientId || []).map((o) => ({ value: o.value, label: o.label, count: o.count }));
  const peopleOpts = useMemo(() => {
    if (options && options.people) return options.people;
    const rec = (facets.recruiterId || []).map((o) => ({ ...o, value: `rec:${o.value}`, group: 'Recruiters' }));
    const bde = (facets.bdeId || []).map((o) => ({ ...o, value: `bde:${o.value}`, group: 'Client managers (BDE)' }));
    return [...rec, ...bde];
  }, [options, facets.recruiterId, facets.bdeId]);

  const set = (patch) => onChange({ ...value, ...patch });
  const personValue = value.recruiterId ? `rec:${value.recruiterId}` : value.bdeId ? `bde:${value.bdeId}` : '';
  const setPerson = (v) => {
    if (!v) return set({ recruiterId: '', bdeId: '' });
    const [kind, id] = [v.slice(0, 3), v.slice(4)];
    return set(kind === 'rec' ? { recruiterId: id, bdeId: '' } : { bdeId: id, recruiterId: '' });
  };
  const anySet = !!(value.department || value.range || value.clientId || value.recruiterId || value.bdeId || value.jobType || value.city || value.positions || value.exp || value.immediate || value.expYears || value.expFrom || value.expTo || value.locCur || value.locPref || value.noticeIn || extraSet);
  const peopleList = peopleOpts.filter((o) => Number(o.count) > 0 || o.value === personValue);
  const groups = [...new Set(peopleList.map((o) => o.group || ''))];

  return (
    <div className={`pfb ${className}`} role="search" aria-label="Filters for this page">
      {want.department && (
        <FacetSelect multi={multiDept} stacked={stacked} label="Department" value={value.department} onChange={(v) => set({ department: v })} options={deptOpts} allLabel="All departments" loading={loading} />
      )}
      {wantHiring && (
        <MultiSelect stacked={stacked} label="Hiring type" allLabel="Contract and full time" hideZero={false} value={value.jobType || ''} onChange={(v) => set({ jobType: v })} options={HIRING_TYPES.map((t) => ({ value: t, label: t }))} />
      )}
      {want.dateRange && (
        <label className="lph-facet pfb-range">
          <span className="lph-facet-lbl">Date range</span>
          <Combo value={value.range || ''} onChange={(e) => set({ range: e.target.value, ...(e.target.value === 'custom' ? {} : { from: '', to: '' }) })}>
            {(ranges || DATE_RANGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Combo>
        </label>
      )}
      {want.dateRange && value.range === 'custom' && (
        <span className="lph-facet pfb-custom">
          <span className="lph-facet-lbl">From – to</span>
          <span className="lph-pair">
            <input type="date" aria-label="From date" value={value.from || ''} max={value.to || undefined} onChange={(e) => set({ from: e.target.value })} />
            <input type="date" aria-label="To date" value={value.to || ''} min={value.from || undefined} onChange={(e) => set({ to: e.target.value })} />
          </span>
          {dateProblem(value.from, value.to) && <span className="small-muted" role="alert" style={{ color: 'var(--danger, #b42318)' }}>{dateProblem(value.from, value.to)}</span>}
        </span>
      )}
      {want.client && (
        <FacetSelect multi={multiClient} stacked={stacked} label="Client" value={value.clientId} onChange={(v) => set({ clientId: v })} options={clientOpts} allLabel="All clients" loading={loading} />
      )}
      {want.client && afterClient}
      {want.people && multiPeople && (peopleOpts.length > 0 || personValue) && (() => {
        // several recruiters / client managers at once: the value is a comma list of rec:<person> / bde:<person>
        const ticked = [...csvToList(value.recruiterId).map((x) => `rec:${x}`), ...csvToList(value.bdeId).map((x) => `bde:${x}`)];
        return (
          <MultiSelect
            stacked={stacked}
            label="Recruiter / BDE"
            allLabel="Everyone"
            value={listToCsv(ticked)}
            options={peopleOpts.map((o) => ({ value: o.value, label: o.label, count: o.count, group: o.group === 'Recruiters' ? 'Recruiter' : 'Client manager' }))}
            onChange={(csv) => {
              const items = csvToList(csv);
              set({ recruiterId: listToCsv(items.filter((x) => x.startsWith('rec:')).map((x) => x.slice(4))), bdeId: listToCsv(items.filter((x) => x.startsWith('bde:')).map((x) => x.slice(4))) });
            }}
          />
        );
      })()}
      {want.people && !multiPeople && (peopleList.length > 0 || personValue) && (
        <label className="lph-facet">
          <span className="lph-facet-lbl">Recruiter / BDE</span>
          <Combo value={personValue} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {groups.map((g) => {
              const opts = peopleList.filter((o) => (o.group || '') === g).map((o) => (
                <option key={o.value} value={o.value}>{`${o.label}${o.count !== undefined && o.count !== null ? ` (${Number(o.count).toLocaleString('en-IN')})` : ''}`}</option>
              ));
              return g ? <optgroup key={g} label={g}>{opts}</optgroup> : opts;
            })}
          </Combo>
        </label>
      )}
      {want.location && (
        <MultiSelect stacked={stacked} label="Location (person or job)" plural="locations" allLabel="All locations" value={value.city || ''} onChange={(v) => set({ city: v })}
          options={(more && more.locations) || []} loading={!more} title="Where the candidate lives, or where the job / client is" />
      )}
      {want.personLoc && more && more.curLocations && (
        <MultiSelect stacked={stacked} label="Current location" plural="locations" allLabel="Any location" value={value.locCur || ''} onChange={(v) => set({ locCur: v })}
          options={more.curLocations} title="Where the person lives now (the same list as Candidates & Pipeline), with how many people in each place" />
      )}
      {want.personLoc && more && more.prefLocations && (
        <MultiSelect stacked={stacked} label="Preferred location" plural="locations" allLabel="Any" value={value.locPref || ''} onChange={(v) => set({ locPref: v })}
          options={more.prefLocations} title="Places the person is willing to work in (the same list as Candidates & Pipeline)" />
      )}
      {wantEmployment && (
        <MultiSelect stacked={stacked} label="Employment type" title="The requirement's employment type, or what somebody joined it as (Full Time, Part Time, On Roll ...)" allLabel="All types" hideZero={false} value={value.jobType || ''} onChange={(v) => set({ jobType: v })}
          options={related(((more && more.employmentTypes) || ['Full Time', 'Part Time', 'On Roll', 'Contract', 'Temporary', 'Internship']).map((t) => (typeof t === 'string' ? { value: t, label: t } : t)), value.jobType)} />
      )}
      {want.positions && (
        <MultiSelect stacked={stacked} label="Positions" allLabel="Any number" hideZero={false} value={value.positions || ''} onChange={(v) => set({ positions: v })}
          options={related(more && more.positions, value.positions)} loading={!more} title="How many openings the requirement has" />
      )}
      {want.exp && (
        <label className="lph-facet">
          <span className="lph-facet-lbl">Experience</span>
          <Combo value={value.exp || ''} onChange={(e) => set({ exp: e.target.value })}>
            {/* with how many people each (founder 2026-12-09: "fresher ahh experienced ahh ... display avvali") */}
            {EXP_CHOICES.map(([k, l]) => {
              const n = k && more && Array.isArray(more.exp) ? (more.exp.find((o) => o.value === k) || {}).count : undefined;
              return <option key={k} value={k}>{n !== undefined ? `${l} (${Number(n).toLocaleString('en-IN')})` : l}</option>;
            })}
          </Combo>
        </label>
      )}
      {want.years && (
        <MultiSelect stacked={stacked} label="Years of experience" plural="ranges" allLabel="Any years" hideZero={false} value={value.expYears || ''} onChange={(v) => set({ expYears: v })}
          options={related((more && more.expYears) || YEAR_CHOICES.map(([k, l]) => ({ value: k, label: l })), value.expYears)} title="The person's years of experience; Not recorded = no experience saved on the profile" />
      )}
      {/* a page that already has its own experience Min-Max box (Candidates) passes show.yearsRange = false */}
      {want.years && !(show && show.yearsRange === false) && <YearsRange stacked={stacked} from={value.expFrom} to={value.expTo} onChange={(patch) => set(patch)} />}
      {/* NOTICE PERIOD in bands with counts, in place of Joining (the ATS Dashboard, founder 2026-12-09); Immediate is its first band */}
      {want.immediate && noticeBands && (
        <MultiSelect stacked={stacked} label="Notice period" plural="periods" allLabel="Any notice period" hideZero={false} value={value.noticeIn || ''} onChange={(v) => set({ noticeIn: v })}
          options={related(more && more.notice, value.noticeIn)} loading={!more} title="The person's notice period, as written on the profile" />
      )}
      {want.immediate && !noticeBands && (
        <label className="lph-facet">
          <span className="lph-facet-lbl">Joining</span>
          <Combo value={value.immediate || ''} onChange={(e) => set({ immediate: e.target.value })}>
            {IMMEDIATE_CHOICES.map(([k, l]) => <option key={k} value={k}>{k && more && more.immediate !== undefined ? `${l} (${Number(more.immediate).toLocaleString('en-IN')})` : l}</option>)}
          </Combo>
        </label>
      )}
      {children}
      {anySet && (
        <button type="button" className="btn btn-sm btn-ghost pfb-clear" onClick={() => (onClear ? onClear() : onChange({ ...EMPTY_FILTERS }))}>
          Clear filters
        </button>
      )}
    </div>
  );
}

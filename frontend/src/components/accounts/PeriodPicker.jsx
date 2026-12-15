// ---------------------------------------------------------------------------
// THE ACCOUNTS PERIOD FILTER (Accounts spec S1.6) — one for every Accounts screen (Office & Accounts, Invoices, Bank, the dashboard…).
// The same as the ATS one (founder 2026-12-10: "ats lo vundhi kadha, alaaga pettu"): a Date range dropdown, then From – to as two
// date boxes. Picking a range fills the two boxes; a date typed or picked in a box is applied as soon as both are there.
//
//   <PeriodPicker value={v} onChange={setV} />
//
// value / onChange: { from, to, preset, applyTo }
//   from, to  'YYYY-MM-DD' (both null = All time)
//   preset    the key that was picked ('all', 'cfy', 'pfy', 'quarter', 'half', 'custom', 'today', 'thisMonth', … — see PRESET_LABEL)
//   applyTo   the chosen "Date applies to" option's value (only when applyTo is given)
//
// Optional props
//   presets     true = the full quick list (Today … All time), or an array of keys in the order to show. Without it: DEFAULT_LIST.
//   applyTo     [{ value, label }] or ['Invoice date', …] — adds a "Date applies to" dropdown; the first one is the default.
//   label       the small caption above the dropdown (default "Period").
//
// Helpers exported for pages: ALL_TIME, periodText(value), presetRange(key), isAllTime(value), fyStartOf(date).
// ---------------------------------------------------------------------------
import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import './PeriodPicker.css';
import Combo from '../Combo.jsx';
import { dateProblem } from '../../utils/dateRanges.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const lastDay = (y, m0) => new Date(y, m0 + 1, 0).getDate();
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const fmtDay = (iso) => {
  if (!iso || !ISO.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d} ${MON[Number(m) - 1]} ${y}`;
};
// Indian financial year: 1 April – 31 March. The FY that holds `d`.
export const fyStartOf = (d = new Date()) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyRange = (y) => ({ from: `${y}-04-01`, to: `${y + 1}-03-31` });

const QUARTERS = [
  { k: 'Q1', label: 'Apr–Jun', m0: 3, fyOff: 0 },
  { k: 'Q2', label: 'Jul–Sep', m0: 6, fyOff: 0 },
  { k: 'Q3', label: 'Oct–Dec', m0: 9, fyOff: 0 },
  { k: 'Q4', label: 'Jan–Mar', m0: 0, fyOff: 1 },
];
const HALVES = [
  { k: 'H1', label: 'Apr–Sep' },
  { k: 'H2', label: 'Oct–Mar' },
];
const quarterRange = (fy, k) => {
  const q = QUARTERS.find((x) => x.k === k);
  const y = fy + q.fyOff;
  return { from: `${y}-${pad(q.m0 + 1)}-01`, to: `${y}-${pad(q.m0 + 3)}-${pad(lastDay(y, q.m0 + 2))}` };
};
const halfRange = (fy, k) => (k === 'H1' ? { from: `${fy}-04-01`, to: `${fy}-09-30` } : { from: `${fy}-10-01`, to: `${fy + 1}-03-31` });

export const PRESET_LABEL = {
  today: 'Today',
  yesterday: 'Yesterday',
  thisWeek: 'This week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  thisQuarter: 'This quarter',
  lastQuarter: 'Last quarter',
  cfy: 'Current Financial Year',
  pfy: 'Previous Financial Year',
  quarter: 'Quarter',
  half: 'Half Year',
  custom: 'From – to',
  all: 'All time',
};
// The quick list's own wording (spec S7.3) for the same keys.
const QUICK_LABEL = { cfy: 'This FY (Apr–Mar)', pfy: 'Last FY' };
const QUICK_LIST = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'thisQuarter', 'lastQuarter', 'cfy', 'pfy', 'custom', 'all'];
const DEFAULT_LIST = ['all', 'thisMonth', 'lastMonth', 'cfy', 'pfy', 'quarter', 'half', 'custom'];
const ALIAS = { thisFy: 'cfy', lastFy: 'pfy', allTime: 'all' };

export const ALL_TIME = { from: null, to: null, preset: 'all' };
export const isAllTime = (v) => !v || !v.from || !v.to;

// The dates a fixed preset stands for, from `now`. Quarter / half / custom have
// no fixed dates (they need a pick) and return null.
export function presetRange(key, now = new Date()) {
  const k = ALIAS[key] || key;
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const fy = fyStartOf(t);
  const mon = addDays(t, -((t.getDay() + 6) % 7));
  const qStartM = Math.floor(t.getMonth() / 3) * 3;
  switch (k) {
    case 'today': return { from: isoOf(t), to: isoOf(t) };
    case 'yesterday': { const y = addDays(t, -1); return { from: isoOf(y), to: isoOf(y) }; }
    case 'thisWeek': return { from: isoOf(mon), to: isoOf(addDays(mon, 6)) };
    case 'lastWeek': return { from: isoOf(addDays(mon, -7)), to: isoOf(addDays(mon, -1)) };
    case 'thisMonth': return { from: isoOf(new Date(t.getFullYear(), t.getMonth(), 1)), to: isoOf(new Date(t.getFullYear(), t.getMonth() + 1, 0)) };
    case 'lastMonth': return { from: isoOf(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: isoOf(new Date(t.getFullYear(), t.getMonth(), 0)) };
    case 'thisQuarter': return { from: isoOf(new Date(t.getFullYear(), qStartM, 1)), to: isoOf(new Date(t.getFullYear(), qStartM + 3, 0)) };
    case 'lastQuarter': return { from: isoOf(new Date(t.getFullYear(), qStartM - 3, 1)), to: isoOf(new Date(t.getFullYear(), qStartM, 0)) };
    case 'cfy': return fyRange(fy);
    case 'pfy': return fyRange(fy - 1);
    case 'all': return { from: null, to: null };
    default: return null;
  }
}

// "01 Apr 2026 – 31 Mar 2027", or "All time".
export function periodText(v) {
  if (isAllTime(v)) return 'All time';
  return v.from === v.to ? fmtDay(v.from) : `${fmtDay(v.from)} – ${fmtDay(v.to)}`;
}

const normApplyTo = (list) => (list || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
// a whole date with a real year (a half-typed year reads 0002)
const whole = (iso) => ISO.test(iso || '') && iso >= '2000-01-01';

export default function PeriodPicker({
  value, onChange, presets, applyTo, label = 'Period', className = '', id,
}) {
  const applyOpts = useMemo(() => normApplyTo(applyTo), [applyTo]);
  // the dropdown's choices: { k (the preset kept with the dates), id, label, from, to }. Quarter / Half year are this year's.
  const choices = useMemo(() => {
    const quick = presets === true || Array.isArray(presets);
    const keys = presets === true ? QUICK_LIST : (Array.isArray(presets) && presets.length ? presets.map((k) => ALIAS[k] || k) : DEFAULT_LIST);
    const all = keys.includes('all') ? keys : ['all', ...keys];
    const fy = fyStartOf();
    return (all.includes('custom') ? all : [...all, 'custom']).filter((k) => PRESET_LABEL[k]).flatMap((k) => {
      if (k === 'quarter') return QUARTERS.map((q) => ({ k, id: q.k, label: `${q.label} ${fy + q.fyOff}`, ...quarterRange(fy, q.k) }));
      if (k === 'half') return HALVES.map((h) => ({ k, id: h.k, label: `${h.label} ${h.k === 'H2' ? fy + 1 : fy}`, ...halfRange(fy, h.k) }));
      return [{ k, id: k, label: (quick && QUICK_LABEL[k]) || PRESET_LABEL[k], ...(presetRange(k) || { from: null, to: null }) }];
    });
  }, [presets]);

  const v = value || ALL_TIME;
  const vFrom = isAllTime(v) ? '' : v.from;
  const vTo = isAllTime(v) ? '' : v.to;
  const [draft, setDraft] = useState({ from: vFrom, to: vTo }); // what the two boxes show; goes to the page once both are there
  const [own, setOwn] = useState(false); // "From – to" picked in the dropdown
  const fromBox = useRef(null);
  useEffect(() => { setDraft({ from: vFrom, to: vTo }); }, [vFrom, vTo]);

  const now = choices.find((c) => c.from && c.k === v.preset && c.from === vFrom && c.to === vTo)
    || choices.find((c) => c.from && c.from === vFrom && c.to === vTo);
  const half = (draft.from || draft.to) && !(draft.from && draft.to);
  const picked = own || half ? 'custom' : !vFrom ? 'all' : now ? now.id : 'custom';

  const send = (out) => onChange(applyOpts.length ? { ...out, applyTo: out.applyTo ?? v.applyTo ?? applyOpts[0].value } : out);
  const pick = (key) => {
    if (key === 'custom') {
      setOwn(true);
      const el = fromBox.current;
      if (el) { el.focus(); try { el.showPicker(); } catch { /* the browser opens it on a click */ } }
      return;
    }
    const c = choices.find((x) => x.id === key) || choices[0];
    setOwn(false);
    setDraft({ from: c.from || '', to: c.to || '' });
    send(c.from ? { from: c.from, to: c.to, preset: c.k } : { ...ALL_TIME });
  };
  const setDay = (which, iso) => {
    const next = { ...draft, [which]: iso };
    setDraft(next); setOwn(true);
    if (!next.from && !next.to) { setOwn(false); send({ ...ALL_TIME }); return; }
    if (whole(next.from) && whole(next.to) && next.from <= next.to) send({ from: next.from, to: next.to, preset: 'custom' });
  };
  // founder 2026-12-16: "ee calender loo month select chesukuney lagaa ledhu" - any one month, picked from a month box
  const monthNow = whole(vFrom) && whole(vTo) && vFrom.slice(0, 7) === vTo.slice(0, 7) && vFrom.slice(8) === '01' && Number(vTo.slice(8)) === lastDay(Number(vTo.slice(0, 4)), Number(vTo.slice(5, 7)) - 1) ? vFrom.slice(0, 7) : '';
  const pickMonth = (ym) => {
    if (!/^\d{4}-\d{2}$/.test(ym) || ym < '2000-01') return;
    const y = Number(ym.slice(0, 4)); const m = Number(ym.slice(5, 7));
    setOwn(false);
    send({ from: `${ym}-01`, to: `${ym}-${pad(lastDay(y, m - 1))}`, preset: 'custom' });
  };
  const problem = whole(draft.from) && whole(draft.to) ? dateProblem(draft.from, draft.to) : '';

  return (
    <div className={`tlpp ${className}`.trim()}>
      <label className="tlpp-f tlpp-range">
        {label ? <span className="tlpp-cap">{label}</span> : null}
        <Combo id={id} value={picked} onChange={(e) => pick(e.target.value)} aria-label={label || 'Date range'}>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Combo>
      </label>
      <span className="tlpp-f tlpp-custom">
        <span className="tlpp-cap">From – to</span>
        <span className="tlpp-pair">
          <input ref={fromBox} type="date" aria-label="From date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDay('from', e.target.value)} />
          <input type="date" aria-label="To date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDay('to', e.target.value)} />
        </span>
        {(problem || half) && <span className="tlpp-note" role="status">{problem || (draft.from ? 'Pick the To date' : 'Pick the From date')}</span>}
      </span>
      <label className="tlpp-f tlpp-month">
        <span className="tlpp-cap">Month</span>
        <input type="month" aria-label="Pick a month" value={monthNow} onChange={(e) => pickMonth(e.target.value)} />
      </label>
      {applyOpts.length > 0 && (
        <label className="tlpp-f tlpp-apply">
          <span className="tlpp-cap">Date applies to</span>
          <Combo value={v.applyTo ?? applyOpts[0].value} onChange={(e) => onChange({ ...v, applyTo: e.target.value })}>
            {applyOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Combo>
        </label>
      )}
    </div>
  );
}

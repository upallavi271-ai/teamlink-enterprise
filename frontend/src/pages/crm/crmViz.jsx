// ---------------------------------------------------------------------------
// THE CRM LOOK - one set of pieces for every page of both CRMs (founder 2026-12-08: "ikkada ee page chudataniki entha neat ga vundho same
// alaagey complete both crms ilaagey neat ga vundali. pie charts & bar graphs th ilaagey" / "not only dashboard, entire crm"). The picture is
// the Client CRM dashboard's top (StaffExec.jsx): white cards with a label, a big number and a quiet line under it; a bar chart by month; a
// bar list by name. Every CRM page opens with a summary row built from these, worked out from the rows the page already loaded (nothing
// new is fetched or written), then its own list / board as before.
//
//   <CrmSummary>                         the band on top of a page
//     <Tiles items={[{ label, value, sub, tone, onClick, money }]} />   4 to a row (2 on a phone)
//     <ChartRow>                         2 or 3 charts side by side
//       <PieCard title sub data={countBy(rows, keyOf)} />     part of a whole (status, source, stage ...)
//       <BarsCard title sub data={byMonth(rows, dateOf)} />   a count (or money) by month
//       <BarsCard horizontal ... />                          a count by name (owner, client, product ...)
//     </ChartRow>
//   </CrmSummary>
//
// Charts are the app's own kit (components/charts): hover tooltips, a hidden table for screen readers, a click on a slice / bar can
// filter the page (onClick on a data row).
// ---------------------------------------------------------------------------
import { DonutChart, BarChart } from '../../components/charts';
import './crmViz.css';

const IN = new Intl.NumberFormat('en-IN');
export const fmtN = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : IN.format(Math.round(Number(n))));
export const fmtInr = (n) => `₹${IN.format(Math.round(Number(n) || 0))}`;
export const fmtInrShort = (n) => {
  const v = Number(n) || 0; const a = Math.abs(v);
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`;
  if (a >= 1e5) return `₹${(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`;
  if (a >= 1e3) return `₹${(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k`;
  return `₹${IN.format(v)}`;
};

export function CrmSummary({ children, label = 'Summary' }) {
  return <section className="cv" aria-label={label}>{children}</section>;
}

// one card: label, big number, a quiet line under it. tone: 'good' | 'bad' | 'warn' colours the line under the number.
export function Tile({ label, value, sub, tone, onClick, money, title }) {
  const v = typeof value === 'number' ? (money ? fmtInr(value) : fmtN(value)) : (value ?? '—');
  const body = (
    <>
      <span className="cv-tile-label">{label}</span>
      <span className="cv-tile-value">{v}</span>
      {sub != null && sub !== '' && <span className={`cv-tile-sub${tone ? ` ${tone}` : ''}`}>{sub}</span>}
    </>
  );
  if (onClick) return <button type="button" className="cv-tile cv-click" onClick={onClick} title={title || 'Open the list'}>{body}</button>;
  return <div className="cv-tile" title={title}>{body}</div>;
}

export function Tiles({ items = [] }) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  return <div className={`cv-tiles cv-n${Math.min(list.length, 6)}`}>{list.map((t) => <Tile key={t.key || t.label} {...t} />)}</div>;
}

export function ChartRow({ children }) {
  return <div className="cv-charts">{children}</div>;
}

function Panel({ title, sub, children, wide }) {
  return (
    <div className={`card cv-panel${wide ? ' cv-wide' : ''}`}>
      <h3>{title}{sub ? <small>{sub}</small> : null}</h3>
      {children}
    </div>
  );
}

// part of a whole: at most six slices (the rest fold into "Other"), the total in the middle, a legend with value and share
export function PieCard({ title, sub, data = [], center = 'Total', valueFormat, empty = 'Nothing to show yet', wide }) {
  const rows = data.filter((d) => d && Number(d.value) > 0);
  const total = rows.reduce((n, d) => n + Number(d.value), 0);
  return (
    <Panel title={title} sub={sub} wide={wide}>
      <div className="cv-pie">
        <DonutChart data={rows} centerLabel={center} centerValue={valueFormat ? valueFormat(total) : fmtN(total)} valueFormat={valueFormat} empty={empty} title={title} size={156} />
      </div>
    </Panel>
  );
}

// bars: by month (vertical) or by name (horizontal, the longest first)
export function BarsCard({ title, sub, data = [], horizontal, valueFormat, empty = 'Nothing to show yet', height = 210, wide }) {
  return (
    <Panel title={title} sub={sub} wide={wide}>
      <div className="cv-bars">
        {/* key: a chart that first drew "nothing yet" and then gets its numbers (a second load) is drawn afresh, so it measures its width */}
        <BarChart key={data.some((d) => d && Number(d.value) > 0) ? 'on' : 'off'} data={data} horizontal={horizontal} valueFormat={valueFormat} empty={empty} title={title} height={height} />
      </div>
    </Panel>
  );
}

const ownFn = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) && typeof o[k] === 'function' ? o[k] : () => 1);
// ---- turning rows into chart data ----------------------------------------------------------
// count rows by a key; order: keys to put first in that order (a fixed order keeps the colours steady), the rest by size.
// labelOf(key) names a key; onPick(key) makes each slice / bar clickable; tones: { key: 'green' | 'red' ... } paints a slice in a status colour.
export function countBy(rows = [], keyOf, opts = {}) {
  const { order = [], labelOf = (k) => k, onPick, tones = {}, top = 0 } = opts;
  const valueOf = ownFn(opts, 'valueOf'); // read as an own key: every object has a built-in valueOf, so a destructuring default never applies
  const m = new Map();
  rows.forEach((r) => {
    const k = keyOf(r);
    const key = k == null || k === '' ? '—' : String(k);
    m.set(key, (m.get(key) || 0) + (Number(valueOf(r)) || 0));
  });
  const keys = [...m.keys()];
  const fixed = order.map(String).filter((k) => m.has(k));
  const rest = keys.filter((k) => !fixed.includes(k)).sort((a, b) => m.get(b) - m.get(a));
  let out = [...fixed, ...rest].map((k) => ({ key: k, label: k === '—' ? 'Not set' : labelOf(k), value: m.get(k), tone: tones[k], onClick: onPick ? () => onPick(k) : undefined }));
  if (top && out.length > top) out = out.slice(0, top);
  return out;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymOf = (d) => {
  if (!d) return null;
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return null;
  const ist = new Date(t.getTime() + 330 * 60000); // India time, so a row made at 1 am on the 1st is in the right month
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
};
// the last `months` calendar months up to this one (or ahead of it with forward: true, for renewals and close dates), each with its count
// (or the sum of valueOf). A month with nothing is a 0 bar, so the months never skip.
export function byMonth(rows = [], dateOf, opts = {}) {
  const { months = 6, forward = false, onPick } = opts;
  const valueOf = ownFn(opts, 'valueOf');
  const now = new Date(Date.now() + 330 * 60000);
  const keys = [];
  for (let i = 0; i < months; i += 1) {
    const off = forward ? i : -(months - 1 - i);
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const m = new Map(keys.map((k) => [k, 0]));
  rows.forEach((r) => { const k = ymOf(dateOf(r)); if (k && m.has(k)) m.set(k, m.get(k) + (Number(valueOf(r)) || 0)); });
  const yearSpan = new Set(keys.map((k) => k.slice(0, 4))).size > 1;
  return keys.map((k) => ({
    key: k,
    label: `${MON[+k.slice(5, 7) - 1]}${yearSpan && k.endsWith('-01') ? ` ${k.slice(2, 4)}` : ''}`,
    value: m.get(k),
    onClick: onPick ? () => onPick(k) : undefined,
  }));
}

// rows whose date falls in this calendar month (India time)
export function thisMonth(rows = [], dateOf) {
  const k = ymOf(new Date());
  return rows.filter((r) => ymOf(dateOf(r)) === k);
}

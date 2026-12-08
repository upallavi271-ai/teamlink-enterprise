// ---------------------------------------------------------------------------
// CLIENT CRM DASHBOARD - RESULTS IN A PERIOD (founder 2026-12-08, the staffing "Executive dashboard" picture: Period · Recruiter(s) ·
// Account manager(s) · Client(s) on top, revenue / placements / submissions / new candidates / dropouts with the change since the last
// period, a placements trend, placements by client and by account manager).
//
// ONE FACT, EVERY SCREEN: every number here is the ATS dashboard's own (GET /dashboard/ats/home, utils/atsHome.js) for the same filters,
// so the CRM can never disagree with the ATS:
//   Invoiced / Received   the Money panel (Super Admin only - hidden for anyone the server does not give it to)
//   Placements            Joined in the dates (joining date)          Selected     the day the selection was decided
//   Submissions           sent to the client in the dates (the Recruiters table's "sent" column, summed - its "No recruiter" row included)
//   Interviews            client interviews in the dates              New candidates   added in the dates (bulk imports left out)
//   Dropouts              left after joining + did not join, by the drop day
// The arrows compare with the period before, worked out the way the server does (utils/atsHome.js previousPeriod): this month so far
// against the same days of last month, last month against the month before, a quarter / year so far against the same stretch before.
// A card opens the same list of names the ATS dashboard opens (HomeDrill). Nothing is written.
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import HomeDrill from '../../components/dashboard/HomeDrill.jsx';
import MultiSelect, { listToCsv } from '../../components/ats/MultiSelect.jsx'; // value / onChange: an encoded comma list
import { DateRangeFilter } from '../../components/ats/FilterBar.jsx';
import { BarList } from '../../components/atskit/AtsKit.jsx';

const LIST_URL = '/dashboard/ats/home/list';
const PERIODS = [['month', 'This month'], ['last_month', 'Last month'], ['this_quarter', 'This quarter'], ['this_year', 'This year'], ['custom', 'From - to']];
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));

// the period before, the same way the server works it out (utils/atsHome.js previousPeriod)
export function previousPeriod(p) {
  if (!p || !p.from || !p.to) return null;
  const [y, m] = p.from.split('-').map(Number);
  const ymd = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  if (p.key === 'last_month') return { from: ymd(y, m - 2, 1), to: ymd(y, m - 1, 0) };
  if (p.key === 'this_quarter' || p.key === 'this_year') {
    const from = ymd(y, m - 1 - (p.key === 'this_year' ? 12 : 3), 1);
    const end = ymd(y, m - 1, 0);
    const to = addDays(from, Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / DAY));
    return { from, to: to < end ? to : end };
  }
  if (p.key === 'this_month') {
    const from = ymd(y, m - 2, 1);
    const end = ymd(y, m - 1, 0);
    const same = `${from.slice(0, 8)}${p.to.slice(8, 10)}`;
    return { from, to: same < end ? same : end };
  }
  const len = Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / DAY) + 1;
  const shift = p.key === 'this_week' ? 7 : len;
  return { from: addDays(p.from, -shift), to: addDays(p.to, -shift) };
}

// the numbers of one ATS dashboard answer (null = this login's dashboard does not have that number)
export function numbersOf(h) {
  const ws = (h && h.widgets) || [];
  const w = (id) => ws.find((x) => x.id === id);
  const tiles = ((w('kpis') && w('kpis').tiles) || h.top || []);
  const tile = (id) => tiles.find((t) => t.id === id) || null;
  const money = w('money');
  const mrow = (id) => (money && (money.rows || []).find((r) => r.id === id)) || null;
  const drops = w('drops');
  const card = (id) => (drops && (drops.cards || []).find((c) => c.id === id)) || null;
  const rw = w('recWork');
  const out = {
    invoiced: mrow('invoiced') ? { v: Number(mrow('invoiced').value) || 0, drill: mrow('invoiced').drill } : null,
    received: mrow('received') ? { v: Number(mrow('received').value) || 0, drill: mrow('received').drill } : null,
    joined: tile('joined') ? { v: Number(tile('joined').value) || 0, drill: tile('joined').drill } : null,
    selected: tile('selected') ? { v: Number(tile('selected').value) || 0, drill: tile('selected').drill } : null,
    interviews: tile('interviews') ? { v: Number(tile('interviews').value) || 0, drill: tile('interviews').drill } : null,
    added: tile('people') ? { v: Number(tile('people').value) || 0, drill: tile('people').drill } : null,
    submitted: rw && Array.isArray(rw.rows) ? { v: rw.rows.reduce((n, r) => n + (Number(r.sh && r.sh.v) || 0), 0), drill: null } : null,
    dropped: card('drop-left') || card('drop-nojoin') ? {
      v: (Number(card('drop-left') && card('drop-left').value) || 0) + (Number(card('drop-nojoin') && card('drop-nojoin').value) || 0),
      drill: (card('drop-left') && card('drop-left').value ? card('drop-left').drill : null) || (card('drop-nojoin') && card('drop-nojoin').drill) || null,
    } : null,
  };
  // placements month by month (the Joinings, drops & replacements table), oldest first
  const months = ((w('drops-months') && w('drops-months').rows) || []).filter((r) => r && r.month).slice(0, 12).reverse()
    .map((r) => ({ month: r.month, label: String(r.label || r.month).replace(/ 20(\d\d)$/, " '$1"), value: Number(r.joined && r.joined.n) || 0, drill: r.joined && r.joined.drill }));
  return { n: out, months };
}

const pctChange = (now, before) => (before ? Math.round(((now - before) / before) * 100) : null);

function Card({ label, item, prevItem, money, upIsGood = true, prevWord, onOpen }) {
  if (!item) return null;
  const v = item.v;
  const before = prevItem ? prevItem.v : null;
  const ch = before == null ? null : pctChange(v, before);
  const dir = before == null || v === before ? 'flat' : v > before ? 'up' : 'down';
  const good = dir === 'flat' ? null : (dir === 'up') === upIsGood;
  const body = (
    <>
      <span className="sx-card-label">{label}</span>
      <span className="sx-card-value">{money ? inr(v) : num(v)}</span>
      <span className={`sx-card-delta ${good === null ? 'flat' : good ? 'good' : 'bad'}`}>
        {before == null ? 'no earlier period' : (
          <>
            <span aria-hidden="true">{dir === 'up' ? '↗' : dir === 'down' ? '↘' : '→'}</span>
            {' '}{ch == null ? (v ? 'new' : 'same') : `${ch > 0 ? '+' : ''}${ch}%`}
            <span className="sx-card-was"> · {money ? inr(before) : num(before)} {prevWord}</span>
          </>
        )}
      </span>
    </>
  );
  return item.drill && onOpen
    ? <button type="button" className="sx-card sx-click" onClick={() => onOpen(item.drill)} title={`Open the list behind ${label.toLowerCase()}`}>{body}</button>
    : <div className="sx-card">{body}</div>;
}

// placements month by month: one series, so no legend; hover (or focus) a column for its number
function Trend({ months, onOpen }) {
  const [hi, setHi] = useState(null);
  if (!months.length) return <div className="ak-empty">No months to show.</div>;
  const W = 340; const H = 170; const padL = 26; const padB = 22; const padT = 14;
  const max = Math.max(1, ...months.map((m) => m.value));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const bw = (W - padL - 4) / months.length;
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const peak = months.reduce((b, m, i) => (m.value > months[b].value ? i : b), 0);
  return (
    <div className="sx-trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Placements by month: ${months.map((m) => `${m.label} ${m.value}`).join(', ')}`}>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line x1={padL} x2={W - 2} y1={y(step * i)} y2={y(step * i)} className="sx-grid" />
            <text x={padL - 5} y={y(step * i) + 3} className="sx-axis" textAnchor="end">{step * i}</text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = padL + i * bw + bw * 0.18;
          const w = bw * 0.64;
          const h = Math.max(0, y(0) - y(m.value));
          const label = i === peak || i === months.length - 1 || hi === i;
          return (
            <g key={m.month} className={`sx-col${hi === i ? ' on' : ''}`} tabIndex={0} role="button" aria-label={`${m.label}: ${m.value} placed`}
              onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(null)} onFocus={() => setHi(i)} onBlur={() => setHi(null)}
              onClick={() => m.drill && onOpen && onOpen(m.drill)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && m.drill && onOpen) { e.preventDefault(); onOpen(m.drill); } }}>
              <rect x={padL + i * bw} y={padT} width={bw} height={H - padT - padB} fill="transparent" />
              {h > 0 && <path d={`M${x},${y(0)} V${y(m.value) + Math.min(4, h)} q0,-4 4,-4 h${w - 8} q4,0 4,4 V${y(0)} Z`} className="sx-bar" />}
              {label && m.value > 0 && <text x={x + w / 2} y={y(m.value) - 4} className="sx-val" textAnchor="middle">{m.value}</text>}
              <text x={x + w / 2} y={H - 7} className="sx-axis" textAnchor="middle">{m.label.slice(0, 3)}</text>
            </g>
          );
        })}
      </svg>
      <div className="sx-trend-note small-muted">{hi != null ? `${months[hi].label}: ${months[hi].value} placed${months[hi].drill ? ' · press to see who' : ''}` : 'Joined each month, by joining date · hover a month'}</div>
    </div>
  );
}

const optsOf = (h, key) => ((h && h.filterOptions && h.filterOptions[key]) || []).map((o) => ({ value: o.value, label: o.label, count: o.count }));

export default function StaffExec() {
  const [f, setF] = useState({ range: 'month', from: '', to: '', department: '', recruiter: '', bde: '', clientId: '' });
  const [cur, setCur] = useState(null);
  const [prev, setPrev] = useState(null);
  const [split, setSplit] = useState(null); // { client: [], bde: [] } from the placements list's own counts
  const [err, setErr] = useState('');
  const [drill, setDrill] = useState(null);
  const params = useMemo(() => {
    const p = { range: f.range };
    if (f.range === 'custom') { if (!f.from || !f.to) return null; p.from = f.from; p.to = f.to; }
    ['department', 'recruiter', 'bde', 'clientId'].forEach((k) => { if (f[k]) p[k] = f[k]; });
    return p;
  }, [f]);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!params) return undefined;
    let off = false;
    setErr(''); setCur(null); setPrev(null); setSplit(null);
    api.get('/dashboard/ats/home', { params }).then(async (r) => {
      if (off) return;
      setCur(r.data);
      const N = numbersOf(r.data);
      const pp = r.data.period && !r.data.period.noPrev ? previousPeriod(r.data.period) : null;
      const jobs = [];
      if (pp) jobs.push(api.get('/dashboard/ats/home', { params: { ...params, range: 'custom', from: pp.from, to: pp.to } }).then((x) => { if (!off) setPrev(x.data); }).catch(() => { if (!off) setPrev(false); }));
      if (N.n.joined && N.n.joined.drill && N.n.joined.v) {
        jobs.push(api.get(LIST_URL, { params: { ...params, set: N.n.joined.drill, d_size: 10 } }).then((x) => {
          if (off) return;
          const fc = (x.data && x.data.facets) || {};
          const rows = (k) => ((fc[k] && fc[k].options) || []).map((o) => ({ key: o.value, value: o.value, label: o.label, count: o.count }));
          setSplit({ client: rows('d_client'), bde: rows('d_bde') });
        }).catch(() => { if (!off) setSplit(false); }));
      } else setSplit({ client: [], bde: [] });
      await Promise.all(jobs);
    }).catch((e) => { if (!off) setErr((e.response && e.response.data && e.response.data.error) || 'The results could not be loaded.'); });
    return () => { off = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const N = cur ? numbersOf(cur) : null;
  const P = prev ? numbersOf(prev) : null;
  const prevWord = (cur && cur.period && cur.period.prevWord) || 'before';
  const word = (cur && cur.period && cur.period.word) || '';
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const narrowed = ['department', 'recruiter', 'bde', 'clientId'].some((k) => !!f[k]) || f.range !== 'month';
  const open = (id) => id && setDrill(id);
  const bars = (list, kind) => list.filter((r) => r.count > 0).sort((a, b) => b.count - a.count).slice(0, 8)
    .map((r) => ({ key: r.key, label: r.label, value: r.count, tone: 'teal', onClick: () => setF((x) => ({ ...x, [kind]: listToCsv([r.value]) })) }));

  return (
    <section className="sx" aria-label="Results in a period">
      <div className="card sx-filters">
        <label className="sx-f">
          <span>Period</span>
          <select className="input" value={f.range} onChange={(e) => set('range', e.target.value)} aria-label="Period">
            {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {f.range === 'custom' && <span className="sx-f"><DateRangeFilter label="From - to" from={f.from} to={f.to} onChange={({ from, to }) => setF((x) => ({ ...x, from, to }))} /></span>}
        <span className="sx-f"><MultiSelect label="Department" value={f.department} onChange={(v) => set('department', v)} options={optsOf(cur, 'department')} allLabel="All departments" stacked /></span>
        <span className="sx-f"><MultiSelect label="Recruiter(s)" value={f.recruiter} onChange={(v) => set('recruiter', v)} options={optsOf(cur, 'recruiter')} allLabel="All recruiters" stacked /></span>
        <span className="sx-f"><MultiSelect label="BDE(s)" value={f.bde} onChange={(v) => set('bde', v)} options={optsOf(cur, 'bde')} allLabel="All BDEs" stacked /></span>
        <span className="sx-f"><MultiSelect label="Client(s)" value={f.clientId} onChange={(v) => set('clientId', v)} options={optsOf(cur, 'clientId')} allLabel="All clients" stacked /></span>
        {narrowed && <button type="button" className="btn btn-sm sx-reset" onClick={() => setF({ range: 'month', from: '', to: '', department: '', recruiter: '', bde: '', clientId: '' })}>Reset</button>}
      </div>
      {err && <div className="notice" role="alert">{err}</div>}
      {!params && <div className="small-muted">Pick both dates.</div>}
      {params && !cur && !err && <div className="small-muted sx-loading">Loading the results{word ? ` for ${word}` : ''}…</div>}
      {N && (
        <>
          <div className="sx-top">
            <div className="sx-cards">
              <Card label="Invoiced (before GST)" item={N.n.invoiced} prevItem={P && P.n.invoiced} money prevWord={prevWord} onOpen={open} />
              <Card label="Received" item={N.n.received} prevItem={P && P.n.received} money prevWord={prevWord} onOpen={open} />
              <Card label="Placements (joined)" item={N.n.joined} prevItem={P && P.n.joined} prevWord={prevWord} onOpen={open} />
              <Card label="Submissions (sent to clients)" item={N.n.submitted} prevItem={P && P.n.submitted} prevWord={prevWord} onOpen={open} />
              <Card label="Client interviews" item={N.n.interviews} prevItem={P && P.n.interviews} prevWord={prevWord} onOpen={open} />
              <Card label="Selected" item={N.n.selected} prevItem={P && P.n.selected} prevWord={prevWord} onOpen={open} />
              <Card label="New candidates" item={N.n.added} prevItem={P && P.n.added} prevWord={prevWord} onOpen={open} />
              <Card label="Dropouts" item={N.n.dropped} prevItem={P && P.n.dropped} upIsGood={false} prevWord={prevWord} onOpen={open} />
            </div>
            <div className="card sx-panel sx-trend-panel">
              <h3>Placements trend</h3>
              <Trend months={N.months} onOpen={open} />
            </div>
          </div>
          <div className="sx-row">
            <div className="card sx-panel">
              <h3>Placements by client <small>{word}</small></h3>
              {split === null ? <div className="small-muted">Loading…</div> : split === false ? <div className="small-muted">Could not be loaded.</div>
                : <BarList rows={bars(split.client, 'clientId')} empty={`Nobody joined ${word}`} />}
            </div>
            <div className="card sx-panel">
              <h3>Placements by BDE <small>{word}</small></h3>
              {split === null ? <div className="small-muted">Loading…</div> : split === false ? <div className="small-muted">Could not be loaded.</div>
                : <BarList rows={bars(split.bde, 'bde')} empty={`Nobody joined ${word}`} />}
            </div>
          </div>
          <div className="small-muted sx-foot">The same numbers as the ATS dashboard for these filters. A card opens the list of names; a client or BDE bar narrows everything to it.</div>
        </>
      )}
      {drill && <HomeDrill listUrl={LIST_URL} params={params} setId={drill} onClose={() => setDrill(null)} />}
    </section>
  );
}

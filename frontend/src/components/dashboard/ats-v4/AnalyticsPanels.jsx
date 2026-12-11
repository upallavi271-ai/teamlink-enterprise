// ---------------------------------------------------------------------------
// RECRUITMENT ANALYTICS ON THE ATS DASHBOARD (the ATS gap report, 2026-12-02: "Build them"):
//   Source effectiveness   per source: applications -> in the ATS -> sent to client -> interview -> selected -> joined, joined %
//   Ageing                 candidates waiting at their step, open requirements by days open (switch between the two)
//   Fill rate              positions filled by department / by recruiter (open requirements)
// The numbers come from the dashboard call (backend/src/utils/atsHome.js sourcesWidget / ageingWidget / fillWidget); every number
// opens its own list through the dashboard's drill (onDrill).
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '../../atskit/AtsKit.jsx';
import sharedGet from '../../../utils/sharedGet';
import { dateProblem } from '../../../utils/dateRanges.js';

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const N = ({ v, drill, onDrill, tone }) => (v ? <button type="button" className={`av4-n${tone ? ` is-${tone}` : ''}`} onClick={() => drill && onDrill(drill.drill || drill)}>{fmt(v)}</button> : <span className="av4-dash">0</span>);

export function SourcesPanel({ w, onDrill }) {
  const rows = w.rows || [];
  return (
    <Panel title="Source effectiveness" sub={`Applications ${w.period || ''} by where they came from - and how far they got`.trim()} icon="chart" className="av4-an" flush>
      {!rows.length ? <div className="av4-note" style={{ padding: 12 }}>{w.zero}</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>Source</th>{(w.steps || []).map((s) => <th key={s.key} className="num">{s.label}</th>)}<th className="num" title="Joined ÷ applications">Joined %</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.source}>
                  <td><b>{r.source}</b></td>
                  {(w.steps || []).map((s) => <td key={s.key} className="num"><N v={r[s.key].value} drill={r[s.key].drill} onDrill={onDrill} /></td>)}
                  <td className="num">{r.conv === null ? '—' : `${r.conv}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function AgeingPanel({ w, onDrill }) {
  const [which, setWhich] = useState('people');
  const list = which === 'people' ? w.people : w.jobs;
  const total = which === 'people' ? w.peopleTotal : w.jobsTotal;
  const max = Math.max(1, ...(list || []).map((x) => x.value));
  return (
    <Panel title="Ageing" sub={which === 'people' ? w.peopleNote : w.jobsNote} icon="clock" className="av4-an"
      extra={(
        <div className="av4-seg" role="tablist" aria-label="Ageing of">
          <button type="button" role="tab" aria-selected={which === 'people'} className={which === 'people' ? 'is-on' : ''} onClick={() => setWhich('people')}>{`Candidates (${fmt(w.peopleTotal)})`}</button>
          <button type="button" role="tab" aria-selected={which === 'jobs'} className={which === 'jobs' ? 'is-on' : ''} onClick={() => setWhich('jobs')}>{`Requirements (${fmt(w.jobsTotal)})`}</button>
        </div>
      )}>
      <ul className="av4-agebars">
        {(list || []).map((x) => (
          <li key={x.label}>
            <span className="av4-agelabel">{x.label}</span>
            <span className="av4-agebar"><span className={x.tone ? `is-${x.tone}` : ''} style={{ width: `${Math.round((x.value / max) * 100)}%` }} /></span>
            <N v={x.value} drill={x.drill} onDrill={onDrill} tone={x.tone} />
            <span className="av4-agepct">{total ? `${Math.round((x.value / total) * 100)}%` : ''}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function FillPanel({ w, onDrill }) {
  const [by, setBy] = useState('departments');
  const rows = w[by] || [];
  const all = w.drillAll || {};
  return (
    <Panel title="Positions and vacancies" sub={`${w.rate === null ? '—' : `${w.rate}%`} filled · ${fmt(w.filled)} of ${fmt(w.positions)} positions · ${w.note}`} icon="check" className="av4-an" flush
      extra={(
        <div className="av4-seg" role="tablist" aria-label="Positions by">
          <button type="button" role="tab" aria-selected={by === 'departments'} className={by === 'departments' ? 'is-on' : ''} onClick={() => setBy('departments')}>Department</button>
          <button type="button" role="tab" aria-selected={by === 'recruiters'} className={by === 'recruiters' ? 'is-on' : ''} onClick={() => setBy('recruiters')}>Recruiter</button>
        </div>
      )}>
      {!rows.length ? <div className="av4-note" style={{ padding: 12 }}>No open requirement.</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>{by === 'departments' ? 'Department' : 'Recruiter'}</th><th className="num">Open requirements</th><th className="num">Positions</th><th className="num">Filled</th><th className="num">Vacant</th>{w.freshWord ? <th className="num">{`New requirements ${w.freshWord}`}</th> : null}<th>Fill %</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td><b>{r.label}</b></td>
                  <td className="num"><N v={r.requirements} drill={r.drillReqs} onDrill={onDrill} /></td>
                  <td className="num"><N v={r.positions} drill={r.drillPos} onDrill={onDrill} /></td>
                  <td className="num"><N v={r.filled} drill={r.drillFilled} onDrill={onDrill} /></td>
                  <td className="num"><N v={r.vacant} drill={r.drillVacant} onDrill={onDrill} /></td>
                  {w.freshWord ? <td className="num"><N v={r.fresh} drill={r.drillFresh} onDrill={onDrill} /></td> : null}
                  <td><span className="av4-fillbar"><span style={{ width: `${Math.min(100, r.rate || 0)}%` }} /></span> {r.rate === null ? '—' : `${r.rate}%`}</td>
                </tr>
              ))}
              {by === 'departments' && rows.length > 1 && (
                <tr className="av4-total">
                  <td><b>All departments</b></td><td className="num"><N v={w.requirements} drill={all.reqs} onDrill={onDrill} /></td><td className="num"><N v={w.positions} drill={all.pos} onDrill={onDrill} /></td><td className="num"><N v={w.filled} drill={all.filled} onDrill={onDrill} /></td>
                  <td className="num"><N v={w.positions - w.filled} drill={all.vacant} onDrill={onDrill} /></td>{w.freshWord ? <td className="num"><N v={w.fresh} drill={all.fresh} onDrill={onDrill} /></td> : null}<td><b>{w.rate === null ? '—' : `${w.rate}%`}</b></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// TEAM & DEPARTMENT RESULTS BY MONTH (founder 2026-12-03 / 2026-12-04: "ey team or ey dept vallu ey month lo enni joinings icharu, enni interviews
// conduct chepincharu" and the note "Team wise, Department wise, joinings, Replacements, Dropped, interviews, selected - all should be in
// dashboard"). Two ways to read it:
//   One month    rows = Team (Education Team A / B by seat, every other department) / Department / Team lead / Recruiter; columns = Interviews,
//                Selected, Joined, Dropped, Replaced for the month picked (or the 6 months together)
//   Month by month   one of those, the last 6 months side by side
// The server sends one cell per department + team + team lead + recruiter + month + kind with its own list; a number opens the people ("u~a~b").
const IV_BY = [['g', 'Team'], ['d', 'Department'], ['t', 'Team lead'], ['r', 'Recruiter']];
const KIND_TONE = { jn: 'green', dr: 'red' };
const dayWord = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function IvMonthsPanel({ w: board, onDrill: open, params }) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [view, setView] = useState('month');
  // the dates of this box: a month of the dashboard's own dates ('0', '1'...), 'all' of them, the last 6 months ('6m') or its own From - To ('custom',
  // founder 2026-12-11: "ikkada custom dates select chesey laaga pettu")
  const [mi, setMi] = useState(String(Math.max(0, (board.months || []).length - 1)));
  const [dates, setDates] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const [own, setOwn] = useState(null); // { key, w } or { key, error }: the same box for its own dates
  const ownDates = mi === 'custom' || mi === '6m';
  let span = null;
  if (mi === '6m') { const [y, m] = today.split('-').map(Number); span = { from: new Date(Date.UTC(y, m - 6, 1)).toISOString().slice(0, 10), to: today }; }
  if (mi === 'custom' && dates.from && dates.to && !dateProblem(dates.from, dates.to)) span = dates;
  const key = span ? JSON.stringify({ ...params, range: 'custom', from: span.from, to: span.to }) : '';
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    sharedGet('/dashboard/ats/home', JSON.parse(key))
      .then((r) => { if (alive) setOwn({ key, w: (r.data.widgets || []).find((x) => x.id === 'ivMonths') || null }); })
      .catch((e) => { if (alive) setOwn({ key, error: e.response?.data?.error || 'These dates did not load.' }); });
    return () => { alive = false; };
  }, [key]);
  const got = own && own.key === key ? own : null;
  const boardMonths = (board.months || []).join('|');
  useEffect(() => { setMi((v) => (v === 'custom' || v === '6m' ? v : String(Math.max(0, boardMonths.split('|').length - 1)))); }, [boardMonths]); // other dates on the dashboard: its newest month
  const w = ownDates ? ((got && got.w) || { ...board, cells: [], months: [] }) : board;
  const wait = !ownDates ? '' : (mi === 'custom' && !span ? (dateProblem(dates.from, dates.to) || 'Pick a From and a To date.') : (!got ? 'Loading...' : (got.error || '')));
  const onDrill = (d) => open(span ? { set: d, params: { range: 'custom', from: span.from, to: span.to } } : d);
  const kindsAll = w.kinds || [['iv', 'Interviews'], ['jn', 'Joined']];
  const months = w.months || [];
  const [metric, setMetric] = useState(kindsAll[0][0]);
  const [by, setBy] = useState('g');
  const [f, setF] = useState({ d: '', g: '', t: '', r: '' });
  const cells = w.cells || [];
  const passes = (c, skip) => IV_BY.every(([k]) => k === skip || !f[k] || c[k] === f[k]);
  const shown = cells.filter((c) => passes(c));
  const optsOf = (k) => [...new Set(cells.filter((c) => passes(c, k)).map((c) => c[k]))].sort();
  const sum = (list) => list.reduce((n, c) => n + c.n, 0);
  const kindOf = (c) => c.k || 'iv';
  const drill = (list) => (list.length ? `u~${list.map((c) => c.set).join('~')}` : null);
  const inMonth = (c) => mi === 'all' || ownDates || c.m === Number(mi);
  const rowKeys = [...new Set(shown.filter((c) => kindOf(c) !== 'ivx' || view === 'month').map((c) => c[by]))].sort((a, b) => {
    const s = (k) => sum(shown.filter((c) => c[by] === k && kindOf(c) !== 'ivx' && (view === 'month' ? inMonth(c) : kindOf(c) === metric)));
    return s(b) - s(a) || String(a).localeCompare(String(b));
  });
  const label = IV_BY.find(([k]) => k === by)[1];
  // the people at an interview step whose interview date nobody knows (old imports, founder 2026-12-04): their own column, in no month
  const hasUnknown = shown.some((c) => kindOf(c) === 'ivx');
  const monthWord = span ? `${dayWord(span.from)} – ${dayWord(span.to)}` : (mi === 'all' ? (board.ranged ? 'all these months' : 'the last 6 months') : months[Number(mi)]);
  const td = (list, k, bold) => { const v = <N v={sum(list)} drill={drill(list)} onDrill={onDrill} tone={KIND_TONE[k]} />; return bold ? <b>{v}</b> : v; };
  const seg = (items, val, set, aria) => (
    <div className="av4-seg" role="tablist" aria-label={aria}>
      {items.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={val === k} className={val === k ? 'is-on' : ''} onClick={() => set(k)}>{l}</button>)}
    </div>
  );
  return (
    <Panel title="Team & department results" sub={w.note} icon="check" className="av4-an" flush
      extra={(
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {seg([['month', 'Total'], ['trend', 'Month by month']], view, setView, 'View')}
          {seg(IV_BY, by, setBy, 'Rows by')}
        </div>
      )}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '8px 12px', alignItems: 'center' }}>
        <select className="input" style={{ width: 'auto', minWidth: 150 }} aria-label="Dates of this box" value={view === 'trend' && !ownDates ? 'all' : mi} onChange={(e) => setMi(e.target.value)}>
          {view === 'month' && (board.months || []).map((mo, i) => <option key={mo} value={String(i)}>{mo}</option>).reverse()}
          {(view === 'trend' || !board.ranged || (board.months || []).length > 1) && <option value="all">{board.ranged ? 'All the dashboard\'s dates' : 'Last 6 months together'}</option>}
          {board.ranged && <option value="6m">Last 6 months together</option>}
          <option value="custom">Custom dates...</option>
        </select>
        {mi === 'custom' && (
          <>
            <label className="small-muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>From <input type="date" className="input" style={{ width: 'auto' }} value={dates.from} max={dates.to || undefined} onChange={(e) => setDates((x) => ({ ...x, from: e.target.value }))} /></label>
            <label className="small-muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>To <input type="date" className="input" style={{ width: 'auto' }} value={dates.to} min={dates.from || undefined} onChange={(e) => setDates((x) => ({ ...x, to: e.target.value }))} /></label>
          </>
        )}
        {view === 'trend' && (
          <select className="input" style={{ width: 'auto', minWidth: 150 }} aria-label="Show" value={metric} onChange={(e) => setMetric(e.target.value)}>
            {kindsAll.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        {IV_BY.map(([k, l]) => (
          <select key={k} className="input" style={{ width: 'auto', minWidth: 150 }} aria-label={l} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}>
            <option value="">{`${l}: all`}</option>
            {optsOf(k).map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        ))}
        {(f.d || f.g || f.t || f.r) && <button type="button" className="btn btn-sm" onClick={() => setF({ d: '', g: '', t: '', r: '' })}>Clear filters</button>}
      </div>
      {wait ? <div className="av4-note" style={{ padding: 12 }} role="status">{wait}</div> : !rowKeys.length ? <div className="av4-note" style={{ padding: 12 }}>Nothing in these dates{f.d || f.g || f.t || f.r ? ' for these filters' : ''}.</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            {view === 'month' ? (
              <>
                <thead><tr><th>{`${label} · ${monthWord}`}</th>{kindsAll.map(([k, l]) => <th key={k} className="num">{l}</th>)}{hasUnknown && <th className="num" title="At an interview step, but nobody knows the interview date (old imports) - not in any month">Interview date not known</th>}</tr></thead>
                <tbody>
                  {rowKeys.map((rk) => {
                    const mine = shown.filter((c) => c[by] === rk && inMonth(c));
                    return <tr key={rk}><td><b>{rk}</b></td>{kindsAll.map(([k]) => <td key={k} className="num">{td(mine.filter((c) => kindOf(c) === k), k)}</td>)}{hasUnknown && <td className="num">{td(shown.filter((c) => c[by] === rk && kindOf(c) === 'ivx'), 'ivx')}</td>}</tr>;
                  })}
                  <tr className="av4-total"><td><b>Total</b></td>{kindsAll.map(([k]) => <td key={k} className="num">{td(shown.filter((c) => inMonth(c) && kindOf(c) === k), k, true)}</td>)}{hasUnknown && <td className="num">{td(shown.filter((c) => kindOf(c) === 'ivx'), 'ivx', true)}</td>}</tr>
                </tbody>
              </>
            ) : (
              <>
                <thead><tr><th>{`${label} · ${(kindsAll.find(([k]) => k === metric) || [])[1]}`}</th>{months.map((mo) => <th key={mo} className="num">{mo}</th>)}<th className="num">Total</th></tr></thead>
                <tbody>
                  {rowKeys.map((rk) => {
                    const mine = shown.filter((c) => c[by] === rk && kindOf(c) === metric);
                    return <tr key={rk}><td><b>{rk}</b></td>{months.map((mo, i) => <td key={mo} className="num">{td(mine.filter((c) => c.m === i), metric)}</td>)}<td className="num">{td(mine, metric, true)}</td></tr>;
                  })}
                  <tr className="av4-total"><td><b>Total</b></td>{months.map((mo, i) => <td key={mo} className="num">{td(shown.filter((c) => c.m === i && kindOf(c) === metric), metric, true)}</td>)}<td className="num">{td(shown.filter((c) => kindOf(c) === metric), metric, true)}</td></tr>
                </tbody>
              </>
            )}
          </table>
        </div>
      )}
      <div className="av4-note" style={{ padding: '6px 12px 10px' }}>Press a number to see the people.</div>
    </Panel>
  );
}

// RECRUITERS — REQUIREMENTS AND RESULTS (founder 2026-12-04, the note): one row per recruiter; the requirements as they stand now, the rest in the
// dashboard's date range (the Date range at the top: a day, a month, a year, From - To). Every number opens its list.
export const RW_COLS = [['reqAll', 'Assigned', 'Requirements naming them'], ['reqOpen', 'Open', 'Requirements still open'], ['reqClosed', 'Closed', 'Filled, closed or stopped'],
  ['pf', 'Profiles', 'Different people they added in the dates (each person once)'], ['sh', 'Sent to client', 'Profiles sent to the client'], ['iv', 'Interviews', 'Interviews held'], ['sel', 'Selected', 'Selected (the day it was decided)'], ['jn', 'Joined', 'Joined, still working'], ['dr', 'Dropped', 'Left after joining or did not join']];
export function RecWorkPanel({ w, onDrill }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const rows = (w.rows || []).filter((r) => !q || `${r.name} ${r.seat || ''}`.toLowerCase().includes(q.toLowerCase()));
  const tot = (k) => rows.reduce((n, r) => n + (r[k] ? r[k].v : 0), 0);
  return (
    <Panel title="Recruiters — requirements and results" sub={w.note} icon="users" className="av4-an" flush
      extra={<input className="input" style={{ width: 200 }} placeholder="Find a recruiter or position" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a recruiter" />}>
      <div className="av4-scroll">
        <table className="ak-table av4-tbl av4-antbl">
          <thead>
            <tr><th aria-hidden="true" /><th colSpan={3} className="num" style={{ textAlign: 'center' }}>Requirements (now)</th><th colSpan={5} className="num" style={{ textAlign: 'center' }}>{`Candidates · ${w.period}`}</th></tr>
            <tr><th>Recruiter</th>{RW_COLS.map(([k, l, t]) => <th key={k} className="num" title={t}>{l}</th>)}</tr>
          </thead>
          <tbody>
            {(all || q ? rows : rows.slice(0, 10)).map((r) => (
              <tr key={`${r.name}${r.seat || ''}`}>
                <td><b>{r.name}</b>{r.seat ? <span className="cell-muted">{` · ${r.seat}`}</span> : null}</td>
                {RW_COLS.map(([k]) => <td key={k} className="num"><N v={r[k] && r[k].v} drill={r[k] && r[k].drill} onDrill={onDrill} tone={KIND_TONE[k]} /></td>)}
              </tr>
            ))}
            {rows.length > 1 && <tr className="av4-total"><td><b>Total</b></td>{RW_COLS.map(([k]) => <td key={k} className="num"><b>{fmt(tot(k))}</b></td>)}</tr>}
          </tbody>
        </table>
      </div>
      {!q && rows.length > 10 && <div style={{ padding: '6px 12px' }}><button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show only 10' : `Show all ${fmt(rows.length)} recruiters`}</button></div>}
      <div className="av4-note" style={{ padding: '6px 12px 10px' }}>A requirement that names several recruiters counts for each of them, so the requirement totals add up to more than the requirements.</div>
    </Panel>
  );
}

// AGREEMENTS — ENDING AND RENEWING (founder 2026-12-04, the note: "ey agreements expire avuthunnai, renewal date etc - dashboard lo kanipinchali")
const dmy = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export function RenewalsPanel({ w }) {
  const c = w.counts || {};
  const firstBand = c.in30 ? 'in30' : c.ended ? 'ended' : c.in90 ? 'in90' : 'in30';
  const [band, setBand] = useState(firstBand);
  useEffect(() => { setBand(firstBand); }, [firstBand]);
  const rows = (w.rows || []).filter((r) => (band === 'ended' ? r.days < 0 : band === 'in30' ? r.days >= 0 && r.days <= 30 : r.days > 30 && r.days <= 90));
  const bands = [['ended', `Ended (${fmt(c.ended)})`], ['in30', `Next 30 days (${fmt(c.in30)})`], ['in90', `31–90 days (${fmt(c.in90)})`]];
  return (
    <Panel title="Agreements — ending and renewing" sub={`${fmt(c.all)} signed agreements · ${fmt(c.later)} renew after 90 days · ${w.note}`} icon="clock" className="av4-an" flush
      extra={(
        <div className="av4-seg" role="tablist" aria-label="When">
          {bands.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={band === k} className={band === k ? 'is-on' : ''} onClick={() => setBand(k)}>{l}</button>)}
        </div>
      )}>
      {!rows.length ? <div className="av4-note" style={{ padding: 12 }}>{band === 'ended' ? 'No agreement has ended.' : 'No agreement ends or renews in these days.'}</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>Client</th><th>Department</th><th>Client manager</th><th>Signed on</th><th>Ends / renews on</th><th className="num">Days left</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/clients/${r.id}`}>{r.name}</Link>{r.inactive ? <span className="cell-muted"> · inactive</span> : null}</td>
                  <td>{r.department || '—'}</td>
                  <td>{r.bde || '—'}</td>
                  <td>{dmy(r.signed)}</td>
                  <td>{dmy(r.ends)} <span className="cell-muted">{r.explicit ? '(end date)' : '(renews)'}</span></td>
                  <td className="num" style={{ color: r.days < 0 ? 'var(--bad, #b42318)' : r.days <= 7 ? 'var(--warn, #b45309)' : undefined }}><b>{r.days < 0 ? `${-r.days} ago` : r.days}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// THREE OPERATIONS PANELS (founder 2026-12-03, the dashboard audit: "Yes, build 3") - server: utils/atsHome.js opsWidgets
// ---------------------------------------------------------------------------
const Rows = ({ rows, onDrill }) => (
  <ul className="av4-steps" style={{ marginTop: 0 }}>
    {rows.map((r) => (
      <li key={r.id || r.label} title={r.def} style={{ gridTemplateColumns: 'minmax(0,1fr) 54px' }}>
        <span>{r.label}</span>
        <N v={r.value} drill={r.drill} onDrill={onDrill} tone={r.tone} />
      </li>
    ))}
  </ul>
);
export function FunnelPanel({ w, onDrill }) {
  const rows = w.rows || [];
  const none = !rows.length || !rows[0].reached;
  return (
    <Panel title="Hiring funnel" sub={w.note} icon="trend" className="av4-an" flush>
      {none ? <div className="av4-note" style={{ padding: 12 }}>{w.zero}</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>Step</th><th className="num" title="How many reached this step or a later one">Reached</th><th className="num" title="Of the step before: reached this step">Moved on</th><th className="num" title="Of the step before: stopped before this step">Dropped</th><th className="num" title="At this step right now">Now here</th><th className="num" title="At this step now and past the due date of their next action">Late here</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} title={r.def}>
                  <td><b>{r.label}</b></td>
                  <td className="num"><N v={r.reached} drill={r.drill} onDrill={onDrill} /></td>
                  <td className="num">{r.moved == null ? '—' : `${r.moved}%`}</td>
                  <td className="num">{r.dropped == null ? '—' : `${r.dropped}%`}</td>
                  <td className="num"><N v={r.now} drill={r.nowDrill} onDrill={onDrill} /></td>
                  <td className="num"><N v={r.late} drill={r.lateDrill} onDrill={onDrill} tone={r.late ? 'red' : undefined} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
export function IvOpsPanel({ w, onDrill }) {
  return (
    <Panel title="Interviews & feedback" sub="Booked ahead, and feedback still to come" icon="calendar" className="av4-an">
      <Rows rows={w.rows || []} onDrill={onDrill} />
      {w.to && <a className="av4-note" href={w.to} style={{ display: 'inline-block', marginTop: 8 }}>Open the Interview Calendar →</a>}
    </Panel>
  );
}
export function OfferJoinPanel({ w, onDrill }) {
  return (
    <Panel title="Offer to joining" sub="Where each selected person stands, and who joins when" icon="check" className="av4-an">
      <Rows rows={w.rows || []} onDrill={onDrill} />
      {w.to && <a className="av4-note" href={w.to} style={{ display: 'inline-block', marginTop: 8 }}>Open Offers →</a>}
    </Panel>
  );
}

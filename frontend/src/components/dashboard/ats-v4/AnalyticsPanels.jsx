// ---------------------------------------------------------------------------
// RECRUITMENT ANALYTICS ON THE ATS DASHBOARD (the ATS gap report, 2026-12-02: "Build them"):
//   Source effectiveness   per source: applications -> in the ATS -> sent to client -> interview -> selected -> joined, joined %
//   Ageing                 candidates waiting at their step, open requirements by days open (switch between the two)
//   Fill rate              positions filled by department / by recruiter (open requirements)
// The numbers come from the dashboard call (backend/src/utils/atsHome.js sourcesWidget / ageingWidget / fillWidget); every number
// opens its own list through the dashboard's drill (onDrill).
// ---------------------------------------------------------------------------
import { useState } from 'react';
import { Panel } from '../../atskit/AtsKit.jsx';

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
  return (
    <Panel title="Fill rate" sub={`${w.rate === null ? '—' : `${w.rate}%`} filled · ${fmt(w.filled)} of ${fmt(w.positions)} positions · ${w.note}`} icon="check" className="av4-an" flush
      extra={(
        <div className="av4-seg" role="tablist" aria-label="Fill rate by">
          <button type="button" role="tab" aria-selected={by === 'departments'} className={by === 'departments' ? 'is-on' : ''} onClick={() => setBy('departments')}>Department</button>
          <button type="button" role="tab" aria-selected={by === 'recruiters'} className={by === 'recruiters' ? 'is-on' : ''} onClick={() => setBy('recruiters')}>Recruiter</button>
        </div>
      )}>
      {!rows.length ? <div className="av4-note" style={{ padding: 12 }}>No requirement raised in the last 6 months.</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>{by === 'departments' ? 'Department' : 'Recruiter'}</th><th className="num">Open requirements</th><th className="num">Positions</th><th className="num">Filled</th><th>Fill %</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td><b>{r.label}</b></td>
                  <td className="num"><N v={r.requirements} drill={r.drillReqs} onDrill={onDrill} /></td>
                  <td className="num">{fmt(r.positions)}</td>
                  <td className="num"><N v={r.filled} drill={r.drillFilled} onDrill={onDrill} /></td>
                  <td><span className="av4-fillbar"><span style={{ width: `${Math.min(100, r.rate || 0)}%` }} /></span> {r.rate === null ? '—' : `${r.rate}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// INTERVIEWS COMPLETED BY MONTH (founder 2026-12-03): rows by Department / Team lead / Recruiter, the last 6 months, a total; filters for the
// three. The server sends one cell per department + team lead + recruiter + month with its own list; a number here adds cells up and opens the
// union of their lists ("u~a~b").
const IV_BY = [['d', 'Department'], ['g', 'Team'], ['t', 'Team lead'], ['r', 'Recruiter']]; // Team: Education by seat (Edu Team A / Edu Team B)
export function IvMonthsPanel({ w, onDrill }) {
  const [by, setBy] = useState('d');
  const [f, setF] = useState({ d: '', g: '', t: '', r: '' });
  const cells = w.cells || [];
  const months = w.months || [];
  const passes = (c, skip) => IV_BY.every(([k]) => k === skip || !f[k] || c[k] === f[k]);
  const shown = cells.filter((c) => passes(c));
  const optsOf = (k) => {
    const m = new Map();
    cells.filter((c) => passes(c, k)).forEach((c) => m.set(c[k], (m.get(c[k]) || 0) + c.n));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const sum = (list) => list.reduce((n, c) => n + c.n, 0);
  const drill = (list) => (list.length ? `u~${list.map((c) => c.set).join('~')}` : null);
  const rowKeys = [...new Set(shown.map((c) => c[by]))].sort((a, b) => sum(shown.filter((c) => c[by] === b)) - sum(shown.filter((c) => c[by] === a)));
  const total = sum(shown);
  const label = IV_BY.find(([k]) => k === by)[1];
  return (
    <Panel title="Interviews completed — by month" sub={`${fmt(total)} completed in the last 6 months · ${w.note}`} icon="check" className="av4-an" flush
      extra={(
        <div className="av4-seg" role="tablist" aria-label="Show by">
          {IV_BY.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={by === k} className={by === k ? 'is-on' : ''} onClick={() => setBy(k)}>{l}</button>)}
        </div>
      )}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '8px 12px' }}>
        {IV_BY.map(([k, l]) => {
          const opts = optsOf(k);
          return (
            <select key={k} className="input" style={{ width: 'auto', minWidth: 170 }} aria-label={l} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}>
              <option value="">{`${l}: all (${fmt(opts.reduce((n, [, c]) => n + c, 0))})`}</option>
              {opts.map(([v, c]) => <option key={v} value={v}>{`${v} (${fmt(c)})`}</option>)}
            </select>
          );
        })}
        {(f.d || f.g || f.t || f.r) && <button type="button" className="btn btn-sm" onClick={() => setF({ d: '', g: '', t: '', r: '' })}>Clear filters</button>}
      </div>
      {!rowKeys.length ? <div className="av4-note" style={{ padding: 12 }}>No interview completed in the last 6 months{f.d || f.g || f.t || f.r ? ' for these filters' : ''}.</div> : (
        <div className="av4-scroll">
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>{label}</th>{months.map((mo) => <th key={mo} className="num">{mo}</th>)}<th className="num">Total</th></tr></thead>
            <tbody>
              {rowKeys.map((rk) => {
                const mine = shown.filter((c) => c[by] === rk);
                return (
                  <tr key={rk}>
                    <td><b>{rk}</b></td>
                    {months.map((mo, i) => { const l = mine.filter((c) => c.m === i); return <td key={mo} className="num"><N v={sum(l)} drill={drill(l)} onDrill={onDrill} /></td>; })}
                    <td className="num"><N v={sum(mine)} drill={drill(mine)} onDrill={onDrill} /></td>
                  </tr>
                );
              })}
              <tr className="av4-total">
                <td><b>Total</b></td>
                {months.map((mo, i) => { const l = shown.filter((c) => c.m === i); return <td key={mo} className="num"><b><N v={sum(l)} drill={drill(l)} onDrill={onDrill} /></b></td>; })}
                <td className="num"><b><N v={total} drill={drill(shown)} onDrill={onDrill} /></b></td>
              </tr>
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

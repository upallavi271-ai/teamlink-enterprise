// ---------------------------------------------------------------------------
// RECRUITMENT ANALYTICS ON THE ATS DASHBOARD (the ATS gap report, 2026-12-02: "Build them"):
//   Source effectiveness   per source: applications -> in the ATS -> sent to client -> interview -> selected -> joined, joined %
//   Ageing                 candidates waiting at their step, open requirements by days open (switch between the two)
//   Fill rate              positions filled by department / by recruiter (requirements raised in the last 6 months)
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
            <thead><tr><th>{by === 'departments' ? 'Department' : 'Recruiter'}</th><th className="num">Requirements</th><th className="num">Positions</th><th className="num">Filled</th><th>Fill %</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td><b>{r.label}</b></td>
                  <td className="num"><N v={r.requirements} drill={r.drillReqs} onDrill={onDrill} /></td>
                  <td className="num">{fmt(r.positions)}</td>
                  <td className="num"><N v={r.filled} drill={r.drillFilled} onDrill={onDrill} /></td>
                  <td><span className="av4-fill"><span style={{ width: `${Math.min(100, r.rate || 0)}%` }} /></span> {r.rate === null ? '—' : `${r.rate}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

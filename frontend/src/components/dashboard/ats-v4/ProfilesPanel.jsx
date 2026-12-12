import { Fragment, useState } from 'react';
import { Panel } from '../../atskit/AtsKit.jsx';
import { PictureCounts } from './PicturePanels.jsx';

// PROFILES: UNIQUE AND REPEAT (founder 2026-12-10: "repeat avuthunna profiles, unique profiles count clear ga kanipinchali; ey recruiter enni
// repeated profiles use chesthunnaru, enni unique profiles theeskocharu"): the counts, then one row per recruiter. Every number opens its list.
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const COLS = [
  ['times', 'Times used', 'Every time a profile was put on a requirement'],
  ['unique', 'Unique profiles', 'People who have gone to one client only'],
  ['again', 'Same client again', 'The same profile sent again to the same client'],
  ['repeat', 'Multiple clients', 'The same profile with more than one client'],
];
// what came of them in the same dates (founder 2026-12-10: "oka recruiter name click cheyyagaaney ... select, join, reject")
const RESULTS = [
  ['iv', 'Interviews', 'Interviews held'],
  ['sel', 'Selected', 'Selected by the client'],
  ['jn', 'Joined', 'Joined'],
  ['rej', 'Rejected', 'Rejected, whoever decided'],
];
const TONE = { unique: 'green', again: 'yellow', repeat: 'yellow', jn: 'green', rej: 'red' };
const TOP = 10;
export default function ProfilesPanel({ w: whole, onDrill }) {
  const [dept, setDept] = useState(''); // one department at a time (founder 2026-12-11)
  const depts = whole.depts || [];
  const one = depts.find((x) => x.dept === dept);
  const w = one ? { ...whole, ...one } : whole;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(null); // the recruiter whose numbers are opened
  const rows = w.rows || [];
  const cols = w.total && w.total.iv ? [...COLS, ...RESULTS] : COLS;
  const shown = all ? rows : rows.slice(0, TOP);
  const num = (o) => (o && o.v && o.drill ? <button type="button" className="av4-n" onClick={() => onDrill(o.drill)}>{fmt(o.v)}</button> : <span className="av4-dash">{fmt(o && o.v)}</span>);
  return (
    <Panel title={`${w.title} · ${w.word}`} sub="Unique: one client only. Same client again: sent again to the same client. Multiple clients: with more than one client. Times used: one person on 2 requirements is counted 2 times." icon="users" className="av4-an">
      {depts.length > 1 && (
        <select value={dept} onChange={(e) => { setDept(e.target.value); setOpen(null); }} aria-label="Department" style={{ width: 'auto', maxWidth: '100%', marginBottom: 10 }}>
          <option value="">All departments: {fmt(whole.total.unique.v)} unique, {fmt(whole.total.again.v)} same client again, {fmt(whole.total.repeat.v)} multiple clients</option>
          {depts.map((x) => <option key={x.dept} value={x.dept}>{x.dept}: {fmt(x.total.unique.v)} unique, {fmt(x.total.again.v)} same client again, {fmt(x.total.repeat.v)} multiple clients</option>)}
        </select>
      )}
      <PictureCounts g={w} onDrill={onDrill} />
      {rows.length > 0 && (
        <div className="av4-scroll" style={{ marginTop: 10 }}>
          <table className="ak-table av4-tbl av4-antbl">
            <thead><tr><th>Recruiter</th>{cols.map(([k, l, t]) => <th key={k} className="num" title={t}>{l}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <Fragment key={`${r.name}${r.seat || ''}`}>
                  <tr>
                    <td>
                      <button type="button" className="av4-n" aria-expanded={open === r.name} title="See this recruiter's numbers" onClick={() => setOpen(open === r.name ? null : r.name)}><b>{r.name}</b></button>
                      {r.seat ? <span className="cell-muted">{` · ${r.seat}`}</span> : null}
                    </td>
                    {cols.map(([k]) => <td key={k} className="num">{num(r[k])}</td>)}
                  </tr>
                  {open === r.name && (
                    <tr><td colSpan={cols.length + 1}><PictureCounts g={{ cards: cols.map(([k, l]) => ({ key: k, label: l, value: r[k].v, drill: r[k].drill, tone: TONE[k] })) }} onDrill={onDrill} /></td></tr>
                  )}
                </Fragment>
              ))}
              {rows.length > 1 && <tr className="av4-total"><td><b>All recruiters</b></td>{cols.map(([k]) => <td key={k} className="num"><b>{fmt(w.total[k].v)}</b></td>)}</tr>}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > TOP && <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} recruiters`}</button>}
      {rows.length > 1 && <div className="av4-note">A person used by two recruiters is in both rows, but once in the total.</div>}
    </Panel>
  );
}

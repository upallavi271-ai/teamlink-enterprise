import { Fragment, useState } from 'react';
import { Panel } from '../../atskit/AtsKit.jsx';
import { PictureCounts } from './PicturePanels.jsx';

// PROFILES: UNIQUE AND REPEAT (founder 2026-12-10: "repeat avuthunna profiles, unique profiles count clear ga kanipinchali; ey recruiter enni
// repeated profiles use chesthunnaru, enni unique profiles theeskocharu"): the counts, then one row per recruiter. Every number opens its list.
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const COLS = [
  ['times', 'Times used', 'Every time a profile was put on a requirement'],
  ['unique', 'Unique profiles', 'Different people, each once'],
  ['fresh', 'New profiles', 'People who came to TeamLink for the first time'],
  ['repeat', 'Repeat profiles', 'People already with TeamLink, used again'],
];
// what came of them in the same dates (founder 2026-12-10: "oka recruiter name click cheyyagaaney ... select, join, reject")
const RESULTS = [
  ['iv', 'Interviews', 'Interviews held'],
  ['sel', 'Selected', 'Selected by the client'],
  ['jn', 'Joined', 'Joined'],
  ['rej', 'Rejected', 'Rejected, whoever decided'],
];
const TONE = { fresh: 'green', repeat: 'yellow', jn: 'green', rej: 'red' };
const TOP = 10;
export default function ProfilesPanel({ w, onDrill }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(null); // the recruiter whose numbers are opened
  const rows = w.rows || [];
  const base = w.ranged ? COLS : COLS.map((c) => (c[0] === 'fresh' ? ['fresh', 'Used once', 'People used for one requirement only'] : c[0] === 'repeat' ? ['repeat', 'Repeat profiles', 'People used for 2 or more requirements'] : c));
  const cols = w.total && w.total.iv ? [...base, ...RESULTS] : base;
  const shown = all ? rows : rows.slice(0, TOP);
  const num = (o) => (o && o.v && o.drill ? <button type="button" className="av4-n" onClick={() => onDrill(o.drill)}>{fmt(o.v)}</button> : <span className="av4-dash">{fmt(o && o.v)}</span>);
  return (
    <Panel title={`${w.title} · ${w.word}`} sub={w.ranged ? 'Unique = one person once. New = first time with TeamLink. Repeat = already with us, used again. New + Repeat = Unique.' : 'Unique = one person once. Repeat = used for 2 or more requirements.'} icon="users" className="av4-an">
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

// ---------------------------------------------------------------------------
// REJECTIONS, IN ONE PLACE (founder 2026-12-09: "ey application ki entha mandhi reject ayyaru, ey candidate enni clients ki reject
// ayyaru. etc... mottham info raavali"). The server's widget (utils/atsHome.js rejectionsBox): by requirement - how many people were
// rejected on it and whose decision; by person - how many times and by how many different clients. Every number opens its rows.
// ---------------------------------------------------------------------------
import { useState } from 'react';
import { fmt } from './RoleBoard.jsx';
import './rejectionsBox.css';

// BY PERSON (founder 2026-12-09: "most rejected persons, count ani filter pedithey, count & vati details raavali" and "oka particular
// candidate ni select chesthey, athanu enni applications ki reject ayyaru"): rejected at least 2 / 3 / 5 / a number typed, a name filter
// over that list, and a search over everyone rejected (also people rejected once); each count opens the person's rejections.
const AT_LEAST = [2, 3, 5];
// "7 Dec 2026 · by Client" (founder 2026-12-10: the date and who rejected)
const dayText = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const Last = ({ l }) => (l ? <>{dayText(l.on)}{l.by && <div className="small-muted">by {l.by === 'Client' ? 'the client' : l.by === 'Candidate' ? 'the candidate' : l.by}</div>}</> : <span className="small-muted">—</span>);
function PeopleTab({ w, onDrill, n }) {
  const [min, setMin] = useState(2);
  const [typed, setTyped] = useState('');
  const [name, setName] = useState('');
  const term = name.trim().toLowerCase();
  const list = w.people.filter((p) => p.n >= min && (!term || String(p.name).toLowerCase().includes(term)));
  const pickTyped = (v) => { setTyped(v); const k = parseInt(v, 10); if (Number.isFinite(k) && k >= 2) setMin(Math.min(k, 999)); };
  return (
    <div>
      <div className="rjb-filters">
        <span className="small-muted">Rejected at least</span>
        {AT_LEAST.map((k) => <button key={k} type="button" className={`rjb-chip${min === k && !typed ? ' on' : ''}`} onClick={() => { setTyped(''); setMin(k); }}>{k} times</button>)}
        <input className="rjb-num" type="number" min="2" max="999" placeholder="or type" value={typed} onChange={(e) => pickTyped(e.target.value)} aria-label="Rejected at least this many times" />
        <span className="rjb-sep" />
        <input className="rjb-name" type="search" placeholder="Type a candidate's name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Candidate name" />
        <button type="button" className="btn btn-sm" disabled={!term} onClick={() => onDrill(`rejbox-find:${name.trim()}`)} title="Every rejection of everyone with this name, also people rejected only once">All their rejections →</button>
      </div>
      <div className="small-muted rjb-count">{fmt(list.length)} {list.length === 1 ? 'person' : 'people'} rejected at least {fmt(min)} times{term ? ` named "${name.trim()}"` : ''} · click a count for each rejection (requirement, client, step, reason, date)</div>
      <div className="rjb-scroll">
        {!list.length ? <div className="ah-empty">Nobody here. {term ? 'Use "All their rejections" to look among everyone rejected, also once.' : ''}</div> : (
          <table className="rjb-tbl">
            <thead><tr><th>Person</th><th className="num">Times rejected</th><th className="num">Different clients</th><th>Clients</th><th>Last rejected</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id}>
                <td><b>{p.name}</b></td>
                <td className="num">{n(p.n, p.drill, 'rjb-red')}</td>
                <td className="num">{fmt(p.clientCount)}</td>
                <td className="rjb-clients">{p.clients.join(', ')}{p.clientCount > p.clients.length ? ` +${p.clientCount - p.clients.length} more` : ''}</td>
                <td className="rjb-last"><Last l={p.last} /></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const SIDES = [['Client', 'Client'], ['TeamLink', 'TeamLink'], ['Candidate', 'Candidate'], ['Not recorded', 'Not recorded']];

export default function RejectionsBox({ w, onDrill }) {
  const [tab, setTab] = useState('req');
  const n = (v, drill, cls = '') => (v && drill
    ? <button type="button" className={`rjb-n ${cls}`} onClick={() => onDrill(drill)}>{fmt(v)}</button>
    : <span className={`rjb-n rjb-flat ${cls}`}>{fmt(v || 0)}</span>);
  return (
    <div className="panel ah-panel rjb">
      <div className="panel-head">
        <h3>{w.title}</h3>
        <span className="small-muted">{w.basis}</span>
      </div>
      {!w.total ? <div className="ah-empty">{w.zero}</div> : (
        <>
          <div className="rjb-sum">
            <div><span className="rjb-big">{n(w.total, w.totalDrill)}</span><span>rejections</span></div>
            <div><span className="rjb-big">{fmt(w.reqCount)}</span><span>requirements with a rejection</span></div>
            <div><span className="rjb-big">{fmt(w.peopleCount)}</span><span>people rejected</span></div>
            <div><span className="rjb-big rjb-red">{n(w.repeatCount, w.repeatDrill)}</span><span>rejected more than once</span></div>
          </div>
          <div className="rjb-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'req'} className={tab === 'req' ? 'on' : ''} onClick={() => setTab('req')}>By requirement</button>
            <button type="button" role="tab" aria-selected={tab === 'person'} className={tab === 'person' ? 'on' : ''} onClick={() => setTab('person')}>By person</button>
          </div>
          {tab === 'req' ? (
            <div className="rjb-scroll">
              <table className="rjb-tbl">
                <thead><tr><th>Requirement</th><th>Client</th><th className="num">People rejected</th>{SIDES.map(([k, l]) => <th key={k} className="num">{l === 'Not recorded' ? l : `By ${l.toLowerCase()}`}</th>)}<th>Last rejected</th></tr></thead>
                <tbody>{w.reqs.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.title}</b>{r.code && <div className="small-muted">{r.code}</div>}</td>
                    <td>{r.client}</td>
                    <td className="num">{n(r.n, r.drill, 'rjb-red')}</td>
                    {SIDES.map(([k]) => <td key={k} className="num">{r.sides[k] ? fmt(r.sides[k]) : <span className="small-muted">—</span>}</td>)}
                    <td className="rjb-last"><Last l={r.last} /></td>
                  </tr>
                ))}</tbody>
              </table>
              {w.reqCount > w.reqs.length && <div className="small-muted rjb-more">The {fmt(w.reqs.length)} requirements with the most rejections, of {fmt(w.reqCount)}.</div>}
            </div>
          ) : (
            <PeopleTab w={w} onDrill={onDrill} n={n} />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// REJECTIONS, IN ONE PLACE (founder 2026-12-09: "ey application ki entha mandhi reject ayyaru, ey candidate enni clients ki reject
// ayyaru. etc... mottham info raavali"). The server's widget (utils/atsHome.js rejectionsBox): by requirement - how many people were
// rejected on it and whose decision; by person - how many times and by how many different clients. Every number opens its rows.
// ---------------------------------------------------------------------------
import { useState } from 'react';
import { fmt } from './RoleBoard.jsx';
import './rejectionsBox.css';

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
            <button type="button" role="tab" aria-selected={tab === 'person'} className={tab === 'person' ? 'on' : ''} onClick={() => setTab('person')}>By person (rejected 2+ times)</button>
          </div>
          {tab === 'req' ? (
            <div className="rjb-scroll">
              <table className="rjb-tbl">
                <thead><tr><th>Requirement</th><th>Client</th><th className="num">People rejected</th>{SIDES.map(([k, l]) => <th key={k} className="num">{`By ${l === 'Not recorded' ? 'nobody recorded' : l.toLowerCase()}`}</th>)}</tr></thead>
                <tbody>{w.reqs.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.title}</b>{r.code && <div className="small-muted">{r.code}</div>}</td>
                    <td>{r.client}</td>
                    <td className="num">{n(r.n, r.drill, 'rjb-red')}</td>
                    {SIDES.map(([k]) => <td key={k} className="num">{r.sides[k] ? fmt(r.sides[k]) : <span className="small-muted">—</span>}</td>)}
                  </tr>
                ))}</tbody>
              </table>
              {w.reqCount > w.reqs.length && <div className="small-muted rjb-more">The {fmt(w.reqs.length)} requirements with the most rejections, of {fmt(w.reqCount)}.</div>}
            </div>
          ) : (
            <div className="rjb-scroll">
              {!w.people.length ? <div className="ah-empty">Nobody was rejected more than once.</div> : (
                <table className="rjb-tbl">
                  <thead><tr><th>Person</th><th className="num">Times rejected</th><th className="num">Different clients</th><th>Clients</th></tr></thead>
                  <tbody>{w.people.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b></td>
                      <td className="num">{n(p.n, p.drill, 'rjb-red')}</td>
                      <td className="num">{fmt(p.clientCount)}</td>
                      <td className="rjb-clients">{p.clients.join(', ')}{p.clientCount > p.clients.length ? ` +${p.clientCount - p.clients.length} more` : ''}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {w.repeatCount > w.people.length && <div className="small-muted rjb-more">The {fmt(w.people.length)} people rejected by the most clients, of {fmt(w.repeatCount)}. <button type="button" className="link-btn" onClick={() => onDrill(w.repeatDrill)}>See all →</button></div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

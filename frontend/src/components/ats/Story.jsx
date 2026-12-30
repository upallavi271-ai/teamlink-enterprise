import { Fragment, lazy, Suspense, useEffect, useState } from 'react';
import api from '../../api';
import useAtsLive from '../../utils/useAtsLive.js';
import { HLink } from '../search/historyOpen.jsx'; // a name opens its own record over this one
import './story.css';

// BEFORE, NOW, NEXT (founder 2026-12-11: "oka dani gurinchi open chesthe, ekkadi nunchi vachindhi, previous em jarigindhi, ippudu em jaruguthondhi,
// next enti, mottham akkade teliyali ... One Search, One Open, Everything Visible"): one look everywhere. On a dashboard list each row says it (the
// cells below); opening a candidate, a requirement or a client anywhere shows <Story/> first. The words are the server's (utils/onePlace.js).
const thisYear = String(new Date().getFullYear());
const day = (v) => {
  if (!v) return '';
  const s = String(v).slice(0, 10);
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(s.slice(0, 4) === thisYear ? {} : { year: 'numeric' }) });
};
const TONE = { joined: 'ok', selected: 'ok', will: 'ok', feedback: 'wait', client: 'wait', ivsoon: 'now', team: 'now', rejected: 'bad', left: 'bad', notint: 'bad', noshow: 'bad', hold: 'off' };
export const toneOfNow = (g) => TONE[g] || 'now';

export function TrackCell({ r }) {
  const s = r.sheet; // what the old sheet said (backend utils/sheetWords.js)
  if (!s && (!r.track || !r.track.length)) return <span className="cell-muted">—</span>;
  return (
    <ul className="st-track">
      {(r.track || []).map(([k, d]) => <li key={k}><span>{k}</span>{d ? <> <b>{day(d)}</b></> : null}</li>)}
      {s && s.status && <li className="st-said"><b>{s.status}</b></li>}
      {s && s.lines.map((t) => <li key={t} className="st-said"><span>{t}</span></li>)}
      {s && <li><span>{`(From the old sheets${s.day ? ` · ${day(s.day)}` : ''})`}</span></li>}
    </ul>
  );
}
export function NowCell({ r, children }) {
  return (
    <div className="st-now">
      <span className={`st-pill is-${toneOfNow(r.nowG)}`}>{r.now}{r.nowDay ? `: ${day(r.nowDay)}` : ''}</span>
      {children}
    </div>
  );
}
const ROLE = { BDE: 'Client manager (BDE)' };
export function NextCell({ r, children }) {
  const n = r.next;
  if (!n) return <div className="st-next">{children || <span className="cell-muted">Nothing more to do</span>}</div>;
  const who = n.name ? `${n.name} (${n.who})` : ROLE[n.who] || n.who;
  const due = r.dueKey === 'overdue' ? `${day(r.due)}, late` : r.dueKey === 'due_today' ? 'today' : r.dueKey === 'upcoming' && r.due ? day(r.due) : '';
  return (
    <div className="st-next">
      <b className={n.late || r.dueKey === 'overdue' ? 'is-late' : ''}>{n.text}</b>
      <div className="st-sub">{[who, due && `by ${due}`].filter(Boolean).join(' · ')}</div>
      {n.wait && <div className="st-sub">{`Waiting for ${n.wait}`}</div>}
      {n.also && <div className="st-sub">{`Also: ${n.also}`}</div>}
      {children}
    </div>
  );
}

// ---- one candidate / requirement / client -------------------------------------------------
const DoNext = lazy(() => import('./DoNext.jsx')); // the buttons of the next step, loaded when pressed
const EMPTY = { candidate: 'Not on any requirement yet.', requirement: 'No candidate on this requirement yet.', client: 'No candidate for this client yet.' };
// onRows(rows): the page around it may say the same recruiter as these rows (DashGlance.jsx)
// onData(d): the whole answer (people, pending ...) for the page around it; onWork(): something was done here
export default function Story({ kind, id, refresh = 0, onRows = null, onData = null, onWork = null, plain = false }) {
  const [d, setD] = useState(null);
  const [g, setG] = useState('');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(''); // the row whose buttons are open
  const [at, setAt] = useState(null); // where it stood: a step done there changes its place in the list, the row stays under the hand
  const [tick, setTick] = useState(0);
  const [every, setEvery] = useState(false); // more rows than the first answer carries
  const live = useAtsLive();
  useEffect(() => { setD(null); setG(''); setAll(false); setOpen(''); setEvery(false); }, [kind, id]);
  useEffect(() => {
    let on = true;
    if (!id) return undefined;
    api.get(`/ats/history/story/${kind}/${id}`, { params: { ...(g ? { g } : {}), ...(every ? { all: 1 } : {}) } }).then((r) => { if (on) { setD(r.data); if (onRows) onRows(r.data.rows || []); if (onData && !g) onData(r.data); } }).catch(() => { if (on) setD((x) => x || { gone: true }); });
    return () => { on = false; };
  }, [kind, id, g, refresh, tick, live, every]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="st small-muted">Loading what happened and what is next…</div>;
  if (d.gone) return null;
  const few = kind === 'candidate' ? 8 : 6;
  let rows = all ? d.rows : d.rows.slice(0, few);
  if (open && at && (rows[at.i] || {}).id !== open) {
    const now = d.rows.find((r) => r.id === open) || at.r;
    rows = rows.filter((r) => r.id !== open);
    rows.splice(Math.min(at.i, rows.length), 0, now);
  }
  const more = `Show all ${d.matched}`;
  const span = kind === 'client' ? 5 : 4;
  return (
    <section className="st" aria-label="What happened, now and next">
      {!plain && (d.from || []).length > 0 && <dl className="st-from">{d.from.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{/^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : v}</dd></div>)}</dl>}
      {d.groups.length > 0 && (kind !== 'candidate' || d.total > 1) && (
        <div className="st-groups" role="group" aria-label="Where they are now">
          <button type="button" className={g ? '' : 'is-on'} aria-pressed={!g} onClick={() => setG('')}><b>{d.total}</b> {kind === 'candidate' ? 'requirements' : 'candidates'}</button>
          {d.groups.map((x) => <button key={x.key} type="button" className={`is-${toneOfNow(x.key)}${g === x.key ? ' is-on' : ''}`} aria-pressed={g === x.key} onClick={() => { setG(g === x.key ? '' : x.key); setAll(false); }}><b>{x.n}</b> {x.label}</button>)}
        </div>
      )}
      {!d.total ? <div className="small-muted">{EMPTY[kind]}</div> : (
        <div className="st-wrap">
          <table className="st-tbl">
            <thead><tr>{kind !== 'candidate' && <th>Candidate</th>}{kind !== 'requirement' && <th>{kind === 'client' ? 'Requirement' : 'Client and requirement'}</th>}<th>What happened</th><th>Now</th><th>Next step</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <Fragment key={r.id}>
                <tr className={open === r.id ? 'is-open' : ''} data-app={r.id}>
                  {kind !== 'candidate' && <td><HLink to={`/ats/history/candidate/${r.candidateId}`}><b>{r.candidate}</b></HLink>{r.recruiter && <div className="st-sub">{r.recruiter}</div>}</td>}
                  {kind !== 'requirement' && (
                    <td>
                      {kind === 'candidate' && <b>{r.client || '—'}</b>}
                      <div className={kind === 'candidate' ? 'st-sub' : ''}><HLink to={`/requirements/${r.requirementId}?tab=history`}>{[r.requirement, r.reqCode].filter(Boolean).join(' · ')}</HLink></div>
                      {r.place && <div className="st-sub">{r.place}</div>}
                      {kind === 'candidate' && r.recruiter && <div className="st-sub">{`Recruiter: ${r.recruiter}`}</div>}
                    </td>
                  )}
                  <td><TrackCell r={r} /></td>
                  <td><NowCell r={r}>{(r.why || r.dropNote) && <div className="st-sub">{r.why || r.dropNote}</div>}</NowCell></td>
                  <td><NextCell r={r}><button type="button" className={`btn btn-sm st-do${open === r.id ? ' is-on' : r.next ? ' btn-primary' : ''}`} aria-expanded={open === r.id} onClick={() => { setOpen(open === r.id ? '' : r.id); setAt({ i, r }); }}>{open === r.id ? 'Close' : r.next ? 'Do this' : 'Actions'}</button></NextCell></td>
                </tr>
                {open === r.id && (
                  <tr className="st-work"><td colSpan={span}><Suspense fallback={<div className="small-muted">Loading…</div>}><DoNext row={r} onChanged={() => { setTick((n) => n + 1); if (onWork) onWork(); }} /></Suspense></td></tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.rows.length > few && <button type="button" className="btn btn-sm" onClick={() => { setAll(!all); if (!all && d.rows.length < d.matched) setEvery(true); }}>{all ? 'Show fewer' : more}</button>}
    </section>
  );
}

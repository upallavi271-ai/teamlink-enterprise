import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '../atskit/AtsKit.jsx';
import { PictureCounts } from './ats-v4/PicturePanels.jsx';
import ProfilesPanel from './ats-v4/ProfilesPanel.jsx';
import './recruiterHome.css';

// THE TEAM LEAD'S DASHBOARD, MADE SIMPLE (founder 2026-12-11, for the TL logins: "choodataniki chaala clumsy ga undi, naakey confusion ga undi, inka
// vaallaki asalu ardham kaadu"): the work to do, today's interviews, the profiles to check, the recruiters, the unique / repeated profiles. Their
// reports are in Reports & Team > Daily reports; everything else is behind "More details" (ats-v4/AtsV4.jsx).
const TOP = 8;
const IST = { timeZone: 'Asia/Kolkata' };
const n0 = (n) => Number(n || 0).toLocaleString('en-IN');
const timeOf = (v) => new Date(v).toLocaleTimeString('en-IN', { ...IST, hour: 'numeric', minute: '2-digit' });
const SAID = {
  overdue: 'Late work in my team', late: 'Late work in my team', 'my-review': 'Profiles waiting for my check', 'not-followed': 'Candidates not followed up yet',
};
const COLS = [['late', 'Late', 'now'], ['inProcess', 'In process', 'now'], ['interviews', 'Interviews', ''], ['joined', 'Joined', '']]; // '' = in the dates picked

// one line of work: how many, what, one button - the list opens, or (for what has no list) it unfolds here
const short = (s) => String(s || '').replace(/^You got a new requirement: /, '').replace(/\. Post it anywhere you want.*$/, '');
function Work({ n, label, onOpen, rows }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <li>
        <b className="rh-n">{n0(n)}</b>
        <span className="rh-who"><b>{label}</b></span>
        {onOpen ? <button type="button" className="btn btn-sm btn-primary" onClick={onOpen}>Open</button>
          : <button type="button" className="btn btn-sm btn-primary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button>}
      </li>
      {open && rows.map((r) => (
        <li key={r.id} className="rh-sub">
          <span className="rh-who"><span>{short(r.text)}</span>{(r.waitingOn || r.waited) && <small>{[r.waitingOn, r.waited].filter(Boolean).join(' · ')}</small>}</span>
          {r.to && <Link className="btn btn-sm" to={r.to}>Open</Link>}
        </li>
      ))}
      {open && n > rows.length && <li className="rh-sub"><span className="rh-who"><small>{n0(n - rows.length)} more: they show here as these are finished.</small></span></li>}
    </>
  );
}

export default function TlMain({ widgets, items, tls, onDrill, onCand, profiles }) {
  const [all, setAll] = useState(false);
  const [byPerson, setByPerson] = useState(false);
  const w = (id) => widgets.find((x) => x.id === id) || null;
  const review = w('review');
  const iv = w('iv-today');
  const chains = [['new-reqs', 'New requirements to post'], ['chain', 'Waiting on my team: approvals and follow-ups']].map(([id, label]) => [id, label, w(id)]).filter(([, , x]) => x && x.total > 0);
  const work = items.filter((x) => x.count > 0);
  const candOpen = (r, primary) => (onCand
    ? <button type="button" className={`btn btn-sm${primary ? ' btn-primary' : ''}`} onClick={() => onCand({ candidateId: r.candidateId, applicationId: r.id })}>Open</button>
    : <Link className={`btn btn-sm${primary ? ' btn-primary' : ''}`} to={`/candidates/${r.candidateId}`}>Open</Link>);
  const team = ((tls && tls.data && tls.data.rows) || []).flatMap((t) => t.recruiters || []).sort((x, y) => y.late - x.late || y.inProcess - x.inProcess);
  const word = (tls && tls.data && tls.data.word) || '';
  const cols = COLS.filter(([k]) => !(tls && tls.data && tls.data.periodAll && k === 'joined'));
  const card = (key) => (profiles && profiles.total[key]) || { v: 0 };
  return (
    <>
      <div className="rh-cols">
        <div className="rh-side">
          <Panel title="Work to do now" icon="check" iconTone="red" flush>
            {!work.length && !chains.length && <div className="ak-empty">No work is waiting. You are on time.</div>}
            <ul className="rh-list">
              {work.map((x) => <Work key={x.key} n={x.count} label={SAID[x.key] || x.label} onOpen={x.action && x.action.onClick} rows={[]} />)}
              {chains.map(([id, label, x]) => <Work key={id} n={x.total} label={label} rows={x.rows} />)}
            </ul>
          </Panel>
          <Panel title={review && review.total ? `Profiles to check (${n0(review.total)})` : 'Profiles to check'} icon="user" flush action={review && review.total > review.rows.length ? { label: `See all ${n0(review.total)}`, onClick: () => onDrill(review.drill) } : null}>
            {!review || !review.rows.length ? <div className="ak-empty">Nothing is waiting for your check.</div> : (
              <ul className="rh-list">
                {review.rows.map((r) => <li key={r.id}><span className="rh-who"><b>{r.candidate}</b><small>{[r.client, r.requirement].filter(Boolean).join(' · ')}</small></span>{candOpen(r, true)}</li>)}
              </ul>
            )}
          </Panel>
        </div>
        <div className="rh-side">
          <Panel title={iv && iv.total ? `Interviews today (${n0(iv.total)})` : 'Interviews today'} icon="calendar" flush action={iv && iv.total > iv.rows.length ? { label: `See all ${n0(iv.total)}`, onClick: () => onDrill(iv.drill) } : null}>
            {iv && iv.counts && <div className="rh-iv"><PictureCounts g={{ cards: iv.counts }} onDrill={onDrill} /></div>}
            {!iv || !iv.rows.length ? <div className="ak-empty">No interviews today</div> : (
              <ul className="rh-list">
                {iv.rows.map((r) => <li key={r.id}><span className="rh-time">{r.at ? timeOf(r.at) : ''}</span><span className="rh-who"><b>{r.candidate}</b><small>{[r.client, r.requirement].filter(Boolean).join(' · ')}</small></span>{candOpen(r)}</li>)}
              </ul>
            )}
          </Panel>
          <Panel title="My recruiters" icon="team" flush>
            {!tls || tls.loading ? <div className="ak-empty">Loading the team…</div> : tls.error ? <div className="notice red av4-pad">{tls.error}</div> : !team.length ? <div className="ak-empty">No recruiters under you yet.</div> : (
              <div className="av4-scroll">
                <table className="ak-table av4-tbl rh-team">
                  <thead><tr><th>Recruiter</th>{cols.map(([k, l, basis]) => <th key={k} className="num">{l}<small>{basis || word}</small></th>)}</tr></thead>
                  <tbody>
                    {(all ? team : team.slice(0, TOP)).map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        {cols.map(([k]) => <td key={k} className="num">{r[k] ? <button type="button" className={`av4-n${k === 'late' ? ' is-red' : ''}`} onClick={() => onDrill(r.drills[k])}>{n0(r[k])}</button> : <span className="av4-zero">0</span>}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="rh-foot">{team.length > TOP && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${team.length}`}</button>}</div>
          </Panel>
        </div>
      </div>
      {profiles && !byPerson && (
        <div className="rh-block">
          <Panel title={`My team's profiles ${profiles.word}`} sub="Unique: one client only. Same client again: sent again to the same client. Multiple clients: with more than one client." icon="users" action={{ label: 'Recruiter wise', onClick: () => setByPerson(true) }}>
            <PictureCounts
              g={{ cards: [['unique', 'Unique profiles', 'green'], ['again', 'Same client again', 'yellow'], ['repeat', 'Multiple clients', 'yellow'], ['sel', 'Selected', 'green'], ['rej', 'Rejected', 'red']].map(([k, label, tone]) => ({ key: k, label, tone, value: card(k).v, drill: card(k).drill })) }}
              onDrill={onDrill}
            />
          </Panel>
        </div>
      )}
      {profiles && byPerson && (
        <div className="rh-block">
          <ProfilesPanel w={profiles} onDrill={onDrill} />
          <div className="rh-more"><button type="button" className="link-btn" onClick={() => setByPerson(false)}>Hide recruiter wise</button></div>
        </div>
      )}
    </>
  );
}

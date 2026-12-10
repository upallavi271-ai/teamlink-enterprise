import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { atsRoleOf } from '../../nav';
import './glancePeople.css';

// EVERY CANDIDATE OF A CLIENT / A REQUIREMENT (founder 2026-12-10: "clients & req select chesthey, ahh req related candidates andharu
// raavali - reject ayina, process lo vunna, select lo vunna, join ayina", and "neat ga, clear ga, chudaganey ardham ayyelaga vundali").
// One row of counts that add up to the total; press one to see those people; one clean table. GET /api/ats/history/people.
//   compact   a narrow panel (the Requirements page): names only, no table
const SHOW = 50;
const day = (v) => { if (!v) return ''; const d = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? new Date(`${v}T00:00:00`) : new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };

// "Rejected by Client · 05 Dec 2026 · entered by Sailaja", the reason under it
export function RejectedLine({ r }) {
  if (!r) return null;
  const who = r.side ? `by ${r.side}` : 'side not recorded';
  return (
    <div className="gp-rej">
      <b>Rejected {who}</b>{r.on ? ` · ${day(r.on)}` : ''}
      <div className="gp-sub">
        {[r.by ? `entered by ${r.by}` : (r.sheet ? 'from the imported sheet' : ''), r.reason].filter(Boolean).join(' · ')}
      </div>
    </div>
  );
}
function What({ x }) {
  if (x.group === 'rejected') return x.rejected ? <RejectedLine r={x.rejected} /> : <span className="gp-rej"><b>Rejected</b></span>;
  if (x.group === 'joined') return <><b className="gp-green">Joined</b>{x.joinedOn ? ` · ${day(x.joinedOn)}` : ''}</>;
  if (x.group === 'left') return <><b className="gp-rej">Dropped / left</b>{x.joinedOn ? <div className="gp-sub">joining day {day(x.joinedOn)}</div> : null}</>;
  if (x.group === 'selected') return <><b className="gp-green">{x.step}</b>{x.joiningOn ? <div className="gp-sub">joining {day(x.joiningOn)}</div> : null}</>;
  return x.step;
}

export default function GlancePeople({ clientId = '', requirementId = '', compact = false, showRequirement = !requirementId }) {
  const own = atsRoleOf((useAuth() || {}).user) === 'RECRUITER'; // their own login: no Recruiter column
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    setD(null); setErr(''); setPick(''); setAll(false);
    const params = { ...(clientId ? { clientId } : {}), ...(requirementId ? { requirementId } : {}) };
    api.get('/ats/history/people', { params }).then((r) => { if (live) setD(r.data); }).catch((e) => { if (live) setErr(e.response?.data?.error || 'The candidates could not be loaded.'); });
    return () => { live = false; };
  }, [clientId, requirementId]);
  if (err) return <div className="small-muted">{err}</div>;
  if (!d) return <div className="small-muted">Loading the candidates…</div>;
  const list = pick ? d.rows.filter((x) => x.group === pick) : d.rows;
  const shown = all ? list : list.slice(0, compact ? 15 : SHOW);
  const word = pick ? d.groups.find((g) => g.key === pick).label : 'All candidates';
  return (
    <div className={`gp${compact ? ' gp-compact' : ''}`}>
      <div className="gp-counts" role="group" aria-label="Candidates by step">
        <button type="button" className={`gp-c${pick ? '' : ' on'}`} onClick={() => { setPick(''); setAll(false); }}><b>{d.total}</b><span>All candidates</span></button>
        {d.groups.map((g) => (
          <button key={g.key} type="button" className={`gp-c gp-${g.key}${pick === g.key ? ' on' : ''}`} disabled={!g.count} onClick={() => { setPick(pick === g.key ? '' : g.key); setAll(false); }}><b>{g.count}</b><span>{g.label}</span></button>
        ))}
      </div>
      {!list.length ? <div className="small-muted">No candidate yet.</div> : (
        <>
          {!compact && <div className="gp-title">{word} ({list.length})</div>}
          {compact ? (
            <ul className="gp-list">
              {shown.map((x) => <li key={x.id}><Link to={`/candidates/${x.candidateId}`}>{x.name}</Link><span className="gp-what"><What x={x} /></span></li>)}
            </ul>
          ) : (
            <div className="tbl-wrap gp-tbl">
              <table>
                <thead><tr><th>Candidate</th>{showRequirement && <th>Requirement</th>}<th>Status</th><th>Interview</th>{!own && <th>Recruiter</th>}</tr></thead>
                <tbody>
                  {shown.map((x) => (
                    <tr key={x.id}>
                      <td><Link to={`/candidates/${x.candidateId}`}><b>{x.name}</b></Link></td>
                      {showRequirement && <td>{x.requirement}{x.reqCode ? <div className="gp-sub">{x.reqCode}</div> : null}</td>}
                      <td><What x={x} /></td>
                      <td>{x.interviewAt ? day(x.interviewAt) : '—'}</td>
                      {!own && <td>{x.recruiter || '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.length > shown.length && <button type="button" className="btn btn-sm" onClick={() => setAll(true)}>Show all {list.length}</button>}
        </>
      )}
    </div>
  );
}

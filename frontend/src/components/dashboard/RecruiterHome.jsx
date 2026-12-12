import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { Panel } from '../atskit/AtsKit.jsx';
import { PictureCounts } from './ats-v4/PicturePanels.jsx';
import './recruiterHome.css';

// THE RECRUITER'S DASHBOARD, MADE SIMPLE (founder 2026-12-11: "choodataniki chaala clumsy ga undi, naake confusion ga undi, inka vaallaki asalu
// ardham kaadu"). The same work used to be listed four times (missed items, carried over, needs attention, my tasks); it is one list now:
// what to do, for whom, how late, one Open button. Everything else is behind "More details" (ats-v4/AtsV4.jsx).
const TOP = 6;
const IST = { timeZone: 'Asia/Kolkata' };
const today = () => new Date().toLocaleDateString('en-CA', IST);
const daysFrom = (due) => (due ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(String(due).slice(0, 10))) / 86400000)) : 0);
const timeOf = (v) => new Date(v).toLocaleTimeString('en-IN', { ...IST, hour: 'numeric', minute: '2-digit' });
const plain = (s) => String(s || '').replace(/\s*\(was: .*\)\s*$/, '');
// the words of a task, said plainly: "Review the hold - Other - reason" -> On hold, ask again + the reason
function said(action) {
  const a = plain(action);
  const hold = /^Review the hold\s*(?:[—-]\s*(.*))?$/i.exec(a) || /^Hold review\s*(.*)$/i.exec(a);
  if (!hold) return { what: a || 'Next step', why: '' };
  return { what: 'On hold: ask if ready now', why: String(hold[1] || '').replace(/^Other\s*[—-]\s*/i, '').replace(/^[—-]\s*/, '') };
}
const WHAT = { check: 'Check this profile', feedback: 'Interview done: enter the feedback', call: 'Call today' };

// one line for one candidate (or one to-do), the most late first
export function todoRows(missed, widgets) {
  const by = new Map();
  ((missed && missed.groups) || []).forEach((g) => g.items.forEach((i) => {
    const key = i.applicationId || i.key;
    if (by.has(key)) return;
    by.set(key, {
      key, ...(i.who ? { name: i.who, ...(WHAT[g.kind] ? { what: WHAT[g.kind], why: '' } : said(i.what)) } : { name: i.title, what: i.sub || '', why: '' }),
      job: i.job, client: i.client, candidateId: i.candidateId, applicationId: i.applicationId, link: i.link, late: i.daysLate || 0,
    });
  }));
  const w = (id) => (((widgets || []).find((x) => x.id === id) || {}).rows || []);
  [...w('tasks').map((r) => [r, r.kind === 'call' ? { what: plain(r.action) || WHAT.call, why: '' } : said(r.action)]), ...w('feedback').map((r) => [r, { what: WHAT.feedback, why: '' }])].forEach(([r, o]) => {
    const have = by.get(r.id);
    if (have) { if (!have.why && o.why) have.why = o.why; return; } // the reason of a hold is only in the task
    by.set(r.id, { key: r.id, name: r.candidate, ...o, job: r.requirement, client: r.client, candidateId: r.candidateId, applicationId: r.id, late: daysFrom(r.due) });
  });
  return [...by.values()].sort((x, y) => y.late - x.late);
}

export default function RecruiterMain({ widgets, notes, params, reload, onDrill, onCand, jobs, profiles }) {
  const asUser = (params && params.asUser) || '';
  const [missed, setMissed] = useState(null); // null = loading
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    api.get('/pending-work/my-missed', { params: asUser ? { asUser } : {} }).then((r) => { if (live) setMissed(r.data || {}); }).catch(() => { if (live) setMissed({}); });
    return () => { live = false; };
  }, [asUser, reload]);
  const rows = missed ? todoRows(missed, widgets) : [];
  const tasks = (widgets || []).find((w) => w.id === 'tasks');
  const iv = (widgets || []).find((w) => w.id === 'iv-today');
  const card = (p, key) => (p && p.total[key] ? p.total[key] : { v: 0 });
  return (
    <>
      <div className="rh-cols">
        <div id="missed-items">
          <Panel title={rows.length ? `Work to do now (${rows.length})` : 'Work to do now'} icon="check" iconTone="red" flush>
            {!missed && <div className="ak-empty">Loading…</div>}
            {missed && !rows.length && <div className="ak-empty">No work is waiting. You are on time.</div>}
            <ul className="rh-list">
              {(all ? rows : rows.slice(0, TOP)).map((r) => (
                <li key={r.key}>
                  <span className="rh-who">
                    <b>{r.name}</b>
                    <span>{r.what}{r.why ? <i> · {r.why}</i> : null}</span>
                    {(r.job || r.client) && <small>{[r.client, r.job].filter(Boolean).join(' · ')}</small>}
                  </span>
                  <span className={`rh-late${r.late ? '' : ' is-today'}`}>{r.late ? `${r.late} ${r.late === 1 ? 'day' : 'days'} late` : 'Today'}</span>
                  {r.candidateId && onCand
                    ? <button type="button" className="btn btn-sm btn-primary" onClick={() => onCand({ candidateId: r.candidateId, applicationId: r.applicationId })}>Open</button>
                    : <Link className="btn btn-sm btn-primary" to={r.candidateId ? `/candidates/${r.candidateId}` : (r.link || '/ats/team?view=followups')}>Open</Link>}
                </li>
              ))}
            </ul>
            <div className="rh-foot">
              {rows.length > TOP && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
              {notes.map((x) => <button key={x.key} type="button" className="link-btn" onClick={x.action && x.action.onClick}>{x.label}: {x.count}</button>)}
              {tasks && tasks.more > rows.length && tasks.drill && <button type="button" className="link-btn" onClick={() => onDrill(tasks.drill)}>All my tasks, later ones too: {tasks.more}</button>}
            </div>
          </Panel>
        </div>
        <div className="rh-side">
          <Panel title={iv && iv.total ? `Interviews today (${iv.total})` : 'Interviews today'} icon="calendar" flush>
            {iv && iv.counts && <div className="rh-iv"><PictureCounts g={{ cards: iv.counts }} onDrill={onDrill} /></div>}
            {!iv || !iv.rows.length ? <div className="ak-empty">No interviews today</div> : (
              <ul className="rh-list">
                {iv.rows.map((r) => (
                  <li key={r.id}>
                    <span className="rh-time">{r.at ? timeOf(r.at) : ''}</span>
                    <span className="rh-who"><b>{r.candidate}</b><small>{[r.client, r.requirement].filter(Boolean).join(' · ')}</small></span>
                    {onCand ? <button type="button" className="btn btn-sm" onClick={() => onCand({ candidateId: r.candidateId, applicationId: r.id })}>Open</button> : <Link className="btn btn-sm" to={`/candidates/${r.candidateId}`}>Open</Link>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {jobs && (
            <Panel title="My requirements" icon="briefcase" flush action={jobs.drill && jobs.total > jobs.rows.length ? { label: `See all ${jobs.total}`, onClick: () => onDrill(jobs.drill) } : null}>
              {!jobs.rows.length ? <div className="ak-empty">{jobs.zero}</div> : (
                <ul className="rh-list">
                  {jobs.rows.map((r) => (
                    <li key={r.id}>
                      <span className="rh-who"><b>{r.title}</b>{r.client && <small>{r.client}</small>}</span>
                      {['Urgent', 'High'].includes(r.priority) && <span className="rh-late">{r.priority}</span>}
                      {r.inProcess ? <button type="button" className="link-btn rh-in" onClick={() => onDrill(r.drill)}>{r.inProcess} in process</button> : <span className="rh-in">Nobody yet</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      </div>
      {profiles && (
        <div className="rh-block">
          <Panel title={`My profiles ${profiles.word}`} sub="Unique: one client only. Same client again: sent again to the same client. Multiple clients: with more than one client." icon="users">
            <PictureCounts
              g={{ cards: [['unique', 'Unique profiles', 'green'], ['again', 'Same client again', 'yellow'], ['repeat', 'Multiple clients', 'yellow'], ['sel', 'Selected', 'green'], ['rej', 'Rejected', 'red']].map(([k, label, tone]) => ({ key: k, label, tone, value: card(profiles, k).v, drill: card(profiles, k).drill })) }}
              onDrill={onDrill}
            />
          </Panel>
        </div>
      )}
    </>
  );
}

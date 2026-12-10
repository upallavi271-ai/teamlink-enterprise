import { useEffect, useState } from 'react';
import api from '../../../api';
import { Panel } from '../../atskit/AtsKit.jsx';
import './historyFeed.css';

// COMPLETE HISTORY (founder 2026-12-10: "clear ga, normal ga dashboard lo complete history kanipinchali"): everything that happened, newest
// first, a day at a time - whose profile, which client and requirement, what happened, who did it. Follows the dashboard's dates and
// filters. GET /api/dashboard/ats/home/history (utils/atsFeed.js).
const URL = '/dashboard/ats/home/history';
const STEP = 20;
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const dayKey = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayWord = (v) => new Date(v).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const timeWord = (v) => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const WORD = { added: 'Added', sent: 'Sent to client', interview: 'Interview', selected: 'Selected', joined: 'Joined', rejected: 'Rejected', hold: 'On hold' };

export default function HistoryFeed({ params, reload, onCand }) {
  const [kind, setKind] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(STEP);
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const pk = JSON.stringify(params || {});
  useEffect(() => { const t = setTimeout(() => { setSearch(typed.trim()); setShow(STEP); }, 350); return () => clearTimeout(t); }, [typed]);
  useEffect(() => { setShow(STEP); }, [pk]);
  useEffect(() => {
    let live = true;
    setErr('');
    api.get(URL, { params: { ...params, kind: kind || undefined, search: search || undefined, show } })
      .then((r) => { if (live) setD(r.data); })
      .catch((e) => { if (live) setErr((e.response && e.response.data && e.response.data.error) || 'The history could not be loaded.'); });
    return () => { live = false; };
  }, [pk, kind, search, show, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k) => { setKind(k === kind ? '' : k); setShow(STEP); };
  let last = '';
  return (
    <Panel
      title="Complete history"
      sub={d ? `${fmt(d.all)} entries ${d.word || ''}, by the day they were entered, newest first` : null}
      icon="clock"
      className="av4-an hf"
      extra={<input className="input hf-find" type="search" placeholder="Candidate, client, requirement or person" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Find in the history" />}
    >
      {err && <div className="notice red">{err}</div>}
      {!d && !err && <div className="av4-note">Loading…</div>}
      {d && (
        <>
          <div className="hf-kinds" role="group" aria-label="What happened">
            <button type="button" className={kind ? '' : 'is-on'} onClick={() => { setKind(''); setShow(STEP); }}>{`All (${fmt(d.all)})`}</button>
            {d.kinds.map((k) => <button key={k.key} type="button" className={kind === k.key ? 'is-on' : ''} onClick={() => pick(k.key)}>{`${k.label} (${fmt(k.count)})`}</button>)}
          </div>
          {!d.rows.length && <div className="av4-note">{search ? 'Nothing found.' : `Nothing recorded ${d.word || ''}.`}</div>}
          {d.rows.length > 0 && (
            <div className="hf-scroll">
              <table className="hf-tbl">
                <thead><tr><th>Time</th><th>What happened</th><th>Candidate</th><th>Client</th><th>Requirement</th><th>Who did it</th></tr></thead>
                <tbody>
                  {d.rows.flatMap((r) => {
                    const k = dayKey(r.at);
                    const head = k !== last ? [<tr key={`d${k}`} className="hf-day"><td colSpan={6}>{dayWord(r.at)}</td></tr>] : [];
                    last = k;
                    return [...head, (
                      <tr key={r.id}>
                        <td className="hf-time">{timeWord(r.at)}</td>
                        <td><span className={`hf-k is-${r.kind}`}>{['req', 'moved', 'client'].includes(r.kind) ? r.text : WORD[r.kind]}</span>{!['req', 'added', 'moved', 'client'].includes(r.kind) ? <div className="hf-sub">{r.text}</div> : null}{r.joiningDay ? <div className="hf-sub">{`Joining day ${dayWord(`${r.joiningDay}T12:00:00+05:30`)}`}</div> : null}{r.side || r.why ? <div className="hf-sub">{[r.side ? `by ${r.side}` : '', r.why].filter(Boolean).join(' · ')}</div> : null}</td>
                        <td>{r.candidateId ? <button type="button" className="link-btn hf-name" onClick={() => onCand && onCand({ candidateId: r.candidateId, applicationId: r.appId })}>{r.candidate}</button> : '—'}</td>
                        <td>{r.client || '—'}</td>
                        <td>{r.requirement || '—'}{r.reqCode ? <div className="hf-sub">{r.reqCode}</div> : null}</td>
                        <td>{r.by || <span className="hf-sub">Not recorded</span>}</td>
                      </tr>
                    )];
                  })}
                </tbody>
              </table>
            </div>
          )}
          {d.rows.length < d.total && d.rows.length < 1000 && <button type="button" className="btn btn-sm hf-more" onClick={() => setShow((n) => n + 40)}>{`Show more (${fmt(d.total - d.rows.length)} left)`}</button>}
          {d.sheetRows > 0 && <div className="av4-note">{`${fmt(d.sheetRows)} entries brought in together from the old sheets are not listed here: their real day is not known. They are in each candidate's own history.`}</div>}
        </>
      )}
    </Panel>
  );
}

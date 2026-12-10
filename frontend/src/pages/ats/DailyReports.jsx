import { useEffect, useState } from 'react';
import api from '../../api';
import DayReport, { CopyBtn, URL, bdeText, istToday, plus, teamText, tick, typedCount } from '../../components/dashboard/DayReport.jsx';

// DAILY REPORTS (founder 2026-12-10: "ippudu ee reports anni super admin ki, developer login ki kanipinchali"): every team lead's report of a day and
// the BDE team's, on one page - Reports & Team > Daily reports. Super Admin logins only (the server checks). Each report is the lead's own card,
// read only (components/dashboard/DayReport.jsx with asUser).
const COLS = [['interested', 'Interested'], ['shared', 'Profiles shared'], ['ivDone', 'Interviews done'], ['ivTom', 'Interviews tomorrow'], ['selected', 'Selected'], ['joined', 'Joining'],
  ['onRoll', 'On roll'], ['visiting', 'Visiting'], ['month', 'Joinings this month']];
const count = (d, k) => (k === 'month' ? d.month.length : (d.items[k] || []).length + typedCount(d.typed.lines[k]));

export default function DailyReports() {
  const [day, setDay] = useState(istToday);
  const [teams, setTeams] = useState(null);
  const [got, setGot] = useState({}); // team key -> its report of the day | { error }
  const [on, setOn] = useState(''); // '' = all teams | a team's key
  const [tile, setTile] = useState('');
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const today = istToday();
  useEffect(() => {
    let alive = true;
    api.get(URL, { params: { part: 'teams' } }).then((r) => { if (alive) { setTeams(r.data.list || []); setError(''); } })
      .catch((e) => { if (alive) setError((e.response && e.response.data && e.response.data.error) || 'The daily reports could not be loaded.'); });
    return () => { alive = false; };
  }, [n]);
  useEffect(() => {
    if (!teams) return undefined;
    let alive = true;
    setGot({});
    teams.filter((t) => t.userId).forEach((t) => {
      const params = t.kind === 'bde' ? { asUser: t.userId, from: day, to: day } : { asUser: t.userId, from: day, to: day, ...(t.team ? { team: t.team } : {}) };
      api.get(URL, { params }).then((r) => { if (alive) setGot((g) => ({ ...g, [t.key]: r.data && r.data.kind ? r.data : { error: 'No report' } })); })
        .catch((e) => { if (alive) setGot((g) => ({ ...g, [t.key]: { error: (e.response && e.response.data && e.response.data.error) || 'Could not be loaded' } })); });
    });
    return () => { alive = false; };
  }, [teams, day]);

  const open = (key, k = '') => { setTile(k); setOn(key); };
  const desks = (teams || []).filter((t) => t.kind === 'team');
  const bde = (teams || []).find((t) => t.kind === 'bde' && t.userId);
  const sel = (teams || []).find((t) => t.key === on);
  const ok = (t) => !!got[t.key] && !got[t.key].error;
  const all = () => (teams || []).filter(ok).map((t) => (t.kind === 'bde' ? bdeText(got[t.key], got[t.key].team) : teamText(got[t.key], got[t.key].typed))).join('\n\n──────────\n\n');
  const ready = !!teams && teams.filter((t) => t.userId).every((t) => got[t.key]);
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Daily reports</h1>
          <div className="page-sub">Every team&apos;s report of the day, as its team lead sends it.</div>
        </div>
        <div className="dr-bar">
          <button type="button" className="btn btn-sm" onClick={() => setDay(plus(day, -1))} aria-label="The day before">‹</button>
          <input type="date" value={day} max={today} onChange={(e) => e.target.value && e.target.value <= today && setDay(e.target.value)} aria-label="Day" />
          <button type="button" className="btn btn-sm" onClick={() => setDay(plus(day, 1))} disabled={day >= today} aria-label="The next day">›</button>
          {day !== today && <button type="button" className="btn btn-sm" onClick={() => setDay(today)}>Today</button>}
          {ready && <CopyBtn label="Copy all reports" make={all} />}
          <button type="button" className="link-btn" onClick={() => setN(n + 1)}>Refresh</button>
        </div>
      </div>
      {error && <div className="notice red">{error}</div>}
      {!teams && !error && <div className="small-muted">Loading the reports…</div>}
      {teams && (
        <div className="dr-bar dr-teams">
          {[{ key: '', label: 'All teams' }, ...teams].map((t) => (
            <button key={t.key} type="button" className={`btn btn-sm${on === t.key ? ' btn-primary' : ''}`} aria-pressed={on === t.key} onClick={() => open(t.key)}>{t.label}</button>
          ))}
        </div>
      )}
      {teams && !sel && (
        <section className="dr">
          <div className="dr-head"><h3>Recruiting teams</h3><span className="dr-soft">Click a number or a team to open its report.</span></div>
          <div className="dr-scroll">
            <table className="dr-t">
              <thead><tr><th>Team</th><th>Team lead</th>{COLS.map(([k, l]) => <th key={k} className="dr-num">{l}</th>)}<th>Filled by the team lead</th></tr></thead>
              <tbody>
                {desks.map((t) => {
                  const d = got[t.key];
                  return (
                    <tr key={t.key}>
                      <td className="dr-nw"><button type="button" className="dr-cell dr-left" onClick={() => open(t.key)}>{t.label}</button></td>
                      <td className="dr-nw">{t.lead || <span className="dr-soft">No team lead now</span>}</td>
                      {ok(t) ? COLS.map(([k]) => {
                        const v = count(d, k);
                        return v ? <td key={k} className="dr-num"><button type="button" className="dr-cell" onClick={() => open(t.key, k)}>{v}</button></td> : <td key={k} className="dr-num dr-zero">–</td>;
                      }) : <td colSpan={COLS.length} className="dr-soft">{!t.userId ? '' : d ? d.error : 'Loading…'}</td>}
                      <td className="dr-nw">{ok(t) && (d.typed.at ? <span className="dr-ok">Yes, {tick(d.typed.at)}</span> : <span className="dr-soft">Not yet</span>)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>Total</td>{COLS.map(([k]) => <td key={k} className="dr-num">{desks.filter(ok).reduce((s, t) => s + count(got[t.key], k), 0)}</td>)}<td /></tr></tfoot>
            </table>
          </div>
        </section>
      )}
      {teams && !sel && bde && <DayReport key={`bde-${day}-${n}`} asUser={bde.userId} day={day} />}
      {sel && !sel.userId && <div className="small-muted">{sel.label} has no team lead now, so there is no report.</div>}
      {sel && sel.userId && <DayReport key={`${sel.key}-${day}-${n}-${tile}`} asUser={sel.userId} day={day} team={sel.team || ''} tile={tile} />}
    </div>
  );
}

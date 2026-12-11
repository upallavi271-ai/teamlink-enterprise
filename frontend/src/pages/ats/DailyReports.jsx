import { useEffect, useRef, useState } from 'react';
import api from '../../api';
import { BdeDay, CopyBtn, URL, bdeText, fail, istToday, presets, teamText } from '../../components/dashboard/DayReport.jsx';
import { BdeSheets, TeamFull, TeamSheet } from '../../components/dashboard/ReportSheet.jsx';

// DAILY REPORTS (founder 2026-12-10: "ippudu ee reports anni super admin ki, developer login ki kanipinchali", and then "same format lo, clumsy ga
// undakudadu"): every team's report as it is sent to sir, on one page - Reports & Team > Daily reports. Super Admin logins see every team, a
// team lead their own (founder 2026-12-11; the server decides).
// One set of dates for the whole page; a team's button opens everything of that team.
export default function DailyReports() {
  const [range, setRange] = useState(() => ({ from: istToday(), to: istToday() }));
  const [teams, setTeams] = useState(null);
  const [got, setGot] = useState({}); // team key -> its report | { error }
  const [gs, setGs] = useState(null); // the Green Start responses of the same days
  const [on, setOn] = useState(''); // '' = all teams | a team's key
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const shown = useRef(''); // the days on the page: a refresh of the same days keeps them up while it loads
  const today = istToday();
  useEffect(() => {
    let alive = true;
    api.get(URL, { params: { part: 'teams' } }).then((r) => { if (alive) { setTeams(r.data.list || []); setError(''); } })
      .catch((e) => { if (alive) setError(fail(e, 'The daily reports could not be loaded.')); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!teams) return undefined;
    let alive = true;
    const days = `${range.from}|${range.to}`;
    if (shown.current !== days) { shown.current = days; setGot({}); setGs(null); }
    teams.filter((t) => t.userId || t.own).forEach((t) => {
      api.get(URL, { params: { ...(t.own ? {} : { asUser: t.userId }), ...range, ...(t.team ? { team: t.team } : {}) } }).then((r) => { if (alive) setGot((g) => ({ ...g, [t.key]: r.data && r.data.kind ? r.data : { error: 'No report' } })); })
        .catch((e) => { if (alive) setGot((g) => ({ ...g, [t.key]: { error: fail(e, 'Could not be loaded') } })); });
    });
    api.get('/dashboard/ats/home/green-start', { params: range }).then((r) => { if (alive) setGs(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [teams, range, n]);

  const list = teams || [];
  const sel = list.length === 1 ? list[0] : list.find((t) => t.key === on); // one team only: straight to it
  const ok = (t) => !!got[t.key] && !got[t.key].error;
  const ready = !!teams && list.filter((t) => t.userId || t.own).every((t) => got[t.key]);
  const all = () => list.filter(ok).map((t) => (t.kind === 'bde' ? bdeText(got[t.key], got[t.key].team) : teamText(got[t.key], got[t.key].typed))).join('\n\n──────────\n\n');
  const open = (key) => { setOn(key); window.scrollTo({ top: 0 }); };
  const missing = (t) => <div key={t.key} className="rp rp-empty">{t.label}: {!t.userId && !t.own ? 'no team lead now, so there is no report' : got[t.key] ? got[t.key].error : 'loading…'}</div>;
  return (
    <div>
      <div className="page-head">
        <div><h1>Daily reports</h1></div>
        <div className="dr-bar">
          {presets(today).map(([l, f, t]) => <button key={l} type="button" className={`btn btn-sm${range.from === f && range.to === t ? ' btn-primary' : ''}`} aria-pressed={range.from === f && range.to === t} onClick={() => setRange({ from: f, to: t })}>{l}</button>)}
          <label className="dr-soft">From <input type="date" value={range.from} max={today} onChange={(e) => { const v = e.target.value; if (v && v <= today) setRange({ from: v, to: v > range.to ? v : range.to }); }} /></label>
          <label className="dr-soft">To <input type="date" value={range.to} min={range.from} max={today} onChange={(e) => { const v = e.target.value; if (v && v >= range.from && v <= today) setRange({ ...range, to: v }); }} /></label>
        </div>
      </div>
      {error && <div className="notice red">{error}</div>}
      {!teams && !error && <div className="small-muted">Loading the reports…</div>}
      {teams && (
        <div className="dr-bar dr-teams">
          {(list.length > 1 ? [{ key: '', label: 'All teams' }, ...list] : list).map((t) => (
            <button key={t.key} type="button" className={`btn btn-sm${(sel ? sel.key : '') === t.key ? ' btn-primary' : ''}`} aria-pressed={(sel ? sel.key : '') === t.key} onClick={() => open(t.key)}>{t.label}</button>
          ))}
          <span className="rp-right">
            {ready && <CopyBtn label={list.length > 1 ? 'Copy all reports' : 'Copy report'} make={all} />}
            <button type="button" className="link-btn" onClick={() => setN(n + 1)}>Refresh</button>
          </span>
        </div>
      )}
      {teams && !sel && [['Recruiting teams', list.filter((t) => t.kind !== 'bde')], ['BDE team', list.filter((t) => t.kind === 'bde')]].filter(([, l]) => l.length).map(([title, l]) => (
        <div key={title}>
          <h2 className="rp-h">{title}</h2>
          <div className="rp-grid">
            {l.map((t) => (!ok(t) ? missing(t) : t.kind === 'bde' ? <BdeSheets key={t.key} d={got[t.key]} onOpen={() => open(t.key)} /> : <TeamSheet key={t.key} d={got[t.key]} lead={t.lead} onOpen={() => open(t.key)} />))}
          </div>
        </div>
      ))}
      {sel && !ok(sel) && missing(sel)}
      {sel && ok(sel) && sel.kind !== 'bde' && <TeamFull key={sel.key} d={got[sel.key]} lead={sel.lead} gs={gs} />}
      {sel && ok(sel) && sel.kind === 'bde' && (
        <div className="rp-page">
          {!sel.own && <div className="rp-grid"><BdeSheets d={got[sel.key]} /></div>}
          <BdeDay d={got[sel.key]} range={range} reload={() => setN((x) => x + 1)} mayEdit={!!sel.own && !!got[sel.key].mayEdit} asUser={sel.own ? '' : sel.userId} fixed />
          {sel.own && <div className="rp-grid"><BdeSheets d={got[sel.key]} /></div>}
        </div>
      )}
    </div>
  );
}

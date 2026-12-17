import { useEffect, useRef, useState } from 'react';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { BdeDay, CopyBtn, TeamDay, URL, bdeText, fail, istToday, presets, teamText, useTyped } from '../../components/dashboard/DayReport.jsx';
import ReportImports from '../../components/dashboard/ReportImports.jsx';
import TeamReportCard from '../../components/dashboard/TeamReportCard.jsx';
import { HomeWorkCards } from '../../components/ats/AtsWork.jsx';
import { BdeSheets, MySheet, TeamFull, TeamSheet, myText } from '../../components/dashboard/ReportSheet.jsx';

// DAILY REPORTS (founder 2026-12-10: "ippudu ee reports anni super admin ki, developer login ki kanipinchali", and then "same format lo, clumsy ga
// undakudadu"): every team's report as it is sent to sir, on one page - Reports & Team > Daily reports. Super Admin logins see every team, a
// team lead their own, a recruiter theirs (founder 2026-12-11; the server decides).
// One set of dates for the whole page; a team's button opens everything of that team.
export default function DailyReports() {
  const { user } = useAuth();
  const [range, setRange] = useState(() => ({ from: istToday(), to: istToday() }));
  const [teams, setTeams] = useState(null);
  const [got, setGot] = useState({}); // team key -> its report | { error }
  const [on, setOn] = useState(''); // '' = all teams | a team's key
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const shown = useRef(''); // the days on the page: a refresh of the same days keeps them up while it loads
  const dirty = useRef(false); // the lead has typed something and not saved it
  const leave = (then) => { if (!dirty.current || window.confirm('What you typed is not saved. Leave it?')) then(); };
  const today = istToday();
  useEffect(() => {
    let alive = true;
    api.get(URL, { params: { part: 'teams' } }).then((r) => { if (alive) { const l = r.data.list || []; setTeams(l); setError(''); if (l.length > 1 && l.every((t) => t.own)) setOn(l[0].key); } })
      .catch((e) => { if (alive) setError(fail(e, 'The daily reports could not be loaded.')); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!teams) return undefined;
    let alive = true;
    const days = `${range.from}|${range.to}`;
    if (shown.current !== days) { shown.current = days; setGot({}); }
    teams.filter((t) => t.userId || t.own).forEach((t) => {
      api.get(URL, { params: { ...(t.own ? {} : { asUser: t.userId }), ...range, ...(t.team ? { team: t.team } : {}) } }).then((r) => { if (alive) setGot((g) => ({ ...g, [t.key]: r.data && r.data.kind ? r.data : { error: 'No report' } })); })
        .catch((e) => { if (alive) setGot((g) => ({ ...g, [t.key]: { error: fail(e, 'Could not be loaded') } })); });
    });
    return () => { alive = false; };
  }, [teams, range, n]);

  const list = teams || [];
  const again = () => leave(() => setN((x) => x + 1));
  const sel = list.length === 1 ? list[0] : list.find((t) => t.key === on); // one team only: straight to it
  const ok = (t) => !!got[t.key] && !got[t.key].error;
  const ready = !!teams && list.filter((t) => t.userId || t.own).every((t) => got[t.key]);
  const all = () => list.filter(ok).map((t) => (t.kind === 'me' ? myText(got[t.key]) : t.kind === 'bde' ? bdeText(got[t.key], got[t.key].team) : teamText(got[t.key], got[t.key].typed))).join('\n\n──────────\n\n');
  const open = (key) => leave(() => { setOn(key); window.scrollTo({ top: 0 }); });
  // a team lead's own report of one day: every number can be typed (founder 2026-12-11)
  const oneDay = range.from === range.to;
  const onDirty = (v) => { dirty.current = v; };
  const typing = sel && ok(sel) && sel.kind === 'team' && sel.own && oneDay && got[sel.key].mayEdit ? got[sel.key] : null;
  const ctl = useTyped(typing, { onDirty, onSaved: (v) => setGot((g) => ({ ...g, [sel.key]: { ...g[sel.key], typed: v } })) });
  const missing = (t) => <div key={t.key} className="rp rp-empty">{t.label}: {!t.userId && !t.own ? 'no team lead now, so there is no report' : got[t.key] ? got[t.key].error : 'loading…'}</div>;
  return (
    <div>
      <div className="page-head">
        <div><h1>Daily reports</h1></div>
        <div className="dr-bar">
          {presets(today).map(([l, f, t]) => <button key={l} type="button" className={`btn btn-sm${range.from === f && range.to === t ? ' btn-primary' : ''}`} aria-pressed={range.from === f && range.to === t} onClick={() => leave(() => setRange({ from: f, to: t }))}>{l}</button>)}
          <label className="dr-soft">From <input type="date" value={range.from} max={today} onChange={(e) => { const v = e.target.value; if (v && v <= today) leave(() => setRange({ from: v, to: v > range.to ? v : range.to })); }} /></label>
          <label className="dr-soft">To <input type="date" value={range.to} min={range.from} max={today} onChange={(e) => { const v = e.target.value; if (v && v >= range.from && v <= today) leave(() => setRange({ ...range, to: v })); }} /></label>
        </div>
      </div>
      {error && <div className="notice red">{error}</div>}
      {!teams && !error && <div className="small-muted">Loading the reports…</div>}
      {list.length > 0 && (
        <div className="dr-bar dr-teams">
          {list[0].kind !== 'me' && (list.length > 1 ? [{ key: '', label: 'All teams' }, ...list] : list).map((t) => (
            <button key={t.key} type="button" className={`btn btn-sm${(sel ? sel.key : '') === t.key ? ' btn-primary' : ''}`} aria-pressed={(sel ? sel.key : '') === t.key} onClick={() => open(t.key)}>{t.label}</button>
          ))}
          <span className="rp-right">
            {list[0].kind !== 'me' && <TeamReportCard user={user} bare />}
            {ready && <CopyBtn label={list.length > 1 ? 'Copy all reports' : 'Copy report'} make={all} />}
            <button type="button" className="link-btn" onClick={again}>Refresh</button>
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
      {teams && <ReportImports />}
      {/* the login's own end-of-day report and targets: they were on the dashboard (founder 2026-12-11) */}
      {list.some((t) => t.own) && <HomeWorkCards part="report" />}
      {sel && !ok(sel) && missing(sel)}
      {sel && ok(sel) && sel.kind === 'me' && <MySheet d={got[sel.key]} />}
      {sel && ok(sel) && sel.kind === 'team' && sel.own && !oneDay && <div className="rp rp-empty">Pick one day (Today or Yesterday) to type the report of that day.</div>}
      {sel && ok(sel) && sel.kind === 'team' && <TeamFull key={`full ${sel.key} ${range.from}`} d={got[sel.key]} lead={sel.lead} ctl={typing ? ctl : null} />}
      {sel && ok(sel) && sel.kind === 'team' && sel.own && oneDay && <details className="rp-after"><summary>Type the report by hand instead</summary><TeamDay key={sel.key} d={got[sel.key]} reload={again} mayEdit={!!typing} ctl={ctl} /></details>}
      {sel && ok(sel) && sel.kind === 'bde' && (
        <div className="rp-page">
          {!sel.own && <div className="rp-grid"><BdeSheets d={got[sel.key]} /></div>}
          <BdeDay d={got[sel.key]} range={range} reload={() => setN((x) => x + 1)} mayEdit={!!sel.own && !!got[sel.key].mayEdit} asUser={sel.own ? '' : sel.userId} fixed />
          {sel.own && <div className="rp-grid"><BdeSheets key={range.from} d={got[sel.key]} onDirty={onDirty} onSaved={oneDay && got[sel.key].mayEdit ? () => setN((x) => x + 1) : null} /></div>}
        </div>
      )}
    </div>
  );
}

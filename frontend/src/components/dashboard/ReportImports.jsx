import { useEffect, useState } from 'react';
import api from '../../api';
import { CopyBtn, dmy, fail, istToday } from './DayReport.jsx';

// IMPORTED DAILY REPORTS (founder 2026-12-17): the team pastes the text report it already keeps (or picks its .txt file), sees what was read from
// it, and imports it. Below: every imported report by date / month / team / recruiter, to read, copy and download.
const URL = '/dashboard/ats/home/report-imports';
const WORDS = { interested: 'Interested', white: 'White start interested', shared: 'Profiles shared', ivDone: 'Interviews done', ivTom: 'Tomorrow interviews', selected: 'Selected', joined: 'Joining', onRoll: 'On roll', visiting: 'Visiting', wjDate: 'Will join, date confirmed', wjNoDate: 'Will join, no date', salary: 'Salary discussion', lf: 'Local fresher', le: 'Local experienced', nf: 'Non-local fresher', ne: 'Non-local experienced', calls: 'Calls', conn: 'Connected', noconn: 'Not connected', cInt: 'Interested', cNot: 'Not interested', resp: 'Responses', back: 'Call backs', agr: 'Agreements', req: 'Requirements', iv: 'Interviews', wait: 'Waiting for feedback', sel: 'Selected', rej: 'Rejected', join: 'Joining' };
const say = (n) => Object.entries(n || {}).map(([k, v]) => `${WORDS[k] || k} ${v}`).join(' · ');

export default function ReportImports() {
  const today = istToday();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const [form, setForm] = useState({ team: '', rid: '', day: '', text: '' });
  const [seen, setSeen] = useState(null); // what would be imported
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ from: `${today.slice(0, 7)}-01`, to: today, team: '', rid: '' });
  useEffect(() => {
    let alive = true;
    api.get(URL, { params: f }).then((r) => { if (alive) { setData(r.data); setError(''); } }).catch((e) => { if (alive) setError(fail(e, 'The imported reports could not be loaded.')); });
    return () => { alive = false; };
  }, [f, n]);
  if (!data) return error ? <div className="notice red">{error}</div> : null;
  const teams = data.teams || [];
  const team = teams.find((t) => t.key === form.team) || (teams.length === 1 ? teams[0] : null);
  const change = (k) => (e) => { setForm({ ...form, [k]: e.target.value, ...(k === 'team' ? { rid: '' } : {}) }); setSeen(null); setDone(''); };
  const send = async (preview) => {
    setBusy(true); setError(''); setDone('');
    try {
      const r = await api.post(URL, { ...form, team: team.key, preview });
      if (preview) setSeen(r.data);
      else {
        setSeen(null); setForm({ ...form, day: '', text: '' });
        setDone(`Imported for ${dmy(r.data.day)}.${r.data.filled ? ` ${r.data.filled} number(s) went into that day's report. Press Refresh to see them there.` : ''}`);
        if (r.data.day < f.from) setF({ ...f, from: r.data.day });
        setN((x) => x + 1);
      }
    } catch (e) { setError(fail(e, 'It could not be imported.')); }
    setBusy(false);
  };
  const file = (e) => {
    const x = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!x) return;
    const rd = new FileReader();
    rd.onload = () => { setForm((v) => ({ ...v, text: String(rd.result).slice(0, 40000) })); setSeen(null); };
    rd.readAsText(x);
  };
  const remove = async (x) => {
    if (!window.confirm(`Remove the report of ${x.teamLabel} for ${dmy(x.day)}? The numbers it filled in are taken back.`)) return;
    try { await api.delete(`${URL}/${x.id}`); setN((v) => v + 1); } catch (e) { setError(fail(e, 'It could not be removed.')); }
  };
  const download = async (format) => {
    try {
      const r = await api.get(URL, { params: { ...f, format }, responseType: 'blob' });
      const a = document.createElement('a');
      a.href = window.URL.createObjectURL(r.data);
      a.download = `daily-reports-${f.from}-to-${f.to}.${format}`;
      a.click();
      window.URL.revokeObjectURL(a.href);
    } catch { setError('The file could not be made.'); }
  };
  const month = (e) => {
    const m = e.target.value;
    if (!m) return;
    const end = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
    setF({ ...f, from: `${m}-01`, to: end > today ? today : end });
  };
  const people = f.team ? (teams.find((t) => t.key === f.team) || { people: [] }).people : teams.flatMap((t) => t.people);
  return (
    <div>
      {data.mayEdit && (
        <div className="dr-box">
          <h2 className="rp-h">Import a report</h2>
          <div className="dr-bar">
            {teams.length > 1 && <label className="dr-soft">Team <select value={form.team} onChange={change('team')}><option value="">Pick</option>{teams.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>}
            {team && !team.self && team.people.length > 0 && <label className="dr-soft">Recruiter <select value={form.rid} onChange={change('rid')}><option value="">Whole team</option>{team.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
            <label className="dr-soft">Date <input type="date" value={form.day} max={today} onChange={change('day')} /></label>
            <label className="dr-soft">.txt file <input type="file" accept=".txt,text/plain" onChange={file} /></label>
          </div>
          <textarea rows={8} style={{ width: '100%' }} value={form.text} onChange={change('text')} placeholder="Paste the report here, as you send it. The date is read from it if you leave the Date box empty." aria-label="Report text" />
          <div className="dr-bar">
            <button type="button" className="btn btn-sm" disabled={!team || !form.text.trim() || busy} onClick={() => send(true)}>Check</button>
            {seen && <button type="button" className="btn btn-sm btn-primary" disabled={busy || seen.already} onClick={() => send(false)}>Import for {dmy(seen.day)}</button>}
            {done && <span>{done}</span>}
            {error && <span className="dr-bad">{error}</span>}
          </div>
          {seen && (
            <div className="small-muted">
              {seen.already && <div className="dr-bad">This report is already imported for that day.</div>}
              {Object.keys(seen.numbers).length > 0 && <div>Read from it: {say(seen.numbers)}</div>}
              {seen.seats.map((s) => <div key={s.rid}>{s.name}: {say(s.numbers)}</div>)}
              {!Object.keys(seen.numbers).length && !seen.seats.length && <div>No numbers were read from it. The text is still kept as it is.</div>}
            </div>
          )}
        </div>
      )}
      <div className="dr-box">
        <h2 className="rp-h">Imported reports</h2>
        <div className="dr-bar">
          <label className="dr-soft">Month <input type="month" max={today.slice(0, 7)} value={f.from.slice(0, 7)} onChange={month} /></label>
          <label className="dr-soft">From <input type="date" value={f.from} max={today} onChange={(e) => e.target.value && setF({ ...f, from: e.target.value })} /></label>
          <label className="dr-soft">To <input type="date" value={f.to} max={today} onChange={(e) => e.target.value && setF({ ...f, to: e.target.value })} /></label>
          {teams.length > 1 && <label className="dr-soft">Team <select value={f.team} onChange={(e) => setF({ ...f, team: e.target.value, rid: '' })}><option value="">All</option>{teams.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>}
          {!teams.every((t) => t.self) && <label className="dr-soft">Recruiter <select value={f.rid} onChange={(e) => setF({ ...f, rid: e.target.value })}><option value="">All</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          <span className="rp-right">
            <button type="button" className="btn btn-sm" disabled={!data.items.length} onClick={() => download('xlsx')}>Excel</button>
            <button type="button" className="btn btn-sm" disabled={!data.items.length} onClick={() => download('csv')}>CSV</button>
          </span>
        </div>
        {!data.items.length && <div className="small-muted">No imported report for these dates.</div>}
        {data.items.map((x) => (
          <details key={x.id}>
            <summary><b>{dmy(x.day)}</b> · {x.teamLabel}{x.recruiter ? ` · ${x.recruiter}` : ''} <span className="dr-soft">by {x.by}</span></summary>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{x.text}</pre>
            <div className="dr-bar">
              <CopyBtn label="Copy" make={() => x.text} />
              {data.mayEdit && x.mayRemove && <button type="button" className="link-btn" onClick={() => remove(x)}>Remove</button>}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

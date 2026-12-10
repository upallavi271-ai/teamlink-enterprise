import { Fragment, useCallback, useEffect, useState } from 'react';
import api from '../../api';
import ExportMenu from '../../components/ExportMenu.jsx';
import Combo from '../../components/Combo.jsx';
import { KpiRow, KpiTile, Pill } from '../../components/atskit/AtsKit.jsx';
import './hourReport.css';

// THE HOURLY WORK REPORT (founder 2026-12-10; backend utils/monitoringHours.js): what each person worked on, hour by hour, from the PC
// coming on in the morning to it going off in the evening. It makes itself from the activity records; the page re-reads it every 2 minutes.
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const tm = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }) : '—');
const mw = (m) => { const n = Math.round(Number(m) || 0); if (!n) return '0 min'; const a = Math.floor(n / 60); const b = n % 60; return a ? `${a} h${b ? ` ${b} min` : ''}` : `${b} min`; };
const TONE = { Online: 'green', Idle: 'amber', 'On break': 'teal', 'On leave': 'violet', 'Leave pending': 'violet', Absent: 'red', Stopped: 'red', 'Laptop closed': 'blue' };

function useHours(url, date) {
  const [st, setSt] = useState({ data: null, error: '', loading: true });
  const load = useCallback((quiet) => {
    if (!quiet) setSt((s) => ({ ...s, loading: true, error: '' }));
    api.get(url, { params: { date } })
      .then((r) => setSt({ data: r.data, error: '', loading: false }))
      .catch((e) => setSt((s) => ({ data: quiet ? s.data : null, error: (e.response && e.response.data && e.response.data.error) || 'Could not load the report.', loading: false })));
  }, [url, date]);
  useEffect(() => {
    load(false);
    if (date !== todayIst()) return undefined;
    const t = setInterval(() => { if (!document.hidden) load(true); }, 120000);
    return () => clearInterval(t);
  }, [load, date]);
  return st;
}

function DayPick({ date, setDate, children }) {
  const t = todayIst();
  return (
    <div className="mon-bar">
      <button type="button" className="btn btn-sm" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
      <label>Day <input type="date" value={date} max={t} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
      <button type="button" className="btn btn-sm" disabled={date >= t} onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      <button type="button" className="btn btn-sm" disabled={date === t} onClick={() => setDate(t)}>Today</button>
      {children}
    </div>
  );
}
// active / idle / break / not on the PC, as one small bar of the hour
function HourBar({ x }) {
  const parts = [['active', x.active + x.overtime], ['idle', x.idle], ['break', x.brk], ['lunch', x.lunch], ['away', x.away]];
  return <div className="mon-day hr-bar" title={`Work ${x.active + x.overtime} min · Idle ${x.idle} min · Break ${x.brk} min · Lunch ${x.lunch} min · Not on the PC ${x.away} min`}>{parts.map(([k, v]) => (v > 0 ? <i key={k} className={k} style={{ width: `${Math.min(100, (v / 60) * 100)}%` }} /> : null))}</div>;
}

// One person's day: the summary, then every hour.
function PersonHours({ id, date, setDate, onBack, onDetail }) {
  const { data, error, loading } = useHours(`/monitoring/hours/${id}`, date);
  const r = data && data.rows[0];
  const t = r && r.totals;
  return (
    <>
      {onBack && <button type="button" className="btn btn-sm" onClick={onBack} style={{ marginBottom: 10 }}>← Everyone</button>}
      {r && <h2 className="mon-h2">{r.name}<span className="small-muted">{[r.code, r.department, r.designation].filter(Boolean).join(' · ')}</span></h2>}
      <DayPick date={date} setDate={setDate}>
        {onDetail && <button type="button" className="btn btn-sm" onClick={onDetail}>Every app and website</button>}
        <span style={{ marginLeft: 'auto' }}><ExportMenu url={`/monitoring/hours/${id}`} params={{ date }} label="Download" /></span>
      </DayPick>
      {error && <div className="notice red">{error}</div>}
      {loading && !data && <div className="small-muted">Loading…</div>}
      {r && (
        <>
          <p className="hr-sum">{r.summary}</p>
          <KpiRow>
            <KpiTile icon="clock" tone="blue" label="PC on" value={tm(r.on)} sub={r.onNow ? 'Still on' : r.off ? `Off / last seen ${tm(r.off)}` : 'Not on this day'} />
            <KpiTile icon="trend" tone="green" label="Work" value={mw(t.active)} sub={t.overtime ? `+ ${mw(t.overtime)} outside work hours` : 'Using the PC'} />
            <KpiTile icon="pause" tone="amber" label="Idle" value={mw(t.idle)} sub="PC on, not used" />
            <KpiTile icon="coffee" tone="violet" label="Break and lunch" value={mw(t.brk + t.lunch)} sub={`Lunch ${mw(t.lunch)}`} />
            <KpiTile icon="pause" tone="slate" label="Not on the PC" value={mw(t.away)} sub="In work hours" />
            <KpiTile icon="calendar" tone="teal" label="Saved in TeamLink" value={r.saved} sub="Entries made" />
          </KpiRow>
          <div className="tbl-wrap">
            <table className="mon-table hr-person">
              <thead><tr><th>Hour</th><th>What was done</th><th>Saved in TeamLink</th><th className="num">Work</th><th className="num">Idle</th><th className="num">Break</th><th className="num">Not on PC</th></tr></thead>
              <tbody>
                {r.hours.map((x) => (
                  <tr key={x.start} className={x.lines.length ? '' : 'hr-quiet'}>
                    <td className="hr-time"><b>{x.label}</b><HourBar x={x} />{x.running && <Pill tone="green">This hour, still going</Pill>}{x.outside && <span className="small-muted">Outside work hours</span>}</td>
                    <td>
                      {!x.lines.length && <span className="small-muted">{x.why || '—'}</span>}
                      {x.lines.map((l) => (
                        <div className="hr-line" key={l.area}>
                          <b>{l.area}</b> <span className="hr-min">{l.minutes} min</span>
                          {l.acts.length > 0 && <ul>{l.acts.map((a) => <li key={a.text}>{a.text}{l.acts.length > 1 && <span className="small-muted"> · {a.minutes} min</span>}</li>)}</ul>}
                        </div>
                      ))}
                    </td>
                    <td>
                      {!x.saves.length && <span className="small-muted">—</span>}
                      {x.saves.map((s) => (
                        <div className="hr-line" key={`${s.area}|${s.action}`}>
                          <b>{s.action}</b>{s.count > 1 && <span className="hr-min"> × {s.count}</span>}
                          {s.items.length > 0 && <ul>{s.items.map((i) => <li key={i}>{i}</li>)}</ul>}
                        </div>
                      ))}
                    </td>
                    <td className="num">{x.active + x.overtime ? `${x.active + x.overtime} min` : '—'}</td><td className="num">{x.idle ? `${x.idle} min` : '—'}</td><td className="num">{x.brk + x.lunch ? `${x.brk + x.lunch} min` : '—'}</td><td className="num">{x.away ? `${x.away} min` : '—'}</td>
                  </tr>
                ))}
                {!r.hours.length && <tr><td colSpan={7} className="small-muted">Nothing on this day yet.</td></tr>}
              </tbody>
              {r.hours.length > 0 && <tfoot><tr><td><b>Whole day</b></td><td>{r.work.slice(0, 6).map((l) => `${l.area} ${mw(l.minutes)}`).join(' · ')}</td><td>{r.saved} entries</td><td className="num"><b>{mw(t.active + t.overtime)}</b></td><td className="num"><b>{mw(t.idle)}</b></td><td className="num"><b>{mw(t.brk + t.lunch)}</b></td><td className="num"><b>{mw(t.away)}</b></td></tr></tfoot>}
            </table>
          </div>
          <div className="small-muted" style={{ marginTop: 8 }}>The report is made by itself every hour. Chats and mails show by name only; what was typed is never recorded.</div>
        </>
      )}
    </>
  );
}

// Everybody on one day: one row per person, one column per hour. A click opens the person's report.
export function HourReport({ person, date: dateIn, onGo, onDetail }) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateIn || '') ? dateIn : todayIst();
  const setDate = (d) => onGo({ ...(person ? { person } : {}), date: d });
  if (person) return <PersonHours id={person} date={date} setDate={setDate} onBack={() => onGo({ date })} onDetail={() => onDetail(person)} />;
  return <Everyone date={date} setDate={setDate} onOpen={(id) => onGo({ person: id, date })} />;
}
function Everyone({ date, setDate, onOpen }) {
  const { data, error, loading } = useHours('/monitoring/hours', date);
  const [q, setQ] = useState('');
  const [department, setDepartment] = useState('');
  const want = q.trim().toLowerCase();
  const rows = ((data && data.rows) || []).filter((r) => (!department || r.department === department) && (!want || `${r.name} ${r.code || ''}`.toLowerCase().includes(want)));
  const cols = (data && data.columns) || [];
  return (
    <>
      <DayPick date={date} setDate={setDate}>
        <input type="search" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" />
        <Combo value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Department">
          <option value="">All departments</option>
          {((data && data.departments) || []).map((d) => <option key={d} value={d}>{d}</option>)}
        </Combo>
        <span style={{ marginLeft: 'auto' }}><ExportMenu url="/monitoring/hours" params={{ date, department, q: q.trim() }} label="Download" /></span>
      </DayPick>
      <div className="small-muted" style={{ marginBottom: 8 }}>Made by itself every hour. Click a person for the full report.</div>
      {error && <div className="notice red">{error}</div>}
      {loading && !data && <div className="small-muted">Loading…</div>}
      {data && (
        <div className="tbl-wrap hr-wrap">
          <table className="mon-table hr-all">
            <thead><tr><th className="hr-who">Employee</th>{cols.map((c) => <th key={c.start}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => {
                const at = new Map(r.hours.map((x) => [x.start, x]));
                return (
                  <tr key={r.employeeId} className="row-link" onClick={() => onOpen(r.employeeId)}>
                    <td className="hr-who">
                      <b>{r.name}</b>{r.status && <> <Pill tone={TONE[r.status] || 'slate'}>{r.status}</Pill></>}
                      <div className="small-muted">{r.department || 'No department'}</div>
                      <div className="small-muted">{r.on ? `On ${tm(r.on)} · ${r.onNow ? 'still on' : `off ${tm(r.off)}`}` : 'PC not on'}</div>
                      {r.on && <div className="small-muted">Work {mw(r.totals.active + r.totals.overtime)}{r.totals.idle ? ` · idle ${mw(r.totals.idle)}` : ''}</div>}
                    </td>
                    {cols.map((c) => {
                      const x = at.get(c.start);
                      if (!x) return <td key={c.start} />;
                      return (
                        <td key={c.start} title={x.text}>
                          <HourBar x={x} />
                          {x.lines.length ? x.lines.slice(0, 3).map((l) => <Fragment key={l.area}><div className="hr-cell"><span>{l.area}</span><em>{l.minutes} min</em></div></Fragment>) : <span className="small-muted">{x.why || '—'}</span>}
                          {x.saved > 0 && <div className="hr-saved">{x.saved} saved in TeamLink</div>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={cols.length + 1} className="small-muted">Nobody here on this day.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

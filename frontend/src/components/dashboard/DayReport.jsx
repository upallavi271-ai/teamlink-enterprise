import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import MultiSelect from '../ats/MultiSelect.jsx';
import { copyText } from '../jobdist/distKit.js';
import ListBox, { ExportButtons, Popup, candDetails, pill } from './ListBox.jsx';
import './dayReport.css';

// A LEAD'S OWN DAILY REPORT, on Reports & Team > Daily reports since 2026-12-11 (it was at the top of their dashboard) (founder 2026-12-10: the report the team leads send sir on WhatsApp every evening - "simple ga
// open cheyagane ventane vallaki kavalsina data, sir vallani adige data akkade kanipinchali"). A department team lead sees their day (TeamDay), the
// BDE team lead their BDEs over any dates (BdeDay). The numbers come from TeamLink (backend utils/dayReports.js); only what TeamLink cannot know is
// typed. "Copy" gives the same WhatsApp message they send today.
export const URL = '/dashboard/ats/home/day-report';
export const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dmy = (d) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');
export const nice = (d) => (d ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}` : '');
export const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
export const groupBy = (list, f) => { const m = new Map(); list.forEach((x) => { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m.entries()]; };
export const fail = (e, fallback) => (e && e.response && e.response.data && e.response.data.error) || fallback;
export const tick = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export function CopyBtn({ label, make }) {
  const [said, setSaid] = useState('');
  const go = async () => {
    let ok = false;
    try { ok = (await copyText(make())) !== false; } catch { ok = false; }
    setSaid(ok ? 'Copied' : 'Could not copy');
    setTimeout(() => setSaid(''), 1800);
  };
  return <button type="button" className="btn btn-sm" onClick={go} title="Copy it as a WhatsApp message">{said || label}</button>;
}
const Tab = ({ k, tab, setTab, children }) => <button type="button" className={`btn btn-sm${tab === k ? ' btn-primary' : ''}`} aria-pressed={tab === k} onClick={() => setTab(tab === k ? '' : k)}>{children}</button>;

// ---- the team lead ------------------------------------------------------------------------------------------------------------------------
const TILES = [
  ['interested', 'Interested'], ['shared', 'Profiles shared'], ['ivDone', 'Interviews done'], ['ivTom', 'Interviews tomorrow'], ['selected', 'Selected'],
  ['joined', 'Joining'], ['onRoll', 'On roll'], ['visiting', 'Visiting'],
];
export const typedLines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
// "M.Tech CSE - 3" counts 3, a line with no number counts 1
const lineCount = (l) => { const m = /[-–:]\s*(\d{1,3})\s*$/.exec(l); return m ? +m[1] : 1; };
export const typedCount = (t) => typedLines(t).reduce((n, l) => n + lineCount(l), 0);
// a number of one day: the one the team lead typed for it, else TeamLink's own with the typed lines (founder 2026-12-11: "number typing pettu")
export const countOf = (d, typed, k) => {
  const own = (d.items[k] || []).length + typedCount((typed.lines || {})[k]);
  const v = (typed.ready || {})[k];
  return ['interested', 'ivTom'].includes(k) && !(d.from && d.from < d.day) && v !== undefined && v !== null && v !== '' ? +v : own;
};
const short = (v) => String(v || '').replace(/\s+/g, ' ').trim();
export const subjectOf = (x) => [short(x.qual), short(x.spec)].filter(Boolean).join(' ') || short(x.job);
export const placeOf = (x) => [short(x.client), short(x.loc)].filter(Boolean).join(' - ');
const IV_WORDS = [['Waiting for feedback', 'Waiting for Feedback'], ['Selected', 'Selected'], ['Joined', 'Joined'], ['Rejected', 'Rejected'], ['On hold', 'On hold'], ['Did not attend', 'Did not attend'], ['Not yet held', 'Not yet held']];
export const ivLines = (list, word = (x) => x.iv) => IV_WORDS.map(([k, l]) => [l, list.filter((x) => word(x) === k).length]).filter(([, n]) => n).map(([l, n]) => `${l} - ${n}`);

export const teamName = (d) => `${d.team} Team${d.letter ? ` ${d.letter}` : ''}`;
// the day of a report, or its days
export const dayWord = (d) => (d.from && d.from < d.day ? `${dmy(d.from)} to ${dmy(d.day)}` : dmy(d.day));
export const medLine = (x) => [subjectOf(x), short(x.job) !== subjectOf(x) ? short(x.job) : '', placeOf(x)].filter(Boolean).join(', ');
export function teamText(d, typed) {
  const text = teamText1(d, typed);
  return d.from && d.from < d.day ? text.replace(/Today /g, '') : text;
}
function teamText1(d, typed) {
  const n = (k) => countOf(d, typed, k);
  const edu = /education/i.test(d.team);
  const monthWord = MONTHS[+d.day.slice(5, 7) - 1];
  const by = (list, f) => groupBy(list, f).map(([k, l]) => `${k} - ${l.length}`);
  const out = [];
  const add = (...l) => l.forEach((x) => out.push(x));
  const extra = (k) => typedLines(typed.lines[k]);
  const join = by(d.month, (x) => `${x.client}${x.visiting ? ' (Visiting)' : ''}`);
  if (edu) {
    add(d.from && d.from < d.day ? `*${teamName(d)} ${dayWord(d)}*` : `*${teamName(d)} ${+d.day.slice(8, 10)} ${monthWord} ${d.day.slice(2, 4)}*`, '');
    add(`Today Total Team Interested - ${n('interested')}`, ...by(d.items.interested, subjectOf), ...extra('interested'), '');
    add(`Today Total Interviews - ${n('ivDone')}`);
    groupBy(d.items.ivDone, (x) => x.client).forEach(([c, l]) => add('', `*${c}*`, `Completed - ${l.length}`, ...ivLines(l)));
    add(...extra('ivDone'), '', `Tomorrow Interviews scheduled - ${n('ivTom')}`, ...extra('ivTom'), '');
    add(`Today Joinings : ${n('joined')}`, ...by(d.items.joined, (x) => `${x.client}${x.visiting ? ' (Visiting)' : ''}`), ...extra('joined'), '');
    add(`Till Now ${monthWord} Joinings : ${d.month.length}`, ...join);
    return out.join('\n');
  }
  const line = medLine;
  const sec = (k, l) => add(`*Today ${l} - ${n(k)}*`, ...by(d.items[k] || [], line), ...extra(k), '');
  add(`*${d.team} Team Report (${dayWord(d)})*`, '');
  sec('white', 'Team White start Interested');
  // the Manufacturing desk works medical jobs too: its message says which is which
  const depts = groupBy(d.items.interested, (x) => (/medical/i.test(x.dept) ? 'Medical' : 'Manufacturing'));
  if (/manufacturing/i.test(d.team) && depts.some(([k]) => k === 'Medical')) {
    add(`*Today Team Interested - ${n('interested')}*`);
    depts.forEach(([k, l]) => add(`${k}:`, ...by(l, line)));
    add(...extra('interested'), '');
  } else sec('interested', 'Team Interested');
  sec('shared', 'Profile Shared'); sec('ivDone', 'Interviews Done');
  add(`*Tomorrow Interview Schedules - ${n('ivTom')}*`, ...by(d.items.ivTom, line), ...extra('ivTom'), '');
  sec('selected', 'Selected'); sec('joined', 'Joining'); sec('onRoll', 'on Role'); sec('visiting', 'Visiting');
  add(`*Till now ${monthWord} Joining's - ${d.month.length}*`, ...join);
  return out.join('\n');
}
export const facts = (x) => [
  x.here && `Current location: ${x.here}`, x.pref && `Preferred location: ${x.pref}`, x.cur && `Current CTC: ${x.cur}`, x.want && `Expected CTC: ${x.want}`, x.notice && `Notice period: ${x.notice}`,
].filter(Boolean);
export function candText(d, typed) {
  const out = [`*${teamName(d)} Candidates Update (${dayWord(d)})*`];
  const one = (x, i) => [`${i + 1}. ${x.name} - ${x.client} - ${subjectOf(x)}`, `Status: ${x.step}${x.joinOn ? ` (joining ${dmy(x.joinOn)})` : ''}`, facts(x).join(' ; '), x.note ? `*Note: ${x.note}*` : ''].filter(Boolean).concat('');
  d.seats.forEach((s) => {
    const more = typedLines((typed.work[s.id] || {}).cands);
    out.push('', `*${s.label}*`, `*Will joins - ${s.willJoin.length}*`);
    s.willJoin.forEach((x, i) => out.push(...one(x, i)));
    out.push(`*Processing profiles - ${s.processing.length}*`);
    s.processing.forEach((x, i) => out.push(...one(x, i)));
    out.push(...more);
  });
  return out.join('\n');
}
export function workText(d, typed) {
  const out = [`*${d.team} Team Work Today Report (${dayWord(d)})*`];
  d.seats.forEach((s) => {
    const w = typed.work[s.id] || {};
    const part = (title, t, c) => { const l = typedLines(t); if (l.length || c) out.push('', `*${title}:*`, ...l.map((x) => (/^[-•]/.test(x) ? x : `- ${x}`)), ...(c ? [`*Total Count: ${c}*`] : [])); };
    out.push('', `*${s.label} (${s.name})*`);
    const did = [['added', 'Profiles added'], ['shared', 'Profiles shared'], ['calls', 'Calls in TeamLink'], ['whatsapp', 'WhatsApp in TeamLink'], ['mails', 'Mails in TeamLink']].filter(([k]) => s.did[k]).map(([k, l]) => `${l} - ${s.did[k]}`);
    if (did.length) out.push(did.join(', '));
    part('First Session', w.first, w.firstCount); part('Second Session', w.second, w.secondCount); part('Tomorrow Work Activity', w.next);
    out.push('---');
  });
  return out.join('\n');
}

export const CALLS = [['calls', 'Total calls'], ['conn', 'Connected'], ['noconn', 'Not connected'], ['cInt', 'Interested'], ['cNot', 'Not interested']];
const ANSWERS = [['resp', 'Responses'], ['back', 'Call backs'], ['rInt', 'Interested'], ['rNot', 'Not interested']];
export const READY = [['done', 'Till now completed'], ['wjDate', 'Will join, date confirmed'], ['wjNoDate', 'Will join, date not confirmed'], ['salary', 'Salary discussion and joining'],
  ['lf', 'Immediate: local fresher'], ['le', 'Immediate: local experienced'], ['nf', 'Immediate: non-local fresher'], ['ne', 'Immediate: non-local experienced']];
const CAMP = [['data', 'Data count'], ['sent', 'Success'], ['delivered', 'Delivered'], ['read', 'Read'], ['failed', 'Fail'], ['replied', 'Replied']];
export const has = (v) => v !== undefined && v !== null && v !== '';
// the number typed, or TeamLink's own
export const readyOf = (d, typed, k) => (has((typed.ready || {})[k]) ? +typed.ready[k] : (d.ready || {})[k] || 0);
// spaces keep the columns straight in a WhatsApp ``` block, so the table arrives as a table
const table = (head, rows) => {
  const all = [head, ...rows].map((r) => r.map((c) => String(c)));
  const w = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return ['```', ...all.map((r) => r.map((c, i) => (i ? c.padStart(w[i]) : c.padEnd(w[i]))).join(' ').trimEnd()), '```'];
};
const isSet = (w, cols) => cols.some(([k]) => has(w[k]) && +w[k]);
function answersText(d, typed, camps) {
  const out = [`*${teamName(d)} Green Start Promotion and Response (${dmy(d.day)})*`];
  d.seats.forEach((s) => {
    const w = typed.work[s.id] || {};
    const mine = camps.filter((c) => c.userId === s.id);
    if (!mine.length && !isSet(w, ANSWERS) && !w.respNote) return;
    out.push('', `*${s.label}*`, ...mine.map((c) => `${c.name}: Data ${c.data}, Success ${c.sent}, Delivered ${c.delivered}, Read ${c.read}, Fail ${c.failed}`));
    out.push(`Responses - ${has(w.resp) ? w.resp : mine.reduce((n, c) => n + c.replied, 0)}`, ...ANSWERS.slice(1).filter(([k]) => +w[k]).map(([k, l]) => `${l} - ${w[k]}`), ...typedLines(w.respNote));
  });
  return out.join('\n');
}
export function callsText(d, typed) {
  const rows = d.seats.map((s) => [s.name.split(' ').sort((a, b) => b.length - a.length)[0], ...CALLS.map(([k]) => +((typed.work[s.id] || {})[k]) || 0)]);
  const sum = CALLS.map((_, i) => rows.reduce((n, r) => n + r[i + 1], 0));
  return [`*${teamName(d)} Calls (${dayWord(d)})*`, ...table(['Recruiter', 'Calls', 'Conn', 'Not', 'Int', 'NotInt'], [...rows, ['Total', ...sum]])].join('\n');
}
export function readyText(d, typed) {
  const n = (k) => readyOf(d, typed, k);
  const imm = ['lf', 'le', 'nf', 'ne'].reduce((t, k) => t + n(k), 0);
  return [`*${teamName(d)} Report (${dayWord(d)})*`, '', `Till Now Completed - ${n('done')}`, `Will Joins Date Confirm - ${n('wjDate')}`, `Not confirm Exact Date Profiles - ${n('wjNoDate')}`, `Salary Discussion and Joining - ${n('salary')}`,
    '', `Immediate Profiles - ${imm}`, `Local - Fresher - Imm - ${n('lf')}`, `Local - Exp - Imm - ${n('le')}`, `Non-Local - Fresher - Imm - ${n('nf')}`, `Non-Local - Exp - Imm - ${n('ne')}`].join('\n');
}
// the same name with a letter or two different (Janthri / Janathri)
const near = (a, b) => {
  const [x, y] = [a.toLowerCase().trim(), b.toLowerCase().trim()];
  const max = Math.min(x.length, y.length) > 4 ? 2 : 0;
  if (Math.abs(x.length - y.length) > max) return false;
  let row = [...Array(y.length + 1).keys()];
  for (let i = 1; i <= x.length; i += 1) {
    const n = [i];
    for (let j = 1; j <= y.length; j += 1) n[j] = Math.min(row[j] + 1, n[j - 1] + 1, row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    row = n;
  }
  return row[y.length] <= max;
};
// a grid of numbers, one row per recruiter; a block copied from their Excel sheet can be pasted into its first box
function NumGrid({ seats, cols, typed, setWork, mayEdit, extra }) {
  const paste = (si, ci) => (e) => {
    const t = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(t.trim())) return;
    e.preventDefault();
    t.replace(/\r/g, '').split('\n').filter((l) => l.trim()).forEach((l, i) => {
      const cells = l.split('\t');
      const named = /[a-z]/i.test(cells[0]); // the sheet's name column came along: that person's row, however the name is spelt
      const s = named ? seats.find((x) => x.name.split(/[ .]+/).some((w) => w.length > 2 && near(w, cells[0]))) : seats[si + i];
      (named ? cells.slice(1) : cells).forEach((v, j) => {
        const c = cols[(named ? 0 : ci) + j];
        if (s && c && /^\s*\d+\s*$/.test(v)) setWork(s.id, c[0], v.trim());
      });
    });
  };
  return (
    <div className="dr-scroll">
      <table className="dr-t">
        <thead><tr><th>Recruiter</th>{extra && <th className="dr-num">{extra.head}</th>}{cols.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
        <tbody>
          {seats.map((s, si) => (
            <tr key={s.id}>
              <td className="dr-nw">{s.name}{s.label !== s.name && <span className="dr-soft"> {s.label}</span>}</td>
              {extra && <td className="dr-num">{extra.of(s)}</td>}
              {cols.map(([k, l], ci) => (
                <td key={k}><input type="text" inputMode="numeric" className="dr-n" value={has((typed.work[s.id] || {})[k]) ? typed.work[s.id][k] : ''} readOnly={!mayEdit} aria-label={`${s.name}: ${l}`} onPaste={mayEdit ? paste(si, ci) : undefined} onChange={(e) => setWork(s.id, k, e.target.value.replace(/\D/g, '').slice(0, 5))} /></td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>Total</td>{extra && <td className="dr-num">{seats.reduce((n, s) => n + extra.of(s), 0)}</td>}{cols.map(([k]) => <td key={k}>{seats.reduce((n, s) => n + (+((typed.work[s.id] || {})[k]) || 0), 0)}</td>)}</tr></tfoot>
      </table>
    </div>
  );
}
// THE CALLS IN THE TEAM'S OWN EXCEL SHEET (founder 2026-12-11: "ee format lo undali, calls dhi"): yellow headings, the day in bold, one row a
// position - Position, Recruiter name, Date, Source of data, Data count, then the calls. setWork = the team lead types in it; else it is read.
const longDay = (x) => `${+x.slice(8, 10)} ${MONTHS[+x.slice(5, 7) - 1]} ${x.slice(0, 4)}`;
const CALLCOLS = [['cData', 'Data count'], ...CALLS];
export function CallsSheet({ d, typed, setWork = null }) {
  const of = (s) => typed.work[s.id] || {};
  const day = d.from && d.from < d.day ? `${nice(d.from)} to ${longDay(d.day)}` : longDay(d.day);
  const sum = (k) => d.seats.reduce((n, s) => n + (+of(s)[k] || 0), 0);
  const src = (s) => typedLines(of(s).cSrc).join(', ');
  const paste = (si, ci) => (e) => {
    const t = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(t.trim())) return;
    e.preventDefault();
    t.replace(/\r/g, '').split('\n').filter((l) => l.trim()).forEach((l, i) => {
      const cells = l.split('\t');
      const named = /[a-z]/i.test(cells[0]);
      const s = named ? d.seats.find((x) => x.name.split(/[ .]+/).some((w) => w.length > 2 && near(w, cells[0])) || x.label.replace(/\W/g, '').toLowerCase() === cells[0].replace(/\W/g, '').toLowerCase()) : d.seats[si + i];
      (named ? cells.slice(1) : cells).forEach((v, j) => { const c = CALLCOLS[(named ? 0 : ci) + j]; if (s && c && /^\s*\d+\s*$/.test(v)) setWork(s.id, c[0], v.trim()); });
    });
  };
  const head = ['Position', 'Recruiter name', 'Date', 'Source of data', ...CALLCOLS.map(([, l]) => l)];
  const rows = d.seats.map((s) => ({ key: s.id, cells: [s.label, s.name, day, src(s), ...CALLCOLS.map(([k]) => +of(s)[k] || 0)] }));
  return (
    <>
      <div className="dr-bar dr-xbar">{setWork && <span className="dr-soft">Type the numbers, or copy them from Excel and paste into the first box.</span>}<CopyBtn label="Copy calls" make={() => callsText(d, typed)} /><ExportButtons title={`${teamName(d)} calls ${dayWord(d)}`} head={head} rows={rows} /></div>
      <div className="dr-scroll">
        <table className="dr-x">
          <thead><tr>{head.map((h, i) => <th key={h} className={i > 3 ? 'n' : ''}>{h}</th>)}</tr></thead>
          <tbody>
            <tr className="dr-xday"><td colSpan={head.length}>{day}</td></tr>
            {d.seats.map((s, si) => (
              <tr key={s.id}>
                <td className="dr-nw">{s.label}</td><td className="dr-nw">{s.name}</td><td className="dr-nw">{day}</td>
                <td>{setWork ? <input type="text" className="dr-src" value={of(s).cSrc || ''} aria-label={`${s.name}: Source of data`} onChange={(e) => setWork(s.id, 'cSrc', e.target.value)} /> : src(s)}</td>
                {CALLCOLS.map(([k, l], ci) => (
                  <td key={k} className="n">{setWork ? <input type="text" inputMode="numeric" className="dr-n" value={has(of(s)[k]) ? of(s)[k] : ''} aria-label={`${s.name}: ${l}`} onPaste={paste(si, ci)} onChange={(e) => setWork(s.id, k, e.target.value.replace(/\D/g, '').slice(0, 5))} /> : (of(s)[k] ? Number(of(s)[k]).toLocaleString('en-IN') : '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={4}>Total</td>{CALLCOLS.map(([k]) => <td key={k} className="n">{sum(k).toLocaleString('en-IN')}</td>)}</tr></tfoot>
        </table>
      </div>
    </>
  );
}
// the WhatsApp campaigns of the day: Omni-Channel's own counts, nothing to type
function Campaigns({ c, whoHead, who, dates = false }) {
  if (!c) return <div className="dr-soft">Reading the campaigns…</div>;
  if (c.error) return <div className="dr-bad">{c.error}</div>;
  if (!c.list.length) return <div className="dr-soft">No WhatsApp campaign was sent.</div>;
  return (
    <div className="dr-scroll dr-tall">
      <table className="dr-t">
        <thead><tr>{dates && <th>Date</th>}<th>{whoHead}</th><th>Campaign</th>{CAMP.map(([k, l]) => <th key={k} className="dr-num">{l}</th>)}<th>Status</th></tr></thead>
        <tbody>
          {c.list.map((x) => (
            <tr key={x.id}>
              {dates && <td className="dr-nw">{dmy(x.d)}</td>}
              <td className="dr-nw">{who(x)}</td><td>{x.name}</td>
              {CAMP.map(([k]) => <td key={k} className="dr-num">{x[k].toLocaleString('en-IN')}</td>)}
              <td>{x.status === 'paused' ? 'Stopped in the middle' : x.status === 'completed' ? 'Completed' : x.status.replace(/^./, (m) => m.toUpperCase()).replace(/_/g, ' ')}{x.why ? <div className="dr-bad">{x.why}</div> : null}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={dates ? 3 : 2}>Total</td>{CAMP.map(([k]) => <td key={k} className="dr-num">{c.list.reduce((n, x) => n + x[k], 0).toLocaleString('en-IN')}</td>)}<td /></tr></tfoot>
      </table>
    </div>
  );
}
function useCampaigns(on, from, to, asUser, team = '') {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    setC(null);
    api.get(URL, { params: { part: 'campaigns', from, to, ...(team ? { team } : {}), ...(asUser ? { asUser } : {}) } })
      .then((r) => { if (alive) setC(r.data); }).catch((e) => { if (alive) setC({ list: [], error: fail(e, 'The campaigns could not be loaded.') }); });
    return () => { alive = false; };
  }, [on, from, to, asUser, team]);
  return c;
}

export function CandRows({ title, list }) {
  if (!list.length) return null;
  return (
    <>
      <div className="dr-sub">{title} ({list.length})</div>
      <div className="dr-scroll">
        <table className="dr-t">
          <thead><tr><th>Candidate</th><th>Client</th><th>Step</th><th>Details</th><th>Last note</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id}>
                <td><Link to={`/candidates/${x.candidateId}`}>{x.name}</Link><div className="dr-soft">{subjectOf(x)}</div></td>
                <td>{x.client}<div className="dr-soft">{x.job}</div></td>
                <td className="dr-nw">{x.step}{x.joinOn ? <div className="dr-soft">joining {nice(x.joinOn)}</div> : null}</td>
                <td className="dr-soft">{facts(x).map((f) => <div key={f}>{f}</div>)}</td>
                <td className="dr-note">{x.note}{x.note && x.noteOn ? <div className="dr-soft">{nice(x.noteOn)}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function TeamDay({ d, reload, mayEdit, asUser = '', onDirty, onSaved }) {
  const [open, setOpen] = useState(''); // the number that is open
  const [tab, setTab] = useState('');
  const [seat, setSeat] = useState('');
  const [typed, setTyped] = useState(d.typed);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setTyped(d.typed); setDirty(false); }, [d]);
  useEffect(() => { setMsg(''); }, [d.day, d.letter]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const camps = useCampaigns(tab === 'camp', d.day, d.day, asUser, d.letter);
  const setReady = (k, v) => { setTyped((t) => ({ ...t, ready: { ...(t.ready || {}), [k]: v } })); setDirty(true); };
  const setLine = (k, v) => { setTyped((t) => ({ ...t, lines: { ...t.lines, [k]: v } })); setDirty(true); };
  const setWork = (id, k, v) => { setTyped((t) => ({ ...t, work: { ...t.work, [id]: { ...(t.work[id] || {}), [k]: v } } })); setDirty(true); };
  const save = async () => {
    setMsg('');
    try { await api.put(URL, { what: 'team', day: d.day, team: d.letter || '', lines: typed.lines, work: typed.work, ready: typed.ready || {} }); onSaved(typed); setDirty(false); setMsg('Saved'); } catch (e) { setMsg(fail(e, 'It could not be saved.')); }
  };
  const med = !/education/i.test(d.team);
  const tiles = med ? [['white', 'White start interested'], ...TILES] : TILES;
  const n = (k) => countOf(d, typed, k);
  const list = open === 'month' ? d.month : (d.items[open] || []);
  const area = (label, v, on, rows = 3, hint = '') => (
    <label className="dr-area"><span>{label}</span><textarea rows={rows} value={v || ''} placeholder={hint} onChange={(e) => on(e.target.value)} readOnly={!mayEdit} /></label>
  );
  return (
    <section className="dr">
      <div className="dr-head">
        <h3>{d.team}{d.letter ? ` Team ${d.letter}` : ' team'} report</h3>
      </div>
      <div className="dr-tiles">
        {tiles.map(([k, l]) => (
          <button key={k} type="button" className={`dr-tile${open === k ? ' on' : ''}`} aria-pressed={open === k} onClick={() => setOpen(open === k ? '' : k)}>
            <b>{n(k)}</b><span>{k === 'ivTom' && d.next !== plus(d.day, 1) ? `Interviews ${nice(d.next)}` : l}</span>
          </button>
        ))}
        <button type="button" className={`dr-tile${open === 'month' ? ' on' : ''}`} aria-pressed={open === 'month'} onClick={() => setOpen(open === 'month' ? '' : 'month')}>
          <b>{d.month.length}</b><span>{MONTHS[+d.day.slice(5, 7) - 1]} joinings</span>
        </button>
      </div>
      <div className="dr-form dr-two">
        {[['interested', 'Today Total Team Interested'], ['ivTom', `${d.next !== plus(d.day, 1) ? nice(d.next) : 'Tomorrow'} Interviews Scheduled`]].map(([k, l]) => (
          <label key={k}>{l}<input type="text" inputMode="numeric" value={has((typed.ready || {})[k]) ? typed.ready[k] : ''} placeholder={String(countOf(d, { ...typed, ready: {} }, k))} title="The grey number is TeamLink's own. Type over it only if it is different." readOnly={!mayEdit} onChange={(e) => setReady(k, e.target.value.replace(/\D/g, '').slice(0, 5))} /></label>
        ))}
        {mayEdit && dirty && <button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button>}
        {msg && !tab && <span className={msg === 'Saved' ? 'dr-ok' : 'dr-bad'}>{msg}</span>}
      </div>
      {open && (
        <ListBox
          title={open === 'month' ? `${MONTHS[+d.day.slice(5, 7) - 1]} joinings` : (tiles.find(([k]) => k === open) || [])[1] || ''}
          details={candDetails(list, { iv: ['ivDone', 'ivTom'].includes(open) })}
          onClose={() => setOpen('')}
        >
          {!list.length && <div className="dr-soft">{open === 'white' ? 'White start answers are not in TeamLink: type them here.' : 'Nothing in TeamLink for this day.'}</div>}
          {open !== 'month' && area('Add what is not in TeamLink (one per line, end with “- 3” for three)', typed.lines[open], (v) => setLine(open, v), 3, 'General Medicine, Professor, Apollo University - 1')}
          {mayEdit && dirty && <div className="dr-bar"><button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button></div>}
          {msg && <span className={msg === 'Saved' ? 'dr-ok' : 'dr-bad'}>{msg}</span>}
        </ListBox>
      )}
      <div className="dr-bar">
        <Tab k="cands" tab={tab} setTab={setTab}>{`Will join and processing (${d.seats.reduce((t, s) => t + s.willJoin.length + s.processing.length, 0)})`}</Tab>
        <Tab k="camp" tab={tab} setTab={setTab}>Campaigns and responses</Tab>
        <Tab k="calls" tab={tab} setTab={setTab}>Calls</Tab>
        {!med && <Tab k="ready" tab={tab} setTab={setTab}>Immediate profiles</Tab>}
        {med && <Tab k="work" tab={tab} setTab={setTab}>Work done today</Tab>}
        {mayEdit && dirty && <button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button>}
        {msg && <span className={msg === 'Saved' ? 'dr-ok' : 'dr-bad'}>{msg}</span>}
        {!mayEdit && <span className="dr-soft">You are only viewing this report.</span>}
        <button type="button" className="link-btn" onClick={reload}>Refresh</button>
      </div>
      {tab === 'cands' && (
        <div className="dr-box">
          <div className="dr-bar">
            {d.seats.map((s) => (
              <button key={s.id} type="button" className={`btn btn-sm${seat === s.id ? ' btn-primary' : ''}`} aria-pressed={seat === s.id} onClick={() => setSeat(seat === s.id ? '' : s.id)}>
                {s.label} · {s.name} ({s.willJoin.length + s.processing.length})
              </button>
            ))}
          </div>
          <div className="dr-bar"><CopyBtn label="Copy candidates" make={() => candText(d, typed)} /></div>
          {!seat && <div className="dr-soft">Pick a recruiter to see their will-joins and the profiles in process.</div>}
          {d.seats.filter((s) => s.id === seat).map((s) => (
            <Fragment key={s.id}>
              <CandRows title="Will join" list={s.willJoin} />
              <CandRows title="Processing" list={s.processing} />
              {!s.willJoin.length && !s.processing.length && <div className="dr-soft">Nobody in process in TeamLink.</div>}
              {area('Add a candidate who is not in TeamLink', (typed.work[s.id] || {}).cands, (v) => setWork(s.id, 'cands', v), 3)}
            </Fragment>
          ))}
        </div>
      )}
      {tab === 'camp' && (
        <div className="dr-box">
          <div className="dr-bar"><CopyBtn label="Copy campaigns and responses" make={() => answersText(d, typed, (camps && camps.list) || [])} /></div>
          <Campaigns c={camps} whoHead="Recruiter" who={(x) => x.seat || x.by} />
          <div className="dr-sub">Responses</div>
          <NumGrid seats={d.seats} cols={ANSWERS} typed={typed} setWork={setWork} mayEdit={mayEdit} extra={{ head: 'Replied (TeamLink)', of: (s) => ((camps && camps.list) || []).filter((c) => c.userId === s.id).reduce((n, c) => n + c.replied, 0) }} />
          <div className="dr-3">{d.seats.map((s) => <div key={s.id}>{area(`${s.label}: who is interested`, (typed.work[s.id] || {}).respNote, (v) => setWork(s.id, 'respNote', v), 2, 'M.Tech CSE - 1')}</div>)}</div>
        </div>
      )}
      {tab === 'calls' && (
        <div className="dr-box">
          <CallsSheet d={d} typed={typed} setWork={mayEdit ? setWork : null} />
        </div>
      )}
      {tab === 'ready' && (
        <div className="dr-box">
          <div className="dr-bar"><CopyBtn label="Copy immediate profiles" make={() => readyText(d, typed)} /><span className="dr-soft">The grey number is TeamLink’s own count. Type over it only if it is different.</span></div>
          <div className="dr-form">
            {READY.map(([k, l]) => <label key={k}>{l}<input type="text" inputMode="numeric" value={has((typed.ready || {})[k]) ? typed.ready[k] : ''} placeholder={String((d.ready || {})[k] || 0)} readOnly={!mayEdit} onChange={(e) => setReady(k, e.target.value.replace(/\D/g, '').slice(0, 5))} /></label>)}
          </div>
        </div>
      )}
      {tab === 'work' && (
        <div className="dr-box">
          <div className="dr-bar"><CopyBtn label="Copy work report" make={() => workText(d, typed)} /></div>
          {d.seats.map((s) => {
            const w = typed.work[s.id] || {};
            const did = [['added', 'added'], ['shared', 'shared'], ['calls', 'calls'], ['whatsapp', 'WhatsApp'], ['mails', 'mails']].map(([k, l]) => `${s.did[k]} ${l}`).join(' · ');
            const count = (k, l) => <label className="dr-count">{l} <input type="number" min="0" value={w[k] || ''} onChange={(e) => setWork(s.id, k, e.target.value)} readOnly={!mayEdit} /></label>;
            return (
              <div key={s.id} className="dr-seat">
                <div className="dr-sub">{s.label} · {s.name} <span className="dr-soft">In TeamLink: {did}</span></div>
                <div className="dr-3">
                  <div>{area('First session', w.first, (v) => setWork(s.id, 'first', v))}{count('firstCount', 'Total count')}</div>
                  <div>{area('Second session', w.second, (v) => setWork(s.id, 'second', v))}{count('secondCount', 'Total count')}</div>
                  <div>{area('Tomorrow', w.next, (v) => setWork(s.id, 'next', v))}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---- the BDE team lead ---------------------------------------------------------------------------------------------------------------------
const COLS = [
  ['iv', 'Interviews'], ['req', 'Requirements brought'], ['agr', 'Agreements brought'], ['proc', 'Agreements on process', 1], ['yes', 'Interested', 1], ['no', 'Not interested'],
  ['none', 'No profiles', 1], ['sel', 'Selected'], ['join', 'Joinings'], ['rej', 'Rejected'], ['drop', 'Dropped'], ['calls', 'Calls'],
];
const DAYCOLS = COLS.filter(([k, , now]) => !now && k !== 'no');
const CELL_WORD = Object.fromEntries(COLS.map(([k, l]) => [k, l]));
export const presets = (t) => {
  const mon = plus(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
  return [['Today', t, t], ['Yesterday', plus(t, -1), plus(t, -1)], ['This week', mon, t], ['This month', `${t.slice(0, 7)}-01`, t]];
};

export function bdeText(d, people) {
  const one = d.from === d.to ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`;
  const word = d.from === d.to && d.from === d.today ? 'Today' : 'Total';
  return groupBy(people, (p) => p.dept).map(([dept, ps]) => {
    const ids = new Set(ps.map((p) => p.id));
    const it = (m) => d.items.filter((x) => x.m === m && ids.has(x.b));
    const sum = (k) => d.typed.filter((x) => ids.has(x.b)).reduce((t, x) => t + x[k], 0);
    const lead = (via) => d.agreements.filter((a) => ids.has(a.b) && a.status === 'Interested' && a.via === via && a.statusOn >= d.from && a.statusOn <= d.to);
    const names = (l) => l.map((a) => `${a.name}${a.note ? ` - ${a.note}` : ''}`);
    const iv = it('iv');
    const out = [`*${dept} Team Report (${one}) ${ps.map((p) => p.name).join(', ')}*`, ''];
    const agr = it('agr');
    out.push(`${word} Agreement - ${agr.length}`, ...agr.map((x) => x.t), '');
    const req = it('req');
    out.push(`${word} Requirements - ${req.length}`, ...groupBy(req, (x) => x.c).map(([c, l]) => `${c} - ${l.length}`), '');
    out.push(`Total Interview - ${iv.length}`);
    groupBy(iv, (x) => x.c).forEach(([c, l]) => {
      const done = l.filter((x) => !['Not yet held', 'Did not attend'].includes(x.n)).length;
      out.push('', `*${c}*`, `Scheduled - ${l.length}   Completed - ${done}`, ...ivLines(l, (x) => x.n));
    });
    out.push('', `Waiting for feedback - ${iv.filter((x) => x.n === 'Waiting for feedback').length}`, `Selected - ${it('sel').length}`, `Rejected - ${it('rej').length}`);
    const [m, w] = [lead('Mail'), lead('WhatsApp')];
    out.push('', `Shared Details through Mail - ${sum('mail')}`, `Interested - ${m.length}`, ...names(m), '', `Shared Details through Whatsapp - ${sum('wa')}`, `Interested - ${w.length}`, ...names(w), '');
    const j = it('join');
    out.push(`${word} Joining - ${j.length}`, ...groupBy(j, (x) => x.c).map(([c, l]) => `${c} - ${l.length}`), '', `Calls Done = ${sum('calls')}`);
    return out.join('\n');
  }).join('\n\n');
}

const BLANK = { name: '', bdeId: '', status: 'Interested', via: '', expectedOn: '', note: '' };
function Agreements({ d, list, people, nameOf, mayEdit, onSaved }) {
  const [ed, setEd] = useState(null); // null | the line being added or changed
  const [err, setErr] = useState('');
  const put = async (body) => {
    setErr('');
    try { await api.put(URL, { what: 'agreement', ...body }); setEd(null); onSaved(); } catch (e) { setErr(fail(e, 'It could not be saved.')); }
  };
  const save = () => {
    const c = d.clients.find((x) => x.name.trim().toLowerCase() === ed.name.trim().toLowerCase());
    put({ id: ed.id || undefined, clientId: ed.clientId || (c && c.id) || undefined, name: ed.name, bdeId: ed.bdeId, status: ed.status, via: ed.via, expectedOn: ed.expectedOn, note: ed.note });
  };
  const old = (d.oldUnsigned || []).filter((c) => c.jobs && people.some((p) => p.id === c.b || p.dept === c.dept));
  const set = (k) => (e) => setEd({ ...ed, [k]: e.target.value });
  return (
    <div className="dr-box">
      <div className="dr-bar">
        {mayEdit && !ed && <button type="button" className="btn btn-sm btn-primary" onClick={() => setEd({ ...BLANK, bdeId: people.length === 1 ? people[0].id : '' })}>+ Add agreement</button>}
        {err && <span className="dr-bad">{err}</span>}
      </div>
      {ed && (
        <div className="dr-form">
          <label>Company<input list="dr-clients" value={ed.name} onChange={set('name')} readOnly={!!ed.clientId} autoFocus /></label>
          <datalist id="dr-clients">{d.clients.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          <label>BDE<select value={ed.bdeId || ''} onChange={set('bdeId')}><option value="">Pick</option>{d.team.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.dept})</option>)}</select></label>
          <label>Status<select value={ed.status} onChange={set('status')}>{d.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Details shared by<select value={ed.via || ''} onChange={set('via')}><option value="">—</option>{['Mail', 'WhatsApp', 'Call', 'Meeting'].map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Expected to confirm on<input type="date" value={ed.expectedOn || ''} onChange={set('expectedOn')} /></label>
          <label className="dr-wide">Note / reason<input value={ed.note || ''} onChange={set('note')} /></label>
          <span className="dr-bar">
            <button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button>
            <button type="button" className="btn btn-sm" onClick={() => { setEd(null); setErr(''); }}>Cancel</button>
            {ed.id && <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm(`Remove ${ed.name} from this list?`)) put({ id: ed.id, remove: true }); }}>Remove</button>}
          </span>
        </div>
      )}
      <div className="dr-scroll">
        <table className="dr-t">
          <thead><tr><th>Company</th><th>BDE</th><th>Status</th><th>Days so far</th><th>Expected to confirm</th><th>Note / reason</th>{mayEdit && <th />}</tr></thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id || a.clientId}>
                <td>{a.clientId ? <Link to={`/clients/${a.clientId}`}>{a.name}</Link> : a.name}{a.jobs ? <div className="dr-soft">{a.jobs} open {a.jobs === 1 ? 'requirement' : 'requirements'}, agreement not signed</div> : null}</td>
                <td>{nameOf(a.b)}</td>
                <td className="dr-nw">{a.status}{a.via ? <div className="dr-soft">{a.via}</div> : null}</td>
                <td className="dr-nw">{days(a.days)}<div className="dr-soft">since {nice(a.since)}</div></td>
                <td className="dr-nw">{a.expectedOn ? <>{nice(a.expectedOn)}{['Interested', 'On process'].includes(a.status) && <div className={a.left < 0 ? 'dr-bad' : 'dr-soft'}>{a.left < 0 ? `${days(-a.left)} late` : a.left === 0 ? 'today' : `${days(a.left)} left`}</div>}</> : <span className="dr-soft">not entered</span>}</td>
                <td className="dr-note">{a.note}</td>
                {mayEdit && <td><button type="button" className="btn btn-sm" onClick={() => setEd({ ...BLANK, ...a, bdeId: a.b || '' })}>Change</button></td>}
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="dr-soft">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="dr-soft">On process: from the day a new client says interested until the agreement is signed.</div>
      {old.length > 0 && (
        <details className="dr-soft">
          <summary>{old.length} old {old.length === 1 ? 'client works' : 'clients work'} with us without a signed agreement in TeamLink (not counted above)</summary>
          {old.map((c) => <div key={c.id}><Link to={`/clients/${c.id}`}>{c.name}</Link> · {nameOf(c.b)} · {c.jobs} open</div>)}
        </details>
      )}
    </div>
  );
}

const REASONS = ['Candidates not available', 'Salary is low', 'Location problem', 'Recruiters are not working on it', 'Waiting for the client', 'Requirement on hold'];
function NoProfile({ list, nameOf, mayEdit }) {
  const [vals, setVals] = useState({});
  const [said, setSaid] = useState({});
  const [q, setQ] = useState('');
  const save = async (r) => {
    const v = vals[r.id];
    if (v === undefined || v === (r.saved !== undefined ? r.saved : r.reason)) return;
    try { await api.put(URL, { what: 'noprofile', requirementId: r.id, reason: v }); r.saved = v; setSaid((s) => ({ ...s, [r.id]: 'Saved' })); } catch (e) { setSaid((s) => ({ ...s, [r.id]: fail(e, 'Not saved') })); } // eslint-disable-line no-param-reassign
  };
  const shown = list.filter((r) => !q.trim() || `${r.t} ${r.c} ${r.why} ${r.reason}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="dr-box">
      <div className="dr-bar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search requirement or client" aria-label="Search" />
        <span className="dr-soft">{shown.length} open requirements with no profile now. “In TeamLink” is worked out by itself; type the real reason if it is different.</span>
      </div>
      <datalist id="dr-reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      <div className="dr-scroll dr-tall">
        <table className="dr-t">
          <thead><tr><th>Requirement</th><th>Client</th><th>BDE</th><th>Open since</th><th>In TeamLink</th><th>Reason</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/requirements/${r.id}`}>{r.t}</Link></td>
                <td>{r.c}</td>
                <td>{nameOf(r.b)}</td>
                <td className="dr-nw">{days(r.days)}</td>
                <td>{r.why}</td>
                <td className="dr-why">
                  {mayEdit ? <input list="dr-reasons" value={vals[r.id] !== undefined ? vals[r.id] : r.reason} placeholder="Type the reason" onChange={(e) => setVals({ ...vals, [r.id]: e.target.value })} onBlur={() => save(r)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} aria-label={`Reason: ${r.t}`} /> : r.reason}
                  {said[r.id] ? <div className={said[r.id] === 'Saved' ? 'dr-ok' : 'dr-bad'}>{said[r.id]}</div> : r.reasonBy ? <div className="dr-soft">{r.reasonBy}, {nice(r.reasonOn)}</div> : null}
                </td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="dr-soft">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Typed({ d, people, mayEdit, onSaved }) {
  const [vals, setVals] = useState({});
  const [msg, setMsg] = useState('');
  const day = d.from;
  useEffect(() => { setVals({}); setMsg(''); }, [day]);
  const F = [['calls', 'Calls done'], ['mail', 'Details by mail'], ['wa', 'Details by WhatsApp']];
  const of = (id) => d.typed.find((x) => x.b === id && x.d === day) || {};
  const save = async () => {
    setMsg('');
    try { await Promise.all(Object.entries(vals).map(([bdeId, v]) => api.put(URL, { what: 'bde', bdeId, day, ...v }))); setMsg('Saved'); setVals({}); onSaved(); } catch (e) { setMsg(fail(e, 'It could not be saved.')); }
  };
  if (d.from !== d.to) return <div className="dr-box dr-soft">Pick one day (Today or Yesterday) to type the calls of that day.</div>;
  return (
    <div className="dr-box">
      <div className="dr-scroll">
        <table className="dr-t">
          <thead><tr><th>BDE ({nice(day)})</th>{F.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td>{p.name}<div className="dr-soft">{p.dept}</div></td>
                {F.map(([k, l]) => {
                  const v = vals[p.id] && vals[p.id][k] !== undefined ? vals[p.id][k] : (of(p.id)[k] || '');
                  return <td key={k}><input type="number" min="0" className="dr-n" value={v} readOnly={!mayEdit} aria-label={`${p.name}: ${l}`} onChange={(e) => setVals({ ...vals, [p.id]: { ...(vals[p.id] || {}), [k]: e.target.value } })} /></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dr-bar">
        {mayEdit && Object.keys(vals).length > 0 && <button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button>}
        {msg && <span className={msg === 'Saved' ? 'dr-ok' : 'dr-bad'}>{msg}</span>}
      </div>
    </div>
  );
}

export function BdeDay({ d, range, setRange, reload, mayEdit, asUser, fixed = false }) {
  const [dept, setDept] = useState('');
  const [view, setView] = useState('bde');
  const [cell, setCell] = useState(null); // { m, b, day }: the number that was clicked
  const [tab, setTab] = useState('');
  useEffect(() => { setCell(null); }, [range.from, range.to, dept, view]);
  const camps = useCampaigns(tab === 'camp', d.from, d.to, asUser);
  const people = d.team.filter((p) => !dept || dept.split(',').includes(p.dept));
  const inDept = (x) => !dept || dept.split(',').includes(x.dept);
  const nameOf = (id) => (d.team.find((p) => p.id === id) || {}).name || 'No BDE named';
  const agr = d.agreements.filter(inDept);
  const none = d.noProfile.filter(inDept);
  const inDays = (s) => s >= d.from && s <= d.to;
  const rowsOf = (m, has) => {
    if (m === 'proc') return agr.filter((a) => ['Interested', 'On process'].includes(a.status) && has(a)); // until it is signed
    if (m === 'yes') return agr.filter((a) => a.status === 'Interested' && has(a));
    if (m === 'no') return agr.filter((a) => a.status === 'Not interested' && inDays(a.statusOn) && has(a));
    if (m === 'none') return none.filter(has);
    return d.items.filter((x) => x.m === m && inDept(x) && has(x));
  };
  const val = (m, has) => (m === 'calls' ? d.typed.filter((x) => people.some((p) => p.id === x.b) && has(x)).reduce((t, x) => t + x.calls, 0) : rowsOf(m, has).length);
  // anything whose client is in no BDE's name, so the total is always the whole
  const loose = (x) => !d.team.some((p) => p.id === x.b);
  const hasLoose = COLS.some(([m]) => m !== 'calls' && val(m, loose));
  const rows = [...people.map((p) => ({ key: p.id, dept: p.dept, name: p.name, has: (x) => x.b === p.id })), ...(hasLoose ? [{ key: 'loose', dept: '', name: 'No BDE named', has: loose }] : [])];
  const click = (m, key, has, title) => {
    if (m === 'calls') { setCell(null); setTab('typed'); return; }
    setTab('');
    setCell(cell && cell.m === m && cell.key === key ? null : { m, key, has, title });
  };
  const Cell = ({ m, k, has, title }) => {
    const v = val(m, has);
    if (!v) return <td className="dr-num dr-zero">–</td>;
    return <td className="dr-num"><button type="button" className={`dr-cell${cell && cell.m === m && cell.key === k ? ' on' : ''}`} onClick={() => click(m, k, has, title)}>{v}</button></td>;
  };
  const dayRows = useMemo(() => {
    const keys = new Set();
    d.items.filter(inDept).forEach((x) => keys.add(`${x.d}|${x.b || ''}`));
    d.typed.filter((x) => people.some((p) => p.id === x.b) && x.calls).forEach((x) => keys.add(`${x.d}|${x.b}`));
    const order = new Map(d.team.map((p, i) => [p.id, i]));
    return [...keys].map((k) => { const [day, b] = k.split('|'); return { k, day, b }; }).sort((x, y) => y.day.localeCompare(x.day) || (order.has(x.b) ? order.get(x.b) : 99) - (order.has(y.b) ? order.get(y.b) : 99));
  }, [d, dept]); // eslint-disable-line react-hooks/exhaustive-deps
  const detail = cell ? rowsOf(cell.m, cell.has) : [];
  const depts = [...new Set(d.team.map((p) => p.dept))];
  return (
    <section className="dr">
      <div className="dr-head">
        <h3>{fixed ? 'BDE wise' : 'BDE team report'}</h3>
        <div className="dr-bar">
          {!fixed && presets(istToday()).map(([l, f, t]) => <button key={l} type="button" className={`btn btn-sm${range.from === f && range.to === t ? ' btn-primary' : ''}`} onClick={() => setRange({ from: f, to: t })}>{l}</button>)}
          {!fixed && <><label className="dr-soft">From <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
          <label className="dr-soft">To <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></label></>}
          <MultiSelect label="Department" allLabel="All departments" value={dept} onChange={setDept} options={depts.map((x) => ({ value: x, label: x }))} />
          {!fixed && <CopyBtn label="Copy for WhatsApp" make={() => bdeText(d, people)} />}
        </div>
      </div>
      <div className="dr-bar">
        <button type="button" className={`btn btn-sm${view === 'bde' ? ' btn-primary' : ''}`} onClick={() => setView('bde')}>By BDE</button>
        <button type="button" className={`btn btn-sm${view === 'day' ? ' btn-primary' : ''}`} onClick={() => setView('day')}>By date</button>
        <span className="dr-soft">Click a number to see the list.</span>
        <button type="button" className="link-btn" onClick={reload}>Refresh</button>
      </div>
      <div className={`dr-scroll${view === 'day' ? ' dr-tall' : ''}`}>
        {view === 'bde' ? (
          <table className="dr-t">
            <thead><tr><th>Department</th><th>BDE</th>{COLS.map(([k, l, now]) => <th key={k} className="dr-num">{l}{now ? <div className="dr-soft">now</div> : null}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td>{i && rows[i - 1].dept === r.dept ? '' : r.dept}</td>
                  <td className="dr-nw">{r.name}</td>
                  {COLS.map(([m]) => <Cell key={m} m={m} k={r.key} has={r.has} title={r.name} />)}
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}>Total</td>{COLS.map(([m]) => <Cell key={m} m={m} k="all" has={() => true} title="All BDEs" />)}</tr></tfoot>
          </table>
        ) : (
          <table className="dr-t">
            <thead><tr><th>Date</th><th>Department</th><th>BDE</th>{DAYCOLS.map(([k, l]) => <th key={k} className="dr-num">{l}</th>)}</tr></thead>
            <tbody>
              {dayRows.map((r, i) => {
                const p = d.team.find((x) => x.id === r.b);
                const has = (x) => x.d === r.day && (x.b || '') === r.b;
                return (
                  <tr key={r.k}>
                    <td className="dr-nw">{i && dayRows[i - 1].day === r.day ? '' : dmy(r.day)}</td>
                    <td>{p ? p.dept : ''}</td>
                    <td className="dr-nw">{p ? p.name : 'No BDE named'}</td>
                    {DAYCOLS.map(([m]) => <Cell key={m} m={m} k={r.k} has={has} title={`${p ? p.name : 'No BDE named'}, ${nice(r.day)}`} />)}
                  </tr>
                );
              })}
              {!dayRows.length && <tr><td colSpan={DAYCOLS.length + 3} className="dr-soft">Nothing in these days.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {cell && ['proc', 'yes', 'no', 'none'].includes(cell.m) && (
        <Popup title={`${CELL_WORD[cell.m]}: ${cell.title}`} note={`${detail.length} in total`} onClose={() => setCell(null)}>
          <div className="dr rp-more">
            {cell.m === 'none' ? <NoProfile list={detail} nameOf={nameOf} mayEdit={mayEdit} /> : <Agreements d={d} list={detail} people={people} nameOf={nameOf} mayEdit={mayEdit} onSaved={reload} />}
          </div>
        </Popup>
      )}
      {cell && !['proc', 'yes', 'no', 'none'].includes(cell.m) && (
        <ListBox
          title={`${CELL_WORD[cell.m]}: ${cell.title}`}
          details={{
            head: [cell.m === 'req' ? 'Requirement' : cell.m === 'agr' ? 'Client' : 'Candidate', ...(cell.m !== 'agr' ? ['Client'] : []), 'BDE', 'Status', 'Date'],
            rows: [...detail].sort((a, b) => b.d.localeCompare(a.d)).map((x) => ({ key: x.to, cells: [{ text: x.t, to: x.to, small: x.s }, ...(cell.m !== 'agr' ? [x.c] : []), nameOf(x.b), pill(x.n), dmy(x.d)] })),
          }}
          onClose={() => setCell(null)}
        />
      )}
      <div className="dr-bar">
        <Tab k="agr" tab={tab} setTab={setTab}>{`Agreements (${agr.length})`}</Tab>
        <Tab k="none" tab={tab} setTab={setTab}>{`No profiles, with reason (${none.length})`}</Tab>
        <Tab k="typed" tab={tab} setTab={setTab}>Calls and details shared</Tab>
        <Tab k="camp" tab={tab} setTab={setTab}>WhatsApp campaigns</Tab>
      </div>
      {tab === 'agr' && <Agreements d={d} list={agr} people={people} nameOf={nameOf} mayEdit={mayEdit} onSaved={reload} />}
      {tab === 'none' && <NoProfile list={none} nameOf={nameOf} mayEdit={mayEdit} />}
      {tab === 'camp' && <div className="dr-box"><Campaigns c={camps} whoHead="BDE" who={(x) => x.by} dates={d.from !== d.to} /></div>}
      {tab === 'typed' && <Typed d={d} people={people} mayEdit={mayEdit} onSaved={reload} />}
    </section>
  );
}

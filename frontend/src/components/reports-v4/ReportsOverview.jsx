import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api';
import {
  KpiRow, KpiTile, Panel, Avatar, Icon, fmtNum, pctChange,
} from '../atskit/AtsKit.jsx';
import { DATE_RANGES, rangeDates } from '../ui/PageFilterBar.jsx';
import { plainWords } from '../ui/Guide.jsx';
import { TrendLines, FunnelShape } from './charts.jsx';
import './reportsV4.css';
import Modal from '../Modal.jsx';

// EVERY CLIENT FOLLOW-UP LINE behind the count (GET /client-followlog/overview?list=1): day, client, requirement, who, what was written
function ClientLinesModal({ params, title, onClose }) {
  const [st, setSt] = useState({ data: null, error: '' });
  useEffect(() => {
    let live = true;
    api.get('/client-followlog/overview', { params: { ...params, list: '1' } })
      .then((r) => { if (live) setSt({ data: r.data, error: '' }); })
      .catch((e) => { if (live) setSt({ data: null, error: e.response?.data?.error || 'Could not load the list.' }); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data;
  return (
    <Modal title={title} size="lg" onClose={onClose}>
      {st.error && <div className="notice red">{st.error}</div>}
      {!d && !st.error && <div className="small-muted">Loading…</div>}
      {d && (
        <>
          <div className="small-muted" style={{ marginBottom: 8 }}>{`${fmtNum(d.total)} lines on ${fmtNum(d.clientsWithLines)} clients · ${fmtNum(d.fromSheets)} from the BDE sheets, ${fmtNum(d.written)} written in TeamLink${d.capped ? ' · the newest 1,000 shown' : ''}`}</div>
          <div style={{ overflow: 'auto', maxHeight: '65vh' }}>
            <table className="ak-table rv4-table rv4-fu-table">
              <thead><tr><th>Day</th><th>Client</th><th>Requirement</th><th>Who</th><th>What was written</th></tr></thead>
              <tbody>
                {d.rows.map((r, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <tr key={i}>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.when}</td>
                    <td><a href={`/clients/${r.clientId}?tab=followups`} target="_blank" rel="noreferrer">{r.client}</a></td>
                    <td>{r.requirement || '—'}</td>
                    <td>{r.byName || (r.fromSheet ? 'From the sheet' : '—')}</td>
                    <td className="rv4-fu-text">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

// THE RECORDS BEHIND A FOLLOW-UP NUMBER (founder 2026-12-07: "where is the followups text & followups?"): GET /ats-report-pack/facts -
// who, which candidate, which requirement, what was written, when. Same period and filters as the panel.
function FactsModal({ params, metric, title, onClose }) {
  const [st, setSt] = useState({ data: null, error: '' });
  useEffect(() => {
    let live = true;
    api.get('/ats-report-pack/facts', { params: { ...params, unit: '__total__', metric } })
      .then((r) => { if (live) setSt({ data: r.data, error: '' }); })
      .catch((e) => { if (live) setSt({ data: null, error: e.response?.data?.error || 'Could not load the list.' }); });
    return () => { live = false; };
  }, [metric]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data;
  return (
    <Modal title={title} size="lg" onClose={onClose}>
      {st.error && <div className="notice red">{st.error}</div>}
      {!d && !st.error && <div className="small-muted">Loading…</div>}
      {d && (
        <>
          <div className="small-muted" style={{ marginBottom: 8 }}>{`${fmtNum(d.total)} · ${d.period ? d.period.label : ''}${d.capped ? ' · the first 1,000 shown' : ''}`}</div>
          {d.rows.length ? (
            <div style={{ overflow: 'auto', maxHeight: '65vh' }}>
              <table className="ak-table rv4-table rv4-fu-table">
                <thead><tr><th>When</th><th>Who</th><th>Candidate</th><th>Requirement</th><th>What was written</th></tr></thead>
                <tbody>
                  {d.rows.map((r, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <tr key={i}>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.when}</td>
                      <td>{r.person || '—'}{r.team ? <div className="small-muted">{r.team}</div> : null}</td>
                      <td>{r.candidateId ? <a href={`/candidates/${r.candidateId}`} target="_blank" rel="noreferrer">{r.candidate || 'Open'}</a> : (r.candidate || '—')}</td>
                      <td>{[r.job, r.client].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="rv4-fu-text">{r.detail || '—'}{r.imported ? <span className="small-muted"> (from a sheet)</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="ak-empty">Nothing in this period.</div>}
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// REPORTS & ANALYTICS — the overview on top of Reports -> ATS Reports
// (redesign 2026-10-08). PRESENTATION over EXISTING endpoints only:
//
//   GET /ats-reports/recruitment            KPI tiles, Department-wise, Key insights
//                                           (+ ?compare=month when the period is This month)
//   GET /ats-reports/recruitment?groupBy=tl       Team performance
//   GET /ats-reports/recruitment?groupBy=location Location-wise (job location)
//   GET /ats-reports/recruiters             Top performing recruiters (+ recruiters per TL)
//   GET /ats-reports/funnel                 Hiring funnel
//   GET /insights/ats                       Application trend (applications per day/week/month)
//   GET /ats-daily/month                    Interviews scheduled per day (trend, ranges up to a month)
//   GET /ats-daily/day                      Recent activity (today's recorded work)
//
// The server scopes every one of them by role; this screen never widens it.
// Every number that the report can list opens its list (the page's DrillModal).
// ---------------------------------------------------------------------------

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function useGet(url, params, enabled = true) {
  const key = url && enabled ? `${url}|${JSON.stringify(params || {})}` : '';
  const [st, setSt] = useState({ data: null, error: '', loading: !!key });
  useEffect(() => {
    if (!key) { setSt({ data: null, error: '', loading: false }); return undefined; }
    let live = true;
    setSt((s) => ({ ...s, loading: true, error: '' }));
    api.get(url, params ? { params } : undefined)
      .then((r) => { if (live) setSt({ data: r.data, error: '', loading: false }); })
      .catch((e) => {
        if (live) setSt({ data: null, error: e.response?.status === 403 ? 'This is not part of your role.' : 'Could not load this — try again later.', loading: false });
      });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

// A section of a report response, read defensively (the owner's server may
// send more columns): get(row, 'joined') by column key.
function sectionOf(data, id) {
  const s = data && Array.isArray(data.sections) ? data.sections.find((x) => x.id === id) : null;
  if (!s) return null;
  const idx = Object.fromEntries((s.columns || []).map((c, i) => [c.key, i]));
  const get = (r, k) => (idx[k] === undefined || !r || !r.c ? null : r.c[idx[k]]);
  return { ...s, rows: s.rows || [], get, has: (k) => idx[k] !== undefined };
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pctTxt = (v) => (v === null || v === undefined || v === '' ? '—' : `${v}%`);
const NOT_SET = '—';

// The trend's period for GET /insights/ats (it knows presets and custom
// ranges). "Any time" draws the last 12 months.
function trendParams(pf) {
  const map = { today: 'today', week: 'this_week', month: 'this_month' };
  const out = pf.department ? { department: pf.department } : {};
  if (map[pf.range]) return { ...out, range: map[pf.range] };
  if (pf.range === '30d' || pf.range === 'custom') {
    const d = rangeDates(pf.range, pf.from, pf.to);
    if (d.from && d.to) return { ...out, range: 'custom', from: d.from, to: d.to };
  }
  const now = new Date();
  return { ...out, range: 'custom', from: ymd(new Date(now.getFullYear(), now.getMonth() - 11, 1)), to: ymd(now), anyTime: '1' };
}

// ONE MEANING PER NUMBER (founder 2026-12-04, the Reports review: "Top Selected 386, Funnel Selected 1,764 ... add a clear metric definition: current
// stage / total historical / unique / date-period"): the cards are WHERE EACH APPLICATION IS NOW (the Candidates screen's steps); the funnel
// is how many EVER REACHED each step, so it is always bigger. Each card says which, and its tooltip gives the rule.
// THE CARDS ADD UP (founder Reports review 2026-12-07: "Cards kalipithe total match avvatledu"): the first row splits Applications into
// where each one is now, with nothing left over - Applications = In process + On hold + Joined + Dropped + Rejected (a person who joined
// and then left is Dropped). Each card's (i) gives its rule and the sum. The second row: steps inside In process, and other numbers.
const FORMULA = 'Applications = In process + Selected + On hold + Joined + Dropped + Rejected.';
const KPIS = [
  { key: 'applications', label: 'Applications', word: 'added in the dates', def: `Every application added in the dates picked (TeamLink ATS and Job Portal responses). ${FORMULA}`, icon: 'file', tone: 'blue' },
  { key: 'pipeline', label: 'In process', word: 'before a selection', def: `Applications still moving before a selection (the same as Active on Candidates and In process on the Dashboard). ${FORMULA}`, icon: 'users', tone: 'green' },
  { key: 'selectedNow', label: 'Selected', word: 'offer stage, not joined', def: `Selected, Offer or Offer accepted now - not joined yet. ${FORMULA}`, icon: 'check', tone: 'teal' },
  { key: 'hold', label: 'On hold', word: 'now', def: `Applications on hold now. ${FORMULA}`, icon: 'pause', tone: 'slate', bad: true },
  { key: 'joined', label: 'Joined', word: 'still working', def: `Applications that joined and have not left. ${FORMULA}`, icon: 'handshake', tone: 'green' },
  { key: 'dropped', label: 'Dropped', word: 'joined, then left', def: `Joined and then left (or did not continue). ${FORMULA}`, icon: 'x', tone: 'amber', bad: true },
  { key: 'rejected', label: 'Rejected', word: 'now', def: `Applications rejected, where they stand now. ${FORMULA}`, icon: 'x', tone: 'red', bad: true },
];
const KPIS2 = [
  { key: 'interview', label: 'At interview', word: 'step now', def: 'Inside In process: at an interview step now. The funnel counts everyone who ever reached an interview.', icon: 'calendar', tone: 'violet' },
  { key: 'req_open', label: 'Open requirements', word: 'live now', def: 'Requirements open now in your area.', icon: 'briefcase', tone: 'blue' },
  { key: 'conversion', label: 'Conversion', word: 'joined ÷ applications', def: 'Joined (still working) ÷ Applications.', icon: 'star', tone: 'teal', pct: true },
];

// ONE DATE CONTROL, DAYS AS dd/mm/yyyy (founder 2026-12-07: "mm/dd/yyyy US format ... single range picker ... Any time dropdown theeseyyi")
const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
function parseDmy(t) {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(t || '').trim());
  if (!m) return null;
  const v = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}
const istTodayYmd = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const fyStart = () => { const t = istTodayYmd(); const y = Number(t.slice(0, 4)); return Number(t.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`; };
const PICKS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['last_month', 'Last month'], ['this_quarter', 'This quarter'], ['fy', 'This FY'], ['', 'All time']];
function pickLabel(pf) {
  if (pf.range === 'custom') return pf.from === fyStart() && pf.to === istTodayYmd() ? 'This FY' : 'Custom';
  return (PICKS.find(([k]) => k === (pf.range || '')) || [null, 'Custom'])[1];
}
function DateRangePicker({ pf, setPf }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const d = rangeDates(pf.range, pf.from, pf.to);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setFrom(dmy(d.from)); setTo(dmy(d.to)); setErr(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const pick = (k) => {
    if (k === 'fy') setPf({ ...pf, range: 'custom', from: fyStart(), to: istTodayYmd() });
    else setPf({ ...pf, range: k, from: '', to: '' });
    setOpen(false);
  };
  const apply = () => {
    const f = parseDmy(from); const t = parseDmy(to);
    if (!f || !t) { setErr('Write both days as dd/mm/yyyy, for example 01/12/2026.'); return; }
    if (f > t) { setErr('The From day is after the To day.'); return; }
    setPf({ ...pf, range: 'custom', from: f, to: t }); setOpen(false);
  };
  const label = pickLabel(pf);
  return (
    <span className="rv4-drp" ref={ref}>
      <button type="button" className="rv4-btn rv4-drp-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Pick the dates">
        <Icon name="calendar" size={16} />
        <span>{label}{d.from ? ` · ${dmy(d.from)} – ${dmy(d.to || d.from)}` : ''}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <span className="rv4-drp-pop" role="dialog" aria-label="Dates">
          <span className="rv4-drp-presets">
            {PICKS.map(([k, l]) => <button key={k || 'all'} type="button" className={`rv4-drp-p${label === l ? ' on' : ''}`} onClick={() => pick(k)}>{l}</button>)}
          </span>
          <span className="rv4-drp-custom">
            <b>Custom</b>
            <label>From<input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To<input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} /></label>
            {err && <span className="rv4-drp-err">{err}</span>}
            <button type="button" className="rv4-btn rv4-btn-primary" onClick={apply}>Apply</button>
          </span>
        </span>
      )}
    </span>
  );
}
const NOT_RECORDED = (key, label) => key === NOT_SET || key === 'n:earlier recruiter' || /not recorded|unassigned/i.test(String(label || ''));

const ACT_ICON = {
  added: 'plus', calls: 'chat', mails: 'send', followUps: 'refresh', reviewed: 'file', sentTl: 'team', sentClient: 'send',
  interviews: 'calendar', attended: 'check', feedback: 'chat', offers: 'star', joined: 'handshake',
};
const ACT_TONE = ['violet', 'teal', 'amber', 'blue', 'pink', 'green'];

function NumBtn({ value, onClick, fmt = fmtNum }) {
  const v = num(value);
  if (!onClick || v <= 0) return <span>{value === null || value === undefined ? '—' : fmt(v)}</span>;
  return <button type="button" className="rv4-num-btn" onClick={onClick} title="Show who is behind this number">{fmt(v)}</button>;
}

function ExportMenu({ busy, onExport }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <span className="rv4-export" ref={ref}>
      <button type="button" className="rv4-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!!busy}
        title="Download the applications report for this period (Excel, PDF or CSV)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
        {busy ? 'Preparing…' : 'Export report'}
      </button>
      {open && (
        <span className="rv4-export-menu" role="menu">
          {[['xlsx', 'Excel (.xlsx)'], ['pdf', 'PDF'], ['csv', 'CSV']].map(([f, l]) => (
            <button key={f} type="button" role="menuitem" onClick={() => { setOpen(false); onExport(f); }}>{l}</button>
          ))}
        </span>
      )}
    </span>
  );
}

export default function ReportsOverview({
  pf, setPf, queryFor, cat, canExport, busy, onExport, onDrill, onOpen, children,
  filterBar = null, moreShowing = [], moreFilters = false, onClearMore = null,
}) {
  const allowed = !!(cat && cat.view);
  // THE PANELS ARE THE LEADS' (founder 2026-11-04: "ey role vallaki reports lo em vundalo, clear ga chusi modify cheyyu"): they read
  // the team-wide reports, which a BDE / BDE TL does not open - those logins get the hiring funnel and their own report cards,
  // never a panel that says "not part of your role".
  const can = (id) => !!cat && (!Array.isArray(cat.reports) || cat.reports.includes(id));
  const full = allowed && can('recruitment');
  const [error, setError] = useState('');
  const doExport = async (format) => { setError(''); const msg = await onExport(format); if (msg) setError(msg); };
  const hasDates = !!pf.range;
  const otherFilters = !!(pf.clientId || pf.recruiterId || pf.bdeId);
  // Refresh (2026-12-07: "Last updated + refresh"): a press reloads every panel
  const [tick, setTick] = useState(0);
  const rq = (q) => (tick ? `${q}${q ? '&' : ''}_r=${tick}` : q);

  // --- data (every call an existing endpoint; the server scopes it) --------
  // ▲▼ against the period just before (compare=prev) whenever dates are picked; over all time there is nothing before
  const qDept = rq(queryFor(hasDates ? { compare: 'prev' } : {}));
  const qTl = rq(queryFor({ groupBy: 'tl' }));
  const qLoc = rq(queryFor({ groupBy: 'location' }));
  const qPlain = rq(queryFor({}));
  const ttf = useGet(`/ats-reports/timetofill?${qPlain}`, null, allowed && can('timetofill'));
  const ivs = useGet(`/ats-reports/interviews?${qPlain}`, null, allowed && can('interviews'));
  const qToday = (() => { const p = new URLSearchParams(qPlain); p.set('range', 'today'); p.delete('from'); p.delete('to'); return p.toString(); })();
  const ivToday = useGet(`/ats-reports/interviews?${qToday}`, null, allowed && can('interviews'));
  const dept = useGet(`/ats-reports/recruitment?${qDept}`, null, full);
  const tl = useGet(`/ats-reports/recruitment?${qTl}`, null, full);
  const loc = useGet(`/ats-reports/recruitment?${qLoc}`, null, full);
  const recs = useGet(`/ats-reports/recruiters?${qPlain}`, null, full);
  const fun = useGet(`/ats-reports/funnel?${qPlain}`, null, allowed && can('funnel'));
  const anyTime = !pf.range;
  const dailyParams = pf.department ? { department: pf.department } : {};
  const today = useGet('/ats-daily/day', dailyParams, full);

  // THE TREND READS EVERY FILTER (founder 2026-12-07): GET /ats-reports/apptrend - applications added and interviews per day / week / month,
  // counted over the same rows as the cards (department, client, BDE, recruiter, team lead, location, source)
  const trend = useGet(`/ats-reports/apptrend?${qPlain}`, null, full);
  const trSec = sectionOf(trend.data, 'trend');
  const trBucket = trSec ? ((/by (day|week|month)/i.exec(String(trSec.title || '')) || [])[1] || 'month').toLowerCase() : 'month';
  const tr = trSec ? {
    bucket: trBucket, period: trend.data.period,
    rows: trSec.rows.map((r) => ({ key: r.key, label: String(r.c[0]), values: [num(trSec.get(r, 'applications')), num(trSec.get(r, 'interviews'))] })),
  } : null;

  const drill = (tab, query, section, row, col, title) => onDrill({ tab, query, section, row, col, title });

  // --- FOLLOW-UPS and the period's activity (founder 2026-12-07): the Team & person numbers (GET /ats-report-pack/report, summary) over the
  // page's dates, department and person. That report holds up to 13 months, so "All time" reads the last 13 months.
  const packDates = rangeDates(pf.range, pf.from, pf.to);
  const packAllTime = !packDates.from;
  const packParams = useMemo(() => {
    const t = istTodayYmd();
    const back = new Date(`${t}T00:00:00Z`); back.setUTCDate(back.getUTCDate() - 395);
    const p = { report: 'summary', view: 'department', range: 'custom', from: packDates.from || back.toISOString().slice(0, 10), to: packDates.to || t };
    const dep = String(pf.department || '').split(',').filter((v) => v && v !== '__none__');
    if (dep.length) p.department = dep.join(',');
    // the person picked on the bar: a recruiter or a BDE (founder 2026-12-07: "bde dhi filter pedithey - thanaki related ayina info mottham")
    const per = [...String(pf.recruiterId || '').split(','), ...String(pf.bdeId || '').split(',')].filter(Boolean).map((v) => (/^(u|n|id|name):/.test(v) ? v : `u:${v}`));
    if (per.length) p.person = per.join(',');
    if (tick) p._r = String(tick);
    return p;
  }, [packDates.from, packDates.to, pf.department, pf.recruiterId, pf.bdeId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const pack = useGet('/ats-report-pack/report', packParams, full);
  const fuLatest = useGet('/ats-report-pack/facts', { ...packParams, unit: '__total__', metric: 'fuEntered' }, full);
  const packCol = pack.data && Array.isArray(pack.data.columns) ? Object.fromEntries(pack.data.columns.map((c, i) => [c.key, i])) : {};
  const packN = (k) => (pack.data && Array.isArray(pack.data.total) && packCol[k] !== undefined ? num(pack.data.total[packCol[k]]) : null);
  const packLabel = (k) => (pack.data && packCol[k] !== undefined ? pack.data.columns[packCol[k]].label : k);
  const [facts, setFacts] = useState(null); // { metric, title }
  const packWhen = packAllTime ? 'last 13 months' : (pack.data && pack.data.period ? pack.data.period.label : '');
  const packNotApplied = !!(pf.clientId || moreFilters);
  // THE BDE'S CLIENT FOLLOW-UPS (founder 2026-12-07): every line on the clients in view - the BDE sheets' lines and the written ones
  const clParams = useMemo(() => {
    const p = { from: packParams.from, to: packParams.to };
    if (pf.bdeId) p.bde = pf.bdeId;
    if (pf.department) p.department = pf.department;
    if (pf.clientId) p.clientId = pf.clientId;
    if (tick) p._r = String(tick);
    return p;
  }, [packParams.from, packParams.to, pf.bdeId, pf.department, pf.clientId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const clLog = useGet('/client-followlog/overview', clParams, full);
  const [clList, setClList] = useState(false);

  // --- KPI tiles --------------------------------------------------------------
  const d = dept.data;
  const cmp = d && d.compare;
  const periodLabel = d ? (cmp ? cmp.label : (d.period && d.period.label)) : '';
  const tileSub = ((DATE_RANGES.find(([k]) => k === (pf.range || '')) || [])[1] || '').replace('Any time', 'All time') || undefined;
  const tileOf = (k) => (d && Array.isArray(d.tiles) ? d.tiles.find((t) => t.key === k) : null);

  // --- rows ------------------------------------------------------------------
  const deptSec = sectionOf(d, 'recruitment');
  const deptRows = deptSec ? [...deptSec.rows].sort((a, b) => num(deptSec.get(b, 'applications')) - num(deptSec.get(a, 'applications'))) : [];
  const recSec = sectionOf(recs.data, 'recruiters');
  const recAll = recSec ? recSec.rows.filter((r) => num(recSec.get(r, 'candidates')) > 0) : [];
  // RANKING (founder 2026-12-07): people only - "Earlier recruiter (not recorded)" / Unassigned are a line of their own, never #1;
  // sorted by Joined, then Conversion, among recruiters with at least MIN_APPS applications
  const MIN_APPS = 20;
  const recRows = recAll.filter((r) => !NOT_RECORDED(r.key, r.c[0]));
  const notRec = recAll.filter((r) => NOT_RECORDED(r.key, r.c[0]));
  const notRecApps = notRec.reduce((n, r) => n + num(recSec.get(r, 'candidates')), 0);
  const notRecJoined = notRec.reduce((n, r) => n + num(recSec.get(r, 'joined')), 0);
  const topRecs = recRows.filter((r) => num(recSec.get(r, 'candidates')) >= MIN_APPS).sort((a, b) => (num(recSec.get(b, 'joined')) - num(recSec.get(a, 'joined')))
    || (num(recSec.get(b, 'conv')) - num(recSec.get(a, 'conv')))
    || (num(recSec.get(b, 'candidates')) - num(recSec.get(a, 'candidates')))).slice(0, 5);
  const recsPerTl = useMemo(() => {
    const m = new Map();
    if (recSec && recSec.has('tl')) recRows.forEach((r) => { const t = recSec.get(r, 'tl'); if (t && t !== NOT_SET) m.set(t, (m.get(t) || 0) + 1); });
    return m;
  }, [recs.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const tlSec = sectionOf(tl.data, 'recruitment');
  // EVERY team lead + "Unassigned / No team lead" + Total, so the table adds up to Applications (founder 2026-12-07); Interview and
  // Joined both "ever reached" (everIv / everJoined), so Joined never passes Interview
  const tlRows = tlSec ? tlSec.rows.filter((r) => num(tlSec.get(r, 'applications')) > 0)
    .sort((a, b) => (a.key === NOT_SET) - (b.key === NOT_SET) || num(tlSec.get(b, 'applications')) - num(tlSec.get(a, 'applications'))) : [];
  const tlIv = tlSec && tlSec.has('everIv') ? 'everIv' : 'interview';
  const tlJoined = tlSec && tlSec.has('everJoined') ? 'everJoined' : 'joined';
  const tlTotal = tlSec && Array.isArray(tlSec.total) ? { key: '__total__', c: tlSec.total } : null;
  const convOf = (j, a) => (num(a) ? `${Math.round((num(j) / num(a)) * 1000) / 10}%` : '—');
  const locSec = sectionOf(loc.data, 'recruitment');
  const locAll = locSec ? locSec.rows.filter((r) => num(locSec.get(r, 'applications')) > 0).sort((a, b) => num(locSec.get(b, 'applications')) - num(locSec.get(a, 'applications'))) : [];
  const locTotal = locAll.reduce((n, r) => n + num(locSec.get(r, 'applications')), 0);
  const locTop = locAll.slice(0, locAll.length > 5 ? 4 : 5);
  const locRest = locAll.slice(locTop.length).reduce((n, r) => n + num(locSec.get(r, 'applications')), 0);
  // "Location not set" over 10% is a data gap: a Fix data link opens those applications (founder 2026-12-07)
  const locNone = locAll.find((r) => r.key === NOT_SET);
  const locNonePct = locNone && locTotal ? Math.round((num(locSec.get(locNone, 'applications')) / locTotal) * 100) : 0;
  const funSec = sectionOf(fun.data, 'funnel');
  // the extra cards (2026-12-07): pending feedback, today's interviews, average days to fill
  const tOf = (st, k) => (st.data && Array.isArray(st.data.tiles) ? st.data.tiles.find((t) => t.key === k) : null);
  const extra = [
    { key: 'feedback', label: 'Pending feedback', word: 'interviews waiting', tile: tOf(ivs, 'feedback'), st: ivs, tab: 'interviews', q: qPlain, icon: 'chat', tone: 'amber', bad: true, def: 'Interviews marked "waiting for feedback" in the dates picked.' },
    { key: 'total', label: "Today's interviews", word: 'today', tile: tOf(ivToday, 'total'), st: ivToday, tab: 'interviews', q: qToday, icon: 'calendar', tone: 'violet', def: 'Interviews on today\'s date in your area.' },
    { key: 'avg', label: 'Avg time to hire', word: 'days, added → joined', tile: tOf(ttf, 'avg'), st: ttf, icon: 'clock', tone: 'teal', def: 'Average days from the requirement being added to the person joining, for people who joined in the dates picked.' },
  ];

  // --- trend series ------------------------------------------------------------------
  const trendLabels = tr ? tr.rows.map((r) => r.label) : [];
  const trendSeries = tr ? [
    { name: 'Applications', tone: 'blue', values: tr.rows.map((r) => num(r.values && r.values[0])) },
    { name: 'Interviews', tone: 'violet', values: tr.rows.map((r) => num(r.values && r.values[1])) },
  ] : [];
  const trendEmpty = tr && trendSeries.every((s) => s.values.every((v) => !v));
  // the last point is still running (this month / week / today so far): dashed, "so far" (founder 2026-12-07)
  const lastKey = tr && tr.rows.length ? String(tr.rows[tr.rows.length - 1].key) : '';
  const todayKey = istTodayYmd();
  const trendPartial = !!lastKey && (tr.bucket === 'month' ? lastKey === todayKey.slice(0, 7) : tr.bucket === 'day' ? lastKey === todayKey : lastKey <= todayKey && todayKey < (() => { const e = new Date(`${lastKey}T00:00:00Z`); e.setUTCDate(e.getUTCDate() + 7); return e.toISOString().slice(0, 10); })());
  // the data starts later than the chart: say from when
  const firstIdx = tr ? tr.rows.findIndex((r) => num(r.values && r.values[0]) > 0) : -1;
  const dataFrom = firstIdx > 0 ? tr.rows[firstIdx].label : '';
  // A point on the trend opens the applications of that day / week / month (the same list as the Total applications card)
  const pickTrend = (i) => {
    const r = tr && tr.rows[i];
    if (!r || !num(r.values && r.values[0])) return;
    drill('apptrend', qPlain, 'trend', r.key, 'applications', `Applications · ${r.label}`);
  };

  // --- recent activity (today's recorded work) ----------------------------------------
  const td = today.data;
  // Today -> today's recorded work (the Daily report); any other dates -> the work done in those dates (Team & person numbers)
  const actToday = pf.range === 'today';
  const ACT_KEYS = ['calls', 'mails', 'whatsapp', 'fuEntered', 'followUps', 'reviewed', 'sentTl', 'sentClient', 'interviews', 'attended', 'feedback', 'offers', 'joined', 'added'];
  const actRows = actToday
    ? (td && Array.isArray(td.metrics) && td.totals
      ? td.metrics.filter((m) => !['pending', 'missed', 'whatsapp'].includes(m.key) && num(td.totals[m.key]) > 0)
        .map((m) => ({ ...m, value: num(td.totals[m.key]) })).sort((a, b) => b.value - a.value).slice(0, 6)
      : [])
    : ACT_KEYS.map((k) => ({ key: k, label: packLabel(k), value: packN(k) || 0 })).filter((m) => m.value > 0).sort((a, b) => b.value - a.value).slice(0, 6);
  const actLoading = actToday ? (today.loading && !td) : (pack.loading && !pack.data);
  const actErr = actToday ? today : pack;

  // --- header controls ------------------------------------------------------------------
  const dates = rangeDates(pf.range, pf.from, pf.to);
  // "Showing: 01/12/2026 – 07/12/2026 · All departments" (founder 2026-12-07)
  const showing = [
    dates.from ? `${dmy(dates.from)} – ${dmy(dates.to || dates.from)}` : 'All time',
    pf.department ? `Department ${pf.department}` : 'All departments',
    pf.clientId ? 'one client' : '',
    (pf.recruiterId || pf.bdeId) ? 'one person' : '',
    ...moreShowing,
  ].filter(Boolean).join(' · ');
  const gen = d && d.generatedAt ? new Date(d.generatedAt) : null;
  const anyLoading = [dept, tl, loc, recs, fun].some((s) => s.loading);
  // the first row must add up; if it ever does not, say so instead of hiding it
  const parts = ['pipeline', 'selectedNow', 'hold', 'joined', 'dropped', 'rejected'].map((k) => (tileOf(k) ? num(tileOf(k).value) : null));
  const appsN = tileOf('applications') ? num(tileOf('applications').value) : null;
  const sumN = parts.every((v) => v !== null) ? parts.reduce((a, b) => a + b, 0) : null;
  const sumOff = appsN !== null && sumN !== null && sumN !== appsN;
  const allRef = useRef(null);
  const loadingTxt = <div className="ak-empty">Loading…</div>;
  const errTxt = (st) => (st.error ? <div className="ak-empty">{st.error}</div> : null);

  return (
    <div className="rv4">
      <div className="ak-page-head rv4-head">
        <div>
          <h1>{full ? 'Reports & Analytics' : 'Reports'}</h1>
          <p>
            Track hiring performance, open any report and export it
            {cat && cat.scope ? <> — your area: <b>{cat.scope}</b></> : null}
          </p>
        </div>
        <div className="ak-page-tools">
          <DateRangePicker pf={pf} setPf={setPf} />
          {canExport && full && <ExportMenu busy={busy} onExport={doExport} />}
        </div>
      </div>

      {/* ALL THE FILTERS HERE (founder 2026-12-07: "filters pettu ikkada, i need all the filters here"): Department, Client, Recruiter / BDE,
          Team lead, Location, Source - every card, chart and table below reads them */}
      {filterBar && <div className="rv4-filterbar">{filterBar}</div>}
      <div className="rv4-showing">
        <span><b>Showing:</b> {showing}{cmp && cmp.prev ? <span className="rv4-showing-cmp"> · ▲▼ vs {cmp.prev.label}</span> : null}</span>
        {(pf.department || otherFilters || moreFilters) && <button type="button" className="ak-btn-sm" onClick={() => { setPf({ ...pf, department: '', clientId: '', recruiterId: '', bdeId: '' }); if (onClearMore) onClearMore(); }}>Clear filters</button>}
        <span className="rv4-updated">
          {anyLoading ? 'Updating…' : gen ? `Last updated ${gen.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}
          <button type="button" className="rv4-refresh" onClick={() => setTick((n) => n + 1)} title="Load the numbers again" aria-label="Refresh" disabled={anyLoading}>↻</button>
        </span>
      </div>
      {error && <div className="notice red" style={{ marginBottom: 10 }}>{error}</div>}

      {full && (
        <>
          {[KPIS, KPIS2].map((row, ri) => (
            <KpiRow key={ri} className={`rv4-kpis rv4-kpis-${ri + 1}`}>
              {row.map((k) => {
                const t = tileOf(k.key);
                const v = t ? t.value : null;
                const delta = cmp && t && !k.pct ? pctChange(t.value, t.prev) : null;
                return (
                  <KpiTile
                    key={k.key}
                    icon={k.icon}
                    tone={k.tone}
                    label={k.label}
                    value={dept.error ? null : (k.pct && v !== null && v !== undefined ? `${v}%` : v)}
                    loading={dept.loading && !d}
                    delta={delta}
                    deltaLabel={cmp && cmp.prev ? `vs ${cmp.prev.label}` : 'vs previous period'}
                    upIsGood={!k.bad}
                    sub={k.word}
                    onClick={t && t.drill && num(v) > 0 ? () => drill('recruitment', qDept, 'tiles', '', t.key, plainWords(t.label)) : undefined}
                    title={`${k.def}${t && t.drill && num(v) > 0 ? ' Press to see who is behind this number.' : ''}`}
                  />
                );
              })}
              {ri === 1 && extra.map((k) => {
                const v = k.tile ? k.tile.value : null;
                return (
                  <KpiTile
                    key={`x-${k.key}`}
                    icon={k.icon}
                    tone={k.tone}
                    label={k.label}
                    value={k.st.error ? null : v}
                    loading={k.st.loading && !k.st.data}
                    upIsGood={!k.bad}
                    sub={k.word}
                    onClick={k.tab && k.tile && k.tile.drill && num(v) > 0 ? () => drill(k.tab, k.q, 'tiles', '', k.key, k.label) : undefined}
                    title={k.def}
                  />
                );
              })}
            </KpiRow>
          ))}
          {sumOff && <div className="notice red" style={{ margin: '0 0 10px' }}>{`The cards do not add up: ${fmtNum(sumN)} vs ${fmtNum(appsN)} applications. Please tell the team.`}</div>}

          <div className="rv4-row rv4-two rv4-fix">
            <Panel
              title="Application trend"
              sub={tr ? `${anyTime ? 'Last 12 months' : (tr.period && tr.period.label) || ''} · by ${tr.bucket} · every filter applied` : undefined}
              extra={trendSeries.length > 0 && (
                <span className="rv4-legend">
                  {trendSeries.map((s) => <span key={s.name}><i className={`rv4-dot rv4-dot-${s.tone}`} />{s.name}</span>)}
                </span>
              )}
            >
              {trend.loading && !tr ? loadingTxt : errTxt(trend) || (tr && !trendEmpty
                ? <TrendLines labels={trendLabels} series={trendSeries} onPick={pickTrend} partialLast={trendPartial} />
                : <div className="ak-empty">No applications in this period.</div>)}
              {tr && !trendEmpty && (trendPartial || dataFrom) && (
                <div className="rv4-note">
                  {dataFrom ? `Data in TeamLink from ${dataFrom}. ` : ''}
                  {trendPartial ? `The last point (dashed) is ${tr.bucket === 'month' ? 'this month' : tr.bucket === 'week' ? 'this week' : 'today'} so far.` : ''}
                </div>
              )}
            </Panel>

            <Panel title="Hiring funnel" sub="Ever reached each step · → % of the step above" action={{ label: 'View details', onClick: () => onOpen('funnel', { card: 'funnel' }) }}>
              {fun.loading && !fun.data ? loadingTxt : errTxt(fun) || (funSec && funSec.rows.length && num(funSec.get(funSec.rows[0], 'count')) > 0 ? (
                <FunnelShape
                  steps={funSec.rows.map((r) => ({
                    key: r.key,
                    label: plainWords(String(r.c[0]).replace(/\s*\(.*\)\s*$/, '')),
                    title: plainWords(String(r.c[0])),
                    value: funSec.get(r, 'count'),
                    pct: funSec.get(r, 'ofAll'),
                    step: funSec.get(r, 'ofPrev'),
                    onClick: () => drill('funnel', qPlain, 'funnel', r.key, 'count', String(r.c[0])),
                  }))}
                />
              ) : <div className="ak-empty">No applications in this period.</div>)}
            </Panel>

          </div>

          <div className="rv4-row rv4-two rv4-fix">
            <Panel title="Department-wise performance" action={{ label: 'View details', onClick: () => onOpen('departments', { card: 'funnel' }) }} flush>
              {dept.loading && !d ? loadingTxt : errTxt(dept) || (deptRows.length ? (
                <table className="ak-table rv4-table">
                  <thead><tr><th>Department</th><th className="num">Applications</th><th className="num">Conversion %</th><th className="num">Joined</th></tr></thead>
                  <tbody>
                    {deptRows.slice(0, 5).map((r) => (
                      <tr key={r.key}>
                        <td className="rv4-trunc" title={String(r.c[0])}>{r.key === NOT_SET ? 'Not set' : plainWords(String(r.c[0]))}</td>
                        <td className="num"><NumBtn value={deptSec.get(r, 'applications')} onClick={() => drill('recruitment', qDept, 'recruitment', r.key, 'applications', `${r.c[0]} · Applications`)} /></td>
                        <td className="num">{pctTxt(deptSec.get(r, 'conv'))}</td>
                        <td className="num"><NumBtn value={deptSec.get(r, 'joined')} onClick={() => drill('recruitment', qDept, 'recruitment', r.key, 'joined', `${r.c[0]} · Joined`)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <div className="ak-empty">No data available</div>)}
              {deptRows.length > 5 && <div className="rv4-more">Top 5 of {fmtNum(deptRows.length)} by applications</div>}
            </Panel>

            <Panel title="Top recruiters" sub={`Sorted by Joined · ${MIN_APPS}+ applications`} action={{ label: 'View all', onClick: () => onOpen('recruiters', { card: 'team' }) }} flush>
              {recs.loading && !recs.data ? loadingTxt : errTxt(recs) || (topRecs.length ? (
                <table className="ak-table rv4-table">
                  <thead><tr><th>#</th><th>Recruiter</th><th className="num">Applications</th><th className="num">Interviews</th><th className="num">Joined</th><th className="num">Conv. %</th></tr></thead>
                  <tbody>
                    {topRecs.map((r, i) => (
                      <tr key={r.key}>
                        <td className="rv4-rank">{i + 1}</td>
                        <td><span className="ak-person rv4-trunc" title={String(r.c[0])}><Avatar name={String(r.c[0])} size={26} /><span>{r.c[0]}</span></span></td>
                        <td className="num"><NumBtn value={recSec.get(r, 'candidates')} onClick={() => drill('recruiters', qPlain, 'recruiters', r.key, 'candidates', `${r.c[0]} · Candidates`)} /></td>
                        <td className="num"><NumBtn value={recSec.get(r, 'interviews')} onClick={() => drill('recruiters', qPlain, 'recruiters', r.key, 'interviews', `${r.c[0]} · Interviews`)} /></td>
                        <td className="num"><NumBtn value={recSec.get(r, 'joined')} onClick={() => drill('recruiters', qPlain, 'recruiters', r.key, 'joined', `${r.c[0]} · Joined`)} /></td>
                        <td className="num">{pctTxt(recSec.get(r, 'conv'))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <div className="ak-empty">{`No recruiter with ${MIN_APPS}+ applications in this period.`}</div>)}
              {notRecApps > 0 && (
                <div className="rv4-more" title="Older applications whose recruiter was never written down (sheets, the old system). They are not ranked.">
                  {`Not recorded (no recruiter written): ${fmtNum(notRecApps)} applications · ${fmtNum(notRecJoined)} joined`}
                </div>
              )}
            </Panel>
          </div>

          <div className="rv4-row rv4-one">
            <Panel title="Team performance" sub="By team lead (TL) · Interview and Joined = ever reached · adds up to all applications" action={{ label: 'View all', onClick: () => onOpen('recruitment', { card: 'people' }, 'tl') }} flush>
              {tl.loading && !tl.data ? loadingTxt : errTxt(tl) || (tlRows.length ? (
                <div className="rv4-scroll">
                <table className="ak-table rv4-table rv4-tl-table">
                  <thead><tr><th>Team lead</th><th className="num">Recruiters</th><th className="num">Applications</th><th className="num">Interview</th><th className="num">Joined</th><th className="num">Conv.&nbsp;%</th></tr></thead>
                  <tbody>
                    {tlRows.map((r) => (
                      <tr key={r.key} className={r.key === NOT_SET ? 'rv4-row-muted' : ''}>
                        <td className="rv4-tl" title={String(r.c[0])}>{r.key === NOT_SET ? 'Unassigned / No team lead' : r.c[0]}</td>
                        <td className="num">{r.key === NOT_SET ? '—' : (recs.data ? fmtNum(recsPerTl.get(String(r.c[0])) || 0) : '—')}</td>
                        <td className="num"><NumBtn value={tlSec.get(r, 'applications')} onClick={() => drill('recruitment', qTl, 'recruitment', r.key, 'applications', `${r.c[0]} · Applications`)} /></td>
                        <td className="num"><NumBtn value={tlSec.get(r, tlIv)} onClick={() => drill('recruitment', qTl, 'recruitment', r.key, tlIv, `${r.c[0]} · Ever at interview`)} /></td>
                        <td className="num"><NumBtn value={tlSec.get(r, tlJoined)} onClick={() => drill('recruitment', qTl, 'recruitment', r.key, tlJoined, `${r.c[0]} · Ever joined`)} /></td>
                        <td className="num">{convOf(tlSec.get(r, tlJoined), tlSec.get(r, 'applications'))}</td>
                      </tr>
                    ))}
                    {tlTotal && (
                      <tr className="rv4-total">
                        <td>Total</td>
                        <td className="num">{recs.data ? fmtNum(recRows.length) : '—'}</td>
                        <td className="num">{fmtNum(num(tlSec.get(tlTotal, 'applications')))}</td>
                        <td className="num">{fmtNum(num(tlSec.get(tlTotal, tlIv)))}</td>
                        <td className="num">{fmtNum(num(tlSec.get(tlTotal, tlJoined)))}</td>
                        <td className="num">{convOf(tlSec.get(tlTotal, tlJoined), tlSec.get(tlTotal, 'applications'))}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
              ) : <div className="ak-empty">No team lead work in this period.</div>)}
            </Panel>

          </div>

          {/* FOLLOW-UPS ON THE OVERVIEW (founder 2026-12-07: "where is the followups text & followups?") */}
          <div className="rv4-row rv4-one">
            <Panel title="Follow-ups" sub={`What the team wrote and did · ${packWhen}${packNotApplied ? ' · client / BDE / team lead / location / source filters do not apply here' : ''}`} action={{ label: 'View all', onClick: () => onOpen('teamwise', { card: 'people' }) }}>
              {pack.loading && !pack.data ? loadingTxt : errTxt(pack) || (
                <div className="rv4-fu">
                  <div className="rv4-fu-counts">
                    {[['fuEntered', 'Follow-ups entered', 'what was written'], ['followUps', 'Follow-ups done', 'called / met / messaged'], ['missed', 'Follow-ups missed', 'due and not done']].map(([k, l, s]) => {
                      const v = packN(k);
                      return (
                        <button key={k} type="button" className={`rv4-fu-count${k === 'missed' ? ' bad' : ''}`} disabled={!v} onClick={() => setFacts({ metric: k, title: `${l} · ${packWhen}` })} title={v ? 'Open the list' : ''}>
                          <b>{v === null ? '—' : fmtNum(v)}</b>
                          <span>{l}</span>
                          <em>{s}</em>
                        </button>
                      );
                    })}
                  </div>
                  <div className="rv4-fu-latest">
                    <div className="rv4-fu-h">Latest follow-ups</div>
                    {fuLatest.loading && !fuLatest.data ? <div className="small-muted">Loading…</div> : (fuLatest.data && fuLatest.data.rows && fuLatest.data.rows.length ? (
                      <ul>
                        {fuLatest.data.rows.slice(0, 6).map((r, i) => (
                          // eslint-disable-next-line react/no-array-index-key
                          <li key={i}>
                            <div className="rv4-fu-top">
                              <b>{r.person || '—'}</b>
                              <span>{' · '}{r.candidateId ? <a href={`/candidates/${r.candidateId}`} target="_blank" rel="noreferrer">{r.candidate || 'candidate'}</a> : (r.candidate || 'candidate')}</span>
                              {(r.job || r.client) && <span className="small-muted">{` · ${[r.job, r.client].filter(Boolean).join(' · ')}`}</span>}
                              <span className="rv4-fu-when">{r.when}</span>
                            </div>
                            {r.detail && <div className="rv4-fu-text" title={r.detail}>{r.detail}</div>}
                          </li>
                        ))}
                      </ul>
                    ) : <div className="rv4-act-none">No follow-up written in these dates.</div>)}
                    {fuLatest.data && fuLatest.data.total > 6 && <button type="button" className="link-btn" onClick={() => setFacts({ metric: 'fuEntered', title: `Follow-ups entered · ${packWhen}` })}>{`See all ${fmtNum(fuLatest.data.total)} →`}</button>}
                  </div>
                </div>
              )}
              {/* CLIENT FOLLOW-UPS (the BDE desk's log, the sheets' lines included): they follow the BDE, department and client picked */}
              {!(clLog.error && /role/i.test(clLog.error)) && (
                <div className="rv4-fu rv4-fu-client">
                  <div className="rv4-fu-counts">
                    <button type="button" className="rv4-fu-count" disabled={!(clLog.data && clLog.data.total)} onClick={() => setClList(true)} title="Open the list">
                      <b>{clLog.data ? fmtNum(clLog.data.total) : (clLog.loading ? '…' : '—')}</b>
                      <span>Client follow-ups</span>
                      <em>{clLog.data ? `${fmtNum(clLog.data.clientsWithLines)} of ${fmtNum(clLog.data.clients)} clients · ${fmtNum(clLog.data.fromSheets)} from the BDE sheets` : 'BDE follow-ups with clients'}</em>
                    </button>
                  </div>
                  <div className="rv4-fu-latest">
                    <div className="rv4-fu-h">{`Latest client follow-ups${pf.bdeId ? ' · this BDE\'s clients' : ''}`}</div>
                    {clLog.error ? <div className="small-muted">{clLog.error}</div> : (clLog.data && clLog.data.rows.length ? (
                      <ul>
                        {clLog.data.rows.map((r, i) => (
                          // eslint-disable-next-line react/no-array-index-key
                          <li key={i}>
                            <div className="rv4-fu-top">
                              <b><a href={`/clients/${r.clientId}?tab=followups`} target="_blank" rel="noreferrer">{r.client}</a></b>
                              {r.requirement && <span className="small-muted">{` · ${r.requirement}`}</span>}
                              <span className="small-muted">{` · ${r.byName || (r.fromSheet ? 'from the sheet' : '')}`}</span>
                              <span className="rv4-fu-when">{r.when}</span>
                            </div>
                            <div className="rv4-fu-text" title={r.note}>{r.note}</div>
                          </li>
                        ))}
                      </ul>
                    ) : (clLog.loading ? <div className="small-muted">Loading…</div> : <div className="rv4-act-none">No client follow-up in these dates.</div>))}
                    {clLog.data && clLog.data.total > clLog.data.rows.length && <button type="button" className="link-btn" onClick={() => setClList(true)}>{`See all ${fmtNum(clLog.data.total)} →`}</button>}
                  </div>
                </div>
              )}
            </Panel>
          </div>
          {facts && <FactsModal params={packParams} metric={facts.metric} title={facts.title} onClose={() => setFacts(null)} />}
          {clList && <ClientLinesModal params={clParams} title={`Client follow-ups · ${packWhen}`} onClose={() => setClList(false)} />}

          <div className="rv4-row rv4-two rv4-fix rv4-fix-s">
            <Panel title="Location-wise performance" sub="Applications by requirement location" action={{ label: 'View all', onClick: () => onOpen('recruitment', { card: 'people' }, 'location') }}>
              {loc.loading && !loc.data ? loadingTxt : errTxt(loc) || (locTop.length ? (
                <ul className="rv4-locs">
                  {[...locTop.map((r) => ({ key: r.key, label: r.key === NOT_SET ? 'Location not set' : String(r.c[0]), value: num(locSec.get(r, 'applications')), row: r })),
                    ...(locRest > 0 ? [{ key: '__others', label: 'Others', value: locRest }] : [])].map((x) => (
                    <li key={x.key}>
                      <Icon name="pin" size={15} className="rv4-pin" />
                      <span className="rv4-loc-label" title={x.label}>{x.label}</span>
                      <span className="rv4-loc-track"><span style={{ width: `${Math.max(3, (x.value / Math.max(1, num(locSec.get(locTop[0], 'applications')))) * 100)}%` }} /></span>
                      <span className="rv4-loc-val">
                        {x.row ? <NumBtn value={x.value} onClick={() => drill('recruitment', qLoc, 'recruitment', x.key, 'applications', `${x.label} · Applications`)} /> : fmtNum(x.value)}
                        <span className="rv4-loc-pct">({locTotal ? Math.round((x.value / locTotal) * 100) : 0}%)</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <div className="ak-empty">No data available</div>)}
              {locNonePct > 10 && (
                <div className="rv4-note rv4-note-warn">
                  {`${locNonePct}% of applications are on requirements with no location. `}
                  <button type="button" className="link-btn" onClick={() => drill('recruitment', qLoc, 'recruitment', NOT_SET, 'applications', 'Location not set · Applications')}>Fix data →</button>
                </div>
              )}
            </Panel>

            <Panel title={actToday ? 'Recent activity' : 'Work done'} sub={actToday ? (td ? `Today${td.selfOnly ? ' · your own work' : ''}` : undefined) : packWhen} action={{ label: 'View all', onClick: () => onOpen(actToday ? 'daily' : 'teamwise', { card: actToday ? 'daily' : 'people' }) }}>
              {actLoading ? loadingTxt : errTxt(actErr) || (
                <>
                  {actRows.length ? (
                    <ul className="rv4-activity">
                      {actRows.map((a, i) => (
                        <li key={a.key}>
                          <span className={`rv4-act-ic ak-t-${ACT_TONE[i % ACT_TONE.length]}`}><Icon name={ACT_ICON[a.key] || 'list'} size={16} /></span>
                          <span className="rv4-act-txt">
                            <span className="rv4-act-label">{plainWords(a.label)}</span>
                            {a.hint && <span className="rv4-act-sub">{plainWords(a.hint)}</span>}
                          </span>
                          <span className="rv4-act-n">{fmtNum(a.value)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <div className="rv4-act-none">{actToday ? 'No work recorded in TeamLink today yet.' : 'No work recorded in these dates.'}</div>}
                  {td && td.totals && td.totals.pending !== null && td.totals.pending !== undefined && (
                    <div className="rv4-act-foot"><Icon name="clock" size={14} /> {fmtNum(num(td.totals.pending))} next actions waiting now</div>
                  )}
                </>
              )}
            </Panel>
          </div>
        </>
      )}
      {allowed && !full && can('funnel') && (
        <div className="rv4-row rv4-one rv4-fix">
          <Panel title="Hiring funnel" sub="Ever reached each step" action={{ label: 'View details', onClick: () => onOpen('funnel', { card: 'funnel' }) }}>
            {fun.loading && !fun.data ? loadingTxt : errTxt(fun) || (funSec && funSec.rows.length && num(funSec.get(funSec.rows[0], 'count')) > 0 ? (
              <FunnelShape
                steps={funSec.rows.map((r) => ({
                  key: r.key,
                  label: plainWords(String(r.c[0]).replace(/\s*\(.*\)\s*$/, '')),
                  title: plainWords(String(r.c[0])),
                  value: funSec.get(r, 'count'),
                  pct: funSec.get(r, 'ofAll'),
                  step: funSec.get(r, 'ofPrev'),
                  onClick: () => drill('funnel', qPlain, 'funnel', r.key, 'count', String(r.c[0])),
                }))}
              />
            ) : <div className="ak-empty">No applications in this period.</div>)}
          </Panel>

        </div>
      )}

      <section className="rv4-all" ref={allRef}>
        <div className="rv4-all-head">
          <h2>All reports</h2>
          <span>Every report opens with its own filters, drill-downs and Excel / PDF / CSV export.</span>
        </div>
        {children}
      </section>
    </div>
  );
}

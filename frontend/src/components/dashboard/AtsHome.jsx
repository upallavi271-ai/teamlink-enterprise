import { HomeWorkCards } from '../ats/AtsWork.jsx'; // carried over, end of day, AI shortlist approval (round 3)
import { deptOptionsWithTeams, joinDeptValue, splitDeptValue } from '../../utils/eduTeamDept.js'; // Education Team A / B in the Department list
import { Fragment, useEffect, useRef, useState } from 'react';
import DashSearchBar from '../search/DashSearchBar.jsx'; // the big search bar: the complete history of whatever is searched
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import sharedGet from '../../utils/sharedGet';
import api from '../../api';
import { takeFresh } from '../../utils/atsWrote.js'; // after a save the dashboard counts again
import CandidateDrawer from '../CandidateDrawer.jsx';
import { TodayStrip, TeamLeads, OpenJobs } from './HomeSections.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import useAtsAlerts from '../../utils/useAtsAlerts';
import StatusChip from '../ui/StatusChip.jsx';
import { fmt, rupees } from './RoleBoard.jsx';
import HomeDrill from './HomeDrill.jsx';
import TeamReportCard from './TeamReportCard.jsx'; // team lead: "Report of your team"; Super Admin: the Overall report button (founder 2026-11-20)
import FirstTour from './FirstTour.jsx';
import { taskLine } from './TaskPopup.jsx';
import { FunnelChart } from '../charts';
import PageFilterBar, { usePageFilters, filterParams } from '../ui/PageFilterBar.jsx';
import { PRESETS } from '../../utils/dateRanges.js';
import { FacetSelect } from '../ui/ListPageHeader.jsx';
import MultiSelect, { csvToList, listToCsv } from '../ats/MultiSelect.jsx'; // several values per filter (checkboxes)
import DashboardExport from './DashboardExport.jsx';
import { V3_WIDGETS, Cards } from './AtsHomeV3.jsx';
import AtsV4, { LEAD_LAYOUTS } from './ats-v4/AtsV4.jsx';
import NewItems from './NewItems.jsx'; // the New button (2026-10-13)
import { Icon } from '../atskit/AtsKit.jsx';
import { can } from '../../permissions';
import PendingOnTeam from './PendingOnTeam.jsx';
import RejectionsBox from './RejectionsBox.jsx'; // rejections by requirement and by person (2026-12-09)
import MissedItemsBox from '../MissedItemsBox.jsx';
import { BdeWorkspace } from '../clients/ClientBusiness.jsx';
import DashboardOfPicker from './DashboardOfPicker.jsx'; // Super Admin: see another login's dashboard (2026-11-10)
import RemindersGoingOutCard from '../reminders/RemindersGoingOutCard.jsx'; // "Reminders going out": the scheduled messages to candidates, today and tomorrow (2026-11-20)
import DeptHome from './DeptHome.jsx'; // the departments on top, everything of the picked one under them (founder 2026-12-11)
import DashGlance, { CandidatePick } from './DashGlance.jsx'; // one candidate / one client: the whole picture at the top (founder 2026-12-09)
import ReqFilterRow, { REQ_FILTER_KEYS, REQ_ROW_KEYS } from './ReqFilterRow.jsx'; // the Requirements page's filters (founder 2026-12-09)
import CandFilterRow, { CAND_KEYS, CAND_PREFIX } from './CandFilterRow.jsx'; // the Candidates page's filters (founder 2026-12-09)
import './atsHome.css';
import { BRAND } from '../../brand.js';

// ---------------------------------------------------------------------------
// THE ATS HOME — one page per role, drawn from ONE widget registry (the
// user's dashboard review #2). GET /api/dashboard/ats/home returns the role's
// widget list (backend/src/utils/atsHome.js — max 5 widgets after the
// numbers); WIDGETS below draws each type. ONE date filter (Today / This
// week / This month). Every number opens its own list right here
// (HomeDrill), with its own search, filters and Export.
// ---------------------------------------------------------------------------
const LIST_URL = '/dashboard/ats/home/list';

function greeting(name) {
  const h = new Date().getHours();
  const part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  const first = String(name || '').replace(/\(.*\)/, '').trim().split(/\s+/)[0];
  return `Good ${part}${first ? `, ${first}` : ''}`;
}
const shortDate = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
const timeOf = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};

// A number: a button that opens its list here. A zero says what it means.
function Num({ value, drill, onDrill, money, zero, className = 'ah-num' }) {
  if (!value) return <span className={`${className} ah-none`}>{zero || 'None'}</span>;
  const v = money ? rupees(value) : fmt(value);
  if (drill) return <button type="button" className={className} onClick={() => onDrill(drill)} title="Open the list">{v}</button>;
  return <span className={className}>{v}</span>;
}
function Delta({ d }) {
  if (!d) return null;
  return <span className={`ah-delta d-${d.dir}`}>{d.text}</span>;
}
function DueChip({ r }) {
  if (r.kind === 'call') return <StatusChip tone="amber">Call today</StatusChip>;
  if (r.note) return <StatusChip tone={r.tone === 'red' ? 'red' : 'amber'}>{r.note}</StatusChip>;
  if (r.dueKey === 'overdue') return <StatusChip tone="red" title={`Was due ${r.due}`}>Late</StatusChip>;
  if (r.dueKey === 'due_today') return <StatusChip tone="amber">Due today</StatusChip>;
  if (r.due) return <StatusChip tone="blue">Due {shortDate(r.due)}</StatusChip>;
  return null;
}
function Box({ title, right, children, className = '' }) {
  return (
    <div className={`panel ah-panel ${className}`}>
      {title && <div className="panel-head"><h3>{title}</h3>{right}</div>}
      {children}
    </div>
  );
}
const SeeAll = ({ w, onDrill }) => (w.total > (w.rows || []).length && w.drill
  ? <button type="button" className="link-btn" onClick={() => onDrill(w.drill)}>See all {fmt(w.total)} →</button>
  : null);

// ---- the widgets ------------------------------------------------------------------------
function Kpis({ w, onDrill }) {
  return (
    <div className="ah-top">
      {w.tiles.map((t) => (
        <div key={t.id} className={`ah-tile${t.tone === 'red' ? ' t-red' : ''}`}>
          <div className="ah-tile-l">{t.label}</div>
          <Num value={t.value} drill={t.drill} onDrill={onDrill} zero={t.zero} className="ah-tile-n" />
          {t.value > 0 && t.sub && <div className="ah-tile-s">{t.sub}</div>}
          {t.more && <div className="ah-tile-s"><button type="button" className="link-btn" onClick={() => onDrill(t.more.drill)}>{t.more.text}</button></div>}
          {t.left && <div className="ah-tile-s">Still working: {fmt(t.stillWorking != null ? t.stillWorking : t.value)} · <button type="button" className="link-btn" onClick={() => onDrill(t.left.drill)}>{t.left.text}</button></div>}
          <Delta d={t.delta} />
        </div>
      ))}
    </div>
  );
}

function Lines({ w, onDrill }) {
  return (
    <Box title={w.title}>
      {!w.lines.length ? <div className="ah-empty">{w.empty}</div> : (
        <ul className="ah-lines">
          {w.lines.map((l) => (
            <li key={l.id} className={`ah-line t-${l.tone || 'blue'}`}>
              <button type="button" className="ah-line-n ah-line-nb" onClick={() => onDrill(l.drill)} title="Open the list">{fmt(l.count)}</button>
              <span className="ah-line-t">{l.label}{l.sub && <span className="ah-line-s">{l.sub}</span>}</span>
              {l.to
                ? <Link className="btn btn-sm" to={l.to}>{l.button || 'Open'} →</Link>
                : <button type="button" className="btn btn-sm" onClick={() => onDrill(l.drill)}>{l.button || 'Open'} →</button>}
            </li>
          ))}
        </ul>
      )}
      {w.more > 0 && <div className="small-muted ah-pad">+ {fmt(w.more)} smaller {w.more === 1 ? 'item' : 'items'}</div>}
    </Box>
  );
}

function Money({ w, onDrill }) {
  return (
    <Box title={w.title}>
      <div className="ah-kv">
        {w.rows.map((r) => (
          <div key={r.id} className={`ah-kv-r${r.tone === 'red' ? ' t-red' : ''}`}>
            <span className="ah-kv-l">{r.label}</span>
            <Num value={r.value} drill={r.drill} onDrill={onDrill} money zero={r.zero} className="ah-kv-n ah-cell" />
            {(r.sub || r.delta) && <span className="ah-kv-s">{r.value > 0 && r.sub ? `${r.sub} ` : ''}<Delta d={r.delta} /></span>}
          </div>
        ))}
      </div>
    </Box>
  );
}

// The team leads' / HR progress (the shared kit's FunnelChart — ATS layout v3).
function Funnel({ w, onDrill }) {
  const steps = w.rows.map((r) => ({ label: r.label, value: r.value, onClick: r.value ? () => onDrill(r.drill) : undefined }));
  return (
    <Box title={w.title} right={<span className="small-muted">People added {w.period}</span>}>
      <FunnelChart steps={steps} empty={w.zero} title={w.title} />
    </Box>
  );
}

function LineChart({ w, onDrill }) {
  const pts = w.points;
  const max = Math.max(1, ...pts.map((p) => p.value));
  const W = 320; const H = 110; const pad = 18;
  const x = (i) => pad + (i * (W - pad * 2)) / Math.max(1, pts.length - 1);
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const total = pts.reduce((n, p) => n + p.value, 0);
  return (
    <Box title={w.title}>
      {!total ? <div className="ah-empty">No joinings in the last 6 months</div> : (
        <svg className="ah-linechart" viewBox={`0 0 ${W} ${H + 14}`} role="img" aria-label={`${w.title}: ${pts.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
          <polyline points={pts.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--brand, #1f5fbf)" strokeWidth="2.5" />
          {pts.map((p, i) => (
            <g key={p.label} className="ah-line-pt" onClick={() => p.value && onDrill(p.drill)} style={{ cursor: p.value ? 'pointer' : 'default' }}>
              <circle cx={x(i)} cy={y(p.value)} r="5" fill="var(--paper-raised, #fff)" stroke="var(--brand, #1f5fbf)" strokeWidth="2" />
              <text x={x(i)} y={y(p.value) - 9} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--ink, #222)">{p.value || ''}</text>
              <text x={x(i)} y={H + 10} textAnchor="middle" fontSize="10.5" fill="var(--ink-soft, #667)">{p.label}</text>
            </g>
          ))}
        </svg>
      )}
    </Box>
  );
}

const DEPT_COLS = [['openJobs', 'Open requirements', 'Requirements open now'], ['active', 'In process', 'People on a requirement now'], ['interviews', 'Interviews', 'Interviews in the dates you picked'], ['selected', 'Selected', 'Selected or offered, not joined yet'], ['joined', 'Joined', 'Joined in the dates you picked'], ['late', 'Late', 'Work past its due date']];
function Departments({ w, onDrill, onPickDept, tls }) {
  // Team leads per department = the rows of the Team leads section below.
  const tlCount = (d) => { const g = tls && tls.data && (tls.data.groups || []).find((x) => x.department === (d || 'No department')); return g ? g.rows.length : 0; };
  return (
    <Box title={w.title} right={<span className="small-muted">Click a department to see only it</span>}>
      {w.rows.length === 0 ? <div className="ah-empty">No department in your area yet.</div> : (
        <div className="tbl-wrap ah-flat">
          <table className="ah-tbl ah-click">
            <thead><tr><th>Department</th>{DEPT_COLS.map(([k, l, h]) => <th key={k} className="num" title={h}>{l}</th>)}<th className="num" title="Team leads in this department">Team leads</th></tr></thead>
            <tbody>{w.rows.map((r) => (
              <tr key={r.department || 'none'} className={r.picked ? 'is-picked' : ''} onClick={() => r.active && onDrill(r.drills.active)}>
                <td>{r.fixNeeded ? <StatusChip tone="red">No department</StatusChip> : <button type="button" className="ah-name ah-dept-pick" title={`Show only ${r.department}`} onClick={(e) => { e.stopPropagation(); onPickDept(r.department); }}>{r.department} →</button>}</td>
                {DEPT_COLS.map(([k]) => (
                  <td key={k} className="num">
                    {r[k]
                      ? <button type="button" className={`ah-cell${k === 'late' ? ' ah-red' : ''}`} onClick={(e) => { e.stopPropagation(); onDrill(r.drills[k]); }}>{fmt(r[k])}</button>
                      : <span className="cell-muted">–</span>}
                  </td>
                ))}
                <td className="num">{tlCount(r.department) ? <button type="button" className="ah-cell" title={`Show ${r.department || 'this department'} and its team leads`} onClick={(e) => { e.stopPropagation(); if (r.department) onPickDept(r.department); }}>{fmt(tlCount(r.department))}</button> : <span className="cell-muted">–</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Box>
  );
}

function People({ w, onDrill }) {
  const cell = (r, k, tone) => {
    if (!r[k]) return <span className="cell-muted">–</span>;
    const n = <button type="button" className={`ah-cell${tone === 'red' ? ' ah-red' : ''}`} onClick={() => onDrill(r.drills[k])}>{fmt(r[k])}</button>;
    return n;
  };
  return (
    <Box title={w.title} right={w.total > w.rows.length && w.to ? <Link className="link-btn" to={w.to}>{w.toLabel}</Link> : null}>
      {w.rows.length === 0 ? <div className="ah-empty">Nobody has work waiting. All caught up 🎉</div> : (
        <div className="tbl-wrap ah-flat">
          <table className="ah-tbl">
            <thead><tr><th>{w.who || 'Person'}</th><th className="num">Waiting</th><th className="num">Due today</th><th className="num">Late</th></tr></thead>
            <tbody>{w.rows.map((r) => (
              <tr key={r.key}>
                <td className="ah-ellip"><span className="ah-avatar" aria-hidden="true">{String(r.name || '?').trim().split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase()}</span>{r.name}</td>
                <td className="num">{cell(r, 'pending')}</td>
                <td className="num">{cell(r, 'dueToday')}</td>
                <td className="num">{cell(r, 'overdue', 'red')}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Box>
  );
}

// A short list (top 5): person · job · when / step.
function List({ w, onDrill }) {
  return (
    <Box title={w.title} right={<SeeAll w={w} onDrill={onDrill} />}>
      {!w.rows.length ? <div className="ah-empty">{w.zero}</div> : (
        <ul className="ah-list">
          {w.rows.map((r) => (
            <li key={r.id}>
              {r.at && <span className="ah-list-t">{timeOf(r.at)}<br /><span className="small-muted">{shortDate(r.at)}</span></span>}
              <span className="ah-list-m"><b>{r.candidate}</b><span className="small-muted">{[r.requirement, r.client].filter(Boolean).join(' · ')}</span></span>
              <DueChip r={r} />
              <Link className="btn btn-sm" to={`/candidates/${r.candidateId}`}>Open</Link>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

// The recruiter's to-do checklist.
function Tasks({ w, onDrill }) {
  return (
    <Box title={w.title} right={w.more > 0 ? <button type="button" className="link-btn" onClick={() => onDrill(w.drill)}>All my tasks ({fmt(w.more)}) →</button> : null}>
      {!w.rows.length ? <div className="ah-empty">{w.empty}</div> : (
        <ul className="ah-todo">
          {w.rows.map((r, i) => (
            <li key={`${r.kind}-${r.id}-${i}`} className={r.dueKey === 'overdue' ? 'is-late' : ''}>
              <span className="ah-todo-box" aria-hidden="true">{i + 1}</span>
              <span className="ah-list-m">
                <b>{r.action || 'Next step'}</b>
                <span className="small-muted">{r.candidate} · {r.requirement}{r.client ? ` · ${r.client}` : ''}</span>
              </span>
              <DueChip r={r} />
              <Link className={`btn btn-sm${i === 0 ? ' btn-primary' : ''}`} to={`/candidates/${r.candidateId}`}>Do it →</Link>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Review({ w, onDrill }) {
  return <List w={{ ...w, zero: w.empty, rows: w.rows }} onDrill={onDrill} />;
}

function Jobs({ w, onDrill }) {
  const tone = { Urgent: 'red', High: 'amber', Medium: 'blue', Low: 'blue' };
  return (
    <Box title={w.title} right={<SeeAll w={w} onDrill={onDrill} />}>
      {!w.rows.length ? <div className="ah-empty">{w.zero}</div> : (
        <ul className="ah-list">
          {w.rows.map((r) => (
            <li key={r.id}>
              <span className="ah-list-m"><b>{r.title}</b><span className="small-muted">{r.client || ''}</span></span>
              <StatusChip tone={tone[r.priority] || 'blue'}>{r.priority}</StatusChip>
              <span className="ah-list-n">{r.inProcess ? <button type="button" className="ah-cell" onClick={() => onDrill(r.drill)}>{fmt(r.inProcess)} in process</button> : <span className="small-muted">Nobody yet</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Target({ w, onDrill }) {
  const pct = w.target ? Math.min(100, Math.round((w.value / w.target) * 100)) : null;
  return (
    <Box title={w.title}>
      <div className="ah-target">
        <Num value={w.value} drill={w.drill} onDrill={onDrill} zero={w.zero} className="ah-target-n" />
        {w.target ? <span className="small-muted"> of {fmt(w.target)} target</span> : <span className="small-muted"> · {w.noTarget}</span>}
        {w.left && <div className="small-muted">Still working: {fmt(w.stillWorking != null ? w.stillWorking : w.value)} · <button type="button" className="link-btn" onClick={() => onDrill(w.left.drill)}>{w.left.text}</button></div>}
        {pct != null && <div className="ah-progress"><span style={{ width: `${pct}%` }} className={pct >= 100 ? 'done' : ''} /></div>}
      </div>
    </Box>
  );
}

function Clients({ w, onDrill }) {
  return (
    <Box title={w.title} right={<SeeAll w={w} onDrill={onDrill} />}>
      {!w.rows.length ? <div className="ah-empty">{w.zero}</div> : (
        <ul className="ah-list">
          {w.rows.map((r) => (
            <li key={r.id}>
              <span className="ah-list-m"><b>{r.name}</b>{r.sub && <span className="small-muted">{r.sub}</span>}</span>
              {r.count ? <button type="button" className="ah-cell" onClick={() => onDrill(r.drill)}>{fmt(r.count)} open</button> : null}
              {r.to && <Link className="btn btn-sm" to={r.to}>Open</Link>}
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Cleanup({ w, onDrill }) {
  return (
    <Box title={w.title}>
      <div className="ah-kv">
        <div className="ah-kv-r"><span className="ah-kv-l">Not moving ({w.days}+ days)</span><span className="ah-kv-n">{w.stale ? fmt(w.stale) : 'None'}</span></div>
        <div className="ah-kv-r"><span className="ah-kv-l">Old requirements, no recruiter</span><span className="ah-kv-n">{w.oldUnassigned ? fmt(w.oldUnassigned) : 'None'}</span></div>
        {w.joinedNoDate > 0 && <div className="ah-kv-r"><span className="ah-kv-l">Joined, no joining date</span><Num value={w.joinedNoDate} drill="joined-nodate" onDrill={onDrill} className="ah-kv-n ah-cell" /></div>}
        {w.joinedWrongDate > 0 && <div className="ah-kv-r t-red"><span className="ah-kv-l">Joining date looks wrong</span><Num value={w.joinedWrongDate} drill="joined-wrongdate" onDrill={onDrill} className="ah-kv-n ah-cell" /></div>}
        {w.health && (
          <div className={`ah-kv-r${w.health.problems ? ' t-red' : ''}`}>
            <span className="ah-kv-l">System problems</span>
            <Num value={w.health.problems} drill={w.health.drill} onDrill={onDrill} zero="All working" className="ah-kv-n ah-cell" />
          </div>
        )}
      </div>
      {w.to && <div className="ah-pad"><Link className="btn btn-sm" to={w.to}>Open Data cleanup →</Link></div>}
    </Box>
  );
}

function Banner({ w }) {
  return (
    <div className="ah-banner">
      <StatusChip tone="amber">Activity not logged</StatusChip> {w.text} {w.to && <Link className="link-btn" to={w.to}>{w.toLabel}</Link>}
    </div>
  );
}

// THE REGISTRY — widget type → how it is drawn.
const WIDGETS = {
  kpis: Kpis, lines: Lines, money: Money, funnel: Funnel, line: LineChart, depts: Departments, people: People,
  list: List, tasks: Tasks, review: Review, jobs: Jobs, target: Target, clients: Clients, cleanup: Cleanup, banner: Banner,
  ...V3_WIDGETS,
  chain: PendingOnTeam,
  missed: MissedItemsBox, // a recruiter's "My missed items" (reads its own rows)
  workspace: BdeWorkspace,
  today: TodayStrip, tls: TeamLeads, openjobs: OpenJobs,
  rejections: RejectionsBox,
};

// ---- the filters (ATS layout v3: Department · Date range · Client · Recruiter / BDE) -------
// The shared PageFilterBar, fed with THIS dashboard's own cascading options
// (worked out on the server from the rows matching every other filter, with
// counts — never a zero option). Older links may still carry the extra
// filters below; they keep working and show as chips that can be removed.
const EXTRA_FILTERS = [
  ['tl', 'Team lead'],
  ['recruiter', 'Recruiter'],
  ['bde', 'Client manager (BDE)'],
  ['requirementId', 'Requirement'],
  ['clientPlace', 'Client location'], // where the picked clients / requirements are (founder 2026-12-11)
  ['reqPlace', 'Requirement location'],
  ['candidateId', 'Candidate'],
  ['hiring', 'Hiring type'],
  ['priority', 'Priority'],
  ['source', 'Source'],
  ['eduTeam', 'Education team'],
  // the Requirements page's filters (ReqFilterRow.jsx, backend utils/atsReqFilters.js; founder 2026-12-09)
  ...REQ_FILTER_KEYS,
  // the Candidates page's filters (CandFilterRow.jsx, backend utils/atsCandFilters.js; founder 2026-12-09)
  ...CAND_KEYS.map((k) => [CAND_PREFIX + k, k]),
];
// drawn as dropdowns on the filter row, so no extra chip for them
const ROW_KEYS = new Set(['hiring', 'priority', 'clientPlace', 'reqPlace', ...REQ_FILTER_KEYS.map(([k]) => k), ...CAND_KEYS.map((k) => CAND_PREFIX + k)]);
// The Date range choices of THIS dashboard (the server also reads last_month and
// this_quarter; every number, the lists and the Export follow the one picked).
const RANGES = PRESETS; // the shared list (utils/dateRanges.js): same words on every screen
// Old date words → the filter bar's.
const OLD_RANGE = { this_week: 'week', this_month: 'month' };
// Links from the old dashboards / bell (?tab= ?due= ?queue= ?list= #pending) land here.
const LEGACY = ['tab', 'due', 'queue', 'list', 'scope'];
const personValue = (prefix, key) => `${prefix}:${String(key).startsWith('u:') ? String(key).slice(2) : key}`;

export default function AtsHome() {
  const { user } = useAuth();
  const alerts = useAtsAlerts();
  const { hash } = useLocation();
  const [sp, setSp] = useSearchParams();
  const [f, setF] = usePageFilters({ range: 'month' }, { extraKeys: [...EXTRA_FILTERS.map(([k]) => k), 'as'] });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [drill, setDrill] = useState(null);
  const [carry, setCarry] = useState(null); // "Carried over from yesterday" (utils/atsWork/targets.js carryOver)
  // A Super Admin / developer login does no recruiter work: no "Carried over", no "My end-of-day report" (founder 2026-11-20)
  const ownWork = !!user && user.role !== 'SUPER_ADMIN';
  useEffect(() => { if (ownWork) api.get('/ats/work/carry-over').then((r) => setCarry(r.data)).catch(() => setCarry(null)); }, [ownWork]);
  const [legacy] = useState(() => !!(sp.get('due') || sp.get('queue') || hash === '#pending'));
  // Refresh (v4 header): the same read again, nothing cached in between.
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const fresh = useRef(false); // a Will join just saved: the next read counts it at once

  const extra = Object.fromEntries(EXTRA_FILTERS.map(([k]) => [k, sp.get(k) || '']).filter(([, v]) => v));
  const fp = filterParams(f);
  if (f.range !== 'custom') { delete fp.from; delete fp.to; }
  // DASHBOARD OF (Super Admin, 2026-11-10): ?as=<userId> draws that login's own
  // dashboard, read-only (routes/dashboard.js boardSubject). It rides on every
  // request this page makes (the numbers' lists, Team leads, Export), so they
  // all answer for the same login.
  const mayPickDashboard = !!user && user.role === 'SUPER_ADMIN' && !user.hrSuper && !user.viewAs;
  const asUser = mayPickDashboard ? (sp.get('as') || '') : '';
  const params = { ...extra, ...fp, range: f.range || 'all', ...(asUser ? { asUser } : {}) };
  // A new login keeps the date range; the other filters belonged to the last one's page.
  const pickDashboard = (id) => setSp((prev) => {
    const p = new URLSearchParams(prev);
    ['department', 'clientId', 'recruiterId', 'bdeId', ...EXTRA_FILTERS.map(([k]) => k)].forEach((k) => p.delete(k));
    if (id) p.set('as', id); else p.delete('as');
    return p;
  }, { replace: true });
  const dashboardOfPicker = mayPickDashboard ? <DashboardOfPicker value={asUser} onPick={pickDashboard} /> : null;
  const key = JSON.stringify(params);
  // EVERY DROPDOWN FOLLOWS WHAT IS PICKED (founder 2026-12-10: "nenu qualification select chesukunnappudu, prathi drop down dhaani related ey
  // vundali"): each filter group gets the OTHER groups' choices, so its lists and counts hold only what relates to them ('' = nothing picked)
  const dashWithout = (drop) => {
    const o = {};
    Object.entries({ ...extra, ...fp }).forEach(([k, v]) => { if (v && !['range', 'from', 'to'].includes(k) && !drop(k)) o[k] = v; });
    return Object.keys(o).length ? JSON.stringify(o) : '';
  };
  const dashAll = dashWithout(() => false);
  const dashForReq = dashWithout((k) => REQ_ROW_KEYS.includes(k)) || '{}';
  const dashForCand = dashWithout((k) => k.startsWith(CAND_PREFIX) || k === 'locCur' || k === 'locPref'); // the box sends its own location picks
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const read = (takeFresh('dash') || fresh.current) ? api.get('/dashboard/ats/home', { params: { ...params, fresh: 1 } }) : sharedGet('/dashboard/ats/home', params);
    fresh.current = false;
    read
      .then((r) => { if (alive) { setData(r.data); setError(''); } })
      .catch((e) => { if (alive) setError(e.response?.data?.error || 'Your dashboard could not be loaded. Check your connection and refresh the page.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [key, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // Old links: ?range=this_month → month; ?tab= … dropped.
  useEffect(() => {
    const r = sp.get('range');
    if (OLD_RANGE[r] || LEGACY.some((k) => sp.has(k))) {
      const p = new URLSearchParams(sp);
      LEGACY.forEach((k) => p.delete(k));
      if (OLD_RANGE[r]) p.set('range', OLD_RANGE[r]);
      setSp(p, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!legacy || !data) return;
    const first = (data.widgets || []).find((w) => ['lines', 'tasks', 'review', 'alerts'].includes(w.type));
    const d = first && (first.type === 'lines' ? (first.lines[0] || {}).drill
      : first.type === 'alerts' ? ((first.cards || []).find((c) => c.value) || {}).drill : first.drill);
    if (d) setDrill(d);
  }, [legacy, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  const dropExtra = (k) => { const p = new URLSearchParams(sp); p.delete(k); setSp(p, { replace: true }); };
  // "Clear filters": every filter on the bar AND the Team lead / old-link ones, back to This month.
  const clearAll = () => setSp((prev) => {
    const p = new URLSearchParams(prev);
    // (2026-12-09 "clear filters chesthunte povatledhu": the bar's Location / Experience / Positions / Joining filters stayed on)
    ['department', 'range', 'from', 'to', 'clientId', 'recruiterId', 'bdeId', 'jobType', 'city', 'positions', 'exp', 'immediate', 'expYears', 'expFrom', 'expTo', 'locCur', 'locPref', 'noticeIn',
      ...EXTRA_FILTERS.map(([k]) => k)].forEach((k) => p.delete(k));
    return p;
  }, { replace: true });
  const opts = (data && data.filterOptions) || {};
  const labelOf = (k, v) => csvToList(v).map((one) => ((opts[k] || []).find((o) => String(o.value) === String(one)) || {}).label || one).join(', ');
  const barOptions = {
    department: opts.department || [],
    clientId: opts.clientId || [],
    people: [
      ...(opts.recruiter || []).map((o) => ({ value: personValue('rec', o.value), label: o.label, count: o.count, group: 'Recruiters' })),
      ...(opts.bde || []).map((o) => ({ value: personValue('bde', o.value), label: o.label, count: o.count, group: 'Client managers (BDE)' })),
    ],
  };
  const show = {
    department: true, dateRange: true,
    client: !(data && (data.filtersHidden || []).includes('clientId')),
    people: !!(opts.recruiter || opts.bde),
  };
  // TEAM LEAD filter (cascading, with counts): only for logins that may pick a team
  // (a TL, a recruiter and HR never get it — the server leaves it out of their options).
  // THE CANDIDATE LIST (founder 2026-12-09: "ilaaga candidates list display avvali" - ticks and counts, like the Client list): the people
  // in this dashboard, most applications first; one ticked = the whole picture of that person below
  const candOptions = (opts.candidateId && (opts.candidateId.length > 0 || extra.candidateId))
    ? <FacetSelect multi stacked label="Candidate" value={extra.candidateId || ''} onChange={(v) => { const p = new URLSearchParams(sp); if (v) p.set('candidateId', v); else p.delete('candidateId'); setSp(p, { replace: true }); }} options={opts.candidateId} allLabel="All candidates" />
    : null;
  // THE REQUIREMENT LIST (founder 2026-12-10: "dashboard lo reqs filter kuda vundali"); one ticked = that requirement and all its candidates below
  const reqOptions = (opts.requirementId && (opts.requirementId.length > 0 || extra.requirementId))
    ? <FacetSelect multi stacked label="Requirement" value={extra.requirementId || ''} onChange={(v) => { const p = new URLSearchParams(sp); if (v) p.set('requirementId', v); else p.delete('requirementId'); setSp(p, { replace: true }); }} options={opts.requirementId} allLabel="All requirements" />
    : null;
  // THE PICKED CLIENT'S / REQUIREMENT'S LOCATION, beside its box (founder 2026-12-11): it reads the place, and with several places a tick narrows
  useEffect(() => { // the client / requirement box emptied: its place goes with it
    if ((sp.has('clientPlace') && !f.clientId) || (sp.has('reqPlace') && !sp.get('requirementId'))) {
      setSp((prev) => { const p = new URLSearchParams(prev); if (!p.get('clientId')) p.delete('clientPlace'); if (!p.get('requirementId')) p.delete('reqPlace'); return p; }, { replace: true });
    }
  }, [f.clientId, sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const placeBox = (k, label, list, on) => (on && list && list.length > 0
    ? <FacetSelect multi stacked label={label} value={extra[k] || ''} onChange={(v) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); setSp(p, { replace: true }); }} options={list} allLabel={list.length === 1 ? list[0].label : `All ${list.length} locations`} title={`${label}: ${list.map((o) => o.label).join(' · ')}`} />
    : null);
  const tlOptions = (opts.tl && (opts.tl.length > 0 || extra.tl))
    ? <FacetSelect multi stacked label="Team lead" value={extra.tl || ''} onChange={(v) => { const p = new URLSearchParams(sp); if (v) p.set('tl', v); else p.delete('tl'); setSp(p, { replace: true }); }} options={opts.tl} allLabel="All team leads" />
    : null;
  // EDUCATION TEAM A / TEAM B inside the Department dropdown (founder 2026-12-04: "separate education em avasaram ledhu, departments drop
  // down lo team a team b ahh ani kanpinchali"): utils/eduTeamDept.js; the URL keeps department=Education and eduTeam=A / B
  const hasEduTeams = (opts.eduTeam || []).length > 0 || !!extra.eduTeam;
  const pickDeptTeams = (csvNext) => {
    const { department, eduTeam } = splitDeptValue(csvNext, joinDeptValue(f.department, extra.eduTeam));
    const p = new URLSearchParams(sp);
    if (department) p.set('department', department); else p.delete('department');
    if (eduTeam) p.set('eduTeam', eduTeam); else p.delete('eduTeam');
    setSp(p, { replace: true });
  };
  // a department card picked (and, under it, a month): the same filters as above, so everything on the page follows
  const pickCard = (v) => {
    const p = new URLSearchParams(sp);
    const [d, t] = String(v || '').split(':');
    if (d) p.set('department', d); else p.delete('department');
    if (t) p.set('eduTeam', t); else p.delete('eduTeam');
    setSp(p);
  };
  const pickMonth = (m) => setF(m ? { ...f, range: 'custom', from: m.from, to: m.to } : { ...f, range: 'all', from: '', to: '' });
  const monthPicked = (() => {
    if (f.range !== 'custom' || !f.from || !f.to) return null;
    const last = new Date(Date.UTC(+f.from.slice(0, 4), +f.from.slice(5, 7), 0)).toISOString().slice(0, 10);
    const whole = f.from.endsWith('-01') && f.to === last;
    const day = (v, o) => new Date(`${v}T00:00:00`).toLocaleDateString('en-GB', o);
    return { key: whole ? f.from.slice(0, 7) : '', label: whole ? day(f.from, { month: 'short', year: 'numeric' }) : `${day(f.from, { day: 'numeric', month: 'short', year: 'numeric' })} to ${day(f.to, { day: 'numeric', month: 'short', year: 'numeric' })}` };
  })();
  const pickDept = (d) => { const have = csvToList(f.department); setF({ ...f, department: listToCsv(have.includes(d) ? have.filter((x) => x !== d) : [...have, d]) }); };
  // THE DEPARTMENT CHOOSER (user, 2026-10-05): only when the login has 2+
  // departments (or one is already picked, so it can be cleared).
  const deptTicked = csvToList(f.department);
  const deptList = ((data && data.deptChoices) || []).filter((o) => o.count > 0 || o.jobs > 0 || deptTicked.includes(o.value));
  const showDept = deptList.length > 1 || !!f.department || hasEduTeams;
  const deptName = deptTicked.map((d) => (deptList.find((o) => o.value === d) || {}).label || (d === '__none__' ? 'No department' : d)).join(' + ') + (extra.eduTeam ? ` (${extra.eduTeam.split(',').map((t) => `Team ${t}`).join(' + ')})` : '');
  // the overall count on "All departments" (2026-11-18): every department's in-process count added up
  const deptAllText = `All departments (${fmt(deptList.reduce((s, o) => s + (o.apart ? 0 : Number(o.count) || 0), 0))} in process)`;
  const deptText = (o) => (o.count || o.jobs ? `${o.label} (${o.count ? `${fmt(o.count)} in process` : `${fmt(o.jobs)} open ${o.jobs === 1 ? 'requirement' : 'requirements'}`})` : o.label);
  const [moreOpen, setMoreOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Team leads load on their own (a second request) so the page shows fast.
  const [tls, setTls] = useState(null);
  const [cand, setCand] = useState(null);
  // ONE CANDIDATE (the Candidate box) / ONE CLIENT (exactly one in the Client filter): the whole picture of that one above the cards
  const [oneCand, setOneCand] = useState(null);
  const wantTls = !!(data && (data.widgets || []).some((w) => w.type === 'tls'));
  useEffect(() => {
    if (!wantTls) { setTls(null); return undefined; }
    let alive = true;
    let timer = null;
    // The first read of a big team can take 10+ s, and the server may restart
    // meanwhile (the request is then cut off and api.js gives up after ~6 s). So a
    // cut-off request is tried again by itself twice (after 4 s, then 8 s) before
    // the person sees a message, and the message has its own "Try again" button.
    const load = (attempt) => {
      setTls({ loading: true });
      api.get(LIST_URL, { params: { ...params, set: '__tls' } })
        .then((r) => { if (alive) setTls({ data: r.data }); })
        .catch((e) => {
          if (!alive) return;
          const said = e.response?.data?.error;
          if (!said && attempt < 2) { timer = setTimeout(() => load(attempt + 1), attempt === 0 ? 4000 : 8000); return; }
          setTls({ error: said || 'The team leads did not load. Press Try again.', retry: () => load(0) });
        });
    };
    load(0);
    return () => { alive = false; clearTimeout(timer); };
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const tasks = taskLine(alerts);
  const widgets = (data && data.widgets) || [];
  const kpi = widgets.find((w) => w.type === 'kpis');
  // `more: true` marks a widget for the collapsed section. (The recruiter's
  // task list also carries a NUMBER called `more` — its total — so only a
  // literal true counts.)
  const isMore = (w) => w.more === true;
  const rest = widgets.filter((w) => w.type !== 'kpis' && !isMore(w));
  const moreW = widgets.filter((w) => w.type !== 'kpis' && isMore(w));
  const MORE_NAMES = { banner: 'Activity not logged', cleanup: 'Data cleanup' };
  const moreNames = moreW.map((w) => w.title || MORE_NAMES[w.type]).filter(Boolean);
  const g = data && data.greeting;
  const prevWord = data && data.period && !data.period.noPrev ? data.period.prevWord : null;
  const cleanupLink = !!(data && data.cleanup && data.cleanup.to && (data.cleanup.stale > 0 || data.cleanup.oldUnassigned > 0 || data.cleanup.joinedNoDate > 0 || data.cleanup.joinedWrongDate > 0)
    && ['superadmin', 'admin'].includes(data.layout));

  // "Good morning, Aarti — 2 late, 3 client feedback pending." Every number opens its list.
  // Whose dashboard this is, once the server has drawn the one picked (Dashboard of).
  const of = asUser && data && data.dashboardOf && String(data.dashboardOf.id) === String(asUser) ? data.dashboardOf : null;
  const helloName = of ? of.name : (user && user.name);
  const ofBanner = asUser ? (
    <div className="notice dof-banner" role="status">
      <span className="dof-banner-t">
        {of
          ? <>You are looking at <b>{of.name}</b>’s dashboard ({of.title}), with the same panels, charts and numbers they see.</>
          : (error ? 'This login’s dashboard could not be opened.' : 'Opening their dashboard…')}
      </span>
      <button type="button" className="btn btn-sm" onClick={() => pickDashboard('')}>Back to my dashboard</button>
    </div>
  ) : null;
  const hello = (
    <div className="ah-hello">
      {g && g.items ? (
        <>
          {greeting(helloName)} —{' '}
          {!g.items.length ? 'nothing is late and nothing is waiting.' : (
            <>
              {g.items.map((it, i) => (
                <Fragment key={it.id}>
                  {i ? ', ' : ''}
                  <button type="button" className={`ahv3-hello-n t-${it.tone === 'red' ? 'red' : 'yellow'}`} onClick={() => setDrill(it.drill)}>{fmt(it.value)} {it.label}</button>
                </Fragment>
              ))}
              .
            </>
          )}
        </>
      ) : g ? (
        <>
          {greeting(helloName)} —{' '}
          {!g.late && !g.feedback ? 'nothing is late and every client has replied.' : (
            <>
              {g.late ? <button type="button" className="ahv3-hello-n t-red" onClick={() => setDrill(g.lateDrill)}>{fmt(g.late)} late</button> : 'nothing late'}
              {', '}
              {g.feedback ? <button type="button" className="ahv3-hello-n t-yellow" onClick={() => setDrill(g.feedbackDrill)}>{fmt(g.feedback)} waiting for a client reply</button> : 'every client has replied'}
              .
            </>
          )}
        </>
      ) : (
        <>{greeting(helloName)}{tasks && !asUser ? <> — <span className={`ah-hello-t${tasks.late ? ' t-red' : ''}`}>{tasks.short}</span></> : '.'}</>
      )}
    </div>
  );
  const extraChips = EXTRA_FILTERS.filter(([k]) => extra[k] && !ROW_KEYS.has(k) && !(k === 'requirementId' && reqOptions) && !(k === 'tl' && tlOptions) && !(k === 'eduTeam' && showDept)).map(([k, l]) => (
    <StatusChip key={k} tone="blue">
      {l}: {labelOf(k, extra[k])}{' '}
      <button type="button" className="link-btn" aria-label={`Remove ${l}`} onClick={() => dropExtra(k)}>✕</button>
    </StatusChip>
  ));
  const drawOne = (w) => {
    const W = WIDGETS[w.type];
    return W ? <W key={`${w.id}-${reload}`} w={w} onDrill={setDrill} prevWord={prevWord} onPickDept={pickDept} params={params} tls={tls} onCand={setCand} /> : null;
  };
  const overlays = (
    <>
      {/* a number may carry its own dates: { set, params } (the Team & department results box) */}
      {drill && <HomeDrill listUrl={LIST_URL} params={drill.params ? { ...params, ...drill.params } : params} setId={drill.set || drill} onClose={() => setDrill(null)} onSaved={() => { fresh.current = true; setReload((n) => n + 1); }} />}
      {cand && <CandidateDrawer candidateId={cand.candidateId} applicationId={cand.applicationId} user={user} onClose={() => setCand(null)} onChanged={() => {}} />}
      {data && !asUser && <FirstTour user={user} layout={data.layout} />}
    </>
  );

  // ONE PLACE (founder 2026-12-11, Sir: "multiple cards, multiple filters lo ki vellalanukovatledhu"): the page opens on one line and one list;
  // the boxes of before are one press away (All details)
  const [view, setView0] = useState(() => { try { return localStorage.getItem('atsd_view') || 'one'; } catch { return 'one'; } });
  const setView = (v) => { setView0(v); try { localStorage.setItem('atsd_view', v); } catch { /* this visit only */ } };
  // NISH (IT staffing) has no One place view, only All details (founder 2026-12-12: "nish tech vallaki one place dhi remove cheyyu")
  const onePlace = !BRAND.itStaffing && view === 'one' && !!(data && data.flow);
  // what is found in the search bar opens right here: the whole picture of that one on top, and the line and the list follow it
  const datesBefore = useRef(null);
  const closeFound = (k) => {
    const p = new URLSearchParams(sp);
    p.delete(k);
    (datesBefore.current || []).forEach(([d, v]) => { if (v) p.set(d, v); else p.delete(d); });
    datesBefore.current = null;
    setSp(p, { replace: true });
  };
  const openFound = (row, t) => {
    const to = { candidate: ['candidateId', t.id], requirement: ['requirementId', t.id], client: ['clientId', t.id], recruiter: ['recruiterId', t.id], bde: ['bdeId', t.id], tl: ['tl', `u:${t.id}`] }[t.kind];
    if (!to) return false;
    setSp((prev) => {
      const p = new URLSearchParams(prev);
      ['candidateId', 'requirementId', 'clientId', 'recruiterId', 'bdeId', 'tl', 'recruiter', 'bde', 'reqPlace', 'clientPlace'].forEach((k) => p.delete(k));
      p.set(to[0], to[1]);
      // everything of it, whatever the dates picked; the dates come back when it is closed
      if (['candidate', 'requirement'].includes(t.kind)) { if (!prev.get('candidateId') && !prev.get('requirementId')) datesBefore.current = ['range', 'from', 'to'].map((k) => [k, p.get(k)]); p.set('range', 'all'); p.delete('from'); p.delete('to'); }
      return p;
    }, { replace: false });
    setOneCand(t.kind === 'candidate' ? { id: t.id, name: row.title || row.name || 'Candidate' } : null);
    return true;
  };

  // A RECRUITER'S PAGE (founder 2026-12-11: "clumsy ga undi, vaallaki ardham kaadu"): the date and one Filters button on top, the three filter cards
  // only when asked for (or when one of them is in use)
  // ... and a TEAM LEAD'S page (founder 2026-12-11, the same words; TlHome.jsx)
  const simple = data ? ['recruiter', 'tl'].includes(data.layout) : !!user && (user.atsRole === 'RECRUITER' || (user.atsRole === 'TL' && !(user.workflow && user.workflow.bdeTl)));
  // the company's dashboard (founder 2026-12-11): the same compact top, the topics under it (ats-v4/DashTabs.jsx)
  const boss = data ? LEAD_LAYOUTS.includes(data.layout) : !!user && ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL'].includes(user.atsRole);
  // ... and, the same day, every login's ("andhari logins ... vallaki kuda inthey simple ga kanipincheylaaga design cheyyu")
  const teamLead = simple && (data ? data.layout === 'tl' : user.atsRole === 'TL');
  const filtersOn = Object.keys({ ...extra, ...fp }).filter((k) => !['range', 'from', 'to'].includes(k) && ({ ...extra, ...fp })[k]).length;
  // one place: the filter boxes come only when asked for (founder 2026-12-11: "innni filters lo ki vellalanukovatledhu")
  const showFilters = filtersOpen || (!onePlace && filtersOn > 0) || (f.range === 'custom' && !(onePlace && f.from && f.to)); // a month picked on the page itself asks for no boxes
  const filterCards = (
    <>
        {/* THE FILTERS IN THREE NEAT CARDS, one look: the name above each box, boxes in straight columns (founder 2026-12-10: "ekkada kuda
            clumsy ga, messy ga undakudadhu") */}
        <section className="ah-mainf">
          <div className="ah-candf-t">Filters</div>
          <PageFilterBar stacked multiClient multiPeople noticeBands moreDash={dashAll} afterClient={placeBox('clientPlace', 'Official client location', opts.clientPlace, !!f.clientId)} className="av4-pfb" value={f} onChange={setF} show={{ ...show, department: false, jobType: true }} options={barOptions} ranges={RANGES} extraSet={Object.keys(extra).length > 0} onClear={clearAll}>
            {tlOptions}
            {reqOptions}
            {placeBox('reqPlace', 'Requirement location', opts.reqPlace, !!extra.requirementId)}
            {candOptions}
          </PageFilterBar>
        </section>
        <ReqFilterRow
          sp={sp}
          setSp={setSp}
          department={f.department}
          clientId={f.clientId}
          showHiring={!(data && (data.filtersHidden || []).includes('hiring'))}
          showAgreement={!!(data && data.agreementFilter)}
          candidateId={extra.candidateId}
          dash={dashForReq}
        />
        <CandFilterRow sp={sp} setSp={setSp} department={f.department} clientId={f.clientId} candidateId={extra.candidateId} dash={dashForCand} />
    </>
  );

  // ---- THE DASHBOARD (v4 redesign, 2026-10-08) — every role but the opt-in ?v3=1 page ----
  if (!data || !data.v3) {
    return (
      <div className="atsd ahome av4-page">
        <DashSearchBar onPick={openFound} />
        <header className="av4-head">
          <div className="av4-head-l">
            <h1>
              ATS Dashboard
              {data && <span className="av4-scope">{data.title}{deptName ? ` · ${deptName}` : ''}</span>}
            </h1>
            {hello}
          </div>
          <div className="av4-tools rh-tools">
            {(!boss || showFilters || asUser) && dashboardOfPicker}
            <NewItems module="ats" />
            <select aria-label="Dates" value={f.range || ''} onChange={(e) => setF({ ...f, range: e.target.value, from: '', to: '' })}>
              {RANGES.map(([v, l]) => <option key={v} value={v}>{v === 'custom' ? 'Choose dates' : l}</option>)}
            </select>
            {data && data.flow && !BRAND.itStaffing && (
              <span className="onep-view" role="group" aria-label="How to see the dashboard">
                <button type="button" className={onePlace ? 'is-on' : ''} aria-pressed={onePlace} onClick={() => setView('one')}>One place</button>
                <button type="button" className={onePlace ? '' : 'is-on'} aria-pressed={!onePlace} onClick={() => setView('all')}>All details</button>
              </span>
            )}
            {filtersOn > 0 && <button type="button" className="btn" onClick={() => { clearAll(); setOneCand(null); setFiltersOpen(false); }}>Clear filters ({filtersOn})</button>}
            {(onePlace || !filtersOn)
              && <button type="button" className="btn" aria-expanded={showFilters} onClick={() => setFiltersOpen(!filtersOpen)}>{filtersOpen ? 'Hide filters' : 'Filters'}</button>}
            {can(user, 'ats', 'candidates', 'Add Candidate', 'create') && !asUser && <Link className="btn" to="/candidates?add=1">Add candidate</Link>}
            {(!simple || teamLead) && showDept && (
              <MultiSelect label="Department" allLabel={deptAllText} value={joinDeptValue(f.department, extra.eduTeam)} onChange={pickDeptTeams} options={deptOptionsWithTeams(deptList.map((o) => ({ value: o.value, label: deptText(o) })), { show: hasEduTeams })} />
            )}
            {((!simple || teamLead) && showFilters) && <CandidatePick value={oneCand} onPick={setOneCand} />}
            {((!simple || teamLead) && showFilters) && data && data.mayExport && <DashboardExport url="/dashboard/ats/home/export" params={params} />}
            <button type="button" className="btn btn-primary av4-refresh" onClick={() => setReload((n) => n + 1)} disabled={loading} title="Load the numbers again">
              <Icon name="refresh" size={15} /> {loading && data ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </header>
        {/* the daily reports are in Reports & Team > Daily reports, not here (founder 2026-12-11: "ee reports dashboard lo kaadu, reports lo pettu") */}
        {showFilters && filterCards}
        <DashGlance
          cand={oneCand || (extra.candidateId && !String(extra.candidateId).includes(',')
            ? { id: String(extra.candidateId), name: ((opts.candidateId || []).find((o) => o.value === extra.candidateId) || {}).label || 'Candidate' }
            : null)}
          clientId={f.clientId && !String(f.clientId).includes(',') ? String(f.clientId) : null}
          requirementId={extra.requirementId && !String(extra.requirementId).includes(',') ? String(extra.requirementId) : null}
          onCloseReq={() => closeFound('requirementId')}
          onCloseCand={() => { setOneCand(null); if (extra.candidateId) closeFound('candidateId'); }}
          onCloseClient={() => setF({ ...f, clientId: '' })}
          onOpenProfile={(id) => setCand({ candidateId: id })}
        />
        {/* the "Updates & reports" panel is gone from here (founder 2026-11-27): every update pops up on screen instead (UpdatesPopupStack), the bell keeps them */}
        {ofBanner}
        {((f.department && !onePlace) || extraChips.length > 0) && (
          <div className="av4-chips">
            {f.department && !onePlace && <button type="button" className="btn btn-sm ah-dept-all" onClick={() => setF({ ...f, department: '' })}>✕ All departments</button>}
            {f.department && !onePlace && <span className="small-muted">Everything below is {deptName} only.</span>}
            {extraChips}
          </div>
        )}
        {error && <div className="notice red">{error}</div>}
        {!data && !error && <div className="small-muted">Loading your dashboard…</div>}
        {!asUser && !boss && !(user && user.dailyReports) && <TeamReportCard user={user} />}
        {data && onePlace && !oneCand && !(extra.candidateId && !String(extra.candidateId).includes(',')) && <DeptHome data={data} layout={data.layout} params={params} listUrl={LIST_URL} reload={reload} loading={loading} onPick={pickCard} onMonth={pickMonth} range={monthPicked} onSaved={() => { fresh.current = true; setReload((n) => n + 1); }} />}
        {data && !onePlace && (
          <AtsV4
            data={carry ? { ...data, carryOver: carry } : data}
            params={params}
            reload={reload}
            tls={tls}
            user={user}
            onDrill={setDrill}
            onCand={setCand}
            onPickDept={pickDept}
            draw={drawOne}
            cleanupLink={cleanupLink}
            prevWord={prevWord}
            mid={!asUser && ownWork ? <HomeWorkCards simple part={user.dailyReports ? 'work' : ''} /> : null}
            moreTop={!asUser ? <RemindersGoingOutCard key={reload} /> : null}
          />
        )}
        {overlays}
      </div>
    );
  }

  // ---- The opt-in ?v3=1 page keeps its own layout. ----
  return (
    <div className={`atsd ahome${data && data.v3 ? ' is-v3' : ''}`}>
      <DashSearchBar />
      <div className="page-head">
        <div>
          <h1>{data ? data.title : 'Dashboard'}{deptName ? <span className="ah-h1-dept"> · {deptName}</span> : null}</h1>
          {data && data.about && <div className="ah-about">{data.about}</div>}
          {hello}
        </div>
        {data && data.main && (data.main.to
          ? <Link className="btn btn-primary" to={data.main.to}>{data.main.label} →</Link>
          : <button type="button" className="btn btn-primary" onClick={() => setDrill(data.main.drill)}>{data.main.label} →</button>)}
      </div>
      <NewItems module="ats" />
      {dashboardOfPicker && <div className="ah-row2 dof-row">{dashboardOfPicker}</div>}
      {ofBanner}
      {/* Row 1: the department chooser (2+ departments). "Your area" is in the top bar. */}
      {showDept && (
      <div className={`ah-deptbar${f.department ? ' is-picked' : ''}`}>
        <MultiSelect label="Department" allLabel={deptAllText} value={joinDeptValue(f.department, extra.eduTeam)} onChange={pickDeptTeams} options={deptOptionsWithTeams(deptList.map((o) => ({ value: o.value, label: deptText(o) })), { show: hasEduTeams })} />
        {f.department && <button type="button" className="btn btn-sm ah-dept-all" onClick={() => setF({ ...f, department: '' })}>✕ All departments</button>}
        {f.department && <span className="small-muted">Everything below is {deptName} only.</span>}
      </div>
      )}
      {/* Row 2: date range, client, recruiter / BDE (+ chips from old links). */}
      <div className="ah-row2">
        <PageFilterBar multiClient multiPeople value={f} onChange={setF} show={{ ...show, department: false, jobType: true }} options={barOptions} />
        {extraChips}
      </div>
      {error && <div className="notice red">{error}</div>}
      {data && (() => {
        const extrasRow = data.extras.length > 0 && (
          <div className="ah-extras">
            {data.extras.map((x) => (x.button
              ? <Link key={x.id} className="btn btn-sm" to={x.to}>{x.label} →</Link>
              : (
                <span key={x.id} className={`ah-extra${x.tone ? ` t-${x.tone}` : ''}`}>
                  {x.value ? <Num value={x.value} drill={x.drill} onDrill={setDrill} className="ah-extra-n" /> : null}
                  {' '}{x.label}
                </span>
              )))}
          </div>
        );
        const draw = (list) => list.map((w) => {
          const W = WIDGETS[w.type];
          return W ? <div key={w.id} className={`ah-w ah-w-${w.size || 'full'}`}><W w={w} onDrill={setDrill} prevWord={prevWord} onPickDept={pickDept} params={params} tls={tls} onCand={setCand} /></div> : null;
        });
        const inMore = !!data.moreExtras;
        const hasMore = moreW.length > 0 || (inMore && !!extrasRow) || cleanupLink;
        const names = [...(inMore && extrasRow ? ['Follow-ups'] : []), ...moreNames, ...(cleanupLink && !moreW.some((w) => w.type === 'cleanup') ? ['Data cleanup'] : [])];
        return (
          <>
            {kpi && <Cards w={kpi} onDrill={setDrill} prevWord={prevWord} />}
            <div className="ah-widgets">{draw(rest)}</div>
            {!inMore && extrasRow && <div className="ah-extras-below">{extrasRow}</div>}
            {hasMore && (
              <section className={`ah-more${moreOpen ? ' is-open' : ''}`}>
                <button type="button" className="btn ah-more-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
                  {moreOpen ? '▴ Less' : '▾ More'}
                </button>
                {!moreOpen && names.length > 0 && <span className="small-muted ah-more-names">{names.join(' · ')}</span>}
                {moreOpen && (
                  <div className="ah-more-body">
                    {inMore && extrasRow}
                    <div className="ah-widgets">{draw(moreW)}</div>
                    {cleanupLink && !moreW.some((w) => w.type === 'cleanup') && <Link className="link-btn" to={data.cleanup.to}>Open Data cleanup →</Link>}
                  </div>
                )}
              </section>
            )}
          </>
        );
      })()}
      {overlays}
    </div>
  );
}

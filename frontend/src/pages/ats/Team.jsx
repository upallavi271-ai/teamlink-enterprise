import { ReassignWork } from '../../components/ats/AtsWork.jsx'; // hand a leaver's work to someone in one screen (round 3)
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { can, isClientUser, productRole } from '../../permissions';
import AtsDataTools from '../../components/AtsDataTools.jsx';
import {
  StatusTabs, ListToolbar, ListFooter, FacetSelect, PanelField, useLocalFacets,
} from '../../components/ui/ListPageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { isOpenJob } from '../../components/jobs/reqStatus.jsx'; // Open = not Closed (a job waiting for the agreement is Open)
import Pager, { usePaged } from '../../components/Pager.jsx';
import Recruiter360, { metricLink } from './Recruiter360.jsx';
import FormerHistory from './FormerHistory.jsx';
import PendingWork from '../../components/team/PendingWork.jsx';
import { RemindButton, useCanRemind } from '../../components/team/pendingWorkKit.jsx'; // "Remind" on a task row (leads)
import DeptTeamsAdmin from '../../components/team/DeptTeamsAdmin.jsx';
import FollowUps from './FollowUps.jsx';
import TeamFollowUpHistory from '../../components/team/TeamFollowUpHistory.jsx';
import useUnreadReplies from '../../components/messaging/useUnreadReplies.js'; // unread replies badge on the Follow-ups tab
// ATS layout v3 §5 — the performance snapshot's progress bars (shared kit).
import { ProgressBar } from '../../components/charts';
import './Team.css';
import { Help } from '../../components/ui/Guide.jsx';
// v4 (2026-10-08): the reference layout — an overview dashboard on top (ATS kit
// + components/team-v4/), every existing tab below it, unchanged.
import { Icon } from '../../components/atskit/AtsKit.jsx';
import TeamOverview from '../../components/team-v4/TeamOverview.jsx';
import {
  PERIODS, periodRange, dmy, todayLocal,
} from '../../components/team-v4/teamData.js';
import Combo from '../../components/Combo.jsx';
import FilterBar from '../../components/ats/FilterBar.jsx';
import { configFor, useListXf } from '../../components/ats/ListFilters.jsx';
import { clientAliasText } from '../../components/searchMatch.js'; // old client names find a row (matching only)
import { t as trZ } from '../../i18n.jsx'; // ATS headings in Telugu / Hindi (ATS wave 2 Z, 13.06)

// ---------------------------------------------------------------------------
// RECRUITER & BDE — the operational control centre for Recruiter / TL / BDE
// work (the user's binding spec, 2026-09-29).
//
//   [ People & Workload ]  WHO is responsible        role switch Recruiter | BDE | TL
//   [ Assignments ]        WHAT is assigned to whom  Department → Section → TL →
//                                                    Recruiter → Requirement; Client → BDE
//   [ Pending Actions ]    what must be done NOW     one row per active application:
//                                                    Stage → Next Action → Owner → Due
//
// Click a name for their 360 (Recruiter / BDE / TL). Every number opens the
// exact list it counts: ?view=list&person=<id>&metric=<m> (the rows the server
// counted, GET /api/ats/team/:id?metric=), and the action numbers open the
// Pending Actions tab filtered to that owner (?view=pending&owner=<id>).
//
// SCOPE IS THE SERVER'S (GET /api/ats/team, backend utils/teamWorkload.js):
// Super Admin everything; Manager everything read-only; STL their departments;
// TL their own team; Recruiter their own work; BDE their own clients; HR the
// internal hiring; Accounts refused. The UI only hides.
// ---------------------------------------------------------------------------

const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];
const SELF_ROLES = ['RECRUITER', 'BDE'];
// Display words only (ATS layout v3 §5: Admin / Dept Head / BDE / Recruiter) —
// the role codes and what each role may do are unchanged.
const ROLE_SWITCH = [['RECRUITER', 'Recruiter'], ['BDE', 'Client manager (BDE)'], ['TL', 'Dept Head (TL)']];
const ROLE_WORD = {
  SUPER_ADMIN: 'Admin', ADMIN: 'Admin', MANAGER: 'Admin', ASSISTANT_MANAGER: 'Admin',
  STL: 'Dept Head', TL: 'Dept Head', BDE: 'BDE', RECRUITER: 'Recruiter',
};
const roleWord = (r) => ROLE_WORD[r.role] || ROLE_WORD[r.roleGroup] || r.roleLabel || '';
// Old ?tab= links still land in the right place.
const LEGACY_TABS = {
  recruiters: { view: 'people', role: 'RECRUITER' },
  bdes: { view: 'people', role: 'BDE' },
  workload: { view: 'people' },
  mywork: { view: 'people' },
  assignments: { view: 'assignments' },
  pending: { view: 'pending' },
  seats: { view: 'seats' },
};
const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'));
const lc = (v) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
const ago = (v) => {
  const t = new Date(v).getTime();
  if (!Number.isFinite(t)) return '';
  const d = Math.floor((Date.now() - t) / 86400000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// The shared list layout (spec 2026-10-03 §B): every filter lives in the
// Filters panel with browser-counted options (useLocalFacets — the page holds
// these lists whole). pred(row, key, value) is the ONE match rule per tab, used
// both to filter the table and to count the options (so a count is exactly
// what picking it shows).
const isSet = (v) => v !== '' && v !== undefined && v !== null;
const applyFilters = (rows, values, pred) => {
  const keys = Object.keys(values).filter((k) => isSet(values[k]));
  return keys.length ? rows.filter((r) => keys.every((k) => pred(r, k, values[k]))) : rows;
};
const personKey = (p) => (p && p.name ? (p.id ? `id:${p.id}` : `name:${p.name}`) : null);
const optLabel = (opts, v, fallback) => ((opts || []).find((o) => o.value === v) || {}).label || fallback || v;
// "Sort" for a table that also sorts by its column headers: a value the
// headers produced that the menu does not list is added, so the two agree.
const sortValue = (s) => (s.key ? `${s.key}:${s.dir}` : '');
const parseSort = (v) => { const [key, dir] = String(v || '').split(':'); return { key: key || '', dir: dir || 'desc' }; };

// A number that opens the list it counts.
function NumLink({ to, value, danger, title }) {
  if (value === null || value === undefined) return <span className="cell-muted">—</span>;
  const cls = `pw-num${danger && value > 0 ? ' danger' : ''}${value === 0 ? ' zero' : ''}`;
  // Never a bare zero in a table cell: a quiet dash instead of "0".
  if (value === 0) return <span className={cls} title={title}>—</span>;
  if (!to) return <span className={cls} title={title}>{fmt(value)}</span>;
  return <Link className={cls} to={to} title={title} onClick={(e) => e.stopPropagation()}>{fmt(value)}</Link>;
}

// Due chip: 🔴 overdue · 🟡 due today · 🟢 upcoming · no due date.
const DUE_META = {
  overdue: ['🔴', 'Late', 'red'],
  today: ['🟠', 'Due today', 'amber'],
  upcoming: ['🔵', 'Upcoming', 'blue'],
  none: ['', 'No due date', 'grey'],
};
function DueChip({ status, dueAt, source }) {
  const [icon, label, tone] = DUE_META[status] || DUE_META.none;
  const title = status === 'none'
    ? 'No due date yet. Moving the step or adding a follow-up sets one.'
    : `${label}${dueAt ? ` — due ${day(dueAt)}` : ''}${source === 'follow-up' ? ' (follow-up)' : source === 'stage-sla' ? ' (days for this step)' : ''}`;
  return (
    <span className="pw-due" title={title}>
      <StatusChip tone={tone}>{icon ? `${icon} ` : ''}{status === 'none' ? '—' : label}</StatusChip>
      {dueAt && status !== 'none' && <span className="small-muted pw-due-date">{day(dueAt)}</span>}
    </span>
  );
}

function SortTh({ id, label, sort, setSort, title, num }) {
  const on = sort.key === id;
  const next = () => setSort(on ? { key: id, dir: sort.dir === 'desc' ? 'asc' : 'desc' } : { key: id, dir: id === 'name' ? 'asc' : 'desc' });
  return (
    <th className={`pw-sort${on ? ' on' : ''}${num ? ' num' : ''}`} title={title} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={next}>
        {label}
        <span className="pw-sort-arrow" aria-hidden="true">{on ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
      {title && <Help text={title} />}
    </th>
  );
}

// ===========================================================================
// PEOPLE & WORKLOAD
// ===========================================================================
const PEOPLE_COLUMNS = {
  RECRUITER: [
    ['openRequirements', 'Open requirements', 'Open requirements given to them'],
    ['activeCandidates', 'People in process', 'People they are moving through a requirement now'],
    ['needsAction', 'Needs action', 'Next steps that are theirs to do'],
  ],
  BDE: [
    ['clients', 'Clients', 'Clients they look after'],
    ['openRequirements', 'Open requirements', 'Open requirements of their clients'],
    ['submitted', 'Sent to client', 'People sent to their clients'],
    ['feedbackPending', 'Client has not replied', 'Sent to the client and the client has not replied yet'],
    ['interviews', 'Interviews', 'Interviews booked or done'],
    ['selected', 'Selected', 'Selected or offered, not joined yet'],
    ['activeClients', 'Active clients', 'Their clients with an open requirement'],
    ['clientActions', 'Client tasks', 'Client next steps that are theirs'],
    ['joined', 'Joined', 'People who joined on their clients'],
  ],
  TL: [
    ['recruiters', 'Recruiters', 'Recruiters whose seat reports to them'],
    ['requirements', 'Requirements', 'Open requirements of their team'],
    ['candidates', 'Candidates', 'People in process in their team'],
    ['pendingReviews', 'Waiting for check', 'Candidates waiting for their check'],
  ],
};

// Status (user, 2026-10-05): Active / Former / All. FORMER = everyone who has
// left — the people from HRMS (GET /ats/team?view=former, utils/formerPeople.js)
// and any login marked Left. A former person is listed under EVERY department
// they worked in (r.departments, each with dates in r.stints).
const isFormer = (r) => !!r.former || r.status === 'Left';
const peopleTl = (r) => (r.tl ? (r.tlUserId ? `id:${r.tlUserId}` : `name:${r.tl}`) : null);
const deptsOf = (r) => (r.former && r.departments ? r.departments : [r.department]);
const sectionsOf = (r) => (r.former && r.sections ? r.sections : [r.section]);
const PEOPLE_FIELDS = [
  { key: 'role', get: (r) => r.roleGroup },
  { key: 'dept', get: deptsOf },
  { key: 'section', get: sectionsOf },
  { key: 'tl', get: peopleTl, label: (v, r) => r.tl },
  { key: 'client', get: (r) => (r.clientOptions || []).map((c) => c.id), label: (v, r) => ((r.clientOptions || []).find((c) => c.id === v) || {}).name || v },
  { key: 'status', get: (r) => (isFormer(r) ? 'Former' : 'Active') },
  // the Team filters of 2026-11-20
  { key: 'stl', get: (r) => r.stl },
  { key: 'seat', get: (r) => r.seat },
  { key: 'location', get: (r) => r.location },
  { key: 'empStatus', get: (r) => r.employmentStatus },
  { key: 'perf', get: (r) => (r.period ? r.period.band : null), label: (v) => PERF_WORDS[v] || v },
  { key: 'ach', get: (r) => (r.period ? r.period.achBand : null), label: (v) => ACH_WORDS[v] || v },
];
const PERF_WORDS = { green: 'Reached', orange: 'Close to target', red: 'Low', grey: 'No target' };
const ACH_WORDS = { none: 'No target', below: 'Under 50% of target', half: '50% to 99% of target', met: 'Target met' };
const many = (v) => String(v || '').split(/,(?!\s)/).map((x) => x.replace(/%2C/gi, ',').trim().toLowerCase()).filter(Boolean);
const splitItems = (v) => String(v || '').split(/,(?!\s)/).map((x) => x.replace(/%2C/gi, ',').trim()).filter(Boolean);
const eachOf = (pred) => (r, k, v) => { const list = splitItems(v); return list.length > 1 ? list.some((x) => pred(r, k, x)) : pred(r, k, list.length ? list[0] : v); };
const hasOpenWork = (r) => !r.former && ['openRequirements', 'activeCandidates', 'needsAction', 'requirements', 'candidates', 'pendingReviews'].some((k) => Number((r.counts || {})[k]) > 0);
const hasJoinings = (r) => (r.period ? Number(r.period.joined) > 0 : Number((r.counts || {}).joined) > 0);
// What each person did in the chosen date range (GET /ats/team/period); a team lead's figures are the sum of their recruiters'.
function overlayPeriod(rows, period) {
  if (!period) return rows;
  const tone = (n, t) => (!(t > 0) ? (n > 0 ? 'green' : 'grey') : n >= t ? 'green' : (t - n <= 1 || n >= t * 0.75) ? 'orange' : 'red');
  const ach = (pct) => (pct === null ? 'none' : pct >= 100 ? 'met' : pct >= 50 ? 'half' : 'below');
  const byTl = new Map();
  rows.forEach((r) => {
    const p = period.rows[r.id];
    if (r.roleGroup === 'RECRUITER' && r.tlUserId && p) {
      const a = byTl.get(r.tlUserId) || { joined: 0, target: 0, sent: 0, interviews: 0 };
      a.joined += p.joined; a.target += p.target; a.sent += p.sent; a.interviews += p.interviews;
      byTl.set(r.tlUserId, a);
    }
  });
  return rows.map((r) => {
    if (r.former) return r;
    let p = null;
    if (r.roleGroup === 'RECRUITER') p = period.rows[r.id] || null;
    else if (r.roleGroup === 'TL' && byTl.get(r.id)) {
      const a = byTl.get(r.id);
      const pct = a.target > 0 ? Math.round((a.joined / a.target) * 100) : null;
      p = { ...a, pct, band: tone(a.joined, a.target), achBand: ach(pct) };
    }
    return p ? { ...r, period: p } : r;
  });
}
const peoplePred = eachOf((r, k, v) => peoplePredOne(r, k, v));
function peoplePredOne(r, k, v) {
  switch (k) {
    // several values at once (a comma list): any of them
    case 'stl': return many(v).includes(lc(r.stl));
    case 'seat': return many(v).includes(lc(r.seat));
    case 'location': return many(v).includes(lc(r.location));
    case 'empStatus': return many(v).includes(lc(r.employmentStatus));
    case 'perf': return !!r.period && many(v).includes(lc(r.period.band));
    case 'ach': return !!r.period && many(v).includes(lc(r.period.achBand));
    case 'open': return v === 'yes' ? hasOpenWork(r) : !hasOpenWork(r);
    case 'hasJoin': return v === 'yes' ? hasJoinings(r) : !hasJoinings(r);
    case 'jFrom': return !!r.joinedCompanyOn && r.joinedCompanyOn >= v;
    case 'jTo': return !!r.joinedCompanyOn && r.joinedCompanyOn <= v;
    case 'role': return r.roleGroup === v;
    case 'dept': return deptsOf(r).includes(v);
    case 'section': return sectionsOf(r).includes(v);
    case 'tl': return v.startsWith('id:') ? r.tlUserId === v.slice(3) : lc(r.tl) === lc(v.slice(5));
    case 'client': return (r.clientOptions || []).some((c) => c.id === v);
    case 'status': return v === 'Former' ? isFormer(r) : !isFormer(r);
    default: return true;
  }
}
const monthYear = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '?');
// "Medical · Oct 2025 – Jan 2026" — one line per department they worked in;
// the picked department first and in bold.
function Stints({ r, dept }) {
  const list = [...(r.stints || [])].sort((a, b) => (b.department === dept) - (a.department === dept));
  if (!list.length) return <span className="cell-muted">—</span>;
  return list.map((s) => (
    <span key={s.department} className={`fh-stint${s.department === dept ? ' is-picked' : ''}`} title={s.via.join(', ')}>
      {`${s.department} · ${monthYear(s.from)} – ${monthYear(s.to)}`}
    </span>
  ));
}

// PERFORMANCE SNAPSHOT (ATS layout v3 §5) — for the people listed below:
// sent to the client, at interview, joined. Each bar is scaled to the best
// in the list and opens the exact list it counts (metricLink — the same sets
// as the table's numbers). Sent and Interviews are where people are NOW;
// Joined is everyone who joined.
// DETAIL (founder 2026-11-30: "idhi inka detail ga kaavali, with clear explanation tho"): four numbers, each with what it counts.
const SNAP = [
  ['submitted', 'With the client now', 'blue', 'People this recruiter sent to the client who are still in process there: at the client, shortlisted, in interview or selected. A person who joins moves to Joined; one who is rejected drops out of this number.'],
  ['interviews', 'In interview now', 'yellow', 'People at the interview step now (booked or done, waiting for the result), counted for the recruiter who had them when the interview was booked.'],
  ['selected', 'Selected, not joined yet', 'yellow', 'People selected or offered who have not joined yet, with this recruiter now.'],
  ['joined', 'Joined', 'green', 'Every joining credited to this recruiter: the recruiter who got the person selected. Work done before this recruiter joined TeamLink, or by the recruiter whose seat or job they took over, counts for that earlier recruiter.'],
];
const SNAP_RULES = [
  ['With the client now', SNAP[0][3]],
  ['In interview now', SNAP[1][3]],
  ['Selected, not joined yet', SNAP[2][3]],
  ['Joined', SNAP[3][3]],
  ['"Joinings of the earlier recruiter"', 'People now with this recruiter (they took over the seat or the job) who joined through the recruiter before them. Shown so nothing is hidden, but counted for the earlier recruiter. Click it to see the list.'],
  ['Who gets the credit', 'The name on the follow-up or step on that day, else the recruiter on the job. An imported sheet counts for the name in the sheet, unless that person had not joined TeamLink yet on that day: then the person in that seat that day gets it.'],
  ['Every number opens its list', 'Click a name to open the person, or a number to see exactly the people it counts.'],
];
const SNAP_TOP = 8;
// CANDIDATES MOVED RECENTLY, at the top (founder 2026-11-30: "candidates okari daggara nunchi inkokari daggara ki move ayinappudu, paina
// ney kanipinchali"): the last 7 days of hand-overs (by hand, a recruiter who left, taken off a job, a sheet correction), newest first,
// one line per day + from + to + how. The full history and the hand-over itself are on Recruiter handover.
function RecentMoves() {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let live = true;
    api.get('/ats/handover/history').then((r) => {
      if (!live) return;
      const since = Date.now() - 7 * 86400000;
      setRows((r.data.rows || []).filter((h) => new Date(h.at).getTime() >= since));
    }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);
  if (!rows || !rows.length) return null;
  const total = rows.reduce((n, h) => n + (Number(h.count) || 0), 0);
  const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  const how = (h) => (h.how === 'back to the sheet recruiter' ? 'Corrected to the sheet' : h.how);
  return (
    <section className="card pw-snap" style={{ marginBottom: 12 }}>
      <div className="pw-snap-head">
        <h3>{`Candidates moved recently · ${total.toLocaleString('en-IN')}`}</h3>
        <span className="small-muted">Last 7 days: candidates that went from one recruiter to another, newest first. <Link to="/ats/handover">Full history and hand over</Link></span>
      </div>
      <div style={{ display: 'grid', gap: 4 }}>
        {rows.slice(0, 12).map((h) => (
          <div key={`${h.at}|${h.from}|${h.to}|${h.kind}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'baseline', fontSize: 13, padding: '4px 0', borderTop: '1px solid var(--line, #e5e7eb)' }}>
            <span className="small-muted" style={{ minWidth: 56 }}>{day(h.at)}</span>
            <b>{`${h.count} candidate${h.count === 1 ? '' : 's'}`}</b>
            <span>{`${h.from || '—'} → ${h.to}`}</span>
            <span className="small-muted">{`${how(h)} · by ${h.by}${h.reason ? ` · ${h.reason}` : ''}`}</span>
          </div>
        ))}
        {rows.length > 12 && <Link className="small-muted" to="/ats/handover">{`${rows.length - 12} more in the history`}</Link>}
      </div>
    </section>
  );
}

function PerfSnapshot({ list, onOpen, noLinks = false }) {
  const [all, setAll] = useState(false);
  const people = list.filter((r) => !r.former && r.counts);
  const max = Object.fromEntries(SNAP.map(([k]) => [k, Math.max(1, ...people.map((r) => Number(r.counts[k]) || 0))]));
  const ranked = [...people]
    .filter((r) => SNAP.some(([k]) => Number(r.counts[k]) > 0))
    .sort((a, b) => (b.counts.joined || 0) - (a.counts.joined || 0) || (b.counts.submitted || 0) - (a.counts.submitted || 0) || String(a.name).localeCompare(String(b.name)));
  const shown = all ? ranked : ranked.slice(0, SNAP_TOP);
  return (
    <section className="card pw-snap">
      <div className="pw-snap-head">
        <h3>Performance snapshot</h3>
        <span className="small-muted">Each person&apos;s own results. Work done before someone joined, or by the recruiter whose seat or job they took over, stays with that recruiter.</span>
      </div>
      <details className="pw-snap-rules" style={{ margin: '4px 0 10px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>How these numbers are counted</summary>
        <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 220px) 1fr', gap: '6px 14px', margin: '8px 0 0', fontSize: 13 }}>
          {SNAP_RULES.map(([t, d]) => <Fragment key={t}><dt style={{ fontWeight: 600 }}>{t}</dt><dd style={{ margin: 0 }} className="small-muted">{d}</dd></Fragment>)}
        </dl>
      </details>
      {!ranked.length && <div className="small-muted pw-snap-empty">Nobody here has sent a person to a client yet.</div>}
      {shown.map((r) => (
        <div key={r.id} className="pw-snap-row">
          <div className="pw-snap-who">
            <button type="button" className="pw-person" onClick={() => onOpen(r.id)} title="Open their 360">{r.name}</button>
            <span className="pw-role-word">{roleWord(r)}</span>
            {r.department && <span className="small-muted">{[r.department, r.seatLabel || r.seat, r.tl ? `TL ${r.tl}` : null].filter(Boolean).join(' · ')}</span>}
            {/* the joinings that came with the candidates they took over: another recruiter's work, not counted (2026-11-04) */}
            {Number(r.counts.inheritedJoined) > 0 && (noLinks ? (
              <span className="small-muted" title="These joinings were done by the recruiter who had these candidates before; they are counted for that recruiter">
                {`${Number(r.counts.inheritedJoined).toLocaleString('en-IN')} joining${Number(r.counts.inheritedJoined) === 1 ? '' : 's'} of the earlier recruiter not counted`}
              </span>
            ) : (
              <Link className="small-muted" to={metricLink(r.id, 'inheritedJoined')} title="These joinings were done by the recruiter who had these candidates before; they are counted for that recruiter. Click to see them.">
                {`${Number(r.counts.inheritedJoined).toLocaleString('en-IN')} joining${Number(r.counts.inheritedJoined) === 1 ? '' : 's'} of the earlier recruiter not counted`}
              </Link>
            ))}
          </div>
          {SNAP.map(([k, label, tone, help]) => {
            const v = Number(r.counts[k]) || 0;
            // The number is the person's own; the bar is against the best here.
            const bar = (
              <>
                <span className="pw-snap-lbl" title={help}><span>{label}</span><b>{v ? v.toLocaleString('en-IN') : 'None'}</b></span>
                <ProgressBar value={v} max={max[k]} tone={v ? tone : 'grey'} />
              </>
            );
            return v && !noLinks
              ? <Link key={k} className="pw-snap-cell" to={metricLink(r.id, k)} title={`Open ${r.name}'s ${label.toLowerCase()}`}>{bar}</Link>
              : <span key={k} className="pw-snap-cell">{bar}</span>;
          })}
        </div>
      ))}
      {ranked.length > SNAP_TOP && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>
          {all ? 'Show the top 8' : `Show all ${ranked.length}`}
        </button>
      )}
    </section>
  );
}

function PeopleTab({
  rows: rowsRaw, loading, isLead, initialRole, onOpen, onOpenFormer, formerAllowed, formerLoading, clientsOf, onShown,
}) {
  const { user: me } = useAuth();
  // Every Team filter lives in the address bar (shareable, kept on Back): search, the pickers below and the new ones.
  const xf = useListXf('team', me, { extraKeys: ['q', 'dept', 'section', 'tl', 'client', 'status'] });
  const [period, setPeriod] = useState(null);
  const pKey = xf.values.range ? `${xf.values.range}|${xf.values.from || ''}|${xf.values.to || ''}` : '';
  useEffect(() => {
    if (!pKey || (xf.values.range === 'custom' && !(xf.values.from && xf.values.to))) { setPeriod(null); return undefined; }
    let live = true;
    api.get('/ats/team/period', { params: { range: xf.values.range, from: xf.values.from, to: xf.values.to } })
      .then((r) => { if (live) setPeriod(r.data); })
      .catch(() => { if (live) setPeriod(null); });
    return () => { live = false; };
  }, [pKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => overlayPeriod(rowsRaw, period), [rowsRaw, period]);
  const presentRoles = useMemo(() => ROLE_SWITCH.filter(([id]) => rows.some((r) => r.roleGroup === id)), [rows]);
  const defaultRole = presentRoles[0] ? presentRoles[0][0] : 'RECRUITER';
  const [roleSel, setRoleSel] = useState(initialRole || '');
  const role = presentRoles.some(([id]) => id === roleSel) ? roleSel : defaultRole;
  const q = xf.values.q || '';
  const setQ = (v) => xf.set({ q: v });
  const dept = xf.values.dept || '';
  const setDept = (v) => xf.set({ dept: v });
  const section = xf.values.section || '';
  const setSection = (v) => xf.set({ section: v });
  const tl = xf.values.tl || '';
  const setTl = (v) => xf.set({ tl: v });
  const client = xf.values.client || '';
  const setClient = (v) => xf.set({ client: v });
  // WHOLE HISTORY: a search also looks at the people who have left (unless Active / Former was picked on purpose)
  const status = xf.values.status === 'all' ? '' : (xf.values.status || (q.trim() ? '' : 'Active'));
  const setStatus = (v) => xf.set({ status: v === '' ? 'all' : v });
  const [sort, setSort] = useState({ key: '', dir: 'desc' });
  const firstRole = useRef(true);
  useEffect(() => {
    if (firstRole.current) { firstRole.current = false; return; }
    xf.set({ section: '', tl: '', client: '' }); setSort({ key: '', dir: 'desc' });
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  const inRole = useMemo(() => rows.filter((r) => r.roleGroup === role), [rows, role]);
  // Everyone in scope — current and former (the page merges them) — searched;
  // the panel's options are counted over this.
  const searched = useMemo(() => rows
    .filter((r) => !q || `${r.name} ${r.employeeCode || ''} ${r.recruiterCode || ''} ${r.seatLabel || ''} ${r.seat || ''} ${r.section || ''} ${r.department || ''}`.toLowerCase().includes(lc(q))), [rows, q]);
  const values = useMemo(() => ({
    role, dept, section, tl, client, status,
    stl: xf.values.stl || '', seat: xf.values.seat || '', location: xf.values.location || '', empStatus: xf.values.empStatus || '',
    perf: xf.values.perf || '', ach: xf.values.ach || '', open: xf.values.open || '', hasJoin: xf.values.hasJoin || '',
    jFrom: xf.values.jFrom || '', jTo: xf.values.jTo || '',
  }), [role, dept, section, tl, client, status, xf.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const facets = useLocalFacets(searched, PEOPLE_FIELDS, values, peoplePred);

  const list = useMemo(() => {
    const out = applyFilters(searched, values, peoplePred);
    if (!sort.key) return out;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...out].sort((a, b) => {
      if (sort.key === 'name') return dir * String(a.name).localeCompare(String(b.name));
      const x = (a.counts || {})[sort.key];
      const y = (b.counts || {})[sort.key];
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return dir * (x - y) || String(a.name).localeCompare(String(b.name));
    });
  }, [searched, values, sort]);

  const cols = PEOPLE_COLUMNS[role] || [];
  const nameLabel = { RECRUITER: 'Person', BDE: 'Client manager', TL: 'Dept Head' }[role];
  const noun = { RECRUITER: 'recruiters', BDE: 'client managers', TL: 'dept heads' }[role] || 'people';
  const roleCount = (id) => ((facets.role || []).find((o) => o.value === id) || {}).count || 0;
  const chips = [
    role !== defaultRole && { key: 'role', label: 'Role', value: (ROLE_SWITCH.find(([id]) => id === role) || [])[1] || role, onRemove: () => setRoleSel(defaultRole) },
    dept && { key: 'dept', label: 'Department', value: dept, onRemove: () => { setDept(''); setSection(''); } },
    section && { key: 'section', label: 'Section', value: section, onRemove: () => setSection('') },
    tl && { key: 'tl', label: 'Team lead', value: optLabel(facets.tl, tl, tl.slice(tl.indexOf(':') + 1)), onRemove: () => setTl('') },
    client && { key: 'client', label: 'Client', value: optLabel(facets.client, client, 'Selected'), onRemove: () => setClient('') },
    status !== 'Active' && { key: 'status', label: 'Showing', value: status === 'Former' ? 'Former people' : 'Active + former', onRemove: () => setStatus('Active') },
  ].filter(Boolean);
  const clearAll = () => { setRoleSel(defaultRole); xf.clear(); };
  // The page's export takes exactly the rows shown.
  useEffect(() => { if (onShown) onShown(list.map((r) => r.id), status); }, [list, status, onShown]);
  const statusCount = (v) => ((facets.status || []).find((o) => o.value === v) || {}).count || 0;
  const sortOptions = [
    ['', 'Default order'], ['name:asc', 'Name A–Z'], ['name:desc', 'Name Z–A'],
    ...cols.map(([id, label]) => [`${id}:desc`, `Most ${label.toLowerCase()}`]),
  ];
  if (sort.key && !sortOptions.some(([k]) => k === sortValue(sort))) {
    const col = cols.find(([id]) => id === sort.key);
    sortOptions.push([sortValue(sort), col ? `Fewest ${col[1].toLowerCase()}` : sortValue(sort)]);
  }
  const bdeEmpty = role === 'BDE' && inRole.length > 0 && inRole.every((r) => !(r.counts && r.counts.clients));
  const showCols = role === 'BDE' ? cols.slice(0, 6) : cols;
  const extraCols = role === 'BDE' ? cols.slice(6) : [];

  const teamFacets = { ...facets, perf: period ? facets.perf : [], ach: period ? facets.ach : [] };
  return (
    <>
      <FilterBar
        config={configFor('team', me)}
        values={xf.values}
        onChange={xf.set}
        facets={teamFacets}
        total={list.length}
        noun={noun}
        onClear={clearAll}
        canClear={Object.keys(xf.values).length > 0}
        allTime={Object.keys(xf.values).length > 0}
        storageKey="team-people"
        className="fbar-team"
      />
      {period && <div className="small-muted pw-notice">{`Results for ${period.range.label}: sent to the client, interviews booked, joinings counted by the joinings rule (people who dropped are not counted) and the target for those months.`}</div>}
      {isLead && (
        <ListToolbar
          search={q}
          onSearch={setQ}
          placeholder={`Search ${nameLabel.toLowerCase()} name or code`}
          filterCount={chips.length}
          sort={sortValue(sort)}
          sortOptions={sortOptions}
          onSort={(v) => setSort(parseSort(v))}
          chips={[...chips, q && { key: 'q', label: 'Search', value: q, onRemove: () => setQ('') }].filter(Boolean)}
          onClearAll={clearAll}
          panel={(
            <>
              {presentRoles.length > 1 && (
                <PanelField label="Role">
                  <Combo value={role} onChange={(e) => setRoleSel(e.target.value)} aria-label="Role">
                    {presentRoles.map(([id, label]) => <option key={id} value={id}>{`${label} (${fmt(roleCount(id))})`}</option>)}
                  </Combo>
                </PanelField>
              )}
              <FacetSelect multi label="Department" value={dept} onChange={(v) => { setDept(v); setSection(''); }} options={facets.dept} allLabel="All departments" />
              {role !== 'BDE' && <FacetSelect multi label="Section" value={section} onChange={setSection} options={facets.section} allLabel="All sections" />}
              {role === 'RECRUITER' && <FacetSelect multi label="Team lead" value={tl} onChange={setTl} options={facets.tl} allLabel="All team leads" />}
              {role === 'BDE' && <FacetSelect multi label="Client" value={client} onChange={setClient} options={facets.client} allLabel="All clients" />}
            </>
          )}
        />
      )}
      {bdeEmpty && (
        <div className="notice pw-notice">
          <b>No client manager has a client yet.</b> Set one on each client in <Link to="/clients">Clients</Link>, and these numbers fill in.
        </div>
      )}
      {loading
        ? <div className="small-muted" style={{ padding: 16 }}>Loading...</div>
        : (
          <>
            {isLead && status !== 'Former' && <RecentMoves />}
            {isLead && status !== 'Former' && <PerfSnapshot list={list.map((r) => (r.period ? { ...r, counts: { ...(r.counts || {}), submitted: r.period.sent, interviews: r.period.interviews, joined: r.period.joined, inheritedJoined: 0 } } : r))} onOpen={onOpen} noLinks={!!period} />}
            <div className="pw-tablebar">
              <span className="small-muted">
                {status === 'Former' ? 'Click a name to see their work history.' : 'Click a name or a number to see the list.'}
              </span>
              {isLead && formerAllowed && (
                <div className="fh-seg" role="group" aria-label="Active or former people">
                  {[['Active', 'Active', statusCount('Active')], ['Former', 'Former', statusCount('Former')], ['', 'All', null]].map(([v, label, n]) => (
                    <button key={label} type="button" className={status === v ? 'on' : ''} aria-pressed={status === v} onClick={() => setStatus(v)}>
                      {label}
                      {v === 'Former' && formerLoading ? <span className="n">…</span> : (n ? <span className="n">{fmt(n)}</span> : null)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {status !== 'Active' && formerLoading && <div className="small-muted pw-notice">Loading the people who have left...</div>}
            <div className="tbl-wrap">
              <table className="pw-table">
                <thead>
                  <tr>
                    <SortTh id="name" label={nameLabel} sort={sort} setSort={setSort} />
                    {role === 'RECRUITER' && <><th>Department · Section</th><th title="TL = team lead">Team lead</th><th>Clients<Help text="Clients of the open requirements given to them" /></th></>}
                    {role === 'TL' && <><th>Department</th><th>Section</th></>}
                    {showCols.map(([id, label, title]) => <SortTh key={id} id={id} label={label} title={title} sort={sort} setSort={setSort} num />)}
                    {extraCols.map(([id, label, title]) => <SortTh key={id} id={id} label={label} title={title} sort={sort} setSort={setSort} num />)}
                    {period && role !== 'BDE' && ['Sent', 'Interviews', 'Joined', 'Target', 'Reached'].map((h) => <th key={h} className="num" title={`${h} in ${period.range.label}`}>{`${h} (period)`}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const c = r.counts || {};
                    // A former person opens their work history; everyone else their 360.
                    const open = r.former ? () => onOpenFormer(r.id) : () => onOpen(r.id);
                    const t = r.totals || {};
                    return (
                      <tr key={r.id} className={r.former ? 'pw-former pw-click' : 'pw-click'} onClick={open}>
                        <td>
                          <button type="button" className="pw-person" onClick={(e) => { e.stopPropagation(); open(); }} title={r.former ? `Open ${r.name}'s work history` : `Open ${r.roleLabel} 360`}>{r.name}</button>
                          {roleWord(r) && <span className="pw-role-word">{roleWord(r)}</span>}
                          {r.role === 'STL' && <span className="small-muted"> · STL</span>}
                          {(r.seatLabel || r.recruiterCode) && <div className="small-muted">{r.seatLabel || r.recruiterCode}</div>}
                          {r.lastActiveAt && !r.former && <div className="small-muted" title="The last time one of their people moved">{`Last activity ${ago(r.lastActiveAt)}`}</div>}
                          {r.status === 'Left' && !r.former && <div><span className="fh-leftline">Left</span></div>}
                          {r.former && <div><span className="fh-leftline">{r.leftOn ? `Left on ${day(r.leftOn)}` : 'Left · last day not recorded'}</span></div>}
                          {r.former && role === 'BDE' && <div className="small-muted"><Stints r={r} dept={dept} /></div>}
                        </td>
                        {role === 'RECRUITER' && (
                          <>
                            <td>
                              {r.former ? <Stints r={r} dept={dept} /> : (r.department || <span className="cell-muted">—</span>)}
                              {(r.former ? (r.sections || []).join(', ') : r.section) && <div className="small-muted">{r.former ? (r.sections || []).join(', ') : r.section}</div>}
                            </td>
                            <td>{r.tl || <span className="cell-muted">—</span>}</td>
                            <td className="pw-clients">{(() => {
                              const names = r.former ? [] : [...((clientsOf && clientsOf.get(r.id)) || [])].sort();
                              if (!names.length) return <span className="cell-muted">—</span>;
                              return <span title={names.join(', ')}>{`${names.length} · ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`}</span>;
                            })()}</td>
                          </>
                        )}
                        {role === 'TL' && (
                          <>
                            <td>{r.former ? <Stints r={r} dept={dept} /> : (r.department || <span className="cell-muted">—</span>)}</td>
                            <td>{(r.former ? (r.sections || []).join(', ') : r.section) || <span className="cell-muted">—</span>}</td>
                          </>
                        )}
                        {!r.former && [...showCols, ...extraCols].every(([id]) => !c[id])
                          ? (
                            // A person with nothing yet: one plain line, never a row of dashes.
                            <td colSpan={showCols.length + extraCols.length} className="small-muted pw-nodata">
                              {role === 'BDE' ? 'No clients yet' : 'No requirements yet'}
                            </td>
                          )
                          : r.former
                          ? (
                            <td colSpan={showCols.length + extraCols.length} className="small-muted">
                              {t.added
                                ? `Their work: ${fmt(t.jobs)} requirement(s) · ${fmt(t.added)} candidate(s) added · ${fmt(t.sent)} sent to client · ${fmt(t.interviews)} interview(s) · ${fmt(t.joined)} joined`
                                : 'No ATS work recorded under their name'}
                            </td>
                          )
                          : [...showCols, ...extraCols].map(([id, label]) => (
                            <td key={id} className="num">
                              <NumLink to={metricLink(r.id, id)} value={c[id]} title={`Open ${r.name}'s ${label.toLowerCase()}`} />
                            </td>
                          ))}
                        {period && role !== 'BDE' && (r.period
                          ? (
                            <>
                              <td className="num">{fmt(r.period.sent)}</td>
                              <td className="num">{fmt(r.period.interviews)}</td>
                              <td className="num"><b>{fmt(r.period.joined)}</b></td>
                              <td className="num">{r.period.target ? fmt(r.period.target) : '—'}</td>
                              <td className="num" title={PERF_WORDS[r.period.band]}>{r.period.pct === null ? '—' : `${r.period.pct}%`}</td>
                            </>
                          )
                          : <td colSpan={5} className="small-muted">—</td>)}
                      </tr>
                    );
                  })}
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={1 + (role === 'RECRUITER' ? 3 : role === 'TL' ? 2 : 0) + cols.length + (period && role !== 'BDE' ? 5 : 0)} style={{ padding: 0 }}>
                        <EmptyState
                          compact
                          icon="👥"
                          title={status === 'Former'
                            ? (formerLoading ? 'Loading the people who have left...' : `No former ${noun}${dept ? ` in ${dept}` : ' in your area'}.`)
                            : (chips.length || q ? 'Nobody matches these filters.' : `No ${noun} in your area yet.`)}
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <ListFooter from={list.length ? 1 : 0} to={list.length} total={list.length} noun={noun} />
          </>
        )}
    </>
  );
}

// ===========================================================================
// ASSIGNMENTS
// ===========================================================================
const ASSIGNMENT_STATUSES = ['Fully Assigned', 'Recruiter Missing', 'BDE Missing', 'TL Missing', 'Needs Assignment'];
const REQ_STATUS = [['live', 'Open'], ['CLOSED', 'Closed']]; // only Open / Closed (2026-10-13)
const ASSIGN_TONE = {
  'Fully Assigned': 'green', 'Recruiter Missing': 'amber', 'BDE Missing': 'amber', 'TL Missing': 'amber', 'Needs Assignment': 'red',
};

// On screen: no bare "TL" / "BDE" in a status (the filter values stay the same).
const ASSIGN_PLAIN = { 'TL Missing': 'Team lead missing', 'BDE Missing': 'Client manager missing' };
const personMatch = (value, p) => !!p && (value.startsWith('id:') ? p.id === value.slice(3) : lc(p.name) === lc(value.slice(5)));
const REQ_STATUS_LABEL = Object.fromEntries(REQ_STATUS);
const ASSIGN_FIELDS = [
  { key: 'status', get: (r) => [r.status === 'CLOSED' ? 'CLOSED' : 'live'], label: (v) => REQ_STATUS_LABEL[v] || v },
  { key: 'dept', get: (r) => r.department },
  { key: 'section', get: (r) => r.section },
  { key: 'tl', get: (r) => personKey(r.tl), label: (v, r) => r.tl.name },
  { key: 'recruiter', get: (r) => (r.recruiters || []).map(personKey), label: (v, r) => ((r.recruiters || []).find((p) => personKey(p) === v) || {}).name || v },
  { key: 'bde', get: (r) => (r.bde ? personKey(r.bde) : r.bdeRequired ? 'none' : null), label: (v, r) => (v === 'none' ? 'BDE missing (client reqs)' : (r.bde.label || r.bde.name)) },
  { key: 'client', get: (r) => r.client },
  { key: 'type', get: (r) => r.type },
  { key: 'assign', get: (r) => r.assignment },
];
const assignPred = eachOf((r, k, v) => assignPredOne(r, k, v));
function assignPredOne(r, k, v) {
  switch (k) {
    case 'status': return v === 'live' ? r.status !== 'CLOSED' : r.status === v;
    case 'dept': return r.department === v;
    case 'section': return r.section === v;
    case 'tl': return personMatch(v, r.tl);
    case 'recruiter': return (r.recruiters || []).some((p) => personMatch(v, p));
    case 'bde': return v === 'none' ? !!(r.bdeRequired && !r.bde) : personMatch(v, r.bde);
    case 'client': return r.client === v;
    case 'type': return r.type === v;
    case 'assign': return r.assignment === v;
    default: return true;
  }
}

function AssignmentsTab({ rows, error, initial }) {
  const navigate = useNavigate();
  const [q, setQ] = useState(initial.q || '');
  const [dept, setDept] = useState(initial.dept || '');
  const [section, setSection] = useState('');
  const [tl, setTl] = useState(initial.tl || '');
  const [recruiter, setRecruiter] = useState(initial.recruiter || '');
  const [bde, setBde] = useState(initial.bde || '');
  const [client, setClient] = useState(initial.client || '');
  const [type, setType] = useState(initial.type || '');
  const [status, setStatus] = useState(initial.status === undefined ? 'live' : initial.status);
  const [assign, setAssign] = useState(initial.assign || '');
  const [layout, setLayout] = useState('table');
  const all = rows || [];
  // The BDE team's lists carry no team lead / recruiter at all (the server leaves them out).
  const noStaff = all.length > 0 && all.every((r) => r.recruiters === undefined && r.tl === undefined);

  const [sort, setSort] = useState('');
  const searched = useMemo(() => all.filter((r) => !q || `${r.reqCode || ''} ${r.title} ${r.client} ${clientAliasText(r.client)}`.toLowerCase().includes(lc(q))), [all, q]);
  const values = useMemo(() => ({
    status, dept, section, tl, recruiter, bde, client, type, assign,
  }), [status, dept, section, tl, recruiter, bde, client, type, assign]);
  const facets = useLocalFacets(searched, ASSIGN_FIELDS, values, assignPred);

  const list = useMemo(() => {
    const out = applyFilters(searched, values, assignPred);
    if (!sort) return out;
    const by = {
      title: (r) => String(r.title || ''),
      client: (r) => String(r.client || ''),
    }[sort];
    if (by) return [...out].sort((a, b) => by(a).localeCompare(by(b)));
    // Needs Assignment first, Fully Assigned last.
    const rank = (r) => ASSIGNMENT_STATUSES.length - ASSIGNMENT_STATUSES.indexOf(r.assignment);
    return [...out].sort((a, b) => rank(b) - rank(a) || String(a.title || '').localeCompare(String(b.title || '')));
  }, [searched, values, sort]);
  const page = usePaged(list);
  const tally = useMemo(() => {
    const t = {};
    list.forEach((r) => { t[r.assignment] = (t[r.assignment] || 0) + 1; });
    return t;
  }, [list]);

  const nameOf = (v) => v.slice(v.indexOf(':') + 1);
  const chips = [
    dept && { key: 'dept', label: 'Department', value: dept, onRemove: () => { setDept(''); setSection(''); } },
    section && { key: 'section', label: 'Section', value: section, onRemove: () => setSection('') },
    tl && { key: 'tl', label: 'Team lead', value: optLabel(facets.tl, tl, nameOf(tl)), onRemove: () => setTl('') },
    recruiter && { key: 'rec', label: 'Recruiter', value: optLabel(facets.recruiter, recruiter, nameOf(recruiter)), onRemove: () => setRecruiter('') },
    bde && { key: 'bde', label: 'Client manager', value: bde === 'none' ? 'Missing' : optLabel(facets.bde, bde, nameOf(bde)), onRemove: () => setBde('') },
    client && { key: 'client', label: 'Client', value: client, onRemove: () => setClient('') },
    type && { key: 'type', label: 'Type', value: type, onRemove: () => setType('') },
    status !== 'live' && { key: 'status', label: 'Status', value: (REQ_STATUS.find(([v]) => v === status) || [])[1] || 'All', onRemove: () => setStatus('live') },
    assign && { key: 'assign', label: 'Assignment', value: assign, onRemove: () => setAssign('') },
  ].filter(Boolean);
  const clearAll = () => { setQ(''); setDept(''); setSection(''); setTl(''); setRecruiter(''); setBde(''); setClient(''); setType(''); setStatus('live'); setAssign(''); };

  if (error) return <div className="notice red">{error}</div>;
  return (
    <>
      <ListToolbar
        search={q}
        onSearch={setQ}
        placeholder="Search requirement, requirement code or client"
        filterCount={chips.length}
        sort={sort}
        sortOptions={[['', 'Default order'], ['title', 'Requirement A–Z'], ['client', 'Client A–Z'], ['assign', 'Needs assignment first']]}
        onSort={setSort}
        chips={[...chips, q && { key: 'q', label: 'Search', value: q, onRemove: () => setQ('') }].filter(Boolean)}
        onClearAll={clearAll}
        panel={(
          <>
            <FacetSelect multi label="Department" value={dept} onChange={(v) => { setDept(v); setSection(''); }} options={facets.dept} allLabel="All departments" />
            <FacetSelect multi label="Section" value={section} onChange={setSection} options={facets.section} allLabel="All sections" />
            {!noStaff && <FacetSelect multi label="Team lead" value={tl} onChange={setTl} options={facets.tl} allLabel="All team leads" />}
            {!noStaff && <FacetSelect multi label="Recruiter" value={recruiter} onChange={setRecruiter} options={facets.recruiter} allLabel="All recruiters" />}
            <FacetSelect multi label="Client manager (BDE)" value={bde} onChange={setBde} options={facets.bde} allLabel="All client managers" />
            <FacetSelect multi label="Client" value={client} onChange={setClient} options={facets.client} allLabel="All clients" />
            <FacetSelect multi label="Type" value={type} onChange={setType} options={facets.type} allLabel="Client + Internal" />
            <FacetSelect multi label="Status" value={status} onChange={setStatus} options={facets.status} allLabel="All statuses" />
            <FacetSelect multi label="Assignment" value={assign} onChange={setAssign} options={facets.assign} allLabel="Any assignment" />
          </>
        )}
      />
      {rows && list.length > 0 && (
        <div className="pw-assign-bar">
          <span className="pw-layout" role="group" aria-label="Layout">
            <button type="button" className={layout === 'table' ? 'active' : ''} onClick={() => setLayout('table')}>Table</button>
            {!noStaff && <button type="button" className={layout === 'tree' ? 'active' : ''} onClick={() => setLayout('tree')}>Hierarchy</button>}
          </span>
          {ASSIGNMENT_STATUSES.filter((s) => tally[s]).map((s) => (
            <button key={s} type="button" className={`pw-tally${assign === s ? ' on' : ''}`} onClick={() => setAssign(assign === s ? '' : s)} title={`Show only ${s}`}>
              <StatusChip tone={ASSIGN_TONE[s]}>{`${s} ${fmt(tally[s])}`}</StatusChip>
            </button>
          ))}
        </div>
      )}
      {rows === null && <div className="small-muted" style={{ padding: 16 }}>Loading...</div>}
      {rows && layout === 'tree' && list.length > 0 && <AssignmentTree rows={list} />}
      {rows && (layout === 'table' || list.length === 0) && (
        <div className="tbl-wrap">
          <table className="pw-table pw-assign">
            <thead>
              <tr>
                <th>Requirement</th><th>Client · type</th><th>Department · Section</th>{!noStaff && <th>Team lead</th>}{!noStaff && <th>Recruiter</th>}<th>Client manager</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {page.slice.map((r) => (
                <tr key={r.id} className="row-link" onClick={() => navigate(`/requirements/${r.id}`)}>
                  <td>
                    <div className="pw-name">{r.title}</div>
                    {r.reqCode && <div className="small-muted">{r.reqCode}</div>}
                  </td>
                  <td>
                    {r.client}
                    <div><StatusChip tone={r.internal ? 'blue' : 'grey'}>{r.type}</StatusChip></div>
                  </td>
                  <td>
                    {r.department || <span className="cell-muted">—</span>}
                    {r.section && <div className="small-muted">{r.section}</div>}
                  </td>
                  {!noStaff && <td>
                    {r.tl ? <span title={r.tl.source === 'seat' ? "From the recruiter's seat (not set on the requirement)" : undefined}>{r.tl.name}{r.tl.source === 'seat' && <span className="small-muted"> (seat)</span>}</span>
                      : <span className="pw-missing">Missing</span>}
                  </td>}
                  {!noStaff && <td>
                    {(r.recruiters || []).length
                      ? r.recruiters.map((p) => p.name).join(', ')
                      : <span className="pw-missing">Missing</span>}
                  </td>}
                  <td>
                    {!r.bdeRequired
                      ? <span className="cell-muted" title="Internal requirement — no client manager needed">—</span>
                      : r.bde
                        ? <span title={r.bde.source === 'client' ? "The client's client manager" : 'Named on the requirement'}>{r.bde.name}{r.bde.source === 'client' && <span className="small-muted"> (client owner)</span>}</span>
                        : <span className="pw-missing">Missing</span>}
                  </td>
                  <td>
                    <StatusChip tone={ASSIGN_TONE[r.assignment]}>{ASSIGN_PLAIN[r.assignment] || r.assignment}</StatusChip>
                    <div className="small-muted">{r.statusLabel}</div>
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ padding: 0 }}>
                    <EmptyState
                      compact
                      icon="📋"
                      title={all.length ? 'No requirements match these filters.' : 'No requirements in your area yet.'}
                      action={chips.length || q ? <button type="button" className="btn btn-sm" onClick={clearAll}>Clear filters</button> : null}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {list.length > 0 && (
            <ListFooter from={page.from} to={page.to} total={list.length} noun="requirements">
              <Pager page={page} noun="requirements" />
            </ListFooter>
          )}
        </div>
      )}
      {rows && layout === 'tree' && list.length > 0 && <ListFooter from={1} to={list.length} total={list.length} noun="requirements" />}
      <div className="small-muted pw-legend">
        <b>Fully Assigned</b> = {noStaff ? 'the client manager is named.' : 'team lead, recruiter and client manager named. Internal requirements need no client manager.'}
      </div>
    </>
  );
}

// Department → Section → TL → Recruiter → Requirement, and Client → BDE.
function group(rows, keyOf) {
  const m = new Map();
  rows.forEach((r) => { const k = keyOf(r) || '—'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return [...m.entries()].sort((a, b) => (a[0] === '—') - (b[0] === '—') || a[0].localeCompare(b[0]));
}
function MissingCount({ rows }) {
  const n = rows.filter((r) => r.assignment !== 'Fully Assigned').length;
  return <span className="small-muted">{`${fmt(rows.length)} requirement${rows.length === 1 ? '' : 's'}${n ? ` · ${fmt(n)} need people` : ''}`}</span>;
}
function AssignmentTree({ rows }) {
  const REQS_SHOWN = 12;
  return (
    <div className="pw-tree-wrap">
      <section className="pw-tree">
        <h4>By department and team</h4>
        {group(rows, (r) => r.department || 'No department').map(([d, dr]) => (
          <details key={d} open={rows.length < 60}>
            <summary><b>{d}</b> <MissingCount rows={dr} /></summary>
            {group(dr, (r) => r.section).map(([s, sr]) => (
              <details key={s} className="pw-tree-l2">
                <summary>{s} <MissingCount rows={sr} /></summary>
                {group(sr, (r) => (r.tl ? r.tl.name : 'Team lead missing')).map(([t, tr]) => (
                  <details key={t} className="pw-tree-l3">
                    <summary>{t === 'Team lead missing' ? <span className="pw-missing">Team lead missing</span> : <>Team lead {t}</>} <MissingCount rows={tr} /></summary>
                    {group(tr, (r) => ((r.recruiters || []).length ? r.recruiters.map((p) => p.name).join(', ') : 'Recruiter missing')).map(([rc, rr]) => (
                      <div key={rc} className="pw-tree-l4">
                        <div>{rc === 'Recruiter missing' ? <span className="pw-missing">Recruiter missing</span> : <>Recruiter {rc}</>} <MissingCount rows={rr} /></div>
                        <ul>
                          {rr.slice(0, REQS_SHOWN).map((r) => (
                            <li key={r.id}>
                              <Link to={`/requirements/${r.id}`}>{r.reqCode ? `${r.reqCode} · ` : ''}{r.title}</Link>
                              {' '}<StatusChip tone={ASSIGN_TONE[r.assignment]}>{r.assignment}</StatusChip>
                            </li>
                          ))}
                          {rr.length > REQS_SHOWN && <li className="small-muted">{`+${fmt(rr.length - REQS_SHOWN)} more — narrow with the filters`}</li>}
                        </ul>
                      </div>
                    ))}
                  </details>
                ))}
              </details>
            ))}
          </details>
        ))}
      </section>
      <section className="pw-tree">
        <h4>By client</h4>
        {group(rows, (r) => r.client).map(([c, cr]) => {
          const byBde = group(cr, (r) => (!r.bdeRequired ? 'Internal (no client manager)' : r.bde ? r.bde.name : 'Client manager missing'));
          return (
            <details key={c}>
              <summary><b>{c}</b> <MissingCount rows={cr} /></summary>
              <ul>
                {byBde.map(([b, br]) => (
                  <li key={b}>
                    {b === 'Client manager missing' ? <span className="pw-missing">Client manager missing</span> : b}
                    {' '}<span className="small-muted">{`${fmt(br.length)} requirement(s)`}</span>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </section>
    </div>
  );
}

// ===========================================================================
// PENDING ACTIONS
// ===========================================================================
const DUE_FILTER = [['overdue', '🔴 Late'], ['today', '🟠 Due today'], ['upcoming', '🔵 Upcoming'], ['none', 'No due date']];
const DUE_LABEL = Object.fromEntries(DUE_FILTER);
const PENDING_FIELDS = [
  { key: 'dept', get: (r) => r.department },
  { key: 'section', get: (r) => r.section },
  { key: 'tl', get: peopleTl, label: (v, r) => r.tl },
  { key: 'owner', get: (r) => (r.ownerUserId ? `id:${r.ownerUserId}` : r.owner ? `name:${r.owner}` : 'none'), label: (v, r) => (v === 'none' ? 'No named owner' : r.owner || 'Selected person') },
  { key: 'action', get: (r) => r.action },
  { key: 'due', get: (r) => r.dueStatus, label: (v) => DUE_LABEL[v] || v },
];
const pendingPred = eachOf((r, k, v) => pendingPredOne(r, k, v));
function pendingPredOne(r, k, v) {
  switch (k) {
    case 'dept': return r.department === v;
    case 'section': return r.section === v;
    case 'tl': return v.startsWith('id:') ? r.tlUserId === v.slice(3) : lc(r.tl) === lc(v.slice(5));
    case 'owner':
      if (v === 'none') return !(r.ownerUserId || r.owner);
      return v.startsWith('id:') ? r.ownerUserId === v.slice(3) : lc(r.owner) === lc(v.slice(5));
    case 'action': return r.action === v;
    case 'due': return r.dueStatus === v;
    default: return true;
  }
}

function PendingTab({ data, error, initial, selfId, selfMode }) {
  const navigate = useNavigate();
  const mayRemind = useCanRemind(!selfMode); // the server says whether this lead may press Remind
  const rows = data ? data.rows : null;
  const [q, setQ] = useState(initial.q || '');
  const [dept, setDept] = useState(initial.dept || '');
  const [section, setSection] = useState(initial.section || '');
  const [tl, setTl] = useState(initial.tl || '');
  const [owner, setOwner] = useState(initial.owner !== undefined ? initial.owner : (selfMode && selfId ? `id:${selfId}` : ''));
  const [action, setAction] = useState(initial.action || '');
  const [due, setDue] = useState(initial.due || '');
  const [sort, setSort] = useState('');
  const all = rows || [];
  const searched = useMemo(() => all.filter((r) => !q || `${r.candidate} ${r.requirement} ${r.reqCode || ''} ${r.client || ''} ${clientAliasText(r.client)}`.toLowerCase().includes(lc(q))), [all, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const values = useMemo(() => ({
    dept, section, tl, owner, action, due,
  }), [dept, section, tl, owner, action, due]);
  const facets = useLocalFacets(searched, PENDING_FIELDS, values, pendingPred);
  // "Me" (a recruiter's / BDE's default) stays choosable even with nothing of theirs pending.
  const ownerOptions = useMemo(() => {
    const out = (facets.owner || []).map((o) => (selfId && o.value === `id:${selfId}` ? { ...o, label: `${o.label} (me)` } : o));
    if (owner && owner !== 'none' && !out.some((o) => o.value === owner)) {
      out.unshift({ value: owner, label: owner.startsWith('id:') && owner.slice(3) === selfId ? 'Me' : 'Selected person', count: 0 });
    }
    return out;
  }, [facets.owner, owner, selfId]);

  const list = useMemo(() => {
    const out = applyFilters(searched, values, pendingPred);
    if (sort === 'due') {
      const t = (r) => (r.dueAt && r.dueStatus !== 'none' ? new Date(r.dueAt).getTime() : Infinity);
      return [...out].sort((a, b) => t(a) - t(b));
    }
    if (sort === 'candidate') return [...out].sort((a, b) => String(a.candidate || '').localeCompare(String(b.candidate || '')));
    return out;
  }, [searched, values, sort]);
  const page = usePaged(list);
  const dueTally = useMemo(() => {
    const t = {};
    list.forEach((r) => { t[r.dueStatus] = (t[r.dueStatus] || 0) + 1; });
    return t;
  }, [list]);

  const label = (opts, v) => (opts.find(([x]) => x === v) || [])[1] || v;
  const chips = [
    dept && { key: 'dept', label: 'Department', value: dept, onRemove: () => { setDept(''); setSection(''); } },
    section && { key: 'section', label: 'Section', value: section, onRemove: () => setSection('') },
    tl && { key: 'tl', label: 'Team lead', value: optLabel(facets.tl, tl, tl.slice(tl.indexOf(':') + 1)), onRemove: () => setTl('') },
    owner && { key: 'owner', label: 'Owner', value: owner === 'none' ? 'No named owner' : optLabel(ownerOptions, owner, owner.slice(owner.indexOf(':') + 1)), onRemove: () => setOwner('') },
    action && { key: 'action', label: 'Action', value: action, onRemove: () => setAction('') },
    due && { key: 'due', label: 'Due', value: label(DUE_FILTER, due), onRemove: () => setDue('') },
  ].filter(Boolean);
  const clearAll = () => { setQ(''); setDept(''); setSection(''); setTl(''); setOwner(''); setAction(''); setDue(''); };

  if (error) return <div className="notice red">{error}</div>;
  return (
    <>
      <ListToolbar
        search={q}
        onSearch={setQ}
        placeholder="Search name, requirement or client"
        filterCount={chips.length}
        sort={sort}
        sortOptions={[['', 'Default order'], ['due', 'Due soonest'], ['candidate', 'Name A–Z']]}
        onSort={setSort}
        chips={[...chips, q && { key: 'q', label: 'Search', value: q, onRemove: () => setQ('') }].filter(Boolean)}
        onClearAll={clearAll}
        panel={(
          <>
            <FacetSelect multi label="Department" value={dept} onChange={(v) => { setDept(v); setSection(''); }} options={facets.dept} allLabel="All departments" />
            <FacetSelect multi label="Section" value={section} onChange={setSection} options={facets.section} allLabel="All sections" />
            <FacetSelect multi label="Team lead" value={tl} onChange={setTl} options={facets.tl} allLabel="All team leads" />
            <FacetSelect multi label="Owner" value={owner} onChange={setOwner} options={ownerOptions} allLabel="Any owner" />
            <FacetSelect multi label="Next step" value={action} onChange={setAction} options={facets.action} allLabel="All next steps" />
            <FacetSelect multi label="Due" value={due} onChange={setDue} options={facets.due} allLabel="Any" />
          </>
        )}
      />
      {rows && list.length > 0 && (
        <div className="pw-assign-bar">
          {DUE_FILTER.filter(([k]) => dueTally[k]).map(([k, l]) => (
            <button key={k} type="button" className={`pw-tally${due === k ? ' on' : ''}`} onClick={() => setDue(due === k ? '' : k)} title={`Show only ${l}`}>
              <StatusChip tone={DUE_META[k][2]}>{`${l} ${fmt(dueTally[k])}`}</StatusChip>
            </button>
          ))}
        </div>
      )}
      {rows === null && <div className="small-muted" style={{ padding: 16 }}>Loading...</div>}
      {rows && (
        <div className="tbl-wrap">
          <table className="pw-table">
            <thead>
              <tr><th>Candidate</th><th>Requirement</th><th>Client</th><th>Step</th><th>Next step</th><th>Owner</th><th>Due</th></tr>
            </thead>
            <tbody>
              {page.slice.map((r) => (
                <tr key={r.id} className="row-link" onClick={() => navigate(`/candidates/${r.candidateId}`)}>
                  <td className="pw-name">{r.candidate}</td>
                  <td>
                    {r.requirement}
                    {r.reqCode && <div className="small-muted">{r.reqCode}</div>}
                  </td>
                  <td>{r.client || <span className="cell-muted">—</span>}</td>
                  <td><StatusChip status={r.stageLabel}>{r.stageLabel}</StatusChip></td>
                  <td><span className="link-btn">{r.action} →</span>{r.waitingOn && <div className="small-muted">{`waiting for the ${r.waitingOn.toLowerCase()}`}</div>}</td>
                  <td>
                    {r.owner
                      ? <span title={r.ownerSource === 'attributed' ? 'Not named on the requirement — the person doing this work' : undefined}>{r.owner}</span>
                      : <span className="pw-missing" title="The requirement names nobody for this step">No {r.ownerRole || 'owner'} named</span>}
                    {r.owner && r.ownerRole && <div className="small-muted">{r.ownerRole}</div>}
                    {mayRemind && r.ownerUserId && r.ownerUserId !== selfId && r.id && !/team lead|manager$|tl$/i.test(String(r.ownerRole || '')) && (
                      <div className="pwk-task-remind"><RemindButton recruiterId={r.ownerUserId} applicationId={r.applicationId || r.id} /></div>
                    )}
                  </td>
                  <td><DueChip status={r.dueStatus} dueAt={r.dueAt} source={r.dueSource} /></td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ padding: 0 }}>
                    <EmptyState
                      compact
                      icon="🎉"
                      title={all.length ? 'No tasks match these filters.' : 'No tasks waiting. You are all caught up.'}
                      action={chips.length || q ? <button type="button" className="btn btn-sm" onClick={clearAll}>Clear filters</button> : null}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {list.length > 0 && (
            <ListFooter from={page.from} to={page.to} total={list.length} noun="tasks">
              <Pager page={page} noun="tasks" />
            </ListFooter>
          )}
        </div>
      )}
      <div className="small-muted pw-legend">
        One row per person on a requirement: the next step, who does it, and by when. <b>Late</b> = the due date has passed.
      </div>
    </>
  );
}

// ===========================================================================
// THE LIST BEHIND A NUMBER (?view=list&person=&metric=)
// ===========================================================================
// FILTERS ON THE LIST (founder 2026-11-26: "ikkada kuda filters pettu"): built from the rows the list already has, so every choice has
// something behind it - Client, Requirement, Step, the date (Joined on / Updated), Owner, Late only, Status, Type - with Clear.
const LIST_FILTERS = {
  applications: [['client', 'Client', (r) => r.client], ['requirement', 'Requirement', (r) => [r.reqCode, r.requirement].filter(Boolean).join(' · ')], ['step', 'Step', (r) => r.stageLabel]],
  joined: [['client', 'Client', (r) => r.client], ['requirement', 'Requirement', (r) => [r.reqCode, r.requirement].filter(Boolean).join(' · ')], ['step', 'Step', (r) => r.stageLabel]],
  requirements: [['client', 'Client', (r) => r.client], ['status', 'Status', (r) => r.statusLabel], ['type', 'Type', (r) => r.type], ['tl', 'Team lead', (r) => r.tl]],
  actions: [['client', 'Client', (r) => r.client], ['step', 'Step', (r) => r.stageLabel], ['owner', 'Owner', (r) => r.owner], ['due', 'Due', (r) => DUE_LABEL[r.dueStatus] || r.dueStatus]],
  clients: [['status', 'Status', (r) => r.status]],
  people: [['section', 'Section', (r) => r.section]],
};
const dateOfRow = (kind, r) => String((kind === 'joined' ? r.joinDay : r.updatedAt) || '').slice(0, 10);
function MetricList({ personId, metric, onOpen }) {
  const navigate = useNavigate();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [pick, setPick] = useState({});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => { setPick({}); setFrom(''); setTo(''); setQ(''); }, [personId, metric]);
  useEffect(() => {
    setD(null);
    setError('');
    api.get(`/ats/team/${encodeURIComponent(personId)}`, { params: { metric } })
      .then((r) => setD(r.data))
      .catch((e) => setError(e.response?.data?.error || 'Could not open this list. Please try again.'));
  }, [personId, metric]);
  const defs = (d && LIST_FILTERS[d.kind]) || [];
  const dated = !!d && ['applications', 'joined'].includes(d.kind);
  const rows = useMemo(() => (d ? d.rows.filter((r) => (!q || JSON.stringify([r.candidate, r.requirement, r.title, r.name, r.client, clientAliasText(r.client), r.reqCode]).toLowerCase().includes(lc(q)))
    && defs.every(([k, , get]) => !pick[k] || String(get(r) || '—') === pick[k])
    && (!dated || ((!from || (dateOfRow(d.kind, r) && dateOfRow(d.kind, r) >= from)) && (!to || (dateOfRow(d.kind, r) && dateOfRow(d.kind, r) <= to))))) : []), [d, q, pick, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const optionsOf = (get) => [...new Set(((d && d.rows) || []).map((r) => String(get(r) || '—')))].sort((a, b) => a.localeCompare(b));
  const filtersOn = !!(q || from || to || Object.values(pick).some(Boolean));
  const page = usePaged(rows);
  if (error) return <div className="notice red">{error}</div>;
  if (!d) return <div className="small-muted" style={{ padding: 16 }}>Loading...</div>;
  const kind = d.kind;
  return (
    <>
      <div className="pw-list-head">
        <div>
          <h2>
            <button type="button" className="pw-person" onClick={() => onOpen(d.person.id)}>{d.person.name}</button>
            {` · ${d.label} `}
            <span className="pw-count">{fmt(d.total)}</span>
          </h2>
          {d.hint && <div className="small-muted">{d.hint}</div>}
        </div>
        <input placeholder="Search this list" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" />
      </div>
      {(defs.length > 0 || dated) && (
        <div className="pw-filters" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end', margin: '0 0 10px' }}>
          {defs.map(([k, label, get]) => {
            const opts = optionsOf(get);
            if (opts.length < 2 && !pick[k]) return null;
            return (
              <label key={k} className="small-muted" style={{ display: 'grid', gap: 2 }}>
                {label}
                <select value={pick[k] || ''} onChange={(e) => setPick({ ...pick, [k]: e.target.value })} aria-label={label} style={{ minWidth: 150, maxWidth: 260 }}>
                  <option value="">All</option>
                  {opts.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            );
          })}
          {dated && (
            <>
              <label className="small-muted" style={{ display: 'grid', gap: 2 }}>{d.kind === 'joined' ? 'Joined from' : 'Updated from'}<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="small-muted" style={{ display: 'grid', gap: 2 }}>to<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
            </>
          )}
          {filtersOn && <button type="button" className="btn btn-sm" onClick={() => { setPick({}); setFrom(''); setTo(''); setQ(''); }}>Clear filters</button>}
          <span className="small-muted" style={{ marginLeft: 'auto' }}>{filtersOn ? `${fmt(rows.length)} of ${fmt(d.rows.length)}` : ''}</span>
        </div>
      )}
      <div className="tbl-wrap">
        <table className="pw-table">
          <thead>
            {kind === 'requirements' && <tr><th>Requirement</th><th>Client</th><th>Type</th><th>Department · Section</th><th>Team lead</th><th>Recruiter</th><th>Status</th></tr>}
            {/* joined: the joining day itself (the day the record last changed read like a joining day, 2026-11-04) */}
            {(kind === 'applications' || kind === 'joined') && <tr><th>Candidate</th><th>Requirement</th><th>Client</th><th>Step</th><th>Next step</th><th>{kind === 'joined' ? 'Joined on' : 'Updated'}</th></tr>}
            {kind === 'clients' && <tr><th>Client</th><th className="num">Open requirements</th><th className="num">All requirements</th><th>Status</th></tr>}
            {kind === 'people' && <tr><th>Recruiter</th><th>Section</th><th className="num">Open requirements</th><th className="num">People in process</th><th className="num">Needs action</th></tr>}
            {kind === 'actions' && <tr><th>Candidate</th><th>Requirement</th><th>Client</th><th>Step</th><th>Next step</th><th>Owner</th><th>Due</th></tr>}
          </thead>
          <tbody>
            {kind === 'requirements' && page.slice.map((r) => (
              <tr key={r.id} className="row-link" onClick={() => navigate(`/requirements/${r.id}`)}>
                <td><div className="pw-name">{r.title}</div>{r.reqCode && <div className="small-muted">{r.reqCode}</div>}</td>
                <td>{r.client}</td>
                <td>{r.type}</td>
                <td>{[r.department, r.section].filter(Boolean).join(' · ') || '—'}</td>
                <td>{r.tl || '—'}</td>
                <td>{r.recruiter || '—'}</td>
                <td><StatusChip status={isOpenJob(r) ? 'Open' : 'Closed'}>{r.statusLabel}</StatusChip></td>
              </tr>
            ))}
            {(kind === 'applications' || kind === 'joined') && page.slice.map((r) => (
              <tr key={r.id} className="row-link" onClick={() => navigate(`/candidates/${r.candidateId}`)}>
                <td className="pw-name">{r.candidate}</td>
                <td>{r.requirement}{r.reqCode && <div className="small-muted">{r.reqCode}</div>}</td>
                <td>{r.client || '—'}</td>
                <td><StatusChip status={r.stageLabel}>{r.stageLabel}</StatusChip></td>
                <td>{r.nextAction ? <>{r.nextAction}{r.owner && <div className="small-muted">{r.owner}</div>}</> : <span className="cell-muted">—</span>}</td>
                <td>{kind === 'joined' ? (r.joinDay ? day(r.joinDay) : <span className="cell-muted" title="No joining date was entered for this person">Not recorded</span>) : day(r.updatedAt)}</td>
              </tr>
            ))}
            {kind === 'clients' && page.slice.map((r) => (
              <tr key={r.id} className={r.link ? 'row-link' : ''} onClick={r.link ? () => navigate(`/clients/${r.id}`) : undefined}>
                <td className="pw-name">{r.name}</td>
                <td className="num">{fmt(r.openRequirements)}</td>
                <td className="num">{fmt(r.requirements)}</td>
                <td>{r.status || '—'}</td>
              </tr>
            ))}
            {kind === 'people' && page.slice.map((r) => (
              <tr key={r.id} className="pw-click" onClick={() => onOpen(r.id)}>
                <td><button type="button" className="pw-person" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>{r.name}</button>{r.seatLabel && <div className="small-muted">{r.seatLabel}</div>}</td>
                <td>{r.section || '—'}</td>
                <td className="num"><NumLink to={metricLink(r.id, 'openRequirements')} value={r.counts.openRequirements} /></td>
                <td className="num"><NumLink to={metricLink(r.id, 'activeCandidates')} value={r.counts.activeCandidates} /></td>
                <td className="num"><NumLink to={metricLink(r.id, 'needsAction')} value={r.counts.needsAction} /></td>
              </tr>
            ))}
            {kind === 'actions' && page.slice.map((r) => (
              <tr key={r.id} className="row-link" onClick={() => navigate(`/candidates/${r.candidateId}`)}>
                <td className="pw-name">{r.candidate}</td>
                <td>{r.requirement}{r.reqCode && <div className="small-muted">{r.reqCode}</div>}</td>
                <td>{r.client || '—'}</td>
                <td><StatusChip status={r.stageLabel}>{r.stageLabel}</StatusChip></td>
                <td>{r.action}</td>
                <td>{r.owner || '—'}{r.ownerRole && <div className="small-muted">{r.ownerRole}</div>}</td>
                <td><DueChip status={r.dueStatus} dueAt={r.dueAt} source={r.dueSource} /></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan="7" style={{ padding: 0 }}><EmptyState compact icon="🗂️" title={q ? 'Nothing in this list matches the search.' : 'This list is empty.'} /></td></tr>
            )}
          </tbody>
        </table>
        {rows.length > 0 && <Pager page={page} noun="rows" />}
      </div>
    </>
  );
}

// ===========================================================================
// THE PAGE
// ===========================================================================
export default function Team() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const atsRole = (user && ((user.scopeRoles && user.scopeRoles.ats) || productRole(user, 'ats') || user.atsRole || user.role)) || '';
  const isAdmin = !!user && (ADMIN_ROLES.includes(user.role) || ADMIN_ROLES.includes(user.atsRole));
  const selfMode = !isAdmin && SELF_ROLES.includes(atsRole);
  const isLead = !selfMode;

  const legacy = LEGACY_TABS[searchParams.get('tab') || ''] || null;
  const rawView = searchParams.get('view') || (legacy && legacy.view) || 'people';
  // §13 (2026-10-03): 'whohas' = Who has pending work (leads), 'org' = Departments & teams (Admin).
  // 'followups' (2026-10-03): the Follow-ups screen is a tab here, not a module.
  // 'followlog' (2026-11-03): who followed up with which candidate / client, day by day ("history antha respective tls ki kanipinchali").
  const view = ['people', 'assignments', 'pending', 'list', 'whohas', 'org', 'followups', 'followlog'].includes(rawView) ? rawView : 'people';
  const leadView = isAdmin || ['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(atsRole);
  useEffect(() => {
    if (rawView === 'seats' && isAdmin) navigate('/admin/positions?tab=history', { replace: true });
  }, [rawView, isAdmin, navigate]);
  const setView = (v) => setSearchParams(v === 'people' ? {} : { view: v });
  // v4: the overview's tiles and quick actions open a tab below (and may pick
  // the People tab's role); the page then scrolls to the tabs.
  const goView = (v, extra = {}) => setSearchParams({ ...(v === 'people' ? {} : { view: v }), ...extra });
  const detailsRef = useRef(null);
  const lastSearch = useRef(null);
  useEffect(() => {
    const wanted = searchParams.has('view') || searchParams.has('role') || searchParams.has('tab');
    // The first run for an address (twice in dev StrictMode) is a page load.
    const smooth = lastSearch.current !== null && lastSearch.current !== location.search;
    lastSearch.current = location.search;
    if (!wanted || view === 'list' || !detailsRef.current) return undefined;
    requestAnimationFrame(() => {
      if (detailsRef.current) detailsRef.current.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    });
    if (smooth) return undefined;
    // A link straight to a tab: the overview above it is still filling in, so
    // the tabs move down — follow them, unless the person has scrolled away.
    let last = null;
    const timers = [700, 1600, 3000].map((ms) => setTimeout(() => {
      const el = detailsRef.current;
      if (!el || (last !== null && Math.abs(window.scrollY - last) > 4)) return;
      el.scrollIntoView({ behavior: 'auto', block: 'start' });
      last = window.scrollY;
    }, ms));
    return () => timers.forEach(clearTimeout);
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  // v4 header: the period the overview's chart covers.
  const [period, setPeriod] = useState('this_week');
  const today = todayLocal();
  const range = periodRange(period, today);
  const canAddMember = can(user, 'hrms', 'hrms', 'Employee Management', 'create');
  // A Recruiter's reports are their own (My reports): the team-wise interview numbers are not drawn for them, and the server refuses them anyway.
  const canReports = can(user, null, 'reports', 'ATS Reports', 'view') && !(selfMode && atsRole === 'RECRUITER');
  const canLeave = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'export');
  // Where "Performance report" / "Daily report" go: a Recruiter / BDE to their
  // own results when the role has them, everyone else to ATS Reports.
  const ownResults = selfMode && can(user, null, 'reports', 'My Results', 'view');
  // a BDE's own numbers are My business (the recruiter-wise and daily reports are not part of the BDE view, 2026-11-04)
  const bdeSelf = selfMode && atsRole === 'BDE';
  const reportTo = ownResults ? '/reports/my-results' : bdeSelf ? '/reports/ats?tab=mybusiness' : canReports ? '/reports/ats?tab=recruiters' : null;
  const dailyTo = ownResults ? '/reports/my-results' : bdeSelf ? null : canReports ? '/reports/ats?tab=daily' : null;

  // 360 drawer — closes whenever the address changes (a number was followed).
  const [openPerson, setOpenPerson] = useState(null);
  useEffect(() => { setOpenPerson(null); }, [location.search]);

  const [reloadKey, setReloadKey] = useState(0);
  const [people, setPeople] = useState({ rows: [], loading: true, error: '', bdeTl: null });
  useEffect(() => {
    setPeople((p) => ({ ...p, loading: true, error: '' }));
    api.get('/ats/team', { params: { shape: 'v2' } })
      .then((res) => setPeople({ rows: res.data.rows || [], loading: false, error: '', bdeTl: res.data.bdeTl || null }))
      .catch((e) => setPeople({ rows: [], loading: false, error: e.response?.data?.error || 'Could not load this page. Please try again.' }));
  }, [reloadKey]);
  const [assignments, setAssignments] = useState({ rows: null, error: '' });
  const [pending, setPending] = useState({ data: null, error: '' });
  useEffect(() => {
    // Loaded up front (not only on the tab) so the Assignments tab shows its count.
    if (assignments.rows === null && !assignments.error) {
      api.get('/ats/team', { params: { view: 'assignments' } })
        .then((res) => setAssignments({ rows: res.data.rows || [], error: '' }))
        .catch((e) => setAssignments({ rows: null, error: e.response?.data?.error || 'Could not load the requirements list. Please try again.' }));
    }
  }, [view, assignments, reloadKey]);
  useEffect(() => {
    if (pending.data === null && !pending.error) {
      api.get('/ats/team', { params: { view: 'pending' } })
        .then((res) => setPending({ data: res.data, error: '' }))
        .catch((e) => setPending({ data: null, error: e.response?.data?.error || 'Could not load the tasks. Please try again.' }));
    }
  }, [pending, reloadKey]);
  const reload = () => { setAssignments({ rows: null, error: '' }); setPending({ data: null, error: '' }); setReloadKey((k) => k + 1); };
  // A recruiter's assigned clients: the clients of the open jobs given to them.
  const clientsOf = useMemo(() => {
    const m = new Map();
    (assignments.rows || []).forEach((r) => {
      if (!isOpenJob(r) || !r.client || r.client === '—') return;
      (r.recruiters || []).forEach((x) => { if (!m.has(x.id)) m.set(x.id, new Set()); m.get(x.id).add(r.client); });
    });
    return m;
  }, [assignments.rows]);

  // FORMER PEOPLE (user, 2026-10-05) — everyone who has left, from HRMS, under
  // the departments they worked in (GET /ats/team?view=former). Leads only:
  // the server gives a Recruiter / BDE nobody. Loaded after the main list, so
  // "Former" is ready by the time it is clicked.
  const [former, setFormer] = useState({ rows: null, allowed: isLead, loading: false });
  const [openFormer, setOpenFormer] = useState(null);
  useEffect(() => { setOpenFormer(null); }, [location.search]);
  useEffect(() => {
    if (!isLead || people.loading) return undefined;
    let alive = true;
    setFormer((f) => ({ ...f, loading: true }));
    api.get('/ats/team', { params: { view: 'former' } })
      .then((res) => { if (alive) setFormer({ rows: res.data.rows || [], allowed: !!res.data.allowed, loading: false }); })
      .catch(() => { if (alive) setFormer({ rows: [], allowed: false, loading: false }); });
    return () => { alive = false; };
  }, [isLead, people.loading, reloadKey]);
  // Current + former in one list; a login that has left is listed once, as
  // the former person (with their history).
  const peopleRows = useMemo(() => {
    const base = people.rows;
    if (!former.rows || !former.rows.length) return base;
    const leftIds = new Set(former.rows.map((r) => r.userId).filter(Boolean));
    return [...base.filter((r) => !(r.status === 'Left' && leftIds.has(r.id))), ...former.rows];
  }, [people.rows, former.rows]);
  const [shown, setShown] = useState({ ids: null, status: 'Active' });
  const onShown = useCallback((ids, status) => setShown({ ids, status }), []);

  if (isClientUser(user)) {
    return (
      <div className="empty">
        <h3>Not available for your role</h3>
        <div>This page is only for the TeamLink team.</div>
      </div>
    );
  }

  const sp = (k) => searchParams.get(k) || undefined;
  const pendingInitial = { q: sp('q'), dept: sp('dept'), section: sp('section'), tl: sp('tl'), owner: searchParams.has('owner') ? searchParams.get('owner') : undefined, action: sp('action'), due: sp('due') };
  const assignInitial = {
    q: sp('q'), dept: sp('dept'), tl: sp('tl'), recruiter: sp('recruiter'), bde: sp('bde'), client: sp('client'), type: sp('type'),
    status: searchParams.has('status') ? searchParams.get('status') : undefined, assign: sp('assign'),
  };
  // A recruiter / BDE: the actions that are theirs (the tab opens on them).
  const pendingCount = pending.data
    ? (selfMode ? pending.data.rows.filter((r) => r.ownerUserId === (user && user.id)).length : pending.data.rows.length)
    : null;
  const [replyBadge] = useUnreadReplies(true);
  const VIEWS = [
    ['people', selfMode ? 'My Workload' : 'People & Workload', people.loading ? null : peopleRows.length, 'Recruiters, client managers and team leads in your area'],
    ['assignments', selfMode ? 'My Assignments' : 'Assignments', assignments.rows ? assignments.rows.filter((r) => isOpenJob(r)).length : null, 'Open requirements and who works on them'],
    ['pending', selfMode ? 'My tasks' : 'Tasks', pendingCount, selfMode ? 'Next steps that are yours' : 'Every next step and who does it'],
    ...(leadView ? [['whohas', 'Pending work', null, 'Who has work waiting, and a Remind button']] : []),
    ['followups', selfMode ? 'My follow-ups' : 'Follow-ups', replyBadge > 0 ? replyBadge : null, 'Who to contact, why, and by when. Replies from Mail, WhatsApp and SMS are in the Inbox'],
    ['followlog', selfMode ? 'My follow-up history' : 'Follow-up history', null, 'Who followed up with which candidate or client, day by day'],
    ...(isAdmin ? [['org', 'Departments & teams', null, 'Give a TL departments, move a recruiter — with history']] : []),
  ];
  const exportTab = view === 'people' ? 'recruiters' : view === 'assignments' ? 'assignments' : null;
  const exportIds = view === 'assignments' && assignments.rows ? assignments.rows.map((r) => r.id) : view === 'people' ? (shown.ids || people.rows.map((r) => r.id)) : null;

  return (
    <div className="pw-page">
      {!selfMode && <ReassignWork />}
      <div className="ak-page-head tv4-head">
        <div>
          <h1>{trZ(selfMode ? 'My Workload' : 'Team')}</h1>
          <p>{selfMode ? 'Your requirements, your numbers and your tasks — all in one place.' : 'Manage your team, track performance, workload and stay on top of activities.'}</p>
        </div>
        <div className="ak-page-tools">
          {view !== 'list' && (
            <>
              <span className="tv4-range" title="The period the performance chart covers">
                <Icon name="calendar" size={16} />
                {dmy(range.from)}
                <span className="tv4-arrow" aria-hidden="true">→</span>
                {dmy(range.to)}
              </span>
              <Combo className="tv4-period" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
                {PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </Combo>
            </>
          )}
          {exportTab ? (
            <AtsDataTools
              module="team"
              kinds={['requirement-assignments']}
              onImported={reload}
              body={() => ({ tab: exportTab, former: view === 'people' && shown.status !== 'Active' && !!former.rows, ids: exportIds })}
            />
          ) : null}
          {canAddMember && !selfMode && <Link className="btn btn-primary" to="/employees" title="Add Employee — creates their employee record and login (HRMS → Employees)">+ Add Team Member</Link>}
        </div>
      </div>

      {people.bdeTl && view !== 'list' && (
        <div className="notice pw-notice" style={{ background: '#eef5ff', borderColor: '#bcd4f7', color: '#173a6b' }}>
          <b>You lead the BDE team.</b>
          {' '}
          {people.bdeTl.clientManagers
            ? `${fmt(people.bdeTl.clientManagers)} client manager${people.bdeTl.clientManagers === 1 ? '' : 's'} (BDE EDU, MED, MFG ...) work for you. Their clients, requirements and people are below.`
            : 'No client manager is on the BDE desk yet.'}
        </div>
      )}
      {view !== 'list' && (
        <TeamOverview
          rows={peopleRows}
          loading={people.loading}
          selfMode={selfMode}
          isAdmin={isAdmin}
          period={period}
          today={today}
          user={user}
          onOpen={setOpenPerson}
          goView={goView}
          canAdd={canAddMember}
          canReports={canReports}
          canLeave={canLeave}
          reportTo={reportTo}
          dailyTo={dailyTo}
          reloadKey={reloadKey}
          bdeTl={!!people.bdeTl}
        />
      )}

      <div className="tv4-details" ref={detailsRef}>
      {view !== 'list' && (
        <div className="tv4-details-title">
          <h2>{selfMode ? 'My work in detail' : 'Team details'}</h2>
          <span>Lists, assignments, tasks and follow-ups — click any name or number to open it.</span>
        </div>
      )}
      <StatusTabs
        label="Section"
        // at most five on screen (founder 2026-11-20): Pending work, Follow-up history and Departments & teams under More when needed
        tabs={VIEWS.map(([key, label, count, hint]) => ({ key, label, count, hint, more: VIEWS.length > 5 && ['whohas', 'followlog', 'org'].includes(key) }))}
        value={view === 'list' ? 'people' : view}
        onChange={setView}
        note="The team's work: people and their load, who works on which requirement, tasks and follow-ups."
        hideZero={!isAdmin}
        // No "Seat History →" link here (2026-10-03): it is already in the menu
        // (Administration → Positions & Seat History).
      />

      {people.error && (
        <div className="notice red" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{people.error}</span>
          <button className="btn btn-sm" type="button" onClick={reload}>Retry</button>
        </div>
      )}

      {view === 'list' && (
        <>
          <button type="button" className="btn btn-sm btn-ghost pw-back" onClick={() => (window.history.length > 1 ? navigate(-1) : setView('people'))}>← Back</button>
          <MetricList key={location.search} personId={searchParams.get('person') || ''} metric={searchParams.get('metric') || ''} onOpen={setOpenPerson} />
        </>
      )}
      {view === 'people' && (
        <PeopleTab
          key={searchParams.get('role') || ''}
          rows={peopleRows}
          loading={people.loading}
          isLead={isLead}
          initialRole={(legacy && legacy.role) || searchParams.get('role') || ''}
          onOpen={setOpenPerson}
          onOpenFormer={setOpenFormer}
          formerAllowed={former.allowed}
          formerLoading={former.loading || (isLead && !former.rows)}
          clientsOf={clientsOf}
          onShown={onShown}
        />
      )}
      {view === 'assignments' && <AssignmentsTab key={location.search} rows={assignments.rows} error={assignments.error} initial={assignInitial} />}
      {view === 'whohas' && leadView && <PendingWork />}
      {view === 'followups' && <FollowUps embedded />}
      {view === 'followlog' && <TeamFollowUpHistory />}
      {view === 'org' && isAdmin && <DeptTeamsAdmin />}
      {view === 'pending' && (
        <PendingTab
          key={location.search}
          data={pending.data}
          error={pending.error}
          initial={pendingInitial}
          selfId={user && user.id}
          selfMode={selfMode}
        />
      )}
      </div>
      {openPerson && <Recruiter360 personId={openPerson} onClose={() => setOpenPerson(null)} />}
      {openFormer && <FormerHistory personId={openFormer} onClose={() => setOpenFormer(null)} />}
    </div>
  );
}

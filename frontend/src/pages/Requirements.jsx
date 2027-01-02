import BRAND from '../brand.js'; // NISH (IT staffing): Hiring type in place of Department
import WalkinQrButton from '../components/requirements/WalkinQrButton.jsx'; // walk-in QR of an internal opening (HR / Admin, 2026-12-05)
import { cloneElement, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useKeptState } from '../utils/keepPlace.jsx'; // Back to this page: the same view, sort, page and requirement (2026-12-03)
import { ListFilterStrip, useListXf } from '../components/ats/ListFilters.jsx';
import api from '../api';
import RequirementForm from '../components/RequirementForm.jsx';
import PostingStatusPanel from '../components/jobs/PostingStatusPanel.jsx';
import PostWalkthrough from '../components/jobs/PostWalkthrough.jsx'; // Save & Post: finish the by-hand boards, one after the other
import ScopeLine from '../components/ScopeLine.jsx';
import Pager from '../components/Pager.jsx';
import {
  requirementStatusLabel, requirementIsLive,
  deptLabel,
} from '../atsVocab';
import { useAuth } from '../context/AuthContext.jsx';
import { can, canRaiseRequirement, productRole } from '../permissions';
import AskAddJobModal from '../components/jobs/AskAddJobModal.jsx'; // a TL / STL / Recruiter asks the client manager to add a job (2026-10-13)
import JobDupWorklist, { JobDupTabs, useJobDupStatus } from '../components/jobs/JobDuplicates.jsx'; // the "Duplicate jobs" tab (2026-10-13)
import { splitPersonValue, useAtsWorkers } from '../components/PeopleFilter.jsx';
import AtsDataTools, { useAtsIoAccess } from '../components/AtsDataTools.jsx';
import ExportMenu from '../components/ExportMenu.jsx';
import HierarchyFilter, {
  EMPTY_HIERARCHY, toRequirementParams, hierarchyChips, useHierarchy, hierList, hierCsv,
} from '../components/HierarchyFilter.jsx';
import SavedViews from '../components/SavedViews.jsx';
import StatusChip from '../components/ui/StatusChip.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import ScrollTable from '../components/ScrollTable.jsx';
import ColumnChooser, { useColumns } from '../components/jobs/ColumnChooser.jsx';
import RequirementDrawer from '../components/jobs/RequirementDrawer.jsx';
import RequirementBulk from '../components/jobs/RequirementBulk.jsx';
import PostingDashboard from '../components/jobpublish/PostingDashboard.jsx'; // the "Posting" tab (job publishing engine)
import PublishPopup from '../components/jobpublish/PublishPopup.jsx'; // Post this job / Post selected jobs
// Pause (reason + date) / Close (filled or cancelled) — change list 2026-10-03 §5.
import { JobLifecycleDialog } from '../components/jobs/JobLifecycle.jsx';
import RequestJobModal from '../components/jobs/RequestJobModal.jsx';
import PostingTracker from '../components/jobdist/PostingTracker.jsx'; // job distribution: where jobs are posted / pending / expired (quick view)
import { placeName } from '../components/jobdist/distKit.js';
import PostedOnChips from '../components/jobs/reqsplit/PostedOnChips.jsx'; // 'Posted on' chips: Posted (link) / Queued / Needs your help / Failed
import { waitingText, secondaryActions, assignKinds } from '../components/jobs/reqActions.js';
import {
  PriorityChip, priorityLabel, ageText, slaInfo, lastActivityText, fmtDay, fmtWhen, nf,
} from '../components/jobs/reqFormat.jsx';
import '../components/jobs/jobs.css';
import '../components/jobs/reqrole.css';
import { ClientPausedBadge } from '../components/clients/ClientLifecycle.jsx';
import {
  StatusTabs, ListToolbar, FacetSelect, PanelField, useFacets, clientAndInternal,
} from '../components/ui/ListPageHeader.jsx';
import { deadlineInfo, DEADLINE_LABEL } from '../components/jobs/deadline.js';
import { useSpecTree, specName, qualName } from '../utils/specMaster'; // spec D
// ATS layout v3 — filters bar → cards (max 6) → charts (max 3) → table.
import { CandidatePick } from '../components/dashboard/DashGlance.jsx'; // one candidate -> their requirements (founder 2026-12-10)
import PageFilterBar, { rangeDates, yearsRangeText } from '../components/ui/PageFilterBar.jsx';
import { matchPreset, presetDates } from '../utils/dateRanges.js';
// Clients & Requirements v4 (2026-10-08) — the reference layout: KPI tiles,
// stage flow, needs attention, by department, top clients, the list and the
// "Selected requirement" panel. Same data (GET /requirements/summary + the list).
import {
  useJobsSummary, JobsKpis, StageFlow, AttentionRows, jobsAttention, ShareBars, RankList, Panel,
} from '../components/clientsreq-v4/JobsOverview.jsx';
import SelectedRequirement from '../components/clientsreq-v4/SelectedRequirement.jsx';
import { CrqHead, FilterCard } from '../components/clientsreq-v4/ListBits.jsx';
// The neat Jobs list (2026-10-09): department tags, "Not assigned", one main button per row.
import {
  useMedia, DeptTag, PersonName, ageSlaLine, rowPrimary,
} from '../components/clientsreq-v4/JobsListBits.jsx';
import '../components/clientsreq-v4/crq4-jobs-list.css';
import { JobStatusChip, jobStatusByKey } from '../components/jobs/reqStatus.jsx';
// "A new person gets it in 20–30 s" (user, 2026-10-05).
import {
  HowItWorks, FirstTips, Help, usePipelineSteps, stepStageFilter,
} from '../components/ui/Guide.jsx';
import Combo from '../components/Combo.jsx';
import { rowClickProps } from '../utils/rowClick.js';
import IntakeAssistant from '../components/mktb/IntakeAssistant.jsx'; // market wave B 02.13: a call note / e-mail -> a requirement draft
import BranchSwitchZ, { useWorkingBranch } from '../components/atsPlus/BranchSwitchZ.jsx'; // 05.11 the working branch (ATS wave 2 Z)
import { t as trZ } from '../i18n.jsx'; // the header buttons in Telugu / Hindi (ATS wave 2 Z, 13.06)

const JOB_TIPS = [
  'Each row is one requirement: a client (or our company) wants people for it.',
  'Click a row to see who works on it and how many people are at each step.',
  'People for a requirement are in Candidates & Pipeline.',
];
// The third tip says how a NEW job starts, and that is different for each login (2026-10-13: jobs are created by the BDE team and above).
const NEW_JOB_TIP = {
  add: 'Press + Add Requirement to start a new requirement.',
  request: 'Press + Request requirement to ask for a new requirement. A lead opens it.',
  ask: 'Need a new requirement? Press "Ask the client manager to add a requirement".',
};
// The server's tab names still say "Requirement" / "scope": everyday words on screen.
const plainWords = (s) => String(s || '')
  .replace(/in your scope/g, 'in your area').replace(/\bOverdue\b/g, 'Late');

// ---------------------------------------------------------------------------
// JOBS / REQUIREMENTS — per role (the user's role spec, 2026-09-29).
//
// Requirements ONLY. No tab strip: Clients is its own ATS menu entry, the
// agreements live in the Clients module, and the Job Portal is candidate
// intake under Candidates & Pipeline.
//
//   chips       per role, FROM THE SERVER (routes/requirements.js roleViewDefs):
//               Recruiter  My Requirements · Open  (Closed only on "Show closed")
//               TL         My Team · Unassigned · Open · Closed
//               BDE        My Clients · Open · Closed
//               Accounts   Joined / Billing
//               Admin/Mgmt All · Open · Closed · My Requirements · Unassigned
//   + Client | Internal filter, Search, Department · Status · Recruiter, More
//   columns     per role (§5); Columns ⚙ offers only what that role may see —
//               and the API does not send a commercial field to a role that
//               may not see it (Fee %, guarantee, invoice status)
//   row         Type badge (CLIENT / INTERNAL), "Assigned to" or an orange
//               Unassigned badge, Days Open (15+ red), mini pipeline
//               Screened → Submitted → Interview → Selected, ONE main action
//   bulk        checkbox for Admin, TL and BDE only
//   top         Add Requirement / Import / Template / Export by permission;
//               "X requirements unassigned" alert for TL / Admin
//
// The list is always scoped by the server; chips, filters and saved views can
// only narrow it. Every action button is also enforced by the API.
// ---------------------------------------------------------------------------

const COLUMNS = [
  { key: 'requirement', label: 'Req ID' },
  { key: 'client', label: 'Client' },
  { key: 'department', label: BRAND.itStaffing ? 'Hiring type' : 'Department' },
  { key: 'position', label: 'Requirement title' },
  { key: 'location', label: 'Location' },
  { key: 'tl', label: 'Team lead' },
  { key: 'recruiter', label: 'Recruiter' },
  { key: 'openings', label: 'Openings', sort: 'openings' },
  { key: 'skills', label: 'Skills' },
  { key: 'priority', label: 'Priority', sort: 'priority' },
  { key: 'daysOpen', label: 'Days open' },
  { key: 'myPipeline', label: 'My progress' },
  { key: 'pipeline', label: 'Progress' },
  { key: 'submittedRequired', label: 'Sent to client / needed' },
  { key: 'submissions', label: 'Sent to client' },
  { key: 'interviews', label: 'Interviews' },
  { key: 'selected', label: 'Selected' },
  { key: 'joined', label: 'Joined' },
  { key: 'fee', label: 'Fee %', commercial: true },
  { key: 'guarantee', label: 'Guarantee', commercial: true },
  { key: 'invoice', label: 'Invoice', commercial: true },
  { key: 'status', label: 'Status' },
  { key: 'nextAction', label: 'Next action' },
  // Columns ⚙ — available, not shown by default.
  { key: 'section', label: 'Section' },
  { key: 'bde', label: 'Client manager (BDE)' },
  { key: 'candidates', label: 'Candidates', sort: 'candidates' },
  { key: 'pendingReview', label: 'Waiting for check' },
  { key: 'stage', label: 'Step' },
  { key: 'sla', label: 'Age / SLA', sort: 'sla' },
  { key: 'lastActivity', label: 'Last activity' },
  { key: 'postedOn', label: 'Posted on' }, // the sites the job really has a posting on (Posted / Queued / Needs your help / Failed)
  { key: 'created', label: 'Posted', sort: 'created' },
  // User 2026-10-03: "12 Oct · 5 days left" (Target date, else Closing date).
  { key: 'deadline', label: 'Deadline' },
];
const ALL_KEYS = COLUMNS.map((c) => c.key);
// One-line ? tips on the headings a new person may not know.
const COL_TIPS = {
  openings: 'How many people the client wants for this requirement',
  myPipeline: 'Your people on this requirement, by step',
  pipeline: 'People on this requirement, by step: checking → sent → interview → selected',
  submittedRequired: 'People sent to the client so far / people the client wants',
  submissions: 'People sent to the client so far',
  daysOpen: 'Days since the requirement was opened',
  nextAction: 'The one thing to do now on this requirement',
  sla: 'Late = past the time allowed for its step',
  deadline: 'The date the client wants the requirement filled by',
  pendingReview: 'People waiting for a recruiter or team lead check',
  status: 'Open = people are being found; On hold = paused; Closed = done',
};

// §5 — the default columns per role (≤ 7, user 2026-10-05: "max 7 columns"),
// and what Columns ⚙ may add. The job code sits under the title; "Job ID"
// is an extra column.
const ROLE_COLS = {
  recruiter: {
    def: ['position', 'client', 'location', 'openings', 'myPipeline', 'status', 'nextAction'],
    extra: ['requirement', 'priority', 'daysOpen', 'skills', 'department', 'stage', 'sla', 'lastActivity', 'postedOn', 'created', 'deadline'],
  },
  tl: {
    def: ['position', 'client', 'recruiter', 'submittedRequired', 'daysOpen', 'status', 'nextAction'],
    extra: ['requirement', 'openings', 'priority', 'department', 'section', 'tl', 'location', 'skills', 'pipeline', 'candidates', 'pendingReview', 'stage', 'sla', 'lastActivity', 'postedOn', 'created', 'bde', 'deadline'],
  },
  bde: {
    def: ['position', 'client', 'recruiter', 'submissions', 'interviews', 'status', 'nextAction'],
    extra: ['requirement', 'tl', 'openings', 'selected', 'department', 'location', 'priority', 'daysOpen', 'pipeline', 'joined', 'fee', 'guarantee', 'invoice', 'bde', 'candidates', 'stage', 'sla', 'lastActivity', 'postedOn', 'created', 'deadline'],
  },
  accounts: {
    def: ['position', 'client', 'joined', 'fee', 'guarantee', 'invoice', 'nextAction'],
    extra: ['requirement', 'department', 'openings', 'status', 'created', 'deadline'],
  },
  // Admin / Management (v4 reference list, 2026-10-08): Req ID · Job title ·
  // Client · Department · Team lead · Recruiter · Openings · Status · Age / SLA ·
  // Next action. BDE, Posted, Priority, Deadline, Progress and Fee % are one
  // tick away in Columns ⚙.
  admin: {
    def: ['requirement', 'position', 'client', 'department', 'tl', 'recruiter', 'openings', 'status', 'sla', 'nextAction'],
    extra: ALL_KEYS,
  },
  other: {
    def: ['requirement', 'position', 'client', 'department', 'tl', 'recruiter', 'openings', 'status', 'sla', 'nextAction'],
    extra: ALL_KEYS.filter((k) => !['myPipeline'].includes(k)),
  },
};
ROLE_COLS.mgmt = ROLE_COLS.admin;

const SORTS = [
  ['created', 'Newest'], ['openings', 'Openings'], ['candidates', 'Candidates'], ['sla', 'Most late first'], ['priority', 'Priority'],
];

// The role this screen is drawn for, from the login's ATS role — the same
// answer the server gives (data.viewRole), known before the first response.
function roleOf(user) {
  const r = (user && user.scopeRoles && user.scopeRoles.ats) || productRole(user, 'ats');
  // The BDE TL reads every client job as an Admin does (2026-11-03); the server still cuts money and recruiter-side data.
  if (user && user.workflow && user.workflow.bdeTl) return 'admin';
  if (['SUPER_ADMIN', 'ADMIN'].includes(r) || ['SUPER_ADMIN', 'ADMIN'].includes(user && user.role)) return 'admin';
  return {
    MANAGER: 'mgmt', ASSISTANT_MANAGER: 'mgmt', RECRUITER: 'recruiter', TL: 'tl', BDE: 'bde', ACCOUNTANT: 'accounts',
  }[r] || 'other';
}

// Filters. `mine`, `sla`, `closing`, `nocand` have no dropdown — they come
// from saved views and show as chips like any other filter.
// The Created date range kept per login for this browser tab (sessionStorage), put back when the page is opened again. A preset
// ("This month") is kept as the word, so tomorrow it still means this month.
const DATES_KEY = (u) => `tl.reqDates:${(u && u.id) || ''}`;
function rememberedRange(u) {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(DATES_KEY(u)) || 'null');
    if (!v || !v.range) return { range: '', from: '', to: '' };
    const d = v.range === 'custom' ? { from: v.from, to: v.to } : presetDates(v.range);
    return { range: v.range, from: d.from || '', to: d.to || '' };
  } catch { return { range: '', from: '', to: '' }; }
}
function saveRange(u, range, f) {
  try { window.sessionStorage.setItem(DATES_KEY(u), JSON.stringify({ range, from: f.from || '', to: f.to || '' })); } catch { /* storage off */ }
}
const EMPTY_FILTERS = {
  search: '', clientId: '', location: '', clientState: '', clientDistrict: '', workStatus: '', bde: '', status: '', priority: '', from: '', to: '', mine: '', sla: '', agreement: '',
  closing: '', nocand: '',
  // The New button: only requirements posted in the last 7 days ('1').
  fresh: '',
  // hold | reopened (the On Hold / Reopened cards, backend utils/reqLife.js; founder 2026-12-10)
  life: '',
  // Client | Internal split (the actual workflow; internal hiring is not a separate module).
  type: '',
  // Deadline: overdue | week | month | none (routes/requirements.js listWhere).
  deadline: '',
  // spec D: master Qualification / Specialization ids ('none' = not mapped yet).
  qualificationId: '', specialisationId: '', title: '',
  // ATS layout v3: the status chain people see (?dstatus=, display only).
  dstatus: '',
  // NISH (IT staffing): Contract / Full Time / Contract to Hire (the bar's Hiring type; never set on TeamLink)
  jobType: '',
  city: '', positions: '', exp: '', immediate: '', // more filters of the shared bar (founder 2026-12-09)
  expYears: '', expFrom: '', expTo: '', // years of experience of the people on the job (founder 2026-12-09)
  locCur: '', locPref: '', // current / preferred location of the people on the job (founder 2026-12-09)
  candidateId: '', candidateName: '', // only the requirements one person is on (founder 2026-12-10)
};

// Only Open or Closed is ever shown (2026-10-13).
function simpleStatus(r) {
  return r.status === 'CLOSED' ? 'Closed' : 'Open';
}

function readSize() {
  try { const v = Number(window.localStorage.getItem('tl.requirements.pageSize')); return [25, 50, 100].includes(v) ? v : 25; } catch { return 25; }
}
const sameState = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const money = (v) => (v === undefined || v === null ? '—' : `₹${nf(Math.round(Number(v) || 0))}`);

// One row's file, straight from the server's scoped export.
async function exportOne(r) {
  const res = await api.post('/ats-io/export/requirements', JSON.stringify({ params: { ids: r.id }, view: 'all', ids: [r.id] }), {
    params: { format: 'xlsx' }, responseType: 'blob', headers: { 'Content-Type': 'text/plain' },
  });
  const cd = res.headers?.['content-disposition'] || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = (m && m[1]) || `${r.reqCode || 'requirement'}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}

// The 'Posted on' chips: the sites the engine posts to, every by-hand place that has a job on it (job distribution), then Expired and Not posted yet.
const POSTED_CORE = [['', 'Any'], ['naukri', 'Naukri'], ['foundit', 'Foundit'], ['shine', 'Shine'], ['career', 'Careers page']];
function postedChips(counts, active) {
  const extra = Object.keys(counts || {}).filter((k) => !['naukri', 'foundit', 'shine', 'career'].includes(k) && ((counts[k] || 0) > 0 || active === k)).map((k) => [k, placeName(k)]);
  return [...POSTED_CORE, ...extra, ['expired', 'Expired'], ['none', 'Not posted yet']];
}
// URGENT HIRING and WALK-IN beside the job title (founder 2026-12-30): seen in every list, without opening the Priority column.
function HiringTags({ r }) {
  if (r.priority !== 'Urgent' && !r.walkin) return null;
  return (
    <>
      {r.priority === 'Urgent' && <span className="reqprio reqprio-crit" style={{ marginLeft: 6 }}>🔴 Urgent Hiring</span>}
      {r.walkin && <span className="reqprio reqprio-high" style={{ marginLeft: 6 }}>🚶 Walk-in</span>}
    </>
  );
}

export default function Requirements() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const role = roleOf(user);
  // The Add Requirement form loads full client records only for the client
  // desk that may see them (Admin / BDE); everyone else picks from names.
  const clientDesk = ['admin', 'bde'].includes(role) && can(user, null, 'clients', 'Client List', 'view');

  const [data, setData] = useState({ rows: [], total: 0, counts: {}, pages: 1, permissions: {}, views: [] });
  // The server's answer once loaded; before that the same matrix answer.
  const commercial = data.permissions && data.permissions.commercial !== undefined
    ? !!data.permissions.commercial : can(user, 'ats', 'clients', 'Commercial Terms', 'view');
  const roleCols = ROLE_COLS[role] || ROLE_COLS.other;
  // Columns ⚙ may add only the columns this role may see (commercial ones
  // only when the server says this login holds Commercial Terms).
  const allowedCols = useMemo(() => [...new Set([...roleCols.def, ...roleCols.extra])]
    .filter((k) => commercial || !COLUMNS.find((c) => c.key === k)?.commercial), [role, commercial]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultCols = roleCols.def.filter((k) => allowedCols.includes(k));
  // v6 key: defaults cut to ≤ 9 per role (simplicity checklist 2026-10-03).
  // v8 for the roles whose defaults changed with the v4 list (Admin, Management, other).
  const colsVer = ['admin', 'mgmt', 'other'].includes(role) ? 8 : 7;
  const [cols, setCols] = useColumns(`tl.reqcols${colsVer}.${user?.id || 'anon'}.${role}`, allowedCols, defaultCols);
  const chooserColumns = COLUMNS.filter((c) => allowedCols.includes(c.key));
  const show = (k) => cols.includes(k) && allowedCols.includes(k);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // '' = the role's default chip (the server decides: §1 default tab).
  const [view, setView] = useKeptState('view', '');
  const [showClosed, setShowClosed] = useKeptState('showClosed', false);
  const [sort, setSort] = useKeptState('sort', 'created');
  const [dir, setDir] = useKeptState('dir', 'desc');
  const [page, setPage] = useKeptState('page', 1);
  const [size, setSizeState] = useState(readSize);
  const setSize = (s) => { setSizeState(s); try { window.localStorage.setItem('tl.requirements.pageSize', String(s)); } catch { /* ignore */ } };

  // LINKS INTO THIS LIST open it already filtered (People & Workload, the role
  // dashboards, Clients → + New Requirement / View Requirements):
  //   ?view=all|open|closed|mine|team|unassigned|myclients  ?mine=1
  //   ?status= ?clientId= ?type= ?department= ?tlId= ?recruiterId= ?bdeId=
  //   ?new=1 (&clientId=) opens Add Requirement.
  const [searchParams, setSearchParams] = useSearchParams();
  // Duplicate jobs: a tab inside Jobs (no sidebar entry); a bell link (?tab=duplicates) opens it. The address bar is cleaned below, so keep it in state.
  const [dupStatus, loadDupStatus] = useJobDupStatus();
  const [dupOn, setDupOn] = useState(() => searchParams.get('tab') === 'duplicates');
  const [postOn, setPostOn] = useState(() => searchParams.get('tab') === 'posting'); // the "Posting" tab
  const [publishFor, setPublishFor] = useState(null); // ids of the jobs in the Post popup
  const [trackerOpen, setTrackerOpen] = useState(false); // the Posting tracker quick view
  const urlMine = searchParams.get('mine') === '1';
  const urlNew = searchParams.get('new') === '1';
  const urlClient = searchParams.get('clientId') || '';
  const urlTitle = searchParams.get('title') || ''; // "Job to add" bell: opens the request form with the job already typed
  // the address bar is cleaned right after the first render, so keep what it asked for
  const firstUrl = useRef({ isNew: urlNew, client: urlClient, title: urlTitle });
  const urlView = searchParams.get('view');
  const remembered = useMemo(() => rememberedRange(user), []); // eslint-disable-line react-hooks/exhaustive-deps
  const initial = useMemo(() => ({
    filters: {
      ...EMPTY_FILTERS,
      status: searchParams.get('status') || (urlMine && urlView === 'open' ? 'LIVE' : ''),
      clientId: urlNew ? '' : urlClient,
      type: ['client', 'internal'].includes(searchParams.get('type')) ? searchParams.get('type') : '',
      bde: ['admin', 'mgmt'].includes(role) && searchParams.get('bdeId') ? `id:${searchParams.get('bdeId')}` : '',
      agreement: urlView === 'agreement' || searchParams.get('agreement') === 'pending' ? 'pending' : '',
      // spec D: ?specialisationId= (Reports → Specialization opens its jobs here).
      qualificationId: searchParams.get('qualificationId') || '',
      specialisationId: searchParams.get('specialisationId') || '',
      from: remembered.from, to: remembered.to,
    },
    h: role === 'recruiter' ? EMPTY_HIERARCHY : {
      ...EMPTY_HIERARCHY,
      department: searchParams.get('department') || '',
      tl: searchParams.get('tlId') ? `id:${searchParams.get('tlId')}` : '',
      recruiter: searchParams.get('recruiterId') ? `id:${searchParams.get('recruiterId')}` : '',
    },
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // ?mine=1 → the role's own-work chip (a recruiter's default already is).
    const wanted = urlMine ? (role === 'tl' ? 'team' : role === 'bde' ? 'myclients' : 'mine') : urlView;
    if (wanted && wanted !== 'agreement') setView(wanted);
    // The URL has done its job; keep the address bar clean so Clear really clears.
    if ([...searchParams.keys()].length) setSearchParams({}, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The filter panel edits a DRAFT; Apply commits it. Chips show what is
  // applied; removing one applies at once.
  // kept for this browser tab (Back from a requirement keeps them); a link that carries filters (?clientId=, ?department=) still wins
  const cameWithFilters = useRef([...searchParams.keys()].length > 0).current;
  const [applied, setApplied] = useKeptState('applied', initial);
  const [draft, setDraft] = useKeptState('draft', initial);
  useEffect(() => { if (cameWithFilters) { setApplied(initial); setDraft(initial); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const filters = applied.filters;
  const h = applied.h;
  // Spec 2026-10-03 §B: a filter chosen in the Filters panel applies at once
  // (its options are counted over what is applied). Only the search box is
  // a draft — it applies on Enter or after a short pause.
  const setDraftFilter = (patch) => {
    setDraft((d) => ({ ...d, filters: { ...d.filters, ...patch } }));
    if (!('search' in patch)) setApplied((a) => ({ ...a, filters: { ...a.filters, ...patch } }));
  };
  const setDraftH = (next) => { setDraft((d) => ({ ...d, h: next })); setApplied((a) => ({ ...a, h: next })); };
  const applyDraft = () => setApplied(draft);
  useEffect(() => {
    if (draft.filters.search === applied.filters.search) return undefined;
    const t = setTimeout(() => setApplied((a) => ({ ...a, filters: { ...a.filters, search: draft.filters.search } })), 450);
    return () => clearTimeout(t);
  }, [draft.filters.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const removeFilter = (patch, hPatch) => {
    const next = { filters: { ...applied.filters, ...(patch || {}) }, h: hPatch ? { ...applied.h, ...hPatch } : applied.h };
    setApplied(next);
    setDraft(next);
  };
  const clearFilters = () => { const e = { filters: EMPTY_FILTERS, h: EMPTY_HIERARCHY }; setApplied(e); setDraft(e); setBarRange(''); };

  const tree = useHierarchy();
  const workers = useAtsWorkers();
  const ioAccess = useAtsIoAccess();

  // §4 — what each role filters by. A recruiter: Client, Status, Priority —
  // no Recruiter / Department dropdown. Accounts: Client and dates.
  const canFilter = {
    hierarchy: !['recruiter', 'accounts'].includes(role),
    bde: ['admin', 'mgmt'].includes(role),
    agreement: ['admin', 'mgmt', 'bde'].includes(role),
    hiring: !['accounts'].includes(role) && user?.atsRole !== 'HR',
  };

  const [clients, setClients] = useState([]); // names for the Client filter
  const [formClients, setFormClients] = useState(null); // full records for the form
  const [team, setTeam] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false); // market wave B: the intake assistant
  const [intakeDraft, setIntakeDraft] = useState(null); // its draft, handed to the Add requirement form
  // Save & Post: the live per-site posting status, right here (spec §15).
  const [postPanel, setPostPanel] = useState(null);
  const [formClientId, setFormClientId] = useState('');
  const [notice, setNotice] = useState(null);
  // Request a job (per-role spec 2026-10-03): a BDE asks, a Manager / Admin opens it.
  const [showRequest, setShowRequest] = useState(false);
  const mayRequestJob = !canRaiseRequirement(user) && can(user, 'ats', 'requirements', 'Requirement Request', 'create');
  // A TL / STL / Recruiter cannot create a job: one small button asks the client manager (BDE) to add it. The server says who (buttons.ask).
  const [showAsk, setShowAsk] = useState(false);
  const isHrUser = productRole(user, 'ats') === 'HR'; // HR adds TeamLink's own openings only
  const mayAskJob = !canRaiseRequirement(user) && !mayRequestJob && !!(data.permissions && data.permissions.buttons && data.permissions.buttons.ask);
  const [clientsReady, setClientsReady] = useState(false);
  const [drawer, setDrawer] = useState(null);
  // The row shown in the "Selected requirement" panel: '' = the first row, 'none' = cleared.
  const [pickId, setPickId] = useKeptState('pickId', '');
  // THE SAME REQUIREMENT STAYS OPEN (founder 2026-12-03: "requirement ki team lead ni assign chesthey, malli mottham poyi, yedhodho page ki
  // navigate avuthundhi"): after a change (a team lead assigned, a recruiter, a hold) the list reloads and the requirement may leave the
  // view it was in ("Needs a team lead"); the panel then showed the FIRST row. Now it keeps the one you were on, read again by its code.
  const [keptRow, setKeptRow] = useState(null);
  // A big screen keeps the panel beside the table; a smaller one slides it in
  // over the table (row click) so the table can use the whole width.
  const docked = useMedia('(min-width: 1700px)');
  const [bulk, setBulk] = useState(null); // { kind, items }
  const [selected, setSelected] = useState(() => new Map());
  const [rowError, setRowError] = useState('');
  const [postWaitOn, setPostWaitOn] = useState(false); // quick view: only jobs waiting to be posted by hand
  const [postedOn, setPostedOn] = useState(''); // 'Posted on' filter: any | none | naukri | foundit | shine | linkedin | career
  const [walkPairs, setWalkPairs] = useState(null); // "Post them one by one" (jobs x boards still waiting)
  const [lifeDialog, setLifeDialog] = useState(null); // { kind: 'pause'|'close', job }

  useEffect(() => {
    api.get('/requirements/client-options').then((res) => { setClients(res.data); setClientsReady(true); }).catch(() => { setClients([]); setClientsReady(true); });
  }, []);
  // ?new=1 (+ clientId / title): "+ New job" on a client, the Create requirement quick action, a "Job to add" bell. A login that
  // asks for jobs gets the request form (client and title filled in); the Add job form is for Admin / HR.
  const [newDone, setNewDone] = useState(false);
  useEffect(() => {
    if (!firstUrl.current.isNew || newDone || !clientsReady) return;
    setNewDone(true);
    if (mayRequestJob) setShowRequest(true);
  }, [newDone, clientsReady, mayRequestJob]); // eslint-disable-line react-hooks/exhaustive-deps

  const xf = useListXf('requirements', user); // days open, openings left, CTC, industry, posted, work mode (components/ats/ListFilters.jsx)
  const [workBranch] = useWorkingBranch(); // 05.11: only this branch's jobs (empty = all branches)
  const params = useMemo(() => {
    const p = { ...(canFilter.hierarchy ? toRequirementParams(h, tree.data) : {}) };
    Object.entries(filters).forEach(([k, v]) => { if (v && k !== 'bde' && k !== 'candidateName') p[k] = v; });
    if (filters.bde) {
      const ids = hierList(filters.bde).filter((x) => x.startsWith('id:')).map((x) => x.slice(3));
      if (ids.length) p.bdeId = hierCsv(ids); else { const b = splitPersonValue(filters.bde); if (b.name) p.bdeName = b.name; }
    }
    if (postWaitOn) p.postWait = '1';
    if (postedOn) p.postedOn = postedOn;
    Object.assign(p, xf.params);
    if (workBranch) p.branch = workBranch;
    return p;
  }, [filters, h, tree.data, postWaitOn, postedOn, xf.key, workBranch]); // eslint-disable-line react-hooks/exhaustive-deps
  const paramKey = JSON.stringify(params);

  useEffect(() => { setPage(1); }, [paramKey, view, sort, dir, size, showClosed]);
  useEffect(() => { setSelected(new Map()); }, [paramKey, view]);

  function rowAgain(r) {
    if (!r || !r.id) return Promise.resolve(null);
    return api.get('/requirements', { params: { view: 'all', search: r.reqCode || r.title, showClosed: '1', page: 1, pageSize: 25 } })
      .then((res) => ((res.data && res.data.rows) || []).find((x) => x.id === r.id) || null)
      .catch(() => null);
  }
  function load() {
    setLoading(true);
    setLoadError('');
    return api.get('/requirements', {
      params: {
        ...params, view: view || undefined, showClosed: showClosed ? '1' : undefined, sort, dir, page, pageSize: size,
      },
    })
      .then((res) => {
        setData(res.data);
        // The server answers which chip it used (the role default on first load).
        if (res.data && res.data.view && res.data.view !== view) setView(res.data.view);
      })
      .catch((err) => setLoadError(err.response?.data?.error || 'Could not load requirements. Please try again.'))
      .finally(() => setLoading(false));
  }
  useEffect(() => { load(); }, [paramKey, view, sort, dir, page, size, showClosed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (urlNew && canRaiseRequirement(user)) openForm(urlClient); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function openForm(presetClientId = '') {
    setNotice(null);
    setFormClientId(presetClientId || '');
    setShowForm(true);
    if (formClients === null) {
      (clientDesk ? api.get('/clients') : Promise.reject())
        .then((res) => setFormClients(Array.isArray(res.data) ? res.data : (res.data?.rows || clients)))
        .catch(() => setFormClients(clients));
    }
    if (!team.length) {
      api.get('/requirements/assignable-people').then((res) => setTeam(res.data))
        .catch(() => api.get('/ats/team').then((r) => setTeam(r.data)).catch(() => setTeam([])));
    }
  }

  const specTree = useSpecTree(); // spec D: chip labels for the Qualification / Specialization filters
  const activeCount = Object.values(filters).filter(Boolean).length + Object.values(h).filter(Boolean).length;
  const clientName = (id) => clients.find((c) => c.id === id)?.name || 'Selected client';
  const priorityFilterLabel = (v) => (v === 'Urgent,High' ? 'Urgent Hiring + High' : String(v).split(',').map(priorityLabel).join(' + '));
  const chips = [
    ...(canFilter.hierarchy ? hierarchyChips(h, tree.data, (next) => removeFilter(null, next)) : []).map((chip) => {
      if (chip.value !== 'Selected person') return chip;
      const list = chip.key === 'tl' ? workers.tls : workers.recruiters;
      const hit = (list || []).find((w) => w.value === h[chip.key]);
      return hit ? { ...chip, value: hit.name } : chip;
    }),
    { key: 'type', label: 'Hiring', value: filters.type === 'internal' ? 'Internal' : filters.type === 'client' ? 'Client' : '', onRemove: () => removeFilter({ type: '' }) },
    { key: 'mine', label: 'Mine', value: filters.mine ? 'Yes' : '', onRemove: () => removeFilter({ mine: '' }) },
    { key: 'sla', label: 'Late', value: filters.sla === 'overdue' ? 'Yes' : '', onRemove: () => removeFilter({ sla: '' }) },
    { key: 'fresh', label: 'Show', value: filters.fresh === '1' ? 'New (posted in the last 7 days)' : '', onRemove: () => removeFilter({ fresh: '' }) },
    { key: 'life', label: 'Show', value: filters.life === 'hold' ? 'On hold' : filters.life === 'reopened' ? 'Reopened' : filters.life === 'filled' ? 'Filled, still open' : filters.life === 'idle' ? 'Nobody in process' : '', onRemove: () => { removeFilter({ life: '' }); setView(defaultView); } },
    { key: 'closing', label: 'Closing', value: filters.closing === 'week' ? 'This week' : '', onRemove: () => removeFilter({ closing: '' }) },
    { key: 'nocand', label: 'People', value: filters.nocand ? 'None yet' : '', onRemove: () => removeFilter({ nocand: '' }) },
    { key: 'search', label: 'Search', value: filters.search, onRemove: () => removeFilter({ search: '' }) },
    { key: 'client', label: 'Client', value: filters.clientId ? clientName(filters.clientId) : '', onRemove: () => removeFilter({ clientId: '' }) },
    { key: 'bde', label: 'Client manager (BDE)', value: filters.bde ? (workers.bdes?.find?.((w) => w.value === filters.bde)?.name || splitPersonValue(filters.bde).name || 'Selected person') : '', onRemove: () => removeFilter({ bde: '' }) },
    { key: 'location', label: "Job's own location", value: filters.location, onRemove: () => removeFilter({ location: '' }) },
    { key: 'candidateId', label: 'Candidate', value: filters.candidateId ? (filters.candidateName || 'One candidate') : '', onRemove: () => removeFilter({ candidateId: '', candidateName: '' }) },
    { key: 'city', label: 'Location', value: filters.city, onRemove: () => removeFilter({ city: '' }) },
    { key: 'expYears', label: 'Years of experience', value: String(filters.expYears || '').split(',').filter(Boolean).map((k) => (k === 'none' ? 'Not recorded' : `${k} yrs`)).join(', '), onRemove: () => removeFilter({ expYears: '' }) },
    { key: 'expFromTo', label: 'Experience', value: yearsRangeText(filters.expFrom, filters.expTo), onRemove: () => removeFilter({ expFrom: '', expTo: '' }) },
    { key: 'locCur', label: 'Current location', value: String(filters.locCur || '').split(',').filter(Boolean).join(', '), onRemove: () => removeFilter({ locCur: '' }) },
    { key: 'locPref', label: 'Preferred location', value: String(filters.locPref || '').split(',').filter(Boolean).join(', '), onRemove: () => removeFilter({ locPref: '' }) },
    { key: 'clientState', label: 'State', value: filters.clientState, onRemove: () => removeFilter({ clientState: '' }) },
    { key: 'clientDistrict', label: 'District', value: filters.clientDistrict, onRemove: () => removeFilter({ clientDistrict: '' }) },
    { key: 'workStatus', label: 'Work status', value: filters.workStatus, onRemove: () => removeFilter({ workStatus: '' }) },
    { key: 'status', label: 'Status', value: filters.status ? (filters.status === 'LIVE' ? 'Open' : requirementStatusLabel(filters.status)) : '', onRemove: () => removeFilter({ status: '' }) },
    { key: 'agreement', label: 'Agreement', value: filters.agreement === 'pending' ? 'Waiting' : '', onRemove: () => removeFilter({ agreement: '' }) },
    { key: 'priority', label: 'Priority', value: filters.priority ? priorityFilterLabel(filters.priority) : '', onRemove: () => removeFilter({ priority: '' }) },
    { key: 'from', label: 'Created from', value: filters.from, onRemove: () => removeFilter({ from: '' }) },
    { key: 'to', label: 'Created to', value: filters.to, onRemove: () => removeFilter({ to: '' }) },
    { key: 'deadline', label: 'Deadline', value: DEADLINE_LABEL[filters.deadline] || '', onRemove: () => removeFilter({ deadline: '' }) },
    { key: 'dstatus', label: 'Status', value: filters.dstatus ? (jobStatusByKey(filters.dstatus)?.label || filters.dstatus) : '', onRemove: () => removeFilter({ dstatus: '' }) },
    { key: 'qualificationId', label: 'Qualification', value: filters.qualificationId ? String(filters.qualificationId).split(/,(?!\s)/).map((v) => (v === 'none' ? 'Not given' : /^[qt]:/.test(v) ? v.slice(2) : qualName(specTree, v) || 'Selected')).join(', ') : '', onRemove: () => removeFilter({ qualificationId: '' }) },
    // "s:<name>" / "t:<text>" carry their own name; a list id is looked up (utils/specFilter.js)
    { key: 'specialisationId', label: 'Specialization', value: filters.specialisationId ? String(filters.specialisationId).split(/,(?!\s)/).map((v) => (v === 'none' ? 'Not given' : /^[st]:/.test(v) ? v.slice(2) : specName(specTree, v) || 'Selected')).join(', ') : '', onRemove: () => removeFilter({ specialisationId: '' }) },
  ];

  // SAVED VIEWS: the whole screen state, per user. §8.5 presets: Urgent,
  // Closing this week, No candidates yet — each over the role's own default
  // chip, so a recruiter's "Urgent" is their own urgent requirements.
  const defaultView = data.defaultView || '';
  const savedState = { view, sort, dir, filters, h };
  const viewKeys = (data.views || []).map((v) => v.key);
  const applySaved = (s) => {
    const legacyAgreement = s.view === 'agreement';
    const next = {
      filters: { ...EMPTY_FILTERS, ...(s.filters || {}), ...(legacyAgreement ? { agreement: 'pending' } : {}) },
      h: role === 'recruiter' ? EMPTY_HIERARCHY : { ...EMPTY_HIERARCHY, ...(s.h || {}) },
    };
    setApplied(next);
    setDraft(next);
    setView(viewKeys.includes(s.view) ? s.view : defaultView);
    setSort(SORTS.some(([k]) => k === s.sort) ? s.sort : 'created');
    setDir(s.dir === 'asc' ? 'asc' : 'desc');
  };
  const preset = (name, patch, hint) => ({
    name, hint, filters: { view: defaultView, sort: 'created', dir: 'desc', filters: EMPTY_FILTERS, h: EMPTY_HIERARCHY, ...patch },
  });
  // Shown as up to 4 one-click chips under the tabs (and in Saved views).
  const presets = [
    preset('Urgent', { sort: 'sla', filters: { ...EMPTY_FILTERS, status: 'LIVE', priority: 'Urgent,High' } }, 'Open requirements marked Urgent Hiring or High'),
    preset('Due this week', { sort: 'sla', filters: { ...EMPTY_FILTERS, closing: 'week' } }, 'Open requirements due in 7 days'),
    preset('No people yet', { filters: { ...EMPTY_FILTERS, status: 'LIVE', nocand: '1' } }, 'Open requirements with no people yet'),
    preset('Late', { sort: 'sla', filters: { ...EMPTY_FILTERS, deadline: 'overdue' } }, 'Requirements past their deadline'),
  ];
  const presetOn = (pr) => sameState(savedState, pr.filters);
  const pickPreset = (pr) => (presetOn(pr)
    ? applySaved({ view: defaultView, sort: 'created', dir: 'desc', filters: EMPTY_FILTERS, h: EMPTY_HIERARCHY })
    : applySaved(pr.filters));

  const clickSort = (key) => {
    if (sort === key) setDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else { setSort(key); setDir('desc'); }
  };
  const pageObj = {
    total: data.total || 0,
    pages: data.pages || 1,
    size,
    setSize,
    page: data.page || page,
    setPage,
    from: data.total ? ((data.page || page) - 1) * size + 1 : 0,
    to: Math.min((data.page || page) * size, data.total || 0),
  };
  // The pinned first column (Job ID, else Job) is ALWAYS drawn first, then Job,
  // then the rest. With it in the middle, the pinned column slid over its
  // neighbours on a sideways scroll (user, 2026-10-03: "ee window ni proper ga
  // fit cheyyu… mainly Job column").
  const FIRST = ['requirement', 'position'];
  // v4: Next action is always the last column (after Status and Age / SLA).
  const LAST = ['nextAction'];
  // Neat list: what belongs together is shown together, nothing is dropped.
  //   Req ID + Job title        -> one "Job" column (ID, Internal tag, title)
  //   Client + Department       -> the department tag sits under the client name
  //   Status + Age / SLA        -> the age and the SLA sit under the status
  const mergedJob = show('requirement') && show('position');
  const deptInClient = show('client') && show('department');
  const slaInStatus = show('status') && show('sla');
  const folded = (k) => (k === 'position' && mergedJob) || (k === 'department' && deptInClient) || (k === 'sla' && slaInStatus);
  const visible = [
    ...FIRST.map((k) => COLUMNS.find((c) => c.key === k)).filter((c) => c && show(c.key) && !folded(c.key)),
    ...COLUMNS.filter((c) => !FIRST.includes(c.key) && !LAST.includes(c.key) && show(c.key) && !folded(c.key)),
    ...LAST.map((k) => COLUMNS.find((c) => c.key === k)).filter((c) => c && show(c.key)),
  ].map((c) => {
    if (c.key === 'requirement' && mergedJob) return { ...c, label: 'Requirement' };
    if (c.key === 'status' && slaInStatus) return { ...c, label: 'Status', sort: 'sla' };
    if (c.key === 'nextAction') return { ...c, label: 'Next step' };
    return c;
  });
  const counts = data.counts || {};
  const views = data.views || [];
  // How it works: open jobs, then the people at each step (Candidates &
  // Pipeline's own counts, for this client / department when one is picked).
  const stepParams = { ...(filters.clientId ? { clientId: filters.clientId } : {}), ...(h.department ? { department: h.department } : {}) };
  const stepCounts = usePipelineSteps(stepParams, { enabled: role !== 'accounts' });
  const hiwCounts = { ...(stepCounts || {}), ...(counts.open !== undefined ? { job: counts.open } : {}) };
  function pickStep(id) {
    if (!id) return;
    if (id === 'job') { if (views.some((v) => v.key === 'open')) setView('open'); return; }
    const qs = new URLSearchParams({ view: 'pipeline', sub: 'all', stage: stepStageFilter(id) });
    if (filters.clientId) qs.set('clientId', filters.clientId);
    navigate(`/candidates?${qs.toString()}`);
  }
  const tabLabel = views.find((v) => v.key === view)?.label || 'Requirements';

  // §6 — bulk checkbox for Admin, TL and BDE only; each action only when the
  // server says this login holds it.
  const perms = data.permissions || {};
  // Posting a job (Save & Post, by-hand tasks) is not a Recruiter's (user, 2026-10-12): the server says who may.
  const canPost = can(user, 'ats', 'requirements', 'Job Posting', 'edit');
  const mayExport = !!(ioAccess && (ioAccess.exports || {}).requirements);
  const bulkActions = { assign: !!perms.assign, priority: !!perms.approve, export: mayExport };
  const canSelect = !!perms.bulk && (bulkActions.assign || bulkActions.priority || bulkActions.export);
  const rowItem = (r) => ({ id: r.id, reqCode: r.reqCode, title: r.title });
  // The jobs x boards still waiting for a person (the ticked jobs, or every one in this login's area).
  async function openWalk(ids) {
    setRowError('');
    try {
      const res = await api.post('/requirements/posting/hand-queue', { ids: ids && ids.length ? ids : undefined });
      if (!res.data.pairs.length) { setRowError('Nothing is waiting to be posted by hand. Well done.'); return; }
      setWalkPairs(res.data.pairs);
    } catch (e) { setRowError(e.response?.data?.error || 'Could not get the list. Please try again.'); }
  }
  const toggleRow = (r) => setSelected((m) => { const next = new Map(m); if (next.has(r.id)) next.delete(r.id); else next.set(r.id, rowItem(r)); return next; });
  const pageAllSelected = data.rows.length > 0 && data.rows.every((r) => selected.has(r.id));
  const togglePage = () => setSelected((m) => {
    const next = new Map(m);
    if (pageAllSelected) data.rows.forEach((r) => next.delete(r.id));
    else data.rows.forEach((r) => next.set(r.id, rowItem(r)));
    return next;
  });
  const selectedItems = [...selected.values()];

  // Resume a paused job / reopen a closed one (POST /:id/resume | /:id/reopen).
  async function reopenRow(r) {
    setRowError('');
    try {
      const res = await api.post(`/requirements/${r.id}/${r.status === 'ON_HOLD' ? 'resume' : 'reopen'}`, {});
      setNotice({ lines: [`${r.reqCode || r.title}: ${res.data.ok || 'Open again.'}`], tone: '' });
      load();
    } catch (err) {
      setRowError(err.response?.data?.error || 'That did not work. Please try again.');
    }
  }
  async function setStatus(r, status, verb) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`${verb} ${r.reqCode || r.title}?`)) return;
    setRowError('');
    try {
      await api.post(`/requirements/${r.id}/status`, { status });
      load();
    } catch (err) {
      setRowError(err.response?.data?.error || `Could not ${verb.toLowerCase()} this requirement. Please try again.`);
    }
  }
  async function deleteRow(r) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete ${r.reqCode || r.title} for good? It cannot be brought back. A requirement with people or invoices on it cannot be deleted - close it instead.`)) return;
    setRowError('');
    try {
      await api.delete(`/requirements/${r.id}`);
      setNotice({ lines: [`Deleted ${r.reqCode || r.title}.`], tone: '' });
      load();
    } catch (err) {
      setRowError(err.response?.data?.error || 'Could not delete this requirement. Please try again.');
    }
  }
  // The row's other actions (no "⋯" menu, 2026-10-03): up to 2 small
  // buttons on the row, ALL of them in the quick drawer (row click).
  // A BDE closes (never reopens); Admin may also delete.
  const kinds = assignKinds(user);
  const menuFor = (r) => {
    let items = secondaryActions(r, { mayExport, kinds });
    // 2026-10-13: the BDE team has every job option a Super Admin has, except Delete (hold and reopen included)
    // A Manager / Assistant Manager acts in their own scope now (2026-10-03);
    // an Assistant Manager / STL holds and resumes only (r.holdOnly).
    if (role === 'recruiter' || role === 'accounts') items = items.filter((i) => ['open', 'export'].includes(i.key));
    if (r.holdOnly) items = items.filter((i) => i.key !== 'close' && !(i.key === 'reopen' && r.status === 'CLOSED'));
    if (r.mayDelete) items = [...items, { key: 'delete', label: 'Delete requirement', danger: true }];
    return items;
  };
  // The two that sit on the row: Edit, then Pause / Reopen.
  const QUICK_KEYS = ['edit', 'hold', 'reopen'];
  const quickFor = (r, items, mainKey) => QUICK_KEYS
    .map((k) => items.find((i) => i.key === k && i.key !== mainKey)).filter(Boolean).slice(0, 2);
  const QUICK_LABEL = { edit: 'Edit', hold: 'On hold' };
  function pickRowAction(r, key) {
    switch (key) {
      case 'open': navigate(`/requirements/${r.id}`); break;
      case 'edit': navigate(`/requirements/${r.id}?action=edit`); break;
      case 'assign-recruiter': setBulk({ kind: 'assign-recruiter', items: [rowItem(r)], single: true }); break;
      case 'assign-tl': setBulk({ kind: 'assign-tl', items: [rowItem(r)], single: true }); break;
      case 'hold': setLifeDialog({ kind: 'pause', job: rowItem(r) }); break;
      case 'close': setLifeDialog({ kind: 'close', job: rowItem(r) }); break;
      case 'reopen': reopenRow(r); break;
      case 'delete': deleteRow(r); break;
      case 'export': exportOne(r).catch(() => setRowError('Could not export this requirement. Please try again.')); break;
      // §6 main actions
      case 'add-candidate': navigate(`/candidates?add=1&requirementId=${encodeURIComponent(r.id)}`); break;
      case 'view-candidates': navigate(`/candidates?requirementId=${encodeURIComponent(r.id)}`); break;
      case 'submit-client': navigate(`/candidates?requirementId=${encodeURIComponent(r.id)}&stage=WITH_BDE,BDE_APPROVED`); break;
      case 'generate-invoice': navigate(r.generateTo || r.primaryAction?.to || '/invoices'); break;
      default: break;
    }
  }

  const mini = (p) => (p ? (
    <span className="rr-mini" title="Checked → Sent to client → Interview → Selected">
      <b>{nf(p.screened)}</b><span className="sep">→</span><b>{nf(p.submitted)}</b><span className="sep">→</span><b>{nf(p.interview)}</b><span className="sep">→</span><b>{nf(p.selected)}</b>
    </span>
  ) : <span className="small-muted">—</span>);

  // v4: with the Recruiter column on screen the "Assigned to" line repeats it,
  // so only the Needs badge stays under the title (the name is in its column).
  // The "Needs a ..." badge only stays when the Team lead / Recruiter columns
  // are hidden — otherwise their own "Not assigned" says the same, once.
  const assigneeLine = (r) => (
    <div className="rr-assignee">
      {!show('postedOn') && r.postedOn && r.postedOn.length > 0 && <PostedOnChips list={r.postedOn} />}
      {r.posting && (
        <span className="rr-posting" title="Where this requirement is posted. Open the requirement to see each site.">
          {r.posting.text}
          {r.posting.waitText && <b className="rr-posting-wait">{' · ' + r.posting.waitText}</b>}
        </span>
      )}
      {show('recruiter') ? null : r.assignedTo ? <span>{`Assigned to: ${r.assignedTo}`}</span>
        : r.workedBy ? <span title="Worked from the tracker, not formally assigned">{`Worked by: ${r.workedBy}`}</span> : null}
      {r.needs && !show('tl') && !show('recruiter') && <span className="rr-unassigned" title={r.needs === 'tl' ? 'No team lead on this requirement yet' : 'Has a team lead, no recruiter yet'}>{r.needs === 'tl' ? 'Needs a team lead' : 'Needs a recruiter'}</span>}
    </div>
  );
  // The row checkbox sits in the first column: "Job ID" when shown, else "Job".
  const checkKey = show('requirement') ? 'requirement' : 'position';
  const rowCheck = (r) => (canSelect ? (
    <input
      type="checkbox"
      aria-label={`Select ${r.reqCode || r.title}`}
      checked={selected.has(r.id)}
      onClick={(e) => e.stopPropagation()}
      onChange={() => toggleRow(r)}
    />
  ) : null);

  const cell = (c, r) => {
    const p = r.pipelineMini || {};
    switch (c.key) {
      case 'requirement':
        return (
          <td key={c.key} className="sticky-col jl-job">
            <div className="req-cell">
              {rowCheck(r)}
              <div className="jl-jobtxt">
                <div className="jl-jobtop">
                  <span className="req-code">{r.reqCode || r.id.slice(0, 8)}</span>
                  {r.internal && <span className="rr-type internal">Internal</span>}
                </div>
                {(mergedJob || !show('position')) && <div className="req-title jl-title" title={r.title}>{r.title || '—'}<HiringTags r={r} /></div>}
                {(mergedJob || !show('position')) && assigneeLine(r)}
              </div>
            </div>
          </td>
        );
      case 'client':
        // The full client name wraps onto a second line; the department is a tag under it.
        return (
          <td key={c.key} className="jl-client">
            {r.internal
              ? <span className="rr-org-internal">TeamLink (internal)</span>
              : (
                <>
                  {r.clientLink && r.clientId
                    ? <Link className="rr-client-link" to={`/clients/${r.clientId}`} onClick={(e) => e.stopPropagation()} title={`${r.client?.name || ''} — open client`}>{r.client?.name || '—'}</Link>
                    : (r.client?.name || '—')}
                  {/* Spec 2026-10-03 §A — open job of a paused client: warn. */}
                  <ClientPausedBadge lifecycle={r.client?.lifecycle} />
                </>
              )}
            {deptInClient && !BRAND.itStaffing && r.department && <div className="jl-deptline"><DeptTag name={r.department} /></div>}
            {deptInClient && BRAND.itStaffing && r.employmentType && <div className="jl-deptline"><span className="cell-muted">{r.employmentType}</span></div>}
          </td>
        );
      case 'department': return BRAND.itStaffing
        ? <td key={c.key}>{r.employmentType || <span className="cell-muted">—</span>}</td>
        : <td key={c.key}>{r.department ? <DeptTag name={r.department} /> : <span className="cell-muted">—</span>}</td>;
      case 'position':
        return (
          <td key={c.key} className={`pos${checkKey === 'position' ? ' sticky-col' : ''}`}>
            <div className="req-cell">
              {checkKey === 'position' && rowCheck(r)}
              <div style={{ minWidth: 0 }}>
                <span className="req-title" title={r.title}>{r.title || '—'}<HiringTags r={r} /></span>
                {/* The job code (and Internal) under the title when "Job ID" is not a column. */}
                {!show('requirement') && <div className="small-muted" style={{ fontSize: 11 }}>{`${r.reqCode || r.id.slice(0, 8)}${r.internal ? ' · Internal' : ''}`}</div>}
                {assigneeLine(r)}
              </div>
            </div>
          </td>
        );
      case 'location': return <td key={c.key} className="cell-muted">{r.location || '—'}</td>;
      case 'skills': return <td key={c.key} className="cell-muted" title={r.skills || ''}>{r.skills ? String(r.skills).split(',').slice(0, 3).join(', ') : '—'}</td>;
      case 'section': return <td key={c.key} className="cell-muted">{r.section || '—'}</td>;
      case 'tl':
        // SEVERAL TEAM LEADS (2026-10-14): the main one, then "+2"; hover shows everyone.
        return (
          <td key={c.key} className="jl-people" title={r.extraTlNames?.length ? [r.tlName, ...r.extraTlNames].filter(Boolean).join(', ') : undefined}>
            {/* TeamLink's own opening is HR's: no team lead to name (owner 2026-12-30) */}
            {r.internal && !r.tlName ? <span className="cell-muted">—</span> : <PersonName name={r.tlName} others={r.extraTlNames} tone="red" live={r.live !== false} />}
          </td>
        );
      case 'recruiter':
        return (
          <td key={c.key} className="jl-people" title={[r.workedBy, ...(r.coRecruiterNames || [])].filter(Boolean).join(', ') || undefined}>
            <PersonName name={r.workedBy} others={r.coRecruiterNames} tone="amber" live={r.live !== false} />
            {role !== 'recruiter' && r.workedBy && r.workedByPosition && <div className="small-muted" style={{ fontSize: 11 }}>{r.workedByPosition}</div>}
          </td>
        );
      case 'bde': return <td key={c.key} className="jl-people">{r.bdeLabel || r.bde?.name ||<span className="cell-muted">—</span>}</td>;
      case 'priority': return <td key={c.key}><PriorityChip value={r.priority} /></td>;
      case 'daysOpen':
        return (
          <td key={c.key} className="jobsws-num">
            {r.daysOpen === null || r.daysOpen === undefined
              ? <span className="small-muted">—</span>
              : <span className={`rr-days${r.ageOverdue ? ' overdue' : ''}`} title={r.ageOverdue ? 'Open 15+ days — late' : 'Days since it was added'}>{`${nf(r.daysOpen)} day${r.daysOpen === 1 ? '' : 's'}`}</span>}
          </td>
        );
      case 'myPipeline':
        return (
          <td key={c.key} title="Your people: Checked / Sent to client / Interview">
            <span className="rr-mini"><b>{nf(p.screened)}</b><span className="sep">/</span><b>{nf(p.submitted)}</b><span className="sep">/</span><b>{nf(p.interview)}</b></span>
          </td>
        );
      case 'pipeline': return <td key={c.key}>{mini(r.pipelineMini)}</td>;
      case 'submittedRequired': return <td key={c.key} className="jobsws-num" title="Sent to the client / openings">{`${nf(p.submitted)} / ${nf(r.openings || 1)}`}</td>;
      case 'submissions': return <td key={c.key} className="jobsws-num">{nf(p.submitted)}</td>;
      case 'interviews': return <td key={c.key} className="jobsws-num">{nf(p.interview)}</td>;
      case 'selected': return <td key={c.key} className="jobsws-num">{nf(p.selected)}</td>;
      case 'joined': return <td key={c.key} className="jobsws-num">{nf(r.pipeline?.joined)}</td>;
      case 'fee': return <td key={c.key} className="jobsws-num">{r.commercial && r.commercial.feePercent !== null && r.commercial.feePercent !== undefined ? `${r.commercial.feePercent}%` : <span className="small-muted">—</span>}</td>;
      case 'guarantee': return <td key={c.key} className="cell-muted">{r.commercial && r.commercial.guaranteeDays ? (/^\d+$/.test(String(r.commercial.guaranteeDays).trim()) ? `${r.commercial.guaranteeDays} days` : r.commercial.guaranteeDays) : '—'}</td>;
      case 'invoice': {
        const inv = r.invoice;
        if (!inv) return <td key={c.key}><span className="small-muted">—</span></td>;
        const tone = { Paid: 'green', Overdue: 'red', 'Partially Paid': 'blue', Pending: 'amber' }[inv.status] || 'grey';
        return (
          <td key={c.key}>
            <StatusChip tone={tone}>{inv.status === 'Overdue' ? 'Late' : inv.status}</StatusChip>
            {inv.amount !== undefined && inv.count > 0 && <div className="small-muted rr-money" style={{ fontSize: 11 }}>{`${money(inv.received)} of ${money(inv.amount)}`}</div>}
          </td>
        );
      }
      case 'openings':
        return (
          <td key={c.key} className="jobsws-num">
            {nf(r.openings || 1)}
            {r.filled ? <div className="small-muted" style={{ fontSize: 11 }}>{`${nf(r.filled)} filled`}</div> : null}
          </td>
        );
      case 'candidates':
        return (
          <td key={c.key} className="jobsws-num" title={`${r.activeCandidates ?? 0} applications still open (in process or joined) · ${r.candidates ?? 0} in total (adding rejected and on hold)`}>
            {nf(r.activeCandidates ?? r.candidates)}
            {r.candidates > (r.activeCandidates ?? 0) && <span className="small-muted">{` / ${nf(r.candidates)}`}</span>}
          </td>
        );
      case 'pendingReview': return <td key={c.key} className="jobsws-num">{r.pendingReview ? <b>{nf(r.pendingReview)}</b> : <span className="small-muted">—</span>}</td>;
      case 'stage':
        return (
          <td key={c.key}>
            {['—', 'Not live'].includes(r.stage) ? <span className="small-muted">{r.stage}</span> : <StatusChip status={r.stage} tone="amber">{`${r.stage}${r.stageCount ? ` · ${r.stageCount}` : ''}`}</StatusChip>}
          </td>
        );
      case 'sla': {
        const s = slaInfo(r.sla);
        const tone = s ? ({ overdue: 'red', pending: 'amber', active: 'blue' }[s.cls] || 'grey') : null;
        return (
          <td key={c.key}>
            {/* v4: "5d · Due in 12d" — the same numbers, shorter (full words on hover). */}
            <div className="two-line" title={`${ageText(r.ageDays)}${s ? ` · ${s.text}` : ' · No deadline'}`}>
              <span>{r.ageDays === null || r.ageDays === undefined ? '—' : `${nf(r.ageDays)}d`}</span>
              {s ? <StatusChip tone={tone} title={s.title}>{s.text.replace(/^Due in /, 'Due ').replace(/ days?\b/g, 'd')}</StatusChip> : <span className="small-muted">No deadline</span>}
            </div>
          </td>
        );
      }
      case 'lastActivity':
        return (
          <td key={c.key} title={r.lastActivity ? `${fmtWhen(r.lastActivity.at)}${r.lastActivity.what ? ` — ${r.lastActivity.what}` : ''}` : 'No activity recorded'}>
            {r.lastActivity ? lastActivityText(r.lastActivity) : <span className="small-muted">—</span>}
          </td>
        );
      case 'postedOn': return <td key={c.key}><PostedOnChips list={r.postedOn} /></td>;
      case 'created': return <td key={c.key} className="cell-muted">{fmtDay(r.createdAt)}</td>;
      case 'deadline': {
        const dl = deadlineInfo(r);
        return (
          <td key={c.key} className={dl.none ? 'cell-muted' : undefined} style={dl.overdue ? { color: 'var(--red)', fontWeight: 600 } : undefined}>
            {dl.text}
          </td>
        );
      }
      case 'status':
        // ATS layout v3 — Draft → Agreement Approved → Assigned → Open →
        // On Hold → Filled / Closed (display label; the stored status is unchanged).
      {
        // ONE clear Status: the chip, and — when Age / SLA is on — "15d open · On time" under it.
        const s = slaInStatus ? slaInfo(r.sla) : null;
        const line = slaInStatus ? ageSlaLine(r, s, ageText, nf) : null;
        return (
          <td key={c.key} className="jl-status">
            {r.displayStatus ? <JobStatusChip job={r} /> : <StatusChip status={simpleStatus(r)} />}
            {line && <div className={`jl-sub ${line.cls}`} title={s ? s.title : undefined}>{line.text}</div>}
          </td>
        );
      }
      case 'nextAction': {
        // ONE main button in plain words; Edit / Pause show on the hovered or
        // selected row (they are always in the Selected panel as well).
        const act = rowPrimary(r, role, kinds);
        const wait = waitingText(r);
        const quick = quickFor(r, menuFor(r), act.key);
        return (
          <td key={c.key} className="jl-act" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`btn btn-sm jl-main${act.strong ? ' btn-primary' : ''}`}
              title={wait && role !== 'accounts' ? wait : undefined}
              onClick={() => pickRowAction(r, act.key)}
            >
              {act.label}
            </button>
            {quick.length > 0 && (
              <div className="jl-sec">
                {quick.map((q) => (
                  <button key={q.key} type="button" className="jl-link" onClick={() => pickRowAction(r, q.key)}>
                    {QUICK_LABEL[q.key] || q.label}
                  </button>
                ))}
              </div>
            )}
          </td>
        );
      }
      default: return <td key={c.key} />;
    }
  };

  // The export of this screen: the chip + every filter (routes/requirements.js
  // reads ?rview= so an export is exactly what the chip shows).
  const exportBody = () => ({ params: { ...params, rview: view, ...(showClosed ? { showClosed: '1' } : {}) }, view: 'all' });

  // THE FILTERS PANEL (spec 2026-10-03 §B + the user's Jobs list items):
  // Department, Client, Location, Recruiter, TL, BDE (cascading — every
  // option is counted over the list with the OTHER filters applied, so
  // Medical narrows the rest), Status, Priority, Deadline, Client/Internal,
  // Agreement, Created date. Counts on options; an option with none is not
  // offered (FacetSelect). Server-counted: GET /ats-io/facets/requirements.
  const facetParams = useMemo(() => ({ ...params, rview: view || undefined, ...(showClosed ? { showClosed: '1' } : {}) }), [paramKey, view, showClosed]); // eslint-disable-line react-hooks/exhaustive-deps
  const { facets, loading: facetsLoading } = useFacets('requirements', facetParams);
  const fo = (k) => facets[k] || [];
  // ids picked (one or several) <-> the hierarchy's id:<person> values
  const idOf = (v) => hierCsv(hierList(v).filter((x) => x.startsWith('id:')).map((x) => x.slice(3)));
  const toIds = (ids) => hierCsv(hierList(ids).map((id) => `id:${id}`));
  const priorityOptions = [
    ...fo('priority').map((o) => ({ ...o, label: priorityLabel(o.value) || o.label })),
    { value: 'Walkin', label: '🚶 Walk-in', count: null },
    ...(String(filters.priority || '').includes(',') ? [{ value: filters.priority, label: priorityFilterLabel(filters.priority), count: null }] : []),
  ];
  // THE FILTER BAR (ATS layout v3) drives the list's own filters: Department
  // (the hierarchy), Client, Recruiter OR Client manager (BDE) and the date
  // range (the Created date filter). Kept in this screen's state like the rest.
  const [barRange, setBarRange] = useState(remembered.range || '');
  useEffect(() => { saveRange(user, barRange || matchPreset(filters.from || '', filters.to || ''), filters); }, [barRange, filters.from, filters.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const barValue = {
    department: h.department || '',
    range: barRange || matchPreset(filters.from || '', filters.to || ''),
    from: filters.from || '',
    to: filters.to || '',
    clientId: filters.clientId || '',
    recruiterId: idOf(h.recruiter),
    bdeId: idOf(filters.bde),
    jobType: filters.jobType || '',
    city: filters.city || '', positions: filters.positions || '', exp: filters.exp || '', immediate: filters.immediate || '',
    expYears: filters.expYears || '', expFrom: filters.expFrom || '', expTo: filters.expTo || '',
    locCur: filters.locCur || '', locPref: filters.locPref || '',
  };
  const setBar = (v) => {
    const range = v.range || '';
    const d = range === 'custom' ? { from: v.from || '', to: v.to || '' } : rangeDates(range);
    setBarRange(range);
    const deptChanged = (v.department || '') !== (h.department || '');
    const nextH = deptChanged
      ? { ...EMPTY_HIERARCHY, department: v.department || '', recruiter: toIds(v.recruiterId) }
      : { ...h, recruiter: toIds(v.recruiterId) };
    removeFilter({
      clientId: v.clientId || '', bde: toIds(v.bdeId), from: d.from || '', to: d.to || '', jobType: v.jobType || '',
      city: v.city || '', positions: v.positions || '', exp: v.exp || '', immediate: v.immediate || '',
      expYears: v.expYears || '', expFrom: v.expFrom || '', expTo: v.expTo || '',
      locCur: v.locCur || '', locPref: v.locPref || '',
    }, nextH);
  };
  const panel = (
    <>
      {/* Department, Date range, Client, Recruiter / BDE, Status, Priority,
          Location, Agreement and Search are on the filter card above (v4). */}
      <FacetSelect label="Deadline" allLabel="Any deadline" value={filters.deadline} options={fo('deadline')} onChange={(v) => setDraftFilter({ deadline: v })} />
      {canFilter.hierarchy && (
        <HierarchyFilter multi value={draft.h} onChange={setDraftH} data={tree.data} show={{ department: false, section: true, tl: false, recruiter: false }} />
      )}
      {/* spec D: cascade from Department (shown once a department is picked,
          or for a role without the Department filter, or while one is set). */}
      {/* Specialization is always shown, with its counts (founder 2026-11-17: "specialization meedha click cheyyagane radiology 7, cardiology 8 ...; aa
          specialization click chesthe aa clients names dropdown lo raavali"): picking one narrows the Client list to the clients with such requirements. */}
    </>
  );
  // v4 — the filters that sit on the one filter card (after the page filter bar).
  const topFilters = (
    <>
      {/* Specialization, Qualification, Designation, Client / Internal on the card too (founder 2026-12-03: "ikkada specializations, qualifications,
          designations etc... anni vundali") */}
      {role !== 'accounts' && <FacetSelect multi stacked label="Specialization" allLabel="All specializations" value={filters.specialisationId} options={fo('specialisationId')} loading={facetsLoading} onChange={(v) => setDraftFilter({ specialisationId: v })} />}
      {role !== 'accounts' && <FacetSelect multi stacked label="Qualification" allLabel="All qualifications" value={filters.qualificationId} options={fo('qualificationId')} loading={facetsLoading} onChange={(v) => setDraftFilter({ qualificationId: v })} />}
      {role !== 'accounts' && <FacetSelect multi stacked label="Designation" allLabel="All designations" value={filters.title} options={fo('title')} loading={facetsLoading} onChange={(v) => setDraftFilter({ title: v })} />}
      {canFilter.hiring && <FacetSelect multi stacked label="Client / Internal" allLabel="Client and internal" value={filters.type} options={clientAndInternal(facets.type)} hideZero={false} onChange={(v) => setDraftFilter({ type: v })} />}
      {role !== 'accounts' && <FacetSelect multi stacked label="Status" allLabel="All status" value={filters.status} options={fo('status')} onChange={(v) => setDraftFilter({ status: v })} />}
      <FacetSelect multi stacked label="Priority" allLabel="All priority" value={filters.priority} options={priorityOptions} onChange={(v) => setDraftFilter({ priority: v })} />
      {role !== 'accounts' && <FacetSelect multi stacked label="Job's own location" allLabel="All, as typed on the job" value={filters.location} options={fo('location')} onChange={(v) => setDraftFilter({ location: v })} />}
      {/* the client's State / District / Work status, as on the Clients page (founder 2026-12-03: "ee filters anni ... requirements lo kuda vundali") */}
      {role !== 'accounts' && <FacetSelect multi stacked label="State" allLabel="All states" value={filters.clientState} options={fo('clientState')} onChange={(v) => setDraftFilter({ clientState: v })} />}
      {role !== 'accounts' && <FacetSelect multi stacked label="District" allLabel="All districts" value={filters.clientDistrict} options={fo('clientDistrict')} onChange={(v) => setDraftFilter({ clientDistrict: v })} />}
      {role !== 'accounts' && <FacetSelect multi stacked label="Work status" allLabel="Any work status" value={filters.workStatus} options={fo('workStatus')} onChange={(v) => setDraftFilter({ workStatus: v })} />}
      {canFilter.agreement && (
        <PanelField label="Agreement">
          <Combo value={filters.agreement} onChange={(e) => setDraftFilter({ agreement: e.target.value })}>
            <option value="">All agreements</option>
            <option value="pending">Waiting for agreement</option>
          </Combo>
        </PanelField>
      )}
    </>
  );
  // "Filters (n)" counts what the panel itself holds (the card shows the rest).
  const panelCount = ['deadline', 'type', 'qualificationId', 'specialisationId', 'mine', 'sla', 'closing', 'nocand']
    .filter((k) => filters[k]).length + (h.section ? 1 : 0);

  // v4 overview — the same GET /requirements/summary the cards used.
  const { sum, loading: sumLoading } = useJobsSummary(params, notice);
  const onOverviewView = (k) => { setView(k); if (k === 'open' && filters.dstatus) removeFilter({ dstatus: '' }); };
  const onDepartment = canFilter.hierarchy ? (d) => setDraftH({ ...EMPTY_HIERARCHY, department: h.department === d ? '' : d }) : null;
  const deptRows = ((sum && sum.byDepartment) || []).map((d) => ({
    key: d.name || '__none__',
    label: d.name || 'No department',
    value: d.count,
    active: !!d.name && h.department === d.name,
    onClick: onDepartment && d.name ? () => onDepartment(d.name) : undefined,
  }));
  const clientRows = ((sum && sum.byClient) || []).map((x) => ({
    key: x.id, name: x.name, value: x.count, active: filters.clientId === x.id,
    onClick: () => removeFilter({ clientId: filters.clientId === x.id ? '' : x.id }),
  }));
  const mayClients = can(user, 'ats', 'clients', 'Client List', 'view');
  // Docked (big screen): the panel always shows a row (the first until one is
  // clicked). Slide-over (smaller screen): only a row the person clicked.
  const picked = pickId && pickId !== 'none' ? data.rows.find((r) => r.id === pickId) || null : null;
  useEffect(() => { if (picked) setKeptRow(picked); }, [picked]);
  const keptOne = !picked && keptRow && keptRow.id === pickId ? keptRow : null;
  // the kept requirement, read again (it no longer matches this view / filter), so its team lead and step are current
  useEffect(() => {
    if (!keptOne || loading) return;
    rowAgain(keptOne).then((row) => { if (row) setKeptRow(row); });
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = pickId === 'none' ? null : (picked || keptOne || (docked ? (data.rows[0] || null) : null));
  // Row click: the "Selected job" panel (beside the list, or sliding in over it).
  const pickRow = (r) => setPickId(r.id);
  useEffect(() => {
    if (docked || !current) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setPickId('none'); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [docked, !!current]); // eslint-disable-line react-hooks/exhaustive-deps

  // The "Duplicate jobs" tab: the header, the strip, and the worklist (only for logins that may open it).
  // Posting tab: who may look at it (the server decides again for every call).
  const showPostTab = canPost || ['admin', 'mgmt', 'tl', 'bde'].includes(roleOf(user));
  const pickJobsTab = (dup) => { setPostOn(false); setDupOn(dup); };
  const postTab = { show: showPostTab, active: postOn, onPick: () => { setDupOn(false); setPostOn(true); } };
  if (postOn && showPostTab) {
    return (
      <div className="reqrole crq4 crq4-jobs">
        <CrqHead title="Posting" sub="Which requirements are on which site, what is waiting, and what needs your help." />
        <JobDupTabs status={dupStatus} active={false} onPick={pickJobsTab} postTab={postTab} />
        <PostingDashboard canPost={canPost} />
      </div>
    );
  }
  if (dupOn && dupStatus && dupStatus.visible) {
    return (
      <div className="reqrole crq4 crq4-jobs">
        <CrqHead title="Duplicate requirements" sub="The same requirement saved twice for one client. Join them into one, and nobody is lost." />
        <JobDupTabs status={dupStatus} active onPick={pickJobsTab} postTab={postTab} />
        <JobDupWorklist onCountChange={loadDupStatus} />
      </div>
    );
  }

  return (
    <div className="reqrole crq4 crq4-jobs">
      {/* v4 — the module header (the Shell's Clients | Jobs | Agreements strip is
          drawn under it), then ONE filter card, the KPI tiles, the overview
          row, and the list with the "Selected requirement" panel beside it. */}
      <CrqHead
        title={isHrUser ? 'Internal Hiring' : undefined}
        sub={isHrUser ? "TeamLink's own openings, and how far each one has got." : 'Every requirement we are hiring for, and how far each one has got.'}
        scope={<ScopeLine user={user} count={counts.scopeTotal ?? '…'} noun="requirement" />}
        tools={(
          <>
            <AtsDataTools module="requirements" kinds={['requirements']} onImported={load} body={exportBody} />
            <WalkinQrButton />
            <button type="button" className={`btn${filters.fresh === '1' ? ' btn-primary' : ''}`} title="Requirements posted in the last 7 days, newest first. Click again to see everything." onClick={() => { if (filters.fresh === '1') removeFilter({ fresh: '' }); else { setSort('created'); setDir('desc'); const vs = ((data && data.views) || []).map((v) => v.key); setView(vs.includes('all') ? 'all' : (vs.includes('open') ? 'open' : view)); setDraftFilter({ fresh: '1' }); } }}>🆕 New</button>
            {canRaiseRequirement(user)
              ? <button type="button" className="btn btn-primary" onClick={() => openForm()} title={isHrUser ? "TeamLink's own opening (internal hiring)" : undefined}>{trZ(isHrUser ? '+ New internal opening' : '+ Add Requirement')}</button>
              : mayRequestJob ? <button type="button" className="btn btn-primary" onClick={() => setShowRequest(true)}>{trZ('+ Request requirement')}</button> : null}
            {canRaiseRequirement(user) && !isHrUser && <button type="button" className="btn" title="Paste a call note or the client's e-mail: a requirement draft for the Add requirement form" onClick={() => setIntakeOpen(true)}>{trZ('Draft from a note')}</button>}
            {mayAskJob && <button type="button" className="btn btn-sm" title="Requirements are created by the client manager (BDE) team. Tell them which requirement you need." onClick={() => setShowAsk(true)}>Ask the client manager to add a requirement</button>}
            <SavedViews storageKey="req" current={savedState} onApply={applySaved} presets={presets} label="Saved filters" />
          </>
        )}
      />

      <JobDupTabs status={dupStatus} active={false} onPick={pickJobsTab} postTab={postTab} />

      {notice && (
        <div className={`notice ${notice.tone === 'amber' ? 'amber' : ''}`} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div>
            {notice.lines.map((l) => <div key={l}>{l}</div>)}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {notice.id && <button type="button" className="btn btn-sm" onClick={() => navigate(`/requirements/${notice.id}`)}>Open requirement</button>}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNotice(null)} aria-label="Dismiss">×</button>
          </div>
        </div>
      )}

      <FirstTips uid={user?.id} page="jobs" tips={[...JOB_TIPS.slice(0, 2), ...(canRaiseRequirement(user) ? [NEW_JOB_TIP.add] : mayRequestJob ? [NEW_JOB_TIP.request] : mayAskJob ? [NEW_JOB_TIP.ask] : []), JOB_TIPS[2]]} />

      {/* One filter card: the page filter bar (Department · Date range · Client ·
          Recruiter / BDE, cascading, server-counted) + Status · Priority ·
          Location · Agreement + Search. */}
      <FilterCard
        search={{
          value: draft.filters.search,
          onChange: (v) => setDraftFilter({ search: v }),
          onSubmit: applyDraft,
          placeholder: isHrUser ? 'Title, req ID, skill, qualification…' : 'Title, client, req ID, skill, qualification, freshers…',
        }}
      >
        <PageFilterBar
          stacked
          multiDept
          multiClient
          multiPeople
          value={barValue}
          onChange={setBar}
          facetParams={facetParams}
          show={{ department: canFilter.hierarchy, dateRange: true, client: !isHrUser, people: canFilter.hierarchy, jobType: true }}
          extraSet={activeCount > 0}
          onClear={clearFilters}
        >
          {/* Team lead sits with the others (cascading, with counts). */}
          {canFilter.hierarchy && (
            <FacetSelect multi stacked label="Team lead" allLabel="All team leads" value={idOf(h.tl)} options={fo('tlId')} loading={facetsLoading}
              onChange={(v) => setDraftH({ ...h, tl: toIds(v) })} />
          )}
        </PageFilterBar>
        {role !== 'accounts' && (
          <div className="lph-facet">
            <span className="lph-facet-lbl">Candidate</span>
            <CandidatePick value={filters.candidateId ? { id: filters.candidateId, name: filters.candidateName || 'One candidate' } : null} onPick={(v) => setDraftFilter({ candidateId: v ? v.id : '', candidateName: v ? v.name : '' })} />
          </div>
        )}
        {topFilters}
      </FilterCard>

      {(filters.life === 'filled' || filters.life === 'idle') && (
        <div className="notice" role="status" style={{ marginBottom: 10 }}>
          {filters.life === 'filled'
            ? 'These requirements are still open, but as many people have joined as it has openings.'
            : 'These requirements are still open, but every person on them has joined or been rejected.'}
          {' '}For each one, check with the client: close it if the work is done, put it on hold if the client will come back, or leave it open{filters.life === 'idle' ? ' and add new people' : ''}.
          {' '}If you cannot close or hold it yourself, open it and press &quot;Ask the client manager to edit or close this requirement&quot;.
        </div>
      )}
      <JobsKpis
        sum={sum}
        loading={sumLoading}
        views={viewKeys}
        view={view}
        filters={filters}
        onView={(k) => { onOverviewView(k); if (filters.life) removeFilter({ life: '' }); }}
        onFilter={(patch) => removeFilter(patch)}
        onLife={(k) => {
          setShowClosed(true);
          const next = filters.life === k ? '' : (k === 'closed' ? '' : k);
          setView(k === 'closed' ? 'closed' : (next ? 'all' : defaultView));
          removeFilter({ life: next, dstatus: '' });
        }}
      />

      <ReqMonthReport params={params} onPick={(p) => {
        // the list below: that month as the Created dates, that department, Open or Closed
        if (p.kind === 'closed') { setShowClosed(true); setView('closed'); } else setView('open');
        removeFilter({ from: p.from, to: p.to, dstatus: '' }, canFilter.hierarchy ? { ...EMPTY_HIERARCHY, department: p.department || '' } : undefined);
      }} />
      {sum && sum.total > 0 && (
        <div className="crq4-row4">
          <Panel className="crq4-stagep" title="Requirements by stage" sub="Click a stage to show its requirements">
            <StageFlow
              chain={sum.chain || []}
              active={filters.dstatus}
              onPick={(k) => removeFilter({ dstatus: filters.dstatus === k ? '' : k })}
            />
          </Panel>
          <Panel title="Needs Attention" icon="alert" iconTone="red">
            <AttentionRows items={jobsAttention(sum, { views: viewKeys, onView: onOverviewView, onFilter: (patch) => removeFilter(patch), filters })} />
          </Panel>
          <Panel title="Requirements by Department" sub={onDepartment ? 'Open requirements · click one' : 'Open requirements in your area'}>
            <ShareBars rows={deptRows} max={5} empty="No open requirements" />
          </Panel>
          <Panel title="Top Clients by Open Requirements" action={mayClients ? { label: 'View all', to: '/clients' } : undefined}>
            <RankList rows={clientRows} max={5} empty="No open requirements" />
          </Panel>
        </div>
      )}

      {/* The list, and the "Selected requirement" panel beside it (× hides it
          and gives the table the full width; a row click brings it back). */}
      <div className={`crq4-layout${current && docked ? '' : ' crq4-noside'}`}>
        <div className="crq4-main">
          <Panel
            className="crq4-list"
            title="Requirement list"
            sub={tabLabel !== 'Requirements' ? plainWords(tabLabel) : undefined}
          >
            <div className="crq4-list-tools">
              {/* Status tabs with counts — a 0 tab is hidden for everyone. */}
              <StatusTabs
                label="Requirements"
                // more than five: Closed and My Requirements wait under More (the work views stay on screen)
                tabs={views.map((v) => ({ key: v.key, label: plainWords(v.label), count: counts[v.key], hint: plainWords(v.hint), more: views.length > 5 && ['closed', 'mine'].includes(v.key) }))}
                value={view}
                onChange={setView}
                note="Which requirements to list: pick a view; the number is how many are in it."
                hideZero
                extra={role === 'recruiter' && (
                  <label className="rr-showclosed">
                    <input type="checkbox" checked={showClosed} onChange={(e) => { setShowClosed(e.target.checked); if (!e.target.checked && view === 'closed') setView('mine'); }} />
                    Show closed
                  </label>
                )}
              />
              {/* [ Filters (n) ] [ Sort ] [ quick views ] — chips + Clear all below.
                  Search is on the filter card; Columns ⚙ in the Filters panel footer. */}
              <BranchSwitchZ what="jobs" />
              <ListFilterStrip list="requirements" xf={xf} user={user} total={data && data.total != null ? data.total : null} noun="requirements" />
              <ListToolbar
                filterCount={panelCount}
                panel={panel}
                sort={sort}
                sortOptions={SORTS}
                onSort={(v) => { setSort(v); setDir('desc'); }}
                sortExtra={(
                  <button type="button" className="btn btn-sm btn-ghost" title="Reverse the order" onClick={() => setDir((d) => (d === 'desc' ? 'asc' : 'desc'))}>
                    {dir === 'desc' ? '↓' : '↑'}
                  </button>
                )}
                savedViews={(
                  /* Up to 4 one-click chips (the saved-view presets). Click again to clear. */
                  <div className="jl-quick" role="group" aria-label="Quick views">
                    <span className="jl-quick-lbl">Quick views</span>
                    <div className="reqq-chips">
                      {presets.map((pr) => (
                        <button key={pr.name} type="button" title={pr.hint} aria-pressed={presetOn(pr)} className={`reqq-chip${presetOn(pr) ? ' is-on' : ''}`} onClick={() => pickPreset(pr)}>
                          {pr.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                panelFooter={(
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginRight: 'auto' }}>
                    <ColumnChooser columns={chooserColumns} value={cols.filter((k) => allowedCols.includes(k))} onChange={setCols} defaults={defaultCols} />
                  </span>
                )}
                chips={chips}
              />
            </div>

              {loadError && <div className="notice red">{loadError}</div>}
              {rowError && <div className="notice red" style={{ display: 'flex', justifyContent: 'space-between' }}>{rowError}<button type="button" className="btn btn-sm btn-ghost" onClick={() => setRowError('')}>×</button></div>}

              {/* the "Waiting to be posted by hand" and "Posted on" strips were taken off this page (founder 2026-12-03: "remove this from here"):
                  posting stays on each requirement, in the bulk bar and on the Posting tab */}

              {canSelect && selected.size > 0 && (
                <div className="reqbulk-bar" role="region" aria-label="Bulk actions">
                  <span className="count">{`${nf(selected.size)} selected`}</span>
                  {canPost && <button type="button" className="btn btn-sm btn-primary" title="Send the picked requirements to Naukri, Foundit, Shine and the careers page" onClick={() => setPublishFor(selectedItems.map((x) => x.id))}>Post selected requirements</button>}
                  {canPost && <button type="button" className="btn btn-sm" title="Walk through the boards that wait for a person to post them" onClick={() => openWalk(selectedItems.map((x) => x.id))}>Post by hand, one by one</button>}
                  {/* "Needs a TL" → Assign TL is the one main action; "Needs a recruiter" → Assign recruiter. */}
                  {bulkActions.assign && kinds.includes('assign-recruiter') && view !== 'needstl' && <button type="button" className={`btn btn-sm${view === 'unassigned' ? ' btn-primary' : ''}`} onClick={() => setBulk({ kind: 'assign-recruiter', items: selectedItems })}>Assign recruiter</button>}
                  {bulkActions.assign && kinds.includes('assign-tl') && view !== 'unassigned' && <button type="button" className={`btn btn-sm${view === 'needstl' ? ' btn-primary' : ''}`} onClick={() => setBulk({ kind: 'assign-tl', items: selectedItems })}>Assign team lead</button>}
                  {bulkActions.priority && <button type="button" className="btn btn-sm" onClick={() => setBulk({ kind: 'priority', items: selectedItems })}>Change priority</button>}
                  {bulkActions.export && (
                    <ExportMenu
                      url="/ats-io/export/requirements"
                      body={() => ({ params: { ids: selectedItems.map((x) => x.id).join(',') }, view: 'all', ids: selectedItems.map((x) => x.id) })}
                      label={`Export (${selected.size})`}
                      note="Only the requirements you picked."
                    />
                  )}
                  <span className="spacer" />
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelected(new Map())}>Clear selection</button>
                </div>
              )}

              <div style={{ opacity: loading ? 0.6 : 1 }}>
                <ScrollTable maxHeight={null} bodyClassName={`tbl-fit jobsws-table${visible.length <= 9 ? ' jl-neat' : ''}`}>
                  <table>
                    <thead>
                      <tr>
                        {visible.map((c) => {
                          const sticky = c.key === checkKey ? ' sticky-col' : '';
                          const head = (
                            <>
                              {c.key === checkKey && canSelect && (
                                <input
                                  type="checkbox"
                                  aria-label="Select all on this page"
                                  checked={pageAllSelected}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={togglePage}
                                  style={{ width: 'auto', marginRight: 8, verticalAlign: 'middle' }}
                                />
                              )}
                              {trZ(c.label)}
                              {COL_TIPS[c.key] && <Help text={COL_TIPS[c.key]} />}
                              {c.sort && sort === c.sort && <span className="arrow">{dir === 'desc' ? '▼' : '▲'}</span>}
                            </>
                          );
                          return c.sort
                            ? <th key={c.key} data-col={c.key} className={`jobsws-sort${sticky}`} onClick={() => clickSort(c.sort)} title={`Sort by ${c.label}${COL_TIPS[c.key] ? ` — ${COL_TIPS[c.key]}` : ''}`}>{head}</th>
                            : <th key={c.key} data-col={c.key} className={sticky.trim() || undefined} title={COL_TIPS[c.key] ? `${c.label}: ${COL_TIPS[c.key]}` : c.label}>{head}</th>;
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r) => (
                        <tr
                          key={r.id}
                          {...rowClickProps(() => pickRow(r), { className: `${selected.has(r.id) ? 'is-selected' : ''}${current && current.id === r.id ? ' crq4-current' : ''}`.trim() })}
                          onDoubleClick={() => setDrawer(r)}
                          title="Click to see this requirement's details · double-click for the quick view"
                        >
                          {visible.map((c) => cloneElement(cell(c, r), { 'data-col': c.key }))}
                        </tr>
                      ))}
                      {!loading && data.rows.length === 0 && (
                        <tr>
                          <td colSpan={visible.length}>
                            {activeCount ? (
                              <EmptyState compact title="No requirements match." hint="Clear filters to see all requirements." action={<button type="button" className="btn btn-sm" onClick={clearFilters}>Clear filters</button>} />
                            ) : view === 'mine' && role === 'recruiter' ? (
                              <EmptyState compact icon="💼" title="No requirements for you yet." hint="Ask your team lead to give you a requirement. It shows here as soon as you are named on it." />
                            ) : (
                              <EmptyState
                                compact
                                icon="💼"
                                title="No requirements here yet."
                                hint={canRaiseRequirement(user) ? 'Press + Add requirement to add the first one.' : mayRequestJob ? 'Press + Request requirement to ask for one. A lead opens it.' : mayAskJob ? 'Requirements are created by the client manager (BDE) team. Press "Ask the client manager to add a requirement".' : 'Requirements are created by the client manager (BDE) team. Ask them to add one.'}
                                action={canRaiseRequirement(user) ? <button type="button" className="btn btn-sm btn-primary" onClick={() => openForm()}>+ Add requirement</button> : mayAskJob ? <button type="button" className="btn btn-sm" onClick={() => setShowAsk(true)}>Ask the client manager to add a requirement</button> : undefined}
                              />
                            )}
                          </td>
                        </tr>
                      )}
                      {loading && data.rows.length === 0 && (
                        <tr><td colSpan={visible.length} className="small-muted" style={{ padding: 16 }}>Loading requirements…</td></tr>
                      )}
                    </tbody>
                  </table>
                </ScrollTable>
              </div>
        <Pager page={pageObj} noun="requirements" />
          </Panel>
        </div>

        {current && (() => {
          const sheet = (
            <aside className={docked ? 'crq4-side' : 'crq4-sheet'} aria-label="The selected requirement">
              <Panel
                className="crq4-sticky"
                title="Selected requirement"
                extra={<button type="button" className="ak-panel-link crq4-x" onClick={() => setPickId('none')} aria-label="Close the selected requirement" title="Close">×</button>}
              >
                <SelectedRequirement
                  row={current}
                  role={role}
                  onAction={(k) => pickRowAction(current, k)}
                  onQuickView={() => setDrawer(current)}
                  actions={menuFor(current)}
                  kinds={kinds}
                />
              </Panel>
            </aside>
          );
          // Smaller screen: slides in over the table, dimmed behind; click outside, × or Esc closes it.
          return docked ? sheet : (
            <div className="crq4-over" role="dialog" aria-modal="true" aria-label="The selected requirement">
              <button type="button" className="crq4-over-back" onClick={() => setPickId('none')} aria-label="Close the selected requirement" tabIndex={-1} />
              {sheet}
            </div>
          );
        })()}
      </div>

      {/* Not in the reference: kept, lower down. */}
      <div className="crq4-below">
        <HowItWorks uid={user?.id} page="jobs" counts={hiwCounts} active={view === 'open' ? 'job' : ''} onPick={pickStep} />
      </div>

      {/* Row click opens this quick view; "Open job" goes to the full page.
          It carries every row action that is not on the row itself. */}
      {drawer && (
        <RequirementDrawer
          row={drawer}
          onClose={() => setDrawer(null)}
          onAssign={kinds.includes('assign-recruiter') ? (r) => setBulk({ kind: 'assign-recruiter', items: [rowItem(r)], fromDrawer: true }) : null}
          actions={menuFor(drawer).filter((a) => a.key !== 'open')}
          onPick={(k) => { const row = drawer; setDrawer(null); pickRowAction(row, k); }}
        />
      )}

      {lifeDialog && (
        <JobLifecycleDialog
          kind={lifeDialog.kind}
          job={lifeDialog.job}
          onClose={() => setLifeDialog(null)}
          onDone={(res) => {
            setNotice({ lines: [`${lifeDialog.job.reqCode || lifeDialog.job.title}: ${res.ok || 'Saved.'}`], tone: '' });
            setLifeDialog(null);
            load();
          }}
        />
      )}

      {bulk && (
        <RequirementBulk
          kind={bulk.kind}
          items={bulk.items}
          onClose={() => setBulk(null)}
          onDone={() => {
            load();
            if (bulk.fromDrawer) { const d = drawer; if (d) rowAgain(d).then((row) => { if (row) setDrawer(row); }); }
            else if (!bulk.single) setSelected(new Map());
          }}
        />
      )}

      {trackerOpen && <PostingTracker onClose={() => setTrackerOpen(false)} />}
      {publishFor && <PublishPopup jobIds={publishFor} titles={Object.fromEntries(selectedItems.map((x) => [x.id, x.title]))} onClose={() => setPublishFor(null)} onDone={load} />}
      {postPanel && <PostingStatusPanel requirementId={postPanel.id} code={postPanel.code} title={postPanel.title} onChanged={load} onClose={() => setPostPanel(null)} />}
      {walkPairs && <PostWalkthrough pairs={walkPairs} onChanged={load} onClose={() => { setWalkPairs(null); load(); }} />}
      {showForm && (
        <RequirementForm
          mode="create"
          clients={formClients || clients}
          team={team}
          initialClientId={formClientId}
          initialValues={intakeDraft}
          onClose={() => { setShowForm(false); setIntakeDraft(null); }}
          onSaved={(saved, info) => {
            const lines = [
              `Saved. ${saved?.reqCode ? `Requirement ${saved.reqCode}` : 'The requirement'} is ${requirementStatusLabel(saved?.status)}.`,
              saved?.gateNote,
              info?.posting,
            ].filter(Boolean);
            setNotice({ lines, id: saved?.id, code: saved?.reqCode, tone: saved?.gateNote || info?.warn || /not published|could not/i.test(info?.posting || '') ? 'amber' : '' });
            setShowForm(false);
            if (info?.another) setTimeout(() => setShowForm(true), 60); // "Create Another Job" on the Post step: a fresh blank form
            // Save & Post: each site's status shows live in the corner panel.
            if (info?.openJob && saved?.id) setPostPanel({ id: saved.id, code: saved.reqCode, title: saved.title });
            setSort('created');
            setDir('desc');
            load();
          }}
        />
      )}
      {intakeOpen && <IntakeAssistant onClose={() => setIntakeOpen(false)} onUse={(d) => { setIntakeOpen(false); setIntakeDraft(d); openForm(d.clientId || ''); }} />}
      {showRequest && (
        <RequestJobModal
          endpoint="/requirements/requests"
          clients={clients}
          presetClientId={firstUrl.current.client}
          presetTitle={firstUrl.current.title}
          onClose={() => setShowRequest(false)}
          onSent={(r) => {
            setShowRequest(false);
            setNotice({ lines: [r?.message || 'Request sent.'], id: r?.id, code: r?.reqCode, tone: '' });
            load();
          }}
        />
      )}
      {showAsk && (
        <AskAddJobModal
          clients={clients}
          onClose={() => setShowAsk(false)}
          onSent={(r) => {
            setShowAsk(false);
            setNotice({ lines: [r?.message || 'Sent.'], tone: '' });
          }}
        />
      )}
    </div>
  );
}

// REQUIREMENTS BY MONTH AND DEPARTMENT (founder 2026-11-28): raised in a month, and how many of them are open now, on hold or
// closed; and the same per department. Open = not closed (Open, Recruiter assigned, Waiting for agreement ...). A number of
// open / closed requirements shows them in the list below (the month as the Created dates, the department, Open or Closed).
const RQ_DEPT_ORDER = ['Education', 'Medical', 'Manufacturing', 'Non IT Medical'];
const rqMonthName = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
function ReqMonthReport({ onPick, params }) {
  const [open, setOpen] = useKeptState('monthsOpen', false);
  const [data, setData] = useState(null);
  const [by, setBy] = useState('month');
  const [dept, setDept] = useState('');
  const [year, setYear] = useState('');
  // the page's filters apply (not its Created dates: the table is itself the months)
  const { from: _f, to: _t, ...pageFilters } = params || {}; // eslint-disable-line no-unused-vars
  const fk = JSON.stringify(pageFilters);
  useEffect(() => { api.get('/requirements/counts-by-month', { params: pageFilters }).then((r) => setData(r.data.rows || [])).catch(() => setData([])); }, [fk]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !data.length) return null;
  const depts = [...new Set(data.map((r) => r.department))].sort((a, b) => ((RQ_DEPT_ORDER.indexOf(a) + 1) || 99) - ((RQ_DEPT_ORDER.indexOf(b) + 1) || 99));
  const years = [...new Set(data.map((r) => r.month.slice(0, 4)))].sort().reverse();
  const y = year || years[0];
  const sum = (list) => list.reduce((o, r) => ({ raised: o.raised + r.raised, open: o.open + r.open, onHold: o.onHold + r.onHold, closed: o.closed + r.closed }), { raised: 0, open: 0, onHold: 0, closed: 0 });
  const monthRows = by === 'month'
    ? [...new Set(data.filter((r) => r.month.startsWith(y)).map((r) => r.month))].sort().reverse().map((m) => ({ key: m, label: rqMonthName(m), ...sum(data.filter((r) => r.month === m && (!dept || r.department === dept))) })).filter((r) => r.raised)
    : depts.map((d) => ({ key: d, label: d ? deptLabel(d) : 'No department', ...sum(data.filter((r) => r.department === d && r.month.startsWith(y))) })).filter((r) => r.raised);
  const total = sum(monthRows);
  const pickFor = (row, kind) => {
    const month = by === 'month' ? row.key : '';
    const from = month ? `${month}-01` : `${y}-01-01`;
    const end = month ? new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10) : `${y}-12-31`;
    onPick({ kind, from, to: end, department: by === 'month' ? dept : row.key });
  };
  const num = (row, kind) => (row[kind] ? <button type="button" className="link-btn" style={{ fontWeight: 700, textDecoration: "underline" }} title="Show these requirements in the list" onClick={() => pickFor(row, kind)}>{row[kind]}</button> : <span className="cell-muted">—</span>);
  return (
    <div className="card section" aria-label="Requirements by month and department" style={{ margin: '0 0 12px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: 0, background: 'none', border: 0, cursor: 'pointer' }}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          <h3 style={{ margin: 0, fontSize: 15 }}>Requirements by month</h3>
        </button>
        <span className="small-muted">raised in the month, and where they are now</span>
        <span style={{ flex: 1 }} />
        {!open && <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>Show</button>}
        {open && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Hide</button>}
        {open && (<>
        <div className="iv4-seg" role="tablist" aria-label="Count by">
          {[['month', 'By month'], ['dept', 'By department']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={by === k} className={by === k ? 'is-on' : ''} onClick={() => setBy(k)}>{l}</button>)}
        </div>
        {by === 'month' && (
          <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} style={{ width: "auto" }}>
            <option value="">All departments</option>
            {depts.map((d) => <option key={d} value={d}>{d ? deptLabel(d) : 'No department'}</option>)}
          </select>
        )}
        <select aria-label="Year" value={y} onChange={(e) => setYear(e.target.value)} style={{ width: "auto" }}>
          {years.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        </>)}
      </div>
      {open && (
      <div className="tbl-wrap" style={{ maxHeight: 360, overflow: 'auto' }}>
        <table>
          <thead><tr><th>{by === 'month' ? 'Month' : 'Department'}</th><th>Raised</th><th>Open now</th><th>On hold</th><th>Closed</th></tr></thead>
          <tbody>
            {monthRows.map((r) => (
              <tr key={r.key}>
                <td><b>{r.label}</b></td><td>{r.raised}</td><td>{num(r, 'open')}</td><td className="cell-muted">{r.onHold || '—'}</td><td>{num(r, 'closed')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td><b>{by === 'month' ? `${y}${dept ? ` · ${deptLabel(dept)}` : ''}` : `All departments · ${y}`}</b></td><td><b>{total.raised}</b></td><td><b>{total.open}</b></td><td><b>{total.onHold}</b></td><td><b>{total.closed}</b></td></tr></tfoot>
        </table>
      </div>
      )}
    </div>
  );
}

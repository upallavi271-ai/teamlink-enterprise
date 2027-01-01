import { useEffect, useMemo, useRef, useState } from 'react';
import { deptOptionsWithTeams, joinDeptValue, splitDeptValue } from '../utils/eduTeamDept.js'; // Education Team A / B in the Department list
import MissingHint from '../components/ui/MissingHint.jsx';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import { SourceExtras } from '../components/candidate/CandidateRecord.jsx'; // ATS-100 B5/B6
import NewPeopleStrip from '../components/candidate/NewPeopleStrip.jsx'; // newly added people who are not on a requirement yet
import Modal, { SectionHead } from '../components/Modal.jsx';
// docfill_: "Upload the resume" / "Type it myself" on Add candidate (components/ui/FillFromFile.jsx).
import { useFillFromFile, FillEntryModal, FillBanner } from '../components/ui/FillFromFile.jsx';
import { candidateFieldsToForm, CANDIDATE_FIELD_NAMES } from '../components/ui/fillMaps.js';
import ScopeLine from '../components/ScopeLine.jsx';
import {
  STAGE_LABELS, LOCS,
  APPLICATION_METHODS,
  CANDIDATE_GENDERS, CANDIDATE_NOTICE_PERIODS, CANDIDATE_AVAILABILITY, CANDIDATE_JOB_PREFERENCES,
  CANDIDATE_EMPLOYMENT_TYPES, CANDIDATE_WORK_MODES, CANDIDATE_EDUCATION,
  protoDate, initials,
  FOLLOWUP_STATUSES,
} from '../atsVocab';
import { STAGE_GROUPS } from '../pipelineView';
import { useAuth } from '../context/AuthContext.jsx';
import AiCallDialog from '../components/aicalling/AiCallDialog.jsx'; // bulk AI calls from this list (2026-11-03)
import {
  can, canModule, canMoveToStage, workflowStages, productRole, canSeePortalApplications,
} from '../permissions';
import Combo from '../components/Combo.jsx';
import HierarchyFilter, { EMPTY_HIERARCHY, toParams, hierarchyChips, useHierarchy } from '../components/HierarchyFilter.jsx';
import AtsDataTools, { runAtsExport, useAtsIoAccess } from '../components/AtsDataTools.jsx';
import AppOmniPanel from '../components/omni/AppOmniPanel.jsx'; // the shared template library + campaigns of the ATS (inside this screen, no sidebar entry)
// cand7_ (Candidates §7): the Progress board.
import CandidateBoard from '../components/candidate/CandidateBoard.jsx';
import {
  ListToolbar, ListFooter, FacetSelect, PanelField, useFacets,
} from '../components/ui/ListPageHeader.jsx';
import ColumnChooser, { useStoredState } from '../components/ColumnChooser.jsx';
import ActionMore from '../components/candidates-v4/ActionMore.jsx'; // the one More menu of the action bar
import InsightsFold from '../components/candidates-v4/InsightsFold.jsx'; // every chart and tile, in one section under the table
import NewPeopleChip from '../components/candidate/NewPeopleChip.jsx'; // new people, not on a requirement yet: one chip beside the search
import '../components/candidates-v4/candidatesTidy.css';
import HiringTools from '../components/mktb/HiringTools.jsx'; // market wave B: Hiring tools view
import BRAND from '../brand.js'; // NISH (IT staffing): My candidates | All candidates
import TabStrip from '../components/ui/TabStrip.jsx'; // main tabs + More menu + the caption line (founder 2026-11-20)
import {
  LIST_VIEW_ALIAS, LIST_MORE, PIPE_SUB_MORE, MASTER_SUB_MORE, defaultListTab, lastTab, rememberTab,
} from '../utils/tabMap.js'; // old ?view= links -> the tab that holds them now; default + last tab per login
// Where they came from: the clean source list, the tick-box filter with counts, and the cell helpers.
import MultiFacetSelect from '../components/ui/MultiFacetSelect.jsx';
import { PICK_SOURCES, IMPORTED_SOURCE, OTHER_SOURCE, recordedAs, sourceCame, sourceLabel } from '../utils/candidateSource.js';
import ContactLists, { contactsAllowed } from '../components/broadcast/ContactLists.jsx'; // the Contact lists tab: import, send a job on WhatsApp, replies
import CandidateSources from '../components/candidate/CandidateSources.jsx'; // the Sources tab: where people came from, and when
import CandidateDrawer from '../components/CandidateDrawer.jsx';
import CandidateBulkActions from '../components/CandidateBulkActions.jsx';
import ScheduleInterview from '../components/ScheduleInterview.jsx';
import ReachBulkBar from '../components/reach/ReachBulkBar.jsx';
import AskToBook, { askable, InterviewRequested } from '../components/interviews/AskToBook.jsx'; // only the BDE books: others ask the client manager
import ReachBar from '../components/reach/ReachBar.jsx';
import ReachRowButtons from '../components/reach/ReachRowButtons.jsx';
import FollowUpsRowButton from '../components/reach/FollowUpsRowButton.jsx'; // Follow-ups next to Contact (founder 2026-12-04)
// WhatsApp quick chat (free wa.me links): a row icon, a bulk 'Send WhatsApp' + 'Mark opted in', and the Resume bar (components/wa/)
import WaButton from '../components/wa/WaButton.jsx';
import CallButton from '../components/browsercall/CallButton.jsx'; // manual browser call (SIM line)
import WaBulkModal from '../components/wa/WaBulkModal.jsx';
import SendRcsModal, { useRcsMay } from '../components/rcs/SendRcsModal.jsx';
import ScheduleBulkModal from '../components/reminders/ScheduleBulkModal.jsx'; // "Schedule a message" for the ticked candidates (2026-11-20)
import WaResume from '../components/wa/WaResume.jsx';
import { WaOptInModal } from '../components/wa/WaOptIn.jsx';
import { useWaConfig, waMayUse } from '../components/wa/waKit.js';
import { useReachRights } from '../components/reach/reachKit.js';
import SavedViews from '../components/SavedViews.jsx';
import MultiSelect from '../components/ats/MultiSelect.jsx';
import CandidateFilterBar, {
  useCandidateXf, readUrlFilters, writeUrlFilters, URL_FILTER_KEYS,
} from '../components/ats/CandidateFilterBar.jsx';
import { DateRangeFilter, FBox } from '../components/ats/FilterBar.jsx'; // one box per filter, one date style (2026-11-27)
import BooleanHint from '../components/BooleanHint.jsx'; // the boolean search line under the search box
import CandidateDuplicatePanel from '../components/CandidateDuplicatePanel.jsx';
import { SalaryFitChips, SalaryFields, AddSalaryDialog, salaryCheck } from '../components/SalaryFit.jsx'; // required salary + Salary fit chips (utils/salaryFit.js)
import FitBreakdown, { useFitBreakdown } from '../components/match/FitBreakdown.jsx'; // Fit = Resume · AI · Location · Salary (four small chips)
import JobPortalCandidates from '../components/portal/JobPortalCandidates.jsx';
import DupWorklist from '../components/duplicates/DupWorklist.jsx'; // dup_: the Duplicates tab
import { VerifyButton, VerifyPanel } from '../components/candidate/VerifyQueue.jsx'; // round 3: resume data that needs a person's check
import { DupChip } from '../components/duplicates/DupChip.jsx';
import ScreenChip, { SCREEN_OPTIONS } from '../components/candidates-v4/ScreenChip.jsx'; // the auto-screen result (2026-11-23)
import StatusChip from '../components/ui/StatusChip.jsx';
import { t as tr } from '../i18n.jsx'; // ATS headings in Telugu / Hindi (ATS wave 2 Z, 13.06)
import EmptyState from '../components/ui/EmptyState.jsx';
import { nextActionsFor, ReturnDialog, viewerStageRole } from '../components/Candidate360.jsx';
import '../components/CandidatePipeline.css';
import './CandidatesViews.css';
// The follow-ups agent's Last contact cell, when it exists (falls back to ours).
const LC_MOD = import.meta.glob('../components/followups/LastContact.jsx', { eager: true });
const LastContactCell = (Object.values(LC_MOD)[0] || {}).default || null;
// Rejections (spec 2026-10-03 §A1): the Rejected tab's own columns + the "Rejected 2×" badge.
import { RejectedBadge, shortDate, sendWithSameClientCheck } from '../components/rejections/rejectionUi.jsx';
import StillFits from '../components/rejections/StillFits.jsx';
// ATS layout v3 (2026-10-03): the shared filter bar + cards, and the step popups.
import PageFilterBar, { rangeDates, yearsRangeText } from '../components/ui/PageFilterBar.jsx';

import StepPopup from '../components/candidate/StepPopups.jsx';
// "A new person gets it in 20–30 s" (user, 2026-10-05): How it works · first-visit tips · ? tips.
import {
  FirstTips, Help, stepOfStageFilter, PIPELINE_STEPS,
} from '../components/ui/Guide.jsx';
// v4 (2026-10-08): the reference layout — ATS kit tiles / panels / strip, plus
// this page's own pieces (components/candidates-v4/).
import {
  KpiRow, KpiTile, Panel, StageStrip, AttentionList, BarList, QuickActions,
} from '../components/atskit/AtsKit.jsx';
import {
  STRIP_STEPS, stripFilter, stripStepOf, usePipelineOverview, TopRequirements, StageDonut, topFacet,
} from '../components/candidates-v4/CandidatesV4.jsx';
// The light job list (GET /requirements/picker, /requirements/attention): the page no longer downloads every job.
import {
  JobPickerCombo, useJobRows, useAttentionTop, useClientNameOfJobs,
} from '../components/JobPicker.jsx';
// The look of this page (founder 2026-11-21: "make this page look more attractive"): loaded last, so it sits over the kit's rules.
import '../components/candidates-v4/candidatesLook.css';
import WalkinResult, { openWalkinStep } from '../components/interviews/WalkinResult.jsx'; // the in-person interview result on internal hiring rows (2026-12-05)
import InterviewEditModal from '../components/interviews/InterviewEditModal.jsx'; // reschedule / edit an interview from the row (2026-12-02)

// A soft colour per person for the initials circle (the same name always gets the same colour).
const AVATAR_TONES = 8;
const avatarTone = (name) => { let h = 0; for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) % 997; return h % AVATAR_TONES; };
// The counts beside the title: the same numbers as the status strip, as small coloured pills.
// Columns that hold a number: right-aligned.
const NUM_COLS = new Set(['experience']);

// The Step filter's options in everyday words (the server's names are the
// old ones: "TL Review", "Client Submitted"…). Internal hiring keeps its own.
const STEP_PLAIN = {
  recruiter_review: 'Check by recruiter', tl_review: 'Waiting for team lead check', bde_review: 'Check by client manager',
  client_submitted: 'Sent to client', client_shortlisted: 'Client shortlisted', interview_scheduled: 'Interview booked',
  interview_completed: 'Interview done', feedback_pending: 'Waiting for interview feedback', selected: 'Selected',
  offer: 'Offer', joined: 'Joined', hold: 'On hold', rejected: 'Rejected',
};
const CAND_TIPS = [
  'Each row is one person for one requirement. The Step column says where they are now.',
  'Click a row to see the person, their CV and their history.',
  'Press the blue Next step button on a row to move them on (for example, Send to client).',
];

// The prototype's Add Candidate modal (openAddCandidateModal, line 8150),
// section by section: A Personal, B Professional, C Education, D Skills,
// E Resume, F Source, G Requirement.
const EMPTY = {
  firstName: '', lastName: '', phone: '', email: '', dob: '', gender: '',
  location: LOCS[0], preferredLocation: '',
  currentCompany: '', currentDesignation: '', experienceYears: '', relevantExperienceYears: '',
  currentSalary: '', expectedSalary: '', currentSalaryUnit: '', expectedSalaryUnit: '', noticePeriod: '30 Days',
  availability: 'Available after notice period', jobPreference: 'Permanent',
  preferredEmploymentType: 'Full Time', preferredWorkMode: 'Hybrid',
  education: 'B.Tech', specialization: '', institute: '', passingYear: '',
  skills: '', goodToHaveSkills: '', technicalSkills: '', softSkills: '',
  resumeName: '', source: "Recruiter's own search", sourceNote: '', firstSource: '', sourceCampaign: '',
  applicationMethod: 'Manual', requirementId: '', receivedOn: '',
};

// ---------------------------------------------------------------------------
// CANDIDATES & PIPELINE — ONE MODULE, THREE VIEWS (user spec 2026-09-29).
//
//   [ ATS Pipeline ]      one row per APPLICATION (candidate + requirement)
//                         already SENT TO ATS. All | Active | Hold | Selected
//                         | Joined · All | Client | Internal · the queues.
//   [ Job Portal ]        the pre-ATS screening (components/portal/
//                         JobPortalCandidates.jsx) ending in Send to ATS.
//   [ Candidate Master ]  one row per PERSON. All Candidates · Duplicates ·
//                         Inactive.
//
// URL: ?view=pipeline|job-portal|master (&sub=…). Old links keep working:
// ?view=active|all|any|hold|selected|joined land on the ATS Pipeline tab of
// that name, ?view=rejected on All + Status = Rejected.
//
// Everything is paged, filtered and COUNTED on the server (GET /candidates
// ?paged=1&view=…); the queue rules are backend/src/utils/nextAction.js —
// the same numbers the dashboard and bell use.
// ---------------------------------------------------------------------------
const EMPTY_FILTERS = {
  search: '', clientId: '', requirementId: '', bde: '', location: '', source: '',
  // Education Team A / Team B (founder 2026-12-04): 'A' / 'B' (comma list), by the profile's seat
  eduTeam: '',
  // NISH (IT staffing): Contract / Full Time / Contract to Hire, the bar's Hiring type (never set on TeamLink)
  jobType: '',
  // more filters of the shared bar (founder 2026-12-09): city (lives there OR on a job there), positions, freshers / experienced, immediate joiners
  city: '', positions: '', exp: '', immediate: '',
  expYears: '', expFrom: '', expTo: '', // years of experience: ready ranges + your own From-To (founder 2026-12-09)
  // The New button: only people / applications added in the last 7 days ('1').
  new: '',
  // Came on (the day the person came to us) and how far to trust that day (sheet / imported / applied / entered).
  cameFrom: '', cameTo: '', cameKind: '',
  // Joined between (the day the person joined): both ends included.
  joinedFrom: '', joinedTo: '',
  stage: '', status: '', followUp: '', appliedFrom: '', appliedTo: '',
  // Client | Internal (the actual workflow).
  hiring: '',
  // Spec 2026-10-03 §B (pipeline only): Skills · Experience · Notice period ·
  // Salary · Match ≥ %.
  skills: '', minExp: '', maxExp: '', notice: '', maxSalary: '', minMatch: '',
  // cand7_ (§7 Filters): Qualification · Specialization (masters) · Owner ·
  // Last contact · Rejected before.
  qualificationId: '', specialisationId: '', owner: '', contact: '', rejectedBefore: '',
  // Specialization (with counts: Radiology 7, Cardiology 8 ...) and Experience bands (founder 2026-11-17).
  spec: '', expBand: '', qual: '', desig: '',
  // A free tag on the person (the profile's Career tab, 2026-11-17).
  tag: '',
  // Rejections (spec 2026-10-03 §A1): the Rejected tab — whose decision · reason.
  rejSide: '', rejReason: '',
  // ATS layout v3 cards: "Not followed up 7+ / 30+ days" (pipeline) and
  // "Available for matching" (People).
  contactAge: '', available: '',
  // Salary fit (pipeline: within / slightly / above / missing / nobudget) and People "Salary missing" (1).
  salaryFit: '', salaryMissing: '',
  // The auto-screen result (Pass / Review / Not suitable / Not screened), pipeline only (2026-11-23).
  screening: '',
};
// Typed filters wait for typing to pause before they reach the server.
const TYPED_KEYS = ['skills', 'minExp', 'maxExp', 'maxSalary', 'minMatch'];
// Filters the Candidate Master (one row per person) does not take.
const PIPELINE_ONLY = ['stage', 'followUp', 'status', 'skills', 'minExp', 'maxExp', 'notice', 'maxSalary', 'minMatch', 'owner', 'contact', 'rejectedBefore', 'rejSide', 'rejReason', 'contactAge', 'salaryFit', 'screening'];
// The pipeline does not take the People-only "available" filter.
const MASTER_ONLY = ['available', 'salaryMissing'];
const SOURCED_STAGES = 'stage:NEW,AI_INTERVIEW_REQUIRED,AI_INTERVIEW_SCHEDULED,AI_INTERVIEW_COMPLETED';
// A facet list that always carries the chosen value (a deep-linked 'id:…' or
// 'seat:…' value is not one of the server's 'name:…' options).
function withCurrent(options, value, label) {
  const list = options || [];
  if (!value || list.some((o) => String(o.value) === String(value))) return list;
  return [{ value, label: label || value, count: 0 }, ...list];
}
const personLabel = (v) => (String(v || '').startsWith('name:') ? v.slice(5) : String(v || '').startsWith('seat:') ? `Recruiter seat ${v.slice(5)}` : 'Selected person');

const MAIN_VIEWS = [
  // The work waiting on this login: the queue the Needs my action chip used to open (quick=my_pending).
  { id: 'todo', label: 'Needs my action', say: 'Applications waiting on you right now. Do the next step here, and each one leaves this list.', hint: 'Your move now — applications waiting on you' },
  { id: 'pipeline', label: 'Requirement applications', say: 'People in the pipeline for your requirements, one row for each person + requirement. Move them to the next step here.', hint: 'People already working through a requirement' },
  { id: 'job-portal', label: 'New from job portal', say: 'People who applied on the job portal and are not checked yet. Check them, then send to a requirement.', hint: 'Not checked yet — check, then send to a requirement' },
  { id: 'master', label: 'People', say: 'Everyone in the database, one row for each person however many requirements they applied to.', hint: 'One row per person, with all their applications' },
  // dup_: the people who look like someone already on file — each is held at the first step until it is sorted out.
  // Where did people come from, and when? Counts per source, by day / week / month (components/candidate/CandidateSources.jsx).
  { id: 'sources', label: 'Sources', say: 'Where people came from: how many from each source, by day, week or month. Use it to see which source works.', hint: 'How many people came from each source, and when' },
  // Company contact lists (CSV / Excel), the job message to them on WhatsApp, and the replies (components/broadcast/ContactLists.jsx).
  { id: 'contacts', label: 'Contact lists', say: 'Contact lists from a company: import them, send a requirement on WhatsApp, read the replies. For reaching people who have not applied yet.', hint: 'Import a contact list and send a requirement to it on WhatsApp' },
  // market wave B (2026-11-21): smart search, saved searches, talent pools, the review queue, agents, bulk review, placements, risk (components/mktb/HiringTools.jsx)
  { id: 'tools', label: 'Hiring tools', say: 'Search in plain words, saved searches, talent pools, the review queue of automatic decisions and checks, agents, bulk review, placements and risk after joining.', hint: 'Smart search, talent pools, review queue, agents' },
  { id: 'duplicates', label: 'Duplicates', say: 'People who look like someone already on file. Each one waits at the first step until you merge it, mark it the same person, or say it is not a duplicate.', hint: 'Check these before they move on — merge, same person, not a duplicate, or reject' },
];
const PIPE_SUBS = [
  { id: 'all', label: 'All', hint: 'Every application, any status', say: 'Every application you can see, whatever its status.' },
  { id: 'active', label: 'Active', hint: 'Still in progress, before Selected (All = Active + On hold + Selected + Joined + Rejected + Available)', say: 'Applications still moving through the steps before Selected. Move them to the next step here.' },
  { id: 'hold', label: 'On hold', hint: 'Applications on hold', say: 'Applications paused for now. Open one to start it again.' },
  { id: 'selected', label: 'Selected', hint: 'Selected, offer made or offer accepted', say: 'Selected, offer made or offer accepted — waiting to join.' },
  { id: 'joined', label: 'Joined', hint: 'Joined / hired', say: 'People who joined, with the joining date.' },
  { id: 'rejected', label: 'Rejected', hint: 'Rejected applications — kept, never deleted', say: 'Rejected applications. Kept, never deleted.' },
  // owner 2026-12-29: not interested / did not attend / not selected close that job only - those people are sent to another requirement
  { id: 'available', label: 'Available', hint: 'Not interested, declined, dropped, did not attend or not selected — free for another requirement', say: 'Free for another requirement. Tick the rows, then “Add to requirement”.' },
];
const MASTER_SUBS = [
  { id: 'all', label: 'All people', hint: 'Every person you can see — one row each, however many requirements' },
  { id: 'inactive', label: 'Inactive', hint: 'No application activity in the chosen number of days' },
  // founder 2026-12-02: the people added but never put on a requirement (not in the ATS, not in Job Portal screening) - open one to put them on a requirement
  { id: 'noreq', label: 'Not on a requirement', hint: 'People on no requirement at all - open a person to put them on a requirement' },
  // cand7_: archived people are hidden everywhere else; open one to bring it back.
  { id: 'archived', label: 'Archived', hint: 'Archived people — hidden from every list, nothing deleted. Open one to bring it back.', archive: true },
];
const INACTIVE_CHOICES = [90, 180, 365];

// The queues (spec §5-§7). Ids kept for old links; labels are the spec's.
const QUICK = [
  ['my_pending', 'Needs my action'],
  ['overdue', 'Late'],
  ['due_today', 'Due today'],
  ['new', 'New, not checked yet'],
  ['client_feedback', 'Waiting for client feedback'],
  ['my_candidates', 'My candidates'],
  ['today_interviews', 'Interviews today'],
];
// Only the four daily queues stay on screen; the rest live in Filters → "Show only".
// Needs my action is a tab of its own now (Candidates & Pipeline > Needs my action).
const QUICK_ON_SCREEN = ['overdue', 'due_today', 'today_interviews', 'client_feedback'];
// the chip words (the Filters list keeps the long ones)
const QUICK_CHIP = { client_feedback: 'Interview done, no feedback' };
const QUICK_IN_FILTERS = QUICK.filter(([id]) => id !== 'my_pending' && !QUICK_ON_SCREEN.includes(id));

// ATS Pipeline columns: Candidate | Requirement | Client | Stage | Owner |
// Next Action | Due by default; the rest optional under Columns ⚙.
// cand7_ (§7 List columns): Name, phone, current job, step, owner, last
// contact, fit, source, added date — plus Next step (the one-click action).
// ATS layout v3 (2026-10-03): Name · Phone · Skills · Experience · CTC ·
// Notice period · Department · Status (+ last contact) by default, plus the
// one-click Next step. Everything else stays under ⚙ Columns.
const COLUMNS = [
  { id: 'candidate', label: 'Name', locked: true, sort: 'name' },
  // Where from: right after the name (the job sits under the name), shown by default.
  { id: 'source', label: 'Source · Came on', sort: 'cameOn', tip: 'Where this person came from, and the day they came. "Not recorded" = nobody wrote the source down. "Imported" = the day the profile was loaded, not the real arrival day. Hover for details.' },
  { id: 'phone', label: 'Phone' },
  { id: 'skills', label: 'Skills' },
  { id: 'experience', label: 'Experience', sort: 'experience' },
  { id: 'ctc', label: 'CTC', sort: 'ctc', tip: 'CTC = yearly salary now (and what they want)' },
  { id: 'salaryFit', label: 'Salary fit', sort: 'salaryFit', tip: "How well what the person wants fits the client's budget: 100% = inside the budget. Above the budget: budget maximum divided by what they want." },
  { id: 'notice', label: 'Notice period' },
  { id: 'department', label: 'Department' },
  { id: 'stage', label: 'Step', sort: 'stage', tip: 'Where the person is now: checking → sent to client → interview → offer → joined' },
  // Right after Step: for a joined person the day they joined (shown by default, user 2026-10-22: "which date did they join?").
  { id: 'joining', label: 'Joining date', sort: 'joining', tip: 'The day the person joined (for someone not joined yet: the planned joining day). "Not recorded" = no joining day is on file.' },
  { id: 'requirement', label: 'Requirement' },
  { id: 'owner', label: 'Owner', tip: 'The person whose move it is now' },
  { id: 'next', label: 'Next step', tip: 'The one thing to do now for this person, and its button' },
  { id: 'lastContact', label: 'Last contact', sort: 'lastContact' },
  { id: 'fit', label: 'Fit %', sort: 'fit', tip: 'Fit % = how well the person matches the requirement (0–100): Resume, Location and Salary against the client budget (AI too, if Admin counts it). Higher is better.' },
  { id: 'applied', label: 'Date added', sort: 'applied' },
  { id: 'client', label: 'Client' },
  { id: 'due', label: 'Due', sort: 'due' },
  { id: 'section', label: 'Section' },
  { id: 'followup', label: 'Follow-up', sort: 'followUp' },
  { id: 'status', label: 'Status' },
  { id: 'recruiter', label: 'Recruiter' },
  { id: 'tl', label: 'Team lead' },
  { id: 'bde', label: 'Client manager (BDE)' },
  { id: 'interview', label: 'Interview date', sort: 'interview' },
  { id: 'activity', label: 'Last update', sort: 'activity' },
  { id: 'location', label: 'Location' },
];
// 7 columns by default (user, 2026-10-05: "max 7, the rest via Columns"):
// name (with the job under it) first, then the step and the next step.
// Notice period, Department, Source… stay one click away under ⚙ Columns.
const DEFAULT_COLS = ['candidate', 'source', 'phone', 'skills', 'experience', 'ctc', 'salaryFit', 'stage', 'joining', 'next'];
const COLUMN_IDS = new Set(COLUMNS.map((c) => c.id));
// Someone who chose their own columns before the Source column existed keeps them, plus Source after the name.
function colsFromV6(uid) {
  try {
    const old = JSON.parse(localStorage.getItem(`tl.candidates.cols.v6.${uid}`));
    if (Array.isArray(old) && old.length) {
      const next = old.filter((id) => COLUMN_IDS.has(id));
      if (!next.includes('source')) next.splice(Math.min(1, next.length), 0, 'source');
      return next;
    }
  } catch { /* nothing remembered */ }
  return DEFAULT_COLS;
}
// Someone who chose their own columns before the Joining date column was shown by default keeps them, plus Joining date after Step.
const withJoining = (list) => {
  if (list.includes('joining')) return list;
  const i = list.indexOf('stage');
  const next = [...list];
  next.splice(i >= 0 ? i + 1 : next.length, 0, 'joining');
  return next;
};
function colsFromV7(uid) {
  try {
    const old = JSON.parse(localStorage.getItem(`tl.candidates.cols.v7.${uid}`));
    if (Array.isArray(old) && old.length) return withJoining(old.filter((id) => COLUMN_IDS.has(id)));
  } catch { /* nothing remembered */ }
  return withJoining(colsFromV6(uid));
}
// Source filter: a comma list (?source=Naukri,Shine) — tick or un-tick one word.
const csvList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const toggleCsv = (v, one) => { const l = csvList(v); return (l.includes(one) ? l.filter((x) => x !== one) : [...l, one]).join(','); };
// Client Feedback Pending shows its own list (spec §7).
// Simple view: the one Salary cell (Now · Wants + the Salary fit chip).
const SIMPLE_COL = { salary: { id: 'salary', label: 'Salary', sort: 'ctc', tip: 'Now = what they earn now. Wants = what they ask for. The chip says how it fits the client budget.' } };
// Simple view: ONE set of column widths for the header and every row (a fixed grid).
const SIMPLE_W = {
  // (2026-11-27) fits a 1366 px screen without sideways scrolling, and the Next step button is never cut off
  source: 100, phone: 106, experience: 72, salary: 124, stage: 104, joining: 92, next: 170,
};
const FEEDBACK_COLUMNS = ['candidate', 'client', 'requirement', 'ivdate', 'waiting', 'next'];
// The Rejected tab shows its own set (change list §10): Job (client) · Rejected by · Reason · Date.
const REJECTED_COLUMNS = [
  { id: 'candidate', label: 'Candidate', locked: true },
  { id: 'rjjob', label: 'Requirement (client)' },
  { id: 'rjby', label: 'Rejected by' },
  { id: 'rjreason', label: 'Reason' },
  { id: 'rjdate', label: 'Date' },
  { id: 'rjfit', label: 'Still a good fit for' },
  { id: 'next', label: '' },
];
const SORT_OPTIONS = [
  ['applied', 'Added date'], ['lastContact', 'Last contact'], ['fit', 'Fit %'], ['experience', 'Experience'], ['ctc', 'CTC'], ['followUp', 'Follow-up date'], ['stage', 'Step'],
  ['due', 'Due date'], ['interview', 'Interview date'], ['joining', 'Joining date'], ['activity', 'Last activity'],
  ['cameOn', 'Came on'], ['created', 'Newest'], ['name', 'Name'],
];
const MASTER_SORTS = [['created', 'Added'], ['cameOn', 'Came on'], ['joining', 'Joining date'], ['name', 'Name'], ['activity', 'Last update']];
// People list columns (the Columns picker). All on by default, Joining date right after Step; Candidate always stays.
const MASTER_COLUMNS = [
  { id: 'candidate', label: 'Candidate', locked: true },
  { id: 'source', label: 'Source · Came on' },
  { id: 'phone', label: 'Phone' },
  { id: 'email', label: 'Email' },
  { id: 'applications', label: 'Applications' },
  { id: 'job', label: 'Current job' },
  { id: 'stage', label: 'Step' },
  { id: 'joining', label: 'Joining date' },
  // a person on no requirement: their best Fit among the open requirements this login may see (NISH 2026-11-26, TeamLink too)
  { id: 'fit', label: 'Fit %' },
];
const MASTER_DEFAULT_COLS = MASTER_COLUMNS.map((c) => c.id);
// Built-in Saved Views (filters only — the server still decides what each
// login may see).
const SAVED_PRESETS = [
  { name: 'Needs my action', hint: 'Your next moves', filters: { view: 'pipeline', sub: 'all', quick: 'my_pending' } },
  { name: 'My candidates', hint: 'On requirements you are named on', filters: { view: 'pipeline', sub: 'all', quick: 'my_candidates' } },
  { name: 'Late', hint: 'Due date before today', filters: { view: 'pipeline', sub: 'all', quick: 'overdue' } },
  { name: 'Waiting for client feedback', hint: 'Client interview done, no feedback yet', filters: { view: 'pipeline', sub: 'all', quick: 'client_feedback' } },
  { name: 'Check by team lead', hint: 'Waiting for the team lead', filters: { view: 'pipeline', sub: 'active', filters: { stage: 'st:tl_review' } } },
  { name: 'Interviews today', filters: { view: 'pipeline', sub: 'all', quick: 'today_interviews' } },
];
const PAGE_SIZES = [25, 50, 100];
const STATUS_OPTIONS = [['Active', 'Active'], ['Hold', 'Hold'], ['Rejected', 'Rejected'], ['Joined', 'Joined']];

// Which filter set a login gets. Seniors and admins see all.
function tierOf(user) {
  const r = productRole(user, 'ats');
  if (['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL', 'HR'].includes(r)) return 'admin';
  if (r === 'TL') return 'tl';
  if (r === 'BDE') return 'bde';
  return 'recruiter';
}

// Archive: Team lead / Admin / Super Admin (the server checks again).
const ARCHIVE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'STL', 'TL'];
const mayArchive = (user) => !!user && (ARCHIVE_ROLES.includes(user.role) || ARCHIVE_ROLES.includes(productRole(user, 'ats')));
// "2 days ago" / "Today" / "Never".
function agoText(v) {
  if (!v) return 'Never';
  const d = Math.floor((Date.now() - new Date(v).getTime()) / 86400000);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 31) return `${d} days ago`;
  return protoDate(v);
}
const REJECTED_BEFORE = [['yes', 'Yes, rejected before'], ['no', 'Never rejected']];

// 12 Oct 2026 - one date look for the joining day
const shortDmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}` : 'Not recorded'; };
const dateTime = (v) => (v
  ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '—');
const todayYmd = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dueLabel = (ymd) => {
  if (!ymd) return '';
  if (ymd === todayYmd()) return 'Today';
  return protoDate(ymd);
};

// Deep links (?stage= ?status= ?view= ?sub= ?followUp= ?quick= ?requirementId=).
const DEEP_KEYS = ['stage', 'status', 'requirementId', 'clientId', 'followUp', 'hiring', 'bde', 'eduTeam'];
const STATUS_VALUES = ['Active', 'Hold', 'Rejected', 'Joined', 'None'];
function normOneStatus(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'on hold') return 'Hold';
  return STATUS_VALUES.find((x) => x.toLowerCase() === s) || '';
}
// the checkbox Status filter writes several (?status=Active,Hold)
function normStatus(v) {
  return String(v || '').split(',').map(normOneStatus).filter(Boolean).join(',');
}
function stageFromUrl(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  if (v.startsWith('group:') || v.startsWith('stage:') || v.startsWith('st:')) return v;
  if (STAGE_GROUPS.some((g) => g.id === v)) return `group:${v}`;
  return `stage:${v.toUpperCase()}`;
}
const FOLLOWUP_ALIASES = { due: 'Due Today,Overdue', overdue: 'Overdue', today: 'Due Today', 'due today': 'Due Today', 'not set': 'Not set', upcoming: 'Upcoming' };
function followUpFromUrl(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  return FOLLOWUP_ALIASES[v.toLowerCase()] || v;
}
const LEGACY_SUB = { all: 'all', any: 'all', active: 'active', hold: 'hold', selected: 'selected', joined: 'joined' };
function fromUrl(sp, portalAllowed, dupAllowed = true) {
  const followUp = followUpFromUrl(sp.get('followUp'));
  let stageFilter = stageFromUrl(sp.get('stage'));
  let status = normStatus(sp.get('status'));
  const rawView = String(sp.get('view') || '').toLowerCase();
  const rawSub = String(sp.get('sub') || sp.get('tab') || '').toLowerCase();
  let main = 'pipeline';
  let sub = '';
  let quickUrl = sp.get('quick') || '';
  // ?view=todo (the Needs my action tab) is the pipeline queue quick=my_pending; the old ?view=pipeline&quick=my_pending lands on the same tab.
  if (LIST_VIEW_ALIAS[rawView] === 'todo') { quickUrl = 'my_pending'; sub = 'all'; }
  if (rawView === 'job-portal' || rawView === 'jobportal') main = portalAllowed ? 'job-portal' : 'pipeline';
  else if (LIST_VIEW_ALIAS[rawView] === 'todo') main = 'pipeline';
  else if (rawView === 'contacts') { main = 'contacts'; sub = 'all'; } else if (rawView === 'sources') { main = 'sources'; sub = 'all'; } else if (rawView === 'tools') { main = 'tools'; sub = 'all'; } else if (rawView === 'duplicates' || (rawView === 'master' && rawSub === 'duplicates')) { main = dupAllowed ? 'duplicates' : 'master'; sub = 'all'; } else if (rawView === 'master') { main = 'master'; sub = MASTER_SUBS.some((x) => x.id === rawSub) ? rawSub : 'all'; } else if (rawView === 'rejected') { sub = 'all'; status = 'Rejected'; } else if (LEGACY_SUB[rawView]) sub = LEGACY_SUB[rawView];
  else if (rawView === 'pipeline' || !rawView) sub = PIPE_SUBS.some((x) => x.id === rawSub) ? rawSub : '';
  if (stageFilter === 'stage:REJECTED') { stageFilter = ''; status = status || 'Rejected'; }
  if (stageFilter === 'stage:HOLD') { stageFilter = ''; sub = sub || 'hold'; }
  if (status === 'None') { main = 'master'; sub = 'all'; status = ''; }
  if (main === 'pipeline' && !sub) {
    sub = stageFilter || status || followUp || sp.get('requirementId') || sp.get('clientId') || sp.get('quick') ? 'all' : 'active';
  }
  return {
    main,
    sub,
    quick: quickUrl,
    filters: {
      ...EMPTY_FILTERS, ...readUrlFilters(sp), stage: stageFilter, status, followUp, bde: sp.get('bde') || '', source: sp.get('source') || '',
      cameFrom: sp.get('cameFrom') || '', cameTo: sp.get('cameTo') || '', cameKind: sp.get('cameKind') || '',
      joinedFrom: sp.get('joinedFrom') || '', joinedTo: sp.get('joinedTo') || '',
      requirementId: sp.get('requirementId') || '', clientId: sp.get('clientId') || '', eduTeam: sp.get('eduTeam') || '',
      city: sp.get('city') || '', positions: sp.get('positions') || '', exp: sp.get('exp') || '', immediate: sp.get('immediate') || '', // the shared bar's more filters (2026-12-09)
      expYears: sp.get('expYears') || '', expFrom: sp.get('expFrom') || '', expTo: sp.get('expTo') || '',
      hiring: ['client', 'internal'].includes(sp.get('hiring') || sp.get('type')) ? (sp.get('hiring') || sp.get('type')) : '',
    },
    hier: {
      ...EMPTY_HIERARCHY,
      department: sp.get('department') || '',
      tl: sp.get('tl') || '',
      recruiter: sp.get('recruiter') || (sp.get('positionCode') ? `seat:${sp.get('positionCode')}` : ''),
    },
  };
}

// The tab a login lands on when the address names none: the last tab it used, else the one that fits its work
// (Recruiter -> Needs my action · TL / BDE -> the pipeline · Admin / Manager -> People).
function entryFromUrl(sp, portalAllowed, dupAllowed, user, tier) {
  const base = fromUrl(sp, portalAllowed, dupAllowed);
  const external = ['CLIENT', 'CANDIDATE'].includes(user && user.role);
  // A link to a tab this login does not get (Contact lists, Sources) lands on the pipeline.
  if (base.main === 'contacts' && !contactsAllowed(user)) return { ...base, main: 'pipeline', sub: 'active' };
  if ((base.main === 'sources' || base.main === 'tools') && external) return { ...base, main: 'pipeline', sub: 'active' };
  if ([...sp.keys()].length) return base;
  const ok = (t) => (t === 'todo' ? !external : t === 'job-portal' ? portalAllowed : (t === 'sources' || t === 'tools') ? !external : t === 'contacts' ? contactsAllowed(user) : ['pipeline', 'master'].includes(t));
  const last = lastTab('candidates', user && user.id);
  let want = ok(last) ? last : defaultListTab(tier);
  if (!ok(want)) want = 'pipeline';
  if (want === 'todo') return { ...base, main: 'pipeline', sub: 'all', quick: 'my_pending' };
  if (want === 'pipeline') return base;
  return { ...base, main: want, sub: 'all' };
}

export default function Candidates() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tier = tierOf(user);
  const uid = (user && user.id) || 'anon';
  // ONE GATE (founder 2026-12-01: "asalu new from job portal ani pettala?" -> "Yes, one gate"): no New from job portal tab or tile in the ATS.
  // The recruiter checks applicants in the Job Portal itself; its Send to ATS brings them here at Verify (utils/autoSendToAts.js fromPortalShortlist).
  const portalTab = false && canSeePortalApplications(user);
  // dup_: the Duplicates tab is for the recruiting side (the server says who: GET /candidate-duplicates/status).
  const [dupStatus, setDupStatus] = useState(null);
  const [verifyOpen, setVerifyOpen] = useState(false); // the verify queue (resume data to check)
  const dupTab = !!(dupStatus && dupStatus.show);
  const dupAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(user?.role) || ['SUPER_ADMIN', 'ADMIN'].includes(user?.atsRole);
  const initial = useMemo(() => entryFromUrl(searchParams, portalTab, true, user, tier), []); // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = useState(() => (searchParams.get('add') === '1' && searchParams.get('requirementId')
    ? { ...EMPTY, requirementId: searchParams.get('requirementId') } : EMPTY));
  const [main, setMain] = useState(initial.main);
  const [pipeSub, setPipeSub] = useState(initial.main === 'pipeline' ? initial.sub : 'active');
  const [masterSub, setMasterSub] = useState(initial.main === 'master' ? initial.sub : 'all');
  const [filters, setFilters] = useState(initial.filters);
  const [hier, setHier] = useState(initial.hier);
  const [quick, setQuick] = useState(initial.quick);
  // NISH (shared pool, founder 2026-11-26: "all candidates ani oka tab lo vundali, my candidates ani oka tab vundali"): every working login sees
  // everyone's people; "My candidates" (the default) keeps the ones they added or handle on a requirement. TeamLink: never shown, never sent.
  const poolTabs = BRAND.itStaffing && ['RECRUITER', 'TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'].includes(user && user.atsRole);
  const [poolTab, setPoolTabState] = useState(() => { try { return window.localStorage.getItem('nish.candidatesPool') === 'all' ? 'all' : 'mine'; } catch { return 'mine'; } });
  const setPoolTab = (v) => { setPoolTabState(v); try { window.localStorage.setItem('nish.candidatesPool', v); } catch { /* storage off: the tab still works */ } };
  const [inactiveDays, setInactiveDays] = useStoredState(`tl.candidates.inactiveDays.${uid}`, 180, (v) => INACTIVE_CHOICES.includes(v));
  const [showForm, setShowForm] = useState(() => searchParams.get('add') === '1' && can(user, 'ats', 'candidates', 'Add Candidate', 'create'));
  const [dupe, setDupe] = useState(null);
  const [error, setError] = useState('');
  const [rowFlash, setRowFlash] = useState(null);
  const [returnFor, setReturnFor] = useState(null);
  const [ivEditFor, setIvEditFor] = useState(null); // { id, name }: the Reschedule / edit interview window (2026-12-02)
  const [rowKind, setRowKind] = useState(null);
  // BOOK = A REAL BOOKING (founder 2026-12-01: "book ayindhi ani vasthundhi, calendar lo em chupinchatledhu"): the row's Book interview opens
  // the calendar's booking window (POST /ats/interviews/:id/book: slot, mode, interviewer, reminders, the calendar). It used to be a bare
  // step move to Interview scheduled, which left no booking on the calendar.
  const [bookFor, setBookFor] = useState(null);
  const bookPreset = (r) => ({ id: r.latestApplicationId || r.id, candidate: { name: r.name }, job: r.requirementTitle || '', client: r.clientName || '' });
  const [rowBusy, setRowBusy] = useState('');
  // ATS layout v3: the filter bar's date range (Added date), the cards, and
  // the step popup (Verify · TL check · BDE Review · Client response · Joined).
  const [dateRange, setDateRange] = useState({ range: '', from: '', to: '' });
  const [cards, setCards] = useState(null);
  const [stepPopup, setStepPopup] = useState(null);

  const [pageSize, setPageSize] = useStoredState(`tl.candidates.pageSize.${uid}`, 25, (v) => PAGE_SIZES.includes(v));
  const [sort, setSort] = useStoredState(`tl.candidates.sort.${uid}`, { key: 'applied', dir: 'desc' },
    (v) => v && SORT_OPTIONS.some(([k]) => k === v.key));
  const [masterSort, setMasterSort] = useStoredState(`tl.candidates.msort.${uid}`, { key: 'created', dir: 'desc' },
    (v) => v && MASTER_SORTS.some(([k]) => k === v.key));
  // v3: the ATS Pipeline column set (Candidate | Requirement | Client | Stage |
  // Owner | Next Action | Due).
  // (the Fit % column came in 2026-11-26: a saved choice from before keeps its columns and gets Fit % added once)
  const [mcols, setMcols] = useStoredState(`tl.candidates.mcols.v2.${uid}`, () => { try { const old = JSON.parse(window.localStorage.getItem(`tl.candidates.mcols.v1${BRAND.itStaffing ? '.fit' : ''}.${uid}`) || 'null'); return Array.isArray(old) && old.includes('candidate') ? [...new Set([...old, 'fit'])] : MASTER_DEFAULT_COLS; } catch { return MASTER_DEFAULT_COLS; } },
    (v) => Array.isArray(v) && v.includes('candidate') && v.every((id) => MASTER_COLUMNS.some((c) => c.id === id)));
  const [cols, setCols] = useStoredState(`tl.candidates.cols.v8.${uid}`, () => colsFromV7(uid),
    (v) => Array.isArray(v) && v.length > 0 && v.every((id) => COLUMN_IDS.has(id)));
  const [page, setPage] = useState(1);
  // cand7_: List | Progress board (pipeline view, TeamLink staff).
  // Simple view (default): a few clear columns. Full table: every column, as before. Remembered per person.
  const [simple, setSimple] = useStoredState(`tl.candidates.simple.v1.${uid}`, true, (v) => typeof v === 'boolean');
  const [layout, setLayout] = useStoredState(`tl.candidates.layout.${uid}`, 'list', (v) => ['list', 'board'].includes(v));
  const boardAllowed = !['CLIENT', 'CANDIDATE'].includes(user?.role);
  const onBoard = boardAllowed && layout === 'board' && main === 'pipeline';
  const [bulkMsg, setBulkMsg] = useState(null);
  const ioAccess = useAtsIoAccess();
  const mayExportSel = !!(ioAccess && (ioAccess.exports || {}).candidates);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [tick, setTick] = useState(0);
  // The New button's number: people added in the last 7 days that this login may see (refreshed after every reload, e.g. after adding one).
  const [newSum, setNewSum] = useState(null);
  useEffect(() => {
    if (['CLIENT', 'CANDIDATE'].includes(user?.role)) return;
    api.get('/candidates/new-summary').then((r) => setNewSum(r.data)).catch(() => setNewSum(null));
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => setTick((t) => t + 1);
  const loadDupStatus = () => api.get('/candidate-duplicates/status').then((r) => setDupStatus(r.data)).catch(() => null);
  useEffect(() => { loadDupStatus(); }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selection (ATS Pipeline): application row id -> the facts the bulk bar
  // and call queue need ({ id: candidateId, latestApplicationId: appId, … }).
  const [selected, setSelected] = useState(() => new Map());
  const [selectNote, setSelectNote] = useState('');
  const [bulkKind, setBulkKind] = useState(null);
  // RCS (rcssms.in): 'Send RCS' on the ticked candidates, for the people an Admin allowed (Integrations > RCS > Settings)
  const rcsMay = useRcsMay();
  const [rcsSend, setRcsSend] = useState(null); // { ids }
  const [schedMsg, setSchedMsg] = useState(null); // { candidates: [{ id, name, applicationId }] } - Schedule a message for the ticked rows
  const [waBulk, setWaBulk] = useState(null); // { ids } = WhatsApp list to start; { sessionId } not used here (WaResume owns that)
  const [waOpt, setWaOpt] = useState(null); // { ids } = Mark opted in
  const waCfg = useWaConfig();
  const [waTick, setWaTick] = useState(0);
  // Who may Call / Message the ticked people (the server decides: not BDE, BDE TL or Accounts).
  const reach = useReachRights();
  // The Candidate 360 window: { candidateId, applicationId }.
  const [drawer, setDrawer] = useState(null);
  const [salaryFor, setSalaryFor] = useState(null); // "Add salary" on a row of an old record
  const [salaryErr, setSalaryErr] = useState({}); // per-box messages on the Add Candidate form

  // Keep ?view= / ?sub= in the address bar (shareable), without re-reading
  // our own write as a new deep link.
  const ownWrite = useRef(false);
  // The recruiter filters (CTC, locations, skills, notice ...): kept in the address bar (components/ats/CandidateFilterBar.jsx).
  const xf = useCandidateXf({ onWrite: () => { ownWrite.current = true; } });
  function writeUrl(nextMain, nextSub, q = '') {
    const sp = new URLSearchParams(searchParams);
    sp.set('view', nextMain);
    if (nextMain === 'job-portal' || nextMain === 'duplicates' || nextMain === 'sources' || nextMain === 'tools' || nextMain === 'contacts') sp.delete('sub'); else sp.set('sub', nextSub);
    ['add', 'status', 'stage', 'followUp', 'quick', 'layout'].forEach((k) => sp.delete(k));
    if (q) sp.set('quick', q); // the Needs my action tab is ?view=pipeline&quick=my_pending
    if (sp.toString() === searchParams.toString()) return; // nothing to write: do not swallow the next real address change
    ownWrite.current = true;
    setSearchParams(sp, { replace: true });
  }
  // The main tab the person is on. Needs my action is the pipeline with the my_pending queue.
  const external = ['CLIENT', 'CANDIDATE'].includes(user?.role);
  const tabId = main === 'pipeline' && quick === 'my_pending' && !external ? 'todo' : main;
  function goTab(t) {
    setKeepTab(false);
    rememberTab('candidates', user && user.id, t);
    if (t === 'todo') {
      setMain('pipeline'); setPipeSub('all'); setQuick('my_pending'); setSelected(new Map());
      writeUrl('pipeline', 'all', 'my_pending');
      return;
    }
    if (t === 'pipeline' && tabId === 'todo') { setMain('pipeline'); setPipeSub('active'); setQuick(''); setSelected(new Map()); writeUrl('pipeline', 'active'); return; }
    goMain(t);
  }
  function goMain(m) {
    setMain(m);
    setQuick('');
    setSelected(new Map());
    writeUrl(m, m === 'master' ? masterSub : pipeSub);
  }
  function goPipeSub(s) {
    setKeepTab(!!String(filters.search || '').trim()); // a tab chosen while searching narrows the search to it
    setPipeSub(s); setQuick(''); writeUrl('pipeline', s);
    // The board shows the live steps; Hold / Selected / Joined / Rejected are lists.
    if (onBoard && !['all', 'active'].includes(s)) setLayout('list');
  }
  function goMasterSub(s) { setMasterSub(s); writeUrl('master', s); }

  // React Router keeps this page mounted when only the query string changes
  // (sidebar entries, dashboard rows), so the URL is re-read here.
  const qsKey = searchParams.toString();
  // ?layout=board|list wins when present (the Requirement page's "View
  // Pipeline" opens the board for that job) and becomes the user's choice.
  useEffect(() => {
    const l = String(searchParams.get('layout') || '').toLowerCase();
    if (['board', 'list'].includes(l)) setLayout(l);
  }, [qsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The List / Progress board buttons: the user's own choice from then on.
  function pickLayout(l) {
    setLayout(l);
    if (searchParams.get('layout')) {
      const sp = new URLSearchParams(searchParams);
      sp.delete('layout');
      ownWrite.current = true;
      setSearchParams(sp, { replace: true });
    }
  }
  const firstQs = useRef(true);
  useEffect(() => {
    if (firstQs.current) { firstQs.current = false; return; }
    if (ownWrite.current) { ownWrite.current = false; return; }
    const next = entryFromUrl(searchParams, portalTab, true, user, tier);
    setMain(next.main);
    if (next.main === 'pipeline') setPipeSub(next.sub);
    if (next.main === 'master') setMasterSub(next.sub);
    setQuick(next.quick);
    setFilters(next.filters);
    setHier(next.hier);
    if (searchParams.get('add') === '1' && can(user, 'ats', 'candidates', 'Add Candidate', 'create')) {
      if (searchParams.get('requirementId')) setForm((f0) => ({ ...f0, requirementId: searchParams.get('requirementId') }));
      setShowForm(true);
    }
  }, [qsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));
  // The Source filter lives in the address bar (?source=Naukri,Shine): a link can be shared, and Back works.
  useEffect(() => {
    if ((searchParams.get('source') || '') === (filters.source || '')) return;
    const sp = new URLSearchParams(searchParams);
    if (filters.source) sp.set('source', filters.source); else sp.delete('source');
    ownWrite.current = true;
    setSearchParams(sp, { replace: true });
  }, [filters.source]); // eslint-disable-line react-hooks/exhaustive-deps
  // The other filters are in the address bar too (shareable; kept when a candidate is opened and Back is pressed).
  // The filters the page reads from a deep link (?stage= ?status= ?requirementId= ?clientId= ?followUp= ?hiring= ?bde=) are written
  // back too (2026-11-20): Stage is on the one filter bar now, and a ticked Stage / Client / Requirement survives a reload or Back.
  const urlFilterSig = [...URL_FILTER_KEYS, ...DEEP_KEYS].map((k) => filters[k] || '').join('\u0001');
  useEffect(() => {
    const sp = new URLSearchParams(searchParams);
    let changed = writeUrlFilters(sp, filters);
    DEEP_KEYS.forEach((k) => {
      const v = filters[k] || '';
      if ((sp.get(k) || '') !== v) { if (v) sp.set(k, v); else sp.delete(k); changed = true; }
    });
    if (!changed) return;
    ownWrite.current = true;
    setSearchParams(sp, { replace: true });
  }, [urlFilterSig]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search waits for typing to pause.
  const [search, setSearch] = useState(filters.search);
  useEffect(() => {
    const t = setTimeout(() => setSearch(filters.search.trim()), 350);
    return () => clearTimeout(t);
  }, [filters.search]);
  const typedNow = TYPED_KEYS.map((k) => String(filters[k] || '').trim()).join('\u0001');
  const [typed, setTyped] = useState(typedNow);
  useEffect(() => {
    const t = setTimeout(() => setTyped(typedNow), 450);
    return () => clearTimeout(t);
  }, [typedNow]);

  // A SEARCH LOOKS EVERYWHERE (29 Dec 2026, a recruiter "could not see" a candidate and added them again): on Needs my action and on
  // Active, typing a name looks in all of this login's candidates, not only that queue. A status tab clicked while searching is kept.
  const [keepTab, setKeepTab] = useState(false);
  useEffect(() => { if (!search) setKeepTab(false); }, [search]);
  const wideSearch = !!search && !keepTab && !onBoard && main === 'pipeline' && (quick === 'my_pending' || (!quick && pipeSub === 'active'));

  const hierTree = useHierarchy();
  const baseParams = useMemo(() => {
    const master = main === 'master';
    const srt = master ? masterSort : sort;
    const p = {
      paged: '1', view: master ? 'master' : 'pipeline', sub: master ? masterSub : wideSearch ? 'all' : pipeSub, sort: srt.key, dir: srt.dir, ...toParams(hier, hierTree.data),
    };
    if (master) p.inactiveDays = String(inactiveDays);
    if (!master && quick && !wideSearch) p.quick = quick;
    if (poolTabs && poolTab === 'mine') p.pool = 'mine'; // NISH: My candidates
    if (search) p.search = search;
    Object.assign(p, xf.params);
    Object.entries(filters).forEach(([k, v]) => {
      if (!v || k === 'search' || TYPED_KEYS.includes(k)) return;
      if (master && PIPELINE_ONLY.includes(k)) return;
      if (!master && MASTER_ONLY.includes(k)) return;
      p[k] = v;
    });
    if (!master) {
      typed.split('\u0001').forEach((v, i) => { if (v) p[TYPED_KEYS[i]] = v; });
    }
    return p;
  }, [main, pipeSub, masterSub, sort, masterSort, hier, hierTree.data, quick, search, filters, typed, inactiveDays, xf.key, poolTabs, poolTab, wideSearch]);
  const baseKey = JSON.stringify(baseParams);
  useEffect(() => { setPage(1); }, [baseKey, pageSize]);

  const listOn = main === 'pipeline' || (main === 'master' && masterSub !== 'duplicates');
  const seq = useRef(0);
  useEffect(() => {
    if (!listOn) return;
    seq.current += 1;
    const mine = seq.current;
    setLoading(true);
    api.get('/candidates', { params: { ...baseParams, page, pageSize } })
      .then((res) => { if (mine === seq.current) { setData(res.data); setLoadError(''); } })
      .catch((err) => { if (mine === seq.current) setLoadError(err.response?.data?.error || 'Could not load the list. Please try again.'); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
  }, [baseKey, page, pageSize, tick, listOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // A response belongs to the view it was asked for — never draw master rows
  // in the pipeline table while the next page is on its way.
  const fresh = data && data.view === (main === 'master' ? 'master' : 'pipeline') ? data : null;
  const rows = (fresh && fresh.rows) || [];
  const counts = (fresh && fresh.counts) || { views: {}, subs: {}, quick: {}, stageOptions: [] };
  const viewCounts = (data && data.counts && data.counts.views) || {};
  const defs = (fresh && fresh.definitions) || {};

  // Filter options with counts, cascading (spec 2026-10-03 §B): the server
  // counts each option over the pipeline with every OTHER filter applied —
  // the same params the list sends, without page / sort.
  const facetParams = useMemo(() => {
    const { sort: _s, dir: _d, ...rest } = baseParams; // eslint-disable-line no-unused-vars
    return rest;
  }, [baseParams]);
  const { facets, loading: facetsLoading } = useFacets('candidates', facetParams, { enabled: main !== 'job-portal' && main !== 'duplicates' && main !== 'sources' && main !== 'tools' && main !== 'contacts' });
  const facetLabel = (key, value) => ((facets[key] || []).find((o) => String(o.value) === String(value)) || {}).label;
  // The Tag filter's options: every tag with how many people carry it (GET /candidates/profile-tags; TeamLink logins only).
  const [tagOptions, setTagOptions] = useState([]);
  useEffect(() => {
    if (!user || (user.role === 'CLIENT' || user.role === 'CANDIDATE')) return undefined;
    let live = true;
    api.get('/candidates/profile-tags').then((r) => { if (live) setTagOptions(r.data.tags || []); }).catch(() => {});
    return () => { live = false; };
  }, [user]);
  // How it works: the count at each step, over everything in your area with
  // the other filters on; a click shows the people at that step.
  // v4: the same request also feeds the KPI tiles, Needs attention and the
  // insights donut (GET /candidates sub=all pageSize=1 → counts).
  const overview = usePipelineOverview(facetParams, { enabled: main === 'pipeline' });
  // The number on the Needs my action tab: this login's own queue, whatever filters are set (scoped by the server to the login).
  const tabOv = usePipelineOverview({}, { enabled: !external });
  const stepOn = stripStepOf(filters.stage);
  // A step click shows the people at that step (All tab); again = everyone.
  function pickStep(id) {
    const s = STRIP_STEPS.find((x) => x.id === id);
    setFilter({ stage: s ? stripFilter(s) : '' });
    if (s) {
      setQuick('');
      if (pipeSub !== 'all') goPipeSub('all');
    }
  }
  const hiwKey = `tl.guide.hiw.candidates.${uid}`;
  const [stripHidden, setStripHidden] = useState(() => { try { return localStorage.getItem(hiwKey) === '1'; } catch { return false; } });
  function hideStrip(on) {
    setStripHidden(on);
    try { if (on) localStorage.setItem(hiwKey, '1'); else localStorage.removeItem(hiwKey); } catch { /* not remembered */ }
  }
  const [attnAll, setAttnAll] = useState(false);
  const reqAttention = useAttentionTop(); // top jobs needing attention, ranked on the server
  const chosenJobs = useJobRows(filters.requirementId ? [filters.requirementId] : []);
  const clientNameFromJobs = useClientNameOfJobs(filters.clientId && !facetLabel('clientId', filters.clientId) ? filters.clientId : '');
  const formJob = useJobRows(form.requirementId ? [form.requirementId] : []);
  const plainStep = (o) => (filters.hiring === 'internal' ? o.label : (STEP_PLAIN[o.key] || o.label));

  // --- ATS layout v3: the filter bar (Department · Date range · Client ·
  // Recruiter / BDE) is a front for the list's own filters, so the list,
  // the board, the cards and the Filters panel stay one set. Options come
  // from the candidates facets (cascading, with counts).
  const pfValue = {
    department: joinDeptValue(hier.department, filters.eduTeam), // Education · Team A / B show inside the Department list (2026-12-04)
    clientId: filters.clientId || '',
    recruiterId: hier.recruiter || '',
    bdeId: filters.bde || '',
    range: dateRange.range,
    from: dateRange.from,
    to: dateRange.to,
    jobType: filters.jobType || '',
    city: filters.city || '', positions: filters.positions || '', exp: filters.exp || '', immediate: filters.immediate || '',
    expYears: filters.expYears || '', expFrom: filters.expFrom || '', expTo: filters.expTo || '',
  };
  function setPageFilters(v) {
    const n0 = v || {};
    const dt = splitDeptValue(n0.department, pfValue.department); // "Education · Team A" -> department=Education + eduTeam=A
    const n = { ...n0, department: dt.department };
    setHier((h) => ({ ...h, department: n.department || '', ...(n.department !== h.department ? { section: '' } : {}), recruiter: n.recruiterId || '' }));
    const d = rangeDates(n.range || '', n.from || '', n.to || '');
    setDateRange({ range: n.range || '', from: n.from || '', to: n.to || '' });
    setFilters((f) => ({
      ...f,
      clientId: n.clientId || '',
      ...(n.clientId !== f.clientId ? { requirementId: '' } : {}),
      bde: n.bdeId || '',
      appliedFrom: d.from || '',
      appliedTo: d.to || '',
      jobType: n.jobType || '',
      city: n.city || '', positions: n.positions || '', exp: n.exp || '', immediate: n.immediate || '',
      expYears: n.expYears || '', expFrom: n.expFrom || '', expTo: n.expTo || '',
      eduTeam: dt.eduTeam,
    }));
  }
  const pfOptions = {
    department: (() => { const d = withCurrent(facets.department, hier.department); return deptOptionsWithTeams(d, { show: d.some((o) => /^education$/i.test(o.value)) || !!filters.eduTeam }); })(),
    clientId: withCurrent(facets.clientId, filters.clientId),
    people: [
      ...withCurrent(facets.recruiter, hier.recruiter, personLabel(hier.recruiter)).map((o) => ({ ...o, value: `rec:${o.value}`, group: 'Recruiters' })),
      ...(tierOf(user) !== 'bde' ? withCurrent(facets.bde, filters.bde, personLabel(filters.bde)).map((o) => ({ ...o, value: `bde:${o.value}`, group: 'Client managers (BDE)' })) : []),
    ],
  };

  // --- ATS layout v3: the cards (GET /candidates/cards) -----------------------
  const cardParams = useMemo(() => {
    const { view: _v, sub: _s, paged: _p, ...rest } = facetParams; // eslint-disable-line no-unused-vars
    return rest;
  }, [facetParams]);
  const cardKey = JSON.stringify(cardParams);
  useEffect(() => {
    if (main === 'job-portal' || main === 'duplicates' || main === 'sources' || main === 'tools' || main === 'contacts' || ['CLIENT', 'CANDIDATE'].includes(user?.role)) return undefined;
    let live = true;
    // The fast counts first; "available for matching" needs the people rows (the slow build) and
    // is asked for on its own, so nothing else waits for it.
    api.get('/candidates/cards', { params: cardParams })
      .then((r) => { if (live) setCards((old) => ({ ...r.data, ...(old && old.available != null ? { available: old.available } : {}) })); })
      .catch(() => { if (live) setCards(null); });
    api.get('/candidates/cards', { params: { ...cardParams, only: 'available' } })
      .then((r) => { if (live) setCards((old) => ({ ...(old || {}), available: r.data.available })); })
      .catch(() => {});
    return () => { live = false; };
  }, [cardKey, tick, main]); // eslint-disable-line react-hooks/exhaustive-deps
  // Card → its list (drill-down).
  function openCard(which) {
    const reset = {
      stage: '', status: '', contactAge: '', available: '', followUp: '', contact: '',
    };
    setQuick('');
    if (which === 'available') {
      setFilters((f) => ({ ...f, ...reset, available: '1' }));
      setMain('master'); setMasterSub('all'); writeUrl('master', 'all');
      return;
    }
    const patch = which === 'unverified' ? { stage: SOURCED_STAGES }
      : which === 'nf7' ? { contactAge: '7' } : which === 'nf30' ? { contactAge: '30' } : {};
    const sub = which === 'total' ? 'all' : 'active';
    setFilters((f) => ({ ...f, ...reset, ...patch }));
    setMain('pipeline'); setPipeSub(sub); writeUrl('pipeline', sub);
    if (onBoard && which !== 'total') setLayout('list');
  }
  const cardOn = filters.available === '1' ? 'available' : filters.contactAge === '30' ? 'nf30' : filters.contactAge === '7' ? 'nf7'
    : filters.stage === SOURCED_STAGES ? 'unverified' : '';

  // Who gets which filter. Client options carry the client NAME only, so
  // every login may filter by client (user decision 2026-10-03).
  const levels = (hierTree.data && hierTree.data.viewer && hierTree.data.viewer.levels) || {};
  const show = {
    source: true, // every TeamLink login sees where a person came from (incl. client managers and their leads)
    bde: tier !== 'recruiter' && tier !== 'bde',
    tl: !!levels.tl,
    recruiter: !!levels.recruiter,
  };

  // --- Selection -----------------------------------------------------------
  const itemOf = (r) => ({
    id: r.candidateId, rowId: r.id, latestApplicationId: r.id, name: r.name, phone: r.phone || null,
    requirementTitle: r.requirementTitle, clientName: r.clientName, stageLabel: r.stageDetailLabel || r.currentStageLabel,
  });
  // Who a row's one-click contact buttons are for (Call / WhatsApp / Email / Message).
  const personOfRow = (r) => ({
    id: r.candidateId, name: r.name, applicationId: r.id, job: r.requirementTitle || '',
    phone: 'phone' in r ? (r.phone || '') : undefined, email: 'email' in r ? (r.email || '') : undefined,
  });
  function toggleRow(r) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(r.id)) next.delete(r.id); else next.set(r.id, itemOf(r));
      return next;
    });
  }
  const pageAllOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  function togglePage(on) {
    setSelected((prev) => {
      const next = new Map(prev);
      rows.forEach((r) => (on ? next.set(r.id, itemOf(r)) : next.delete(r.id)));
      return next;
    });
  }
  async function selectAllMatching() {
    setSelectNote('');
    try {
      const res = await api.get('/candidates', { params: { ...baseParams, idsOnly: '1' } });
      setSelected(new Map(res.data.items.map((x) => [x.rowId || x.latestApplicationId || x.id, x])));
      if (res.data.capped) setSelectNote(`Only the first ${res.data.items.length.toLocaleString()} of ${res.data.total.toLocaleString()} can be selected at once — narrow the filters.`);
    } catch (err) {
      setSelectNote(err.response?.data?.error || 'Could not select every match.');
    }
  }
  const clearSelection = () => { setSelected(new Map()); setSelectNote(''); };
  // Progress board: tick a card, "Select all in this step", "Select all N on the board" (the server lists the ids).
  const [boardTotal, setBoardTotal] = useState(0);
  async function selectBoard(col) {
    setSelectNote('');
    try {
      const res = await api.get('/candidates/board', { params: { ...facetParams, idsOnly: '1', ...(col ? { column: col.key } : {}) } });
      setSelected((prev) => { const next = new Map(prev); res.data.items.forEach((x) => next.set(x.rowId, x)); return next; });
      if (res.data.capped) setSelectNote(`Only the first ${res.data.items.length.toLocaleString()} of ${res.data.total.toLocaleString()} can be selected at once — narrow the filters.`);
    } catch (err) {
      setSelectNote(err.response?.data?.error || 'Could not select them.');
    }
  }
  const boardCardItem = (card) => ({
    id: card.candidateId, rowId: card.id, latestApplicationId: card.id, name: card.name, phone: card.phone || null,
    requirementTitle: card.requirementTitle, clientName: card.clientName, stageLabel: card.stageLabel,
  });
  const selectedItems = [...selected.values()];
  // BULK AI CALLS RIGHT HERE (founder 2026-11-03: "naaku ee page lo ney vundali. bulk lo kuda send cheyyadaniki"): the ticked
  // applications go to the same AI call window as the AI Calling tab (purpose, preview, "Call N candidates with AI (phone)").
  const selectedAppIds = [...new Set(selectedItems.map((i) => i && (i.latestApplicationId || i.rowId || i.applicationId)).filter(Boolean))];
  const [aiCallIds, setAiCallIds] = useState(null);
  const [aiCallOn, setAiCallOn] = useState(false);
  useEffect(() => { api.get('/ai-calling/status').then(() => setAiCallOn(true)).catch(() => setAiCallOn(false)); }, []);
  const selectedCandidateIds = [...new Set(selectedItems.map((x) => x.id))];

  // What this login may do in bulk — hidden, not disabled.
  const may = {
    assign: can(user, 'ats', 'recruiterbde', 'Team View', 'assign'),
    stage: workflowStages(user).some((s) => !['HOLD', 'REJECTED'].includes(s)),
    // TL check in bulk: a department team lead's own check (the one-by-one Verify & send to BDE), not the BDE TL
    tlCheck: ['tl', 'all'].includes(viewerStageRole(user)) && !(user && user.workflow && user.workflow.bdeTl) && canMoveToStage(user, 'WITH_BDE'),
    interview: canMoveToStage(user, 'INTERVIEW_SCHEDULED') && can(user, 'ats', 'interviews', 'Schedule Interview', 'create'),
    hold: canMoveToStage(user, 'HOLD'),
    reject: canMoveToStage(user, 'REJECTED'),
    addToJob: can(user, 'ats', 'candidates', 'Applications', 'create'),
    schedMsg: ['SUPER_ADMIN', 'ADMIN'].includes(user?.role) || ['SUPER_ADMIN', 'ADMIN', 'TL', 'STL', 'RECRUITER', 'MANAGER'].includes(user?.atsRole),
  };
  async function exportSelected() {
    setBulkMsg(null);
    try {
      const out = await runAtsExport('candidates', {
        view: `pipeline-${pipeSub}`, params: { ...baseParams, all: '1' }, ids: [...selected.keys()], scope: 'view',
      }, 'xlsx');
      setBulkMsg({ ok: true, text: out.text });
    } catch (err) {
      setBulkMsg({ ok: false, text: 'The export could not be made. Try again, or use Export at the top.' });
    }
  }

  // --- One-click row actions ---------------------------------------------------
  const openRow = (r) => setDrawer({ candidateId: r.candidateId || r.id, applicationId: r.candidateId ? r.id : null });
  async function rowAct(c, a) {
    if (!c.latestApplicationId) return;
    if (a.kind === 'return') { setReturnFor(c); return; }
    if (a.kind === 'schedule') { setBookFor(bookPreset(c)); return; }
    if (a.kind === 'ivedit') { setIvEditFor({ id: c.latestApplicationId, name: c.name, dateOnly: !!a.dateOnly }); return; } // reschedule / edit interview (2026-12-02)
    // e2e gaps 2 / 10: the offer is prepared on the profile; Offers screen link.
    // internal hiring: the offer, its answer and the joining open in place on the row (components/interviews/WalkinResult.jsx), not on another page
    if (c.internal && walkinRouted(a) && openWalkinStep(c)) return;
    if (a.kind === 'link') { navigate(a.href); return; }
    if (a.kind === 'prepare_offer') { openRow(c); return; }
    // ATS layout v3: Verify · TL check · BDE Review · Client response · Joined.
    if (a.kind === 'popup') {
      setStepPopup({
        kind: a.popup === 'reject_client' ? 'reject' : a.popup,
        presetBy: a.popup === 'reject_client' ? 'Client' : '',
        app: {
          id: c.latestApplicationId,
          candidateId: c.candidateId,
          name: c.name,
          stage: c.currentStage,
          internal: !!c.internal,
          facts: {
            skills: c.skills, experienceYears: c.experienceYears, noticePeriod: c.noticePeriod, currentSalary: c.currentSalary, expectedSalary: c.expectedSalary,
          },
          salaryFit: c.salaryFit || null,
        },
      });
      return;
    }
    setRowBusy(c.id);
    setRowFlash(null);
    try {
      // Same client again (rejections): the server warns, we ask, then resend.
      const sent = await sendWithSameClientCheck((more) => api.patch(`/applications/${c.latestApplicationId}/stage`, { stage: a.to, ...more }, { ownHire: !!c.internal }));
      if (!sent) return;
      setRowFlash({ ok: true, text: `${c.name} — moved to ${STAGE_LABELS[a.to] || a.to}.` });
      reload();
      if (a.id === 'review') openRow(c);
    } catch (err) {
      setRowFlash({ ok: false, text: `${c.name}: ${err.response?.data?.error || 'that move was refused.'}` });
    } finally {
      setRowBusy('');
    }
  }
  function rowMenuFor(c) {
    const live = ['Active', 'Hold'].includes(c.pipelineStatus) && !!c.latestApplicationId;
    const primary = nextActionsFor(user, c.currentStage, { stage: c.currentStage, requirement: { internal: !!c.internal } });
    const one = () => [itemOf(c)];
    return [
      ['open', 'Open Candidate 360', () => openRow(c)],
      ['page', 'Open full profile', () => navigate(`/candidates/${c.candidateId}`)],
      live && may.stage && ['move', 'Move Stage…', () => setRowKind({ kind: 'stage', items: one() })],
      live && may.interview && ['bde_review', 'client_review', 'interview'].includes(c.stageGroup)
        && !primary.some((a) => a.kind === 'schedule') && ['schedule', 'Schedule Interview', () => setBookFor(bookPreset(c))],
      live && may.assign && ['assign', 'Assign Recruiter', () => setRowKind({ kind: 'assign', items: one() })],
      live && c.pipelineStatus === 'Active' && may.hold && ['hold', 'Put on Hold', () => setRowKind({ kind: 'hold', items: one() })],
      c.latestApplicationId && c.pipelineStatus !== 'Rejected' && may.reject && ['reject', 'Reject', () => setRowKind({ kind: 'reject', items: one() })],
    ].filter(Boolean);
  }
  const rowCtx = {
    user, onAct: rowAct, menuFor: rowMenuFor, busyId: rowBusy, rejectedTab: main === 'pipeline' && ['rejected', 'available'].includes(pipeSub), reload,
    onAddSalary: (r) => setSalaryFor({ candidateId: r.candidateId || r.id, name: r.name }),
  };

  function sortBy(key) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  }
  function clearAll() {
    xf.clear();
    setFilters(EMPTY_FILTERS);
    setHier(EMPTY_HIERARCHY);
    setQuick('');
    setDateRange({ range: '', from: '', to: '' });
  }
  function pickQuick(id) {
    // A queue is about live work wherever it sits: its count is over every
    // sub-tab, so picking one shows All.
    if (quick === id) { setQuick(''); if (id === 'my_pending') writeUrl('pipeline', pipeSub); return; }
    setQuick(id);
    if (pipeSub !== 'all') setPipeSub('all');
    if (id === 'my_pending') rememberTab('candidates', user && user.id, 'todo');
    writeUrl('pipeline', 'all', id === 'my_pending' ? id : '');
  }
  function pickStatus(v) {
    setFilter({ status: v });
    if (v === 'Rejected' && pipeSub !== 'all') goPipeSub('all');
    else if (v === 'Hold' && !['all', 'hold'].includes(pipeSub)) goPipeSub('hold');
    else if (v === 'Joined' && !['all', 'joined'].includes(pipeSub)) goPipeSub('joined');
    else if (v === 'Active' && ['hold', 'joined'].includes(pipeSub)) goPipeSub('active');
  }
  // Filters (n): what is set inside the Filters panel.
  const filterCount = main === 'master'
    ? [hier.department, hier.section, filters.location, filters.source, filters.appliedFrom || filters.appliedTo, filters.cameFrom || filters.cameTo || filters.cameKind, filters.joinedFrom || filters.joinedTo].filter(Boolean).length
    : [hier.department, hier.section, hier.tl, hier.recruiter, filters.clientId, filters.requirementId, filters.bde,
      filters.stage, filters.status, filters.followUp, filters.location, filters.source, filters.skills,
      filters.minExp || filters.maxExp, filters.notice, filters.maxSalary, filters.minMatch,
      filters.appliedFrom || filters.appliedTo, filters.cameFrom || filters.cameTo || filters.cameKind, filters.joinedFrom || filters.joinedTo,
      filters.qualificationId, filters.specialisationId, filters.owner, filters.contact, filters.rejectedBefore, filters.rejSide, filters.rejReason].filter(Boolean).length;

  // Saved Views: the view, sub-tab, queue, filters and hierarchy picks.
  const savedState = useMemo(() => ({
    view: main, sub: main === 'master' ? masterSub : pipeSub, quick, filters, hier, xf: xf.values,
  }), [main, masterSub, pipeSub, quick, filters, hier, xf.values]);
  function applySaved(s) {
    // Views saved before the three-view structure: view = any | pipeline |
    // hold | selected | joined | master | rejected.
    const legacyRejected = s.view === 'rejected';
    let m = 'pipeline';
    let sub = s.sub || 'active';
    if (s.view === 'master') { m = 'master'; sub = MASTER_SUBS.some((x) => x.id === s.sub) ? s.sub : 'all'; } else if (s.view === 'job-portal') m = portalTab ? 'job-portal' : 'pipeline';
    else if (LEGACY_SUB[s.view]) sub = LEGACY_SUB[s.view];
    else if (legacyRejected) sub = 'all';
    else if (s.view === 'pipeline' && !s.sub) sub = 'active';
    setMain(m);
    if (m === 'pipeline') setPipeSub(sub);
    if (m === 'master') setMasterSub(sub);
    setQuick(s.quick || '');
    setFilters({ ...EMPTY_FILTERS, ...(s.filters || {}), ...(legacyRejected ? { status: 'Rejected' } : {}) });
    setHier({ ...EMPTY_HIERARCHY, ...(s.hier || {}) });
    xf.replace(s.xf || {});
    writeUrl(m, sub);
  }

  // Active filter chips.
  const stageChipLabel = (() => {
    const st = filters.stage;
    if (!st) return '';
    if (st.startsWith('st:')) {
      const strip = STRIP_STEPS.find((x) => x.id === stripStepOf(st));
      if (strip) return strip.label;
      const step = PIPELINE_STEPS.find((x) => x.id === stepOfStageFilter(st));
      if (step) return step.label;
      const keys = st.slice(3).split(',');
      return keys.map((k) => STEP_PLAIN[k] || ((counts.stageOptions || []).find((o) => o.key === k) || {}).label || k.replace(/_/g, ' ')).join(', ');
    }
    if (st.startsWith('group:')) return (STAGE_GROUPS.find((g) => g.id === st.slice(6)) || {}).label || st.slice(6);
    return st.slice(6).split(',').map((s) => STAGE_LABELS[s] || s).join(', ');
  })();
  const chips = [
    ...hierarchyChips(hier, hierTree.data, setHier).map((ch) => (ch.value ? ch : {
      ...ch, value: String(hier[ch.key] || '').startsWith('name:') ? hier[ch.key].slice(5) : 'selected person',
    })),
    { key: 'search', label: 'Search', value: filters.search, onRemove: () => setFilter({ search: '' }) },
    { key: 'new', label: 'Show', value: filters.new === '1' ? 'New (added in the last 7 days)' : '', onRemove: () => setFilter({ new: '' }) },
    { key: 'hiring', label: 'Hiring', value: filters.hiring === 'internal' ? 'Internal' : filters.hiring === 'client' ? 'Client' : '', onRemove: () => setFilter({ hiring: '' }) },
    { key: 'eduTeam', label: 'Education', value: filters.eduTeam ? String(filters.eduTeam).split(',').filter(Boolean).map((t) => `Team ${t}`).join(' + ') : '', onRemove: () => setFilter({ eduTeam: '' }) },
    { key: 'quick', label: 'Show', value: main === 'pipeline' && quick && tabId !== 'todo' ? (QUICK.find((x) => x[0] === quick) || [])[1] : '', onRemove: () => setQuick('') },
    { key: 'bde', label: 'Client manager', value: filters.bde ? (filters.bde.startsWith('name:') ? filters.bde.slice(5) : 'selected') : '', onRemove: () => setFilter({ bde: '' }) },
    { key: 'client', label: 'Client', value: filters.clientId ? (facetLabel('clientId', filters.clientId) || clientNameFromJobs || 'selected') : '', onRemove: () => setFilter({ clientId: '', requirementId: '' }) },
    { key: 'req', label: 'Requirement', value: filters.requirementId ? ((chosenJobs.get(filters.requirementId) || {}).title || facetLabel('requirementId', filters.requirementId) || 'selected') : '', onRemove: () => setFilter({ requirementId: '' }) },
    { key: 'stage', label: 'Step', value: main === 'pipeline' ? stageChipLabel : '', onRemove: () => setFilter({ stage: '' }) },
    { key: 'status', label: 'Status', value: main === 'pipeline' ? filters.status : '', onRemove: () => setFilter({ status: '' }) },
    { key: 'location', label: 'Location', value: filters.location, onRemove: () => setFilter({ location: '' }) },
    // the shared bar's more filters (founder 2026-12-09)
    { key: 'city', label: 'Location (lives or job)', value: csvList(filters.city).join(', '), onRemove: () => setFilter({ city: '' }) },
    { key: 'positions', label: 'Positions', value: csvList(filters.positions).join(', '), onRemove: () => setFilter({ positions: '' }) },
    { key: 'exp', label: 'Experience', value: filters.exp === 'fresher' ? 'Freshers' : filters.exp === 'experienced' ? 'Experienced' : '', onRemove: () => setFilter({ exp: '' }) },
    { key: 'immediate', label: 'Joining', value: filters.immediate ? 'Immediate joiners' : '', onRemove: () => setFilter({ immediate: '' }) },
    { key: 'expYears', label: 'Years of experience', value: csvList(filters.expYears).map((k) => (k === 'none' ? 'Not recorded' : `${k} yrs`)).join(', '), onRemove: () => setFilter({ expYears: '' }) },
    { key: 'expFromTo', label: 'Experience', value: yearsRangeText(filters.expFrom, filters.expTo), onRemove: () => setFilter({ expFrom: '', expTo: '' }) },
    { key: 'source', label: 'Source', value: csvList(filters.source).map(sourceLabel).join(', '), onRemove: () => setFilter({ source: '' }) },
    { key: 'came', label: 'Came on', value: filters.cameFrom || filters.cameTo ? `${filters.cameFrom || '…'} to ${filters.cameTo || '…'}` : (filters.cameKind === 'imported' ? 'Only an import date' : filters.cameKind ? 'Real arrival date' : ''), onRemove: () => setFilter({ cameFrom: '', cameTo: '', cameKind: '' }) },
    { key: 'joined', label: 'Joined between', value: filters.joinedFrom || filters.joinedTo ? `${filters.joinedFrom || '…'} to ${filters.joinedTo || '…'}` : '', onRemove: () => setFilter({ joinedFrom: '', joinedTo: '' }) },
    { key: 'followUp', label: 'Follow-up', value: main === 'pipeline' ? String(filters.followUp || '').replace(/Overdue/g, 'Late').replace(/Due Today/g, 'Due today') : '', onRemove: () => setFilter({ followUp: '' }) },
    { key: 'from', label: 'Applied from', value: filters.appliedFrom, onRemove: () => setFilter({ appliedFrom: '' }) },
    { key: 'to', label: 'Applied to', value: filters.appliedTo, onRemove: () => setFilter({ appliedTo: '' }) },
    { key: 'skills', label: 'Skills', value: main === 'pipeline' ? filters.skills : '', onRemove: () => setFilter({ skills: '' }) },
    {
      key: 'exp',
      label: 'Experience',
      value: main === 'pipeline' && (filters.minExp || filters.maxExp)
        ? (filters.minExp && filters.maxExp ? `${filters.minExp}–${filters.maxExp} yrs` : filters.minExp ? `≥ ${filters.minExp} yrs` : `≤ ${filters.maxExp} yrs`)
        : '',
      onRemove: () => setFilter({ minExp: '', maxExp: '' }),
    },
    { key: 'notice', label: 'Notice period', value: main === 'pipeline' ? filters.notice : '', onRemove: () => setFilter({ notice: '' }) },
    { key: 'salary', label: 'Expected salary', value: main === 'pipeline' && filters.maxSalary ? `≤ ₹${filters.maxSalary}L` : '', onRemove: () => setFilter({ maxSalary: '' }) },
    { key: 'match', label: 'Fit', value: main === 'pipeline' && filters.minMatch ? `≥ ${filters.minMatch}%` : '', onRemove: () => setFilter({ minMatch: '' }) },
    { key: 'sfit', label: 'Salary fit', value: main === 'pipeline' && filters.salaryFit ? (facetLabel('salaryFit', filters.salaryFit) || filters.salaryFit) : '', onRemove: () => setFilter({ salaryFit: '' }) },
    { key: 'smiss', label: 'Salary', value: main === 'master' && filters.salaryMissing === '1' ? 'Missing' : '', onRemove: () => setFilter({ salaryMissing: '' }) },
    { key: 'qual', label: 'Qualification', value: filters.qualificationId ? (facetLabel('qualificationId', filters.qualificationId) || 'selected') : '', onRemove: () => setFilter({ qualificationId: '' }) },
    { key: 'spec', label: 'Specialization', value: filters.specialisationId ? (facetLabel('specialisationId', filters.specialisationId) || 'selected') : '', onRemove: () => setFilter({ specialisationId: '' }) },
    { key: 'tag', label: 'Tag', value: filters.tag || '', onRemove: () => setFilter({ tag: '' }) },
    { key: 'owner', label: 'Owner', value: main === 'pipeline' && filters.owner ? (facetLabel('owner', filters.owner) || 'selected') : '', onRemove: () => setFilter({ owner: '' }) },
    { key: 'contact', label: 'Last contact', value: main === 'pipeline' && filters.contact ? (facetLabel('contact', filters.contact) || filters.contact) : '', onRemove: () => setFilter({ contact: '' }) },
    { key: 'rej', label: 'Rejected before', value: main === 'pipeline' && filters.rejectedBefore ? ((REJECTED_BEFORE.find((x) => x[0] === filters.rejectedBefore) || [])[1] || '') : '', onRemove: () => setFilter({ rejectedBefore: '' }) },
    { key: 'rjside', label: 'Rejected by', value: main === 'pipeline' && filters.rejSide ? (facetLabel('rejSide', filters.rejSide) || filters.rejSide) : '', onRemove: () => setFilter({ rejSide: '' }) },
    { key: 'rjreason', label: 'Reason', value: main === 'pipeline' && filters.rejReason ? filters.rejReason : '', onRemove: () => setFilter({ rejReason: '' }) },
    { key: 'cage', label: 'Not followed up', value: main === 'pipeline' && filters.contactAge ? `${filters.contactAge}+ days` : '', onRemove: () => setFilter({ contactAge: '' }) },
    { key: 'avail', label: 'Show', value: main === 'master' && filters.available === '1' ? 'Available for matching' : '', onRemove: () => setFilter({ available: '' }) },
  ];

  // Duplicate check on the Add Candidate form.
  const dupSeq = useRef(0);
  async function checkDuplicate() {
    const name = `${form.firstName} ${form.lastName}`.trim();
    if (!form.email && !form.phone && name.split(/\s+/).length < 2) { setDupe(null); return; }
    dupSeq.current += 1;
    const mine = dupSeq.current;
    try {
      const res = await api.get('/candidates/check-duplicate', { params: { email: form.email, phone: form.phone, name } });
      if (mine !== dupSeq.current) return;
      setDupe(res.data.matches.length || res.data.possible.length ? { matches: res.data.matches, possible: res.data.possible } : null);
    } catch { /* the save re-checks on the server */ }
  }

  // resume_: the chosen resume FILE (not just its name) — uploaded to the new
  // candidate right after the save (routes/candidateResumes.js).
  const resumeFileRef = useRef(null);
  // docfill_: the two-choice entry. "Upload the resume" reads it with the
  // SAME parser as the Resume tab (nothing invented), fills the form, marks the
  // fields, and the file itself is uploaded as the ORIGINAL on save (above).
  const fill = useFillFromFile('candidate');
  const ff = (name) => fill.cls(name);
  const ft = (name) => fill.tag(name);
  async function createCandidate(e, { override = false } = {}) {
    if (e) e.preventDefault();
    setError('');
    // Current + expected salary are REQUIRED (same words as the server). Odd values only warn, below the boxes.
    const sal = salaryCheck(form);
    if (!sal.ok) {
      setSalaryErr(sal.errors);
      setError(sal.message);
      setTimeout(() => { const el = document.getElementById(sal.errors.currentSalary ? 'sf-currentSalary' : 'sf-expectedSalary'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus(); } }, 30);
      return undefined;
    }
    setSalaryErr({});
    const body = {
      ...form,
      name: `${form.firstName} ${form.lastName}`.trim(),
      preferredLocation: form.preferredLocation || form.location,
      firstSource: form.firstSource || form.source,
      ...(override ? { overrideDuplicate: true, overrideReason: 'Create New Profile clicked on the duplicate warning' } : {}),
    };
    let created = null;
    try {
      created = (await api.post('/candidates', body)).data;
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.duplicate) {
        setDupe({ matches: err.response.data.matches || [], possible: err.response.data.possible || [] });
        setTimeout(() => {
          const el = document.querySelector('.cdup-exists');
          if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
        return undefined;
      }
      if (err.response?.data?.errors) setSalaryErr(err.response.data.errors);
      return setError(err.response?.data?.error || 'Could not save this candidate');
    }
    let uploadError = '';
    if (created && created.id && resumeFileRef.current) {
      const fd = new FormData();
      fd.append('file', resumeFileRef.current);
      try { await api.post(`/candidate-resumes/${created.id}/upload`, fd); } catch (err) {
        uploadError = `Candidate saved, but the resume file was not stored: ${err.response?.data?.error || 'upload failed'}`;
      }
    }
    closeForm();
    // A search or filter left on would hide the person just added: clear them, so the new person is seen at the top at once.
    setSearch('');
    setFilters((f) => ({ ...f, search: '', new: '' }));
    setRowFlash({ ok: true, text: `${created && created.name ? created.name : 'The candidate'} was added${created && created.application ? '' : ' (not on a requirement yet). You will find them at the top.'}` });
    reload();
    // eslint-disable-next-line no-alert
    if (uploadError) window.alert(uploadError);
    return undefined;
  }

  function closeForm() {
    resumeFileRef.current = null;
    fill.reset();
    setForm(EMPTY);
    setSalaryErr({});
    setDupe(null);
    setShowForm(false);
  }

  function createNewProfile() {
    // eslint-disable-next-line no-alert
    if (!window.confirm('Create a SECOND profile even though this phone or email is already on file? This is recorded in the audit trail.')) return;
    const f = document.getElementById('addCandidateForm');
    if (f && !f.reportValidity()) return;
    createCandidate(null, { override: true });
  }

  // Available is shown with the Rejected columns (whose decision, reason, other matching jobs)
  const rejectedTab = main === 'pipeline' && ['rejected', 'available'].includes(pipeSub) && quick !== 'client_feedback';
  // The Joined list always shows the Joining date (user, 2026-10-17: "when did they join").
  const joinedTab = main === 'pipeline' && pipeSub === 'joined' && quick !== 'client_feedback';
  const visibleCols = rejectedTab ? REJECTED_COLUMNS.map((c) => (c.id === 'rjby' && pipeSub === 'available' ? { ...c, label: 'Closed by' } : c)) : quick === 'client_feedback'
    ? FEEDBACK_COLUMNS.map((id) => ({ id, label: { candidate: 'Candidate', client: 'Client', requirement: 'Requirement', ivdate: 'Interview date', waiting: 'Days waiting', next: 'Next step' }[id], locked: id === 'candidate' }))
    : (() => {
      let vc = COLUMNS.filter((c) => c.locked || cols.includes(c.id) || (joinedTab && c.id === 'joining'));
      if (joinedTab) { vc = vc.filter((c) => c.id !== 'joining'); const i = vc.findIndex((c) => c.id === 'stage'); vc.splice(i >= 0 ? i + 1 : vc.length, 0, COLUMNS.find((c) => c.id === 'joining')); }
      return vc;
    })();
  const masterView = main === 'master';
  const mshow = {};
  MASTER_COLUMNS.forEach((c) => { mshow[c.id] = c.locked || mcols.includes(c.id); });
  const isSimple = simple && main === 'pipeline' && !rejectedTab && quick !== 'client_feedback';
  const shownCols = isSimple
    // at most 7: on the Joined list the Joining date takes the Source column's place (Source is in the Full view)
    ? [...(joinedTab ? [] : ['source']), 'phone', 'experience', 'salary', 'stage', ...(joinedTab ? ['joining'] : []), 'next'].reduce((acc, id) => (acc.push(SIMPLE_COL[id] || COLUMNS.find((c) => c.id === id)), acc), [COLUMNS[0]])
    : visibleCols;
  // The Job cell carries the client name when the Client column is off.
  const cellCtx = {
    ...rowCtx,
    showClient: isSimple || !cols.includes('client'),
    showJob: isSimple || !cols.includes('requirement'),
    contactInStatus: isSimple || !cols.includes('lastContact'),
    simple: isSimple,
    joinedTab,
  };
  const viewNoun = masterView ? 'candidate' : 'application';

  // --- v4 (reference layout): tiles, attention, quick actions, insights ----
  const ov = overview;
  // ONE definition of every count (backend utils/pipelineTally.js): the tiles, the strip, the funnel and the
  // list totals all read the server's tally, so they cannot disagree.
  const tl = ov && ov.tally;
  const subN = (k) => {
    if (!ov) return null;
    // Active = before Selected, as on the status tabs (founder 2026-12-07: the card said 4,500 = Active 4,022 + Selected 478)
    const selN = tl ? (((tl.steps || []).find((x) => x.id === 'offer') || {}).count || 0) : 0;
    const t = tl && ({ all: tl.applications, active: tl.active - selN, joined: tl.joined, hold: tl.hold, rejected: tl.rejected, available: tl.available, selected: selN })[k];
    return Number(t ?? ov.subs[k] ?? 0);
  };
  const nIn = (n) => Number(n || 0).toLocaleString('en-IN');
  // Filters that narrow the tally: everything but the step / tab / queue the person clicked.
  const tallyFilters = Math.max(0, filterCount - (filters.stage ? 1 : 0)) + (filters.search ? 1 : 0);
  const qN = (k) => (ov ? Number(ov.quick[k] ?? 0) : null);
  const plainList = !quick && !filters.stage && !cardOn;
  // A tile is a drill-down: it drops the step / card picks that would hide its own rows.
  const goTile = (s) => {
    if (filters.stage || filters.contactAge || filters.available) setFilter({ stage: '', contactAge: '', available: '' });
    goPipeSub(s);
  };
  const kpiTiles = [
    {
      key: 'total', icon: 'users', tone: 'blue', label: 'Applications', value: subN('all'),
      sub: cards && cards.people != null ? `${Number(cards.people).toLocaleString('en-IN')} people` : 'All, any status',
      onClick: () => openCard('total'), active: pipeSub === 'all' && plainList, title: 'Every application in your area (with the filters on)',
    },
    {
      key: 'active', icon: 'trend', tone: 'green', label: 'Active', value: subN('active'), sub: 'In the pipeline',
      onClick: () => goTile('active'), active: pipeSub === 'active' && plainList,
    },
    {
      key: 'joined', icon: 'briefcase', tone: 'teal', label: 'Joined', value: subN('joined'),
      sub: ov ? `Selected: ${Number(ov.subs.selected ?? 0).toLocaleString('en-IN')}` : undefined,
      onClick: () => goTile('joined'), active: pipeSub === 'joined' && plainList,
    },
    {
      key: 'today_interviews', icon: 'calendar', tone: 'violet', label: 'Interviews today', value: qN('today_interviews'), sub: 'Booked today',
      onClick: () => pickQuick('today_interviews'), active: quick === 'today_interviews', title: defs.today_interviews,
    },
    {
      key: 'client_feedback', icon: 'chat', tone: 'pink', label: 'Interview done, no feedback', value: qN('client_feedback'), sub: 'Nobody has recorded it yet',
      onClick: () => pickQuick('client_feedback'), active: quick === 'client_feedback', title: defs.client_feedback,
    },
    {
      key: 'rejected', icon: 'x', tone: 'red', label: 'Rejected', value: subN('rejected'), sub: 'Never deleted',
      onClick: () => goTile('rejected'), active: pipeSub === 'rejected' && plainList,
    },
    {
      key: 'hold', icon: 'pause', tone: 'amber', label: 'On hold', value: subN('hold'), sub: 'Paused',
      onClick: () => goTile('hold'), active: pipeSub === 'hold' && plainList,
    },
  ];
  const quickBtn = (id, label = 'Open') => ({ label: quick === id ? 'Showing' : label, onClick: () => pickQuick(id) });
  const attnItems = [
    { key: 'overdue', count: qN('overdue'), label: 'Late', sub: 'Past the due date', tone: 'red', action: quickBtn('overdue') },
    { key: 'due_today', count: qN('due_today'), label: 'Due today', sub: 'Next step due today', tone: 'amber', action: quickBtn('due_today') },
    { key: 'my_pending', count: qN('my_pending'), label: 'Needs my action', sub: 'Your move now', tone: 'blue', action: quickBtn('my_pending') },
    cards && cards.notFollowed7 != null && {
      key: 'nf7', count: cards.notFollowed7, label: 'No follow-up 7+ days', sub: 'Not contacted for a week', tone: 'violet', action: { label: cardOn === 'nf7' ? 'Showing' : 'Chase', onClick: () => openCard('nf7') },
    },
    ...(attnAll ? [
      { key: 'new', count: qN('new'), label: 'New, not checked yet', sub: 'Nobody has acted since it arrived', tone: 'teal', action: quickBtn('new') },
      { key: 'client_feedback', count: qN('client_feedback'), label: 'Interview done, no feedback', sub: 'Nobody has recorded the feedback yet', tone: 'pink', action: quickBtn('client_feedback', 'Chase') },
      cards && cards.notFollowed30 != null && {
        key: 'nf30', count: cards.notFollowed30, label: 'No follow-up 30+ days', sub: 'Not contacted for a month', tone: 'red', action: { label: cardOn === 'nf30' ? 'Showing' : 'Chase', onClick: () => openCard('nf30') },
      },
      cards && cards.unverified != null && {
        key: 'unverified', count: cards.unverified, label: 'Unverified', sub: 'New people nobody has checked', tone: 'slate', action: { label: cardOn === 'unverified' ? 'Showing' : 'Open', onClick: () => openCard('unverified') },
      },
    ] : []),
  ].filter(Boolean);
  function openBoard() {
    pickLayout('board'); clearSelection();
    if (!['all', 'active'].includes(pipeSub)) { setPipeSub('active'); writeUrl('pipeline', 'active'); }
  }
  const quickItems = [
    can(user, 'ats', 'candidates', 'Add Candidate', 'create') && {
      key: 'add', icon: 'plus', label: 'Add candidate', sub: 'Type it in, or upload a CV', onClick: () => { setError(''); setDupe(null); setShowForm(true); },
    },
    boardAllowed && {
      key: 'board', icon: onBoard ? 'list' : 'chart', label: onBoard ? 'Show as list' : 'Progress board', sub: onBoard ? 'One row per application' : 'People by step, in columns', onClick: () => (onBoard ? pickLayout('list') : openBoard()),
    },
    portalTab && {
      key: 'portal', icon: 'send', label: 'New from job portal', sub: Number(viewCounts.jobPortal) > 0 ? `${Number(viewCounts.jobPortal).toLocaleString('en-IN')} waiting to be checked` : 'Check, then send to a requirement', onClick: () => goMain('job-portal'),
    },
    {
      key: 'people', icon: 'team', label: 'People', sub: 'One row per person', onClick: () => goMain('master'),
    },
    can(user, 'ats', 'requirements', 'Requirement List', 'view') && {
      key: 'jobs', icon: 'briefcase', label: 'View requirements', sub: 'Requirements', to: '/requirements',
    },
    can(user, 'ats', 'interviews', 'Calendar View', 'view') && {
      key: 'cal', icon: 'calendar', label: 'Interview calendar', sub: 'Who is interviewed when', to: '/ats/calendar',
    },
  ].filter(Boolean);
  const stageOn = (v) => !!filters.stage && filters.stage.slice(3).split(',').sort().join(',') === v.slice(3).split(',').sort().join(',');
  const pickStageFilter = (v) => {
    if (stageOn(v)) { setFilter({ stage: '' }); return; }
    setFilter({ stage: v }); setQuick('');
    if (pipeSub !== 'all') goPipeSub('all');
  };
  const st = (ov && ov.steps) || {};
  const DONUT = [
    { key: 'checking', label: 'In checking', value: (st.recruiter || 0) + (st.lead || 0), filter: 'st:recruiter_review,tl_review,bde_review' },
    { key: 'client', label: 'With the client', value: (st.sent || 0) + (st.short || 0), filter: 'st:client_submitted,client_shortlisted' },
    { key: 'interview', label: 'Interview', value: st.interview || 0, filter: stripFilter(STRIP_STEPS[4]) },
    { key: 'offer', label: 'Selected / offer', value: st.offer || 0, filter: stripFilter(STRIP_STEPS[5]) },
    { key: 'joined', label: 'Joined', value: st.joined || 0, filter: stripFilter(STRIP_STEPS[6]) },
    { key: 'hold', label: 'On hold', value: subN('hold') || 0, tab: 'hold' },
    { key: 'rejected', label: 'Rejected', value: subN('rejected') || 0, tab: 'rejected' },
    { key: 'available', label: 'Available', value: subN('available') || 0, tab: 'available' },
  ].map((d) => ({ ...d, onClick: () => (d.tab ? goTile(d.tab) : pickStageFilter(d.filter)) }));
  const donutOn = (DONUT.find((d) => (d.tab ? pipeSub === d.tab && plainList : d.filter && stageOn(d.filter))) || {}).key || '';
  const cardNote = cardOn && main !== 'job-portal' && main !== 'duplicates' && main !== 'sources' && main !== 'tools' && main !== 'contacts' && (
    <div className="small-muted cviews-def">
      {{
        unverified: 'Showing: unverified — new people nobody has checked yet.',
        nf7: 'Showing: not followed up for 7+ days (never contacted counts from the day they were added).',
        nf30: 'Showing: not followed up for 30+ days.',
        available: 'Showing: available for matching — not on any live requirement, not joined, not "Do not use".',
      }[cardOn]}
      {' '}
      <button type="button" className="link-btn" onClick={() => setFilter({ stage: cardOn === 'unverified' ? '' : filters.stage, contactAge: '', available: '' })}>Show everyone</button>
    </div>
  );
  const stepFacet = (
    <FacetSelect multi
      label="Step"
      allLabel="All steps"
      value={filters.stage}
      onChange={(v) => setFilter({ stage: v })}
      options={withCurrent(
        [...(counts.stageOptions || []).filter((o) => o.relevant), ...(counts.stageOptions || []).filter((o) => !o.relevant)]
          .map((o) => ({ value: `st:${o.key}`, label: plainStep(o), count: o.count })),
        filters.stage,
        stageChipLabel,
      )}
      title="Where the person is now"
    />
  );

  // What the Export dialog and the Import dialog read: this view, its filters and the ticked rows.
  const exportBody = () => ({
    view: masterView ? 'master' : `pipeline-${pipeSub}`,
    params: { ...baseParams, all: '1' },
    ids: selected.size && !masterView ? [...selected.keys()] : null,
  });

  // ONE filter system (founder 2026-11-20): the filter bar. What the old Filters panel and the right-hand Filters box held that the bar
  // does not is under its "More filters": Department, Recruiter / BDE, Added date, Came on, Joined between, Designation, Salary fit,
  // Last contact, Rejected before / by, Hiring type, Team lead, Follow-up, Expected salary, Fit, Show only. A filter that an old link or a
  // saved filter set (Location, Skill, Experience, Notice, Experience band) is drawn too while it is on, and is always a removable chip.
  const quickInFilters = QUICK_IN_FILTERS.some(([id]) => id === quick) ? quick : '';
  const extraCount = [
    hier.department, hier.recruiter, filters.bde, filters.appliedFrom, filters.appliedTo, filters.cameFrom, filters.cameTo, filters.cameKind,
    filters.joinedFrom, filters.joinedTo, filters.location, filters.skills, filters.minExp, filters.maxExp, filters.notice, filters.expBand, filters.qualificationId,
    ...(masterView ? [filters.salaryMissing] : [filters.desig, filters.salaryFit, filters.contact, filters.rejectedBefore, filters.rejSide, filters.rejReason, filters.hiring, hier.tl, filters.followUp, filters.maxSalary, filters.minMatch, quickInFilters]),
  ].filter(Boolean).length;
  // (2026-11-27) the same controls in three plain parts of "More filters": About the person · Where they are in hiring · Dates.
  // Every control is one box of the same height; a date filter is one "Any time" box (dates show only for Custom dates).
  const appliedRange = { from: filters.appliedFrom || '', to: filters.appliedTo || '' };
  const extraFilters = {
    person: (
      <>
        {!masterView && <FacetSelect multi label="Designation" allLabel="All designations" value={filters.desig} onChange={(v) => setFilter({ desig: v })} options={withCurrent(facets.desig, filters.desig)} loading={facetsLoading} title="The person's current designation, with how many people each" />}
        {masterView && counts.salaryMissing != null && (
          <FacetSelect multi label="Salary" allLabel="All" value={filters.salaryMissing} onChange={(v) => setFilter({ salaryMissing: v })} options={[{ value: '1', label: 'Salary missing', count: counts.salaryMissing }]} title="People whose current or expected salary is not saved" />
        )}
        {/* the older filters: drawn only while a link or a saved filter has them on (Expected CTC and Skills above do the same job) */}
        {!masterView && filters.maxSalary && (
          <FBox label="Expected salary up to (₹ lakh)">
            <input type="number" min="0" step="0.5" placeholder="e.g. 12" value={filters.maxSalary} onChange={(e) => setFilter({ maxSalary: e.target.value })} />
          </FBox>
        )}
        {filters.location && <FacetSelect multi label="Location" allLabel="All locations" value={filters.location} onChange={(v) => setFilter({ location: v })} options={withCurrent(facets.location, filters.location)} loading={facetsLoading} />}
        {filters.skills && (
          <FBox label="Skill">
            <input type="text" placeholder="e.g. Java, SQL" value={filters.skills} onChange={(e) => setFilter({ skills: e.target.value })} />
          </FBox>
        )}
        {(filters.minExp || filters.maxExp) && (
          <FBox label="Experience (yrs)" className="fbar-range">
            <input type="number" min="0" step="0.5" placeholder="Min" aria-label="Minimum experience (years)" value={filters.minExp} onChange={(e) => setFilter({ minExp: e.target.value })} />
            <span className="fbar-dash" aria-hidden="true">–</span>
            <input type="number" min="0" step="0.5" placeholder="Max" aria-label="Maximum experience (years)" value={filters.maxExp} onChange={(e) => setFilter({ maxExp: e.target.value })} />
          </FBox>
        )}
        {filters.notice && <FacetSelect multi label="Notice period" allLabel="Any notice" value={filters.notice} onChange={(v) => setFilter({ notice: v })} options={withCurrent(facets.notice, filters.notice)} loading={facetsLoading} />}
        {filters.expBand && <FacetSelect multi label="Experience band" allLabel="Any experience" value={filters.expBand} onChange={(v) => setFilter({ expBand: v })} options={withCurrent(['0-1', '1-3', '3-5', '5-10', '10+', 'none'].map((k) => (facets.expBand || []).find((o) => o.value === k)).filter(Boolean), filters.expBand)} loading={facetsLoading} />}
      </>
    ),
    hiring: (
      <>
        <PageFilterBar multiDept multiPeople
          className="fbar-contents"
          value={pfValue}
          onChange={setPageFilters}
          options={pfOptions}
          show={{ department: true, dateRange: false, client: false, people: show.recruiter || show.bde, jobType: true, yearsRange: false /* the top row's Experience (yrs) Min-Max is the From-To here */, personLoc: false /* its own Current / Preferred location are in the person filters */ }}
        />
        <HierarchyFilter multi value={hier} onChange={setHier} show={{ department: false, tl: false, recruiter: false }} />
        {!masterView && (
          <>
            {show.tl && (
              <FacetSelect multi label="Team lead" allLabel="All team leads" value={hier.tl} onChange={(v) => setHier({ ...hier, tl: v })} options={withCurrent(facets.tl, hier.tl, personLabel(hier.tl))} loading={facetsLoading} />
            )}
            {user?.atsRole !== 'HR' && (
              <MultiSelect label="Hiring type" value={filters.hiring || ''} onChange={(v) => setFilter({ hiring: v, stage: '' })} allLabel="Client + internal" options={[{ value: 'client', label: 'Client requirements' }, { value: 'internal', label: 'Our own openings (internal)' }]} />
            )}
            <MultiSelect label="Follow-up" value={filters.followUp} onChange={(v) => setFilter({ followUp: v })} allLabel="All follow-ups" options={[...FOLLOWUP_STATUSES.map((x) => ({ value: x, label: x === 'Overdue' ? 'Late' : x === 'Due Today' ? 'Due today' : x })), { value: 'Not set', label: 'Not set' }]} />
            <FacetSelect multi label="Last contact" allLabel="Any time" value={filters.contact} onChange={(v) => setFilter({ contact: v })} options={withCurrent(facets.contact, filters.contact)} loading={facetsLoading} />
            <FacetSelect multi
              label="Salary fit"
              allLabel="Any"
              value={filters.salaryFit}
              onChange={(v) => setFilter({ salaryFit: v })}
              options={withCurrent(['within', 'slightly', 'above', 'missing', 'nobudget'].map((k) => (facets.salaryFit || []).find((o) => o.value === k)).filter(Boolean), filters.salaryFit)}
              loading={facetsLoading}
              title="Is what the person wants inside the client's budget?"
            />
            <FBox label="Fit at least (%)" title="The match score between the person and the requirement">
              <input type="number" min="0" max="100" step="5" placeholder="e.g. 70" value={filters.minMatch} onChange={(e) => setFilter({ minMatch: e.target.value })} />
            </FBox>
            <FacetSelect multi label="Auto-screen" allLabel="Any" value={filters.screening} onChange={(v) => setFilter({ screening: v })} options={SCREEN_OPTIONS} title="The automatic screening result of the application (jobs with Auto-screen on)" />
            <FacetSelect multi label="Rejected before" allLabel="Either" value={filters.rejectedBefore} onChange={(v) => setFilter({ rejectedBefore: v })} options={withCurrent(facets.rejectedBefore, filters.rejectedBefore)} loading={facetsLoading} />
            {(pipeSub === 'rejected' || pipeSub === 'available' || filters.status === 'Rejected' || filters.rejSide || filters.rejReason) && (
              <>
                <FacetSelect multi label="Rejected by" allLabel="Anyone" value={filters.rejSide} onChange={(v) => setFilter({ rejSide: v })} options={withCurrent(facets.rejSide, filters.rejSide)} loading={facetsLoading} />
                <FacetSelect multi label="Reject reason" allLabel="Any reason" value={filters.rejReason} onChange={(v) => setFilter({ rejReason: v })} options={withCurrent(facets.rejReason, filters.rejReason)} loading={facetsLoading} />
              </>
            )}
            <FBox label="Show only" title="A ready-made list, for example people waiting for the client">
              <select value={quickInFilters} onChange={(e) => { if (e.target.value) pickQuick(e.target.value); else if (quickInFilters) setQuick(''); }}>
                <option value="">Everyone</option>
                {QUICK_IN_FILTERS.map(([id, l]) => {
                  const n = Number((counts.quick || {})[id] ?? 0);
                  return <option key={id} value={id}>{n > 0 ? `${l} (${n.toLocaleString('en-IN')})` : l}</option>;
                })}
              </select>
            </FBox>
          </>
        )}
      </>
    ),
    dates: (
      <>
        <DateRangeFilter
          label={masterView ? 'Applied on' : 'Put on requirement'}
          title="The day the person was put on a requirement (the application date)"
          from={appliedRange.from}
          to={appliedRange.to}
          onChange={({ from, to }) => setPageFilters({ ...pfValue, range: from || to ? 'custom' : '', from, to })}
        />
        <CameOnFilter filters={filters} setFilter={setFilter} />
        <JoinedOnFilter filters={filters} setFilter={setFilter} />
      </>
    ),
  };
  const filterBar = (
    <CandidateFilterBar
      xf={xf}
      master={main === 'master'}
      filters={filters}
      setFilter={setFilter}
      facets={facets}
      loading={facetsLoading}
      total={fresh ? fresh.total : null}
      stageOptions={(counts.stageOptions || []).filter((o) => o.relevant || o.count > 0).map((o) => ({ value: `st:${o.key}`, label: plainStep(o), count: o.count }))}
      onClear={clearAll}
      canClear={filterCount > 0 || Object.keys(xf.values).length > 0 || !!quick}
      moreExtra={extraFilters}
      moreExtraCount={extraCount}
      extraChips={chips}
    />
  );

  return (
    <div className={`cpl cv4${main === 'pipeline' ? ' cv4-pipe' : ''}`}>
      <header className="ak-page-head cv4-head">
        <div className="cv4-titles">
          <h1>{tr('Candidates & Pipeline')}</h1>
          <p>
            <span className="cv4-scope">
              {main === 'duplicates' ? <span className="small-muted">People who look like someone already on file</span> : main === 'sources' ? <span className="small-muted">Where people came from, and when</span> : main === 'tools' ? <span className="small-muted">Search, pools, reviews and agents</span> : main === 'contacts' ? <span className="small-muted">Company contact lists and requirement messages</span> : main !== 'job-portal'
                ? <ScopeLine user={user} count={fresh ? fresh.scopeTotal : (viewCounts.master || 0)} noun={viewNoun} />
                : <span className="small-muted">New from the job portal — not checked yet</span>}
            </span>
            {/* (2026-11-27) the Active / On hold / Joined / Rejected numbers are on the status tabs right below: not repeated here */}
          </p>
        </div>
        <div className="ak-page-tools cv4-tools">
          {can(user, 'ats', 'candidates', 'Add Candidate', 'create') && (
            <button type="button" className="btn btn-primary cv4-add" onClick={() => { setError(''); setDupe(null); setShowForm(true); }}>{tr('+ Add candidate')}</button>
          )}
          {listOn && (
            <AtsDataTools
              module="candidates"
              kinds={['candidates', 'applications']}
              onImported={reload}
              only={['import']}
              body={exportBody}
            />
          )}
          {/* Everything else is one line in this menu. The buttons of the template library and the export window keep their dialogs mounted. */}
          <ActionMore badge={dupTab && main !== 'duplicates' ? Number(dupStatus.waiting) || 0 : 0}>
            {dupTab && (
              <button type="button" className="btn" onClick={() => goMain('duplicates')} title="People who look like someone already on file. They cannot move on until you check them.">
                Duplicates
                {Number(dupStatus.waiting) > 0 && <span className="ac-n red">{`${Number(dupStatus.waiting).toLocaleString('en-IN')} waiting`}</span>}
              </button>
            )}
            {listOn && (
              <button
                type="button"
                className="btn"
                title="People added in the last 7 days, newest first. Click again to see everyone."
                onClick={() => { if (filters.new === '1') setFilter({ new: '' }); else { if (main !== 'master') goMain('master'); setMasterSort({ key: 'created', dir: 'desc' }); setFilter({ new: '1' }); } }}
              >
                {filters.new === '1' ? 'New people: showing, click for everyone' : 'New people (last 7 days)'}
                {newSum && newSum.people ? <span className="ac-n">{Number(newSum.people).toLocaleString('en-IN')}</span> : null}
              </button>
            )}
            <VerifyButton key={`vb-${tick}-${verifyOpen}`} onOpen={() => setVerifyOpen(true)} />
            <AppOmniPanel app="ATS" />
            {listOn && (
              <AtsDataTools
                module="candidates"
                kinds={['candidates', 'applications']}
                onImported={reload}
                only={['export', 'template', 'history']}
                body={exportBody}
              />
            )}
            {main !== 'job-portal' && main !== 'duplicates' && main !== 'sources' && main !== 'tools' && main !== 'contacts' && (
              <SavedViews storageKey="cand" label="Saved filters" current={savedState} onApply={applySaved} presets={SAVED_PRESETS} />
            )}
          </ActionMore>
        </div>
      </header>

      {/* The main tabs: what the person is doing. Rarely used ones sit under More; the line under the strip says what the open tab is for. */}
      <TabStrip
        className="cv4-views"
        label="Candidates views"
        value={tabId}
        onChange={goTab}
        tabs={MAIN_VIEWS.filter((v) => (v.id !== 'todo' || !external) && (v.id !== 'job-portal' || portalTab) && (v.id !== 'duplicates' || dupTab || main === 'duplicates') && (v.id !== 'sources' || !external) && (v.id !== 'tools' || !external) && (v.id !== 'contacts' || contactsAllowed(user))).map((v) => ({
          key: v.id,
          label: v.label,
          say: v.say,
          hint: v.id === 'job-portal' ? `${v.hint}. The number is how many are still waiting to be checked.` : v.hint,
          count: v.id === 'todo' ? (tabOv && tabOv.quick ? tabOv.quick.my_pending : null) : v.id === 'pipeline' ? viewCounts.pipeline : v.id === 'master' ? viewCounts.master : v.id === 'job-portal' ? viewCounts.jobPortal : null,
          more: LIST_MORE.includes(v.id),
          badge: v.id === 'duplicates' ? (dupStatus ? dupStatus.waiting : 0) : 0,
        }))}
      />

      {poolTabs && (main === 'pipeline' || main === 'master') && (
        <div className="cv4-pool" role="tablist" aria-label="Whose candidates" data-testid="nish-candidates-pool" style={{ display: 'flex', gap: 8, margin: '8px 0 4px' }}>
          {[['mine', 'My candidates', 'The people you added, or handle on a requirement'], ['all', 'All candidates', 'Everybody\'s candidates, whoever added them']].map(([k, l, h]) => (
            <button key={k} type="button" role="tab" aria-selected={poolTab === k} title={h} className={`btn btn-sm${poolTab === k ? ' btn-primary' : ''}`} onClick={() => setPoolTab(k)}>{l}</button>
          ))}
        </div>
      )}
      {main === 'master' && cardNote}
      {stepPopup && (
        <StepPopup
          kind={stepPopup.kind}
          presetBy={stepPopup.presetBy || ''}
          app={stepPopup.app}
          user={user}
          onClose={() => setStepPopup(null)}
          onNeedInterview={(a) => setBookFor(bookPreset({ ...a, latestApplicationId: a.id }))}
          onDone={(x) => { setRowFlash({ ok: true, text: x.text || 'Saved.' }); reload(); }}
        />
      )}

      {bulkKind === 'interview' && (
        // the ticked people booked together in the calendar's booking window (a real booking each, on the calendar) - 2026-12-01
        <ScheduleInterview
          presetMany={selectedItems.filter((x) => x.latestApplicationId).map(bookPreset)}
          onClose={() => setBulkKind(null)}
          onBooked={reload}
          onScheduled={() => { setBulkKind(null); clearSelection(); reload(); }}
        />
      )}
      {bulkKind && bulkKind !== 'interview' && (
        <CandidateBulkActions
          kind={bulkKind}
          items={selectedItems}
          user={user}
          onClose={() => setBulkKind(null)}
          onDone={() => { clearSelection(); reload(); }}
        />
      )}
      {rcsSend && <SendRcsModal audience="candidates" ids={rcsSend.ids} onClose={() => setRcsSend(null)} />}
      {schedMsg && <ScheduleBulkModal candidates={schedMsg.candidates} onClose={() => setSchedMsg(null)} onDone={() => {}} />}
      {waBulk && <WaBulkModal entityType="candidate" ids={waBulk.ids} onClose={() => { setWaBulk(null); setWaTick((n) => n + 1); }} onDone={() => setWaTick((n) => n + 1)} />}
      {waOpt && <WaOptInModal entityType="candidate" ids={waOpt.ids} onClose={() => setWaOpt(null)} />}
      {drawer && (
        <CandidateDrawer
          candidateId={drawer.candidateId}
          applicationId={drawer.applicationId}
          user={user}
          onClose={() => setDrawer(null)}
          onChanged={reload}
        />
      )}
      {salaryFor && <AddSalaryDialog candidateId={salaryFor.candidateId} name={salaryFor.name} onClose={() => setSalaryFor(null)} onSaved={reload} />}
      {ivEditFor && <InterviewEditModal applicationId={ivEditFor.id} name={ivEditFor.name} dateOnly={!!ivEditFor.dateOnly} onClose={() => setIvEditFor(null)} onSaved={(msg) => { setIvEditFor(null); setRowFlash({ ok: true, text: msg }); reload(); }} />}
      {bookFor && (
        <ScheduleInterview
          preset={bookFor}
          onClose={() => setBookFor(null)}
          onBooked={reload}
          onScheduled={() => { setBookFor(null); reload(); }}
        />
      )}
      {rowKind && (
        <CandidateBulkActions
          kind={rowKind.kind}
          items={rowKind.items}
          user={user}
          onClose={() => setRowKind(null)}
          onDone={reload}
        />
      )}
      {returnFor && (
        <ReturnDialog
          applicationId={returnFor.latestApplicationId}
          candidateName={returnFor.name}
          onClose={() => setReturnFor(null)}
          onDone={() => { setRowFlash({ ok: true, text: `${returnFor.name} — sent back to the recruiter.` }); reload(); }}
        />
      )}

      {showForm && fill.entry !== 'form' && (
        <FillEntryModal
          title="Add Candidate"
          target="candidate"
          fill={fill}
          onClose={closeForm}
          onFilled={(r) => {
            const patch = candidateFieldsToForm(r.fields || {});
            if (r.file) { resumeFileRef.current = r.file; patch.resumeName = r.file.name; }
            set(patch);
          }}
        />
      )}
      {showForm && fill.entry === 'form' && (
        <Modal
          title="Add Candidate"
          size="xwide"
          onClose={() => setShowForm(false)}
          footer={(
            <>
              <button className="btn" type="button" onClick={() => setShowForm(false)}>Cancel</button>
              <button className="btn btn-primary" type="submit" form="addCandidateForm">Save Candidate</button>
            </>
          )}
        >
        <form id="addCandidateForm" onSubmit={createCandidate}>
          <FillBanner fill={fill} names={CANDIDATE_FIELD_NAMES} />
          <MissingHint items={[['the first name', !String(form.firstName || '').trim()], ['the mobile number', !String(form.phone || '').trim()]]} />
          <SectionHead first caps>A. Personal</SectionHead>
          <div className="grid-2">
            <label className={`field${ff('firstName')}`}>
              <span>First Name{ft('firstName')}</span>
              <input required value={form.firstName} onBlur={checkDuplicate} onChange={(e) => set({ firstName: e.target.value })} />
            </label>
            <label className={`field${ff('lastName')}`}>
              <span>Last Name{ft('lastName')}</span>
              <input value={form.lastName} onBlur={checkDuplicate} onChange={(e) => set({ lastName: e.target.value })} />
            </label>
            <label className={`field${ff('phone')}`}>
              <span>Mobile{ft('phone')}</span>
              <input required placeholder="10-digit mobile" value={form.phone} onBlur={checkDuplicate} onChange={(e) => set({ phone: e.target.value })} />
            </label>
            <label className={`field${ff('email')}`}>
              <span>Email{ft('email')}</span>
              {/* not required (founder 2026-11-10): a candidate with no email gets the login on the mobile number */}
              <input placeholder="Optional" value={form.email} onBlur={checkDuplicate} onChange={(e) => set({ email: e.target.value })} />
            </label>
            <label className={`field${ff('dob')}`}>
              <span>Date of Birth{ft('dob')}</span>
              <input type="date" value={form.dob} onChange={(e) => set({ dob: e.target.value })} />
            </label>
            <label className={`field${ff('gender')}`}>
              <span>Gender{ft('gender')}</span>
              <Combo value={form.gender} allowCustom onChange={(e) => set({ gender: e.target.value })}>
                {CANDIDATE_GENDERS.map((g) => <option key={g}>{g}</option>)}
              </Combo>
            </label>
            <label className={`field${ff('location')}`}>
              <span>Current Location{ft('location')}</span>
              <Combo creatable value={form.location} onChange={(e) => set({ location: e.target.value })}>
                {LOCS.map((l) => <option key={l}>{l}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Preferred Location</span>
              <Combo creatable value={form.preferredLocation} onChange={(e) => set({ preferredLocation: e.target.value })}>
                <option value="">Same as current</option>
                {LOCS.map((l) => <option key={l}>{l}</option>)}
              </Combo>
            </label>
          </div>

          {dupe && (
            <CandidateDuplicatePanel
              matches={dupe.matches}
              possible={dupe.possible}
              defaultRequirementId={form.requirementId}
              canApply={can(user, 'ats', 'candidates', 'Applications', 'create')}
              onOpen={(m) => { closeForm(); setDrawer({ candidateId: m.id }); }}
              onApplied={(m) => { closeForm(); reload(); setDrawer({ candidateId: m.id }); }}
              onCreateNew={dupAdmin ? createNewProfile : null}
            />
          )}

          <SectionHead caps>B. Professional</SectionHead>
          <div className="grid-2">
            <label className={`field${ff('currentCompany')}`}>
              <span>Current Company{ft('currentCompany')}</span>
              <input value={form.currentCompany} onChange={(e) => set({ currentCompany: e.target.value })} />
            </label>
            <label className={`field${ff('currentDesignation')}`}>
              <span>Current Designation{ft('currentDesignation')}</span>
              <input value={form.currentDesignation} onChange={(e) => set({ currentDesignation: e.target.value })} />
            </label>
            <label className={`field${ff('experienceYears')}`}>
              <span>Total Experience (yrs){ft('experienceYears')}</span>
              <input type="number" step="0.5" value={form.experienceYears} onChange={(e) => set({ experienceYears: e.target.value })} />
            </label>
            <label className="field">
              <span>Relevant Experience (yrs)</span>
              <input type="number" step="0.5" value={form.relevantExperienceYears} onChange={(e) => set({ relevantExperienceYears: e.target.value })} />
            </label>
            {/* Current + Expected salary: REQUIRED, per year or per month, read back in plain words (components/SalaryFit.jsx) */}
            <SalaryFields form={form} set={set} errors={salaryErr} />
            <label className={`field${ff('noticePeriod')}`}>
              <span>Notice Period{ft('noticePeriod')}</span>
              <Combo value={form.noticePeriod} onChange={(e) => set({ noticePeriod: e.target.value })}>
                {CANDIDATE_NOTICE_PERIODS.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Availability</span>
              <Combo value={form.availability} onChange={(e) => set({ availability: e.target.value })}>
                {CANDIDATE_AVAILABILITY.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Job Preference</span>
              <Combo value={form.jobPreference} onChange={(e) => set({ jobPreference: e.target.value })}>
                {CANDIDATE_JOB_PREFERENCES.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Employment Type</span>
              <Combo value={form.preferredEmploymentType} allowCustom onChange={(e) => set({ preferredEmploymentType: e.target.value })}>
                {CANDIDATE_EMPLOYMENT_TYPES.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Preferred Work Mode</span>
              <Combo value={form.preferredWorkMode} onChange={(e) => set({ preferredWorkMode: e.target.value })}>
                {CANDIDATE_WORK_MODES.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
          </div>

          <SectionHead caps>C. Education</SectionHead>
          <div className="grid-2">
            <label className={`field${ff('education')}`}>
              <span>Highest Qualification{ft('education')}</span>
              <Combo value={form.education} allowCustom onChange={(e) => set({ education: e.target.value })}>
                {CANDIDATE_EDUCATION.filter((x) => x !== 'Other').map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            <label className={`field${ff('specialization')}`}>
              <span>Specialization{ft('specialization')}</span>
              <input placeholder="e.g. Computer Science" value={form.specialization} onChange={(e) => set({ specialization: e.target.value })} />
            </label>
            <label className={`field${ff('institute')}`}>
              <span>Institute{ft('institute')}</span>
              <input value={form.institute} onChange={(e) => set({ institute: e.target.value })} />
            </label>
            <label className={`field${ff('passingYear')}`}>
              <span>Passing Year{ft('passingYear')}</span>
              <input type="number" placeholder="2019" value={form.passingYear} onChange={(e) => set({ passingYear: e.target.value })} />
            </label>
          </div>

          <SectionHead caps>D. Skills</SectionHead>
          <label className={`field${ff('skills')}`}>
            <span>Mandatory Skills (comma separated){ft('skills')}</span>
            <input required placeholder="Java, Spring Boot, SQL" value={form.skills} onChange={(e) => set({ skills: e.target.value })} />
          </label>
          <div className="grid-2">
            <label className="field">
              <span>Good-to-have Skills</span>
              <input placeholder="AWS, Docker" value={form.goodToHaveSkills} onChange={(e) => set({ goodToHaveSkills: e.target.value })} />
            </label>
            <label className="field">
              <span>Technical Skills</span>
              <input placeholder="Git, Jenkins" value={form.technicalSkills} onChange={(e) => set({ technicalSkills: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Soft Skills</span>
            <input placeholder="Communication, Stakeholder management" value={form.softSkills} onChange={(e) => set({ softSkills: e.target.value })} />
          </label>

          <SectionHead caps>E. Resume</SectionHead>
          <div className="grid-2">
            <label className={`field${fill.file ? ' ff-found' : ''}`}>
              <span>Upload Resume{fill.file && <span className="ff-tag ok">From your upload — kept as the original</span>}</span>
              <input
                type="file"
                accept=".pdf,.docx,.doc,.rtf"
                onChange={(e) => { resumeFileRef.current = e.target.files?.[0] || null; set({ resumeName: e.target.files?.[0]?.name || '' }); }}
              />
            </label>
            <label className="field">
              <span>Resume Name</span>
              <input readOnly placeholder="No file chosen" value={form.resumeName} />
            </label>
          </div>
          <div className="cell-muted" style={{ fontSize: 12 }}>
            Resume Score and AI-parsed fields appear only after a resume is attached — no score is shown for a
            candidate without one. A named resume also becomes the first row of the Documents tab.
          </div>

          <SectionHead caps>F. Where from</SectionHead>
          <div className="grid-2">
            <label className="field">
              <span>Where did this person come from?</span>
              {/* Type your own source: it is saved as "Other" with your words as the note (reports group typed sources under Other). */}
              <Combo value={form.source === OTHER_SOURCE ? (form.sourceNote || OTHER_SOURCE) : form.source} allowCustom
                onChange={(e) => { const v = e.target.value; if (!v || PICK_SOURCES.includes(v)) set({ source: v, sourceNote: v === OTHER_SOURCE ? form.sourceNote : '' }); else set({ source: OTHER_SOURCE, sourceNote: v }); }}>
                {PICK_SOURCES.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
            {form.source === OTHER_SOURCE && (
              <label className="field">
                <span>Tell us where from</span>
                <input placeholder="e.g. Friend of the owner" value={form.sourceNote} onChange={(e) => set({ sourceNote: e.target.value })} />
              </label>
            )}
            <label className="field">
              <span>Profile received on</span>
              {/* A profile that reached you earlier (say in October) keeps that date; empty = today. Not a future date. */}
              <input type="date" max={new Date().toISOString().slice(0, 10)} value={form.receivedOn || ''} onChange={(e) => set({ receivedOn: e.target.value })} />
              <small className="muted">Leave empty for today. The candidate shows this as the date added.</small>
            </label>
            <label className="field">
              <span>Source Campaign</span>
              <input placeholder="e.g. Sep-2026 Java drive" value={form.sourceCampaign} onChange={(e) => set({ sourceCampaign: e.target.value })} />
            </label>
            <label className="field">
              <span>Application Method</span>
              <Combo value={form.applicationMethod} onChange={(e) => set({ applicationMethod: e.target.value })}>
                {APPLICATION_METHODS.map((x) => <option key={x}>{x}</option>)}
              </Combo>
            </label>
          </div>
          {/* ATS-100 B5/B6: Referred by (Source = Referral), Campus drive (Source = Campus), consent heard. */}
          <SourceExtras form={form} set={set} />

          <SectionHead caps>G. Job</SectionHead>
          <div className="grid-2">
            <label className="field">
              <span>Add to requirement</span>
              <JobPickerCombo value={form.requirementId} onChange={(e) => set({ requirementId: e.target.value })} blank="None — add to database only" enabled={showForm} openOn={form.receivedOn || ''} />
            </label>
            <label className="field">
              <span>Requirement / Client</span>
              <input
                readOnly
                placeholder="—"
                value={(() => {
                  const r = formJob.get(form.requirementId);
                  return r ? `${r.title} · ${r.internal ? 'TeamLink Internal' : r.client?.name || '—'}` : '';
                })()}
              />
            </label>
          </div>
          <div className="cell-muted" style={{ fontSize: 12 }}>
            Fit % is worked out once skills and experience are filled in.
          </div>

          {/* The prototype writes its duplicate warning into an element its own
              modal never renders, and its Save path bypasses the check entirely.
              Here the warning is shown where it is raised, and the API blocks
              the save until it is acknowledged. */}
          {error && <div className="error-text">{error}</div>}
        </form>
        </Modal>
      )}

      {/* --- ONE MODULE, THREE VIEWS (spec: "not three pages to wander
              between"). Each view has its own sub-tabs, columns, filters
              and counts. --- */}
      {main === 'job-portal' && portalTab && <JobPortalCandidates onSentToAts={reload} />}
      {main === 'duplicates' && <DupWorklist onCountChange={() => loadDupStatus()} />}
      {main === 'sources' && <CandidateSources user={user} />}
      {main === 'tools' && !external && <HiringTools />}
      {main === 'contacts' && <ContactLists user={user} />}
      {verifyOpen && <VerifyPanel onClose={() => setVerifyOpen(false)} />}

      {main === 'master' && (
        <>
          <TabStrip
            small
            caption={false}
            label="People: view"
            tabs={MASTER_SUBS.filter((s) => (!s.admin || dupAdmin) && (!s.archive || mayArchive(user))).map((s) => ({
              key: s.id,
              label: s.label,
              count: counts.subs ? counts.subs[s.id] : undefined,
              hint: s.id === 'inactive' ? (defs.inactive || s.hint) : s.hint,
              more: MASTER_SUB_MORE.includes(s.id),
            }))}
            value={masterSub}
            onChange={goMasterSub}
            extra={masterSub === 'inactive' && (
              <label className="cpl-sort" title={defs.inactive || ''}>
                No activity for
                <Combo value={inactiveDays} onChange={(e) => setInactiveDays(Number(e.target.value))}>
                  {INACTIVE_CHOICES.map((d) => <option key={d} value={d}>{`${d} days`}</option>)}
                </Combo>
              </label>
            )}
          />
          {masterSub !== 'duplicates' && (
            <>
              <ListToolbar
                search={filters.search}
                onSearch={(v) => setFilter({ search: v })}
                searchHint={<BooleanHint text={filters.search} mode={data?.searchMode} error={data?.searchError} />}
                placeholder="Search name, phone, email, requirement…"
                sort={masterSort.key}
                sortOptions={MASTER_SORTS}
                onSort={(k) => setMasterSort({ key: k, dir: k === 'joining' ? 'desc' : masterSort.dir })}
                sortExtra={(
                  <button type="button" className="btn btn-sm" title="Reverse the order" onClick={() => setMasterSort({ key: masterSort.key, dir: masterSort.dir === 'asc' ? 'desc' : 'asc' })}>
                    {masterSort.dir === 'asc' ? '↑ Asc' : '↓ Desc'}
                  </button>
                )}
                right={(
                  <>
                    <ColumnChooser columns={MASTER_COLUMNS} value={mcols} onChange={setMcols} defaults={MASTER_DEFAULT_COLS} />
                    <span className="small-muted">{loading ? 'Loading…' : 'One row per candidate, however many applications'}</span>
                  </>
                )}
                chips={external ? chips : []}
                onClearAll={clearAll}
              />
              {!external && filterBar}
              {masterSub === 'inactive' && defs.inactive && <div className="small-muted cviews-def">{defs.inactive}</div>}
              {loadError && <div className="error-text">{loadError}</div>}
              <PhoneCards rows={rows} onOpen={openRow} fresh={!!fresh} loading={loading} user={user} reload={reload} />
              <div className={`tbl-wrap tbl-fit cpl-tablewrap${loading ? ' cpl-loading' : ''}`}>
                <table className="cpl-table cviews-master">
                  <thead>
                    <tr>
                      <th className="cpl-sticky cpl-sticky-1">Candidate</th>
                      {mshow.source && <th>Source · Came on</th>}
                      {mshow.phone && <th>Phone</th>}
                      {mshow.email && <th>Email</th>}
                      {mshow.applications && <th style={{ textAlign: 'right' }}>Applications</th>}
                      {mshow.fit && <th style={{ textAlign: 'right' }} title="A person on no requirement: the best Fit among the open requirements">Fit %</th>}
                      {mshow.job && <th>Current job</th>}
                      {mshow.stage && <th>Step</th>}
                      {mshow.joining && (
                        <th className="cpl-joincol" title="The day the person joined (newest first; people with no day on file last). If they joined on another application than the one shown, that day is shown.">
                          <button type="button" className={`cpl-th${masterSort.key === 'joining' ? ' is-on' : ''}`} style={{ whiteSpace: 'normal', textAlign: 'left' }} onClick={() => setMasterSort({ key: 'joining', dir: masterSort.key === 'joining' && masterSort.dir === 'desc' ? 'asc' : 'desc' })}>
                            Joining date
                            <span aria-hidden="true">{masterSort.key === 'joining' ? (masterSort.dir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}</span>
                          </button>
                        </th>
                      )}
                      {masterSub === 'inactive' && <th>Last update</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((c) => (
                      <tr key={c.id} className={`row-link${drawer && drawer.candidateId === c.id ? ' cpl-row-open' : ''}`} onClick={() => openRow(c)}>
                        <td className="cpl-sticky cpl-sticky-1 cpl-cand">
                          <span className="avatarsm" data-tone={avatarTone(c.name)}>{initials(c.name)}</span>
                          <span className="cpl-cand-name">{c.name}</span>
                          <RejectedBadge row={c} />
                          <DupChip dup={c.dup} candidateId={c.id} onChanged={reload} />
                          {c.partner && <PartnerBadge p={c.partner} />}
                          <div className="small-muted cviews-code">{c.code}</div>
                        </td>
                        {mshow.source && <Cell col="source" c={c} />}
                        {mshow.phone && <td className="cell-muted cpl-nowrap">{c.phone || '—'}</td>}
                        {mshow.email && <td className="cell-muted cviews-email">{c.email || '—'}</td>}
                        {mshow.applications && <td style={{ textAlign: 'right' }}><b>{c.applicationsCount}</b></td>}
                        {mshow.fit && <td style={{ textAlign: 'right' }}>{c.fitOpenPct != null ? <b title={c.fitBest ? `Best fit: ${c.fitBest.reqCode ? `${c.fitBest.reqCode} · ` : ''}${c.fitBest.title} (not added yet)` : ''}>{`${c.fitOpenPct}%`}</b> : <span className="cell-muted">—</span>}</td>}
                        {mshow.job && (
                          <td>
                            {c.requirementTitle || <span className="small-muted">No application</span>}
                            {c.clientName && <div className="small-muted" style={{ fontSize: 11.5 }}>{c.clientName === 'TeamLink Internal' ? 'TeamLink (internal)' : c.clientName}</div>}
                          </td>
                        )}
                        {mshow.stage && (
                          <td>
                            {c.currentStage
                              ? (
                                <>
                                  <StatusChip status={c.currentInJobPortal ? 'New' : c.stageGroupLabel}>{c.currentInJobPortal ? 'Job Portal screening' : (c.currentStageLabel || c.stageGroupLabel)}</StatusChip>
                                  <JoinedLine c={c} />
                                  <JoinedElsewhere c={c} />
                                  {c.applicationsCount > 1 && <div className="small-muted" style={{ fontSize: 11, marginTop: 2 }}>{`+${c.applicationsCount - 1} other application(s)`}</div>}
                                </>
                              )
                              : <span className="small-muted">—</span>}
                          </td>
                        )}
                        {mshow.joining && (
                          <td className="cell-muted cpl-nowrap" title={c.joinedOther ? `Joined on another application: ${[c.joinedOther.requirementTitle, c.joinedOther.clientName].filter(Boolean).join(', ')}` : undefined}>
                            {c.joiningDay ? shortDmy(c.joiningDay) : (c.joiningDay === null ? 'Not recorded' : dash)}
                          </td>
                        )}
                        {masterSub === 'inactive' && <td className="cell-muted cpl-nowrap">{c.lastApplicationActivityAt ? protoDate(c.lastApplicationActivityAt) : '—'}</td>}
                      </tr>
                    ))}
                    {!loading && fresh && rows.length === 0 && (
                      <tr><td colSpan={9} style={{ padding: 0 }}>
                        <EmptyState compact icon="🗂️" title={masterSub === 'inactive' ? 'Nobody is inactive for that long.' : 'No candidates match.'} hint="Try removing a filter." />
                      </td></tr>
                    )}
                    {!fresh && <tr><td colSpan={9} className="small-muted" style={{ padding: 16 }}>Loading candidates…</td></tr>}
                  </tbody>
                </table>
              </div>
              {fresh && (
                <ListFooter from={fresh.total ? (fresh.page - 1) * pageSize + 1 : 0} to={Math.min(fresh.page * pageSize, fresh.total)} total={fresh.total} noun={fresh.total === 1 ? 'candidate' : 'candidates'}>
                  <ServerPager total={fresh.total} page={fresh.page} pages={fresh.pages} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} noun="candidates" hideCount />
                </ListFooter>
              )}
            </>
          )}
        </>
      )}

      {main === 'pipeline' && (
        <>
          <div className="cv4-layout cv4-single">
            <div className="cv4-main">
              <section className="ak-panel cv4-listpanel">
          {cardNote}
          {tabId !== 'todo' && (
          <TabStrip
            small
            caption={false}
            className="cv4-status"
            label="Requirement applications: status"
            tabs={PIPE_SUBS.map((s) => ({
              key: s.id, label: s.label, hint: s.hint, say: s.say, count: fresh ? Number((counts.subs || {})[s.id] ?? 0) : undefined,
            }))}
            value={wideSearch ? 'all' : pipeSub}
            onChange={goPipeSub}
            extra={(
              <div className="cpl-quick" role="group" aria-label="Show">
                <span className="cv4-show-l">Show:</span>
                {QUICK_ON_SCREEN.map((id) => {
                  const label = QUICK_CHIP[id] || (QUICK.find((x) => x[0] === id) || [])[1];
                  const n = Number((counts.quick || {})[id] ?? 0);
                  return (
                    <button
                      key={id}
                      type="button"
                      title={defs[id] || label}
                      className={`cpl-chip${quick === id ? ' is-on' : ''}${id === 'overdue' && n ? ' is-red' : ''}`}
                      aria-pressed={quick === id}
                      onClick={() => pickQuick(id)}
                    >
                      {label}
                      {n > 0 && <span className="cpl-chip-n">{n.toLocaleString('en-IN')}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          />
          )}
          <div className="cv4-filtercard">
          <ListToolbar
            search={filters.search}
            onSearch={(v) => setFilter({ search: v })}
            searchHint={<BooleanHint text={filters.search} mode={data?.searchMode} error={data?.searchError} />}
            placeholder="Search name, phone, email or requirement…"
            afterSearch={data && data.waiting ? <NewPeopleChip waiting={data.waiting} searching={!!String(filters.search || search || '').trim()} onShowAll={() => { goMain('master'); setMasterSort({ key: 'created', dir: 'desc' }); setFilter({ new: '1' }); }} /> : null}
            sort={sort.key}
            sortOptions={SORT_OPTIONS}
            onSort={(k) => setSort({ key: k, dir: sort.dir })}
            sortExtra={(
              <button type="button" className="btn btn-sm" title={sort.dir === 'asc' ? 'Oldest first — click for newest first' : 'Newest first — click for oldest first'} aria-label="Reverse the order" onClick={() => setSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}>
                {sort.dir === 'asc' ? '↑' : '↓'}
              </button>
            )}
            right={(
              <>
                {loading && !onBoard && <span className="small-muted">Loading…</span>}
                {boardAllowed && (
                  <span className="cpl-layout" role="group" aria-label="Show as">
                    <button type="button" className={layout !== 'board' ? 'is-on' : ''} aria-pressed={layout !== 'board'} onClick={() => pickLayout('list')}>List</button>
                    <button
                      type="button"
                      className={layout === 'board' ? 'is-on' : ''}
                      aria-pressed={layout === 'board'}
                      onClick={() => { pickLayout('board'); clearSelection(); if (!['all', 'active'].includes(pipeSub)) { setPipeSub('active'); writeUrl('pipeline', 'active'); } }}
                    >
                      Progress board
                    </button>
                  </span>
                )}
                {!onBoard && main === 'pipeline' && quick !== 'client_feedback' && !rejectedTab && (
                  <span className="cpl-layout cpl-tstyle" role="group" aria-label="Table style">
                    <button type="button" className={simple ? 'is-on' : ''} aria-pressed={simple} title="Seven clear columns: name, source, phone, experience, salary, step and next step" onClick={() => setSimple(true)}>Simple view</button>
                    <button type="button" className={!simple ? 'is-on' : ''} aria-pressed={!simple} title="Every column, as before; choose which under Columns" onClick={() => setSimple(false)}>Full view</button>
                  </span>
                )}
                {!onBoard && quick !== 'client_feedback' && !rejectedTab && <ColumnChooser columns={COLUMNS} value={cols} onChange={(v) => { setCols(v); if (simple) setSimple(false); }} defaults={DEFAULT_COLS} />}
              </>
            )}
            chips={external ? chips : []}
            onClearAll={clearAll}
          />
          {!external && filterBar}
          </div>
          {quick && defs[quick] && !wideSearch && <div className="small-muted cviews-def">{defs[quick]}</div>}
          {wideSearch && tabId === 'todo' && <div className="small-muted cviews-def">Searching all your candidates</div>}
          {rowFlash && (
            <div className={`notice${rowFlash.ok ? '' : ' red'} cpl-flash`}>
              <span>{rowFlash.text}</span>
              <button type="button" className="link-btn" onClick={() => setRowFlash(null)}>Dismiss</button>
            </div>
          )}

          {onBoard && selected.size > 0 && (
            <ReachBar items={selectedItems} total={boardTotal} onSelectAll={() => selectBoard(null)} onClear={clearSelection} onDone={() => { clearSelection(); reload(); }} note={selectNote} />
          )}
          {onBoard && (
            <CandidateBoard
              params={facetParams}
              user={user}
              reloadKey={tick}
              onOpen={(card) => setDrawer({ candidateId: card.candidateId, applicationId: card.id })}
              onNeedInterview={(card) => setBookFor(bookPreset({ ...card, latestApplicationId: card.id }))}
              onChanged={reload}
              jobOptions={withCurrent(facets.requirementId, filters.requirementId, (chips.find((ch) => ch.key === 'req') || {}).value)}
              jobId={filters.requirementId}
              onJob={(v) => setFilter({ requirementId: v })}
              pick={reach.one ? {
                selected,
                toggle: (card) => setSelected((prev) => { const next = new Map(prev); if (next.has(card.id)) next.delete(card.id); else next.set(card.id, boardCardItem(card)); return next; }),
                selectColumn: selectBoard,
                contactOf: (card) => ({ id: card.candidateId, name: card.name, applicationId: card.id, job: card.requirementTitle || '', phone: 'phone' in card ? (card.phone || '') : undefined }),
                onTotal: setBoardTotal,
                onLogged: reload,
              } : null}
            />
          )}
          {!onBoard && <WaResume entityType="candidate" refreshKey={waTick} />}
          {!onBoard && selected.size > 0 && (
            <ReachBulkBar
              selected={selected.size}
              people={selectedCandidateIds.length}
              items={selectedItems}
              selectAll={fresh && selected.size < fresh.total ? { label: `Select all ${fresh.total.toLocaleString('en-IN')}`, onClick: selectAllMatching } : null}
              onCancel={clearSelection}
              onDone={() => { clearSelection(); reload(); }}
              aiCall={aiCallOn && selectedAppIds.length ? { count: selectedAppIds.length, onClick: () => setAiCallIds(selectedAppIds) } : null}
              manage={[
                may.assign && { key: 'assign', icon: '👤', label: 'Assign recruiter', onClick: () => setBulkKind('assign') },
                may.tlCheck && { key: 'tlcheck', icon: '✅', label: 'TL check', onClick: () => setBulkKind('tlcheck') },
                may.stage && { key: 'stage', icon: '➡️', label: 'Move step', onClick: () => setBulkKind('stage') },
                may.addToJob && { key: 'addToJob', icon: '➕', label: 'Add to requirement', onClick: () => setBulkKind('addToJob') },
                waMayUse(waCfg, 'candidate') && { key: 'waopt', icon: '✔', label: 'Mark opted in', onClick: () => setWaOpt({ ids: selectedCandidateIds }) },
                mayExportSel && { key: 'download', icon: '⬇', label: 'Download', onClick: exportSelected },
              ].filter(Boolean)}
              also={[
                rcsMay && { key: 'rcs', icon: '💬', label: 'Send RCS', onClick: () => setRcsSend({ ids: selectedCandidateIds }) },
                // one schedule per candidate (one-time or recurring); the BDE side sees only the numbers, so it is not offered there
                may.schedMsg && { key: 'schedmsg', icon: '🕒', label: 'Schedule a message', onClick: () => setSchedMsg({ candidates: selectedItems.map((x) => ({ id: x.id, name: x.name, applicationId: x.latestApplicationId || x.rowId || null })) }) },
                may.interview && { key: 'interview', icon: '📅', label: 'Schedule interview', onClick: () => setBulkKind('interview') },
                may.hold && { key: 'hold', icon: '⏸', label: 'Put on hold', onClick: () => setBulkKind('hold') },
                may.reject && { key: 'reject', icon: '✖', label: 'Reject', danger: true, onClick: () => setBulkKind('reject') },
              ].filter(Boolean)}
              note={[selectNote, bulkMsg && bulkMsg.text].filter(Boolean).join(' ') || null}
            />
          )}

          {aiCallIds && <AiCallDialog applicationIds={aiCallIds} onClose={() => setAiCallIds(null)} onDone={() => { reload(); }} />}
          {!onBoard && loadError && <div className="error-text">{loadError}</div>}
          {!onBoard && (
          <>
          <PhoneCards rows={rows} onOpen={openRow} fresh={!!fresh} loading={loading} selected={selected} onToggle={toggleRow} contactOf={reach.one ? personOfRow : null} onLogged={reload} user={user} reload={reload} />
          <div className={`tbl-wrap tbl-fit cpl-tablewrap${loading ? ' cpl-loading' : ''}`}>
            <table className={`cpl-table${isSimple ? ' is-simple' : ''}${selected.size ? ' has-sel' : ''}`}>
              {isSimple && (
                <colgroup>
                  <col style={{ width: 36 }} />
                  {shownCols.map((col) => <col key={col.id} style={{ width: SIMPLE_W[col.id] }} />)}
                  {reach.one && <col style={{ width: 250 }} />}
                </colgroup>
              )}
              <thead>
                <tr>
                  <th className="cpl-sticky cpl-sticky-0" style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select this page" checked={pageAllOn} onChange={(e) => togglePage(e.target.checked)} />
                  </th>
                  {shownCols.map((col) => (
                    <th key={col.id} className={col.id === 'candidate' ? 'cpl-sticky cpl-sticky-1' : (NUM_COLS.has(col.id) ? 'cpl-num' : undefined)}>
                      {col.sort
                        ? (
                          <button type="button" className={`cpl-th${sort.key === col.sort ? ' is-on' : ''}`} onClick={() => sortBy(col.sort)}>
                            {tr(col.label)}
                            <span aria-hidden="true">{sort.key === col.sort ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}</span>
                          </button>
                        )
                        : tr(col.label)}
                      {col.tip && <Help text={col.tip} />}
                    </th>
                  ))}
                  {reach.one && <th className="rch-sticky-right">Contact</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className={`row-link${drawer && drawer.applicationId === c.id ? ' cpl-row-open' : ''}`} onClick={() => openRow(c)}>
                    <td className="cpl-sticky cpl-sticky-0" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${c.name} — ${c.requirementTitle || ''}`} checked={selected.has(c.id)} onChange={() => toggleRow(c)} />
                    </td>
                    {shownCols.map((col) => <Cell key={col.id} col={col.id} c={c} ctx={cellCtx} onOpen={() => openRow(c)} />)}
                    {reach.one && <td className="rch-sticky-right" onClick={(e) => e.stopPropagation()}><ReachRowButtons person={personOfRow(c)} onLogged={reload} /><FollowUpsRowButton candidateId={c.candidateId} applicationId={c.id} name={c.name} onClosed={reload} /><WaButton entityType="candidate" id={c.candidateId} name={c.name} hasNumber={'phone' in c ? !!c.phone : undefined} applicationId={c.id} /></td>}
                  </tr>
                ))}
                {!loading && fresh && rows.length === 0 && (
                  <tr>
                    <td colSpan={shownCols.length + 2} style={{ padding: 0 }}>
                      {chips.some((ch) => ch.value) || quick
                        ? (
                          <EmptyState
                            compact
                            icon="🔍"
                            title={wideSearch ? 'No candidate found.' : quick ? `Nothing in ${(QUICK.find((x) => x[0] === quick) || [])[1]} right now.` : 'No applications match these filters.'}
                            hint={wideSearch ? 'Check the spelling, or try the phone number.' : quick ? (defs[quick] || '') : 'Try removing a filter, or switch to the All tab.'}
                            action={<button type="button" className="btn btn-sm" onClick={clearAll}>Clear all filters</button>}
                          />
                        )
                        : (
                          <EmptyState
                            compact
                            icon={tier === 'recruiter' ? '🎉' : '🗂️'}
                            title={`No applications in ${(PIPE_SUBS.find((v) => v.id === pipeSub) || {}).label || 'this tab'}.`}
                            hint={tier === 'recruiter' ? "Nothing here right now — you're all caught up." : 'Try another tab, or add a candidate.'}
                          />
                        )}
                    </td>
                  </tr>
                )}
                {!fresh && (
                  <tr><td colSpan={shownCols.length + 2} className="small-muted" style={{ padding: 16 }}>Loading applications…</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {fresh && (
            <ListFooter from={fresh.total ? (fresh.page - 1) * pageSize + 1 : 0} to={Math.min(fresh.page * pageSize, fresh.total)} total={fresh.total} noun={fresh.total === 1 ? 'application' : 'applications'}>
              <ServerPager total={fresh.total} page={fresh.page} pages={fresh.pages} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} noun="applications" hideCount />
            </ListFooter>
          )}
          </>
          )}
          {filters.status === 'Rejected' && rows.length > 0 && (
            <div className="notice" style={{ marginTop: 14 }}>
              Rejected people are never deleted: they stay under People, and can still be found and matched to
              other requirements. The client never sees our own reason.
            </div>
          )}
              </section>
            </div>
          </div>
          {/* Every tile, chart and shortcut: one section under the table, closed until opened (remembered per person). */}
          <InsightsFold uid={uid}>
          <KpiRow className="cv4-kpis">
            {kpiTiles.map(({ key, ...k }) => <KpiTile key={key} {...k} loading={!ov} />)}
          </KpiRow>
              {stripHidden ? (
                <div className="cv4-strip-off">
                  <button type="button" className="link-btn" onClick={() => hideStrip(false)}>Show the candidate pipeline</button>
                </div>
              ) : (
                <Panel
                  className="cv4-strip"
                  icon="trend"
                  title="Candidate pipeline"
                  sub={ov ? `Active: ${nIn(subN('active'))} (the steps before Selected) · every application moves left to right — click a number to see exactly those applications` : 'Every application moves left to right — click a number to see those applications'}
                  extra={<button type="button" className="ak-panel-link cv4-hide" title="Hide (you can show it again)" onClick={() => hideStrip(true)}>Hide ×</button>}
                >
                  <StageStrip
                    compact
                    steps={STRIP_STEPS.map((s) => {
                      const imp = s.id === 'interview' && tl ? Number(tl.importedAtInterview || 0) : 0;
                      return {
                        key: s.id, label: s.label, icon: s.icon, tone: s.tone, value: ov ? st[s.id] : null, loading: !ov, active: stepOn === s.id,
                        onClick: () => pickStep(stepOn === s.id ? '' : s.id),
                        sub: imp > 0 ? `${nIn(imp)} came from imported sheets` : null,
                        title: imp > 0 ? `${s.hint}. ${nIn(imp)} of these applications were imported from spreadsheets straight at this step: they have no "Sent to client" or "Client shortlisted" step in TeamLink.` : s.hint,
                      };
                    })}
                  />
                  <div className="cv4-outcomes">
                    <span className="cv4-outcomes-h">Not moving:</span>
                    <StageStrip
                      compact
                      steps={[
                        { key: 'hold', label: 'On hold', icon: 'pause', tone: 'amber', value: ov ? subN('hold') : null, loading: !ov, active: pipeSub === 'hold' && plainList, onClick: () => goTile('hold'), title: 'Paused on purpose. Not counted in Active.' },
                        { key: 'rejected', label: 'Rejected', icon: 'x', tone: 'red', value: ov ? subN('rejected') : null, loading: !ov, active: pipeSub === 'rejected' && plainList, onClick: () => goTile('rejected'), title: 'Closed, never deleted. Not counted in Active.' },
                        { key: 'available', label: 'Available', icon: 'users', tone: 'teal', value: ov ? subN('available') : null, loading: !ov, active: pipeSub === 'available' && plainList, onClick: () => goTile('available'), title: 'Closed for one job only. Free for another requirement.' },
                      ]}
                    />
                  </div>
                  {tl && (
                    <p className="cv4-eq" role="note">
                      {(() => { const sel = ((tl.steps || []).find((s) => s.id === 'offer') || {}).count || 0; return <><b>{`Active ${nIn(tl.active - sel)}`}</b>{` + Selected ${nIn(sel)} + Joined ${nIn(tl.joined)} + On hold ${nIn(tl.hold)} + Rejected ${nIn(tl.rejected)} + Available ${nIn(tl.available)} = `}</>; })()}
                      <b>{`All applications ${nIn(tl.applications)}`}</b>
                      {` (${nIn(tl.people)} people — one person can have several applications)`}
                      {tallyFilters > 0 && <span className="cv4-eq-note">{' · Your filters are on, so only the matching applications are counted.'}</span>}
                    </p>
                  )}
                </Panel>
              )}
              <div className="cv4-row3">
                <Panel
                  className="cv4-attn"
                  icon="alert"
                  iconTone="red"
                  title="Needs attention"
                  action={attnItems.length > 3 || attnAll ? { label: attnAll ? 'Show less' : 'View all', onClick: () => setAttnAll((x) => !x) } : null}
                >
                  <AttentionList items={attnItems} />
                </Panel>
                <Panel
                  className="cv4-topreq"
                  icon="briefcase"
                  title="Top requirements"
                  sub="Needing attention — click to filter"
                  flush
                  action={reqAttention.total > 0 && can(user, 'ats', 'requirements', 'Requirement List', 'view') ? { label: `View all ${reqAttention.total.toLocaleString('en-IN')}`, to: '/requirements' } : null}
                >
                  <TopRequirements
                    rows={reqAttention.top}
                    activeId={filters.requirementId}
                    onPick={(r) => setFilter({ requirementId: filters.requirementId === r.id ? '' : r.id })}
                  />
                </Panel>
                <Panel className="cv4-quick" icon="bolt" title="Quick actions">
                  <QuickActions items={quickItems} />
                </Panel>
              </div>
              <Panel className="cv4-insights" icon="chart" title="Candidate insights" sub="Applications by step">
                {ov ? <StageDonut slices={DONUT} centerLabel="Applications" active={donutOn} /> : <div className="ak-empty">Loading…</div>}
                {cards && (cards.people != null || cards.available != null) && (
                  <ul className="cv4-minis">
                    {cards.people != null && <li><span>People (one row each)</span><b>{Number(cards.people).toLocaleString('en-IN')}</b></li>}
                    {cards.available != null && (
                      <li>
                        <button type="button" onClick={() => openCard('available')} aria-pressed={cardOn === 'available'}>
                          <span>Available for matching</span>
                          <b>{Number(cards.available).toLocaleString('en-IN')}</b>
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </Panel>
          <div className="cv4-bottom">
            <Panel icon="trend" title="Hiring funnel" sub="Applications at each step">
              <BarList
                showShare={false}
                rows={STRIP_STEPS.map((s, i) => ({
                  key: s.id, label: s.label, value: ov ? st[s.id] : 0, tone: ['blue', 'violet', 'green', 'amber', 'pink', 'teal', 'green'][i], onClick: () => pickStep(stepOn === s.id ? '' : s.id),
                }))}
              />
            </Panel>
            <Panel icon="pin" title="Applications by location" sub="In this list — click to filter">
              <BarList rows={topFacet(facets.location, 5).map((o) => ({ key: o.value, label: o.label || o.value, value: Number(o.count), onClick: () => setFilter({ location: filters.location === o.value ? '' : o.value }) }))} />
            </Panel>
            {show.source ? (
              <Panel icon="send" title="Applications by source" sub="In this list — click to filter">
                <BarList rows={topFacet(facets.source, 5).map((o) => ({ key: o.value, label: sourceLabel(o.value), value: Number(o.count), onClick: () => setFilter({ source: toggleCsv(filters.source, o.value) }) }))} />
                <button type="button" className="link-btn" style={{ marginTop: 6 }} onClick={() => goMain('sources')}>See people by source and date →</button>
              </Panel>
            ) : (
              <Panel icon="building" title="Applications by client" sub="In this list — click to filter">
                <BarList rows={topFacet(facets.clientId, 5).map((o) => ({ key: o.value, label: o.label || o.value, value: Number(o.count), onClick: () => setPageFilters({ ...pfValue, clientId: filters.clientId === o.value ? '' : o.value }) }))} />
              </Panel>
            )}
          </div>
          </InsightsFold>
        </>
      )}
      <div className="cv4-tips">
        <FirstTips uid={uid} page="candidates" tips={CAND_TIPS} />
      </div>
    </div>
  );
}

// One table cell, by column id — the header and the body both walk
// visibleCols, so a column chooser change can never misalign them.
const dash = <span className="small-muted">—</span>;

// Fit % with its four chips (Resume · AI · Location · Salary): asked from the server for the rows on screen only.
// While it loads (or when nothing can be shown) the stored number is shown as before.
function FitCell({ row }) {
  const b = useFitBreakdown(row.latestApplicationId || row.applicationId || null);
  if (b) return <div className="fb-cell"><div className="fb-main">{b.restricted ? `about ${b.total}%` : `${b.total}%`}</div><FitBreakdown b={b} compact showTotal={false} /></div>;
  // NISH: a person on no requirement shows their best open-requirement Fit, and which job that is
  if (row.fitOpenPct != null && row.fitBest) return <b title={`Best fit among the open requirements: ${row.fitBest.reqCode ? `${row.fitBest.reqCode} · ` : ''}${row.fitBest.title} (not added yet)`}>{`${row.fitOpenPct}%`}</b>;
  return row.matchScore != null ? <b>{`${row.matchScore}%`}</b> : dash;
}
// "Nil", "NA", "As per norms" … are not figures: the Salary cell shows a dash instead.
const MONEY_FILLER = /^(nil|nill|na|n\.a\.?|n\/a|none|null|no|not applicable|not disclosed|as per (the )?(company |industry )?(norms?|standards?)|-+|—|0)$/i;
const cleanMoney = (v) => { const t = String(v == null ? '' : v).trim(); return t && !MONEY_FILLER.test(t) ? t : null; };
// "Came on": the day the person came to us, and "only people with a real arrival date".
function CameOnFilter({ filters, setFilter }) {
  const real = 'fromSheet,sheet,applied,entered';
  const kind = filters.cameKind || '';
  return (
    <>
      <DateRangeFilter label="Came on" title="The day the person came to us" from={filters.cameFrom || ''} to={filters.cameTo || ''} onChange={({ from, to }) => setFilter({ cameFrom: from, cameTo: to })} />
      <FBox label="Came-on date" title="Leave out people whose only date is the day an import loaded them">
        <select value={kind} onChange={(e) => setFilter({ cameKind: e.target.value })}>
          <option value="">Any kind of date</option>
          <option value={real}>Real dates only</option>
          {kind && kind !== real && <option value={kind}>{kind === 'imported' ? 'Only an import date' : 'As picked'}</option>}
        </select>
      </FBox>
    </>
  );
}

// Under the Joined step chip: "Joined · 12 Oct 2026" (small grey), or "Joined · date not recorded". Never blank, never today's date.
// Not shown in the Joined list itself (the Joining date column sits right beside the step there).
function JoinedLine({ c, ctx }) {
  if (!['JOINED', 'HIRED'].includes(c.currentStage) || (ctx && ctx.joinedTab)) return null;
  // (People list: when the date on the row belongs to ANOTHER application, this shown one has no day of its own.)
  const day = c.joinedOther ? null : c.joiningDay;
  const text = `Joined · ${day ? shortDmy(day) : 'date not recorded'}`;
  return <div className="small-muted cpl-joinedline" style={{ fontSize: 11.5, marginTop: 3 }} title={day ? 'The day this person joined' : 'No joining day is on file for this person'}>{text}</div>;
}
// People list: the person joined on a DIFFERENT application than the one shown - say when, and where ("Joined 12 Oct 2026 (Requirement X, Client Y)").
function JoinedElsewhere({ c }) {
  const o = c.joinedOther;
  if (!o || !o.day) return null;
  const where = [o.requirementTitle, o.clientName].filter(Boolean).join(', ');
  return <div className="small-muted cpl-joinedline" style={{ fontSize: 11.5, marginTop: 3 }} title={`Joined on another application: ${where}`}>{`Joined ${shortDmy(o.day)}${where ? ` (${where})` : ''}`}</div>;
}

// "Joined between": the first and the last day the person joined (the Joining date column).
function JoinedOnFilter({ filters, setFilter }) {
  return <DateRangeFilter label="Joined between" title="The day the person joined (the Joining date column)" from={filters.joinedFrom || ''} to={filters.joinedTo || ''} onChange={({ from, to }) => setFilter({ joinedFrom: from, joinedTo: to })} />;
}

// Education: which team the profile belongs to (its seat: EDU-1..5 Team A, EDU-6..10 Team B). Both Education TLs see both teams,
// so the team is shown on the row (founder 2026-11-28).
function EduTeamChip({ team }) {
  if (!team) return null;
  return <span className={`cpl-eduteam ${team === 'Team A' ? 'is-a' : 'is-b'}`} title={`Education ${team} profile`}>{team}</span>;
}

function Cell({
  col, c, onOpen, ctx,
}) {
  switch (col) {
    case 'candidate':
      if (ctx && ctx.simple) {
        const job = ctx.showJob && c.requirementTitle ? `${c.requirementTitle}${c.clientName ? ` · ${c.clientName}` : ''}` : c.code;
        return (
          <td className="cpl-sticky cpl-sticky-1 cpl-cand">
            <div className="cpl-s-top">
              <span className="avatarsm" data-tone={avatarTone(c.name)}>{initials(c.name)}</span>
              <span className="cpl-cand-name" title={c.name}>{c.name}</span>
            </div>
            <div className="small-muted cpl-s-line" title={job}>{job}{c.applicationsCount > 1 ? ` · ${c.applicationsCount} applications` : ''}</div>
            {/* THE NAME FIRST (founder 2026-12-07: "names kanipinchatledhu"): the Rejected 1× / Team A chips sat beside the name and cut it to
                "k B..."; they now sit on their own line under the job, and the name gets the whole width (two lines when long) */}
            <div className="cpl-s-line cpl-s-tags">
              <RejectedBadge row={c} minTimes={ctx.rejectedTab ? 2 : 1} />
              <EduTeamChip team={c.eduTeam} />
              {c.dup && <DupChip dup={c.dup} candidateId={c.candidateId || c.id} onChanged={ctx.reload} />}
              <ScreenChip s={c.screening} />
            </div>
          </td>
        );
      }
      return (
        <td className="cpl-sticky cpl-sticky-1 cpl-cand">
          <span className="avatarsm" data-tone={avatarTone(c.name)}>{initials(c.name)}</span>
          <span className="cpl-cand-name">{c.name}</span>
          <RejectedBadge row={c} minTimes={ctx && ctx.rejectedTab ? 2 : 1} />
          <DupChip dup={c.dup} candidateId={c.candidateId || c.id} onChanged={ctx && ctx.reload} />
          <ScreenChip s={c.screening} />
          <EduTeamChip team={c.eduTeam} />
          <div className="small-muted cviews-code">
            {/* v3: the job this row is about, when the Job column is off. */}
            {ctx && ctx.showJob && c.requirementTitle ? `${c.requirementTitle}${c.clientName ? ` · ${c.clientName}` : ''}` : c.code}
            {c.applicationsCount > 1 && <span title="This person applied to other requirements too — see the People tab">{` · ${c.applicationsCount} applications`}</span>}
          </div>
        </td>
      );
    // --- ATS layout v3 columns ---
    case 'skills': {
      const sk = String(c.skills || '').split(',').map((s) => s.trim()).filter(Boolean);
      return (
        <td className="cviews-skills" title={sk.join(', ') || undefined}>
          {sk.length ? <>{sk.slice(0, 3).join(', ')}{sk.length > 3 && <span className="small-muted">{` +${sk.length - 3}`}</span>}</> : dash}
        </td>
      );
    }
    case 'experience': return <td className="cpl-nowrap cpl-num">{c.experienceYears != null ? `${c.experienceYears} yrs` : dash}</td>;
    case 'ctc':
      return (
        <td className="cpl-nowrap" title={[c.currentSalary && `Now: ${c.currentSalary}`, c.expectedSalary && `Wants: ${c.expectedSalary}`].filter(Boolean).join('\n') || undefined}>
          {c.currentSalary || dash}
          {c.expectedSalary && <div className="small-muted" style={{ fontSize: 11 }}>{`wants ${c.expectedSalary}`}</div>}
        </td>
      );
    case 'salary': {
      const now = cleanMoney(c.currentSalary);
      const want = cleanMoney(c.expectedSalary);
      return (
        <td className="cpl-salary" title={[now && `Now ${now}`, want && `Wants ${want}`].filter(Boolean).join('\n') || undefined}>
          {now && <div className="cpl-s-line">{`Now ${now}`}</div>}
          {want && <div className="cpl-s-line small-muted">{`Wants ${want}`}</div>}
          {!now && !want && !c.salaryFit && dash}
          {c.salaryFit && (
            <div className="cpl-s-fit">
              <SalaryFitChips fit={c.salaryFit} compact onAdd={c.salaryFit.prompt === 'Add salary' && ctx && ctx.onAddSalary ? () => ctx.onAddSalary(c) : undefined} />
            </div>
          )}
        </td>
      );
    }
    case 'salaryFit':
      return (
        <td className="cpl-nowrap">
          {c.salaryFit ? <SalaryFitChips fit={c.salaryFit} compact onAdd={c.salaryFit.prompt === 'Add salary' && ctx && ctx.onAddSalary ? () => ctx.onAddSalary(c) : undefined} /> : dash}
        </td>
      );
    case 'notice': return <td className="cell-muted cpl-nowrap">{c.noticePeriod || '—'}</td>;
    case 'requirement':
      return (
        <td className="cviews-req">
          {c.requirementTitle || dash}
          {ctx && ctx.showClient && c.clientName && <div className="small-muted" style={{ fontSize: 11.5 }}>{c.clientName}</div>}
          {c.reqCode && <div className="small-muted" style={{ fontSize: 11 }}>{c.reqCode}</div>}
        </td>
      );
    case 'lastContact':
      if (LastContactCell) return <td className="cpl-nowrap"><LastContactCell row={c} /></td>;
      return (
        <td className="cpl-nowrap" title={c.lastContactAt ? [c.lastContactMode, c.lastContactBy && `by ${c.lastContactBy}`].filter(Boolean).join(' ') : 'Nobody has contacted this person from the app yet'}>
          {c.lastContactAt
            ? <>{agoText(c.lastContactAt)}{c.lastContactMode && <div className="small-muted" style={{ fontSize: 11 }}>{c.lastContactMode}</div>}</>
            : <span className="cviews-late">Never</span>}
        </td>
      );
    case 'fit':
      return <td><FitCell row={c} /></td>;
    case 'client':
      return (
        <td className="cell-muted cviews-client">
          {c.internal
            ? (
              <>
                <span className="cviews-type" title="TeamLink's own opening — the internal hiring chain">Internal</span>
                <div className="small-muted" style={{ fontSize: 11 }}>TeamLink</div>
              </>
            )
            : (c.clientName || '—')}
        </td>
      );
    // --- The Rejected tab (rejections, spec 2026-10-03 §A1) ---
    case 'rjjob':
      return (
        <td className="cviews-req">
          {c.requirementTitle || dash}
          <div className="small-muted" style={{ fontSize: 11 }}>{c.internal ? 'TeamLink internal' : (c.clientName || '—')}</div>
        </td>
      );
    case 'rjby': {
      const r = c.rejection || {};
      const dnu = r.kind === 'do_not_use';
      return (
        <td className="cpl-nowrap">
          {r.byLabel || r.sideLabel || <span className="small-muted">Not recorded</span>}
          {dnu && <div><span className={`rjx-badge${r.dnuStatus === 'Pending' ? ' is-wait' : ''}`} style={{ marginLeft: 0 }}>{r.dnuStatus === 'Approved' ? 'Do not use' : r.dnuStatus === 'Pending' ? 'Do not use asked' : 'Do not use declined'}</span></div>}
        </td>
      );
    }
    case 'rjreason': {
      const r = c.rejection || {};
      return (
        <td style={{ maxWidth: 260 }} title={[r.detail, r.fromStage && `Rejected at ${r.fromStage}`].filter(Boolean).join('\n') || undefined}>
          {r.reason || <span className="small-muted">Not recorded</span>}
          {r.detail && <div className="small-muted" style={{ marginTop: 2, lineHeight: 1.35 }}>{String(r.detail).length > 90 ? `${String(r.detail).slice(0, 90)}…` : r.detail}</div>}
        </td>
      );
    }
    case 'rjdate': return <td className="cell-muted cpl-nowrap">{c.rejection && c.rejection.at ? shortDate(c.rejection.at) : '—'}</td>;
    case 'rjfit': return <td style={{ maxWidth: 260, fontSize: 12.5 }}><StillFits candidateId={c.candidateId} /></td>;
    case 'department': return <td className="cell-muted cpl-nowrap">{c.requirementDepartment || '—'}</td>;
    case 'section': return <td className="cell-muted cpl-nowrap">{c.section || '—'}</td>;
    case 'stage':
      if (ctx && ctx.simple) {
        const live = ['Active', 'Hold'].includes(c.pipelineStatus);
        const note = c.stageKey === 'feedback_pending' ? 'Waiting for feedback' : (c.rejection ? `by ${c.rejection.sideLabel}` : null);
        return (
          <td>
            {c.currentStage
              ? (
                <>
                  <div className="cpl-s-chipbox"><StatusChip status={c.stageGroupLabel}>{c.stageDetailLabel || c.currentStageLabel || c.stageGroupLabel}</StatusChip></div>
                  {note && <div className="small-muted cpl-s-line" title={note}>{note}</div>}
                  <JoinedLine c={c} ctx={ctx} />
                  {live && <div className={`small-muted cpl-s-line${!c.lastContactAt || c.lastContactDays >= 7 ? ' cviews-late' : ''}`} style={{ fontSize: 11.5 }}>{`Last contact: ${agoText(c.lastContactAt)}`}</div>}
                </>
              )
              : dash}
          </td>
        );
      }
      return (
        <td>
          {c.currentStage
            ? (
              <>
                <StatusChip status={c.stageGroupLabel}>{ctx && ctx.simple ? (c.stageDetailLabel || c.currentStageLabel || c.stageGroupLabel) : (c.currentStageLabel || c.stageGroupLabel)}</StatusChip>
                {c.stageKey === 'feedback_pending' && <div className="small-muted" style={{ marginTop: 3 }}>Waiting for feedback</div>}
                <JoinedLine c={c} ctx={ctx} />
                {c.rejection && (
                  <div className="small-muted" style={{ marginTop: 3 }} title={[c.rejection.reason, c.rejection.detail, c.rejection.by && `Recorded by ${c.rejection.by}`].filter(Boolean).join('\n')}>
                    {`by ${c.rejection.sideLabel}`}
                  </div>
                )}
                {/* v3: Status + last contact in one cell. */}
                {ctx && ctx.contactInStatus && ['Active', 'Hold'].includes(c.pipelineStatus) && (
                  <div className={`small-muted cpl-lc${!c.lastContactAt || c.lastContactDays >= 7 ? ' cviews-late' : ''}`} style={{ marginTop: 3 }}>
                    {`Last contact: ${agoText(c.lastContactAt)}`}
                  </div>
                )}
              </>
            )
            : dash}
        </td>
      );
    case 'owner': {
      const chain = [
        c.requirementDepartment, c.section, c.tlName && `Team lead ${c.tlName}`,
        c.recruiterName && `Recruiter ${c.recruiterName}`, c.bdeName && `Client manager ${c.bdeName}`,
      ].filter(Boolean);
      const live = ['Active', 'Hold'].includes(c.pipelineStatus);
      return (
        <td title={['Department', 'Section', 'Team lead', 'Recruiter', 'Client manager (BDE)'].map((k, i) => `${k}: ${[c.requirementDepartment, c.section, c.tlName, c.recruiterName, c.bdeName][i] || '—'}`).join('\n')}>
          {live && c.owner && c.owner !== '—' ? <b style={{ fontWeight: 600 }}>{c.owner}</b> : (live ? <span className="small-muted" title="Nobody is named for this step. Assign the requirement, or set a follow-up.">No one named</span> : dash)}
          {live && c.ownerRole && c.ownerRole !== '—' && <div className="small-muted cpl-own">{c.waitingOn ? `${c.ownerRole} · waiting on the client` : c.ownerRole}</div>}
          {!live && chain.length > 0 && <div className="small-muted cpl-own">{chain.join(' · ')}</div>}
        </td>
      );
    }
    case 'next':
      return <NextCell c={c} ctx={ctx} onOpen={onOpen} />;
    case 'due': {
      const live = ['Active', 'Hold'].includes(c.pipelineStatus);
      if (!live) return <td className="cell-muted">—</td>;
      if (!c.dueDate) {
        return (
          <td className="cell-muted" title="No due date yet. Moving the step or adding a follow-up sets one.">
            <span className="small-muted">No due date</span>
          </td>
        );
      }
      return (
        <td className="cpl-nowrap" title={c.dueSource === 'follow-up' ? 'Due date of the open follow-up' : `Days allowed for this step — started ${c.stageEnteredAt ? protoDate(c.stageEnteredAt) : ''}`}>
          <span className={c.dueStatus === 'overdue' ? 'cviews-late' : undefined}>{dueLabel(c.dueDate)}</span>
          {c.dueStatus === 'overdue' && <div><StatusChip status="Late" /></div>}
          {c.dueStatus === 'due_today' && <div className="small-muted" style={{ fontSize: 11 }}>due today</div>}
        </td>
      );
    }
    case 'ivdate': return <td className="cell-muted cpl-nowrap">{c.feedback && c.feedback.interviewDate ? protoDate(c.feedback.interviewDate) : '—'}</td>;
    case 'waiting':
      return (
        <td className="cpl-nowrap">
          {c.feedback && c.feedback.daysWaiting != null
            ? <b className={c.feedback.daysWaiting > 3 ? 'cviews-late' : undefined}>{`${c.feedback.daysWaiting} day${c.feedback.daysWaiting === 1 ? '' : 's'}`}</b>
            : '—'}
        </td>
      );
    case 'followup':
      return (
        <td className="cell-muted">
          {c.followUp
            ? (
              <>
                <StatusChip status={c.followUp.status}>{c.followUp.status === 'Overdue' ? 'Late' : c.followUp.status === 'Due Today' ? 'Due today' : c.followUp.status}</StatusChip>
                <div className="small-muted" style={{ marginTop: 3 }}>
                  {`due ${protoDate(c.followUp.dueDate)}`}
                  {c.followUp.daysOverdue > 0 && ` · ${c.followUp.daysOverdue}d late`}
                </div>
              </>
            )
            : (
              <span className="small-muted">
                {c.followUpNeed === 'required' && <b className="fu-needed">Needs a follow-up</b>}
                {c.followUpNeed === 'optional' && 'Optional'}
                {(!c.followUpNeed || c.followUpNeed === 'none') && 'Not required'}
              </span>
            )}
        </td>
      );
    case 'status':
      return (
        <td>
          {c.pipelineStatus ? <StatusChip status={c.pipelineStatus} /> : dash}
          {c.rejection && (
            <div className="small-muted" style={{ marginTop: 4, maxWidth: 200, lineHeight: 1.35 }} title={[c.rejection.detail, c.rejection.fromStage && `Rejected at ${c.rejection.fromStage}`, c.rejection.by && `Recorded by ${c.rejection.by}`].filter(Boolean).join('\n')}>
              <b style={{ color: 'var(--ink)' }}>by {c.rejection.sideLabel}</b>
              {c.rejection.reason && <> · {c.rejection.reason}</>}
            </div>
          )}
        </td>
      );
    case 'recruiter':
      return <td className="cell-muted cpl-nowrap">{c.recruiterName || '—'}{c.positionCode && <div className="small-muted">{c.positionCode}</div>}</td>;
    case 'tl': return <td className="cell-muted cpl-nowrap">{c.tlName || '—'}</td>;
    case 'bde': return <td className="cell-muted cpl-nowrap">{c.bdeName || '—'}</td>;
    case 'interview': return <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{c.interviewAt ? new Date(c.interviewAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).replace(',', '') : '—'}</td>;
    case 'joining': {
      const joined = c.pipelineStatus === 'Joined' || ['JOINED', 'HIRED'].includes(c.currentStage);
      return <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{c.joiningDay ? shortDmy(c.joiningDay) : (joined ? 'Not recorded' : (c.joiningPlanned ? `${shortDmy(c.joiningPlanned)} (planned)` : dash))}</td>;
    }
    case 'applied': return <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{protoDate(c.appliedDate || c.createdAt)}</td>;
    case 'activity': return <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{c.lastActivityAt ? dateTime(c.lastActivityAt) : '—'}</td>;
    case 'location': return <td className="cell-muted">{c.location || '—'}</td>;
    case 'source': {
      // ONE short cell: "Naukri · 12 Oct (1 day ago)"; unknown reads "Not recorded", an import day reads "Imported 23 Sep".
      const sc = sourceCame(c);
      const k = c.sourceKey || c.source;
      // ADDED IN THE LAST 2 DAYS SAYS SO (founder 2026-12-08: "kothaga add ayina profiles anni paina ney vundali"): the list puts a row added in the
      // last 48 hours on top, but a person who came long ago and was put on a new requirement today read "1 Oct (2 months ago)" and looked old
      const addedMs = c.requirementId && c.createdAt ? new Date(c.createdAt).getTime() : 0;
      const fresh = addedMs && Date.now() - addedMs < 48 * 3600e3 && addedMs <= Date.now() + 60e3;
      const addedWord = fresh ? (() => {
        const day = (t) => new Date(t + 330 * 60000).toISOString().slice(0, 10);
        const d = day(addedMs);
        const when = d === day(Date.now()) ? 'today' : (d === day(Date.now() - 86400000) ? 'yesterday' : shortDmy(d));
        return `Added ${when}, ${new Date(addedMs).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`;
      })() : null;
      return (
        <td className={`cell-source${k === IMPORTED_SOURCE ? ' is-unknown' : ''}`} title={addedWord ? `${addedWord} to this requirement. ${sc.title || ''}` : sc.title}>
          {addedWord && <div className="cpl-added" style={{ color: 'var(--green, #067647)', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' }}>{addedWord}</div>}
          {k ? (
            <>
              <span className="cpl-chip">{sc.src}</span>
              {sc.when && <div className={`small-muted cpl-came${sc.imported ? ' is-imported' : ''}`}>{addedWord ? `came first ${sc.when}` : sc.when}</div>}
            </>
          ) : (addedWord ? null : dash)}
        </td>
      );
    }
    case 'phone': return <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{c.phone || '—'}{c.phone ? <CallButton candidateId={c.candidateId || c.id} applicationId={c.candidateId ? c.id : undefined} name={c.name} compact /> : null}</td>;
    default: return <td />;
  }
}

// B7: "Partner: <name> · yours till <date>" — a person an agency / freelancer sent.
function PartnerBadge({ p }) {
  if (!p) return null;
  const until = p.until ? new Date(`${p.until}T00:00:00`) : null;
  const live = until && until >= new Date();
  return (
    <span
      title={until ? (live ? `Owned by partner ${p.name} until ${p.until}` : `Partner ${p.name}'s ownership ended ${p.until}`) : `Sent by partner ${p.name}`}
      style={{ display: 'inline-block', marginLeft: 6, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: live ? 'var(--blue-tint)' : 'var(--line-soft)', color: live ? 'var(--blue)' : 'var(--ink-soft)', whiteSpace: 'nowrap' }}
    >
      Partner: {p.name}{p.until ? ` · ${live ? 'till' : 'ended'} ${shortDate ? shortDate(p.until) : p.until}` : ''}
    </span>
  );
}

// ON A PHONE: one card per row instead of the wide table (CSS swaps them).
function PhoneCards({
  rows, onOpen, fresh, loading, selected = null, onToggle = null, contactOf = null, onLogged = null, user = null, reload = null,
}) {
  return (
    <div className="cpl-cards" aria-label="Candidates">
      {rows.map((c) => (
        <div key={c.id} className="cpl-cardwrap">
        <button type="button" className="cpl-card" onClick={() => onOpen(c)}>
          <span className="cpl-card-top">
            <span className="avatarsm" data-tone={avatarTone(c.name)}>{initials(c.name)}</span>
            <b>{c.name}</b>
            {c.currentStage && <StatusChip status={c.stageGroupLabel}>{c.currentStageLabel || c.stageGroupLabel}</StatusChip>}
          </span>
          <span className="cpl-card-line">{[c.requirementTitle, c.clientName].filter(Boolean).join(' · ') || 'No requirement yet'}</span>
          {['JOINED', 'HIRED'].includes(c.currentStage) && (
            <span className="cpl-card-line small-muted">{`Joined · ${(c.joinedOther ? null : c.joiningDay) ? shortDmy(c.joiningDay) : 'date not recorded'}`}</span>
          )}
          {c.joinedOther && c.joinedOther.day && (
            <span className="cpl-card-line small-muted">{`Joined ${shortDmy(c.joinedOther.day)}${[c.joinedOther.requirementTitle, c.joinedOther.clientName].filter(Boolean).length ? ` (${[c.joinedOther.requirementTitle, c.joinedOther.clientName].filter(Boolean).join(', ')})` : ''}`}</span>
          )}
          {c.partner && <span className="cpl-card-line"><PartnerBadge p={c.partner} /></span>}
          <span className="cpl-card-line small-muted">
            {[c.sourceKey ? sourceCame(c).text : null, c.owner && c.owner !== '—' ? `With ${c.owner}` : null, `Last contact: ${agoText(c.lastContactAt)}`, c.matchScore != null ? `Fit ${c.matchScore}%` : null].filter(Boolean).join(' · ')}
          </span>
          {c.nextAction && c.nextAction !== '—' && <span className={`cpl-card-next${c.dueStatus === 'overdue' ? ' is-late' : ''}`}>{`Next: ${c.nextAction}${c.dueStatus === 'overdue' ? ' (late)' : ''}`}</span>}
        </button>
        {c.dup && <div className="rch-card-foot"><DupChip dup={c.dup} candidateId={c.candidateId || c.id} /></div>}
        {/* Only the BDE books an interview: a Recruiter / TL asks the client manager (same as the table's Next column). */}
        {user && ['Active', 'Hold'].includes(c.pipelineStatus) && (askable(user, c.currentStage, c.interviewStatus, c.internal)
          ? <div className="rch-card-foot"><AskToBook applicationId={c.id} requested={c.interviewRequest || null} onDone={() => reload && reload()} /></div>
          : (c.interviewRequest ? <div className="rch-card-foot"><InterviewRequested request={c.interviewRequest} /></div> : null))}
        {(onToggle || contactOf) && (
          <div className="rch-card-foot">
            {onToggle && contactOf && (
              <label className="rch-pickbox"><input type="checkbox" checked={!!(selected && selected.has(c.id))} onChange={() => onToggle(c)} aria-label={`Select ${c.name}`} /> Select</label>
            )}
            {contactOf && <ReachRowButtons person={contactOf(c)} labelled onLogged={onLogged} />}
            {contactOf && <WaButton entityType="candidate" id={c.candidateId} name={c.name} hasNumber={'phone' in c ? !!c.phone : undefined} applicationId={c.id} label="WhatsApp" />}
          </div>
        )}
        </div>
      ))}
      {fresh && !loading && rows.length === 0 && <div className="small-muted" style={{ padding: 12 }}>No one matches. Try removing a filter.</div>}
      {!fresh && <div className="small-muted" style={{ padding: 12 }}>Loading…</div>}
    </div>
  );
}

// the internal-hiring actions that open the in-place steps instead (offer, its answer, the joining)
const walkinRouted = (a) => !!a && (a.kind === 'prepare_offer' || (a.kind === 'link' && a.href === '/ats/offers') || (a.kind === 'popup' && a.popup === 'joined'));

// THE ONE NEXT ACTION: the move THIS login owns at this step, as one button
// that does it; anyone else sees whose move it is.
function NextCell({ c: row, ctx, onOpen }) {
  // a step saved on this row moves it on at once (founder 2026-12-05: "accepted ani pettaganey, automatic ga update avvali"); the list's
  // reload then brings the same
  const [stepNow, setStepNow] = useState(null);
  useEffect(() => { setStepNow(null); }, [row.currentStage, row.latestApplicationId]);
  const c = stepNow && stepNow !== row.currentStage ? { ...row, currentStage: stepNow, nextAction: '', pipelineStatus: stepNow === 'REJECTED' ? 'Rejected' : row.pipelineStatus } : row;
  const live = c.pipelineStatus === 'Active' || c.pipelineStatus === 'Hold';
  const acts = live && ctx ? nextActionsFor(ctx.user, c.currentStage, { stage: c.currentStage, requirement: { internal: !!c.internal } }) : [];
  const menu = ctx ? ctx.menuFor(c) : [];
  const busy = ctx && ctx.busyId === c.id;
  const stop = (e) => e.stopPropagation();
  return (
    <td className="cpl-col-next" onClick={stop}>
      <div className="cpl-next-row">
        {acts.length > 0 && acts.map((a, i) => (
          <button
            key={a.id}
            type="button"
            disabled={busy}
            className={`btn btn-sm ${i === 0 ? 'btn-primary' : 'cpl-next-alt'}`}
            title={a.kind === 'return' ? 'Back to the recruiter, with a reason' : undefined}
            onClick={() => ctx.onAct(c, a)}
          >
            {i === 0 ? `${a.label} →` : a.label}
          </button>
        ))}
        {/* Only the BDE books an interview: a Recruiter / TL whose person waits for one asks the client manager. */}
        {live && ctx && askable(ctx.user, c.currentStage, c.interviewStatus, c.internal) && (
          <AskToBook applicationId={c.id} requested={c.interviewRequest || null} onDone={() => ctx.reload && ctx.reload()} />
        )}
        {/* internal hiring: HR records the in-person interview's result (Selected / Rejected with a reason / Joined into a department) */}
        {/* (a Joined / Hired row is not "live" any more, but its HRMS login may still be to make) */}
        {(live || ['JOINED', 'HIRED'].includes(c.currentStage)) && c.internal && <WalkinResult c={c} fallback={live ? '' : (c.nextAction && c.nextAction !== '—' ? c.nextAction : '—')} hideButton={acts.some(walkinRouted)} onDone={(st) => { if (st) setStepNow(st); if (ctx && ctx.reload) ctx.reload(); }} />}
        {live && c.interviewRequest && !(ctx && askable(ctx.user, c.currentStage, c.interviewStatus, c.internal)) && <InterviewRequested request={c.interviewRequest} />}
        {acts.length === 0 && live && c.pipelineStatus === 'Hold' && (
          <button type="button" className="link-btn cpl-next" onClick={onOpen}>Review hold →</button>
        )}
        {acts.length === 0 && live && c.pipelineStatus !== 'Hold' && (
          <span className="cpl-waiting" title={c.owner && c.owner !== '—' ? `Owner: ${c.owner}` : undefined}>
            {c.nextAction || '—'}
          </span>
        )}
        {!live && !(c.internal && ['JOINED', 'HIRED'].includes(c.currentStage)) && <span className="small-muted">{c.nextAction && c.nextAction !== '—' ? c.nextAction : '—'}</span>}
        {/* No "⋯" menu on the row (simplicity checklist #11): Move step,
            Schedule, Assign, Hold and Reject are visible buttons in the
            candidate window (row click) and in the bar that appears when
            rows are ticked. */}
        {false && menu.length > 0 && <RowMenu items={menu} label={c.name} />}
      </div>
      {live && acts.length > 0 && c.nextAction && (
        <div className="small-muted cpl-sub">{c.nextAction}</div>
      )}
    </td>
  );
}

function RowMenu({ items, label }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <span className="cpl-rowmenu" ref={box}>
      <button type="button" className="cpl-rowmenu-btn" aria-label={`More actions for ${label}`} aria-expanded={open} onClick={() => setOpen((x) => !x)}>⋯</button>
      {open && (
        <span className="cpl-rowmenu-pop" role="menu">
          {items.map(([id, text, fn]) => (
            <button key={id} type="button" role="menuitem" className={`cpl-rowmenu-item${id === 'reject' ? ' is-danger' : ''}`} onClick={() => { setOpen(false); fn(); }}>
              {text}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// Server-side pager: page numbers plus rows per page (25 / 50 / 100).
function ServerPager({
  total, page, pages, pageSize, onPage, onPageSize, noun = 'rows', hideCount = false,
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const numbers = [];
  if (pages <= 7) for (let i = 1; i <= pages; i += 1) numbers.push(i);
  else if (page <= 4) numbers.push(1, 2, 3, 4, 5, '…', pages);
  else if (page >= pages - 3) numbers.push(1, '…', pages - 4, pages - 3, pages - 2, pages - 1, pages);
  else numbers.push(1, '…', page - 1, page, page + 1, '…', pages);
  return (
    <div className="pager">
      {/* With ListFooter around it, "Showing 1 to 25 of N" is already said. */}
      <div className="pager-count" hidden={hideCount && total > 0}>
        {total === 0
          ? `No ${noun}`
          : <>Showing <strong>{from.toLocaleString()}–{to.toLocaleString()}</strong> of <strong>{total.toLocaleString()}</strong> {noun}</>}
      </div>
      {pages > 1 && (
        <div className="pager-nav">
          <button type="button" className="pager-btn" disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
          {numbers.map((n, i) => (n === '…'
            // eslint-disable-next-line react/no-array-index-key
            ? <span key={`gap${i}`} className="pager-gap">…</span>
            : (
              <button key={n} type="button" className={`pager-btn${n === page ? ' active' : ''}`} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined}>
                {n}
              </button>
            )))}
          <button type="button" className="pager-btn" disabled={page === pages} onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
        </div>
      )}
      <label className="pager-size">
        Rows per page
        <Combo value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
          {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Combo>
      </label>
    </div>
  );
}

import UpdateRequestBox from './candidate/UpdateRequestBox.jsx'; // ask TL / BDE / client for an update (2026-11-30)
import { useEffect, useRef, useState } from 'react';
import api from '../api';
import SubStatusChip from './applications/SubStatusChip.jsx'; // the sub-status next to the stage (2026-11-17)
import Combo from './Combo.jsx';
import Modal from './Modal.jsx';
import ContactPanel from './ContactPanel.jsx';
import WaButton from './wa/WaButton.jsx'; // free WhatsApp quick chat
import { WaOptInToggle } from './wa/WaOptIn.jsx';
import CandidateBulkActions from './CandidateBulkActions.jsx';
import ScheduleInterview from './ScheduleInterview.jsx';
import WalkinResult, { canRecord as canRecordWalkin } from './interviews/WalkinResult.jsx'; // Selected / Rejected on TeamLink's own hiring
import TellCandidate from './ats/TellCandidate.jsx'; // "Send message to candidate" (2026-12-26)
import InterviewEditModal from './interviews/InterviewEditModal.jsx'; // reschedule / edit an interview from the profile (2026-12-02)
import StatusChip from './ui/StatusChip.jsx';
import {
  can, canMoveToStage, workflowStages, productRole,
} from '../permissions';
import {
  stageLabel, protoDate, interviewStatusLabel, stageLabelFor, isPreAtsApplication, INTERNAL_HIRE,
  HOLD_REASON_CATEGORIES, REJECTED_BY_OPTIONS, REJECTION_REASONS_BY_SIDE, REJECTION_REASON_CATEGORIES,
} from '../atsVocab';
import { STAGE_GROUPS } from '../pipelineView';
import { usePipelines, stageUsed } from '../utils/deptPipelines';
import {
  RejectFields, rejectReady, rejectPayload, EMPTY_REJECT, sendWithSameClientCheck,
} from './rejections/rejectionUi.jsx';
import StepPopup from './candidate/StepPopups.jsx';
import { SelectionMailBox } from './SelectionMailPopup.jsx'; // the Selected confirmation mail the TL sends (2026-11-04)
import ShortFeedbackForm, { NO_SHOW_REASONS } from './interviews/ShortFeedbackForm.jsx'; // the reasons of "Interview not done", the Calendar's own
import DropCandidate, { DROP, dropKind } from './candidate/DropCandidate.jsx'; // "Dropped" in Move step: reason + note
import AskToBook, { askable, InterviewRequested } from './interviews/AskToBook.jsx'; // only the BDE books: others ask the client manager
import { ctcAsk, CtcAsk, CtcAskButtons } from './CtcConfirm.jsx';
import FullDeleteButton, { mayDeleteCompletely } from './FullDeleteButton.jsx'; // Super Admin: a test person, gone from HRMS and ATS
import { ReplacementTags, WhoReplacedDialog, LinkReplacedButton } from './joindrop/ReplacementParts.jsx'; // "Replacement" is somebody's replacement: the dialog asks whose; a bare one gets a red button
import './CandidateDrawer.css';

// ---------------------------------------------------------------------------
// CANDIDATE 360° building blocks (review #2 §11, review #3 §6 §7 §16) — shared
// by the side panel (CandidateDrawer), the full page (CandidateDetail) and the
// list (Candidates) so the three can never disagree.
//
//   viewerStageRole / relevantGroups   which pipeline stages matter to THIS
//                    login (review #3 §6): Recruiter New → (AI Interview if
//                    used) → Recruiter Review → TL Review; TL Recruiter Review
//                    → TL Review → BDE / Client Review; BDE BDE Review → Client
//                    Review → Interview → Selected → Offer → Joined; Super
//                    Admin / Manager / Asst Manager / STL everything
//   nextActionsFor   the ONE next move for this login at this stage (§16):
//                    Review Candidate → · Send to TL → · Approve → / Return →
//                    · Share with Client → · Schedule →
//   PipelineSteps    the role's steps, ✓ on the completed ones; a candidate
//                    outside them still shows its real stage as a chip
//   CandidateActions [next action] [Move Stage] [Schedule Interview] [⋯] —
//                    only what the role may do; the API re-checks every move
//   AiInterviewSection / ClientFeedbackSection — two SEPARATE sections, never
//                    mixed ("AI Interview · Score 82% · Completed 27 Sep")
//   ReturnDialog     TL Return → with a reason (POST /candidates/applications/
//                    :id/return, permission-checked server-side + audited)
// ---------------------------------------------------------------------------

// --- Role-relevant stages ----------------------------------------------------
export const ROLE_GROUPS = {
  recruiter: ['new', 'ai_interview', 'recruiter_review', 'tl_review'],
  tl: ['recruiter_review', 'tl_review', 'bde_review', 'client_review'],
  bde: ['bde_review', 'client_review', 'interview', 'selected', 'offer', 'joining', 'joined'],
  client: ['client_review', 'interview', 'selected', 'offer', 'joining', 'joined'],
  // HR runs internal hiring: HR Review → Dept Head / TL → Interview → … →
  // Joining (→ HRMS). No BDE / client steps (the actual workflow, 2026-09-29).
  hr: ['new', 'ai_interview', 'recruiter_review', 'tl_review', 'interview', 'selected', 'offer', 'joining', 'joined'],
  all: STAGE_GROUPS.map((g) => g.id),
};
// Shown to a non-"all" login only when it is actually in use (count > 0 /
// the candidate took it) — "AI Interview if used".
export const OPTIONAL_GROUPS = new Set(['ai_interview']);

const GLOBAL_ROLES = ['SUPER_ADMIN', 'ADMIN'];
export function viewerAtsRole(user) {
  if (!user) return '';
  const alias = user.scopeRoles && user.scopeRoles.ats;
  return (alias && alias !== 'NONE' ? alias : productRole(user, 'ats')) || '';
}
export function viewerStageRole(user) {
  if (!user) return 'all';
  const r = viewerAtsRole(user);
  if (GLOBAL_ROLES.includes(user.role) || GLOBAL_ROLES.includes(r)) return 'all';
  if (r === 'RECRUITER') return 'recruiter';
  if (r === 'TL') return 'tl';
  if (r === 'BDE') return 'bde';
  if (r === 'CLIENT') return 'client';
  if (r === 'HR') return 'hr';
  return 'all'; // Manager / Asst Manager / STL / an admin-like custom role
}
export function relevantGroups(user) {
  return ROLE_GROUPS[viewerStageRole(user)] || ROLE_GROUPS.all;
}

// --- The one next action (§16) ------------------------------------------------
const RECRUITER_STEP = ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'];
export function mayReturn(user) {
  const r = viewerAtsRole(user);
  const lead = GLOBAL_ROLES.includes(user && user.role) || ['SUPER_ADMIN', 'ADMIN', 'TL', 'STL'].includes(r);
  return lead && canMoveToStage(user, 'RECRUITER_REVIEW');
}
export function maySchedule(user) {
  return canMoveToStage(user, 'INTERVIEW_SCHEDULED') && can(user, 'ats', 'interviews', 'Schedule Interview', 'create');
}
// [{ id, label, kind: 'move' | 'return' | 'schedule', to? }] — the first is the
// primary button. Only the moves THIS role owns at this step: a TL is not
// offered the recruiter's "Review Candidate", a recruiter not the TL's Approve.
// An application on one of TeamLink's own openings (the internal chain).
export function isInternalApp(app) {
  if (!app) return false;
  if (app.hiringType) return app.hiringType === INTERNAL_HIRE;
  const r = app.requirement || {};
  return !!r.internal || r.hiringType === INTERNAL_HIRE;
}
export function nextActionsFor(user, stage, app = null) {
  if (!stage || !user) return [];
  const role = viewerStageRole(user);
  const is = (...roles) => role === 'all' || roles.includes(role);
  const out = [];
  // STILL IN THE JOB PORTAL SCREENING: the work is on the Job Portal's
  // Applications & screening tab, ending in Send to ATS.
  // THE SCREENING AND "SEND TO ATS" BUTTONS LIVE IN THE JOB PORTAL (founder 2026-12-01: "ee buttons job portal lo vundali"): a profile
  // still being screened shows one way there from the ATS profile; the check and the send are done on the Job Portal page.
  if (app && isPreAtsApplication(app)) {
    if (is('recruiter', 'hr')) out.push({ id: 'screening', label: 'Open in Job Portal', kind: 'screening' });
    return out;
  }
  // INTERNAL HIRING: HR Review → Dept Head / TL → Interview (no BDE / client).
  if (app && isInternalApp(app)) {
    // NO "BOOK INTERVIEW" ON INTERNAL HIRING (founder 2026-12-07: "internal hiring lo, book interview option vundoddhu"): the walk-in is
    // interviewed in person on the day and HR records the outcome with the Result button (Selected / Rejected / Joined) on the candidate row.
    if (RECRUITER_STEP.includes(stage) || ['RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW'].includes(stage)) {
      // nothing to book here
    } else if (stage === 'SELECTED') {
      // THE NEXT STEP AFTER SELECTED (founder 2026-11-05: "select ayyaka, step move cheyyadaniki raavteldhu"): "Move step" cannot skip the
      // offer, so the offer is made here. HR makes it, then approves and sends it on the Offers screen (internal hiring has no TL step).
      if (is('hr', 'recruiter', 'tl') && can(user, 'ats', 'interviews', 'Offers', 'edit')) {
        if (app.offerStatus === OFFER_PREPARED) out.push({ id: 'offers', label: 'Send offer', kind: 'link', href: '/ats/offers' });
        else out.push({ id: 'prepare_offer', label: 'Prepare offer', kind: 'prepare_offer' });
      }
    } else if (stage === 'OFFER') {
      if (is('hr', 'recruiter', 'tl') && can(user, 'ats', 'interviews', 'Offers', 'view')) out.push({ id: 'offers', label: 'Offer accepted?', kind: 'link', href: '/ats/offers' });
    } else if (stage === 'OFFER_ACCEPTED') {
      if (is('hr', 'recruiter', 'tl') && can(user, 'ats', 'interviews', 'Joining', 'edit') && app.joiningStatus !== 'Dropped') out.push({ id: 'joined', label: 'Joining letter / Joined', kind: 'popup', popup: 'joined', to: 'JOINED' });
    } else if (stage === 'JOINED') {
      if (is('hr') && can(user, 'ats', 'interviews', 'Internal Hiring', 'approve')) out.push({ id: 'hrms', label: 'Add as employee', kind: 'hrms' });
    }
    return out;
  }
  // A DEPARTMENT TEAM LEAD'S OWN CHECK GOES STRAIGHT TO THE BDE (founder 2026-11-30: "a department TL verifies a profile here herself, it goes to the BDE
  // send cheyyadaniki em raavatledhu"): at the recruiter's steps a TL gets the Verify checklist, which sends to BDE Review (no TL check by
  // the same TL). Not the BDE TL.
  if ((RECRUITER_STEP.includes(stage) || ['RECRUITER_REVIEW', 'RECRUITER_APPROVED'].includes(stage)) && viewerStageRole(user) === 'tl'
    && !(user.workflow && user.workflow.bdeTl) && canMoveToStage(user, 'WITH_BDE')) {
    out.push({ id: 'tl_verify_bde', label: 'Verify & send to BDE', kind: 'popup', popup: 'verify', to: 'WITH_BDE' });
    return out;
  }
  if (RECRUITER_STEP.includes(stage)) {
    if (is('recruiter') && canMoveToStage(user, 'RECRUITER_REVIEW')) out.push({ id: 'review', label: 'Check candidate', kind: 'move', to: 'RECRUITER_REVIEW' });
  } else if (['RECRUITER_REVIEW', 'RECRUITER_APPROVED'].includes(stage)) {
    // ATS layout v3: the Verify checklist → Send to team lead.
    if (is('recruiter') && canMoveToStage(user, 'TL_REVIEW')) out.push({ id: 'send_to_tl', label: 'Verify', kind: 'popup', popup: 'verify', to: 'TL_REVIEW' });
  } else if (stage === 'TL_REVIEW') {
    // v3: one TL check window — Approve (→ BDE) / Send back (reason).
    if (is('tl') && (canMoveToStage(user, 'WITH_BDE') || mayReturn(user))) out.push({ id: 'tl_check', label: 'TL check', kind: 'popup', popup: 'tl', to: 'WITH_BDE' });
  } else if (stage === 'WITH_BDE') {
    // v3: BDE Review — Approve (→ the BDE TL, 2026-10-29) / Send back (reason).
    if (is('bde') && canMoveToStage(user, 'BDE_APPROVED')) out.push({ id: 'bde_review', label: 'BDE review', kind: 'popup', popup: 'bde', to: 'BDE_APPROVED' });
    // DIRECT BOOKING (founder 2026-12-01: clients have no login; the BDE shares on WhatsApp, the client confirms there, and "direct ga, bde ey
    // interview book cheyyochu"): the BDE books straight from here; the BDE TL is told the interview is booked (utils/interviewNotices.js).
    if (is('bde') && maySchedule(user)) out.push({ id: 'schedule', label: 'Book interview', kind: 'schedule' });
  } else if (stage === 'BDE_APPROVED') {
    // the BDE TL check (founder 2026-10-29): Approve (→ Shared with client) / Send back to the BDE (reason)
    if ((role === 'all' || (user.workflow && user.workflow.bdeTl)) && canMoveToStage(user, 'SHARED_WITH_CLIENT')) out.push({ id: 'bdetl_review', label: 'BDE TL check', kind: 'popup', popup: 'bdetl', to: 'SHARED_WITH_CLIENT' });
    if (is('bde', 'tl') && maySchedule(user)) out.push({ id: 'schedule', label: 'Book interview', kind: 'schedule' }); // direct booking (2026-12-01)
  } else if (['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'].includes(stage)) {
    // e2e gap 10: two plain buttons for the client's answer (BDE, TL, Admin).
    // Yes → Client shortlisted; No → the shared Reject window, side = Client.
    if (is('bde', 'tl') && canMoveToStage(user, 'CLIENT_SHORTLISTED')) out.push({ id: 'client_yes', label: 'Client said yes', kind: 'move', to: 'CLIENT_SHORTLISTED' });
    if (is('bde', 'tl') && canMoveToStage(user, 'REJECTED')) out.push({ id: 'client_no', label: 'Client said no', kind: 'popup', popup: 'reject_client' });
    if (is('bde', 'tl') && maySchedule(user)) out.push({ id: 'schedule', label: 'Book interview', kind: 'schedule' }); // the client said yes on WhatsApp: book at once (2026-12-01)
  } else if (stage === 'CLIENT_SHORTLISTED') {
    // Only the BDE (and the BDE TL, whose role is TL) books: maySchedule is the server's answer for this login.
    if (is('bde', 'tl') && maySchedule(user)) out.push({ id: 'schedule', label: 'Book interview', kind: 'schedule' });
  } else if (stage === 'INTERVIEW_SCHEDULED') {
    // RESCHEDULE / EDIT FROM THE ROW AND THE PROFILE (founder 2026-12-02: "reschedule button??"): the Interview Calendar's Edit window, here
    // a Recruiter (owner 2026-12-21: "recruiters ki kuda reschedule option evvu") moves the day and time of their own candidate; the rest stays with the BDE
    if (is('bde', 'tl', 'recruiter', 'hr') && (maySchedule(user) || can(user, 'ats', 'interviews', 'Schedule Interview', 'edit'))) out.push({ id: 'reschedule', label: 'Reschedule / edit interview', kind: 'ivedit' });
    else if (is('recruiter')) out.push({ id: 'reschedule', label: 'Reschedule interview', kind: 'ivedit', dateOnly: true });
  } else if (stage === 'INTERVIEW_COMPLETED') {
    // THE CLIENT'S ANSWER AFTER THE INTERVIEW (owner 2026-12-29, Dr Veena at "Interview done": "I must be able to pick Selected or Rejected or write my
    // own"). Earlier client steps have "Client said yes / no"; this step had nothing, and Selected is not a BDE step move, so the Selected / Rejected
    // form lived only on the Interview Calendar and the Feedback page. Selected = the same record as "Add client words" on the Feedback page (the
    // server moves the step); Rejected = the shared Reject window, side Client. "Write my own reason" stays in Move step.
    if (is('bde', 'tl') && app && (app.interviewAt || app.interviewStatus) && can(user, 'ats', 'interviews', 'Client Feedback', 'create')) {
      out.push({ id: 'client_selected', label: 'Client selected', kind: 'result' });
      if (canMoveToStage(user, 'REJECTED')) out.push({ id: 'client_rejected', label: 'Client rejected', kind: 'popup', popup: 'reject_client' });
    }
  } else if (stage === 'SELECTED') {
    // e2e gap 2: the offer is made here (TL approves, then it is sent) —
    // "Move step" no longer jumps to Offer.
    // CLIENT job (2026-10-13): the client makes the offer letter; the BDE records it if it came by mail, the recruiter shares it.
    if (is('recruiter', 'tl', 'bde') && can(user, 'ats', 'interviews', 'Offers', 'view')) {
      out.push({ id: 'offers', label: 'Offer letter (Offers screen)', kind: 'link', href: '/ats/offers' });
    }
  } else if (stage === 'OFFER') {
    if (is('recruiter', 'tl', 'bde') && can(user, 'ats', 'interviews', 'Offers', 'view')) out.push({ id: 'offers', label: 'Offer answer (Offers screen)', kind: 'link', href: '/ats/offers' });
  } else if (stage === 'OFFER_ACCEPTED') {
    // v3: Joined — joining date, final CTC, commission % → Accounts, through
    // the Joining checklist. Not for someone marked "Did not join".
    if (is('recruiter', 'tl') && canMoveToStage(user, 'JOINED') && can(user, 'ats', 'interviews', 'Joining', 'edit') && !(app && app.joiningStatus === 'Dropped')) out.push({ id: 'joined', label: 'Mark joined', kind: 'popup', popup: 'joined', to: 'JOINED' });
  }
  return out;
}
const OFFER_PREPARED = 'Offer being prepared';
// Offer / Offer accepted / Joined / Hired come from their own flows (Prepare
// offer → TL approves → the candidate's answer; the Joining checklist). "Move
// step" offers them only to Super Admin / Admin (data correction), and only a
// step BACK to them for everyone else (e2e gap 2).
const FLOW_RANK = {
  OFFER: 1, OFFER_ACCEPTED: 2, JOINED: 3, HIRED: 4,
};
export function moveStepAllowed(user, fromStage, toStage) {
  if (!FLOW_RANK[toStage]) return true;
  const r = viewerAtsRole(user);
  if (GLOBAL_ROLES.includes(user && user.role) || GLOBAL_ROLES.includes(r)) return true;
  // From Hold / Rejected the server knows where they were parked; it decides.
  if (['HOLD', 'REJECTED'].includes(fromStage)) return true;
  return FLOW_RANK[toStage] <= (FLOW_RANK[fromStage] || 0);
}

// --- Pipeline steps -----------------------------------------------------------
// THE ACTUAL WORKFLOW (2026-09-29), drawn per kind of hire. `groups` names
// the pipelineView group ids a step belongs to, which is what the role's
// relevant-stage list (ROLE_GROUPS) filters on.
//   Client:   Screening → Recruiter Review → TL Review → BDE Review → Client
//             Submission → Client Decision → Interview → Feedback → Selected
//             → Offer → Offer Accepted → Joining
//   Internal: Screening → HR Review → Dept Head / TL → Interview → Feedback
//             → Selected → Offer → Joining → HRMS
const SCREENING_STEP = { id: 'screening', label: 'Screening', stages: ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'], groups: ['new', 'ai_interview'] };
export const PIPELINE_STEPS = [
  SCREENING_STEP,
  { id: 'recruiter_review', label: 'Check by recruiter', stages: ['RECRUITER_REVIEW', 'RECRUITER_APPROVED'] },
  { id: 'tl_review', label: 'Check by team lead', stages: ['TL_REVIEW'] },
  { id: 'bde_review', label: 'Check by client manager', stages: ['WITH_BDE', 'BDE_APPROVED'] },
  { id: 'client_submission', label: 'Sent to client', stages: ['SHARED_WITH_CLIENT'], groups: ['client_review'] },
  { id: 'client_decision', label: 'Client decides', stages: ['CLIENT_REVIEW', 'CLIENT_SHORTLISTED'], groups: ['client_review'] },
  { id: 'interview', label: 'Interview', stages: ['INTERVIEW_SCHEDULED'], groups: ['interview'] },
  { id: 'feedback', label: 'Feedback', stages: ['INTERVIEW_COMPLETED'], groups: ['interview'] },
  { id: 'selected', label: 'Selected', stages: ['SELECTED'] },
  { id: 'offer', label: 'Offer', stages: ['OFFER'], groups: ['offer'] },
  { id: 'offer_accepted', label: 'Offer accepted', stages: ['OFFER_ACCEPTED'], groups: ['joining'] },
  { id: 'joined', label: 'Joining', stages: ['JOINED', 'HIRED'], groups: ['joined'] },
];
// INTERNAL HIRING FROM SELECTED (founder 2026-12-07: "selected daggara nunchi vundali, internal hiring lo"): a walk-in is interviewed on the day
// and HR records the Result, so the steps before Selected are one "Walk-in" step; the progress runs Selected -> Offer -> Joining -> Employee.
export const INTERNAL_PIPELINE_STEPS = [
  { id: 'walkin', label: 'Walk-in · result pending', stages: ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'], groups: ['new', 'ai_interview', 'interview'] },
  { id: 'selected', label: 'Selected', stages: ['SELECTED'] },
  { id: 'offer', label: 'Offer', stages: ['OFFER', 'OFFER_ACCEPTED'], groups: ['offer', 'joining'] },
  { id: 'joined', label: 'Joining', stages: ['JOINED'], groups: ['joined'] },
  { id: 'hrms', label: 'Employee', stages: ['HIRED'], groups: ['joined'] },
];
export function stepsFor(app) {
  return isInternalApp(app) ? INTERNAL_PIPELINE_STEPS : PIPELINE_STEPS;
}
export function stepIndexOf(stage, steps = PIPELINE_STEPS) {
  return steps.findIndex((s) => s.stages.includes(stage));
}

// Did this application use the AI interview at all?
export function usedAiInterview(app) {
  if (!app) return false;
  if (app.aiInterviewScore != null) return true;
  if (['AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED'].includes(app.stage)) return true;
  return ['Scheduled', 'Started', 'Completed', 'Manual Review Requested'].includes(app.aiInterviewStatus);
}

// Where a held / rejected application was when it stopped: the latest move
// INTO that status, read from the pipeline history.
export function pausedFrom(history, app) {
  if (!app || !['HOLD', 'REJECTED'].includes(app.stage)) return null;
  const ev = (history || []).find((h) => h.applicationId === app.id && h.toStage === app.stage && h.fromStage);
  return ev ? ev.fromStage : null;
}

// The steps this login sees, ✓ on the completed ones. With no user (or an
// "all" login) every step is drawn.
export function PipelineSteps({
  stage, pausedAt, detail, user, app,
}) {
  const role = viewerStageRole(user);
  const rel = ROLE_GROUPS[role] || ROLE_GROUPS.all;
  const paused = stage === 'HOLD' || stage === 'REJECTED';
  const all = stepsFor(app);
  const internalApp = isInternalApp(app);
  const stepIndexById = (id) => all.findIndex((s) => s.id === id);
  const at = stepIndexOf(paused ? pausedAt : stage, all);
  const steps = all.filter((s) => {
    const ids = s.groups || [s.id];
    // An internal application is drawn in full for every viewer who can open
    // it (HR, the Dept Head / TL, management) — its chain is short.
    if (!internalApp && !ids.some((id) => rel.includes(id))) return false;
    return true;
  });
  const idxs = steps.map((s) => stepIndexById(s.id));
  const outside = at >= 0 && !idxs.includes(at) ? all[at] : null;
  const before = outside && idxs.length && at < idxs[0];
  const chip = outside && (
    <span className="c360-step-out">
      <StatusChip status={outside.label} tone={paused ? (stage === 'REJECTED' ? 'red' : 'amber') : 'blue'}>
        {`Now at ${outside.label}`}
      </StatusChip>
    </span>
  );
  return (
    <div className="c360-steps" role="list" aria-label={internalApp ? 'Internal hiring progress' : 'Client hiring progress'}>
      {app && (
        <span className="c360-step-kind small-muted">
          {`${internalApp ? 'Internal hiring' : 'Client hiring'}${isPreAtsApplication(app) ? ' · new from job portal' : ''}`}
        </span>
      )}
      {before && chip}
      {steps.map((s) => {
        const i = stepIndexById(s.id);
        let cls = '';
        const done = at >= 0 && i < at;
        if (done) cls = ' is-done';
        if (i === at) cls = paused ? (stage === 'REJECTED' ? ' is-rejected' : ' is-hold') : ' is-current';
        return (
          <div key={s.id} role="listitem" className={`c360-step${cls}`} aria-current={i === at ? 'step' : undefined}>
            <span className="c360-dot" aria-hidden="true">{done ? '✓' : ''}</span>
            <span className="c360-step-label">{s.label}</span>
          </div>
        );
      })}
      {!before && chip}
      {(paused || detail) && (
        <div className="c360-steps-note">
          {paused
            ? `${stage === 'REJECTED' ? 'Rejected' : 'On hold'}${pausedAt ? ` at ${stageLabelFor(pausedAt, { internal: internalApp })}` : ''}`
            : detail}
        </div>
      )}
    </div>
  );
}

export function OwnershipGrid({ o, compact }) {
  if (!o) return null;
  // [label, name, small line under the name]. The seat (position) is shown
  // under the recruiter, where the server gives it.
  const rows = [
    ['Department', o.department],
    ['Section', o.section],
    ['Team lead', o.tl],
    ['Recruiter', o.recruiter || o.positionCode || null, o.recruiter && o.positionCode ? `Position ${o.positionCode}` : null],
    ['Client manager (BDE)', o.bde],
  ];
  return (
    <div className={`c360-own${compact ? ' is-compact' : ''}`}>
      {rows.map(([k, v, sub]) => (
        <div key={k} className="c360-own-item">
          <span>{k}</span>
          <b>
            {v || '—'}
            {sub && <small>{sub}</small>}
          </b>
        </div>
      ))}
    </div>
  );
}

const dt = (v) => (v
  ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—');
const shortDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-GB', opts);
};

export function ActivityList({ items, limit }) {
  const list = limit ? (items || []).slice(0, limit) : (items || []);
  if (!list.length) return <div className="small-muted">No activity recorded yet.</div>;
  return (
    <div className="c360-activity">
      {list.map((h, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <div key={i} className="cdw-tl">
          <span className={`cdw-tl-dot${h.kind === 'audit' ? ' is-audit' : ''}`} />
          <div style={{ minWidth: 0 }}>
            <div>
              <b>{h.who || 'System'}</b>
              {h.role ? <span className="small-muted">{` (${h.role})`}</span> : null}
              {` · ${h.what}`}
            </div>
            <div className="small-muted">
              {`${protoDate(h.when)} ${h.when ? new Date(h.when).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}`}
              {h.requirement ? ` · ${h.requirement}` : ''}
              {h.derived ? ' · from the record' : ''}
            </div>
            {h.why && <div className="small-muted c360-why">{`Why: ${h.why}`}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

// --- AI interview vs client feedback — SEPARATE (review #3 §7 §11) ----------
// The AI status has its own meaning, so its colour is given explicitly:
// Required is still owed (amber), Completed green, Expired red.
const AI_TONE = {
  Required: 'amber', Scheduled: 'blue', Started: 'amber', Completed: 'green', Expired: 'red', 'Manual Review Requested': 'amber',
};
export function aiCompletedAt(history, app) {
  if (!app) return null;
  const ev = (history || []).find((h) => h.applicationId === app.id && h.toStage === 'AI_INTERVIEW_COMPLETED');
  return ev ? ev.when : null;
}
// "AI Interview · Score 82% · Completed 27 Sep"
export function aiHeadline(app, completedAt) {
  if (!app) return null;
  const done = app.aiInterviewStatus === 'Completed' || app.aiInterviewScore != null;
  if (done) {
    return ['AI Interview', app.aiInterviewScore != null ? `Score ${app.aiInterviewScore}%` : null,
      `Completed${completedAt ? ` ${shortDate(completedAt)}` : ''}`].filter(Boolean).join(' · ');
  }
  if (!usedAiInterview(app) && !PIPELINE_STEPS.slice(0, 2).some((s) => s.stages.includes(app.stage))) {
    return 'AI Interview · Skipped — the recruiter checked them';
  }
  return `AI Interview · ${app.aiInterviewStatus || 'Required'}`;
}

export function AiInterviewSection({ app, history, bare }) {
  if (!app) return null;
  const at = aiCompletedAt(history, app);
  const status = app.aiInterviewScore != null ? 'Completed' : (app.aiInterviewStatus || 'Required');
  const body = (
    <>
      <div className="c360-ai-head">
        <b>{aiHeadline(app, at)}</b>
        <StatusChip status={status} tone={AI_TONE[status]} />
      </div>
      {app.aiInterviewFeedback && <div className="cdw-text">{app.aiInterviewFeedback}</div>}
      <div className="small-muted c360-fb-foot">AI check only. Kept apart from client feedback.</div>
    </>
  );
  if (bare) return <div className="c360-fb-card">{body}</div>;
  return (
    <section className="cdw-card c360-ai">
      <div className="cdw-label">AI Interview</div>
      {body}
    </section>
  );
}

const scoreLine = (f) => ['technical', 'communication', 'experience', 'roleFit']
  .filter((k) => f[k] != null).map((k) => `${k === 'roleFit' ? 'Role fit' : k[0].toUpperCase() + k.slice(1)} ${f[k]}/5`).join(' · ');

// "Client Interview · Pending Feedback" — the client's own decision / feedback,
// plus (internal logins) the panel's internal interview feedback.
export function ClientFeedbackSection({ app, feedbacks, internal, bare }) {
  if (!app) return null;
  const mine = (feedbacks || []).filter((f) => f.applicationId === app.id);
  const client = mine.find((f) => f.kind === 'Client');
  const inner = mine.find((f) => f.kind === 'Internal');
  const ivLabel = app.interviewStatus ? (app.interviewStatusLabel || interviewStatusLabel(app.interviewStatus, app.stage)) : null;
  const head = client
    ? `Client Interview · ${client.recommendation || 'Feedback recorded'}`
    : ivLabel ? `Client Interview · ${ivLabel}` : 'Client Interview · Not scheduled';
  const body = (
    <>
      <div className="c360-ai-head">
        <b>{head}</b>
        {client
          ? <StatusChip status={client.recommendation} />
          : ivLabel && <StatusChip status={ivLabel} />}
      </div>
      {client ? (
        <>
          {scoreLine(client) && <div className="small-muted">{scoreLine(client)}</div>}
          <div className="cdw-text">{client.overall}</div>
          <div className="small-muted c360-fb-foot">{`${client.submittedBy || 'Client'} · ${protoDate(client.createdAt)}`}</div>
        </>
      ) : (
        <>
          {app.interviewResult && <div className="cdw-kv"><span>Result</span><b>{app.interviewResult}</b></div>}
          {internal && app.interviewFeedback && <div className="cdw-text"><span className="small-muted">Interview notes (internal): </span>{app.interviewFeedback}</div>}
          {!app.interviewResult && !(internal && app.interviewFeedback) && <div className="small-muted">No client feedback recorded yet.</div>}
        </>
      )}
      {internal && inner && (
        <div className="c360-fb-card" style={{ marginTop: 8 }}>
          <div className="cdw-label">Internal interview feedback</div>
          <div className="cdw-kv"><span>Recommendation</span><StatusChip status={inner.recommendation} /></div>
          {scoreLine(inner) && <div className="small-muted">{scoreLine(inner)}</div>}
          <div className="cdw-text">{inner.overall}</div>
          <div className="small-muted c360-fb-foot">{`${inner.submittedBy || '—'} · ${protoDate(inner.createdAt)}`}</div>
        </div>
      )}
    </>
  );
  if (bare) return <div className="c360-fb-card">{body}</div>;
  return (
    <section className="cdw-card c360-client">
      <div className="cdw-label">Client Feedback</div>
      {body}
    </section>
  );
}

// Both, side by side, never averaged or mixed (the full page's Feedback tab).
export function FeedbackSplit({
  app, feedbacks, internal, history,
}) {
  if (!app) return <div className="small-muted">No application yet.</div>;
  return (
    <div className="c360-feedback">
      {internal && <AiInterviewSection app={app} history={history} bare />}
      <ClientFeedbackSection app={app} feedbacks={feedbacks} internal={internal} bare />
    </div>
  );
}

// --- TL Return → --------------------------------------------------------------
export function ReturnDialog({
  applicationId, candidateName, onClose, onDone,
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post(`/candidates/applications/${applicationId}/return`, { reason });
      if (onDone) await onDone();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send back. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Send back to recruiter — ${candidateName || 'candidate'}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" form="c360ReturnForm" className="btn btn-primary" disabled={busy || reason.trim().length < 3}>Send back</button>
        </>
      )}
    >
      <form id="c360ReturnForm" onSubmit={submit}>
        <label className="field">
          <span>Why is this candidate going back?</span>
          <textarea autoFocus rows="3" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. CTC details missing, re-check notice period" />
        </label>
        <div className="small-muted">The recruiter gets your reason and a message.</div>
        {error && <div className="error-text" style={{ marginTop: 6 }}>{error}</div>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// ACTIONS — [next action] [Move Stage] [Schedule Interview] [⋯], only what this
// login may do. Stage ownership comes from the server (user.workflow); the
// API re-checks every move.
// ---------------------------------------------------------------------------
const CLOSED = ['REJECTED', 'JOINED', 'HIRED'];
const JOIN = '__JOIN'; // "Joined" in Move to: opens the Joined window
const OWN = '__OWN'; // "Write my own reason" in Move to: a typed reason closes this requirement for the person
const NOTDONE = '__NOTDONE'; // "Interview not done" in Move to (user 2026-12-24): the Calendar's button, here too, for every login
const RES_SEL = '__RESULT_SELECTED'; // "Selected" in Move to at Interview done: opens what-the-client-said (owner 2026-12-29)
const RES_REJ = '__RESULT_REJECTED'; // "Rejected" in Move to at Interview done: opens the Reject window, side Client
const NOTDONE_AT = ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'];
const INTERVIEW_WINDOW = ['bde_review', 'client_submission', 'client_decision', 'interview', 'feedback'];
const RESULT_GIVEN = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'REJECTED', 'HOLD'];

export function CandidateActions({
  c, app, user, onChanged, onFlash, compact, noDelete = false, onLink = null,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState(null);
  const [moveOpen, setMoveOpen] = useState(noDelete); // in the one-page record the steps are open at once
  const [moveTo, setMoveTo] = useState('');
  const [own, setOwn] = useState({ by: '', why: '' });
  const [nd, setNd] = useState({ why: '', more: '', when: '' });
  const [moreOpen, setMoreOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [contact, setContact] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const [ivEdit, setIvEdit] = useState(false); // Reschedule / edit interview (2026-12-02)
  const [returning, setReturning] = useState(false);
  // ATS layout v3: Verify · TL check · BDE Review · Client response · Joined · Reject.
  const [stepPop, setStepPop] = useState(null);
  const pipelines = usePipelines(); // the steps this candidate's department does not use are not offered (2026-11-18)
  const [offerOpen, setOfferOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false); // "Client selected" at Interview done: the client's words + rating form
  const [resultError, setResultError] = useState('');
  const moreRef = useRef(null);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const close = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [moreOpen]);
  // HR'S OWN HIRING (owner 2026-12-30): the walk-in is interviewed in person, so Selected / Rejected is recorded here with the same
  // button as on the candidate list. No booking first, no team lead, no client manager. Only the logins that button is for (HR, Admin).
  const ownHire = !!app && isInternalApp(app);
  const [walkinLogin, setWalkinLogin] = useState(false);
  useEffect(() => {
    let on = true;
    if (ownHire) canRecordWalkin().then((v) => { if (on) setWalkinLogin(v); });
    return () => { on = false; };
  }, [ownHire]);

  const internal = !!(c && c.viewer && c.viewer.internal);
  if (!internal) return null;
  const stage = app ? app.stage : null;
  const appDept = app && app.requirement ? app.requirement.department : null;
  const next = stage ? nextActionsFor(user, stage, app).filter((f) => stageUsed(pipelines, appDept, f.to)) : [];
  // a candidate who reached the client is the BDE TL's: Reject, Hold and Dropped stop there for the Recruiter, TL and BDE (founder 2026-11-06)
  const pastClient = !!stage && !isInternalApp(app) && !(user.workflow && user.workflow.bdeTl) && ['recruiter', 'tl', 'bde'].includes(viewerStageRole(user)) && !['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED', 'TL_REVIEW', 'WITH_BDE', 'BDE_APPROVED', 'HOLD', 'REJECTED'].includes(stage);
  const mayHold = !!stage && !pastClient && !['HOLD', ...CLOSED].includes(stage) && canMoveToStage(user, 'HOLD');
  // the exception (owner 2026-12-21): a BDE records the client's "no" while the person waits on the client's answer (backend permissions.js bdeRecordsClientNo)
  const bdeClientNo = viewerStageRole(user) === 'bde' && ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW', 'CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(stage);
  const mayReject = !!stage && (!pastClient || bdeClientNo) && stage !== 'REJECTED' && canMoveToStage(user, 'REJECTED');
  const walkinNow = ownHire && walkinLogin && !!stage && !isPreAtsApplication(app) && !RESULT_GIVEN.includes(stage);
  // own hiring is never booked from "Move step" (there is no date box there, so it only failed); Selected / Interview done come from the button
  const notHere = (s) => ownHire && (s === 'INTERVIEW_SCHEDULED' || (walkinNow && (s === 'SELECTED' || (s === 'INTERVIEW_COMPLETED' && stage !== 'INTERVIEW_SCHEDULED'))));
  const otherStages = stage
    ? workflowStages(user).filter((s) => s !== stage && !['HOLD', 'REJECTED'].includes(s) && !notHere(s) && !next.some((f) => f.to === s) && moveStepAllowed(user, stage, s) && stageUsed(pipelines, appDept, s))
    : [];
  const editMaster = can(user, 'ats', 'candidates', 'Candidate Master', 'edit');
  const dKind = dropKind(app);
  const joiningEdit = can(user, 'ats', 'interviews', 'Joining', 'edit');
  const mayClose = isInternalApp(app) ? joiningEdit : (joiningEdit && canMoveToStage(user, 'JOINED'));
  const mayDrop = !!dKind && (dKind === 'reject' ? mayReject : (dKind === 'offer' ? mayClose : (mayReject || mayClose)));
  // JOINED in "Move to" (founder 2026-11-04: "move step daggara joined aney button kuda vundali"): opens the
  // Joined window (joining date, final CTC, commission -> Accounts). A client placement from Selected / Offer /
  // Offer accepted; an internal hire after the offer is accepted. Earlier steps show it greyed with why.
  const JOIN_FROM = isInternalApp(app) ? ['OFFER_ACCEPTED'] : ['SELECTED', 'OFFER', 'OFFER_ACCEPTED'];
  const mayJoinMove = !!stage && !CLOSED.includes(stage) && stage !== 'HOLD' && mayClose
    && !(app && app.joiningStatus === 'Dropped') && !next.some((f) => f.to === 'JOINED') && !otherStages.includes('JOINED');
  const joinNow = mayJoinMove && JOIN_FROM.includes(stage);
  // INTERVIEW NOT DONE: the same record as the Calendar's button (the server checks who and whose candidate as before). A new day is a
  // booking, so it is asked only of those who may move an interview (Recruiter, BDE, Admin).
  const hasInterview = !!app && !!(app.interviewAt || app.interviewStatus);
  const showNotDone = !!stage && !['HOLD', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', ...CLOSED].includes(stage)
    && (hasInterview || NOTDONE_AT.includes(stage))
    && !['CANCELLED', 'NO_SHOW', 'FEEDBACK_SUBMITTED'].includes(app && app.interviewStatus)
    && (can(user, 'ats', 'interviews', 'Interview Feedback', 'create') || can(user, 'ats', 'interviews', 'Schedule Interview', 'edit'));
  const notDoneNow = showNotDone && hasInterview;
  // the new day is offered only where the step is "Interview booked": from a client step the booking itself ("Ask the client manager to book") moves it
  const mayNewDay = stage === 'INTERVIEW_SCHEDULED' && (viewerStageRole(user) === 'recruiter' || can(user, 'ats', 'interviews', 'Schedule Interview', 'edit'));
  const notDoneReason = nd.why === 'Other' ? nd.more.trim() : [nd.why, nd.more.trim()].filter(Boolean).join(' — ');
  const resultPick = next.some((a) => a.id === 'client_selected'); // Interview done: Selected / Rejected in Move step too
  const moveList = otherStages.length > 0 || mayDrop || mayJoinMove || notDoneNow || resultPick;
  // An interview is scheduled from BDE / Client Review, or for a further round
  // after one completed — not for somebody already at Offer or Joining.
  const step = PIPELINE_STEPS[stepIndexOf(stage)];
  const mayInterview = !!stage && !!step && INTERVIEW_WINDOW.includes(step.id) && stage !== 'INTERVIEW_SCHEDULED'
    && !isInternalApp(app) && maySchedule(user) && !next.some((f) => f.kind === 'schedule');
  // A Recruiter / TL cannot book: they ask the client manager (BDE) with one plain button (components/interviews/AskToBook.jsx).
  const mayAsk = !!app && !isInternalApp(app) && askable(user, app.stage, app.interviewStatus);
  const any = next.length || mayHold || mayReject || moveList || editMaster || mayInterview || mayAsk || !!(app && app.interviewRequest);
  if (!any) return null;

  async function move(toStage, extra = {}) {
    if (!app) return;
    setBusy(true);
    setError('');
    try {
      // Same client again (rejections): the server warns, we ask, then resend.
      const sent = await sendWithSameClientCheck((more) => api.patch(`/applications/${app.id}/stage`, { stage: toStage, ...extra, ...more }));
      if (!sent) return;
      setDecision(null);
      setMoveTo('');
      setMoveOpen(false);
      if (onFlash) {
        onFlash(extra.comment === 'Candidate dropped out' ? 'Saved as dropped.' : toStage === 'REJECTED'
          ? (extra.rejectKind === 'do_not_use' ? 'Rejected. "Do not use" sent to the team lead to approve.' : 'Rejected for this requirement. Saved.')
          : `Moved to ${stageLabelFor(toStage, { internal: isInternalApp(app) })}.`);
      }
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not move to that step. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  // The client's answer after the interview: the same record and the same server rule as "Add client words" on the Feedback page
  // (POST /ats/interviews/:id/client-feedback; the server moves the step to Selected / Rejected / next round).
  async function saveResult(body) {
    setResultError('');
    try {
      await api.post(`/ats/interviews/${app.id}/client-feedback`, body);
      if (onFlash) onFlash(body.nextRound ? 'Saved. Selected for the next round.' : body.result === 'Rejected' ? 'Saved. Rejected for this requirement.' : body.result === 'Hold' ? 'Saved. On hold.' : 'Saved. Selected. Next: the offer.');
      if (onChanged) await onChanged();
      return true;
    } catch (err) {
      setResultError(err.response?.data?.error || 'Could not save. Please try again.');
      return false;
    }
  }
  async function notDone() {
    setBusy(true);
    setError('');
    try {
      await api.post(`/ats/interviews/${app.id}/no-show`, { reason: notDoneReason, ...(mayNewDay && nd.when ? { rescheduleAt: new Date(nd.when).toISOString() } : {}) });
      if (onFlash) onFlash(mayNewDay && nd.when ? 'Saved. Interview not done. New day booked.' : 'Saved. Interview not done.');
      setMoveTo('');
      setNd({ why: '', more: '', when: '' });
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  // Send to ATS / Create HRMS Employee go through their own endpoints
  // (routes/jobPortal.js, routes/interviewsJoining.js), not a stage PATCH.
  async function post(url, said) {
    setBusy(true);
    setError('');
    try {
      const r = await api.post(url);
      if (onFlash) onFlash(said(r));
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  function runNext(a) {
    if (a.kind === 'popup') setStepPop(a.popup);
    else if (a.kind === 'move') move(a.to);
    else if (a.kind === 'return') setReturning(true);
    else if (a.kind === 'schedule') setSchedule(true);
    else if (a.kind === 'ivedit') setIvEdit(true);
    else if (a.kind === 'send_to_ats') post(`/job-portal/applications/${app.id}/send-to-ats`, (r) => (isInternalApp(app) ? `Approved — now at ${r.data.stageLabel}. Record the walk-in result next.` : `Sent to the ATS — now at ${r.data.stageLabel}.`));
    else if (a.kind === 'hrms') post(`/ats/internal-hiring/${app.id}/create-employee`, (r) => r.data.message || 'Saved. Added as an employee.');
    else if (a.kind === 'screening') window.open('/sso/job-portal', '_blank', 'noopener'); // the Job Portal itself, signed in (one gate)
    else if (a.kind === 'link') { if (onLink) onLink(a); else window.location.assign(a.href); }
    else if (a.kind === 'prepare_offer') setOfferOpen(true);
    else if (a.kind === 'result') { setResultError(''); setResultOpen(true); }
  }

  async function saveNote(e) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/candidates/${c.id}/notes`, { body: note, applicationId: app ? app.id : undefined });
      setNote('');
      setNoteOpen(false);
      if (onFlash) onFlash('Note saved.');
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the note. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const clientName = app ? (app.requirement?.internal ? 'TeamLink Internal' : app.requirement?.client?.name) : null;
  const inPortal = !!app && isPreAtsApplication(app); // still in the Job Portal screening: no step buttons here (see nextActionsFor)
  const secondary = [
    editMaster && ['note', '📝 Add note', () => setNoteOpen((x) => !x)],
    editMaster && ['contact', '📞 Follow up', () => setContact(true)],
    app && !inPortal && mayHold && ['hold', 'Put on hold', () => setDecision({ stage: 'HOLD', reasonCategory: '', reasonDetail: '' })],
    // v3: the one Reject window (then "other matching jobs").
    app && !inPortal && mayReject && ['reject', 'Reject', () => setStepPop('reject')],
  ].filter(Boolean);
  const fullDelete = !noDelete && mayDeleteCompletely(user) && c && c.id;
  return (
    <section className={`c360-actions${compact ? ' is-compact' : ''}`}>
      <div className="cdw-label">Actions</div>
      {app && !inPortal && <TellCandidate key={app.id} own={isInternalApp(app)} />}
      <div className="cdw-actions">
        {walkinNow && (
          <WalkinResult
            c={{ latestApplicationId: app.id, name: c.name, currentStage: stage, internal: true }}
            buttonText="Selected / Rejected"
            primary
            onDone={async (st, said) => { if (onFlash && said) onFlash(said); if (onChanged) await onChanged(); }}
          />
        )}
        {app && next.map((a, i) => (
          <button
            key={a.id}
            type="button"
            className={`btn btn-sm${i === 0 ? ' btn-primary' : ''}`}
            disabled={busy}
            onClick={() => runNext(a)}
          >
            {`${a.label} →`}
          </button>
        ))}
        {/* the sub-status next to the stage (Company Setup -> Pipeline & checks): the stage's owner picks it */}
        {app && <SubStatusChip app={app} canSet={canMoveToStage(user, app.stage)} onChanged={() => { if (onChanged) onChanged(); }} />}
        {inPortal && <div className="small-muted" style={{ width: '100%', fontSize: 12 }}>This person is still in Job Portal screening. Check them and press Send to ATS on the Job Portal page.</div>}
        {app && !inPortal && moveList && (
          <button type="button" className={`btn btn-sm${moveOpen ? ' is-on' : ''}`} disabled={busy} aria-expanded={moveOpen} onClick={() => setMoveOpen((x) => !x)}>
            Move step
          </button>
        )}
        {app && !inPortal && mayInterview && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setSchedule(true)}>📅 Schedule interview</button>
        )}
        {/* APPLY AGAIN on a rejected application (founder 2026-12-04: "where is the apply again button?" - it sat only on the Career tab) */}
        {app && app.stage === 'REJECTED' && <ApplyAgain user={user} candidateId={c.id} app={app} onDone={(msg) => { if (onFlash) onFlash(msg); if (onChanged) onChanged(); }} />}
        {app && mayAsk && <AskToBook applicationId={app.id} requested={app.interviewRequest || null} onDone={() => { if (onChanged) onChanged(); }} />}
        {app && !mayAsk && app.interviewRequest && <InterviewRequested request={app.interviewRequest} />}
        {/* cand7_: separate plain buttons, not a ⋯ menu (user rule: no dropdown actions). */}
        {secondary.map(([id, label, fn]) => (
          <button key={id} type="button" className={`btn btn-sm${id === 'reject' ? ' btn-danger' : ''}`} disabled={busy} onClick={fn}>
            {label}
          </button>
        ))}
        <WaButton entityType="candidate" id={c.id} name={c.name} hasNumber={'phone' in c ? !!c.phone : undefined} applicationId={app ? app.id : undefined} label="WhatsApp" />
        {fullDelete && <FullDeleteButton candidateId={c.id} name={c.name} onDone={(msg) => { window.alert(msg); window.location.assign('/candidates'); }} />}
      </div>
      <WaOptInToggle entityType="candidate" id={c.id} />
      {/* ask for an update up the chain when the step has waited more than 2 days (founder 2026-11-30) */}
      {app && <UpdateRequestBox app={app} onFlash={onFlash} />}

      {moveOpen && app && moveList && (
        <div className="cdw-moveto" style={{ marginTop: 6 }}>
          <Combo value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">Move to…</option>
            {resultPick && <option value={RES_SEL}>✔ Selected (the client chose them)</option>}
            {resultPick && mayReject && <option value={RES_REJ}>✖ Rejected (the client said no)</option>}
            {mayReject && <option value={OWN}>✍ Write my own reason (close)</option>}
            {otherStages.map((s) => <option key={s} value={s}>{stageLabelFor(s, { internal: isInternalApp(app) })}</option>)}
            {mayJoinMove && <option value={JOIN} disabled={!joinNow}>{joinNow ? 'Joined' : `Joined (after ${isInternalApp(app) ? 'the offer is accepted' : 'Selected'})`}</option>}
            {showNotDone && <option value={NOTDONE} disabled={!notDoneNow}>{notDoneNow ? 'Interview not done' : 'Interview not done (no interview day yet)'}</option>}
            {mayDrop && <option value={DROP}>Dropped</option>}
          </Combo>
          {moveTo === JOIN && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { setMoveTo(''); setMoveOpen(false); setStepPop('joined'); }}>Mark joined…</button>}
          {(moveTo === RES_SEL || moveTo === RES_REJ) && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { const rej = moveTo === RES_REJ; setMoveTo(''); setMoveOpen(false); if (rej) setStepPop('reject_client'); else { setResultError(''); setResultOpen(true); } }}>Continue…</button>}
          {moveTo !== DROP && moveTo !== JOIN && moveTo !== OWN && moveTo !== NOTDONE && moveTo !== RES_SEL && moveTo !== RES_REJ && <button type="button" className="btn btn-sm btn-primary" disabled={!moveTo || busy} onClick={() => move(moveTo)}>Move</button>}
        </div>
      )}
      {/* WRITE MY OWN REASON (user 2026-12-23): pick it, type the reason, done. It is the same record as the Reject button (whose decision +
          reason), so the person leaves the late list for this requirement; the server files a typed reason under "Other". */}
      {moveOpen && app && moveTo === OWN && mayReject && (
        <div className="cdw-card cdw-decision" style={{ marginTop: 8, display: 'grid', gap: 8 }}>
          <label className="rjx-field">
            <span>Whose decision</span>
            <select value={own.by} onChange={(e) => setOwn({ ...own, by: e.target.value })}>
              <option value="">Select…</option>
              {REJECTED_BY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="rjx-field">
            <span>Reason</span>
            <textarea rows={3} maxLength={500} value={own.why} onChange={(e) => setOwn({ ...own, why: e.target.value })} />
          </label>
          <div className="cdw-row">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setMoveTo('')}>Cancel</button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy || !own.by || !own.why.trim()}
              onClick={() => move('REJECTED', { rejectedBy: own.by, rejectKind: 'not_suitable', reasonCategory: 'Other', reasonDetail: own.why.trim() })}
            >
              Submit and close
            </button>
          </div>
        </div>
      )}
      {moveOpen && app && moveTo === NOTDONE && notDoneNow && (
        <div className="cdw-card cdw-decision" style={{ marginTop: 8, display: 'grid', gap: 8 }}>
          <label className="rjx-field">
            <span>Why was the interview not done</span>
            <select value={nd.why} onChange={(e) => setNd({ ...nd, why: e.target.value })}>
              <option value="">Select…</option>
              {NO_SHOW_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="rjx-field">
            <span>{nd.why === 'Other' ? 'What happened' : 'Anything to add (optional)'}</span>
            <textarea rows={2} maxLength={300} value={nd.more} onChange={(e) => setNd({ ...nd, more: e.target.value })} />
          </label>
          {mayNewDay && (
            <label className="rjx-field">
              <span>New day and time (optional)</span>
              <input type="datetime-local" value={nd.when} onChange={(e) => setNd({ ...nd, when: e.target.value })} />
            </label>
          )}
          <div className="cdw-row">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setMoveTo('')}>Cancel</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !nd.why || !notDoneReason} onClick={notDone}>Submit</button>
          </div>
        </div>
      )}
      {moveOpen && app && moveTo === DROP && (
        <DropCandidate
          app={app}
          move={move}
          onClose={() => setMoveTo('')}
          onDone={async (said) => { setMoveTo(''); setMoveOpen(false); if (onFlash) onFlash(said); if (onChanged) await onChanged(); }}
        />
      )}

      {app && stage === 'SELECTED' && <SelectionMailBox applicationId={app.id} ownHire={ownHire} onFlash={onFlash} />}

      {noteOpen && (
        <form onSubmit={saveNote} className="cdw-noteform">
          <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note for the next person…" />
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !note.trim()}>Save</button>
        </form>
      )}

      {decision && decision.stage === 'REJECTED' && (
        <div className="cdw-card cdw-decision" style={{ marginTop: 8 }}>
          <div className="cdw-label">Reject — whose decision and why</div>
          {/* Rejections (spec 2026-10-03 §A1): kind · whose decision · reason · note · what the client said. */}
          <RejectFields value={decision} onChange={(v) => setDecision({ ...v, stage: 'REJECTED' })} clientNo={!!app && !app.requirement?.internal} clientName={app?.requirement?.client?.name || ''} />
          <div className="cdw-row" style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setDecision(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy || !rejectReady(decision)}
              onClick={() => { const { stage: s, ...rest } = rejectPayload(decision); move(s, rest); }}
            >
              {decision.rejectKind === 'do_not_use' ? 'Reject and ask team lead' : 'Reject for this requirement'}
            </button>
          </div>
          <div className="small-muted" style={{ marginTop: 4 }}>Nothing is deleted. The person stays in People.</div>
        </div>
      )}
      {decision && decision.stage !== 'REJECTED' && (
        <div className="cdw-card cdw-decision" style={{ marginTop: 8 }}>
          <div className="cdw-label">Put on hold — why</div>
          <Combo
            creatable
            value={decision.reasonCategory}
            onChange={(e) => setDecision({ ...decision, reasonCategory: e.target.value })}
          >
            <option value="">Reason…</option>
            {HOLD_REASON_CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}
          </Combo>
          <textarea
            rows="2"
            style={{ marginTop: 6, width: '100%' }}
            placeholder="More detail (optional)"
            value={decision.reasonDetail}
            onChange={(e) => setDecision({ ...decision, reasonDetail: e.target.value })}
          />
          {/* cand7_ (§10): Hold comes back as a task on this day. */}
          <label className="field" style={{ marginTop: 6 }}>
            <span>Review again on</span>
            <input
              type="date"
              min={new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)}
              value={decision.reviewOn || new Date(Date.now() + 330 * 60000 + 7 * 86400000).toISOString().slice(0, 10)}
              onChange={(e) => setDecision({ ...decision, reviewOn: e.target.value })}
            />
            <span className="small-muted">On this day it comes back to you as a task.</span>
          </label>
          <div className="cdw-row" style={{ marginTop: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setDecision(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy || !decision.reasonCategory}
              onClick={() => move(decision.stage, {
                reasonCategory: decision.reasonCategory,
                reasonDetail: decision.reasonDetail,
                reviewOn: decision.reviewOn || new Date(Date.now() + 330 * 60000 + 7 * 86400000).toISOString().slice(0, 10),
              })}
            >
              Put on hold
            </button>
          </div>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 6 }}>{error}</div>}

      {returning && app && (
        <ReturnDialog
          applicationId={app.id}
          candidateName={c.name}
          onClose={() => setReturning(false)}
          onDone={async () => { if (onFlash) onFlash('Sent back to the recruiter.'); if (onChanged) await onChanged(); }}
        />
      )}
      {stepPop && app && (
        <StepPopup
          kind={stepPop === 'reject_client' ? 'reject' : stepPop}
          presetBy={stepPop === 'reject_client' ? 'Client' : ''}
          app={{
            id: app.id,
            candidateId: c.id,
            name: c.name,
            stage: app.stage,
            internal: isInternalApp(app),
            facts: {
              skills: c.skills, experienceYears: c.experienceYears, noticePeriod: c.noticePeriod, currentSalary: c.currentSalary, expectedSalary: c.expectedSalary,
            },
            salaryFit: app.salaryFit || null,
          }}
          user={user}
          onClose={() => setStepPop(null)}
          onNeedInterview={() => setSchedule(true)}
          onDone={async (x) => { if (onFlash) onFlash(x.text || 'Saved.'); if (onChanged) await onChanged(); }}
        />
      )}
      {resultOpen && app && (
        <ShortFeedbackForm
          kind="Client"
          row={{ id: app.id, round: app.interviewRound, stage: app.stage, requirement: app.requirement, candidate: { name: c.name } }}
          existing={{ recommendation: 'Selected' }}
          allowNextRound
          error={resultError}
          onClose={() => { setResultOpen(false); setResultError(''); }}
          onSubmit={saveResult}
        />
      )}
      {offerOpen && app && (
        <PrepareOfferDialog
          app={app}
          name={c.name}
          onClose={() => setOfferOpen(false)}
          onDone={async (text) => { setOfferOpen(false); if (onFlash) onFlash(text); if (onChanged) await onChanged(); }}
        />
      )}
      {ivEdit && app && <InterviewEditModal applicationId={app.id} name={c.name} dateOnly={!(maySchedule(user) || can(user, 'ats', 'interviews', 'Schedule Interview', 'edit'))} onClose={() => setIvEdit(false)} onSaved={(msg) => { setIvEdit(false); if (onFlash) onFlash(msg); if (onChanged) onChanged(); }} />}
      {schedule && app && (
        // a real booking, as on the calendar (2026-12-01): it shows on the Interview Calendar with its slot and interviewer
        <ScheduleInterview
          preset={{ id: app.id, candidate: { name: c.name }, job: (app.requirement && app.requirement.title) || '', client: (app.requirement && app.requirement.client && app.requirement.client.name) || '' }}
          onClose={() => setSchedule(false)}
          onBooked={() => { if (onChanged) onChanged(); }}
          onScheduled={(msg) => { setSchedule(false); if (onFlash) onFlash(msg || 'Interview booked. It is on the Interview Calendar.'); if (onChanged) onChanged(); }}
        />
      )}
      {contact && (
        <ContactPanel
          candidateId={c.id}
          name={c.name}
          phone={c.phone}
          email={c.email}
          role={app?.requirement?.title}
          client={clientName}
          applicationId={app?.id}
          onClose={() => { setContact(false); if (onChanged) onChanged(); }}
          onContacted={() => { setContact(false); if (onChanged) onChanged(); }}
        />
      )}
    </section>
  );
}

// PREPARE OFFER from the profile (e2e gap 2): CTC + joining date → the TL is
// asked to approve (POST /ats/offers/:id/prepare). Approve & send stays on
// the Offers screen, with the TL.
function PrepareOfferDialog({
  app, name, onClose, onDone,
}) {
  const [ctc, setCtc] = useState(app.offeredCtc ? String(app.offeredCtc) : '');
  const [joiningDate, setJoiningDate] = useState(app.joiningDate ? String(app.joiningDate).slice(0, 10) : '');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // the server asked "is this CTC right?"
  async function save(confirmCtc = false) {
    setBusy(true); setError('');
    try {
      const r = await api.post(`/ats/offers/${app.id}/prepare`, { offeredCtc: Number(ctc), joiningDate: joiningDate || undefined, offerNotes: notes, ...(confirmCtc ? { confirmCtc: true } : {}) });
      await onDone((r.data && r.data.message) || (isInternalApp(app) ? `Saved. Approve and send the offer for ${name} from the Offers screen.` : `Saved. The offer for ${name} is waiting for the team lead.`));
    } catch (err) {
      const a = ctcAsk(err);
      if (a) setAsk(a); else setError(err.response?.data?.error || 'Could not save the offer. Please try again.');
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Prepare offer — ${name}`}
      onClose={onClose}
      footer={ask ? <CtcAskButtons busy={busy} onNo={() => setAsk(null)} onYes={() => save(true)} /> : (
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !(Number(ctc) > 0)} onClick={() => save(false)}>{busy ? 'Saving…' : (isInternalApp(app) ? 'Save offer' : 'Send for approval')}</button>
        </>
      )}
    >
      <label className="field">
        <span>Yearly CTC (₹)</span>
        <input type="number" min="1" inputMode="numeric" placeholder="e.g. 450000" value={ctc} onChange={(e) => { setCtc(e.target.value); setAsk(null); }} />
      </label>
      {ask && <CtcAsk ask={ask} />}
      <label className="field">
        <span>Joining date</span>
        <input type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} />
      </label>
      <label className="field">
        <span>Note in the letter (optional)</span>
        <textarea rows="2" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="small-muted">{isInternalApp(app) ? 'Next: Approve & send on the Offers screen, and the letter goes to the candidate.' : 'The team lead checks it on the Offers screen, then the letter goes to the candidate.'}</div>
      {error && <div className="error-text" style={{ marginTop: 6 }}>{error}</div>}
    </Modal>
  );
}

// "Current application" facts, shared by both views.
// THE TL CORRECTS WHO IS ON A PROFILE (founder 2026-11-11: "ikkada tl ki edit option vundali, okari profiles okariki shift
// avuthunnayi"): Edit beside "Who is on this" -> pick the right recruiter (only the TL's own team is offered and accepted) and say why.
// POST /applications/bulk { action: 'assign', correct: true }: the right recruiter becomes the owner (even of a joined candidate),
// the wrong one keeps no credit, it is on the history; Team lead and Section follow the recruiter's seat.
function EditOwner({ app, ownership, onClose, onDone }) {
  const [people, setPeople] = useState(null);
  const [pick, setPick] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [dept, setDept] = useState('');
  // only the people of the candidate's own department (founder 2026-11-11: "ey dep vallaki ahh dept valaley kanipinchali"):
  // ?forJobs=<the job> keeps the job's department(s) only (routes/requirements.js, the bulk Assign rule)
  useEffect(() => {
    const jobId = app && (app.requirementId || (app.requirement && app.requirement.id));
    api.get('/requirements/assignable-people', { params: jobId ? { forJobs: jobId } : {} })
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : ((r.data && r.data.people) || []);
        setPeople(list.filter((p) => p.atsRole === 'RECRUITER'));
        const ds = (r.data && r.data.departments) || [];
        setDept(ds.map((d) => d.name).filter(Boolean).join(' / '));
      })
      .catch(() => setPeople([]));
  }, [app]);
  async function save() {
    if (!pick) { setErr('Choose the right recruiter.'); return; }
    if (why.trim().length < 3) { setErr('Say in a few words why it is changed.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await api.post('/applications/bulk', { action: 'assign', correct: true, applicationIds: [app.id], recruiterId: pick, comment: why.trim() });
      const row = (r.data && r.data.results && r.data.results[0]) || null;
      if (row && !row.ok) { setErr(row.error || 'Not changed.'); setBusy(false); return; }
      onDone(row && row.note ? row.note : null);
    } catch (e) {
      setErr((e.response && e.response.data && e.response.data.error) || 'Could not change it. Try again.');
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Change the recruiter"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !pick}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <div className="small-muted" style={{ marginBottom: 10 }}>
        {`Now: ${ownership && ownership.recruiter ? ownership.recruiter : 'nobody'}${ownership && ownership.positionCode ? ` (${ownership.positionCode})` : ''}${ownership && ownership.tl ? ` · Team lead ${ownership.tl}` : ''}`}
      </div>
      <label className="field">
        <span>The right recruiter</span>
        <Combo value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{people === null ? 'Loading…' : 'Choose…'}</option>
          {(people || []).map((p) => (
            <option key={p.id} value={p.id}>{`${p.name}${p.seat ? ` · ${p.seat.code || p.seat}` : ''}${p.atsDepartment ? ` · ${p.atsDepartment}` : ''}`}</option>
          ))}
        </Combo>
      </label>
      <label className="field">
        <span>Why (kept on the history)</span>
        <input type="text" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Sourced by Kavya, wrongly shown under Sneha" />
      </label>
      <div className="small-muted">{`${dept ? `Only ${dept} people are offered. ` : ''}The team lead and section follow the recruiter's seat. The earlier name keeps no credit for this profile.`}</div>
      {err && <div className="notice red" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}

// CHANGE THE TEAM LEAD (founder 2026-11-20: "there must be a Change team lead button ... the reason must be asked ... that update must go to the respective TLs").
// The team lead follows the recruiter's seat, so: pick the new team lead, pick a recruiter of THAT team, say why. Saved through the same
// correction as Change recruiter (POST /applications/bulk, correct: true, teamLeadChange); both team leads get a bell.
function ChangeTeamLead({ app, ownership, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [tl, setTl] = useState('');
  const [rec, setRec] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get(`/applications/${app.id}/team-lead-options`)
      .then((r) => setData(r.data || { options: [] }))
      .catch((e) => { setData({ options: [] }); setErr((e.response && e.response.data && e.response.data.error) || 'Could not load the team leads.'); });
  }, [app.id]);
  const options = (data && data.options) || [];
  const chosen = options.find((o) => o.tlUserId === tl) || null;
  const pickTl = (id) => {
    setTl(id); setErr('');
    const o = options.find((x) => x.tlUserId === id);
    setRec(o && o.recruiters.length === 1 ? o.recruiters[0].id : '');
  };
  const noRecruiter = !!chosen && chosen.recruiters.length === 0;
  const ready = !!chosen && !!rec && why.trim().length >= 3 && !noRecruiter;
  async function save() {
    if (!chosen) { setErr('Choose the new team lead.'); return; }
    if (!rec) { setErr('Choose a recruiter of that team.'); return; }
    if (why.trim().length < 3) { setErr('Say in a few words why it is changed.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await api.post('/applications/bulk', { action: 'assign', correct: true, applicationIds: [app.id], recruiterId: rec, comment: why.trim(), teamLeadChange: { toTlUserId: chosen.tlUserId } });
      const row = (r.data && r.data.results && r.data.results[0]) || null;
      if (row && !row.ok) { setErr(row.error || 'Not changed.'); setBusy(false); return; }
      onDone();
    } catch (e) {
      setErr((e.response && e.response.data && e.response.data.error) || 'Could not change it. Try again.');
      setBusy(false);
    }
  }
  const recName = chosen && chosen.recruiters.find((x) => x.id === rec);
  return (
    <Modal
      title="Change the team lead"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !ready}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <div className="small-muted" style={{ marginBottom: 10 }}>
        {/* the same answer the page shows: the server's one team-lead function (the recruiter's seat first) */}
        {`Now: Team lead ${(data && data.now && data.now.tlName) || (ownership && ownership.tl) || '—'}${ownership && ownership.section ? ` (${ownership.section})` : ''} · recruiter ${(data && data.now && data.now.recruiterName) || (ownership && ownership.recruiter) || '—'}${(data && data.now && data.now.seatCode) || (ownership && ownership.positionCode) ? ` (${(data && data.now && data.now.seatCode) || ownership.positionCode})` : ''}`}
      </div>
      <label className="field">
        <span>The new team lead</span>
        <Combo value={tl} onChange={(e) => pickTl(e.target.value)}>
          <option value="">{data === null ? 'Loading…' : 'Choose…'}</option>
          {options.map((o) => <option key={o.tlUserId} value={o.tlUserId} disabled={!!o.current}>{`${o.tlName}${o.section ? ` - ${o.section}` : (o.seatCode ? ` - ${o.seatCode}` : '')}${o.current ? ' (current)' : ''}`}</option>)}
        </Combo>
      </label>
      {noRecruiter && <div className="notice red" style={{ marginBottom: 8 }}>{`${chosen.tlName} has no recruiter in this department yet, so the candidate cannot be moved to this team. Add a recruiter seat under them first.`}</div>}
      {!!chosen && !noRecruiter && (
        <label className="field">
          <span>Recruiter in that team</span>
          <Combo value={rec} onChange={(e) => setRec(e.target.value)}>
            <option value="">Choose…</option>
            {chosen.recruiters.map((p) => <option key={p.id} value={p.id}>{`${p.name} · ${p.seatCode}`}</option>)}
          </Combo>
        </label>
      )}
      <label className="field">
        <span>Why (kept on the history)</span>
        <input type="text" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Sourced for Sirisha's team, wrongly shown under Anitha" />
      </label>
      <div className="small-muted">
        {chosen && recName
          ? `The candidate moves to ${recName.name} in ${chosen.tlName}'s team. The earlier recruiter keeps no credit for this profile (same as Change recruiter). Both team leads are told.`
          : 'The candidate moves to a recruiter of the new team lead\'s team. The earlier recruiter keeps no credit for this profile (same as Change recruiter). Both team leads are told.'}
      </div>
      {err && <div className="notice red" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}

const ROLL_OPTS = ['Dropped', 'Full time', 'Part time', 'On Roll', 'Replacement'];

// THE JOINING CTC (founder 2026-11-17: "vellu join ayyaru, vellaki CTC ekkada enter chestharu? ... aa respective BDE or BDE TL CTC pettukovali"): the yearly CTC of a
// joined candidate, shown on the current application. Only a BDE team lead of the requirement or a Super Admin (the Developer login) adds or changes it
// (routes/joiningCtc.js, founder 2026-11-26). A wrong CTC on an invoice not paid yet is corrected here too, with a reason: the invoice follows it.
const inr = (v) => `₹${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
function JoiningCtcRow({ appId, onChanged }) {
  const [d, setD] = useState(null);
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState('');
  const [ask, setAsk] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState('');
  const load = () => api.get(`/ats/joining-ctc/${appId}`).then((r) => setD(r.data)).catch(() => setD(null));
  useEffect(() => { load(); setEdit(false); setAsk(''); setErr(''); }, [appId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  async function save(confirmCtc) {
    setBusy(true); setErr('');
    try {
      const r = await api.post(`/ats/joining-ctc/${appId}`, { offeredCtc: String(val).replace(/[,\s₹]/g, ''), confirmCtc: !!confirmCtc, reason });
      setEdit(false); setAsk(''); setReason(''); setDone((r.data && r.data.message) || ''); await load(); if (onChanged) onChanged();
    } catch (e) {
      const b = (e.response && e.response.data) || {};
      if (b.needsConfirm) setAsk(b.error); else setErr(b.error || 'It could not be saved.');
    } finally { setBusy(false); }
  }
  return (
    <div className="cdw-kv">
      <span>Joining CTC</span>
      {edit ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <input type="text" inputMode="numeric" value={val} onChange={(e) => { setVal(e.target.value); setAsk(''); }} placeholder="Yearly, e.g. 450000" aria-label="Joining CTC, yearly in rupees" style={{ width: 150, padding: '2px 6px', fontSize: 13 }} />
          {d.invoiced && <input type="text" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Why (e.g. typed 4,20,000 instead of 4,80,000)" aria-label="Why the CTC is changed" style={{ width: 260, padding: '2px 6px', fontSize: 13 }} />}
          {ask ? (
            <>
              <span className="small-muted">{ask}</span>
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => save(true)}>Yes, it is right</button>
            </>
          ) : <button type="button" className="btn btn-sm btn-primary" disabled={busy || !String(val).trim() || (d.invoiced && !reason.trim())} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save'}</button>}
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setEdit(false); setAsk(''); setErr(''); }}>Cancel</button>
          {d.invoiced && <span className="small-muted" style={{ flexBasis: '100%', fontSize: 12 }}>{d.invoiceFlatFee ? `Invoice ${d.invoiceNumber || ''} is a flat fee: only the CTC on it changes.` : `Invoice ${d.invoiceNumber || ''} is corrected too: ${d.feePercent}% of the new CTC, with GST and TDS worked out again.`}</span>}
          {err && <span className="small-muted" style={{ color: '#b42318' }}>{err}</span>}
        </span>
      ) : (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <b>{d.ctc ? `${inr(d.ctc)} a year` : 'Not entered yet'}</b>
          {d.invoiced && <span className="small-muted" style={{ fontSize: 12 }}>{`Invoiced${d.invoiceNumber ? ` (${d.invoiceNumber})` : ''}`}</span>}
          {d.canEdit && <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => { setVal(d.ctc ? String(d.ctc) : ''); setDone(''); setEdit(true); }}>{d.ctc ? 'Change' : '+ Add CTC'}</button>}
          {!d.canEdit && d.invoiced && d.why && /received|note|cancelled/i.test(d.why) && <span className="small-muted" style={{ fontSize: 12 }} title={d.why}>· locked: {d.why}</span>}
          {done && <span className="small-muted" style={{ flexBasis: '100%', fontSize: 12, color: 'var(--green)' }}>{done}</span>}
        </span>
      )}
    </div>
  );
}

export function CurrentApplication({
  app, ownership, clientName, linkTo, user = null, onChanged = null,
}) {
  const [editing, setEditing] = useState(false);
  const [editingTl, setEditingTl] = useState(false);
  const [note, setNote] = useState('');
  const [rollBusy, setRollBusy] = useState(false);
  // What the dropdown shows now. We move it the moment they pick, so a save that
  // works stays put even if the parent is slow to refetch (founder 2026-11-13:
  // "full time pedthuntey save avatledhu") — the old code only had app.rollStatus,
  // so a controlled <select> snapped back on any refresh lag and looked unsaved.
  const [rollVal, setRollVal] = useState((app && app.rollStatus) || '');
  const [rollErr, setRollErr] = useState('');
  const [dropOpen, setDropOpen] = useState(false);
  const [replOpen, setReplOpen] = useState(false); // the "Who is this a replacement for?" window
  useEffect(() => { setRollVal((app && app.rollStatus) || ''); setRollErr(''); }, [app && app.id, app && app.rollStatus]);
  const mayEdit = !!(user && onChanged && app && app.id && can(user, 'ats', 'recruiterbde', 'Team View', 'assign'));
  if (!app) return <div className="small-muted">Not on any requirement yet. Add them to a requirement to start.</div>;
  const fu = app.followUp;
  // The recruiter sets how this candidate sits (full time / part time / on roll / …) on the current application; it stays
  // with the application through to joining (founder 2026-11-13). Same field and endpoint as the joined list's roll status.
  const canRoll = !!(user && onChanged && app.id && (can(user, 'ats', 'candidates', 'Applications', 'edit') || can(user, 'ats', 'interviews', 'Joining', 'edit')));
  const setRoll = async (v) => {
    if (v === 'Replacement') { setReplOpen(true); setRollErr(''); return; } // never a bare label: say whose replacement first
    if (v === 'Dropped') { // a drop is the day + the reason in the Joining & Drop record, not just a label
      if (['joined', 'offer'].includes(dropKind(app))) { setDropOpen(true); setRollErr(''); } else setRollErr('To drop a candidate who has not joined yet use Move, then Dropped.');
      return;
    }
    const prev = rollVal;
    setRollVal(v); setRollErr(''); setRollBusy(true);
    try {
      const res = await api.patch(`/ats/applications/${app.id}/roll-status`, { rollStatus: v });
      setRollVal((res && res.data && res.data.rollStatus) || v || '');
      if (onChanged) onChanged();
    } catch (e) {
      setRollVal(prev);
      setRollErr((e && e.response && e.response.data && e.response.data.error) || 'Could not save — try again.');
    } finally { setRollBusy(false); }
  };
  return (
    <>
      {dropOpen && app && (
        <DropCandidate app={app} onClose={() => setDropOpen(false)} onDone={async (said) => { setDropOpen(false); if (onChanged) await onChanged(); setRollVal('Dropped'); if (said) setRollErr(''); }} />
      )}
      {replOpen && app && (
        <WhoReplacedDialog appId={app.id} candidateName={app.candidateName} onClose={() => setReplOpen(false)} onDone={async () => { setReplOpen(false); setRollVal('Replacement'); if (onChanged) await onChanged(); }} />
      )}
      {/* One aligned label / value list; then who is on this. */}
      <div className="c360-facts">
        <div className="cdw-kv"><span>Requirement</span>{linkTo ? linkTo(app) : <b>{app.requirement?.title || '—'}</b>}</div>
        <div className="cdw-kv"><span>Client</span><b>{clientName || '—'}</b></div>
        <div className="cdw-kv"><span>Applied</span><b>{dt(app.createdAt)}</b></div>
        <div className="cdw-kv"><span>At this step since</span><b>{dt(app.stageSince)}</b></div>
        <div className="cdw-kv"><span>Whose move</span><b>{app.left ? '—' : ((fu && !fu.completedAt && fu.ownerName) || app.owner || '—')}</b></div>
        {(canRoll || app.rollStatus) && (
          <div className="cdw-kv"><span>Status</span>
            {canRoll ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <select value={rollVal} disabled={rollBusy} onChange={(e) => setRoll(e.target.value)} style={{ width: 'auto', padding: '2px 6px', fontSize: 13 }} title="How this candidate sits: full time, part time, on roll, dropped or a replacement. It stays until they join.">
                  <option value="">— set status —</option>
                  {ROLL_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                {rollErr && <span className="small-muted" style={{ color: '#b42318' }}>{rollErr}</span>}
                {app.left && !app.dropRecorded && ['joined', 'offer'].includes(dropKind(app)) && <button type="button" className="btn btn-sm" style={{ color: '#b42318', borderColor: '#b42318' }} onClick={() => setDropOpen(true)}>Record the drop</button>}
                <LinkReplacedButton appId={app.id} rollStatus={rollVal} refreshKey={(app.replacementFor || []).length} onLinked={() => { if (onChanged) onChanged(); }} />
              </span>
            ) : <b>{app.rollStatus}</b>}
          </div>
        )}
        {app.interviewStatus && (
          <div className="cdw-kv"><span>Interview</span><b>{`${app.interviewStatusLabel || interviewStatusLabel(app.interviewStatus, app.stage)}${app.interviewAt ? ` · ${dt(app.interviewAt)}` : ''}`}</b></div>
        )}
        {['JOINED', 'HIRED'].includes(app.stage) && <JoiningCtcRow appId={app.id} onChanged={onChanged} />}
        {((app.replacementFor || []).length > 0 || (app.left && app.replacementWords)) && (
          <div className="cdw-kv"><span>Replacement</span><ReplacementTags row={app} /></div>
        )}
      </div>
      {ownership && (
        <>
          <div className="c360-sub">
            Who is on this
            {mayEdit && <button type="button" className="btn btn-sm" style={{ marginLeft: 10, textTransform: 'none', letterSpacing: 0 }} title="The recruiter on this candidate is wrong: give it to the right one" onClick={() => { setNote(''); setEditing(true); }}>✎ Change recruiter</button>}
            {mayEdit && ownership.positionCode && ownership.tlChange && <button type="button" className="btn btn-sm" style={{ marginLeft: 6, textTransform: 'none', letterSpacing: 0 }} title="Put this candidate under another team lead: pick the team lead, a recruiter of that team and the reason" onClick={() => { setNote(''); setEditingTl(true); }}>✎ Change team lead</button>}
          </div>
          <OwnershipGrid o={ownership} compact />
          {note && <div className="small-muted" style={{ marginTop: 6 }}>{note}</div>}
        </>
      )}
      {editingTl && (
        <ChangeTeamLead
          app={app}
          ownership={ownership}
          onClose={() => setEditingTl(false)}
          onDone={() => { setEditingTl(false); setNote('Team lead changed.'); onChanged(); }}
        />
      )}
      {editing && (
        <EditOwner
          app={app}
          ownership={ownership}
          onClose={() => setEditing(false)}
          onDone={(n) => { setEditing(false); setNote(n || 'Recruiter changed.'); onChanged(); }}
        />
      )}
    </>
  );
}

// APPLY AGAIN (founder 2026-12-04): a rejected application opened again at the first step for the same requirement, after a team lead / Admin
// says why (POST /candidates/:id/reapply - the same rule as the Career tab's "Apply again"). The old rejection stays in the history.
const REAPPLY_ROLES = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL', 'TL'];
function ApplyAgain({ user, candidateId, app, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!user || ![user.role, user.atsRole].some((r) => REAPPLY_ROLES.includes(r))) return null;
  const requirementId = app.requirementId || (app.requirement && app.requirement.id);
  if (!requirementId) return null;
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.post(`/candidates/${candidateId}/reapply`, { requirementId, reason: reason.trim() });
      setOpen(false); setReason('');
      onDone((r.data && r.data.message) || 'Opened again at the first step.');
    } catch (e) { setErr((e.response && e.response.data && e.response.data.error) || 'Could not open it again.'); }
    setBusy(false);
  };
  if (!open) return <button type="button" className="btn btn-sm" title="Open this rejected application again for the same requirement (the old rejection stays in the history)" onClick={() => setOpen(true)}>↩ Apply again…</button>;
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', width: '100%', marginTop: 4 }}>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why again? e.g. The college asked to interview her again" aria-label="Why apply again" style={{ minWidth: 260, flex: '1 1 260px' }} />
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || reason.trim().length < 3} onClick={go}>Confirm apply again</button>
      <button type="button" className="btn btn-sm" onClick={() => { setOpen(false); setErr(''); }}>Cancel</button>
      {err && <span className="small-muted" style={{ color: 'var(--bad, #b42318)' }}>{err}</span>}
    </div>
  );
}
